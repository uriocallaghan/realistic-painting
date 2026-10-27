/**
 * CPU twin of the GPU pipeline.
 *
 * The same formulas as the WGSL passes (deposit, displace, mixwet, dry,
 * substrate, shade, render), evaluated in TypeScript on small canvases. It is
 * the executable specification of the simulation: it renders reference images
 * for visual regression without a GPU, and later lets us check WGSL↔TS parity
 * pixel by pixel on real hardware. Keep every formula here in sync with the
 * shader of the same name.
 */
import type { BrushLoad, StrokeSample, StudioLightInput } from '@linseed/schema';
import {
  BrushSimulator,
  SPLAT_FLOATS,
  BRISTLE_STATE_FLOATS,
  contactOverlap,
  HAIR_TRAVEL,
  MAX_FILM_UM,
  splatArea,
  initialBristleState,
  stepLoad,
  splatBristle,
  splatLead,
  type LoadState,
  type Substep,
} from '../brush/BristleModel';
import {
  brushCapacity,
  hairScale,
  toolBinder,
  TIP_FRACTION,
  type BrushPreset,
} from '../brush/presets';
import { kmLiteMath, type PigmentMath, type RGB } from '../pigment/PigmentMath';
import { StrokeScheduler } from '../stroke/StrokeScheduler';
import { DEFAULT_SIM_PARAMS, type SimParams } from '../stroke/SimParams';
import {
  GROUND_REF,
  SUBSTRATE_INDEX,
  SUBSTRATE_PRESETS,
  groundLinear,
} from '../canvas/CanvasState';
import { lightDirection } from '../render/light';
import { CpuWash, type FilmPlanes } from './CpuWash';
import { hash21, vnoise } from '../util/noise';
import { WASH } from '../stroke/wash';
import {
  WAX_TACK,
  dustOf,
  filmHold,
  filmMobile,
  filmSoft,
  liftWet,
  plastic,
  viscosity,
  waterResist,
  waxOf,
} from '../stroke/media';
import { IMPASTO_GAIN, MAX_SUBSTEPS_PER_BATCH, crumbOffset } from '../stroke/constants';
import type { CanvasSpec } from '@linseed/schema';
import { DEFAULT_GROUND } from '@linseed/schema';

const TAU = Math.PI * 2;
/** deposit.wgsl LEVEL_UNDER_BRUSH */
const LEVEL_UNDER_BRUSH = 0.55;
// deposit.wgsl crumbs of dry sticks and relief-riding gate.
const CRUMB_FILM_UM: [number, number] = [12, 80];
const RELIEF_REF_UM = 90;
// paste.wgsl SHEAR, REACH, YIELD_UM, SLUMP, YIELD_RING
const PASTE_SHEAR = 0.5;
const PASTE_REACH = 4;
const PASTE_YIELD_UM = 45;
const PASTE_SLUMP = 0.7;
const PASTE_YIELD_RING = 7;
// deposit.wgsl PASTE_SPREAD
const PASTE_SPREAD = 1.6;
// deposit.wgsl: media meeting media
const SINK_K = 0.85;
const SCRATCH_K = 2.0;
const SCRATCH_CAP_UM = 400;
const SCRATCH_LIFT = 0.35;
const WAX_SOLVE = 0.8;
// ink_deposit.wgsl
const INK_SHED = 0.85;
const BURNISH_ROUGH = 0.25;
const BURNISH_K = 0.08;
const fract = (x: number) => x - Math.floor(x);
/** WGSL round(): halves go to the even neighbour. */
const roundEven = (x: number) => {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
};
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

/* ---- common.wgsl ---------------------------------------------------- */
export const splatKernel = (t: number) => 1 - t * t;
export const splatNorm = (r: number) => 1.5707963268 * r * r;
export const grooveKernel = (t: number) => (1 - t) * (1 - t) * (1 - 4 * t);

/** substrate.wgsl xuan_fibres */
function xuanFibres(fx: number, fy: number, seed: number): number {
  const C = 9;
  const cx = Math.floor(fx / C),
    cy = Math.floor(fy / C);
  let dens = 0;
  for (let j = -3; j <= 3; j++) {
    for (let i = -3; i <= 3; i++) {
      const ux = cx + i,
        uy = cy + j;
      for (let k = 0; k < 2; k++) {
        const sx = ux + k * 17.3 + seed,
          sy = uy + seed * 0.7;
        const ox = (ux + hash21(sx, sy)) * C,
          oy = (uy + hash21(sx + 3.7, sy + 3.7)) * C;
        const ang = hash21(sx + 7.1, sy + 7.1) * Math.PI;
        const dx = Math.cos(ang),
          dy = Math.sin(ang);
        const half = 6 + 20 * hash21(sx + 11.9, sy + 11.9);
        const ddx = fx - ox,
          ddy = fy - oy;
        const along = Math.min(half, Math.max(-half, ddx * dx + ddy * dy));
        const offx = ddx - dx * along,
          offy = ddy - dy * along;
        const thick = 0.5 + 0.7 * hash21(sx + 5.3, sy + 5.3);
        dens +=
          Math.exp(-(offx * offx + offy * offy) / (thick * thick)) *
          (0.5 + 0.5 * hash21(sx + 9.1, sy + 9.1));
      }
    }
  }
  return dens;
}

export interface CpuOptions {
  width: number;
  height: number;
  pxPitchUm?: number;
  substratePreset?: CanvasSpec['substratePreset'];
  seed?: number;
  /** Ground imperfections 0..1 (substrate.wgsl). */
  imperfections?: number;
  /** Primed ground colour, sRGB hex. */
  ground?: string;
  /** Height map of a scanned ground (one byte per texel), as Engine loads from public/textures. */
  scan?: { width: number; height: number; data: Uint8Array };
  params?: Partial<SimParams>;
  pigment?: PigmentMath;
}

export interface StrokeSpec {
  preset: BrushPreset;
  size: number;
  load: BrushLoad;
  samples: StrokeSample[];
  seed?: number;
  /** Ink: let the wash run until the paper is dry after the stroke (default true). */
  settle?: boolean;
}

export class CpuPipeline {
  readonly w: number;
  readonly h: number;
  readonly pxPitch: number;
  /** render.wgsl / shade.wgsl relief settings (Engine.syncLook) */
  look = { heightScale: IMPASTO_GAIN, weave: 1 };
  readonly params: SimParams;
  readonly pigment: PigmentMath;
  readonly spec: CanvasSpec;
  /** rgb reflectance + coverage */
  readonly paint: Float32Array;
  /** µm */
  readonly height: Float32Array;
  /** wet, viscosity, roughness, hiding */
  readonly phys: Float32Array;
  /** relief, absorbency, fibre, 1 */
  readonly substrate: Float32Array;
  /** nx, ny, ao, 0 */
  readonly shade: Float32Array;
  /** Film height when the current stroke began (Pipeline strokeBase), µm */
  private readonly base: Float32Array;
  private docTime = 0;
  private capacity = 0;
  private crumbOffset: [number, number] = [0, 0];
  private wetUntil = 0;
  // scratch
  private sPaint: Float32Array;
  private sHeight: Float32Array;
  private sPhys: Float32Array;
  private velX: Float32Array;
  private velY: Float32Array;
  private velW: Float32Array;
  private subMin: Float32Array;
  private subMax: Float32Array;

  constructor(o: CpuOptions) {
    this.w = o.width;
    this.h = o.height;
    this.pxPitch = o.pxPitchUm ?? 150;
    this.params = {
      ...DEFAULT_SIM_PARAMS,
      ...o.params,
      passes: { ...DEFAULT_SIM_PARAMS.passes, ...o.params?.passes },
    };
    this.pigment = o.pigment ?? kmLiteMath;
    this.spec = {
      width: this.w,
      height: this.h,
      pxPitchUm: this.pxPitch,
      substratePreset: o.substratePreset ?? 'linen-medium',
      substrateSeed: o.seed ?? 7,
      ground: o.ground ?? DEFAULT_GROUND,
      imperfections: o.imperfections ?? 0,
    };
    const n = this.w * this.h;
    this.paint = new Float32Array(n * 4);
    this.height = new Float32Array(n);
    this.phys = new Float32Array(n * 4);
    this.substrate = new Float32Array(n * 4);
    this.shade = new Float32Array(n * 4);
    this.base = new Float32Array(n);
    this.sPaint = new Float32Array(n * 4);
    this.sHeight = new Float32Array(n);
    this.sPhys = new Float32Array(n * 4);
    this.velX = new Float32Array(n);
    this.velY = new Float32Array(n);
    this.velW = new Float32Array(n);
    this.subMin = new Float32Array(n);
    this.subMax = new Float32Array(n);
    this.scan = o.scan ?? null;
    this.generateSubstrate();
    this.wash = new CpuWash(this.w, this.h, this.pigment);
    this.wash.substrate = this.substrate;
  }

