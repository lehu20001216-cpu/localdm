import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: true,
  retries: 0,
  use: {
    baseURL: 'http://127.0.0.1:4173',
    browserName: 'chromium',
    viewport: { width: 1440, height: 820 },
    trace: 'retain-on-failure',
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
      : undefined,
  },
  projects: [
    {
      name: 'desktop-1440x820',
      use: { viewport: { width: 1440, height: 820 } },
    },
    {
      name: 'ipad-portrait-768x1024',
      use: { viewport: { width: 768, height: 1024 } },
      testIgnore: /widescreen-invariants\.spec\.ts/,
    },
    {
      name: 'ipad-landscape-1180x820',
      use: { viewport: { width: 1180, height: 820 } },
    },
  ],
  webServer: {
    command: 'npm run preview',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: false,
    timeout: 60000,
  },
})
