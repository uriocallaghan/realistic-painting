import { expect, type Page } from '@playwright/test';
import type { StrokeSample } from '@linseed/schema';

export interface Frame {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/** Open the studio in headless (offscreen) mode and wait for the engine hooks. */
export async function openStudio(page: Page, extra = ''): Promise<void> {
  await page.goto(`/?headless=1${extra}`);
  await page.waitForFunction(
    () => (window as Window & { __linseed?: { ready?: boolean } }).__linseed?.ready === true,
    null,
    { timeout: 60_000 },
  );
  await expect(page.getByTestId('dock')).toBeVisible();
  // Let the first frames render.
  await page.waitForTimeout(600);
}

export async function diagnostics(
  page: Page,
): Promise<{ events: { kind: string; message: string }[]; errorCount: number }> {
  return page.evaluate(() =>
    (
      window as unknown as {
        __linseed: {
          diagnostics(): { events: { kind: string; message: string }[]; errorCount: number };
        };
      }
    ).__linseed.diagnostics(),
  );
}

async function decodeFrame(page: Page, expr: string): Promise<Frame> {
  const r = await page.evaluate(async (expr) => {
    const w = window as unknown as {
      __linseed: Record<
        string,
        () => Promise<{ width: number; height: number; data: Uint8ClampedArray } | null>
      >;
    };
    const f = await w.__linseed[expr]!();
    if (!f) throw new Error('no frame');
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < f.data.length; i += chunk)
      bin += String.fromCharCode.apply(null, Array.from(f.data.subarray(i, i + chunk)));
    return { width: f.width, height: f.height, b64: btoa(bin) };
  }, expr);
  return {
    width: r.width,
    height: r.height,
    data: new Uint8ClampedArray(Buffer.from(r.b64, 'base64')),
  };
}

/** The last rendered frame (what the user sees), RGBA8. */
export const readFrame = (page: Page) => decodeFrame(page, 'readFrame');
/** The document rendered 1:1 (what PNG export produces), RGBA8. */
export const exportPixels = (page: Page) => decodeFrame(page, 'exportPixels');

/** Number of pixels whose colour differs by more than `tol` (0..255 per channel sum). */
export function diffPixels(a: Frame, b: Frame, tol = 12): number {
  let n = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    const d =
      Math.abs(a.data[i]! - b.data[i]!) +
      Math.abs(a.data[i + 1]! - b.data[i + 1]!) +
      Math.abs(a.data[i + 2]! - b.data[i + 2]!);
    if (d > tol) n++;
  }
  return n;
}

export async function strokes(page: Page): Promise<number> {
  const t = (await page.getByTestId('topbar').textContent()) ?? '';
  return parseInt(/(\d+) strokes?/.exec(t)?.[1] ?? '0', 10);
}

/** Total deposited paint volume (sum of the height plane), a physical measure. */
export async function paintVolume(page: Page): Promise<number> {
  return page.evaluate(() =>
    (
      window as unknown as { __linseed: { paintVolume(): Promise<number> } }
    ).__linseed.paintVolume(),
  );
}

/** Paint through the engine directly (no pointer events). */
export async function paint(
  page: Page,
  samples: StrokeSample[],
  start?: {
    brushId?: string;
    size?: number;
    load?: Partial<{
      primary: string;
      secondary: string | null;
      ratio: number;
      amount: number;
      wetness: number;
    }>;
  },
): Promise<void> {
  await page.evaluate(
    ({ samples, start }) => {
      const w = window as unknown as {
        __linseed: {
          paint(s: StrokeSample[], st?: unknown): void;
          engine: { doc: { strokes: unknown[] } };
        };
      };
      w.__linseed.paint(samples, start);
    },
    { samples, start },
  );
  await page.waitForTimeout(400);
}

/** Dispatch synthetic pointer events on the canvas (touch / pen / mouse). */
export async function pointerStroke(
  page: Page,
  opts: {
    type: 'touch' | 'pen' | 'mouse';
    id?: number;
    from: [number, number];
    to: [number, number];
    steps?: number;
    pressure?: number;
    tiltX?: number;
    tiltY?: number;
    cancel?: boolean;
    width?: number;
  },
): Promise<void> {
  await page.evaluate(async (o) => {
    const el = document.querySelector('canvas.surface')!;
    const id = o.id ?? (o.type === 'mouse' ? 1 : 10);
    const base = (x: number, y: number, extra: Record<string, unknown> = {}) => ({
      pointerId: id,
      pointerType: o.type,
      isPrimary: true,
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: y,
      pressure: o.pressure ?? (o.type === 'mouse' ? 0.5 : 0.6),
      tiltX: o.tiltX ?? 0,
      tiltY: o.tiltY ?? 0,
      width: o.width ?? 1,
      height: o.width ?? 1,
      button: 0,
      buttons: 1,
      ...extra,
    });
    const steps = o.steps ?? 30;
    el.dispatchEvent(new PointerEvent('pointerdown', base(o.from[0], o.from[1])));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const x = o.from[0] + (o.to[0] - o.from[0]) * t;
      const y = o.from[1] + (o.to[1] - o.from[1]) * t + Math.sin(t * Math.PI * 2) * 20;
      el.dispatchEvent(new PointerEvent('pointermove', base(x, y)));
      await new Promise((r) => setTimeout(r, 8));
    }
    el.dispatchEvent(
      new PointerEvent(
        o.cancel ? 'pointercancel' : 'pointerup',
        base(o.to[0], o.to[1], { buttons: 0 }),
      ),
    );
  }, opts);
  await page.waitForTimeout(500);
}
