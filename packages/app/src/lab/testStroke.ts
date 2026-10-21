import type { StrokeSample } from '@linseed/schema';

/**
 * A deterministic scripted stroke: a slow S-curve with a pressure ramp and
 * tilt, long enough to show deposit, bristle streaks and depletion.
 * Shared by the Lab's "test stroke" button and the benchmark/e2e scripts.
 */
export function makeTestStroke(
  width: number,
  height: number,
  opts: { durationMs?: number; samplesPerSecond?: number; seedPhase?: number } = {},
): StrokeSample[] {
  const duration = opts.durationMs ?? 2600;
  const rate = opts.samplesPerSecond ?? 120;
  const phase = opts.seedPhase ?? 0;
  const n = Math.max(2, Math.round((duration / 1000) * rate));
  const out: StrokeSample[] = [];
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1);
    const x = width * (0.12 + 0.76 * u);
    const y =
      height *
      (0.5 + 0.18 * Math.sin(u * Math.PI * 2 + phase) - 0.08 * Math.sin(u * Math.PI * 6 + phase));
    const p = 0.25 + 0.6 * Math.sin(Math.min(1, u * 1.3) * Math.PI) ** 0.7;
    out.push({
      t: (u * duration) | 0,
      x,
      y,
      p: Math.min(1, p),
      tiltX: 18 * Math.cos(u * Math.PI),
      tiltY: 12,
      azimuth: NaN,
    });
  }
  return out;
}
