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
  REFILL_RATE,
  TIP_FRACTION,
  TIP_OVERFILL,
  type BrushPreset,
} from './presets';
import type { PigmentMath as PigmentModel, RGB } from '../pigment/PigmentMath';
import { pigmentById } from '../pigment/palette';
import { clamp, mulberry32 } from '../util/random';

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
  count: number;
}

/** Output geometry for one substep × all bristles. Flat arrays, 6 floats per bristle. */
export const SPLAT_FLOATS = 8;

export function makeLayout(preset: BrushPreset, size: number, seed: number): BristleLayout {
  const rnd = mulberry32(seed);
  const n = preset.bristleCount;
  const u = new Float32Array(n);
  const v = new Float32Array(n);
  const lenDelta = new Float32Array(n);
  const stiffness = new Float32Array(n);
  const mixJitter = new Float32Array(n);
  const radius = new Float32Array(n);
  const len = size * preset.lengthFactor;
  const jitter = () => (rnd() - 0.5) * 2 * preset.lengthJitter * len;
  for (let i = 0; i < n; i++) {
    stiffness[i] = preset.stiffness * (0.8 + rnd() * 0.4);
    mixJitter[i] = (rnd() - 0.5) * 0.5;
    radius[i] = 0.8 + rnd() * 0.4;
  }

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
      break;
    }
    case 'fan': {
      // Few hairs on a wide arc, in small clumps with gaps between them.
      const clumps = Math.max(4, Math.round(n / 4));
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
        radius[i] = 1;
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
            u[i]! += Math.sign(u[i]!) * (0.6 + rnd() * 1.2);
            v[i]! += Math.sign(v[i]!) * (0.3 + rnd() * 0.6);
            lenDelta[i]! -= 0.4 + rnd() * 1.2;
          }
          i++;
        }
      }
      if (preset.shape === 'filbert') {
        for (let k = 0; k < n; k++) {
          const eu = (u[k]! / (width * 0.5)) ** 2;
          lenDelta[k]! -= eu * eu * 0.25 * len;
        }
      }
    }
  }
  return { u, v, lenDelta, stiffness, mixJitter, radius, count: n };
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
    this.penMax = Math.max(1, size * preset.penetration);
    let maxDelta = -Infinity;
    for (let i = 0; i < n; i++) maxDelta = Math.max(maxDelta, this.layout.lenDelta[i]!);
    this.lenOffset = maxDelta;
  }

  begin(x: number, y: number, azimuth: number): void {
    this.lastX = x;
    this.lastY = y;
    this.hasTheta = Number.isFinite(azimuth);
    this.theta = this.hasTheta ? azimuth + Math.PI / 2 : 0;
    const { u, v, count } = this.layout;
    const c = Math.cos(this.theta);
    const s = Math.sin(this.theta);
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
    const { u, v, lenDelta, stiffness, radius } = this.layout;
    const { damping, friction, splay, tipRadius, tipRadiusGain } = this.preset;
    let count = 0;
    let bx0 = Infinity;
    let by0 = Infinity;
    let bx1 = -Infinity;
    let by1 = -Infinity;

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
      this.lastX = st.x;
      this.lastY = st.y;

      const c = Math.cos(this.theta);
      const s = Math.sin(this.theta);
      const pen = st.p * this.penMax;
      const fan = 1 + splay * st.p;
      // Tilt leans the tips slightly away from the barrel and loads the
      // leading side. Kept small so the mark stays under the pen tip.
      const tiltMag = Math.sqrt(st.tiltX * st.tiltX + st.tiltY * st.tiltY);
      const leanX = st.tiltX * this.len * 0.15;
      const leanY = st.tiltY * this.len * 0.15;

      for (let i = 0; i < n; i++) {
        const ru = u[i]! * fan;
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
          data[o + 6] = i;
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
  const deficit = Math.max(0, tipCap - state.tipMass);
  const dm = Math.min(state.load, deficit * REFILL_RATE * ds);
  if (dm > 0) {
    const m = mix(state.tip, state.tipMass, state.pigment, dm);
    state.tip = [m[0], m[1], m[2]];
    state.tipHiding = (state.tipHiding * state.tipMass + state.hiding * dm) / (state.tipMass + dm);
    state.tipMass += dm;
    state.load -= dm;
  }
  const free = Math.max(0, tipCap * TIP_OVERFILL - state.tipMass);
  const wetHeight = canvas.height * canvas.wet;
  const fill = Math.min(1, Math.max(0, state.tipMass / tipCap));
  let pickup = preset.pickupRate * (1 + 2 * (1 - fill)) * f * ds * wetHeight;
  pickup = Math.min(pickup, free, canvas.height * 0.5);
  if (pickup > 0) {
    const m = mix(state.tip, state.tipMass, canvas.pigment, pickup);
    state.tip = [m[0], m[1], m[2]];
    state.wet = (state.wet * state.tipMass + canvas.wet * pickup) / (state.tipMass + pickup);
    state.tipHiding =
      (state.tipHiding * state.tipMass + canvas.hiding * pickup) / (state.tipMass + pickup);
    state.tipMass += pickup;
  } else pickup = 0;
  const deposit = Math.min(state.tipMass, state.tipMass * preset.depositRate * f * ds);
  state.tipMass -= deposit;
  return { deposit, pickup };
}

export const BRISTLE_STATE_FLOATS = 12;

/* ------------------------------------------------------------------ */
/* Initial per-bristle paint state                                      */
/* ------------------------------------------------------------------ */

/**
 * Per-bristle starting pigment and load. Two pigments on one brush are never
 * perfectly mixed: each bristle carries its own ratio (seeded jitter), which
 * is where colour ribbons and streaks in a stroke come from.
 * Layout: 8 floats per bristle — [r, g, b, load, wet, 0, 0, 0].
 */
export function initialBristleState(
  preset: BrushPreset,
  size: number,
  load: BrushLoad,
  layout: BristleLayout,
  model: PigmentModel,
): Float32Array {
  const capacity = brushCapacity(preset, size);
  const n = layout.count;
  const out = new Float32Array(n * BRISTLE_STATE_FLOATS);
  const prim = pigmentById(load.primary);
  const sec = load.secondary ? pigmentById(load.secondary) : null;
  const tipCap = capacity * TIP_FRACTION;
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
    const total = load.amount * capacity * (1 + 0.25 * layout.mixJitter[i]!);
    const tipMass = Math.min(total, tipCap * 0.9);
    const o = i * BRISTLE_STATE_FLOATS;
    out[o] = pig[0];
    out[o + 1] = pig[1];
    out[o + 2] = pig[2];
    out[o + 3] = total - tipMass;
    out[o + 4] = load.wetness;
    out[o + 5] = tipMass;
    out[o + 6] = hiding;
    out[o + 8] = pig[0];
    out[o + 9] = pig[1];
    out[o + 10] = pig[2];
    out[o + 11] = hiding;
  }
  return out;
}
