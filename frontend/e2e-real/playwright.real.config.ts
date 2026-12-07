import { defineConfig } from "@playwright/test";

/**
 * D34-D38 browser journeys against the REAL backend and PostgreSQL (not the stub): a throwaway verification instance (TWINS_LOCAL_INSTANCE=verify twins-local.sh up) and this repository's frontend
 * build served beside it. Run on request only; it is not part of the default browser suite. Recipe: docs/twins/AUTH_ONBOARDING_2026-11-20.md section 6.
 */
export default defineConfig({
  testDir: ".",
  testMatch: /\.real\.spec\.ts$/,
  workers: 1, fullyParallel: false, retries: 0, timeout: 120_000,
  reporter: [["list"]],
  use: { baseURL: process.env["E2E_REAL_ORIGIN"] ?? "http://localhost:3302", channel: process.env["PW_CHANNEL"] ?? "chrome", trace: "off", screenshot: "only-on-failure" },
});
