// Browser tests for the website. `npm run test:web` builds dist/ first.
// Firefox is tested by hand (Playwright's Firefox doesn't launch on this macOS version).
import { defineConfig, devices } from "@playwright/test";

// Set BASE_URL to test a deployed site instead of a local build, e.g.
//   BASE_URL=https://imessage-wrapped-hosted.vercel.app npx playwright test
const PORT = 4173;
const BASE_URL = process.env.BASE_URL;
export default defineConfig({
  testDir: "tests/web",
  globalSetup: "./tests/web/global-setup.js",
  timeout: 120_000,
  expect: { timeout: 30_000 },
  fullyParallel: true,
  reporter: [["list"]],
  use: { baseURL: BASE_URL || `http://localhost:${PORT}`, timezoneId: "America/Los_Angeles", acceptDownloads: true },
  webServer: BASE_URL ? undefined : { command: `node scripts/serve.mjs ${PORT}`, url: `http://localhost:${PORT}/`, reuseExistingServer: false },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
  ],
});
