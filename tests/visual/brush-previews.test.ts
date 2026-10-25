/**
 * Generates the stroke previews the brush picker shows instead of names:
 * every tool paints one real mark with the CPU twin of the engine.
 *
 *   npm run previews   (writes packages/app/public/brushes/<id>.png)
 *
 * Opt-in, so the normal test run never rewrites app assets.
 */
import { mkdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { CpuPipeline } from '../../packages/engine/src/reference/CpuPipeline';
import { BRUSHES, HOG_FLAT, type BrushPreset } from '@linseed/engine';
import { DEFAULT_LIGHT, type BrushLoad, type StrokeSample } from '@linseed/schema';

const OUT = 'packages/app/public/brushes';
const W = 360;
const H = 150;

const load = (primary: string, secondary: string | null = null, amount = 0.85): BrushLoad => ({
  primary,
  secondary,
  ratio: 0.4,
  amount,
  wetness: 0.9,
});

function curve(x0: number, x1: number, yc: number, amp: number, pMax = 0.85): StrokeSample[] {
  const n = 160;
  const out: StrokeSample[] = [];
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1);
    out.push({
      t: u * 1100,
      x: x0 + (x1 - x0) * u,
      y: yc + amp * Math.sin(u * Math.PI * 1.6 - 0.4),
      p: Math.min(1, 0.22 + (pMax - 0.22) * Math.sin(Math.min(1, u * 1.2) * Math.PI) ** 0.6),
      tiltX: 12,
      tiltY: 6,
      azimuth: NaN,
    });
  }
  return out;
}

function line(x0: number, y0: number, x1: number, y1: number, p = 0.85): StrokeSample[] {
  const n = 90;
  return Array.from({ length: n }, (_, i) => {
    const u = i / (n - 1);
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

function paintPreview(b: BrushPreset): CpuPipeline {
  const c = new CpuPipeline({ width: W, height: H });
  const size = Math.min(
    b.sizeRange[1],
    Math.max(b.sizeRange[0], b.id === 'rigger' ? 7 : b.defaultSize),
  );
  if (b.id === 'blender') {
    // Two wet colours side by side, then the clean blender drawn across the seam.
    for (let k = 0; k < 3; k++) {
      c.stroke({
        preset: HOG_FLAT,
        size: 44,
        load: load('cadmium-red'),
        samples: line(20, 40 + k * 10, 180, 44 + k * 10),
      });
      c.stroke({
        preset: HOG_FLAT,
        size: 44,
        load: load('cadmium-yellow'),
        samples: line(180, 40 + k * 10, 340, 44 + k * 10),
      });
    }
    c.stroke({
      preset: b,
      size,
      load: load('titanium-white'),
      samples: line(60, 60, 300, 70, 0.9),
    });
    c.stroke({
      preset: b,
      size,
      load: load('titanium-white'),
      samples: line(300, 76, 60, 66, 0.9),
    });
    return c;
  }
  if (b.id === 'rag') {
    // A wet ultramarine patch, wiped through by the rag.
    for (let k = 0; k < 4; k++)
      c.stroke({
        preset: HOG_FLAT,
        size: 46,
        load: load('ultramarine-blue'),
        samples: line(20, 32 + k * 28, 340, 36 + k * 28),
      });
    c.stroke({
      preset: b,
      size,
      load: load('titanium-white'),
      samples: curve(40, 320, 75, 22, 0.95),
    });
    return c;
  }
  const amount = b.id === 'dry-brush' ? 0.55 : 0.85;
  c.stroke({
    preset: b,
    size,
    load: load('ultramarine-blue', 'titanium-white', amount),
    samples: curve(26, 334, 75, 30),
  });
  return c;
}

describe('brush previews', () => {
  it.runIf(process.env.MAKE_PREVIEWS === '1')(
    'renders one real mark per tool',
    async () => {
      mkdirSync(OUT, { recursive: true });
      for (const b of BRUSHES) {
        const c = paintPreview(b);
        expect(c.stats().paintedPx, b.id).toBeGreaterThan(200);
        const rgb = c.render(DEFAULT_LIGHT, 'rendered');
        await sharp(Buffer.from(rgb), { raw: { width: W, height: H, channels: 3 } })
          .png({ compressionLevel: 9, palette: true, quality: 90 })
          .toFile(`${OUT}/${b.id}.png`);
      }
    },
    600_000,
  );
});
