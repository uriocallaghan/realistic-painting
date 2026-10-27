/**
 * CPU bristle dynamics — the reference model.
 *
 * The brush is a set of bristles attached to a rigid ferrule that follows the
 * pen. Each bristle tip is a damped spring that lags behind its rest position,
 * drags when in contact, and splays under pressure. The CPU owns the geometry
 * (positions, contact force, velocity) because it is cheap (≈150 bristles ×
 * ≤96 substeps per frame) and because it lets us bin splats spatially before
 * the GPU deposit pass. Paint load, pickup and depletion run on the GPU
 * (see shaders/bristle_load.wgsl) but `simulateLoad` below is the CPU twin
 * used by the unit tests.
 *
 * Established: spring–damper bristles with contact friction (Baxter & Lin,
 * "A versatile interactive 3D brush model", 2004; Chu & Tai 2002).
 * Approximation: contact is computed against a flat canvas — the painted
 * relief does not push bristles yet (see docs/ROADMAP.md).
 */
import type { BrushLoad } from '@linseed/schema';
import {
  brushCapacity,
  brushReservoir,
  FLOW_FLOOR,
  hairCount,
  hairGrowth,
  hairScale,
  REFILL_RATE,
  TIP_TARGET_MIN,
  TIP_FRACTION,
  TIP_OVERFILL,
  type BrushPreset,
} from './presets';
import type { PigmentMath as PigmentModel, RGB } from '../pigment/PigmentMath';
import { pigmentById } from '../pigment/palettes';
import { clamp, mulberry32 } from '../util/random';
import { DEFAULT_INK_WATER } from '../stroke/wash';
import { FILM_HOLD_UM } from '../stroke/media';

export interface Substep {
  x: number;
  y: number;
  /** pressure 0..1 */
  p: number;
  /** tilt as a unit-ish vector in canvas space times sin(tilt angle) (0,0 = vertical) */
  tiltX: number;
  tiltY: number;
  /** barrel azimuth in radians or NaN */
  azimuth: number;
  /** seconds since previous substep */
  dt: number;
  /** travel distance in px since previous substep */
  ds: number;
}

/** Per-bristle static layout, generated once per stroke from the seed. */
export interface BristleLayout {
  /** rest offset in brush frame, px (u across the ferrule width, v across its thickness) */
  u: Float32Array;
  v: Float32Array;
  /** relative length delta, px (longer bristles touch first) */
  lenDelta: Float32Array;
  stiffness: Float32Array;
  /** per-bristle pigment ratio jitter (secondary fraction offset) */
  mixJitter: Float32Array;
  /** per-bristle footprint radius factor (hair thickness varies) */
  radius: Float32Array;
  /** per-bristle wander: spatial frequency (rad/px) and phase of the lateral drift */
  wFreq: Float32Array;
  wPhase: Float32Array;
  count: number;
}

/** Output geometry for one substep × all bristles. Flat arrays, 8 floats per splat. */
export const SPLAT_FLOATS = 8;

/**
 * Splat field 6 packs the bristle index with the hair's *lead*: how far ahead
 * of the hair, along the travel, the brush first meets the canvas (the front
 * of the footprint plus a tip radius). Paint is read there, not under the
 * hair, so a stroke never re-reads the paint its own front rows laid an
 * instant ago. Exact in f32: index < 4096, lead < 256 px in 1/16 px steps.
 */
const LEAD_STEPS = 16;
const LEAD_SLOTS = 4096;
export function packBristleLead(bristle: number, leadPx: number): number {
  return (
    bristle * LEAD_SLOTS + Math.min(LEAD_SLOTS - 1, Math.max(0, Math.round(leadPx * LEAD_STEPS)))
  );
}
export function splatBristle(field: number): number {
  return Math.floor(field / LEAD_SLOTS);
}
export function splatLead(field: number): number {
  return (field % LEAD_SLOTS) / LEAD_STEPS;
}

