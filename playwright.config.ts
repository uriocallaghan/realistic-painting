import { defineConfig, devices, type Project } from '@playwright/test';

const gpu = process.env.LINSEED_GPU === '1';
const port = 4173;
const gpuArgs = ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'];

const projects: Project[] = gpu
  ? [
      {
        // Real-GPU runs on a desktop Chrome with WebGPU (macOS / Windows / Linux with a GPU).
        name: 'gpu-chrome',
        testMatch: /.*\.gpu\.spec\.ts|bench\.spec\.ts/,
        use: {
          ...devices['Desktop Chrome'],
          channel: 'chrome',
          headless: false,
          viewport: { width: 1366, height: 1024 },
          launchOptions: { args: gpuArgs },
        },
      },
    ]
  : [
      {
        // Headless Chromium with SwiftShader: the real engine and shaders run on a
        // software GPU and render into an offscreen texture (?headless=1). Runs in CI.
        name: 'gpu-swiftshader',
        testMatch: /.*\.gpu\.spec\.ts/,
        // Software rasterisation on a two-core CI runner is several times slower
        // than a laptop; every stroke of the real engine goes through it.
        timeout: 420_000,
        use: {
          ...devices['Desktop Chrome'],
          viewport: { width: 1280, height: 800 },
          deviceScaleFactor: 1,
          launchOptions: { args: gpuArgs },
        },
      },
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
    ];

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 120_000,
  expect: { timeout: 15_000, toHaveScreenshot: { maxDiffPixelRatio: 0.002 } },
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
  projects,
});
