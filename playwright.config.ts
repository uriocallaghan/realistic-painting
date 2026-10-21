import { defineConfig, devices } from '@playwright/test';

const gpu = process.env.LINSEED_GPU === '1';
const port = 4173;

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  expect: { timeout: 10_000, toHaveScreenshot: { maxDiffPixelRatio: 0.002 } },
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: `http://localhost:${port}`,
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npm run preview',
    port,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
  projects: gpu
    ? [
        {
          // Real-GPU runs. Requires a desktop Chrome with WebGPU (macOS / Windows / Linux with a GPU).
          name: 'gpu-chrome',
          testMatch: /.*\.gpu\.spec\.ts|bench\.spec\.ts/,
          use: {
            ...devices['Desktop Chrome'],
            channel: 'chrome',
            headless: false,
            viewport: { width: 1366, height: 1024 },
            launchOptions: { args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'] },
          },
        },
      ]
    : [
        {
          name: 'shell-desktop',
          testIgnore: /.*\.gpu\.spec\.ts|bench\.spec\.ts/,
          use: { ...devices['Desktop Chrome'] },
        },
        {
          name: 'shell-iphone',
          testIgnore: /.*\.gpu\.spec\.ts|bench\.spec\.ts/,
          use: { ...devices['iPhone 15 Pro'], browserName: 'chromium' },
        },
        {
          name: 'shell-ipad',
          testIgnore: /.*\.gpu\.spec\.ts|bench\.spec\.ts/,
          use: { ...devices['iPad Pro 11 landscape'], browserName: 'chromium' },
        },
      ],
});
