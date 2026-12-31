import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  outputDir: process.env.PRODSPAN_TEST_OUTPUT || "./test-results",
  snapshotPathTemplate: "{testDir}/baselines/{arg}{ext}",
  timeout: 45_000,
  expect: { timeout: 10000 },
  workers: Number(process.env.TEST_WORKERS || 1),
  retries: 0,
  reporter: [["list"]],
  use: {
    browserName: "chromium",
    baseURL: process.env.BASE_URL || "http://127.0.0.1:3000",
    viewport: { width: 1440, height: 900 },
    locale: "en-US",
    timezoneId: "UTC",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
});
