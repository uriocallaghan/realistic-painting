import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { openStudio, strokes } from './harness';

/**
 * Touch on a phone-sized screen, driven through real Chrome touch events (CDP):
 * finger strokes, the two-finger tap, pinch, and the bottom-sheet gestures.
 */
test.use({
  hasTouch: true,
  isMobile: true,
  viewport: { width: 393, height: 852 },
  deviceScaleFactor: 3,
});

type Pt = [number, number];

async function setup(page: Page) {
  await openStudio(page);
  await page.getByTestId('gesture-hint-ok').tap();
  const cdp: CDPSession = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', pts: Pt[]) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: pts.map(([x, y], i) => ({
        x,
        y,
        id: i + 1,
        radiusX: 8,
        radiusY: 8,
        force: 0.5,
      })),
    });
  const view = () =>
    page.evaluate(
      () =>
        (window as unknown as { __linseed: { engine: { view: Record<string, number> } } }).__linseed
          .engine.view,
    );
  return { touch, view };
}

test('a finger paints one stroke; two fingers landing together paint nothing and tap undoes', async ({
  page,
}) => {
  const { touch } = await setup(page);
  await touch('touchStart', [[200, 400]]);
  for (let i = 1; i <= 12; i++) {
    await touch('touchMove', [[200 + i * 8, 400 + i * 3]]);
    await page.waitForTimeout(12);
  }
  await touch('touchEnd', []);
  await page.waitForTimeout(500);
  expect(await strokes(page)).toBe(1);

  // Fingers landing 35 ms apart, lifted without moving: no dab, one undo.
  await touch('touchStart', [[150, 400]]);
  await page.waitForTimeout(35);
  await touch('touchStart', [
    [150, 400],
    [250, 400],
  ]);
  await page.waitForTimeout(70);
  await touch('touchEnd', []);
  await page.waitForTimeout(500);
  expect(await strokes(page)).toBe(0);
  await expect(page.locator('.toast')).toHaveText('Undo');
});

test('pinch zooms by the finger distance, the badge appears and Fit glides back', async ({
  page,
}) => {
  const { touch, view } = await setup(page);
  const v0 = await view();
  await touch('touchStart', [
    [150, 400],
    [250, 400],
  ]);
  await page.waitForTimeout(30);
  for (let i = 1; i <= 20; i++) {
    const k = i / 20;
    await touch('touchMove', [
      [150 - 60 * k, 400 - 4 * k],
      [250 + 60 * k, 400 + 4 * k],
    ]);
    await page.waitForTimeout(16);
  }
  await touch('touchEnd', []);
  await page.waitForTimeout(400);
  const v1 = await view();
  expect(v1.scale! / v0.scale!).toBeGreaterThan(2);
  // The few degrees of wobble do not tilt an upright canvas.
  expect(v1.rotation).toBe(0);
  await expect(page.getByTestId('zoom-badge')).toBeVisible();
  await page.getByTestId('zoom-badge').tap();
  await expect.poll(async () => (await view()).scale).toBeCloseTo(v0.scale!, 3);
  await expect(page.getByTestId('zoom-badge')).toHaveCount(0);
});

test('a canvas flung away is eased back within reach', async ({ page }) => {
  const { touch, view } = await setup(page);
  await touch('touchStart', [
    [100, 400],
    [160, 400],
  ]);
  await page.waitForTimeout(20);
  for (let i = 1; i <= 8; i++) {
    await touch('touchMove', [
      [100 + i * 40, 400],
      [160 + i * 40, 400],
    ]);
    await page.waitForTimeout(10);
  }
  await touch('touchEnd', []);
  await page.waitForTimeout(1500);
  const v = await view();
  // The screen centre is still over (or within a quarter screen of) the canvas.
  expect(v.tx!).toBeLessThanOrEqual(786 / 2 + 0.25 * 786 + 1);
});

test('a sheet is dragged down to dismiss, and holding a slider makes it see-through', async ({
  page,
}) => {
  const { touch } = await setup(page);
  await page.getByTestId('palette-button').tap();
  const sheet = page.getByTestId('inspector-palettes');
  await expect(sheet).toBeVisible();
  const box = (await sheet.boundingBox())!;
  const x = box.x + box.width / 2;
  await touch('touchStart', [[x, box.y + 14]]);
  for (let i = 1; i <= 10; i++) {
    await touch('touchMove', [[x, box.y + 14 + i * 22]]);
    await page.waitForTimeout(12);
  }
  await touch('touchEnd', []);
  await expect(sheet).toHaveCount(0);

  await page.getByTestId('surface-button').tap();
  const dial = (await page.getByTestId('light-dial').boundingBox())!;
  await touch('touchStart', [[dial.x + dial.width * 0.7, dial.y + dial.height * 0.4]]);
  await expect(page.locator('[data-peek]')).toHaveCount(1);
  await touch('touchEnd', []);
  await expect(page.locator('[data-peek]')).toHaveCount(0);
});
