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
import type { BrushPreset } from './presets';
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
  count: number;
}

/** Output geometry for one substep × all bristles. Flat arrays, 6 floats per bristle. */
export const SPLAT_FLOATS = 8;

export function makeLayout(preset: BrushPreset, size: number, seed: number): BristleLayout {
  const rnd = mulberry32(seed);
  const n = preset.bristleCount;
  const width = size;
  const thick = Math.max(1.5, size * preset.aspect);
  const cols = Math.max(2, Math.round(Math.sqrt(n * (width / thick))));
  const rows = Math.max(1, Math.ceil(n / cols));
  const u = new Float32Array(n);
  const v = new Float32Array(n);
  const lenDelta = new Float32Array(n);
  const stiffness = new Float32Array(n);
  const mixJitter = new Float32Array(n);
  const len = size * preset.lengthFactor;
  let i = 0;
  for (let r = 0; r < rows && i < n; r++) {
    for (let c = 0; c < cols && i < n; c++) {
      const cu = ((c + 0.5) / cols - 0.5) * width;
      const cv = ((r + 0.5) / rows - 0.5) * thick;
      const cellW = width / cols;
      const cellH = thick / rows;
      u[i] = cu + (rnd() - 0.5) * cellW * 0.9;
      v[i] = cv + (rnd() - 0.5) * cellH * 0.9;
      // Edge bristles of a worn hog brush are slightly shorter.
      const edge = Math.abs(cu) / (width * 0.5);
      lenDelta[i] = (rnd() - 0.5) * 2 * preset.lengthJitter * len - edge * edge * 0.04 * len;
      stiffness[i] = preset.stiffness * (0.8 + rnd() * 0.4);
      mixJitter[i] = (rnd() - 0.5) * 0.5;
      i++;
    }
  }
  // Shapes: filbert rounds the corners by shortening corner bristles.
  if (preset.shape === 'filbert') {
    for (let k = 0; k < n; k++) {
      const eu = (u[k]! / (width * 0.5)) ** 2;
      lenDelta[k]! -= eu * eu * 0.25 * len;
    }
  }
  return { u, v, lenDelta, stiffness, mixJitter, count: n };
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
    const { u, v, lenDelta, stiffness } = this.layout;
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
          const r = tipRadius + tipRadiusGain * Math.min(1, force);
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
  /** paint mass carried, µm·px² */
  load: number;
  /** linear reflectance of the carried paint */
  pigment: [number, number, number];
  wet: number;
}

export interface CanvasSample {
  height: number;
  wet: number;
  pigment: [number, number, number];
}

export interface LoadStepResult {
  deposit: number;
  pickup: number;
}

/**
 * One bristle, one substep: how much paint leaves the bristle and how much
 * wet paint it picks up. Mirrors `bristle_load.wgsl` exactly.
 */
export function stepLoad(
  state: LoadState,
  preset: BrushPreset,
  force: number,
  ds: number,
  canvas: CanvasSample,
  mix: (
    a: readonly [number, number, number],
    wa: number,
    b: readonly [number, number, number],
    wb: number,
  ) => readonly [number, number, number],
): LoadStepResult {
  if (force <= 0) return { deposit: 0, pickup: 0 };
  const f = Math.min(1.5, force);
  // Pickup: wet paint under the tip migrates onto the bristle (dirty brush),
  // limited by the free capacity.
  const free = Math.max(0, preset.capacity - state.load);
  const wetHeight = canvas.height * canvas.wet;
  let pickup = preset.pickupRate * f * ds * wetHeight;
  pickup = Math.min(pickup, free, canvas.height * 0.5);
  if (pickup > 0) {
    const mixed = mix(state.pigment, state.load, canvas.pigment, pickup);
    state.pigment = [mixed[0], mixed[1], mixed[2]];
    state.wet = (state.wet * state.load + canvas.wet * pickup) / (state.load + pickup);
    state.load += pickup;
  }
  // Depletion: deposit is proportional to the remaining load, so a brush never
  // "runs out" abruptly — it thins, skips and finally only scuffs the surface.
  const deposit = Math.min(state.load, state.load * preset.depositRate * f * ds);
  state.load -= deposit;
  return { deposit, pickup };
}
