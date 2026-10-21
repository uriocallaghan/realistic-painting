/**
 * Turns raw pointer samples into fixed-spacing simulation substeps.
 *
 * Deterministic: the same samples always yield the same substeps, regardless of
 * frame timing. Leftover travel is carried across frames, and the number of
 * substeps processed per frame is capped (overflow is processed next frame).
 */
import type { StrokeSample } from '@linseed/schema';
import type { Substep } from '../brush/BristleModel';

export interface SchedulerOptions {
  /** distance between substeps, px */
  spacing: number;
  /** cap per `take()` call */
  maxPerFrame: number;
}

const DEG = Math.PI / 180;

function tiltVector(s: StrokeSample): [number, number] {
  // Pointer Events: tiltX is the angle between the Y–Z plane and the pen; the
  // projection of the barrel onto the canvas points along (tan tiltX, tan tiltY).
  const tx = Math.tan(s.tiltX * DEG);
  const ty = Math.tan(s.tiltY * DEG);
  const m = Math.hypot(tx, ty);
  if (m < 1e-6) return [0, 0];
  const angle = Math.atan(m); // tilt from vertical
  const k = Math.sin(angle) / m;
  return [tx * k, ty * k];
}

export class StrokeScheduler {
  private readonly queue: Substep[] = [];
  private last: StrokeSample | null = null;
  private carry = 0;
  private lastT = 0;
  readonly opts: SchedulerOptions;

  constructor(opts?: Partial<SchedulerOptions>) {
    this.opts = { spacing: 0.75, maxPerFrame: 96, ...opts };
  }

  reset(): void {
    this.queue.length = 0;
    this.last = null;
    this.carry = 0;
    this.lastT = 0;
  }

  /** Feed one or more raw samples (already coalesced, in order). */
  push(samples: readonly StrokeSample[]): void {
    for (const s of samples) this.pushOne(s);
  }

  private pushOne(s: StrokeSample): void {
    const prev = this.last;
    this.last = s;
    if (!prev) {
      const [tx, ty] = tiltVector(s);
      this.queue.push({
        x: s.x,
        y: s.y,
        p: s.p,
        tiltX: tx,
        tiltY: ty,
        azimuth: s.azimuth,
        dt: 0.001,
        // The first contact is a dab: give it one spacing of travel so the
        // bristles deposit even before the pen moves.
        ds: this.opts.spacing,
      });
      this.lastT = s.t;
      this.carry = this.opts.spacing;
      return;
    }
    const dx = s.x - prev.x;
    const dy = s.y - prev.y;
    const dist = Math.hypot(dx, dy);
    const dtTotal = Math.max(0, (s.t - prev.t) / 1000);
    if (dist < 1e-6) {
      // Stationary dwell: pressure changes still matter (press harder in place).
      if (Math.abs(s.p - prev.p) > 0.02) {
        const [tx, ty] = tiltVector(s);
        this.queue.push({
          x: s.x,
          y: s.y,
          p: s.p,
          tiltX: tx,
          tiltY: ty,
          azimuth: s.azimuth,
          dt: Math.max(dtTotal, 0.001),
          ds: 0,
        });
      }
      this.lastT = s.t;
      return;
    }
    const { spacing } = this.opts;
    let d = this.carry;
    const [tx0, ty0] = tiltVector(prev);
    const [tx1, ty1] = tiltVector(s);
    // The previous substep sits `spacing - carry` before this segment's start.
    let lastF = (this.carry - spacing) / dist;
    while (d <= dist) {
      const f = d / dist;
      const t = prev.t + (s.t - prev.t) * f;
      this.queue.push({
        x: prev.x + dx * f,
        y: prev.y + dy * f,
        p: prev.p + (s.p - prev.p) * f,
        tiltX: tx0 + (tx1 - tx0) * f,
        tiltY: ty0 + (ty1 - ty0) * f,
        azimuth: Number.isFinite(s.azimuth) ? s.azimuth : prev.azimuth,
        dt: Math.max((t - this.lastT) / 1000, 0.00025),
        ds: (f - lastF) * dist,
      });
      this.lastT = t;
      lastF = f;
      d += spacing;
    }
    this.carry = d - dist;
  }

  /** Take up to `maxPerFrame` substeps for this frame. */
  take(): Substep[] {
    const n = Math.min(this.queue.length, this.opts.maxPerFrame);
    return this.queue.splice(0, n);
  }

  get pending(): number {
    return this.queue.length;
  }
}
