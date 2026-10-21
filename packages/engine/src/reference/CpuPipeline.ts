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
import type { BrushLoad, StrokeSample, StudioLight } from '@linseed/schema';
import {
  BrushSimulator,
  SPLAT_FLOATS,
  BRISTLE_STATE_FLOATS,
  initialBristleState,
  stepLoad,
  type LoadState,
  type Substep,
} from '../brush/BristleModel';
import { brushCapacity, TIP_FRACTION, type BrushPreset } from '../brush/presets';
import { kmLiteMath, type PigmentMath, type RGB } from '../pigment/PigmentMath';
import { StrokeScheduler } from '../stroke/StrokeScheduler';
import { DEFAULT_SIM_PARAMS, type SimParams } from '../stroke/SimParams';
import { SUBSTRATE_PRESETS } from '../canvas/CanvasState';
import { lightDirection } from '../render/light';
import { MAX_SUBSTEPS_PER_BATCH } from '../stroke/constants';
import type { CanvasSpec } from '@linseed/schema';

const TAU = Math.PI * 2;
const fract = (x: number) => x - Math.floor(x);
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

function hash21(x: number, y: number): number {
  let qx = fract(x * 123.34);
  let qy = fract(y * 456.21);
  const d = qx * (qx + 45.32) + qy * (qy + 45.32);
  qx += d;
  qy += d;
  return fract(qx * qy);
}

function vnoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash21(ix, iy);
  const b = hash21(ix + 1, iy);
  const c = hash21(ix, iy + 1);
  const d = hash21(ix + 1, iy + 1);
  return mix(mix(a, b, ux), mix(c, d, ux), uy);
}

export interface CpuOptions {
  width: number;
  height: number;
  pxPitchUm?: number;
  substratePreset?: CanvasSpec['substratePreset'];
  seed?: number;
  params?: Partial<SimParams>;
  pigment?: PigmentMath;
}

export interface StrokeSpec {
  preset: BrushPreset;
  size: number;
  load: BrushLoad;
  samples: StrokeSample[];
  seed?: number;
}

