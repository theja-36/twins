/**
 * LOAD SMOKE (production readiness, G): the real API (buildApp) listening on a loopback port, against the real throwaway PostgreSQL, under concurrent HTTP load. It measures latency percentiles
 * and requires ZERO server errors and ZERO failed connections; latency budgets are generous (this guards against pathological regressions such as pool exhaustion or unbounded queries, not tuning).
 * Throttled answers (429) are counted separately: rate limiting is a correct response under load, never a failure. Numbers are printed (and written to PERF_OUT when set) for the readiness report.
 */
import { writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../../apps/api/src/index";
import { createBoundedDb, type BoundedDbHandle } from "../../../packages/database/src/index";
import { createStructuredLogger } from "../../../packages/shared/src/index";
import { platformTestDb, releasePlatformTestDb } from "../support/rolePools";
import { DATABASE_URL, TEST_API_KEY, TEST_WEBHOOK_SECRET } from "../runtime/harness";

let handle: BoundedDbHandle, app: Awaited<ReturnType<typeof buildApp>>, base = "";
beforeAll(async () => {
  handle = createBoundedDb({ url: DATABASE_URL, max: 10, idleTimeoutMillis: 10_000 });
  app = await buildApp({ apiKey: TEST_API_KEY, telegramWebhookSecret: TEST_WEBHOOK_SECRET, telegramQueue: { add: async () => ({}) } as never, db: handle.db, platformDb: await platformTestDb(), logger: false, structuredLogger: createStructuredLogger(() => undefined) });
  await app.listen({ host: "127.0.0.1", port: 0 }); base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
}, 60_000);
afterAll(async () => { await app?.close(); await handle?.close(); await releasePlatformTestDb(); });

const pct = (xs: number[], p: number): number => xs[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))] as number;
async function load(path: string, o: { total: number; concurrency: number; headers?: Record<string, string> }) {
  const times: number[] = [], codes = new Map<number, number>(); let failed = 0, next = 0; const t0 = performance.now();
  await Promise.all(Array.from({ length: o.concurrency }, async () => {
    while (next < o.total) { next++; const s = performance.now();
      try { const r = await fetch(base + path, { headers: o.headers ?? {} }); await r.arrayBuffer(); codes.set(r.status, (codes.get(r.status) ?? 0) + 1); } catch { failed++; }
      times.push(performance.now() - s); }
  }));
  const wall = performance.now() - t0; times.sort((a, b) => a - b);
  return { path, requests: o.total, concurrency: o.concurrency, failed, codes: Object.fromEntries(codes), rps: Math.round((o.total / wall) * 1000), p50: Math.round(pct(times, 50)), p95: Math.round(pct(times, 95)), p99: Math.round(pct(times, 99)), max: Math.round(times.at(-1) ?? 0) };
}

describe("load smoke: the API under concurrent requests", () => {
  it("health, an authenticated status read (database and runtime state) and a database list stay error-free with bounded latency", async () => {
    const auth = { authorization: `Bearer ${TEST_API_KEY}` };
    const results = [await load("/health", { total: 2000, concurrency: 50 }), await load("/health/status", { total: 1000, concurrency: 25, headers: auth }), await load("/paper/positions?limit=100", { total: 1000, concurrency: 25, headers: auth })];
    console.log(JSON.stringify(results)); if (process.env["PERF_OUT"]) writeFileSync(process.env["PERF_OUT"], `${JSON.stringify({ at: new Date().toISOString(), results }, null, 2)}\n`);
    for (const r of results) {
      expect(r.failed, `${r.path} connection failures`).toBe(0);
      expect(Object.keys(r.codes).filter((c) => Number(c) >= 500), `${r.path} server errors ${JSON.stringify(r.codes)}`).toEqual([]);
      expect((r.codes[200] ?? 0) + (r.codes[429] ?? 0), `${r.path} answered`).toBe(r.requests);
      expect(r.p95, `${r.path} p95 ms`).toBeLessThan(1500);
    }
  }, 300_000);
});
