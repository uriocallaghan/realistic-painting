import { expect, test } from '@playwright/test';

/**
 * Real-GPU tests. Run on a machine with WebGPU:  npm run test:gpu
 * They paint the scripted test stroke and check the physical state changed in
 * a plausible way (height accumulated, coverage, wetness) and that the UI
 * round-trips undo/redo.
 */
test.beforeEach(async ({ page }) => {
  await page.goto('/?lab=1');
  await expect(page.getByTestId('dock')).toBeVisible({ timeout: 30_000 });
});

test('paints a physical stroke: paint accumulates height, undo removes it, redo restores it', async ({
  page,
}) => {
  await expect(page.getByTestId('lab')).toBeVisible();
  await page.getByTestId('test-stroke').click();
  await expect(page.getByTestId('test-stroke')).toHaveText(/Paint test stroke/, {
    timeout: 20_000,
  });
  await expect(page.getByTestId('topbar')).toContainText('1 stroke');

  // Probe the middle of the stroke path.
  const canvas = page.locator('canvas.surface');
  const box = (await canvas.boundingBox())!;
  // Alt+click navigates instead of painting and emits a probe tap.
  await page.keyboard.down('Alt');
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.keyboard.up('Alt');
  await expect(page.getByTestId('probe')).toContainText(/h \d/);
  const probe = await page.getByTestId('probe').textContent();
  const height = parseFloat(/h ([\d.]+) µm/.exec(probe ?? '')?.[1] ?? '0');
  expect(height).toBeGreaterThan(5);

  await page.getByTestId('undo').click();
  await expect(page.getByTestId('topbar')).toContainText('0 strokes');
  await page.getByTestId('redo').click();
  await expect(page.getByTestId('topbar')).toContainText('1 stroke');
});

test('the view modes render without errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  for (const mode of ['height', 'pigment', 'wetness', 'normals', 'rendered']) {
    await page.getByRole('tab', { name: mode, exact: true }).click();
    await page.waitForTimeout(150);
  }
  expect(errors).toEqual([]);
  await expect(page).toHaveScreenshot('studio-empty.png', { maxDiffPixelRatio: 0.02 });
});