  /** Water and suspended ink in the paper (wash passes). */
  readonly wash: CpuWash;

  /** The planes fixed ink is written into. */
  private get film(): FilmPlanes {
    return {
      paint: this.paint,
      height: this.height,
      phys: this.phys,
      substrate: this.substrate,
      kCov: this.params.kCov,
      scatterLen: this.params.scatterLen,
    };
  }

  /** Run the ink wash until the paper is dry (Engine: the wash keeps going after the stroke). */
  settleWash(): void {
    this.wash.settle(this.film);
  }

  /** Advance the ink wash alone by `seconds` (no stroke). */
  advanceWash(seconds: number): void {
    this.wash.advance(seconds, this.film);
  }

  private readonly scan: CpuOptions['scan'] | null;

  /** substrate.wgsl scan_relief: bilinear, wrapping; mid-grey without a scan. */
  private scanRelief(fx: number, fy: number, scale: number, ox: number, oy: number): number {
    const sc = this.scan;
    if (!sc) return 128 / 255;
    const tx = fx * scale + ox - 0.5;
    const ty = fy * scale + oy - 0.5;
    const ix = Math.floor(tx);
    const iy = Math.floor(ty);
    const at = (x: number, y: number) =>
      sc.data[
        (((y % sc.height) + sc.height) % sc.height) * sc.width +
          (((x % sc.width) + sc.width) % sc.width)
      ]! / 255;
    const u = tx - ix;
    const v = ty - iy;
    return mix(mix(at(ix, iy), at(ix + 1, iy), u), mix(at(ix, iy + 1), at(ix + 1, iy + 1), u), v);
  }

  /* ---- substrate.wgsl ---------------------------------------------- */
  private generateSubstrate(): void {
    const pr = SUBSTRATE_PRESETS[this.spec.substratePreset];
    const seed = (this.spec.substrateSeed % 1000) / 7;
    const per = Math.max(2, pr.periodPx);
    const gesso = pr.gesso;
    const presetIndex = SUBSTRATE_INDEX[this.spec.substratePreset];
    const k = this.spec.imperfections ?? 0;
    const scanScale = ((pr.scanScale ?? 1) * this.pxPitch) / 150;
    for (let py = 0; py < this.h; py++) {
      for (let px = 0; px < this.w; px++) {
        const fx = px + 0.5;
        const fy = py + 0.5;
        const wob = (vnoise(fx / 41 + seed, fy / 41 + seed) - 0.5) * per * 0.6;
        const wob2 = (vnoise(fx / 37 + seed + 17, fy / 37 + seed + 17) - 0.5) * per * 0.6;
        const x = fx + wob;
        const y = fy + wob2;
        const xs = (x * TAU) / per;
        const ys = (y * TAU) / per;
        const warp = Math.pow(0.5 + 0.5 * Math.sin(xs), 0.8);
        const weft = Math.pow(0.5 + 0.5 * Math.sin(ys), 0.8);
        const cx = Math.floor(x / per);
        const chk = Math.cos(xs * 0.5 - Math.PI * 0.25) * Math.cos(ys * 0.5 - Math.PI * 0.25);
        const over = smoothstep(-0.35, 0.35, chk);
        let relief = Math.max(warp * (0.55 + 0.45 * over), weft * (1 - 0.45 * over));
        const tv = vnoise(cx * 3.1 + seed * 3, y / per + seed * 3) * 0.25;
        relief *= 0.85 + tv;
        if (presetIndex === 4) {
          const knot = smoothstep(0.55, 0.9, vnoise(cx * 5.7 + seed, y / (per * 3) + seed));
          relief =
            relief * (0.75 + 0.5 * vnoise(x / (per * 0.7) + seed * 2, y / (per * 2.5) + seed * 2)) +
            knot * 0.25 * warp;
        }
        const fiber = hash21(fx + seed, fy + seed);
        relief += (fiber - 0.5) * 0.08;
        if (presetIndex === 6)
          relief =
            this.scanRelief(fx, fy, scanScale, seed * 13.7, seed * 7.3) + (fiber - 0.5) * 0.03;
        relief = mix(relief, Math.max(relief, gesso * 0.75), gesso);
        if (presetIndex === 3)
          relief = 0.5 + (vnoise(fx / 5 + seed, fy / 5 + seed) - 0.5) * 0.1 + (fiber - 0.5) * 0.03;
        if (presetIndex === 5)
          relief =
            0.45 +
            (vnoise(fx / 2.5 + seed, fy / 2.5 + seed) - 0.5) * 0.35 +
            (vnoise(fx / 7 + seed * 2, fy / 7 + seed * 2) - 0.5) * 0.35 +
            (vnoise(fx / 19 + seed * 3, fy / 19 + seed * 3) - 0.5) * 0.2 +
            (fiber - 0.5) * 0.06;
        let absorb =
          pr.absorb +
          (vnoise(fx / 23 + seed * 7, fy / 23 + seed * 7) - 0.5) * 0.4 +
          (vnoise(fx / 3 + seed, fy / 3 + seed) - 0.5) * 0.1;
        let conn = 1;
        const paper = presetIndex === 7;
        let dens = 0;
        if (paper) {
          dens = Math.min(xuanFibres(fx, fy, seed), 1.5);
          const cloud = vnoise(fx / 40 + seed * 5, fy / 40 + seed * 5);
          relief =
            0.42 +
            0.18 * dens +
            (vnoise(fx / 2 + seed, fy / 2 + seed) - 0.5) * 0.12 +
            (vnoise(fx / 14 + seed * 2, fy / 14 + seed * 2) - 0.5) * 0.12 +
            (fiber - 0.5) * 0.05;
          absorb = pr.absorb + (cloud - 0.5) * 0.12;
          conn = Math.min(
            1,
            Math.max(
              0.1,
              (0.3 +
                0.8 * Math.min(dens, 1) +
                0.2 * (vnoise(fx / 6 + seed * 3, fy / 6 + seed * 3) - 0.5)) *
                (0.8 + 0.4 * cloud),
            ),
          );
        } else {
          // Any other ground still has fibres under its size or gesso: ink feathers along them and
          // along the threads, only less than in paper made for it.
          const fib = Math.min(xuanFibres(fx, fy, seed), 1);
          conn = Math.min(1, Math.max(0.15, 0.35 + 0.5 * fib + 0.3 * (relief - 0.5)));
        }
        let tone = presetIndex === 6 ? mix(fiber, relief, 0.5) : fiber;
        if (paper)
          tone =
            0.85 +
            0.15 * vnoise(fx / 40 + seed * 5, fy / 40 + seed * 5) -
            0.1 * smoothstep(0.6, 1.3, dens) * fiber;
        if (k > 0 && !paper) {
          const ang = seed * 1.7;
          const dx = Math.cos(ang),
            dy = Math.sin(ang);
          const along = fx * dx + fy * dy;
          const across = -fx * dy + fy * dx;
          const streak = vnoise(along / 160 + seed * 5, across / 7 + seed * 5) - 0.5;
          relief += k * 0.22 * streak;
          absorb += k * 0.2 * streak;
          const woven = presetIndex === 3 || presetIndex === 5 || presetIndex === 6 ? 0 : 1;
          const slub = smoothstep(
            0.86,
            0.97,
            vnoise(cx * 7.3 + seed * 11, y / (per * 5) + seed * 11),
          );
          relief += k * 0.35 * slub * warp * woven;
          const stain =
            vnoise(fx / 210 + seed * 13, fy / 210 + seed * 13) * 0.7 +
            vnoise(fx / 60 + seed * 3, fy / 60 + seed * 3) * 0.3;
          const speck =
            hash21(Math.floor(fx / 2) + seed * 0.37, Math.floor(fy / 2) + seed * 0.37) >= 0.9985
              ? 1
              : 0;
          tone = mix(tone, stain, k * 0.6) * (1 - speck * k * 0.8);
        }
        relief = clamp01(relief);
        const o = (py * this.w + px) * 4;
        this.substrate[o] = relief;
        this.substrate[o + 1] = clamp01(absorb);
        this.substrate[o + 2] = tone;
        this.substrate[o + 3] = conn;
      }
    }
  }