export function makeLayout(preset: BrushPreset, size: number, seed: number): BristleLayout {
  const rnd = mulberry32(seed);
  const n = hairCount(preset, size);
  const u = new Float32Array(n);
  const v = new Float32Array(n);
  const lenDelta = new Float32Array(n);
  const stiffness = new Float32Array(n);
  const mixJitter = new Float32Array(n);
  const radius = new Float32Array(n);
  const wFreq = new Float32Array(n);
  const wPhase = new Float32Array(n);
  const len = size * preset.lengthFactor;
  const hs = hairScale(preset, size);
  const grow = hairGrowth(preset, size);
  const jitter = () => (rnd() - 0.5) * 2 * preset.lengthJitter * len;
  for (let i = 0; i < n; i++) {
    stiffness[i] = preset.stiffness * (0.8 + rnd() * 0.4);
    mixJitter[i] = (rnd() - 0.5) * 0.5;
    radius[i] = (0.8 + rnd() * 0.4) * hs;
    // Wavelengths of 25–90 px (longer on a big brush): hairs drift slowly, not jitter.
    wFreq[i] = (2 * Math.PI) / ((25 + rnd() * 65) * grow);
    wPhase[i] = rnd() * 2 * Math.PI;
  }
  // Tufts: wet hairs stick together. Each hair is pulled towards one of a few
  // tuft centres spread across the ferrule, which opens small gaps between
  // tufts — the striations of a real bristle mark.
  const tuftsAcross = (width: number) => {
    const k = Math.max(3, Math.round(width / (3.4 * hs)));
    const centres: number[] = [];
    for (let c = 0; c < k; c++) centres.push(((c + 0.5 + (rnd() - 0.5) * 0.6) / k - 0.5) * width);
    return centres;
  };
  const pullToTuft = (x: number, centres: number[]) => {
    let best = centres[0]!;
    for (const c of centres) if (Math.abs(c - x) < Math.abs(best - x)) best = c;
    return x + (best - x) * preset.clump * (0.55 + 0.45 * rnd());
  };

  switch (preset.shape) {
    case 'round': {
      // Hairs fill a disc and converge to a point: the centre is longest, so a
      // light touch draws a thin line and pressure opens the brush up.
      const R = size / 2;
      for (let i = 0; i < n; i++) {
        const r = R * Math.sqrt((i + 0.5) / n);
        const a = i * 2.399963 + rnd() * 0.3; // golden angle: even disc coverage
        u[i] = Math.cos(a) * r;
        v[i] = Math.sin(a) * r;
        lenDelta[i] = -((r / R) * (r / R)) * len * 0.35 + jitter();
      }
      if (preset.clump > 0) {
        const centres = tuftsAcross(size);
        for (let i = 0; i < n; i++) u[i] = pullToTuft(u[i]!, centres);
      }
      break;
    }
    case 'fan': {
      // Few hairs on a wide arc, in small clumps with gaps between them.
      const clumps = Math.max(4, Math.round(preset.bristleCount / 4));
      for (let i = 0; i < n; i++) {
        const c = Math.floor((i * clumps) / n);
        const cu = ((c + 0.5) / clumps - 0.5) * size;
        u[i] = cu + (rnd() - 0.5) * (size / clumps) * 0.35;
        v[i] = (rnd() - 0.5) * Math.max(1.5, size * preset.aspect);
        // The arc: outer hairs are a little shorter.
        const e = (2 * cu) / size;
        lenDelta[i] = -e * e * len * 0.06 + jitter();
      }
      break;
    }
    case 'knife': {
      // One straight, rigid edge. No jitter: a blade is not a bundle of hairs.
      for (let i = 0; i < n; i++) {
        u[i] = ((i + 0.5) / n - 0.5) * size;
        v[i] = 0;
        lenDelta[i] = 0;
        radius[i] = hs;
        stiffness[i] = preset.stiffness;
        mixJitter[i] = 0; // a blade carries one uniform gob of paint
      }
      break;
    }
    default: {
      // flat, bright, filbert: a jittered grid across width × thickness.
      const width = size;
      const thick = Math.max(1.5, size * preset.aspect);
      const cols = Math.max(2, Math.round(Math.sqrt(n * (width / thick))));
      const rows = Math.max(1, Math.ceil(n / cols));
      let i = 0;
      for (let r = 0; r < rows && i < n; r++) {
        for (let c = 0; c < cols && i < n; c++) {
          const cu = ((c + 0.5) / cols - 0.5) * width;
          const cv = ((r + 0.5) / rows - 0.5) * thick;
          const cellW = width / cols;
          const cellH = thick / rows;
          u[i] = cu + (rnd() - 0.5) * cellW * 0.9;
          v[i] = cv + (rnd() - 0.5) * cellH * 0.9;
          // Edge bristles of a worn brush are slightly shorter.
          const edge = Math.abs(cu) / (width * 0.5);
          lenDelta[i] = jitter() - edge * edge * 0.04 * len;
          // Stray hairs: a few bristles stick out sideways and are a little
          // short, so the stroke edge is ragged instead of ruler-straight.
          if (preset.shape !== 'bright' && rnd() < 0.08) {
            u[i]! += Math.sign(u[i]!) * (0.6 + rnd() * 1.2) * hs;
            v[i]! += Math.sign(v[i]!) * (0.3 + rnd() * 0.6) * hs;
            lenDelta[i]! -= 0.4 + rnd() * 1.2;
          }
          i++;
        }
      }
      if (preset.clump > 0) {
        const centres = tuftsAcross(width);
        for (let k = 0; k < n; k++) u[k] = pullToTuft(u[k]!, centres);
      }
      if (preset.shape === 'filbert') {
        for (let k = 0; k < n; k++) {
          const eu = (u[k]! / (width * 0.5)) ** 2;
          lenDelta[k]! -= eu * eu * 0.25 * len;
        }
      }
    }
  }
  return { u, v, lenDelta, stiffness, mixJitter, radius, wFreq, wPhase, count: n };
}

