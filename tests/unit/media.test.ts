import { describe, expect, it } from 'vitest';
import { BRUSHES, COLLECTIONS, brushById } from '@linseed/engine';
import type { BrushLoad, StrokeSample } from '@linseed/schema';
import { CpuPipeline } from '../../packages/engine/src/reference/CpuPipeline';

const load = (primary: string): BrushLoad => ({
  primary,
  secondary: null,
  ratio: 0,
  amount: 0.85,
  wetness: 0.9,
});

function line(x0: number, y0: number, x1: number, y1: number, p: number): StrokeSample[] {
  return Array.from({ length: 90 }, (_, i) => {
    const u = i / 89;
    return {
      t: u * 700,
      x: x0 + (x1 - x0) * u,
      y: y0 + (y1 - y0) * u,
      p,
      tiltX: 0,
      tiltY: 0,
      azimuth: NaN,
    };
  });
}

/** Painted pixels, median coverage and median film (µm) in a window of the canvas. */
function measure(c: CpuPipeline, x0: number, x1: number) {
  const {
    height: H,
    paint: P,
    w,
    h,
  } = c as unknown as {
    height: Float32Array;
    paint: Float32Array;
    w: number;
    h: number;
  };
  const films: number[] = [];
  const covs: number[] = [];
  for (let y = 0; y < h; y++)
    for (let x = x0; x < x1; x++) {
      const q = y * w + x;
      if (H[q]! > 0.05) {
        films.push(H[q]!);
        covs.push(P[q * 4 + 3]!);
      }
    }
  films.sort((a, b) => a - b);
  covs.sort((a, b) => a - b);
  return {
    px: films.length,
    cov: covs[covs.length >> 1] ?? 0,
    film: films[films.length >> 1] ?? 0,
  };
}

function stroke(id: string, p: number, dir: [number, number, number, number] = [20, 40, 220, 40]) {
  const b = brushById(id);
  const c = new CpuPipeline({ width: 240, height: 80, substratePreset: 'linen-fine' });
  c.stroke({ preset: b, size: b.defaultSize, load: load('ivory-black'), samples: line(...dir, p) });
  return c;
}

describe('collections', () => {
  it('every tool belongs to a collection, and every collection has tools', () => {
    const ids = COLLECTIONS.map((c) => c.id);
    for (const b of BRUSHES) expect(ids, b.id).toContain(b.collection);
    for (const c of ids)
      expect(BRUSHES.filter((b) => b.collection === c).length, c).toBeGreaterThan(3);
    expect(new Set(BRUSHES.map((b) => b.id)).size).toBe(BRUSHES.length);
  });
});

// Whole strokes through the CPU twin: seconds each, more when the machine is busy.
describe('dry and fluid media', { timeout: 30_000 }, () => {
  it('a pencil grazes the tooth at a light touch and fills it when pressed', () => {
    const light = measure(stroke('pencil-hb', 0.3), 60, 180);
    const hard = measure(stroke('pencil-hb', 1), 60, 180);
    expect(light.px).toBeGreaterThan(50);
    expect(hard.px).toBeGreaterThan(light.px * 1.3);
  });

  it('graphite lies flat and dry, and never runs out', () => {
    const c = stroke('pencil-6b', 0.7, [10, 40, 230, 40]);
    const start = measure(c, 20, 70);
    const end = measure(c, 170, 220);
    expect(start.film).toBeLessThan(12);
    expect(end.px).toBeGreaterThan(start.px * 0.7);
    expect(c.stats().meanWet).toBeLessThan(0.1);
  });

  it('ink is a thin film that still covers the canvas solidly', () => {
    const m = measure(stroke('fineliner', 0.6), 60, 180);
    expect(m.film).toBeLessThan(15);
    expect(m.cov).toBeGreaterThan(0.95);
  });

  it('an oil pastel builds a body of colour, unlike a pencil', () => {
    const pastel = measure(stroke('oil-pastel', 0.7), 60, 180);
    const pencil = measure(stroke('pencil-hb', 0.7), 60, 180);
    expect(pastel.film).toBeGreaterThan(pencil.film * 4);
  });

  it('a broad nib is thin along its edge and wide across it', () => {
    // The nib is held at 45° (edge from lower left to upper right): a stroke that way is a hairline.
    const along = measure(stroke('calligraphy-nib', 0.7, [40, 70, 110, 0]), 0, 240);
    const across = measure(stroke('calligraphy-nib', 0.7, [40, 0, 110, 70]), 0, 240);
    expect(across.px).toBeGreaterThan(along.px * 2);
  });
});
