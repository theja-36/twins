import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { marketRegime } from "../../../apps/api/src/marketRegime";

/** SYNTHETIC snapshots: daily bars on a rising line, and a short series. */
const NOW = new Date("2026-11-19T10:00:00Z"), dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const bars = (n: number, step: number) => Array.from({ length: n }, (_, i) => { const c = 1000 + i * step, d = new Date(Date.UTC(2026, 0, 1) + i * 86_400_000).toISOString(); return { t: d, o: c - step / 2, h: c + 5, l: c - step / 2 - 5, c }; });
function snap(files: Record<string, unknown>): string { const d = mkdtempSync(join(tmpdir(), "twins-regime-")); dirs.push(d); for (const [k, v] of Object.entries(files)) writeFileSync(join(d, k), typeof v === "string" ? v : JSON.stringify(v)); return d; }

describe("market regime from the feed's own snapshot (quant-regime-v1, causal)", () => {
  it("labels each series from its latest bar with the evidence, and attaches the last price with its age", async () => {
    const d = snap({ "ohlc.json": { format: "twins-ohlc-v1", source: "owner-feed", as_of: "2026-11-19T09:00:00Z", series: { "NSE:UPTREND": { interval_seconds: 86400, bars: bars(200, 4) }, "NSE:SHORT": { interval_seconds: 86400, bars: bars(40, 4) } } },
      "last-price.json": { format: "twins-last-price-v1", source: "owner-feed", as_of: "2026-11-19T09:59:00Z", prices: { "NSE:UPTREND": { price: 1800.5, as_of: "2026-11-19T09:59:00Z" } } } });
    const r = await marketRegime(d, NOW);
    expect(r).toMatchObject({ status: "OK", version: "quant-regime-v1", source: "file:owner-feed", asOf: "2026-11-19T09:00:00.000Z" });
    expect(r.instruments.map((x) => [x.instrument, x.regime])).toEqual([["NSE:SHORT", "INSUFFICIENT_DATA"], ["NSE:UPTREND", "STRONG_UPTREND"]]);
    expect(r.instruments[1]).toMatchObject({ bars: 200, lastPrice: { price: 1800.5, ageSeconds: 60 } }); expect(r.instruments[1]?.evidence["trendAtr"]).toBeGreaterThan(2); expect(r.instruments[0]?.lastPrice).toBeNull();
  });
  it("says when there is no snapshot or it cannot be trusted; never invents a reading", async () => {
    expect(await marketRegime(snap({}), NOW)).toMatchObject({ status: "NO_SNAPSHOT", instruments: [] });
    expect(await marketRegime(snap({ "ohlc.json": "{oops" }), NOW)).toMatchObject({ status: "UNREADABLE" });
    expect(await marketRegime(snap({ "ohlc.json": { format: "twins-ohlc-v1", source: "x", as_of: "2026-11-19T09:00:00Z", series: { "NSE:BAD": { interval_seconds: 86400, bars: [{ t: "2026-01-01T00:00:00Z", o: 10, h: 5, l: 1, c: 2 }] } } } }), NOW)).toMatchObject({ status: "UNREADABLE" }); // high below open
  });
});