export interface SplatGeometry {
  /** [x, y, radius, force, vx, vy, bristleIndex, substepIndex] per splat */
  data: Float32Array;
  count: number;
  /** bounding box of all contacting splats (inclusive, px), or null */
  bbox: { x0: number; y0: number; x1: number; y1: number } | null;
}

/**
 * Dynamic bristle state for one stroke. Call `begin` at pointer-down, then
 * `step` for every substep batch.
 */
export class BrushSimulator {
  readonly layout: BristleLayout;
  private readonly tx: Float32Array;
  private readonly ty: Float32Array;
  private readonly vx: Float32Array;
  private readonly vy: Float32Array;
  private theta = 0;
  private hasTheta = false;
  private lastX = 0;
  private lastY = 0;
  /** distance travelled since `begin`, px — drives the hairs' lateral wander */
  private dist = 0;
  private readonly wanderAmp: number;
  private readonly bladeSkew: number;
  private readonly len: number;
  private readonly penMax: number;
  /** The longest bristle reaches the canvas first. */
  private readonly lenOffset: number;

  constructor(
    readonly preset: BrushPreset,
    readonly size: number,
    seed: number,
  ) {
    this.layout = makeLayout(preset, size, seed);
    const n = this.layout.count;
    this.tx = new Float32Array(n);
    this.ty = new Float32Array(n);
    this.vx = new Float32Array(n);
    this.vy = new Float32Array(n);
    this.len = size * preset.lengthFactor;
    // A big brush is not a magnified small one: its hairs wander about as far
    // as a small brush's do, relative to their spacing.
    this.wanderAmp = (size * preset.wander) / Math.sqrt(hairGrowth(preset, size));
    this.bladeSkew = preset.shape === 'knife' ? -0.6 : 0;
    this.penMax = Math.max(1, size * preset.penetration);
    let maxDelta = -Infinity;
    for (let i = 0; i < n; i++) maxDelta = Math.max(maxDelta, this.layout.lenDelta[i]!);
    this.lenOffset = maxDelta;
  }

  begin(x: number, y: number, azimuth: number): void {
    this.lastX = x;
    this.lastY = y;
    this.dist = 0;
    this.hasTheta = Number.isFinite(azimuth);
    this.theta = this.hasTheta ? azimuth + Math.PI / 2 : 0;
    const { u, v, count } = this.layout;
    const c = Math.cos(this.theta + this.bladeSkew);
    const s = Math.sin(this.theta + this.bladeSkew);
    for (let i = 0; i < count; i++) {
      this.tx[i] = x + u[i]! * c - v[i]! * s;
      this.ty[i] = y + u[i]! * s + v[i]! * c;
      this.vx[i] = 0;
      this.vy[i] = 0;
    }
  }

