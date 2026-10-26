import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BRUSHES, WASH, brushById } from '@linseed/engine';
import type { BrushLoad, StrokeSample } from '@linseed/schema';
import { CpuPipeline } from '../../packages/engine/src/reference/CpuPipeline';

const load = (water: number, primary = 'sumi-1'): BrushLoad => ({
  primary,
  secondary: null,
  ratio: 0,
  amount: 0.9,
  wetness: 0.9,
  water,
});

function line(x0: number, x1: number, y: number, p = 0.7): StrokeSample[] {
  return Array.from({ length: 30 }, (_, i) => {
    const u = i / 29;
    return { t: u * 400, x: x0 + (x1 - x0) * u, y, p, tiltX: 0, tiltY: 0, azimuth: NaN };
  });
}

const W = 96;
const H = 48;
const paper = (substratePreset: 'xuan-raw' | 'xuan-sized' = 'xuan-raw') =>
  new CpuPipeline({ width: W, height: H, substratePreset });

/** Ink solids fixed in the film (µm), from the height it added. */
const fixedInk = (c: CpuPipeline) => c.height.reduce((a, h) => a + h, 0) / WASH.RELIEF;
/** Ink still in the wash. */
const washInk = (c: CpuPipeline) =>
  c.wash.S.reduce((a, s) => a + s, 0) + c.wash.F.reduce((a, f) => a + f, 0);
/** Pixels the stroke stained. */
const stained = (c: CpuPipeline) => c.height.filter((h) => h > 1e-5).length;
/** Mean luminance of the film along the middle of the stroke (row y, x 35..60). */
function darkness(c: CpuPipeline, y = 24): number {
  let sum = 0;
  for (let x = 35; x < 60; x++) {
    const q = y * W + x;
    sum += 0.2126 * c.paint[q * 4]! + 0.7152 * c.paint[q * 4 + 1]! + 0.0722 * c.paint[q * 4 + 2]!;
  }
  return sum / 25;
}

describe('ink collection', () => {
  it('is all Chinese ink brushes that lay ink and water', () => {
    const ink = BRUSHES.filter((b) => b.collection === 'ink');
    expect(ink.length).toBe(6);
    for (const b of ink) expect(b.medium, b.id).toBe('ink');
    expect(ink.filter((b) => b.waterOnly).map((b) => b.id)).toEqual(['water-brush']);
  });

  it('keeps the WGSL wash constants in step with stroke/wash.ts', () => {
    const wgsl = readFileSync('packages/engine/src/shaders/wash.wgsl', 'utf8');
    for (const [k, v] of Object.entries(WASH)) {
      if (k === 'HZ' || k === 'SECONDS' || k === 'REACH') continue;
      const m = new RegExp(`const WASH_${k}: f32 = ([-0-9.e]+);`).exec(wgsl);
      expect(m, k).not.toBeNull();
      expect(Number(m![1]), k).toBeCloseTo(v, 6);
    }
  });
});

// Whole strokes and their wash through the CPU twin: seconds each.
describe('ink in paper', { timeout: 60_000 }, () => {
  it('loses no ink while it spreads and fixes', () => {
    const c = paper();
    c.stroke({
      preset: brushById('goat-brush'),
      size: 10,
      load: load(0.4),
      samples: line(22, 72, 24),
      settle: false,
    });
    const laid = fixedInk(c) + washInk(c);
    expect(laid).toBeGreaterThan(0.5);
    c.advanceWash(0.5);
    expect(fixedInk(c) + washInk(c)).toBeCloseTo(laid, 1);
    c.settleWash();
    expect(washInk(c)).toBe(0);
    // Only traces too faint to see are dropped at the end.
    expect(fixedInk(c)).toBeGreaterThan(laid * 0.97);
  });

  it('lets ink down in tones: more water, a paler mark', () => {
    const tone = (water: number) => {
      const c = paper();
      c.stroke({
        preset: brushById('lanzhu-brush'),
        size: 9,
        load: load(water),
        samples: line(22, 72, 24),
      });
      return darkness(c);
    };
    const jiao = tone(0.05);
    const zhong = tone(0.45);
    const dan = tone(0.8);
    expect(jiao).toBeLessThan(zhong);
    expect(zhong).toBeLessThan(dan);
    expect(jiao).toBeLessThan(0.12);
    expect(dan).toBeGreaterThan(0.35);
  });

  it('bleeds on raw xuan and stays put on sized xuan', () => {
    const spread = (p: 'xuan-raw' | 'xuan-sized') => {
      const c = paper(p);
      c.stroke({
        preset: brushById('goat-brush'),
        size: 10,
        load: load(0.5),
        samples: line(22, 72, 24),
      });
      return stained(c);
    };
    expect(spread('xuan-raw')).toBeGreaterThan(spread('xuan-sized') * 1.2);
  });

  it('cannot lift dry ink, but clean water spreads wet ink', () => {
    const goat = brushById('goat-brush');
    const water = brushById('water-brush');
    // Dry: the water brush leaves the fixed ink exactly where it was.
    const dry = paper();
    dry.stroke({ preset: goat, size: 10, load: load(0.3), samples: line(22, 72, 24) });
    const before = Float32Array.from(dry.height);
    dry.stroke({ preset: water, size: 10, load: load(1), samples: line(22, 72, 24) });
    let moved = 0;
    for (let q = 0; q < W * H; q++) moved += Math.abs(dry.height[q]! - before[q]!);
    expect(moved / WASH.RELIEF).toBeLessThan(1e-3);
    // Wet: water laid into the wet stroke carries its ink further.
    const wet = paper();
    wet.stroke({
      preset: goat,
      size: 10,
      load: load(0.3),
      samples: line(22, 72, 24),
      settle: false,
    });
    wet.stroke({ preset: water, size: 10, load: load(1), samples: line(22, 72, 30) });
    expect(stained(wet)).toBeGreaterThan(stained(dry) * 1.05);
  });
});
