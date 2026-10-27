import { describe, expect, it } from 'vitest';
import { brushById } from '@linseed/engine';
import type { BrushLoad, StrokeSample } from '@linseed/schema';
import { CpuPipeline } from '../../packages/engine/src/reference/CpuPipeline';

/*
 * Media meeting media through the CPU twin (stroke/media.ts, deposit.wgsl). Each case lays one medium, then
 * crosses it with another, and reads the film: height (relief, and so the normals), binder, wetness and the
 * colour seen over the ground.
 */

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

interface Planes {
  height: Float32Array;
  paint: Float32Array;
  phys: Float32Array;
  w: number;
}
const planes = (c: CpuPipeline) => c as unknown as Planes;

const canvas = () => new CpuPipeline({ width: 240, height: 120, substratePreset: 'linen-fine' });

function draw(
  c: CpuPipeline,
  id: string,
  pigment: string,
  at: [number, number, number, number],
  p = 0.7,
  size?: number,
) {
  const b = brushById(id);
  c.stroke({
    preset: b,
    size: size ?? b.defaultSize,
    load: load(pigment),
    samples: line(...at, p),
  });
}

/** A horizontal band of `under`, crossed by a vertical stroke of `over` at x = 120. */
function crossing(under: string, over: string | null, pigment = 'ivory-black', p = 0.9) {
  const c = canvas();
  draw(c, under, 'cadmium-yellow', [20, 60, 220, 60]);
  if (over) draw(c, over, pigment, [120, 10, 120, 110], p);
  return c;
}

/** Mean over a box of the canvas. */
function mean(c: CpuPipeline, x0: number, x1: number, y0: number, y1: number) {
  const s = planes(c);
  const G = [0.82, 0.78, 0.7];
  let h = 0,
    wet = 0,
    binder = 0,
    seen = 0,
    blue = 0,
    n = 0;
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const q = y * s.w + x;
      const a = s.paint[q * 4 + 3]!;
      h += s.height[q]!;
      wet += s.phys[q * 4]!;
      binder += s.phys[q * 4 + 1]!;
      for (let k = 0; k < 3; k++) seen += (G[k]! * (1 - a) + s.paint[q * 4 + k]! * a) / 3;
      blue += s.paint[q * 4 + 2]!;
      n++;
    }
  return { h: h / n, wet: wet / n, binder: binder / n, seen: seen / n, blue: blue / n };
}

/** Film height in the 4 px down the middle of the crossing line, against the band away from it. */
const groove = (c: CpuPipeline) => mean(c, 118, 122, 54, 66).h / mean(c, 60, 100, 54, 66).h;

describe('media meeting media', { timeout: 60_000 }, () => {
  it('every film records what binds it', () => {
    expect(mean(crossing('hog-flat', null), 60, 180, 55, 65).binder).toBeCloseTo(0, 2);
    expect(mean(crossing('oil-pastel', null), 60, 180, 55, 65).binder).toBeGreaterThan(0.95);
    const c = canvas();
    draw(c, 'charcoal-pencil', 'ivory-black', [20, 60, 220, 60], 1, 20);
    expect(mean(c, 60, 180, 57, 63).binder).toBeLessThan(-0.8);
  });

  it('a hard lead drawn through wet oil carves a groove, and leaves dry oil whole', () => {
    expect(groove(crossing('hog-flat', null))).toBeGreaterThan(0.93);
    expect(groove(crossing('hog-flat', 'pencil-2h'))).toBeLessThan(0.8);
    const dry = crossing('hog-flat', null);
    dry.dry(86400 * 3);
    const before = mean(dry, 118, 122, 54, 66).h;
    draw(dry, 'pencil-2h', 'ivory-black', [120, 10, 120, 110], 0.9);
    // Graphite only adds a few µm on top of set paint.
    expect(mean(dry, 118, 122, 54, 66).h).toBeGreaterThan(before);
  });

  it('a hard point scratches through a pastel layer (sgraffito); a soft stick smears over it', () => {
    expect(groove(crossing('oil-pastel', 'pencil-2h'))).toBeLessThan(0.8);
    expect(groove(crossing('oil-pastel', 'soft-oil-pastel'))).toBeGreaterThan(0.95);
  });

  it('graphite skids on wax: the pastel layer stays almost all wax', () => {
    const c = crossing('oil-pastel', 'pencil-hb');
    expect(mean(c, 118, 122, 54, 66).binder).toBeGreaterThan(0.85);
  });

  it('a pastel layer never hardens: it is still soft days later, unlike oil', () => {
    const pastel = crossing('oil-pastel', null);
    const oil = crossing('hog-flat', null);
    pastel.dry(86400 * 3);
    oil.dry(86400 * 3);
    expect(mean(pastel, 60, 180, 55, 65).wet).toBeGreaterThan(0.25);
    expect(mean(oil, 60, 180, 55, 65).wet).toBeLessThan(0.05);
    // ...so a lead still carves it.
    draw(pastel, 'pencil-2h', 'ivory-black', [120, 10, 120, 110], 0.9);
    expect(groove(pastel)).toBeLessThan(0.85);
  });

  it('oil laid over pastel dissolves the wax into the paint', () => {
    const c = crossing('oil-pastel', 'hog-flat', 'ultramarine-blue', 0.7);
    const over = mean(c, 112, 128, 54, 66);
    const bare = mean(c, 112, 128, 85, 100);
    // The yellow wax stirs into the blue, and the film is part wax now.
    expect(over.blue).toBeLessThan(bare.blue * 0.9);
    expect(over.binder).toBeGreaterThan(0.1);
    expect(over.binder).toBeLessThan(0.9);
  });

  it('wet paint takes up loose charcoal: white dragged across it turns grey', () => {
    const c = canvas();
    draw(c, 'charcoal-pencil', 'ivory-black', [20, 60, 220, 60], 1, 20);
    draw(c, 'hog-flat', 'titanium-white', [120, 10, 120, 110]);
    const clean = canvas();
    draw(clean, 'hog-flat', 'titanium-white', [120, 10, 120, 110]);
    expect(mean(c, 110, 130, 75, 100).seen).toBeLessThan(
      mean(clean, 110, 130, 75, 100).seen - 0.05,
    );
  });

  it('ink is shed by wax: a crayon resist takes little of a wash, which pools at its edges', () => {
    const c = new CpuPipeline({ width: 80, height: 80, substratePreset: 'linen-fine' });
    const short = (x0: number, y0: number, x1: number, y1: number, p: number) =>
      line(x0, y0, x1, y1, p).filter((_, i) => i % 2 === 0);
    const crayon = brushById('wax-crayon');
    c.stroke({
      preset: crayon,
      size: 20,
      load: load('titanium-white'),
      samples: short(5, 40, 75, 40, 1),
    });
    const s = planes(c);
    const before = Float32Array.from(s.height);
    const goat = brushById('goat-brush');
    c.stroke({
      preset: goat,
      size: 24,
      load: load('ivory-black'),
      samples: short(40, 5, 40, 75, 0.7),
    });
    c.settleWash();
    // Ink fixed into the film, by its stain height.
    const fixed = (y0: number, y1: number) => {
      let sum = 0;
      for (let y = y0; y < y1; y++)
        for (let x = 34; x < 46; x++) sum += s.height[y * 80 + x]! - before[y * 80 + x]!;
      return sum / ((y1 - y0) * 12);
    };
    const onWax = fixed(35, 46);
    const onPaper = fixed(56, 66);
    expect(onPaper).toBeGreaterThan(0.1);
    expect(onWax).toBeLessThan(onPaper * 0.5);
  });
});