  /** Advance all bristles through `steps` and return their contact splats. */
  step(steps: readonly Substep[], out?: Float32Array): SplatGeometry {
    const n = this.layout.count;
    const need = steps.length * n * SPLAT_FLOATS;
    const data = out && out.length >= need ? out : new Float32Array(need);
    const { u, v, lenDelta, stiffness, radius, wFreq, wPhase } = this.layout;
    const wAmp = this.wanderAmp;
    const { damping, friction, splay, tipRadius, tipRadiusGain } = this.preset;
    let count = 0;
    let bx0 = Infinity;
    let by0 = Infinity;
    let bx1 = -Infinity;
    let by1 = -Infinity;

    // Without a stylus azimuth the ferrule's orientation comes from the travel.
    // The touch-down substep has none yet, so take it from the first substep
    // that moves: otherwise a flat or a knife lands sideways and stamps its
    // full width as a stray line at the start of the stroke.
    if (!this.hasTheta) {
      for (const st of steps) {
        const mx = st.x - this.lastX;
        const my = st.y - this.lastY;
        if (mx * mx + my * my > 0.0025) {
          this.theta = Math.atan2(my, mx) + Math.PI / 2;
          this.hasTheta = true;
          break;
        }
      }
    }

    for (let si = 0; si < steps.length; si++) {
      const st = steps[si]!;
      const dt = clamp(st.dt, 0.00025, 0.004);
      // Ferrule orientation: barrel azimuth when the stylus reports it, otherwise
      // the (lagged) travel direction so the flat face trails the motion.
      const dx = st.x - this.lastX;
      const dy = st.y - this.lastY;
      if (Number.isFinite(st.azimuth)) {
        this.theta = st.azimuth + Math.PI / 2;
      } else if (dx * dx + dy * dy > 0.0025) {
        const target = Math.atan2(dy, dx) + Math.PI / 2;
        if (!this.hasTheta) {
          this.theta = target;
          this.hasTheta = true;
        } else {
          let d = target - this.theta;
          while (d > Math.PI) d -= 2 * Math.PI;
          while (d < -Math.PI) d += 2 * Math.PI;
          // A flat brush is symmetric under 180° rotation.
          if (d > Math.PI / 2) d -= Math.PI;
          if (d < -Math.PI / 2) d += Math.PI;
          this.theta += d * clamp(st.ds * 0.08, 0.02, 0.35);
        }
      }
      // A knife is dragged at an angle, trailing like a squeegee held askew.
      const theta = this.theta + this.bladeSkew;
      this.lastX = st.x;
      this.lastY = st.y;
      this.dist += st.ds;
      const dist = this.dist;

      const c = Math.cos(theta);
      const s = Math.sin(theta);
      const pen = st.p * this.penMax;
      const fan = 1 + splay * st.p;
      // Front of the footprint along the travel: the farthest hair ahead.
      const dl = Math.hypot(dx, dy);
      const tdx = dl > 1e-4 ? dx / dl : 0;
      const tdy = dl > 1e-4 ? dy / dl : 0;
      let front = 0;
      for (let i = 0; i < n; i++) {
        const a =
          (u[i]! * fan * c - v[i]! * fan * s) * tdx + (u[i]! * fan * s + v[i]! * fan * c) * tdy;
        if (a > front) front = a;
      }
      // Tilt leans the tips slightly away from the barrel and loads the
      // leading side. Kept small so the mark stays under the pen tip.
      const tiltMag = Math.sqrt(st.tiltX * st.tiltX + st.tiltY * st.tiltY);
      const leanX = st.tiltX * this.len * 0.15;
      const leanY = st.tiltY * this.len * 0.15;

      for (let i = 0; i < n; i++) {
        // Lateral drift across the ferrule, two incommensurate harmonics.
        const ph = dist * wFreq[i]! + wPhase[i]!;
        const drift = wAmp ? wAmp * (Math.sin(ph) + 0.45 * Math.sin(ph * 2.71 + 1.3)) : 0;
        const ru = (u[i]! + drift) * fan;
        const rv = v[i]! * fan;
        const gx = st.x + ru * c - rv * s + leanX;
        const gy = st.y + ru * s + rv * c + leanY;
        // Contact: deeper on the side the barrel leans towards.
        const side =
          tiltMag > 1e-4 ? ((gx - st.x) * st.tiltX + (gy - st.y) * st.tiltY) / this.len : 0;
        const contact = pen + (lenDelta[i]! - this.lenOffset) + side * this.penMax * 1.5;
        const force =
          st.p > 0 && contact > 0 ? Math.min(1.5, Math.pow(contact / this.penMax, 0.8)) : 0;

        // Spring–damper towards the goal; extra drag while touching paint.
        const k = stiffness[i]!;
        const cdamp = damping + (force > 0 ? friction * Math.min(1, force) : 0);
        let px = this.tx[i]!;
        let py = this.ty[i]!;
        let vx = this.vx[i]!;
        let vy = this.vy[i]!;
        const ax = k * (gx - px) - cdamp * vx;
        const ay = k * (gy - py) - cdamp * vy;
        vx += ax * dt;
        vy += ay * dt;
        px += vx * dt;
        py += vy * dt;
        // A bristle cannot stretch beyond its length from the root.
        const ex = px - gx;
        const ey = py - gy;
        const e2 = ex * ex + ey * ey;
        const maxLag = this.len * 0.25;
        if (e2 > maxLag * maxLag) {
          const e = Math.sqrt(e2);
          px = gx + (ex / e) * maxLag;
          py = gy + (ey / e) * maxLag;
        }
        this.tx[i] = px;
        this.ty[i] = py;
        this.vx[i] = vx;
        this.vy[i] = vy;

        if (force > 0) {
          const r = (tipRadius + tipRadiusGain * Math.min(1, force)) * radius[i]!;
          const o = count * SPLAT_FLOATS;
          data[o] = px;
          data[o + 1] = py;
          data[o + 2] = r;
          data[o + 3] = force;
          data[o + 4] = vx;
          data[o + 5] = vy;
          const ahead = (px - st.x) * tdx + (py - st.y) * tdy;
          data[o + 6] = packBristleLead(
            i,
            dl > 1e-4 ? Math.max(0, front - ahead) + r * LEAD_RADII : 0,
          );
          data[o + 7] = si;
          count++;
          if (px - r < bx0) bx0 = px - r;
          if (py - r < by0) by0 = py - r;
          if (px + r > bx1) bx1 = px + r;
          if (py + r > by1) by1 = py + r;
        }
      }
    }
    return { data, count, bbox: count ? { x0: bx0, y0: by0, x1: bx1, y1: by1 } : null };
  }
}

