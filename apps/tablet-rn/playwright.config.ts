import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: true,
  retries: 0,
  use: {
    baseURL: 'http://127.0.0.1:4174',
    browserName: 'chromium',
    trace: 'retain-on-failure',
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
      : undefined,
  },
  projects: [
    {
      name: 'ipad-split-600x820',
      use: { viewport: { width: 600, height: 820 } },
    },
    {
      name: 'ipad-portrait-768x1024',
      use: { viewport: { width: 768, height: 1024 } },
    },
    {
      name: 'ipad-landscape-1180x820',
      use: { viewport: { width: 1180, height: 820 } },
    },
  ],
  webServer: {
    command: 'node scripts/serve-web-dist.mjs',
    url: 'http://127.0.0.1:4174',
    reuseExistingServer: false,
    timeout: 60000,
  },
});