  get reliefUm(): number {
    return SUBSTRATE_PRESETS[this.spec.substratePreset].reliefUm;
  }

  /* ---- a whole stroke through the batch pipeline ------------------- */
  stroke(s: StrokeSpec): void {
    this.base.set(this.height);
    this.crumbOffset = crumbOffset(s.seed ?? 1);
    const sim = new BrushSimulator(s.preset, s.size, s.seed ?? 1);
    const first = s.samples[0]!;
    sim.begin(first.x, first.y, first.azimuth);
    const bstate = initialBristleState(s.preset, s.size, s.load, sim.layout, this.pigment);
    this.capacity = brushCapacity(s.preset, s.size);
    const sched = new StrokeScheduler({
      spacing: this.params.spacing * hairScale(s.preset, s.size),
      maxPerFrame: 1e9,
    });
    sched.push(s.samples);
    const steps = sched.take();
    const scratch = new Float32Array(sim.layout.count * MAX_SUBSTEPS_PER_BATCH * SPLAT_FLOATS);
    for (let i = 0; i < steps.length; i += MAX_SUBSTEPS_PER_BATCH) {
      const chunk = steps.slice(i, i + MAX_SUBSTEPS_PER_BATCH);
      const geom = sim.step(chunk, scratch);
      if (!geom.count) continue;
      let dt = 0;
      for (const st of chunk) dt += st.dt;
      this.batch(geom.data, geom.count, chunk, bstate, s.preset, dt);
      this.docTime += dt;
    }
    this.wetUntil = this.docTime + this.params.wetTau * 40;
    if (s.preset.medium === 'ink' && (s.settle ?? true)) this.settleWash();
  }