/* ------------------------------------------------------------------ */
/* CPU twin of the GPU load/pickup/depletion pass (for tests)           */
/* ------------------------------------------------------------------ */

export interface LoadState {
  /** clean paint up the hair, µm·px² */
  load: number;
  /** reservoir of a fully loaded brush; saturation = load / loadMax drives capillary flow */
  loadMax: number;
  /** linear reflectance of the reservoir paint */
  pigment: [number, number, number];
  /** hiding power of the reservoir paint */
  hiding: number;
  /** paint on the tip film, µm·px² (this is what touches the canvas) */
  tipMass: number;
  tip: [number, number, number];
  tipHiding: number;
  wet: number;
}

export interface CanvasSample {
  height: number;
  wet: number;
  pigment: [number, number, number];
  hiding: number;
  /**
   * Most paint mass (µm·px²) this contact may lift. Many contacts of one batch read the same canvas state, so
   * the pipeline divides the wet paint under the footprint by the batch's contact overlap; without that, the
   * hairs lift paint the canvas does not have and a scrubbed spot grows without bound.
   */
  pickupCap?: number;
  /**
   * Wet film under the hair (µm) that was there before this stroke began: what the hair rides on and scrapes.
   * The stroke's own fresh paint is left out, or every batch would see the film the batch before it laid and
   * the stroke would print a stripe per batch. Defaults to the wet film at the sample.
   */
  underFilm?: number;
  /** Wet film under the hair now (µm), this stroke's paint included. Defaults to the wet film at the sample. */
  hereFilm?: number;
  /**
   * Canvas area one contact's paint spreads over in this batch, px²: its footprint over the batch's contact
   * overlap. A deposit over it is the film this hair lays (the thickness it rides at).
   */
  spread?: number;
  /**
   * How wet the film at the sample looks to a hair lifting it (media.ts liftWet): loose dust smudges off as if
   * it were wet. Defaults to `wet`.
   */
  liftWet?: number;
  /** Film under the hair it cannot lift, µm (media.ts filmHold of the binder there). Defaults to FILM_HOLD_UM. */
  hold?: number;
  /** Paint under the hair (the film it scrapes): colour, wetness and hiding. Defaults to the sample's. */
  under?: { pigment: [number, number, number]; wet: number; hiding: number };
}

