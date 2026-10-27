import { expect, test } from '@playwright/test';
import {
  diagnostics,
  diffPixels,
  exportPixels,
  openStudio,
  paint,
  pointerStroke,
  readFrame,
  strokes,
  paintVolume,
} from './harness';
import sharp from 'sharp';
import { CpuPipeline } from '../../packages/engine/src/reference/CpuPipeline';
import { brushById } from '../../packages/engine/src/brush/presets';
import type { StrokeSample } from '@linseed/schema';

/**
 * Real-engine tests: WebGPU (SwiftShader in CI, a real GPU locally) renders into an
 * offscreen texture; frames are read back and compared. No shader may fail to
 * compile and no validation error may be raised at any point.
 */

function sCurve(w: number, h: number, pMax = 0.85, n = 220): StrokeSample[] {
  const x0 = w * 0.1;
  const x1 = w * 0.9;
  const out: StrokeSample[] = [];
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1);
    const p = 0.2 + (pMax - 0.2) * Math.sin(Math.min(1, u * 1.25) * Math.PI) ** 0.6;
    out.push({
      t: (u * (x1 - x0) * 1000) / 350,
      x: x0 + (x1 - x0) * u,
      y: h * 0.5 + h * 0.15 * Math.sin(u * Math.PI * 2),
      p: Math.min(1, p),
      tiltX: 15,
      tiltY: 8,
      azimuth: NaN,
    });
  }
  return out;
}

test('boots on WebGPU with every shader compiling and no validation errors', async ({ page }) => {
  await openStudio(page);
  const d = await diagnostics(page);
  const errors = d.events.filter((e) => e.kind !== 'info' && e.kind !== 'shader-warning');
  expect(errors, JSON.stringify(errors, null, 2)).toEqual([]);
  expect(d.events.some((e) => e.kind === 'info' && /adapter/.test(e.message))).toBe(true);
});

test('a mouse drag paints, undo removes it, redo restores it', async ({ page }) => {
  await openStudio(page);
  const before = await readFrame(page);
  await page.mouse.move(520, 300);
  await page.mouse.down();
  for (let i = 1; i <= 50; i++) {
    await page.mouse.move(520 + i * 9, 300 + Math.sin(i / 7) * 50);
    await page.waitForTimeout(10);
  }
  await page.mouse.up();
  await page.waitForTimeout(800);
  const after = await readFrame(page);
  expect(await strokes(page)).toBe(1);
  expect(diffPixels(before, after)).toBeGreaterThan(800);
  await page.getByTestId('undo').click();
  await page.waitForTimeout(800);
  const undone = await readFrame(page);
  expect(diffPixels(before, undone)).toBeLessThan(50);
  await page.getByTestId('redo').click();
  await page.waitForTimeout(800);
  const redone = await readFrame(page);
  expect(diffPixels(after, redone)).toBeLessThan(50);
  expect((await diagnostics(page)).errorCount).toBe(0);
});

