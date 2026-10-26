import { describe, expect, it } from 'vitest';
import { BLENDER, HOG_FLAT, RAG } from '@linseed/engine';
import type { BrushLoad, StrokeSample } from '@linseed/schema';
import { CpuPipeline } from '../../packages/engine/src/reference/CpuPipeline';

const load = (primary: string): BrushLoad => ({
  primary,
  secondary: null,
  ratio: 0,
  amount: 0.85,
  wetness: 0.9,
});

function line(x0: number, y0: number, x1: number, y1: number, p = 0.85): StrokeSample[] {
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

function patch(c: CpuPipeline, pigment: string): void {
  for (let k = 0; k < 4; k++)
    c.stroke({
      preset: HOG_FLAT,
      size: 46,
      load: load(pigment),
      samples: line(20, 30 + k * 26, 280, 34 + k * 26),
    });
}

// Whole strokes through the CPU twin: seconds each, more when the machine is busy.
describe('clean tools', { timeout: 30_000 }, () => {
  it('the rag lifts wet paint off the canvas', () => {
    const c = new CpuPipeline({ width: 300, height: 150 });
    patch(c, 'ultramarine-blue');
    const before = c.stats().totalVolume;
    c.stroke({
      preset: RAG,
      size: 60,
      load: load('titanium-white'),
      samples: line(40, 75, 260, 75, 0.95),
    });
    expect(c.stats().totalVolume).toBeLessThan(before * 0.85);
  });

  it('the rag leaves dry paint alone', () => {
    const c = new CpuPipeline({ width: 300, height: 150 });
    patch(c, 'ultramarine-blue');
    c.dry(86400);
    const before = c.stats().totalVolume;
    c.stroke({
      preset: RAG,
      size: 60,
      load: load('titanium-white'),
      samples: line(40, 75, 260, 75, 0.95),
    });
    expect(c.stats().totalVolume).toBeGreaterThan(before * 0.97);
  });

  it('the blender adds no paint of its own and mixes neighbouring wet colours', () => {
    const c = new CpuPipeline({ width: 300, height: 150 });
    for (let k = 0; k < 3; k++) {
      c.stroke({
        preset: HOG_FLAT,
        size: 44,
        load: load('cadmium-red'),
        samples: line(10, 50 + k * 12, 150, 52 + k * 12),
      });
      c.stroke({
        preset: HOG_FLAT,
        size: 44,
        load: load('titanium-white'),
        samples: line(150, 50 + k * 12, 290, 52 + k * 12),
      });
    }
    const before = c.stats().totalVolume;
    const at = (x: number) => c.paint[(75 * 300 + x) * 4 + 1]!; // green channel
    const seamBefore = Math.abs(at(140) - at(160));
    for (let k = 0; k < 3; k++)
      c.stroke({
        preset: BLENDER,
        size: 40,
        load: load('ivory-black'),
        samples: line(90, 70 + k * 4, 210, 74 + k * 4, 0.9),
      });
    expect(c.stats().totalVolume).toBeLessThanOrEqual(before * 1.001);
    // The hard seam between red and white softens.
    expect(Math.abs(at(140) - at(160))).toBeLessThan(seamBefore);
  });
});