export interface LoadStepResult {
  deposit: number;
  pickup: number;
}

/**
 * One bristle, one substep: refill the tip from the reservoir, pick wet paint
 * up into the tip, deposit from the tip. Mirrors `bristle_load.wgsl` exactly.
 */
export function stepLoad(
  state: LoadState,
  preset: BrushPreset,
  capacity: number,
  force: number,
  ds: number,
  canvas: CanvasSample,
  mix: (a: RGB, wa: number, b: RGB, wb: number) => RGB,
): LoadStepResult {
  if (force <= 0) return { deposit: 0, pickup: 0 };
  const f = Math.min(1.5, force);
  const tipCap = capacity * TIP_FRACTION;
  const sat = Math.min(1, Math.max(0, state.load / Math.max(state.loadMax, 1e-6)));
  const deficit = Math.max(0, tipCap * tipTarget(sat) - state.tipMass);
  const flow = REFILL_RATE * (FLOW_FLOOR + (1 - FLOW_FLOOR) * Math.pow(sat, 0.75));
  const dm = Math.min(state.load, deficit * flow * ds);
  if (dm > 0) {
    const m = mix(state.tip, state.tipMass, state.pigment, dm);
    state.tip = [m[0], m[1], m[2]];
    state.tipHiding = (state.tipHiding * state.tipMass + state.hiding * dm) / (state.tipMass + dm);
    state.tipMass += dm;
    state.load -= dm;
  }
  const free = Math.max(0, tipCap * TIP_OVERFILL - state.tipMass);
  const wetHeight = canvas.height * (canvas.liftWet ?? canvas.wet);
  const fill = Math.min(1, Math.max(0, state.tipMass / tipCap));
  // A loaded tip rides on the wet film that was already there: it lays less
  // of its own paint and scrapes up what stands proud of its path, so a
  // second stroke over wet paint drags it along instead of stacking on it.
  const under = canvas.underFilm ?? wetHeight;
  // The film this hair lays now, µm: a hair rides on wet paint thicker than
  // its own film. Relative, so a knife's slab and a sable's glaze behave alike.
  const own = (state.tipMass * preset.depositRate * f * ds) / Math.max(canvas.spread ?? 1, 1e-3);
  const gap = under / (RIDE_K * own + RIDE_MIN_UM);
  const ride = gap / (1 + gap);
  // The hair lifts paint where it is; the wet film ahead only sets what it meets next.
  const lift = Math.max(
    0,
    Math.min(wetHeight, canvas.hereFilm ?? wetHeight) - (canvas.hold ?? FILM_HOLD_UM),
  );
  const lifted = preset.pickupRate * (1 + 2 * (1 - fill)) * lift * f * ds;
  // Only paint the tip carries can hold it up: an empty brush (blender, rag)
  // sinks into the film and lifts it the ordinary way.
  const scraped = SCRAPE_RATE * ride * fill * under * f * ds;
  let pickup = Math.min(
    lifted + scraped,
    free,
    canvas.pickupCap ?? Math.max(wetHeight, under) * 0.5,
  );
  if (pickup > 0) {
    // What it lifts looks like the paint it meets; what it scrapes, like the film under it.
    const share = scraped / Math.max(lifted + scraped, 1e-9);
    const take = (m: number, pig: RGB, wet: number, hiding: number) => {
      if (m <= 0) return;
      const c = mix(state.tip, state.tipMass, pig, m);
      state.tip = [c[0], c[1], c[2]];
      state.wet = (state.wet * state.tipMass + wet * m) / (state.tipMass + m);
      state.tipHiding = (state.tipHiding * state.tipMass + hiding * m) / (state.tipMass + m);
      state.tipMass += m;
    };
    const u = canvas.under ?? canvas;
    take(pickup * (1 - share), canvas.pigment, canvas.wet, canvas.hiding);
    take(pickup * share, u.pigment, u.wet, u.hiding);
  } else pickup = 0;
  const slide = 1 / (1 + gap * gap);
  const deposit = Math.min(state.tipMass, state.tipMass * preset.depositRate * f * ds * slide);
  state.tipMass -= deposit;
  return { deposit, pickup };
}