  private batch(
    g: Float32Array,
    count: number,
    steps: Substep[],
    bstate: Float32Array,
    preset: BrushPreset,
    dt: number,
  ): void {
    const n = bstate.length / BRISTLE_STATE_FLOATS;
    const overlap = contactOverlap(g, count);
    // ---- bristle_load.wgsl (per bristle, substep order) via the shared CPU twin
    const sout = new Float32Array(count * 8);
    const order: number[][] = Array.from({ length: n }, () => []);
    for (let i = 0; i < count; i++) order[splatBristle(g[i * SPLAT_FLOATS + 6]!)]!.push(i);
    for (let bi = 0; bi < n; bi++) {
      const o8 = bi * BRISTLE_STATE_FLOATS;
      const st: LoadState = {
        pigment: [bstate[o8]!, bstate[o8 + 1]!, bstate[o8 + 2]!],
        load: bstate[o8 + 3]!,
        loadMax: bstate[o8 + 7]!,
        wet: bstate[o8 + 4]!,
        tipMass: bstate[o8 + 5]!,
        hiding: bstate[o8 + 6]!,
        tip: [bstate[o8 + 8]!, bstate[o8 + 9]!, bstate[o8 + 10]!],
        tipHiding: bstate[o8 + 11]!,
      };
      for (const s of order[bi]!) {
        const o = s * SPLAT_FLOATS;
        const force = Math.min(g[o + 3]!, 1.5);
        const speed = Math.hypot(g[o + 4]!, g[o + 5]!);
        const st0 = steps[g[o + 7]!]!;
        // bristle_load.wgsl: paint transfers along the hair's own path.
        const travel = speed * Math.min(Math.max(st0.dt, 0.00025), 0.004);
        const ds =
          mix(st0.ds, Math.min(travel, st0.ds), HAIR_TRAVEL) * (0.55 + 0.45 / (1 + speed / 1200));
        // bristle_load.wgsl: read the canvas where the brush meets it, ahead of the hair.
        const lead = speed > 1 ? splatLead(g[o + 6]!) / Math.max(speed, 1e-3) : 0;
        const px = Math.min(this.w - 1, Math.max(0, Math.floor(g[o]! + g[o + 4]! * lead)));
        const py = Math.min(this.h - 1, Math.max(0, Math.floor(g[o + 1]! + g[o + 5]! * lead)));
        const q = py * this.w + px;
        // Under the hair itself: the wet film that predates this stroke.
        const hx = Math.min(this.w - 1, Math.max(0, Math.floor(g[o]!)));
        const hy = Math.min(this.h - 1, Math.max(0, Math.floor(g[o + 1]!)));
        const hq = hy * this.w + hx;
        const hereWet = liftWet(this.phys[hq * 4]!, this.phys[hq * 4 + 1]!);
        const qWet = liftWet(this.phys[q * 4]!, this.phys[q * 4 + 1]!);
        const under = Math.min(this.base[hq]!, this.height[hq]!) * hereWet;
        const r = stepLoad(
          st,
          preset,
          this.capacity,
          force,
          ds,
          {
            height: this.height[q]!,
            wet: this.phys[q * 4]!,
            liftWet: qWet,
            hold: filmHold(this.phys[hq * 4 + 1]!),
            pigment: [this.paint[q * 4]!, this.paint[q * 4 + 1]!, this.paint[q * 4 + 2]!],
            hiding: this.phys[q * 4 + 3]!,
            pickupCap:
              (Math.max(this.height[q]! * qWet, under) * splatArea(g[o + 2]!) * 0.5) / overlap,
            underFilm: under,
            hereFilm: this.height[hq]! * hereWet,
            spread: splatArea(g[o + 2]!) / overlap,
            under: {
              pigment: [this.paint[hq * 4]!, this.paint[hq * 4 + 1]!, this.paint[hq * 4 + 2]!],
              wet: this.phys[hq * 4]!,
              hiding: this.phys[hq * 4 + 3]!,
            },
          },
          this.pigment.mix,
        );
        sout[s * 8] = st.tip[0];
        sout[s * 8 + 1] = st.tip[1];
        sout[s * 8 + 2] = st.tip[2];
        sout[s * 8 + 3] = r.deposit;
        sout[s * 8 + 4] = r.pickup;
        sout[s * 8 + 5] = st.wet;
        sout[s * 8 + 6] = st.tipHiding;
        sout[s * 8 + 7] = st.tipMass / (this.capacity * TIP_FRACTION);
      }
      bstate[o8] = st.pigment[0];
      bstate[o8 + 1] = st.pigment[1];
      bstate[o8 + 2] = st.pigment[2];
      bstate[o8 + 3] = st.load;
      bstate[o8 + 4] = st.wet;
      bstate[o8 + 5] = st.tipMass;
      bstate[o8 + 6] = st.hiding;
      bstate[o8 + 8] = st.tip[0];
      bstate[o8 + 9] = st.tip[1];
      bstate[o8 + 10] = st.tip[2];
      bstate[o8 + 11] = st.tipHiding;
    }

    if (preset.medium === 'ink') {
      this.inkDeposit(g, count, sout);
      this.wash.advance(dt, this.film);
      return;
    }

    // ---- deposit.wgsl (per splat × pixels == per pixel × splats in index order)
    const kCov = this.params.kCov;
    const scatterLen = this.params.scatterLen;
    const GROUND: RGB = [0.82, 0.78, 0.7];
    const grooveCap = this.params.grooveCap;
    const grooveK = preset.groove;
    const P = this.paint;
    const H = this.height;
    const Q = this.phys;
    this.levelUnderBrush(g, count);
    // deposit.wgsl crumb (dry sticks only), dry_grain, film_relief (relief reads the snapshot levelUnderBrush took)
    const [cox, coy] = this.crumbOffset;
    const crumb = (px: number, py: number, film: number, fill: number) => {
      const qx = px + 0.5 + cox,
        qy = py + 0.5 + coy;
      const n = 0.6 * vnoise(qx / 2.3, qy / 2.3) + 0.4 * vnoise(qx / 5.7 + 31.7, qy / 5.7 + 11.3);
      const a =
        (preset.crumble ?? 0) *
        smoothstep(CRUMB_FILM_UM[0], CRUMB_FILM_UM[1], film) *
        (0.6 + 0.4 * (1 - fill));
      return Math.max(0, 1 + a * (2 * smoothstep(0.3, 0.7, n) - 1));
    };
    // deposit.wgsl dry_grain
    const tooth = preset.tooth;
    const dryGrain = (px: number, py: number) => {
      if (tooth <= 0) return 0;
      const qx = px + 0.5,
        qy = py + 0.5;
      const n = 0.65 * vnoise(qx / 1.3, qy / 1.3) + 0.35 * vnoise(qx / 3.1 + 17.1, qy / 3.1 + 5.3);
      return tooth * 0.8 * (n - 0.5);
    };
    const sH = this.sHeight;
    const filmRelief = (px: number, py: number) => {
      let sum = 0;
      for (let d = 0; d < 8; d++) {
        const ang = (d * TAU) / 8;
        const qx = Math.min(this.w - 1, Math.max(0, px + roundEven(Math.cos(ang) * 3)));
        const qy = Math.min(this.h - 1, Math.max(0, py + roundEven(Math.sin(ang) * 3)));
        sum += sH[qy * this.w + qx]!;
      }
      const sq = (py * this.w + px) * 4;
      const held = 1 - filmSoft(this.sPhys[sq]!, this.sPhys[sq + 1]!);
      return (
        Math.min(0.5, Math.max(-0.5, (sH[py * this.w + px]! - sum / 8) / RELIEF_REF_UM)) * held
      );
    };
    // deposit.wgsl: media meeting media, against the film this stroke met (read once per pixel from the
    // snapshot and the stroke base).
    const toolB = toolBinder(preset);
    const inherit = toolB > 1.5;
    const hard = preset.hardness ?? 0;
    const sQ = this.sPhys;
    const hPre = (q: number) => Math.min(this.base[q]!, sH[q]!);
    const sinkAt = (q: number) => filmSoft(sQ[q * 4]!, sQ[q * 4 + 1]!) * smoothstep(4, 40, hPre(q));
    const biteAt = (q: number) => {
      if (inherit) return 1;
      const hp = hPre(q);
      const wax = waxOf(sQ[q * 4 + 1]!);
      const oilWet = plastic(sQ[q * 4]!) * (1 - wax);
      const s =
        dustOf(toolB) * (0.95 * wax + 0.6 * oilWet) +
        waxOf(toolB) * (0.5 * wax * smoothstep(20, 120, hp) + 0.35 * dustOf(sQ[q * 4 + 1]!));
      return 1 - Math.min(0.9, Math.max(0, s * smoothstep(2, 20, hp)));
    };
    for (let s = 0; s < count; s++) {
      const o = s * SPLAT_FLOATS;
      const x = g[o]!;
      const y = g[o + 1]!;
      const r = g[o + 2]!;
      const force = Math.min(g[o + 3]!, 1.5);
      const dep0 = sout[s * 8 + 3]!;
      const pick0 = sout[s * 8 + 4]!;
      const bwet = sout[s * 8 + 5]!;
      const bhide = sout[s * 8 + 6]!;
      const fill = sout[s * 8 + 7]!;
      const norm = splatNorm(r);
      // deposit.wgsl paste_radius: the bead of paste a loaded hair drags
      const pasty = 1 - clamp01(Math.abs(preset.tooth) * 4);
      const rp = r * mix(1, PASTE_SPREAD, smoothstep(0.3, 0.9, fill) * pasty);
      const normP = splatNorm(rp);
      const x0 = Math.max(0, Math.floor(x - rp));
      const x1 = Math.min(this.w - 1, Math.ceil(x + rp));
      const y0 = Math.max(0, Math.floor(y - rp));
      const y1 = Math.min(this.h - 1, Math.ceil(y + rp));
      for (let py = y0; py <= y1; py++) {
        for (let px = x0; px <= x1; px++) {
          const dx = px + 0.5 - x;
          const dy = py + 0.5 - y;
          const dd = dx * dx + dy * dy;
          if (dd >= rp * rp) continue;
          const t = dd / (r * r);
          const hair = t < 1;
          const q = py * this.w + px;
          const w = hair ? splatKernel(t) / norm : 0;
          const wp = splatKernel(dd / (rp * rp)) / normP;
          let h = H[q]!;
          let cov = P[q * 4 + 3]!;
          const pick = pick0 * w;
          if (pick > 0) {
            h = Math.max(Math.min(h, filmHold(Q[q * 4 + 1]!)), h - pick);
            cov = Math.min(cov, 1 - Math.exp(-h / kCov));
          }
          const sink = sinkAt(q);
          const dryness = Math.max(tooth, 0) * (1 - SINK_K * sink);
          const burial = clamp01(h / (2 * this.reliefUm + 1));
          const surfaceTop =
            mix(this.substrate[q * 4]!, 0.5, 0.7 * dryness) * (1 - burial) +
            (0.5 + filmRelief(px, py) * Math.max(1 - smoothstep(0.2, 0.55, fill), dryness)) *
              burial +
            dryGrain(px, py);
          const thr = 1.1 - 1.3 * fill + dryness * (0.85 - 0.75 * force) + Math.min(tooth, 0) * 0.8;
          const band = (0.15 + 0.08 * Math.max(r - 1, 0)) * (1 + 2 * burial) * (1 + 0.4 * dryness);
          const gate = smoothstep(thr - band, thr + band, surfaceTop);
          const dep = Math.min(
            dep0 * wp * gate * biteAt(q) * crumb(px, py, h, fill),
            Math.max(0, MAX_FILM_UM - h),
          );
          if (dep > 0) {
            const hOld = h;
            const wetOld = Q[q * 4]!;
            const solvent = bwet * (WAX_SOLVE * waxOf(Q[q * 4 + 1]!) + dustOf(Q[q * 4 + 1]!));
            const mixDepth = Math.max(wetOld, solvent) * Math.min(hOld, dep * 1.5 + 4) * cov;
            let pig: RGB = [sout[s * 8]!, sout[s * 8 + 1]!, sout[s * 8 + 2]!];
            if (mixDepth > 1e-4)
              pig = this.pigment.mix([P[q * 4]!, P[q * 4 + 1]!, P[q * 4 + 2]!], mixDepth, pig, dep);
            const backing: RGB = [
              mix(GROUND[0], P[q * 4]!, cov),
              mix(GROUND[1], P[q * 4 + 1]!, cov),
              mix(GROUND[2], P[q * 4 + 2]!, cov),
            ];
            const filmHiding = Math.max(Q[q * 4 + 3]!, 0.2);
            const layerHiding =
              (bhide * dep + filmHiding * mixDepth) / Math.max(dep + mixDepth, 1e-4);
            const layered = this.pigment.layer(
              backing,
              pig,
              ((dep + mixDepth) * layerHiding) / scatterLen,
            );
            cov = 1 - (1 - cov) * Math.exp((-dep * (preset.hidingGain ?? 1)) / kCov);
            P[q * 4] = layered[0];
            P[q * 4 + 1] = layered[1];
            P[q * 4 + 2] = layered[2];
            h = hOld + dep;
            let wetNew = clamp01((wetOld * hOld + bwet * dep) / Math.max(h, 1e-4));
            if (hOld < 4) wetNew *= 1 - this.substrate[q * 4 + 1]! * 0.35;
            Q[q * 4] = wetNew;
            if (!inherit)
              Q[q * 4 + 1] = Math.min(
                1,
                Math.max(-1, (Q[q * 4 + 1]! * hOld + toolB * dep) / Math.max(h, 1e-4)),
              );
            Q[q * 4 + 2] = mix(Q[q * 4 + 2]!, preset.finish, dep / Math.max(h, 1e-4));
            Q[q * 4 + 3] = (filmHiding * hOld + bhide * dep) / Math.max(h, 1e-4);
          }
          if (hair && h > 0.5 && Q[q * 4]! > 0.02) {
            const gk = grooveK * force * Q[q * 4]! * Math.min(h, grooveCap);
            h = Math.max(0, h - gk * grooveKernel(t));
          }
          // deposit.wgsl scratch and burnish
          const cut = (hard * force * sink) / overlap;
          if (hair && cut > 1e-4 && h > 1) {
            const gs = SCRATCH_K * cut * Math.min(h, SCRATCH_CAP_UM);
            h = Math.max(0, h - gs * grooveKernel(t));
            h *= 1 - SCRATCH_LIFT * cut * splatKernel(t);
            cov = Math.min(cov, 1 - Math.exp(-h / kCov));
          }
          if (hair && !inherit) {
            const bk =
              (BURNISH_K * hard * Math.min(force, 1) * waxOf(toolB) * waxOf(Q[q * 4 + 1]!)) /
              overlap;
            Q[q * 4 + 2] = mix(Q[q * 4 + 2]!, Math.min(Q[q * 4 + 2]!, BURNISH_ROUGH), bk);
          }
          H[q] = h;
          P[q * 4 + 3] = cov;
        }
      }
    }

    if (this.params.passes.displace) this.displace(g, count, dt, steps.length, preset.tooth);
    if (this.params.passes.paste) this.paste(g, count, preset);
    if (this.params.passes.mixwet) this.mixwet(g, count);
  }

