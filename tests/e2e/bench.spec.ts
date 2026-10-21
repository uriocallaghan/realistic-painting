import { expect, test } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';

/**
 * Benchmark: paints the scripted stroke with timings enabled and writes a JSON
 * report to bench-results/. Run on real hardware:  npm run bench
 * Numbers from SwiftShader or from this cloud container are meaningless.
 */
test('scripted stroke benchmark', async ({ page }) => {
  await page.goto('/?lab=1');
  await expect(page.getByTestId('dock')).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(500);
  await page.getByTestId('test-stroke').click();
  await expect(page.getByTestId('test-stroke')).toHaveText(/Paint test stroke/, {
    timeout: 30_000,
  });
  await page.waitForTimeout(600);
  const stats = await page.evaluate(() => {
    const labText = document.querySelector('[data-testid="lab"] .stats')?.textContent ?? '';
    return {
      labText,
      ua: navigator.userAgent,
      dpr: devicePixelRatio,
      w: innerWidth,
      h: innerHeight,
    };
  });
  mkdirSync('bench-results', { recursive: true });
  const name = `bench-results/${new Date().toISOString().replace(/[:.]/g, '-')}.local.json`;
  writeFileSync(name, JSON.stringify({ when: new Date().toISOString(), ...stats }, null, 2));
  console.log('wrote', name, stats.labText);
  expect(stats.labText).toContain('fps');
});
