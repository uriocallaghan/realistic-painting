import type { BrushLoad, StrokeSample } from '@linseed/schema';

/**
 * A deterministic scripted stroke: a slow S-curve with a pressure ramp and
 * tilt, long enough to show deposit, bristle streaks and depletion.
 * Shared by the Lab's "test stroke" button and the benchmark/e2e scripts.
 */
export interface LabScene {
  id: string;
  label: string;
  strokes: Array<{ load: BrushLoad; size: number; samples: StrokeSample[]; dryBefore?: number }>;
}

/** Scenes that mirror tests/visual so the device can be compared with the CPU twin renders. */
export function makeScenes(width: number, height: number): LabScene[] {
  const red: BrushLoad = {
    primary: 'cadmium-red',
    secondary: null,
    ratio: 0,
    amount: 0.8,
    wetness: 0.9,
  };
  const white: BrushLoad = {
    primary: 'titanium-white',
    secondary: null,
    ratio: 0,
    amount: 0.9,
    wetness: 0.9,
  };
  const glaze: BrushLoad = {
    primary: 'alizarin-crimson',
    secondary: null,
    ratio: 0,
    amount: 0.25,
    wetness: 1,
  };
  const yb: BrushLoad = {
    primary: 'cadmium-yellow',
    secondary: 'ultramarine-blue',
    ratio: 0.45,
    amount: 0.85,
    wetness: 0.9,
  };
  const horizontal = (yc: number, x0: number, x1: number) =>
    makeTestStroke(width, height, { durationMs: 2200 }).map((s, i, a) => ({
      ...s,
      x: x0 + ((x1 - x0) * i) / (a.length - 1),
      y: yc,
    }));
  const vertical = (xc: number, y0: number, y1: number) =>
    makeTestStroke(width, height, { durationMs: 2200 }).map((s, i, a) => ({
      ...s,
      x: xc,
      y: y0 + ((y1 - y0) * i) / (a.length - 1),
    }));
  const cx = width / 2;
  const cy = height / 2;
  const L = Math.min(width, height) * 0.35;
  return [
    {
      id: 'milestone',
      label: 'Milestone S-stroke (yellow + ultramarine)',
      strokes: [{ load: yb, size: 34, samples: makeTestStroke(width, height) }],
    },
    {
      id: 'wet-on-wet',
      label: 'Wet on wet: white across wet red',
      strokes: [
        { load: red, size: 40, samples: horizontal(cy, cx - L, cx + L) },
        { load: white, size: 30, samples: vertical(cx, cy - L, cy + L) },
      ],
    },
    {
      id: 'wet-on-dry',
      label: 'Wet on dry: same cross after drying',
      strokes: [
        { load: red, size: 40, samples: horizontal(cy, cx - L, cx + L) },
        { load: white, size: 30, samples: vertical(cx, cy - L, cy + L), dryBefore: 86400 },
      ],
    },
    {
      id: 'glaze',
      label: 'Glaze: thin alizarin over dry white',
      strokes: [
        { load: white, size: 48, samples: horizontal(cy, cx - L, cx + L) },
        {
          load: glaze,
          size: 36,
          samples: horizontal(cy + 6, cx - L * 0.8, cx + L * 0.8),
          dryBefore: 86400,
        },
      ],
    },
  ];
}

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