  /**
   * ink_deposit.wgsl: the hairs lay ink and water into the wash instead of a film. A hair running dry only
   * touches the high fibres (flying white), like the dry-brush gate of deposit.wgsl.
   */
  private inkDeposit(g: Float32Array, count: number, sout: Float32Array): void {
    for (let s = 0; s < count; s++) {
      const o = s * SPLAT_FLOATS;
      const x = g[o]!;
      const y = g[o + 1]!;
      const r = g[o + 2]!;
      const dep0 = sout[s * 8 + 3]!;
      if (dep0 <= 0) continue;
      const water = sout[s * 8 + 5]!;
      const hide = sout[s * 8 + 6]!;
      const fill = sout[s * 8 + 7]!;
      const pig: RGB = [sout[s * 8]!, sout[s * 8 + 1]!, sout[s * 8 + 2]!];
      const norm = splatNorm(r);
      const thr = 1 - 1.6 * fill;
      const band = 0.25 + 0.08 * Math.max(r - 1, 0);
      const dense = mix(WASH.DRY_DENSE, 1, smoothstep(0.15, 0.9, fill));
      const x0 = Math.max(0, Math.floor(x - r));
      const x1 = Math.min(this.w - 1, Math.ceil(x + r));
      const y0 = Math.max(0, Math.floor(y - r));
      const y1 = Math.min(this.h - 1, Math.ceil(y + r));
      for (let py = y0; py <= y1; py++) {
        for (let px = x0; px <= x1; px++) {
          const dx = px + 0.5 - x;
          const dy = py + 0.5 - y;
          const t = (dx * dx + dy * dy) / (r * r);
          if (t >= 1) continue;
          const q = py * this.w + px;
          const gate = smoothstep(thr - band, thr + band, this.substrate[q * 4]!);
          // ink_deposit.wgsl: a film that sheds water refuses most of the liquid.
          const take = 1 - INK_SHED * waterResist(this.height[q]!, this.phys[q * 4 + 1]!);
          this.wash.deposit(
            q,
            ((dep0 * splatKernel(t)) / norm) * gate * take,
            water,
            pig,
            hide,
            dense,
          );
        }
      }
    }
  }

  /**
   * deposit.wgsl level_under_brush: before this batch deposits, the pressed
   * hairs flatten the wet relief under them (mean of the wet film on two rings,
   * read from the state before the batch).
   */
  private levelUnderBrush(g: Float32Array, count: number): void {
    const { w, h } = this;
    const fmax = this.velW;
    fmax.fill(0);
    let bx0 = w,
      by0 = h,
      bx1 = -1,
      by1 = -1;
    for (let s = 0; s < count; s++) {
      const o = s * SPLAT_FLOATS;
      const x = g[o]!;
      const y = g[o + 1]!;
      // The widest paste bead (deposit.wgsl fmax).
      const r = g[o + 2]! * PASTE_SPREAD;
      const f = Math.min(g[o + 3]!, 1.5);
      const x0 = Math.max(0, Math.floor(x - r));
      const x1 = Math.min(w - 1, Math.ceil(x + r));
      const y0 = Math.max(0, Math.floor(y - r));
      const y1 = Math.min(h - 1, Math.ceil(y + r));
      bx0 = Math.min(bx0, x0);
      by0 = Math.min(by0, y0);
      bx1 = Math.max(bx1, x1);
      by1 = Math.max(by1, y1);
      for (let py = y0; py <= y1; py++)
        for (let px = x0; px <= x1; px++) {
          const dx = px + 0.5 - x;
          const dy = py + 0.5 - y;
          if (dx * dx + dy * dy < r * r) {
            const q = py * w + px;
            if (f > fmax[q]!) fmax[q] = f;
          }
        }
    }
    if (bx1 < bx0) return;
    this.snapshot();
    const sH = this.sHeight;
    const sQ = this.sPhys;
    const soft = (q: number) => filmSoft(sQ[q * 4]!, sQ[q * 4 + 1]!);
    for (let py = by0; py <= by1; py++)
      for (let px = bx0; px <= bx1; px++) {
        const q = py * w + px;
        const hq = sH[q]!;
        const k0 = LEVEL_UNDER_BRUSH * Math.min(fmax[q]!, 1) * soft(q);
        if (k0 < 1e-3 || hq < 0.5) continue;
        let sum = 0;
        let ws = 0;
        for (let d = 0; d < 8; d++) {
          const ang = (d * TAU) / 8;
          for (let ring = 1; ring <= 2; ring++) {
            const qx = Math.min(w - 1, Math.max(0, px + Math.round(Math.cos(ang) * ring * 2)));
            const qy = Math.min(h - 1, Math.max(0, py + Math.round(Math.sin(ang) * ring * 2)));
            const qq = qy * w + qx;
            const wq = soft(qq);
            sum += sH[qq]! * wq;
            ws += wq;
          }
        }
        if (ws < 1e-3) continue;
        this.height[q] = mix(hq, sum / ws, (k0 * ws) / 16);
      }
  }

  /** displace.wgsl mobile_fraction */
  private mobile(q: number, Q: Float32Array, tooth: number): number {
    return filmMobile(Q[q * 4]!, Q[q * 4 + 1]!, tooth);
  }

