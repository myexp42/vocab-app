import { defineConfig, devices } from '@playwright/test';

// iPhone Safari 以 WebKit 專案近似；CI 兩個專案都跑，本機若只有 Chromium 可用 --project=chromium
export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: 'http://localhost:4173', trace: 'retain-on-failure' },
  projects: [
    { name: 'chromium', use: { ...devices['Pixel 7'] } },
    { name: 'webkit-iphone', use: { ...devices['iPhone 14'] } },
  ],
  webServer: {
    // E2E 用測試種子建置（npm run build:e2e）；正式字庫由 tests/integration 的資料檢查涵蓋
    command: 'npm run preview:e2e',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
  },
});