test('touch, pen and pencil pressure all paint; two fingers navigate instead', async ({ page }) => {
  await openStudio(page);
  const base = await readFrame(page);
  await pointerStroke(page, { type: 'touch', from: [520, 250], to: [980, 250] });
  expect(await strokes(page)).toBe(1);
  const t1 = await readFrame(page);
  expect(diffPixels(base, t1)).toBeGreaterThan(500);
  const volBase = await paintVolume(page);

  await pointerStroke(page, {
    type: 'pen',
    from: [520, 400],
    to: [980, 400],
    pressure: 0.25,
    tiltX: 20,
    tiltY: 5,
  });
  const light = await readFrame(page);
  const lightPx = diffPixels(t1, light);
  const volAfterLight = await paintVolume(page);
  await pointerStroke(page, {
    type: 'pen',
    from: [520, 520],
    to: [980, 520],
    pressure: 0.95,
    tiltX: 20,
    tiltY: 5,
  });
  const heavy = await readFrame(page);
  const heavyPx = diffPixels(light, heavy);
  const volAfterHeavy = await paintVolume(page);
  expect(await strokes(page)).toBe(3);
  expect(lightPx).toBeGreaterThan(100);
  expect(heavyPx).toBeGreaterThan(100);
  // Pressure is a physical quantity: the heavy stroke deposits more volume
  // (a wider contact and a thicker film), whatever the runner's timing.
  const lightVol = volAfterLight - volBase;
  const heavyVol = volAfterHeavy - volAfterLight;
  console.log(`pen pressure: light ${lightVol.toFixed(0)}, heavy ${heavyVol.toFixed(0)}`);
  expect(heavyVol).toBeGreaterThan(lightVol * 1.5);

  // pointercancel still records what was painted so far
  await pointerStroke(page, {
    type: 'pen',
    from: [520, 640],
    to: [900, 640],
    pressure: 0.7,
    cancel: true,
  });
  expect(await strokes(page)).toBe(4);

  // two fingers: a gesture, no paint, the view moves
  const viewBefore = await page.evaluate(() =>
    JSON.stringify(
      (window as unknown as { __linseed: { engine: { view: unknown } } }).__linseed.engine.view,
    ),
  );
  await page.evaluate(async () => {
    const el = document.querySelector('canvas.surface')!;
    const ev = (type: string, id: number, x: number, y: number) =>
      el.dispatchEvent(
        new PointerEvent(type, {
          pointerId: id,
          pointerType: 'touch',
          isPrimary: id === 20,
          bubbles: true,
          cancelable: true,
          clientX: x,
          clientY: y,
          pressure: 0.5,
          buttons: 1,
        }),
      );
    ev('pointerdown', 20, 600, 400);
    ev('pointerdown', 21, 700, 400);
    for (let i = 1; i <= 20; i++) {
      ev('pointermove', 20, 600 + i * 4, 400 + i * 3);
      ev('pointermove', 21, 700 + i * 6, 400 + i * 3);
      await new Promise((r) => setTimeout(r, 8));
    }
    ev('pointerup', 20, 680, 460);
    ev('pointerup', 21, 820, 460);
  });
  await page.waitForTimeout(400);
  const viewAfter = await page.evaluate(() =>
    JSON.stringify(
      (window as unknown as { __linseed: { engine: { view: unknown } } }).__linseed.engine.view,
    ),
  );
  expect(viewAfter).not.toBe(viewBefore);
  expect(await strokes(page)).toBe(4);
  expect((await diagnostics(page)).errorCount).toBe(0);
});

test('GPU and CPU twin agree on the milestone stroke', async ({ page }) => {
  await openStudio(page);
  const W = 640;
  const H = 320;
  await page.evaluate(
    async ({ W, H }) => {
      const w = window as unknown as {
        __linseed: { engine: { newDocument(spec: unknown, title: string): Promise<void> } };
      };
      await w.__linseed.engine.newDocument(
        {
          width: W,
          height: H,
          substratePreset: 'linen-medium',
          substrateSeed: 7,
          imperfections: 0.25,
        },
        'parity',
      );
    },
    { W, H },
  );
  await page.waitForTimeout(500);
  const samples = sCurve(W, H);
  const load = {
    primary: 'cadmium-yellow',
    secondary: 'ultramarine-blue',
    ratio: 0.45,
    amount: 0.85,
    wetness: 0.9,
  };
  await paint(page, samples, { brushId: 'hog-flat', size: 34, load });
  await page.waitForTimeout(500);
  const gpu = await exportPixels(page);
  expect(gpu.width).toBe(W);

  const cpu = new CpuPipeline({ width: W, height: H, seed: 7, imperfections: 0.25 });
  cpu.stroke({
    preset: brushById('hog-flat'),
    size: 34,
    load,
    samples,
    seed: await page.evaluate(
      () =>
        (window as unknown as { __linseed: { engine: { doc: { strokes: { seed: number }[] } } } })
          .__linseed.engine.doc.strokes[0]!.seed,
    ),
  });
  const ref = cpu.render(
    { azimuth: Math.PI * 0.75, elevation: Math.PI * 0.28, intensity: 1 },
    'rendered',
    1,
  );

  let sum = 0;
  let painted = 0;
  let paintedRef = 0;
  for (let q = 0; q < W * H; q++) {
    const dr = Math.abs(gpu.data[q * 4]! - ref[q * 3]!);
    const dg = Math.abs(gpu.data[q * 4 + 1]! - ref[q * 3 + 1]!);
    const db = Math.abs(gpu.data[q * 4 + 2]! - ref[q * 3 + 2]!);
    sum += (dr + dg + db) / 3;
    if (gpu.data[q * 4 + 1]! < 200) painted++;
    if (ref[q * 3 + 1]! < 200) paintedRef++;
  }
  const meanDiff = sum / (W * H) / 255;
  console.log(
    `parity: mean |Δ| = ${(meanDiff * 100).toFixed(2)} %, painted px gpu ${painted} / cpu ${paintedRef}`,
  );
  expect(painted).toBeGreaterThan(2000);
  expect(Math.abs(painted - paintedRef) / paintedRef).toBeLessThan(0.25);
  expect(meanDiff).toBeLessThan(0.06);
});

