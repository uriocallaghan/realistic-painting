/**
 * Visual reference renders from the CPU twin. Writes PNGs to
 * artifacts/reference/ so the behaviour can be inspected without a GPU,
 * and asserts coarse physical plausibility.
 */
import { mkdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { CpuPipeline } from '../../packages/engine/src/reference/CpuPipeline';
import { HOG_FLAT } from '@linseed/engine';
import type { StrokeSample, StudioLightInput } from '@linseed/schema';

const OUT = 'artifacts/reference';
mkdirSync(OUT, { recursive: true });
const LIGHT: StudioLightInput = {
  azimuth: Math.PI * 0.75,
  elevation: Math.PI * 0.28,
  intensity: 1,
};

async function save(
  name: string,
  c: CpuPipeline,
  modes: Array<'rendered' | 'height' | 'pigment' | 'wetness' | 'normals'> = ['rendered'],
  light = LIGHT,
) {
  for (const m of modes) {
    const rgb = c.render(light, m);
    await sharp(Buffer.from(rgb), { raw: { width: c.w, height: c.h, channels: 3 } })
      .png()
      .toFile(`${OUT}/${name}-${m}.png`);
  }
}

function sCurve(
  w: number,
  h: number,
  opts: {
    x0?: number;
    x1?: number;
    yc?: number;
    amp?: number;
    n?: number;
    pMax?: number;
    speedPxS?: number;
    tilt?: number;
  } = {},
): StrokeSample[] {
  const n = opts.n ?? 220;
  const x0 = opts.x0 ?? w * 0.1;
  const x1 = opts.x1 ?? w * 0.9;
  const yc = opts.yc ?? h * 0.5;
  const amp = opts.amp ?? h * 0.15;
  const pMax = opts.pMax ?? 0.85;
  const speed = opts.speedPxS ?? 350;
  const len = x1 - x0;
  const out: StrokeSample[] = [];
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1);
    const x = x0 + len * u;
    const y = yc + amp * Math.sin(u * Math.PI * 2);
    const p = 0.2 + (pMax - 0.2) * Math.sin(Math.min(1, u * 1.25) * Math.PI) ** 0.6;
    out.push({
      t: (u * len * 1000) / speed,
      x,
      y,
      p: Math.min(1, p),
      tiltX: opts.tilt ?? 15,
      tiltY: 8,
      azimuth: NaN,
    });
  }
  return out;
}

const yellowBlue = {
  primary: 'cadmium-yellow',
  secondary: 'ultramarine-blue',
  ratio: 0.45,
  amount: 0.85,
  wetness: 0.9,
};
const white = { primary: 'titanium-white', secondary: null, ratio: 0, amount: 0.9, wetness: 0.9 };
const red = { primary: 'cadmium-red', secondary: null, ratio: 0, amount: 0.8, wetness: 0.9 };

