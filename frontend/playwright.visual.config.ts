import { defineConfig } from "@playwright/test";

/**
 * Visual capture harness (25 Nov 2026, v7 redesign): one screenshot of every page in the responsive sweep's list, against the STUB backend (synthetic data only), on spare ports so it never
 * touches another run or the persistent app on :3180. Run it once on the old build and once on the new one, then compare the two folders (e2e/visual/compare.mjs).
 *   VIS_OUT=<folder> E2E_STUB_URL=http://127.0.0.1:4070 E2E_WEB_ORIGIN=http://127.0.0.1:3170 npx playwright test -c playwright.visual.config.ts
 * VIS_SERVER (optional) is the server.js to start (default: this repository's standalone build).
 */
const WEB = Number(process.env["VIS_WEB_PORT"] ?? 3170), STUB = Number(process.env["VIS_STUB_PORT"] ?? 4070);
export default defineConfig({
  testDir: "e2e/visual",
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: { baseURL: `http://127.0.0.1:${WEB}`, ...(process.env["PW_CHANNEL"] ? { channel: process.env["PW_CHANNEL"] } : {}), trace: "off" },
  webServer: [
    { command: "node e2e/stubBackend.mjs", url: `http://127.0.0.1:${STUB}/__log`, reuseExistingServer: false, env: { STUB_PORT: String(STUB) } },
    {
      command: `node ${process.env["VIS_SERVER"] ?? ".next/standalone/frontend/server.js"}`,
      url: `http://127.0.0.1:${WEB}/login`, reuseExistingServer: false, timeout: 120_000,
      env: { PORT: String(WEB), HOSTNAME: "127.0.0.1", NODE_ENV: "production", TWINS_PUBLIC_ORIGIN: `http://127.0.0.1:${WEB}`, TWINS_API_BASE_URL: `http://127.0.0.1:${STUB}`, TWINS_COOKIE_MODE: "dev", TWINS_ALLOW_INSECURE_COOKIES: "true", TWINS_ENABLE_DESIGN_GALLERY: "true", TWINS_TRUST_PROXY_HEADER: "x-forwarded-for" },
    },
  ],
});
