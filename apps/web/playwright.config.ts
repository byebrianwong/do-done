import { defineConfig, devices } from "@playwright/test";
import { PORT } from "./e2e/constants.mjs";

/**
 * End-to-end tests: a real browser, the production build, and the local
 * Supabase stack. Run `pnpm db:start` once, then `pnpm --filter web e2e`.
 *
 * E2E_FULL=1 is the nightly run. It adds Safari's engine and a phone-sized
 * screen, which rarely find anything the Chromium run missed and triple the
 * time.
 */
const full = Boolean(process.env.E2E_FULL);

// The tests date tasks with todayLocalISO, which has to mean the browser's day.
const BROWSER_ZONE = "America/Los_Angeles";
process.env.TZ = BROWSER_ZONE;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  // One retry keeps a slow runner from blocking a merge. The test is still
  // reported as flaky, and `e2e:flakes` (nightly) fails on any.
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : 4,
  timeout: 30_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI
    ? [["list"], ["github"], ["html", { open: "never" }], ["json", { outputFile: "e2e-results.json" }]]
    : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    // Far from the zone the server runs in, which is what makes a timezone
    // mix-up visible. See serve.mjs.
    timezoneId: BROWSER_ZONE,
    locale: "en-US",
  },
  projects: [
    {
      name: "chromium",
      // Just under the width where the 3D garden appears. Without a GPU it is
      // drawn in software, which starves every other test of CPU.
      use: { ...devices["Desktop Chrome"], viewport: { width: 1200, height: 800 } },
    },
    ...(full
      ? [
          { name: "webkit", use: { ...devices["Desktop Safari"] } },
          { name: "phone", use: { ...devices["Pixel 7"] }, testMatch: /pages\.spec/ },
        ]
      : []),
  ],
  webServer: {
    command: "node e2e/serve.mjs",
    // Only DoDone serves this path, so another project's server on the same
    // port is never mistaken for ours. That happened with /login.
    url: `http://localhost:${PORT}/.well-known/oauth-authorization-server`,
    // Off unless asked: a reused server may hold an old build. To iterate on a
    // test, run `node e2e/serve.mjs` yourself and set E2E_REUSE=1.
    reuseExistingServer: Boolean(process.env.E2E_REUSE),
    timeout: 300_000,
    stdout: "pipe",
  },
});
