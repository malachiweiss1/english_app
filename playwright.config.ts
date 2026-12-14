import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests run against:
 *  - the local Supabase stack (`npx supabase start`), and
 *  - a test-only fake of the Gemini REST API (tests/e2e/fake-gemini.mjs), so no real AI quota is used.
 * The app reads GEMINI_API_BASE_URL from .env.local / the environment to reach the fake.
 */
const PORT = Number(process.env.E2E_PORT ?? 3100);
const baseURL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: "tests/e2e",
  testMatch: /.*\.spec\.ts$/,
  fullyParallel: false,
  workers: 1, // tests share the fake AI server's mode switch
  timeout: 60_000,
  expect: { timeout: 15_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"], ["html", { open: "never" }]],
  globalSetup: "./tests/e2e/global-setup.ts",
  use: {
    baseURL,
    // Optional: use a preinstalled Chromium instead of Playwright's managed download.
    launchOptions: process.env.E2E_CHROMIUM_PATH ? { executablePath: process.env.E2E_CHROMIUM_PATH } : {},
    trace: "off",
    locale: "en-US",
    timezoneId: "Asia/Jerusalem",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] }, testIgnore: /mobile\.spec\.ts/ },
    { name: "mobile", use: { ...devices["iPhone 13"], browserName: "chromium" }, testMatch: /mobile\.spec\.ts/ },
  ],
  webServer: [
    {
      command: "node tests/e2e/fake-gemini.mjs",
      url: "http://127.0.0.1:8787/__stats",
      reuseExistingServer: true,
      timeout: 10_000,
    },
    {
      command: `npx next start -p ${PORT} -H 127.0.0.1`,
      url: `${baseURL}/login`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: {
        GEMINI_API_KEY: "fake-key-for-local-tests",
        GEMINI_API_BASE_URL: "http://127.0.0.1:8787/v1beta",
        GUTENDEX_BASE_URL: "http://127.0.0.1:8787/gutendex",
        GUTENBERG_BASE_URL: "http://127.0.0.1:8787/gutenberg",
        GEMINI_RPM_LIMIT: "100",
        GEMINI_MAX_RETRIES: "0",
      },
    },
  ],
});