test('wet strokes cross without piling up, on a scanned ground, alike on GPU and CPU', async ({
  page,
}) => {
  await openStudio(page);
  const W = 480;
  const H = 320;
  await page.evaluate(
    async ({ W, H }) => {
      const e = (
        window as unknown as {
          __linseed: {
            engine: {
              newDocument(spec: unknown, title: string): Promise<void>;
              substrateReady: Promise<void>;
            };
          };
        }
      ).__linseed.engine;
      await e.newDocument(
        { width: W, height: H, substratePreset: 'scan-linen-raw', substrateSeed: 7 },
        'crossing',
      );
      await e.substrateReady;
    },
    { W, H },
  );
  await page.waitForTimeout(300);
  const line = (x0: number, y0: number, x1: number, y1: number): StrokeSample[] =>
    Array.from({ length: 80 }, (_, i) => {
      const u = i / 79;
      return {
        t: (u * Math.hypot(x1 - x0, y1 - y0)) / 0.5,
        x: x0 + (x1 - x0) * u,
        y: y0 + (y1 - y0) * u,
        p: 0.6,
        tiltX: 0,
        tiltY: 0,
        azimuth: NaN,
      };
    });
  const load = (primary: string) => ({
    primary,
    secondary: null,
    ratio: 0,
    amount: 0.85,
    wetness: 0.9,
  });
  const strokesIn = [
    { samples: line(40, 160, 440, 160), load: load('cadmium-yellow') },
    { samples: line(240, 30, 240, 290), load: load('ultramarine-blue') },
  ];
  for (const s of strokesIn)
    await paint(page, s.samples, { brushId: 'hog-flat', size: 40, load: s.load });
  await page.waitForTimeout(500);
  const gpu = await exportPixels(page);
  const seeds = await page.evaluate(() =>
    (
      window as unknown as { __linseed: { engine: { doc: { strokes: { seed: number }[] } } } }
    ).__linseed.engine.doc.strokes.map((s) => s.seed),
  );

  // The CPU twin reads the same scanned height map the engine fetched.
  const { data, info } = await sharp('packages/app/public/textures/scan-linen-raw.png')
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const cpu = new CpuPipeline({
    width: W,
    height: H,
    seed: 7,
    substratePreset: 'scan-linen-raw',
    scan: { width: info.width, height: info.height, data: new Uint8Array(data) },
  });
  strokesIn.forEach((s, i) =>
    cpu.stroke({
      preset: brushById('hog-flat'),
      size: 40,
      load: s.load,
      samples: s.samples,
      seed: seeds[i],
    }),
  );
  // Where they cross, the second stroke drags the first instead of stacking on it.
  const mean = (x0: number, y0: number, x1: number, y1: number) => {
    let sum = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) sum += cpu.height[y * W + x]!;
    return sum / ((x1 - x0) * (y1 - y0));
  };
  const single = mean(330, 148, 400, 172);
  const crossing = mean(228, 148, 252, 172);
  console.log(`crossing: single ${single.toFixed(0)} µm, crossed ${crossing.toFixed(0)} µm`);
  expect(crossing).toBeLessThan(single * 1.4);

  const ref = cpu.render(
    { azimuth: Math.PI * 0.75, elevation: Math.PI * 0.28, intensity: 1 },
    'rendered',
    1,
  );
  let sum = 0;
  for (let q = 0; q < W * H; q++)
    for (let ch = 0; ch < 3; ch++) sum += Math.abs(gpu.data[q * 4 + ch]! - ref[q * 3 + ch]!) / 3;
  const meanDiff = sum / (W * H) / 255;
  console.log(`scanned ground parity: mean |Δ| = ${(meanDiff * 100).toFixed(2)} %`);
  expect(meanDiff).toBeLessThan(0.06);
  expect((await diagnostics(page)).errorCount).toBe(0);
});