export class CpuPipeline {
  readonly w: number;
  readonly h: number;
  readonly pxPitch: number;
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
  private docTime = 0;
  private capacity = 0;
  private wetUntil = 0;
  // scratch
  private sPaint: Float32Array;
  private sHeight: Float32Array;
  private sPhys: Float32Array;
  private velX: Float32Array;
  private velY: Float32Array;
  private velW: Float32Array;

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
    };
    const n = this.w * this.h;
    this.paint = new Float32Array(n * 4);
    this.height = new Float32Array(n);
    this.phys = new Float32Array(n * 4);
    this.substrate = new Float32Array(n * 4);
    this.shade = new Float32Array(n * 4);
    this.sPaint = new Float32Array(n * 4);
    this.sHeight = new Float32Array(n);
    this.sPhys = new Float32Array(n * 4);
    this.velX = new Float32Array(n);
    this.velY = new Float32Array(n);
    this.velW = new Float32Array(n);
    this.generateSubstrate();
  }

  /* ---- substrate.wgsl ---------------------------------------------- */
  private generateSubstrate(): void {
    const pr = SUBSTRATE_PRESETS[this.spec.substratePreset];
    const seed = (this.spec.substrateSeed % 1000) / 7;
    const per = Math.max(2, pr.periodPx);
    const gesso = pr.gesso;
    const presetIndex = ['linen-fine', 'linen-medium', 'cotton-coarse', 'panel-smooth'].indexOf(
      this.spec.substratePreset,
    );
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
        const fiber = hash21(fx + seed, fy + seed);
        relief += (fiber - 0.5) * 0.08;
        relief = mix(relief, Math.max(relief, gesso * 0.75), gesso);
        if (presetIndex === 3)
          relief = 0.5 + (vnoise(fx / 5 + seed, fy / 5 + seed) - 0.5) * 0.1 + (fiber - 0.5) * 0.03;
        relief = clamp01(relief);
        const absorb = clamp01(
          pr.absorb +
            (vnoise(fx / 23 + seed * 7, fy / 23 + seed * 7) - 0.5) * 0.4 +
            (vnoise(fx / 3 + seed, fy / 3 + seed) - 0.5) * 0.1,
        );
        const o = (py * this.w + px) * 4;
        this.substrate[o] = relief;
        this.substrate[o + 1] = absorb;
        this.substrate[o + 2] = fiber;
        this.substrate[o + 3] = 1;
      }
    }
  }

  get reliefUm(): number {
    return SUBSTRATE_PRESETS[this.spec.substratePreset].reliefUm;
  }

  /* ---- a whole stroke through the batch pipeline ------------------- */
  stroke(s: StrokeSpec): void {
    const sim = new BrushSimulator(s.preset, s.size, s.seed ?? 1);
    const first = s.samples[0]!;
    sim.begin(first.x, first.y, first.azimuth);
    const bstate = initialBristleState(s.preset, s.size, s.load, sim.layout, this.pigment);
    this.capacity = brushCapacity(s.preset, s.size);
    const sched = new StrokeScheduler({ spacing: this.params.spacing, maxPerFrame: 1e9 });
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
    // ---- bristle_load.wgsl (per bristle, substep order) via the shared CPU twin
    const sout = new Float32Array(count * 8);
    const order: number[][] = Array.from({ length: n }, () => []);
    for (let i = 0; i < count; i++) order[g[i * SPLAT_FLOATS + 6]!]!.push(i);
    for (let bi = 0; bi < n; bi++) {
      const o8 = bi * BRISTLE_STATE_FLOATS;
      const st: LoadState = {
        pigment: [bstate[o8]!, bstate[o8 + 1]!, bstate[o8 + 2]!],
        load: bstate[o8 + 3]!,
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
        const ds = steps[g[o + 7]!]!.ds * (0.55 + 0.45 / (1 + speed / 1200));
        const px = Math.min(this.w - 1, Math.max(0, Math.floor(g[o]!)));
        const py = Math.min(this.h - 1, Math.max(0, Math.floor(g[o + 1]!)));
        const q = py * this.w + px;
        const r = stepLoad(
          st,
          preset,
          this.capacity,
          force,
          ds,
          {
            height: this.height[q]!,
            wet: this.phys[q * 4]!,
            pigment: [this.paint[q * 4]!, this.paint[q * 4 + 1]!, this.paint[q * 4 + 2]!],
            hiding: this.phys[q * 4 + 3]!,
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

    // ---- deposit.wgsl (per splat × pixels == per pixel × splats in index order)
    const kCov = this.params.kCov;
    const scatterLen = this.params.scatterLen;
    const GROUND: RGB = [0.76, 0.7, 0.59];
    const grooveCap = this.params.grooveCap;
    const grooveK = preset.groove;
    const P = this.paint;
    const H = this.height;
    const Q = this.phys;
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
          const w = splatKernel(t) / norm;
          let h = H[q]!;
          let cov = P[q * 4 + 3]!;
          const pick = pick0 * w;
          if (pick > 0) {
            h = Math.max(0, h - pick);
            cov = Math.min(cov, 1 - Math.exp(-h / kCov));
          }
          const burial = clamp01(h / (2 * this.reliefUm + 1));
          const surfaceTop = this.substrate[q * 4]! * (1 - burial) + 0.5 * burial;
          const thr = 1.1 - 1.3 * fill;
          const band = (0.15 + 0.08 * Math.max(r - 1, 0)) * (1 + 2 * burial);
          const gate = smoothstep(thr - band, thr + band, surfaceTop);
          const dep = dep0 * w * gate;
          if (dep > 0) {
            const hOld = h;
            const wetOld = Q[q * 4]!;
            const mixDepth = wetOld * Math.min(hOld, dep * 1.5 + 4) * cov;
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
            cov = 1 - (1 - cov) * Math.exp(-dep / kCov);
            P[q * 4] = layered[0];
            P[q * 4 + 1] = layered[1];
            P[q * 4 + 2] = layered[2];
            h = hOld + dep;
            let wetNew = (wetOld * hOld + bwet * dep) / Math.max(h, 1e-4);
            if (hOld < 4) wetNew *= 1 - this.substrate[q * 4 + 1]! * 0.35;
            Q[q * 4] = wetNew;
            Q[q * 4 + 1] = mix(0.92, 0.28, wetNew);
            Q[q * 4 + 2] = mix(Q[q * 4 + 2]!, 0.4, dep / Math.max(h, 1e-4));
            Q[q * 4 + 3] = (filmHiding * hOld + bhide * dep) / Math.max(h, 1e-4);
          }
          if (h > 0.5 && Q[q * 4]! > 0.02) {
            const gk = grooveK * force * Q[q * 4]! * Math.min(h, grooveCap);
            h = Math.max(0, h - gk * grooveKernel(t));
          }
          H[q] = h;
          P[q * 4 + 3] = cov;
        }
      }
    }

    if (this.params.passes.displace) this.displace(g, count, dt);
    if (this.params.passes.mixwet) this.mixwet(g, count);
  }

  private mobile(q: number, Q: Float32Array): number {
    return clamp01(Q[q * 4]! * (1 - Q[q * 4 + 1]!));
  }

  /* ---- displace.wgsl ------------------------------------------------ */
  private displace(g: Float32Array, count: number, dt: number): void {
    const { w, h } = this;
    this.velX.fill(0);
    this.velY.fill(0);
    this.velW.fill(0);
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
        const mob = this.mobile(q, sQ) * gain;
        if (mob < 1e-3 || hq < 0.1) continue;
        let dxp = vx * dt * mob * 0.35;
        let dyp = vy * dt * mob * 0.35;
        const dl = Math.hypot(dxp, dyp);
        if (dl > 2) {
          dxp *= 2 / dl;
          dyp *= 2 / dl;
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
        const qsv = bl(sQ, 1, 4);
        const mobSrc = clamp01(qsw * (1 - qsv));
        const hStatic = hq * (1 - mob);
        const hMobile = hs * mobSrc;
        let hNew = hStatic + hMobile;
        const press = clamp01(wsum) * mob * 0.3;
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
        const wet = (sQ[q * 4]! * hStatic + qsw * hMobile) / Math.max(hNew, 1e-4);
        P[q * 4] = pig[0];
        P[q * 4 + 1] = pig[1];
        P[q * 4 + 2] = pig[2];
        P[q * 4 + 3] = cov;
        H[q] = hNew;
        Q[q * 4] = wet;
        Q[q * 4 + 1] = mix(0.92, 0.28, wet);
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
        const mob = wet * (1 - sQ[q * 4 + 1]!);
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
      const wet = wet0 * Math.exp(-seconds / Math.max(tau, 1));
      const dried = wet0 - wet;
      Q[q * 4] = wet;
      Q[q * 4 + 1] = mix(0.92, 0.28, wet);
      Q[q * 4 + 2] = mix(Q[q * 4 + 2]!, 0.45, clamp01(dried * 2));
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
    return h + this.substrate[q * 4]! * relief * (1 - burial);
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
        const dx = (h20 + 2 * h21 + h22 - (h00 + 2 * h01 + h02)) / (8 * pitch);
        const dy = (h02 + 2 * h12 + h22 - (h00 + 2 * h10 + h20)) / (8 * pitch);
        const len = Math.hypot(dx, dy, 1);
        let occ = 0;
        for (let d = 0; d < 8; d++) {
          const ang = (d * TAU) / 8;
          const cx = Math.cos(ang),
            cy = Math.sin(ang);
          let horizon = 0;
          for (let s = 1; s <= 3; s++) {
            const dist = s * 2;
            const hs = this.totalHeight(px + Math.round(cx * dist), py + Math.round(cy * dist));
            horizon = Math.max(horizon, (hs - h11) / (dist * pitch));
          }
          occ += horizon / Math.sqrt(1 + horizon * horizon);
        }
        const o = (py * this.w + px) * 4;
        S[o] = -dx / len;
        S[o + 1] = -dy / len;
        S[o + 2] = clamp01(1 - (occ / 8) * 1.1);
        S[o + 3] = 0;
      }
    }
  }

  /* ---- render.wgsl -------------------------------------------------- */
  render(
    light: StudioLight,
    mode: 'rendered' | 'height' | 'pigment' | 'wetness' | 'normals' = 'rendered',
    exposure = 1,
  ): Uint8Array {
    this.computeShade();
    const out = new Uint8Array(this.w * this.h * 3);
    const [lx, ly, lz] = lightDirection(light, 0);
    const i0 = light.intensity * 1.7;
    const [fx, fy, fz] = lightDirection(
      { azimuth: light.azimuth + Math.PI * 0.85, elevation: Math.PI * 0.4, intensity: 1 },
      0,
    );
    const i1 = light.intensity * 0.5;
    const srgb = (c: number) =>
      c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(Math.max(c, 0), 1 / 2.4) - 0.055;
    const tonemap = (x: number) =>
      clamp01((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14));
    for (let q = 0; q < this.w * this.h; q++) {
      const P = this.paint,
        Q = this.phys,
        S = this.shade,
        U = this.substrate;
      const cov = clamp01(P[q * 4 + 3]!);
      const wet = clamp01(Q[q * 4]!);
      const hgt = this.height[q]!;
      const nx = S[q * 4]!,
        ny = S[q * 4 + 1]!;
      const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
      const ao = S[q * 4 + 2]!;
      let r = 0,
        g = 0,
        b = 0;
      if (mode === 'height') {
        const t = clamp01(hgt / 400);
        const tick = (fract(hgt / 25) > 0.92 ? 1 : 0) * 0.12;
        r = g = b = srgb(t * 0.9 + 0.05 - tick);
      } else if (mode === 'pigment') {
        r = srgb(mix(0.8, P[q * 4]!, cov));
        g = srgb(mix(0.74, P[q * 4 + 1]!, cov));
        b = srgb(mix(0.63, P[q * 4 + 2]!, cov));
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
        const subB = U[q * 4 + 2]!,
          subR = U[q * 4]!;
        const lin = [0.76, 0.7, 0.59].map((c) => c * (0.8 + 0.2 * subB) * (0.9 + 0.1 * subR));
        const alb = [
          mix(lin[0]!, P[q * 4]!, cov),
          mix(lin[1]!, P[q * 4 + 1]!, cov),
          mix(lin[2]!, P[q * 4 + 2]!, cov),
        ];
        const roughPaint = mix(Math.min(1, Math.max(0.03, Q[q * 4 + 2]!)), 0.07, wet);
        const rough = mix(0.85, roughPaint, cov);
        const f0 = mix(0.02, mix(0.035, 0.055, wet), cov);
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
            for (let i = 1; i <= 4; i++) {
              const dist = i * 1.5;
              const sx = Math.min(this.w - 1, Math.max(0, Math.floor(px + 0.5 + dx * dist)));
              const sy = Math.min(this.h - 1, Math.max(0, Math.floor(py + 0.5 + dy * dist)));
              const rise = (this.height[sy * this.w + sx]! - hgt) / (dist * this.pxPitch);
              occ = Math.max(occ, rise - tanEl);
            }
            shadow = 1 - clamp01(Math.min(0.85, occ * 2.5));
          }
        }
        const i0s = i0 * shadow;
        const k0 = spec(lx, ly, lz, rough);
        const k1 = spec(fx, fy, fz, Math.max(rough, 0.25));
        const amb = 0.33 * ao * (0.65 + 0.35 * nz);
        const c = alb.map(
          (al) =>
            (al * amb + al * k0.nl * i0s + k0.s * i0s + al * k1.nl * i1 + k1.s * i1 * 0.5) *
            exposure,
        );
        r = srgb(tonemap(c[0]!));
        g = srgb(tonemap(c[1]!));
        b = srgb(tonemap(c[2]!));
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
