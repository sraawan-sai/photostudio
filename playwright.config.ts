import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: 'tests/e2e',
  use: {
    baseURL: 'http://localhost:5173',
    viewport: { width: 1600, height: 950 },
    // set PW_CHROME to use an installed Chrome instead of `npx playwright install chromium`
    launchOptions: process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME } : {},
  },
  webServer: { command: 'npm run dev:web', port: 5173, reuseExistingServer: true },
});