export const BRISTLE_STATE_FLOATS = 12;

/**
 * Riding on wet paint (bristle_load.wgsl): a hair whose path holds more wet film from earlier strokes than
 * RIDE_K × the film it lays itself (+ RIDE_MIN_UM) deposits less (slide = 1 / (1 + gap²)) and scrapes the excess
 * up at SCRAPE_RATE, so crossing or reworking wet paint drags it instead of piling it up.
 */
/**
 * Share of a substep's paint transfer that follows the hair's own travel rather than the pointer's
 * (bristle_load.wgsl). Hairs lag and pile up where the brush lands; a hair that barely moves lays little,
 * so touch-downs leave a soft dab instead of a peak.
 */
export const HAIR_TRAVEL = 0.7;
export const RIDE_K = 1.5;
export const RIDE_MIN_UM = 4;
export const SCRAPE_RATE = 0.75;
/**
 * Film the hairs cannot lift: paint held in the canvas tooth, µm. A clean brush or a rag drags wet paint
 * around and wipes it thin, but always leaves a stain, never bare canvas. Loose dust is barely held
 * (media.ts filmHold).
 */
export { FILM_HOLD_UM };

/** Integral of the contact kernel over a footprint of radius r (matches splat_norm in common.wgsl). */
export function splatArea(r: number): number {
  return 1.5707963268 * r * r;
}

/**
 * Mean number of contacts that cover a touched pixel within one batch: total footprint area over the area
 * the batch touches (estimated on a 2 px grid). Pickup is shared out by this factor so a batch never lifts
 * more paint than the canvas holds.
 */
export function contactOverlap(geom: Float32Array, count: number): number {
  if (count === 0) return 1;
  const cells = new Set<number>();
  let area = 0;
  for (let i = 0; i < count; i++) {
    const o = i * SPLAT_FLOATS;
    const x = geom[o]!;
    const y = geom[o + 1]!;
    const r = geom[o + 2]!;
    area += splatArea(r);
    const cx0 = Math.floor((x - r) / 2);
    const cx1 = Math.floor((x + r) / 2);
    const cy0 = Math.floor((y - r) / 2);
    const cy1 = Math.floor((y + r) / 2);
    for (let cy = cy0; cy <= cy1; cy++)
      for (let cx = cx0; cx <= cx1; cx++) cells.add(((cy + 32768) << 16) | (cx + 32768));
  }
  // The 2 px cells overestimate the touched area at footprint edges; 0.8 compensates.
  return Math.max(1, area / (cells.size * 4 * 0.8));
}

/** Physical ceiling on the film, µm: thicker than 3 mm and oil slumps and cracks. Also a numerical guard. */
/** bristle_load.wgsl: the canvas is read this many tip radii ahead of each hair. */
export const LEAD_RADII = 1.25;

export const MAX_FILM_UM = 3000;

/** How full the tip film is kept, as a fraction of its capacity, for a reservoir saturation 0..1. */
export function tipTarget(sat: number): number {
  return TIP_TARGET_MIN + (1 - TIP_TARGET_MIN) * Math.pow(sat, 0.6);
}

/* ------------------------------------------------------------------ */
/* Initial per-bristle paint state                                      */
/* ------------------------------------------------------------------ */

/**
 * Water fraction of hair `i` of an ink brush loaded at `water`: the hairs at the point (round) or along one
 * edge (flat, a corner dipped in ink) are darker, the belly paler. A brush never takes ink evenly either:
 * clumps of hair and single hairs hold denser ink than their neighbours, which is where the dark threads
 * and the uneven tone inside one stroke come from. Clean water stays clean.
 */
function inkWater(
  preset: BrushPreset,
  layout: BristleLayout,
  i: number,
  size: number,
  water: number,
): number {
  if (water >= 1) return 1;
  const u = layout.u[i]! / Math.max(size, 1e-3);
  const v = layout.v[i]! / Math.max(size, 1e-3);
  const g = preset.shape === 'round' ? 2 * Math.hypot(u, v) : u + 0.5;
  const clump = Math.sin(u * 23.1 + 1.7) * Math.sin(v * 17.3 + 0.4);
  const hair = hash1(i * 7.13 + 0.5) - 0.5;
  const shade = INK_TIP_SHADE * (g - 0.4) + INK_CLUMP * clump + INK_HAIR * hair;
  return clamp(water + (1 - water) * shade, 0, 1);
}