  /* ---- paste.wgsl -------------------------------------------------- */
  private paste(g: Float32Array, count: number, preset: BrushPreset): void {
    const { w, h } = this;
    const vx = this.velX,
      vy = this.velY,
      vw = this.velW;
    vx.fill(0);
    vy.fill(0);
    vw.fill(0);
    let bx0 = w,
      by0 = h,
      bx1 = 0,
      by1 = 0;
    for (let s = 0; s < count; s++) {
      const o = s * SPLAT_FLOATS;
      const x = g[o]!;
      const y = g[o + 1]!;
      const r = g[o + 2]! * 1.6;
      const f = Math.min(g[o + 3]!, 1.5);
      const x0 = Math.max(0, Math.floor(x - r));
      const x1 = Math.min(w - 1, Math.ceil(x + r));
      const y0 = Math.max(0, Math.floor(y - r));
      const y1 = Math.min(h - 1, Math.ceil(y + r));
      bx0 = Math.min(bx0, x0);
      by0 = Math.min(by0, y0);
      bx1 = Math.max(bx1, x1);
      by1 = Math.max(by1, y1);
      for (let py = y0; py <= y1; py++)
        for (let px = x0; px <= x1; px++) {
          const dx = px + 0.5 - x;
          const dy = py + 0.5 - y;
          const t = (dx * dx + dy * dy) / (r * r);
          if (t >= 1) continue;
          const wk = splatKernel(t) * f;
          const q = py * w + px;
          vx[q]! += g[o + 4]! * wk;
          vy[q]! += g[o + 5]! * wk;
          vw[q]! += wk;
        }
    }
    if (bx1 < bx0) return;
    this.snapshot();
    const sH = this.sHeight,
      sQ = this.sPhys;
    const at = (x: number, y: number) =>
      Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x));
    const sigma = PASTE_REACH * 0.5;
    for (let py = by0; py <= by1; py++)
      for (let px = bx0; px <= bx1; px++) {
        const q = py * w + px;
        const ws = vw[q]!;
        if (ws < 1e-4) continue;
        const mx = vx[q]! / ws,
          my = vy[q]! / ws;
        const speed = Math.hypot(mx, my);
        const still = speed < 1;
        const hq = sH[q]!;
        const mob = plastic(sQ[q * 4]!);
        if (mob < 1e-3 || hq < 0.1) continue;
        const dx = still ? 1 : mx / speed,
          dy = still ? 0 : my / speed;
        const lineMean = (ux: number, uy: number) => {
          let sum = 0,
            wsum = 0;
          for (let k = -PASTE_REACH; k <= PASTE_REACH; k++) {
            const qq = at(px + roundEven(ux * k), py + roundEven(uy * k));
            const wk = Math.exp((-0.5 * k * k) / (sigma * sigma)) * plastic(sQ[qq * 4]!);
            sum += sH[qq]! * wk;
            wsum += wk;
          }
          return wsum < 1e-4 ? hq : sum / wsum;
        };
        const along = lineMean(dx, dy);
        const across = lineMean(-dy, dx);
        const contact = clamp01(ws) * mob;
        const press = (preset.press ?? 0) * contact;
        const shear = still ? press : PASTE_SHEAR * contact;
        let top = mix(mix(hq, along, shear), across, press * (1 - shear * 0.5));
        let around = 0;
        for (let k = 0; k < 8; k++) {
          const a = (k * Math.PI * 2) / 8;
          around +=
            sH[
              at(
                px + roundEven(Math.cos(a) * PASTE_YIELD_RING),
                py + roundEven(Math.sin(a) * PASTE_YIELD_RING),
              )
            ]!;
        }
        const excess = top - around * 0.125 - PASTE_YIELD_UM;
        if (excess > 0) top -= excess * PASTE_SLUMP * contact;
        const hDry = hq * (1 - sQ[q * 4]!);
        const hn = Math.max(top, hDry);
        const wet = clamp01((hn - hDry) / Math.max(hn, 1e-4));
        this.height[q] = hn;
        this.phys[q * 4] = wet;
      }
  }

  /* ---- displace.wgsl ------------------------------------------------ */
  private displace(
    g: Float32Array,
    count: number,
    dt: number,
    substeps: number,
    tooth: number,
  ): void {
    const { w, h } = this;
    this.velX.fill(0);
    this.velY.fill(0);
    this.velW.fill(0);
    this.subMin.fill(1e9);
    this.subMax.fill(-1);
    let bx0 = w,
      by0 = h,
      bx1 = 0,
      by1 = 0;
    for (let s = 0; s < count; s++) {
      const o = s * SPLAT_FLOATS;
      const x = g[o]!;
      const y = g[o + 1]!;
      const r = g[o + 2]! * 1.6;
      const f = Math.min(g[o + 3]!, 1.5);
      const vx = g[o + 4]!;
      const vy = g[o + 5]!;
      const x0 = Math.max(0, Math.floor(x - r));
      const x1 = Math.min(w - 1, Math.ceil(x + r));
      const y0 = Math.max(0, Math.floor(y - r));
      const y1 = Math.min(h - 1, Math.ceil(y + r));
      bx0 = Math.min(bx0, x0);
      by0 = Math.min(by0, y0);
      bx1 = Math.max(bx1, x1);
      by1 = Math.max(by1, y1);
      for (let py = y0; py <= y1; py++) {
        for (let px = x0; px <= x1; px++) {
          const dx = px + 0.5 - x;
          const dy = py + 0.5 - y;
          const t = (dx * dx + dy * dy) / (r * r);
          if (t >= 1) continue;
          const wk = splatKernel(t) * f;
          const q = py * w + px;
          const radial = (60 * f * Math.sqrt(t)) / Math.max(r, 0.5);
          this.velX[q]! += (vx + dx * radial) * wk;
          this.velY[q]! += (vy + dy * radial) * wk;
          this.velW[q]! += wk;
          const si = g[o + 7]!;
          if (si < this.subMin[q]!) this.subMin[q] = si;
          if (si > this.subMax[q]!) this.subMax[q] = si;
        }
      }
    }
    if (bx1 < bx0) return;
    this.snapshot();
    const P = this.paint,
      H = this.height,
      Q = this.phys;
    const sP = this.sPaint,
      sH = this.sHeight,
      sQ = this.sPhys;
    const gain = this.params.displaceGain;
    for (let py = by0; py <= by1; py++) {
      for (let px = bx0; px <= bx1; px++) {
        const q = py * w + px;
        const wsum = this.velW[q]!;
        if (wsum < 1e-4) continue;
        const vx = this.velX[q]! / wsum;
        const vy = this.velY[q]! / wsum;
        const hq = sH[q]!;
        const mob = this.mobile(q, sQ, tooth) * gain;
        if (mob < 1e-3 || hq < 0.1) continue;
        // displace.wgsl: only the substeps that touched this pixel count.
        const contact = clamp01((this.subMax[q]! - this.subMin[q]! + 1) / Math.max(substeps, 1));
        let dxp = vx * dt * contact * mob * 0.5;
        let dyp = vy * dt * contact * mob * 0.5;
        const dl = Math.hypot(dxp, dyp);
        const maxD = 3 * contact;
        if (dl > maxD) {
          dxp *= maxD / dl;
          dyp *= maxD / dl;
        }
        const srcx = px + 0.5 - dxp;
        const srcy = py + 0.5 - dyp;
        const sx0 = Math.min(w - 2, Math.max(0, Math.floor(srcx - 0.5)));
        const sy0 = Math.min(h - 2, Math.max(0, Math.floor(srcy - 0.5)));
        const fx = clamp01(srcx - 0.5 - sx0);
        const fy = clamp01(srcy - 0.5 - sy0);
        const i00 = sy0 * w + sx0,
          i10 = i00 + 1,
          i01 = i00 + w,
          i11 = i01 + 1;
        const bl = (A: Float32Array, c: number, k: number) =>
          mix(
            mix(A[i00 * k + c]!, A[i10 * k + c]!, fx),
            mix(A[i01 * k + c]!, A[i11 * k + c]!, fx),
            fy,
          );
        const hs = bl(sH, 0, 1);
        const ps: RGB = [bl(sP, 0, 4), bl(sP, 1, 4), bl(sP, 2, 4)];
        const pa = bl(sP, 3, 4);
        const qsw = bl(sQ, 0, 4);
        const qsb = bl(sQ, 1, 4);
        const mobSrc = filmMobile(qsw, qsb, tooth);
        const hStatic = hq * (1 - mob);
        const hMobile = hs * mobSrc;
        let hNew = Math.min(hStatic + hMobile, Math.max(hq, hs));
        const press = clamp01(wsum) * mob * 0.3 * contact;
        if (press > 1e-3) {
          const lx = Math.min(w - 2, Math.max(1, px));
          const ly = Math.min(h - 2, Math.max(1, py));
          const lq = ly * w + lx;
          const hm = 0.25 * (sH[lq + 1]! + sH[lq - 1]! + sH[lq + w]! + sH[lq - w]!);
          hNew = mix(hNew, hm, press);
        }
        let pig: RGB = [sP[q * 4]!, sP[q * 4 + 1]!, sP[q * 4 + 2]!];
        if (hMobile > 1e-3) pig = this.pigment.mix(pig, Math.max(hStatic, 1e-3), ps, hMobile);
        const cov = Math.max(sP[q * 4 + 3]!, pa * clamp01(hMobile / (hMobile + 2)));
        const wet = clamp01((sQ[q * 4]! * hStatic + qsw * hMobile) / Math.max(hNew, 1e-4));
        P[q * 4] = pig[0];
        P[q * 4 + 1] = pig[1];
        P[q * 4 + 2] = pig[2];
        P[q * 4 + 3] = cov;
        H[q] = hNew;
        Q[q * 4] = wet;
        // displace.wgsl: the binder travels with the paint that moves.
        Q[q * 4 + 1] = Math.min(
          1,
          Math.max(
            -1,
            (sQ[q * 4 + 1]! * hStatic + qsb * hMobile) / Math.max(hStatic + hMobile, 1e-4),
          ),
        );
      }
    }
  }

  /* ---- mixwet.wgsl -------------------------------------------------- */
  private mixwet(g: Float32Array, count: number): void {
    const { w, h } = this;
    let bx0 = w,
      by0 = h,
      bx1 = 0,
      by1 = 0;
    for (let s = 0; s < count; s++) {
      const o = s * SPLAT_FLOATS;
      const r = g[o + 2]! + 6;
      bx0 = Math.min(bx0, Math.floor(g[o]! - r));
      by0 = Math.min(by0, Math.floor(g[o + 1]! - r));
      bx1 = Math.max(bx1, Math.ceil(g[o]! + r));
      by1 = Math.max(by1, Math.ceil(g[o + 1]! + r));
    }
    bx0 = Math.max(1, bx0);
    by0 = Math.max(1, by0);
    bx1 = Math.min(w - 2, bx1);
    by1 = Math.min(h - 2, by1);
    if (bx1 < bx0) return;
    this.snapshot();
    const P = this.paint,
      H = this.height,
      sP = this.sPaint,
      sH = this.sHeight,
      sQ = this.sPhys;
    const gain = this.params.mixGain;
    const level = this.params.leveling;
    const offs = [1, -1, w, -w];
    for (let py = by0; py <= by1; py++) {
      for (let px = bx0; px <= bx1; px++) {
        const q = py * w + px;
        const wet = sQ[q * 4]!;
        const cov0 = sP[q * 4 + 3]!;
        const hq = sH[q]!;
        if (wet < 0.02 || cov0 < 0.01 || hq < 0.1) continue;
        let pig: RGB = [sP[q * 4]!, sP[q * 4 + 1]!, sP[q * 4 + 2]!];
        let mass = hq;
        let lap = 0;
        let cov = cov0;
        for (const d of offs) {
          const n = q + d;
          const hn = sH[n]!;
          const wgt = Math.min(wet, sQ[n * 4]!) * sP[n * 4 + 3]! * gain;
          if (wgt > 1e-4 && hn > 0.1) {
            const m = hn * wgt;
            pig = this.pigment.mix(pig, mass, [sP[n * 4]!, sP[n * 4 + 1]!, sP[n * 4 + 2]!], m);
            mass += m;
            cov = Math.max(cov, sP[n * 4 + 3]! * wgt);
          }
          lap += hn - hq;
        }
        const mob = wet * (1 - viscosity(wet));
        P[q * 4] = pig[0];
        P[q * 4 + 1] = pig[1];
        P[q * 4 + 2] = pig[2];
        P[q * 4 + 3] = cov;
        H[q] = Math.max(0, hq + lap * 0.25 * level * mob);
      }
    }
  }

  private snapshot(): void {
    this.sPaint.set(this.paint);
    this.sHeight.set(this.height);
    this.sPhys.set(this.phys);
  }

  /* ---- dry.wgsl ----------------------------------------------------- */
  dry(seconds: number): void {
    const Q = this.phys;
    for (let q = 0; q < this.w * this.h; q++) {
      const wet0 = Q[q * 4]!;
      if (wet0 < 1e-4) continue;
      const tau = this.params.wetTau * (0.5 + this.height[q]! / 80);
      // dry.wgsl: wax does not oxidise; a pastel film keeps WAX_TACK of its wetness.
      const wet = Math.max(
        wet0 * Math.exp(-seconds / Math.max(tau, 1)),
        Math.min(wet0, WAX_TACK * waxOf(Q[q * 4 + 1]!)),
      );
      const dried = wet0 - wet;
      Q[q * 4] = wet;
      Q[q * 4 + 2] = Math.min(Q[q * 4 + 2]! + 0.1 * dried, 1);
    }
    this.docTime += seconds;
  }

  /* ---- shade.wgsl --------------------------------------------------- */
  private totalHeight(px: number, py: number): number {
    const x = Math.min(this.w - 1, Math.max(0, px));
    const y = Math.min(this.h - 1, Math.max(0, py));
    const q = y * this.w + x;
    const h = this.height[q]!;
    const relief = this.reliefUm;
    const burial = clamp01(h / (2 * relief + 1));
    return (
      h * this.look.heightScale + this.substrate[q * 4]! * relief * this.look.weave * (1 - burial)
    );
  }

  computeShade(): void {
    const pitch = Math.max(this.pxPitch, 1);
    const S = this.shade;
    for (let py = 0; py < this.h; py++) {
      for (let px = 0; px < this.w; px++) {
        const H = (dx: number, dy: number) => this.totalHeight(px + dx, py + dy);
        const h00 = H(-1, -1),
          h10 = H(0, -1),
          h20 = H(1, -1);
        const h01 = H(-1, 0),
          h11 = H(0, 0),
          h21 = H(1, 0);
        const h02 = H(-1, 1),
          h12 = H(0, 1),
          h22 = H(1, 1);
        const sdx = (h20 + 2 * h21 + h22 - (h00 + 2 * h01 + h02)) / (8 * pitch);
        const sdy = (h02 + 2 * h12 + h22 - (h00 + 2 * h10 + h20)) / (8 * pitch);
        // shade.wgsl FINE_GAIN / BODY_GAIN: hair grooves plus the body slopes over 3 and 6 px.
        const b3x = (H(3, 0) - H(-3, 0)) / (6 * pitch);
        const b3y = (H(0, 3) - H(0, -3)) / (6 * pitch);
        const b6x = (H(6, 0) - H(-6, 0)) / (12 * pitch);
        const b6y = (H(0, 6) - H(0, -6)) / (12 * pitch);
        const dx = mix(sdx, (h21 - h01) / (2 * pitch), 0.4) * 1.0 + (0.6 * b3x + 0.4 * b6x) * 0.45;
        const dy = mix(sdy, (h12 - h10) / (2 * pitch), 0.4) * 1.0 + (0.6 * b3y + 0.4 * b6y) * 0.45;
        const len = Math.hypot(dx, dy, 1);
        let occ = 0;
        for (let d = 0; d < 8; d++) {
          const ang = (d * TAU) / 8;
          const cx = Math.cos(ang),
            cy = Math.sin(ang);
          let horizon = 0;
          for (let s = 0; s < 7; s++) {
            const dist = 1.5 * Math.pow(1.55, s);
            const hs = this.totalHeight(px + roundEven(cx * dist), py + roundEven(cy * dist));
            const slope = (hs - h11) / (dist * pitch);
            const fall = (1 - (dist / 22) * (dist / 22)) * (0.4 + 0.6 * smoothstep(1, 6, dist));
            horizon = Math.max(horizon, (slope / Math.sqrt(1 + slope * slope)) * fall);
          }
          occ += horizon;
        }
        const o = (py * this.w + px) * 4;
        S[o] = -dx / len;
        S[o + 1] = -dy / len;
        S[o + 2] = clamp01(1 - (occ / 8) * 1.5);
        S[o + 3] = 0;
      }
    }
  }

  /* ---- render.wgsl -------------------------------------------------- */
  render(
    light: StudioLightInput,
    mode: 'rendered' | 'height' | 'pigment' | 'wetness' | 'normals' = 'rendered',
    exposure = 1,
  ): Uint8Array {
    this.look = { heightScale: (light.depth ?? 1) * IMPASTO_GAIN, weave: light.weave ?? 1 };
    this.computeShade();
    const out = new Uint8Array(this.w * this.h * 3);
    const hScale = this.look.heightScale;
    const gloss = light.gloss ?? 1;
    const aoK = light.ao ?? 1;
    const shadowK = light.shadow ?? 1;
    const ground = groundLinear(this.spec.ground ?? DEFAULT_GROUND);
    const [lx, ly, lz] = lightDirection(light, 0);
    const i0 = light.intensity * 1.7;
    const [fx, fy, fz] = lightDirection(
      { azimuth: light.azimuth + Math.PI * 0.85, elevation: Math.PI * 0.4 },
      0,
    );
    const i1 = light.intensity * 0.5;
    const srgb = (c: number) =>
      c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(Math.max(c, 0), 1 / 2.4) - 0.055;
    // Hue-preserving shoulder (render.wgsl tonemap).
    const tonemap = (c: number[]): number[] => {
      const knee = 0.82;
      const m = Math.max(c[0]!, c[1]!, c[2]!);
      if (m <= knee) return c.map((x) => Math.max(x, 0));
      const room = 1 - knee;
      const mapped = knee + room * (1 - Math.exp(-(m - knee) / room));
      const excess = clamp01((m - 1) * 0.35);
      return c.map((x) => clamp01(mix((x * mapped) / m, mapped, excess)));
    };
    // studio_env (render.wgsl)
    const keyH = Math.hypot(lx, ly);
    const kdx = keyH > 1e-3 ? lx / keyH : 0;
    const kdy = keyH > 1e-3 ? ly / keyH : 1;
    const el = (52 * Math.PI) / 180;
    const wx = kdx * Math.cos(el),
      wy = kdy * Math.cos(el),
      wz = Math.sin(el);
    const studioEnv = (rx: number, ry: number, rz: number, rgh: number) => {
      const rl = Math.hypot(rx, ry, rz) || 1;
      const cosA = (rx * wx + ry * wy + rz * wz) / rl;
      const radius = (20 * Math.PI) / 180;
      const soft = (8 * Math.PI) / 180 + rgh * ((55 * Math.PI) / 180);
      const ang = Math.acos(Math.min(1, Math.max(-1, cosA)));
      const win = 1 - smoothstep(radius - soft, radius + soft, ang);
      const spread = (radius * radius) / ((radius + soft) * (radius + soft));
      const room = 0.06 + 0.06 * clamp01(rz / rl);
      return room + win * 1.5 * mix(1, spread, 0.7);
    };
    const wrapNl = (d: number, w: number) => Math.max((d + w) / (1 + w), 0);
    const hash2 = (x: number, y: number) => {
      let qx = fract(x * 123.34);
      let qy = fract(y * 456.21);
      const d = qx * (qx + 45.32) + qy * (qy + 45.32);
      qx += d;
      qy += d;
      return fract(qx * qy);
    };
    for (let q = 0; q < this.w * this.h; q++) {
      const P = this.paint,
        Q = this.phys,
        S = this.shade,
        U = this.substrate;
      // render.wgsl layer composite (one layer here): the film over the ground.
      const subB = U[q * 4 + 2]!,
        subR = U[q * 4]!;
      const lin = ground.map((c) => c * (0.9 + 0.1 * subB) * (0.94 + 0.06 * subR));
      const hgt = this.height[q]!;
      const cov = clamp01(P[q * 4 + 3]!);
      const opacity =
        1 -
        Math.exp((-hgt * Math.max(Q[q * 4 + 3]!, 0.2)) / Math.max(this.params.scatterLen, 1e-3));
      const alb = [0, 1, 2].map((ch) => {
        const filt = Math.min(1, Math.max(0, P[q * 4 + ch]! / GROUND_REF[ch]!));
        const film = mix(lin[ch]! * filt, P[q * 4 + ch]!, opacity);
        return mix(lin[ch]!, film, cov);
      });
      const wet = cov * clamp01(Q[q * 4]!);
      const finish = mix(0.4, Q[q * 4 + 2]!, cov);
      const nx = S[q * 4]!,
        ny = S[q * 4 + 1]!;
      const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
      const aoRaw = clamp01(1 - (1 - S[q * 4 + 2]!) * aoK);
      const ao = mix(aoRaw, 1 - (1 - aoRaw) * 0.6, cov);
      let r = 0,
        g = 0,
        b = 0;
      if (mode === 'height') {
        const t = clamp01(hgt / 400);
        const tick = (fract(hgt / 25) > 0.92 ? 1 : 0) * 0.12;
        r = g = b = srgb(t * 0.9 + 0.05 - tick);
      } else if (mode === 'pigment') {
        r = srgb(alb[0]!);
        g = srgb(alb[1]!);
        b = srgb(alb[2]!);
      } else if (mode === 'wetness') {
        const x = cov > 0.001 ? wet : -1;
        if (x < 0) r = g = b = srgb(0.08);
        else {
          r = srgb(smoothstep(0.3, 0.9, x));
          g = srgb(smoothstep(0.1, 0.6, x) * (1 - smoothstep(0.8, 1, x)));
          b = srgb(1 - smoothstep(0, 0.5, x));
        }
      } else if (mode === 'normals') {
        r = nx * 0.5 + 0.5;
        g = ny * 0.5 + 0.5;
        b = nz * 0.5 + 0.5;
      } else {
        const grain = hash2(q % this.w, Math.floor(q / this.w)) - 0.5;
        const roughPaint =
          Math.min(1, Math.max(0.22, finish)) *
          mix(1, 0.85, wet) *
          (1 + 0.35 * grain) *
          (1.3 - 0.3 * gloss);
        const rough = Math.min(1, Math.max(0.05, mix(0.85, roughPaint, cov)));
        const specK = gloss * cov + (1 - cov);
        const f0 = mix(0.02, mix(0.03, 0.045, wet), cov);
        const wrapK = cov * 0.06;
        const flatIrr = i0 * wrapNl(lz, wrapK) + i1 * wrapNl(fz, wrapK) + 0.33;
        const norm = i0 / 1.7 / Math.max(flatIrr, 1e-3);
        const spec = (lx: number, ly: number, lz: number, rgh: number) => {
          const nl = Math.max(nx * lx + ny * ly + nz * lz, 0);
          const nv = Math.max(nz, 1e-4);
          const hl = Math.hypot(lx, ly, lz + 1);
          const hx = lx / hl,
            hy = ly / hl,
            hz = (lz + 1) / hl;
          const nh = Math.max(nx * hx + ny * hy + nz * hz, 0);
          const vh = Math.max(hz, 0);
          const a = Math.max(rgh * rgh, 0.002);
          const a2 = a * a;
          const dd = nh * nh * (a2 - 1) + 1;
          const D = a2 / (Math.PI * dd * dd);
          const k = ((rgh + 1) * (rgh + 1)) / 8;
          const G = (nv / (nv * (1 - k) + k)) * (nl / (nl * (1 - k) + k));
          const F = f0 + (1 - f0) * Math.pow(1 - vh, 5);
          return { s: ((D * G * F) / (4 * nv * nl + 1e-4)) * nl, nl };
        };
        // key_shadow (render.wgsl)
        let shadow = 1;
        {
          const horiz = Math.hypot(lx, ly);
          if (horiz >= 1e-3) {
            const dx = lx / horiz;
            const dy = ly / horiz;
            const tanEl = lz / horiz;
            const px = q % this.w;
            const py = Math.floor(q / this.w);
            let occ = 0;
            for (let i = 0; i < 7; i++) {
              const dist = 1.5 * Math.pow(1.55, i);
              const sx = Math.min(this.w - 1, Math.max(0, Math.floor(px + 0.5 + dx * dist)));
              const sy = Math.min(this.h - 1, Math.max(0, Math.floor(py + 0.5 + dy * dist)));
              const rise =
                ((this.height[sy * this.w + sx]! - hgt) * hScale) / (dist * this.pxPitch);
              occ = Math.max(occ, rise - tanEl);
            }
            shadow = 1 - Math.max(0, Math.min(occ * 1.4 * shadowK, 0.5 * shadowK, 0.85));
          }
        }
        const i0s = i0 * shadow;
        const k0 = spec(lx, ly, lz, rough);
        const k1 = spec(fx, fy, fz, Math.max(rough, 0.25));
        const amb = 0.33 * ao * (0.65 + 0.35 * nz);
        // Environment reflection: r = reflect(-v, n) with v = +z.
        const rx = 2 * nz * nx,
          ry = 2 * nz * ny,
          rz = 2 * nz * nz - 1;
        const fres = f0 + (1 - f0) * Math.pow(1 - Math.max(nz, 1e-3), 5);
        const specEnv = fres * studioEnv(rx, ry, rz, rough) * i0 * mix(0.35, 1, ao) * cov * gloss;
        const c = alb.map(
          (al) =>
            (al * amb +
              al * wrapNl(nx * lx + ny * ly + nz * lz, wrapK) * i0s * mix(1, ao, 0.5) +
              k0.s * i0s * 0.8 * specK +
              al * wrapNl(nx * fx + ny * fy + nz * fz, wrapK) * i1 * ao +
              k1.s * i1 * 0.3 * specK +
              specEnv) *
            norm *
            exposure,
        );
        const t = tonemap(c);
        r = srgb(t[0]!);
        g = srgb(t[1]!);
        b = srgb(t[2]!);
      }
      out[q * 3] = Math.round(clamp01(r) * 255);
      out[q * 3 + 1] = Math.round(clamp01(g) * 255);
      out[q * 3 + 2] = Math.round(clamp01(b) * 255);
    }
    return out;
  }

  /** Summary statistics for tests. */
  stats(): {
    paintedPx: number;
    maxHeight: number;
    meanHeight: number;
    totalVolume: number;
    meanWet: number;
  } {
    let painted = 0,
      maxH = 0,
      sum = 0,
      wetSum = 0;
    for (let q = 0; q < this.w * this.h; q++) {
      const h = this.height[q]!;
      if (this.paint[q * 4 + 3]! > 0.05) {
        painted++;
        wetSum += this.phys[q * 4]!;
      }
      if (h > maxH) maxH = h;
      sum += h;
    }
    return {
      paintedPx: painted,
      maxHeight: maxH,
      meanHeight: painted ? sum / painted : 0,
      totalVolume: sum,
      meanWet: painted ? wetSum / painted : 0,
    };
  }
}