test('media meet alike on GPU and CPU: a lead carves pastel, oil dissolves it', async ({
  page,
}) => {
  await openStudio(page);
  const W = 360;
  const H = 240;
  await page.evaluate(
    async ({ W, H }) => {
      const e = (
        window as unknown as {
          __linseed: {
            engine: {
              newDocument(spec: unknown, title: string): Promise<void>;
              substrateReady: Promise<void>;
            };
          };
        }
      ).__linseed.engine;
      await e.newDocument(
        { width: W, height: H, substratePreset: 'linen-fine', substrateSeed: 7 },
        'media',
      );
      await e.substrateReady;
    },
    { W, H },
  );
  await page.waitForTimeout(300);
  const line = (x0: number, y0: number, x1: number, y1: number, p: number): StrokeSample[] =>
    Array.from({ length: 80 }, (_, i) => {
      const u = i / 79;
      return {
        t: (u * Math.hypot(x1 - x0, y1 - y0)) / 0.5,
        x: x0 + (x1 - x0) * u,
        y: y0 + (y1 - y0) * u,
        p,
        tiltX: 0,
        tiltY: 0,
        azimuth: NaN,
      };
    });
  const load = (primary: string) => ({
    primary,
    secondary: null,
    ratio: 0,
    amount: 0.85,
    wetness: 0.9,
  });
  const strokesIn = [
    {
      brush: 'oil-pastel',
      size: 36,
      samples: line(30, 120, 330, 120, 0.7),
      load: load('cadmium-yellow'),
    },
    {
      brush: 'pencil-2h',
      size: 8,
      samples: line(130, 20, 130, 220, 0.9),
      load: load('ivory-black'),
    },
    {
      brush: 'hog-flat',
      size: 40,
      samples: line(250, 20, 250, 220, 0.7),
      load: load('ultramarine-blue'),
    },
  ];
  for (const s of strokesIn)
    await paint(page, s.samples, { brushId: s.brush, size: s.size, load: s.load });
  await page.waitForTimeout(500);
  const gpu = await exportPixels(page);
  const seeds = await page.evaluate(() =>
    (
      window as unknown as { __linseed: { engine: { doc: { strokes: { seed: number }[] } } } }
    ).__linseed.engine.doc.strokes.map((s) => s.seed),
  );

  const cpu = new CpuPipeline({ width: W, height: H, seed: 7, substratePreset: 'linen-fine' });
  strokesIn.forEach((s, i) =>
    cpu.stroke({
      preset: brushById(s.brush),
      size: s.size,
      load: s.load,
      samples: s.samples,
      seed: seeds[i],
    }),
  );
  const mean = (x0: number, y0: number, x1: number, y1: number) => {
    let sum = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) sum += cpu.height[y * W + x]!;
    return sum / ((x1 - x0) * (y1 - y0));
  };
  const band = mean(50, 112, 100, 128);
  const cut = mean(128, 112, 132, 128);
  console.log(`pastel ${band.toFixed(0)} µm, under the lead ${cut.toFixed(0)} µm`);
  expect(cut).toBeLessThan(band * 0.85);

  const ref = cpu.render(
    { azimuth: Math.PI * 0.75, elevation: Math.PI * 0.28, intensity: 1 },
    'rendered',
    1,
  );
  let sum = 0;
  for (let q = 0; q < W * H; q++)
    for (let ch = 0; ch < 3; ch++) sum += Math.abs(gpu.data[q * 4 + ch]! - ref[q * 3 + ch]!) / 3;
  const meanDiff = sum / (W * H) / 255;
  console.log(`mixed media parity: mean |Δ| = ${(meanDiff * 100).toFixed(2)} %`);
  expect(meanDiff).toBeLessThan(0.06);
  expect((await diagnostics(page)).errorCount).toBe(0);
});

test('all eight brushes paint on the GPU and look different', async ({ page }) => {
  test.setTimeout(900_000); // eight strokes on a software GPU
  await openStudio(page);
  const ids = await page.evaluate(
    () =>
      (window as unknown as { __linseed: { engine: unknown } }).__linseed && [
        'hog-flat',
        'hog-bright',
        'filbert',
        'round',
        'fan',
        'sable-flat',
        'palette-knife',
        'dry-brush',
      ],
  );
  const counts: Record<string, number> = {};
  let prev = await readFrame(page);
  const W = 2048;
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i]!;
    const y = 200 + i * 220;
    const samples: StrokeSample[] = [];
    for (let k = 0; k < 160; k++) {
      const u = k / 159;
      samples.push({
        t: u * 1600,
        x: W * 0.12 + W * 0.76 * u,
        y: y + 40 * Math.sin(u * Math.PI * 2),
        p: 0.25 + 0.6 * Math.sin(Math.min(1, u * 1.25) * Math.PI) ** 0.6,
        tiltX: 12,
        tiltY: 6,
        azimuth: NaN,
      });
    }
    await paint(page, samples, {
      brushId: id,
      size: 40,
      load: { primary: 'cadmium-red', secondary: null, ratio: 0, amount: 0.85, wetness: 0.9 },
    });
    const now = await readFrame(page);
    counts[id] = diffPixels(prev, now);
    prev = now;
  }
  console.log('brush marks (changed px):', JSON.stringify(counts));
  for (const id of ids) expect(counts[id], id).toBeGreaterThan(300);
  // The fan and the dry brush are sparse; the knife and the bright are dense.
  expect(counts['fan']!).toBeLessThan(counts['hog-flat']!);
  expect(counts['dry-brush']!).toBeLessThan(counts['hog-flat']!);
  expect(await strokes(page)).toBe(8);
  expect((await diagnostics(page)).errorCount).toBe(0);
});