describe('reference renders', () => {
  it('milestone stroke: two pigments on linen', async () => {
    const c = new CpuPipeline({ width: 640, height: 320 });
    c.stroke({ preset: HOG_FLAT, size: 34, load: yellowBlue, samples: sCurve(640, 320) });
    const s = c.stats();
    await save('milestone', c, ['rendered', 'height', 'pigment', 'normals']);
    expect(s.paintedPx).toBeGreaterThan(5000);
    expect(s.maxHeight).toBeGreaterThan(20);
    expect(s.maxHeight).toBeLessThan(600);
  }, 60_000);

  it('wet-on-wet: white crossing wet red smears and mixes', async () => {
    const c = new CpuPipeline({ width: 480, height: 480 });
    c.stroke({
      preset: HOG_FLAT,
      size: 40,
      load: red,
      samples: sCurve(480, 480, { amp: 0, yc: 240 }),
    });
    c.stroke({
      preset: HOG_FLAT,
      size: 30,
      load: white,
      samples: sCurve(480, 480, { amp: 0, yc: 240 }).map((s) => ({ ...s, x: s.y, y: s.x })),
      seed: 2,
    });
    await save('wet-on-wet', c, ['rendered', 'pigment', 'wetness']);
    expect(c.stats().paintedPx).toBeGreaterThan(5000);
  }, 60_000);

  it('wet-on-dry: the same crossing after drying keeps the red intact', async () => {
    const c = new CpuPipeline({ width: 480, height: 480 });
    c.stroke({
      preset: HOG_FLAT,
      size: 40,
      load: red,
      samples: sCurve(480, 480, { amp: 0, yc: 240 }),
    });
    c.dry(86400);
    c.stroke({
      preset: HOG_FLAT,
      size: 30,
      load: white,
      samples: sCurve(480, 480, { amp: 0, yc: 240 }).map((s) => ({ ...s, x: s.y, y: s.x })),
      seed: 2,
    });
    await save('wet-on-dry', c, ['rendered', 'pigment']);
  }, 60_000);

  it('depletion: a long stroke runs dry', async () => {
    const c = new CpuPipeline({ width: 900, height: 200 });
    c.stroke({
      preset: HOG_FLAT,
      size: 28,
      load: { ...yellowBlue, amount: 0.5 },
      samples: sCurve(900, 200, { amp: 20, n: 400, x0: 30, x1: 870 }),
    });
    await save('depletion', c, ['rendered', 'height']);
    const s = c.stats();
    expect(s.paintedPx).toBeGreaterThan(1000);
  }, 60_000);

  it('glaze: thin alizarin over dry white stays transparent and saturated', async () => {
    const c = new CpuPipeline({ width: 480, height: 240 });
    c.stroke({
      preset: HOG_FLAT,
      size: 48,
      load: white,
      samples: sCurve(480, 240, { amp: 0, yc: 120, pMax: 0.9 }),
    });
    c.dry(86400);
    const glaze = {
      primary: 'alizarin-crimson',
      secondary: null,
      ratio: 0,
      amount: 0.25,
      wetness: 1,
    };
    c.stroke({
      preset: HOG_FLAT,
      size: 36,
      load: glaze,
      samples: sCurve(480, 240, { amp: 0, yc: 126, x0: 70, x1: 410, pMax: 0.6 }),
      seed: 3,
    });
    await save('glaze', c, ['rendered', 'pigment']);
    // Over the middle of the glaze the colour must be a saturated red, lighter than alizarin's masstone.
    let r = 0;
    let g = 0;
    let n = 0;
    for (let y = 112; y < 136; y++) {
      for (let x = 200; x < 280; x++) {
        const q = y * 480 + x;
        r += c.paint[q * 4]!;
        g += c.paint[q * 4 + 1]!;
        n++;
      }
    }
    expect(r / n).toBeGreaterThan((g / n) * 1.5);
    expect(r / n).toBeGreaterThan(0.2);
  }, 60_000);

  it('raking light reveals the relief', async () => {
    const c = new CpuPipeline({ width: 480, height: 320 });
    c.stroke({ preset: HOG_FLAT, size: 34, load: yellowBlue, samples: sCurve(480, 320) });
    await save('raking', c, ['rendered'], { azimuth: 0, elevation: 0.25, intensity: 1.2 });
  }, 60_000);
});

describe('eight brushes', () => {
  it('each brush leaves a distinct mark', async () => {
    const { BRUSHES } = await import('@linseed/engine');
    const W = 520;
    const H = 150;
    const tiles: Buffer[] = [];
    const marks: Record<string, number> = {};
    // Tools that carry no paint (blender, rag) are covered by their own test below, ink brushes (which
    // run a whole wash after each stroke) in tests/unit/ink.test.ts.
    for (const b of BRUSHES.filter((x) => x.loadsPaint && x.medium !== 'ink')) {
      const c = new CpuPipeline({ width: W, height: H });
      // a loaded stroke, then the same brush dragged through it dry-ish
      c.stroke({
        preset: b,
        size: b.defaultSize,
        load: { ...yellowBlue, amount: b.id === 'dry-brush' ? 0.6 : 0.85 },
        samples: sCurve(W, H, { amp: 18, x0: 30, x1: 490, pMax: 0.85 }),
      });
      const s = c.stats();
      marks[b.id] = s.paintedPx;
      expect(s.paintedPx, b.id).toBeGreaterThan(300);
      const rgb = c.render(LIGHT, 'rendered');
      tiles.push(Buffer.from(rgb));
      await sharp(Buffer.from(rgb), { raw: { width: W, height: H, channels: 3 } })
        .png()
        .toFile(`${OUT}/brush-${b.id}-rendered.png`);
    }
    // contact sheet
    const sheet = Buffer.alloc(W * H * 3 * tiles.length);
    tiles.forEach((t, i) => t.copy(sheet, i * W * H * 3));
    await sharp(sheet, { raw: { width: W, height: H * tiles.length, channels: 3 } })
      .png()
      .toFile(`${OUT}/brushes-sheet.png`);
    console.log(JSON.stringify(marks));
  }, 120_000);
});
