import { defineConfig, devices } from '@playwright/test';

/**
 * `npm run stress`: the 50k-file stress test, Chromium only (the budgets are for Chromium). One test at a time so
 * the memory and timing numbers aren't shared with another browser.
 */
export default defineConfig({
  testDir: '.',
  timeout: 15 * 60_000,
  workers: 1,
  reporter: [['list']],
  use: { trace: 'off' },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        // Headless, but on the real GPU: without these flags headless Chromium draws WebGL in software (SwiftShader),
        // several times slower than any real browser. --codebuddy-stress only marks the process, so the memory
        // sampler can tell this browser from any other on the machine.
        launchOptions: { args: ['--enable-gpu', '--use-angle=metal', '--ignore-gpu-blocklist', '--codebuddy-stress'] },
      },
    },
  ],
});