/** How much paler the belly of an ink brush is than its point, as a share of the room left to clean water. */
const INK_TIP_SHADE = 0.8;
/** Tone spread between clumps of hair and between single hairs, same units. */
const INK_CLUMP = 0.25;
const INK_HAIR = 0.45;

/** Deterministic hash in [0, 1). */
function hash1(x: number): number {
  const s = Math.sin(x * 12.9898) * 43758.5453;
  return s - Math.floor(s);
}

/** Tip film of a solid stick at the start of a stroke, fraction of the tip's capacity. */
const SOLID_TIP = 0.5;

/**
 * Per-bristle starting pigment and load. Two pigments on one brush are never
 * perfectly mixed: each bristle carries its own ratio (seeded jitter), which
 * is where colour ribbons and streaks in a stroke come from.
 * Layout: 12 floats per bristle — [r, g, b, load, wet, tipMass, hiding, fullLoad, tip r, g, b, tipHiding].
 */
export function initialBristleState(
  preset: BrushPreset,
  size: number,
  load: BrushLoad,
  layout: BristleLayout,
  model: PigmentModel,
): Float32Array {
  const capacity = brushCapacity(preset, size);
  const reservoir = brushReservoir(preset, size);
  const n = layout.count;
  const out = new Float32Array(n * BRISTLE_STATE_FLOATS);
  const prim = pigmentById(load.primary);
  const sec = load.secondary ? pigmentById(load.secondary) : null;
  const tipCap = capacity * TIP_FRACTION;
  // A stick is not dipped: it always lays its whole body.
  const amount = preset.solid ? 1 : load.amount;
  const ink = preset.medium === 'ink';
  const water = preset.waterOnly ? 1 : clamp(load.water ?? DEFAULT_INK_WATER, 0, 1);
  for (let i = 0; i < n; i++) {
    let pig: RGB = prim.reflectance;
    let hiding = prim.hiding;
    if (sec) {
      // Wide, clamped spread: many bristles carry one pigment almost pure, so
      // the stroke shows ribbons of both colours and greens only where they
      // meet on the canvas — not a uniform tube mix.
      const f = Math.min(1, Math.max(0, load.ratio + layout.mixJitter[i]! * 2.6));
      pig = model.mix(prim.reflectance, (1 - f) * prim.strength, sec.reflectance, f * sec.strength);
      hiding = prim.hiding * (1 - f) + sec.hiding * f;
    }
    // Hairs never load evenly: some carry more paint than others, which is
    // where the ridged, uneven body of a loaded stroke comes from.
    const jitter = (1 + 0.35 * layout.mixJitter[i]!) * (preset.loadsPaint ? 1 : 0);
    // A light dip leaves a thin film on the tips (glazes stay transparent); a
    // deep one fills them.
    // A stick's point holds only what rubs off it as it moves: no wet blob to lay at touch-down.
    const tipMass = preset.solid
      ? tipCap * SOLID_TIP * jitter
      : Math.min(Math.pow(amount, 1.4) * tipCap * 1.15, tipCap * TIP_OVERFILL) * jitter;
    // Paint up the hair grows faster than linearly with how deep the brush was
    // dipped: a light touch to the palette wets only the tips.
    const res = Math.pow(amount, 1.8) * reservoir * jitter;
    const o = i * BRISTLE_STATE_FLOATS;
    out[o] = pig[0];
    out[o + 1] = pig[1];
    out[o + 2] = pig[2];
    out[o + 3] = res;
    // An ink brush carries ink let down with water (its "wet" is the water fraction), and the tip is
    // dipped darker than the belly: one stroke shades from dark to pale across its width.
    out[o + 4] = ink ? inkWater(preset, layout, i, size, water) : (preset.wetness ?? load.wetness);
    out[o + 5] = tipMass;
    out[o + 6] = hiding * (preset.hidingGain ?? 1);
    out[o + 7] = reservoir;
    out[o + 8] = pig[0];
    out[o + 9] = pig[1];
    out[o + 10] = pig[2];
    out[o + 11] = hiding * (preset.hidingGain ?? 1);
  }
  return out;
}
