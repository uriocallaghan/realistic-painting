import { expect, test, type Page } from '@playwright/test';
import { diagnostics, exportPixels, openStudio, paint } from './harness';
import type { StrokeSample } from '@linseed/schema';

/**
 * Paint layers on the real engine: wet paint on one layer never mixes with
 * another layer, hiding a layer reveals what is under it, and merging keeps
 * the picture as it was seen.
 */

const W = 400;
const H = 300;

function line(x0: number, y0: number, x1: number, y1: number, n = 120): StrokeSample[] {
  const out: StrokeSample[] = [];
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1);
    out.push({
      t: u * 900,
      x: x0 + (x1 - x0) * u,
      y: y0 + (y1 - y0) * u,
      p: 0.8,
      tiltX: 0,
      tiltY: 0,
      azimuth: NaN,
    });
  }
  return out;
}

const load = (primary: string) => ({
  primary,
  secondary: null,
  ratio: 0,
  amount: 0.9,
  wetness: 0.9,
});

const engine = (page: Page, fn: string, ...args: unknown[]) =>
  page.evaluate(
    ({ fn, args }) => {
      const e = (window as unknown as { __linseed: { engine: Record<string, unknown> } }).__linseed
        .engine;
      const f = e[fn] as (...a: unknown[]) => unknown;
      return f.apply(e, args);
    },
    { fn, args },
  );

async function pixel(page: Page, x: number, y: number): Promise<[number, number, number]> {
  const f = await exportPixels(page);
  const i = (y * f.width + x) * 4;
  return [f.data[i]!, f.data[i + 1]!, f.data[i + 2]!];
}

const dist = (a: number[], b: number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

/** Green-ness: how far the pixel leans to green, the mix of wet yellow and blue. */
const green = (c: number[]) => c[1]! - Math.max(c[0]!, c[2]!);

test('layers keep wet colours apart, hide, and merge as seen', async ({ page }) => {
  await openStudio(page);

  // Reference: blue dragged through wet yellow on the same layer turns green.
  await engine(page, 'newDocument', { width: W, height: H, imperfections: 0 }, 'one layer');
  await page.waitForTimeout(300);
  await paint(page, line(40, 150, 360, 150), {
    brushId: 'hog-flat',
    size: 50,
    load: load('cadmium-yellow'),
  });
  await paint(page, line(200, 30, 200, 270), {
    brushId: 'hog-flat',
    size: 50,
    load: load('ultramarine-blue'),
  });
  await page.waitForTimeout(300);
  const mixedSameLayer = await pixel(page, 200, 150);

  // The same two strokes, the blue one on a layer of its own.
  await engine(page, 'newDocument', { width: W, height: H, imperfections: 0 }, 'two layers');
  await page.waitForTimeout(300);
  await paint(page, line(40, 150, 360, 150), {
    brushId: 'hog-flat',
    size: 50,
    load: load('cadmium-yellow'),
  });
  const top = (await engine(page, 'addLayer')) as string;
  expect(top).toBeTruthy();
  await paint(page, line(200, 30, 200, 270), {
    brushId: 'hog-flat',
    size: 50,
    load: load('ultramarine-blue'),
  });
  await page.waitForTimeout(300);
  const crossing = await pixel(page, 200, 150);
  const blueAlone = await pixel(page, 200, 60);
  const yellowAlone = await pixel(page, 80, 150);
  console.log('layers:', { mixedSameLayer, crossing, blueAlone, yellowAlone });

  // Separate layers: the crossing is the blue stroke, not a green mix.
  expect(green(mixedSameLayer)).toBeGreaterThan(green(crossing));
  expect(dist(crossing, blueAlone)).toBeLessThan(dist(crossing, yellowAlone));

  // Hiding the top layer shows the yellow underneath.
  await engine(page, 'updateLayer', top, { visible: false });
  await page.waitForTimeout(200);
  const hidden = await pixel(page, 200, 150);
  expect(dist(hidden, yellowAlone)).toBeLessThan(40);
  await engine(page, 'updateLayer', top, { visible: true });

  // Merging keeps the picture.
  expect(await engine(page, 'mergeDown', top)).toBe(true);
  await page.waitForTimeout(300);
  const merged = await pixel(page, 200, 150);
  expect(dist(merged, crossing)).toBeLessThan(24);

  expect((await diagnostics(page)).errorCount).toBe(0);
});
