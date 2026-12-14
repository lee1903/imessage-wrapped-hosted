// Browser tests for the website. `npm run test:web` builds dist/ first.
// Firefox is tested by hand (Playwright's Firefox doesn't launch on this macOS version).
import { defineConfig, devices } from "@playwright/test";

const PORT = 4173;
export default defineConfig({
  testDir: "tests/web",
  globalSetup: "./tests/web/global-setup.js",
  timeout: 120_000,
  expect: { timeout: 30_000 },
  fullyParallel: true,
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${PORT}`, timezoneId: "America/Los_Angeles", acceptDownloads: true },
  webServer: { command: `node scripts/serve.mjs ${PORT}`, url: `http://localhost:${PORT}/`, reuseExistingServer: false },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
  ],
});
