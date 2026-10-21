import { expect, test } from '@playwright/test';

/**
 * Shell tests run without a GPU: they verify the PWA plumbing, the responsive
 * chrome and the honest compatibility screen. Painting itself is covered by
 * the *.gpu.spec.ts files (run locally with `npm run test:gpu`).
 */
test('serves an installable PWA (manifest + service worker + icons)', async ({ page, request }) => {
  await page.goto('/');
  const manifestHref = await page.locator('link[rel="manifest"]').getAttribute('href');
  expect(manifestHref).toBeTruthy();
  const manifest = await (await request.get(manifestHref!)).json();
  expect(manifest.name).toBe('Linseed');
  expect(manifest.display).toBe('standalone');
  expect(manifest.icons.some((i: { purpose?: string }) => i.purpose === 'maskable')).toBe(true);
  for (const icon of manifest.icons) expect((await request.get(icon.src)).status()).toBe(200);
  expect((await request.get('/sw.js')).status()).toBe(200);
  expect((await request.get('/icons/apple-touch-icon.png')).status()).toBe(200);
  await expect(page.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveAttribute(
    'content',
    'yes',
  );
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute(
    'content',
    /viewport-fit=cover/,
  );
});

test('shows the compatibility screen instead of faking the engine when WebGPU is missing', async ({
  page,
}) => {
  await page.goto('/');
  const hasGpu = await page.evaluate(async () => {
    const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
    if (!gpu) return false;
    try {
      return (await gpu.requestAdapter()) !== null;
    } catch {
      return false;
    }
  });
  if (hasGpu) test.skip(true, 'this browser has a WebGPU adapter — covered by the gpu specs');
  const compat = page.getByTestId('compat');
  await expect(compat).toBeVisible();
  await expect(compat).toContainText('WebGPU');
  await expect(compat).toContainText('iOS 26');
  await expect(page.getByTestId('dock')).toHaveCount(0);
});

test('canvas surface blocks browser gestures', async ({ page }) => {
  await page.goto('/');
  const touchAction = await page
    .locator('canvas.surface')
    .evaluate((el) => getComputedStyle(el).touchAction);
  expect(touchAction).toBe('none');
  const overscroll = await page
    .locator('html')
    .evaluate((el) => getComputedStyle(el).overscrollBehavior);
  expect(overscroll).toContain('none');
});
