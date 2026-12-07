import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { feedQualityView, optionsAnalyticsView } from "../../../apps/api/src/feedAnalytics";
import { AdminDataQualityRelay, OptionsAnalyticsRelay } from "../../../frontend/src/bff/schemas.feedAnalytics";

/**
 * Phase 6, plan steps 7 and 8: the options analytics and the feed quality report, built on a SYNTHETIC feed directory shaped like the owner feed (Kite dump formats: twins-option-chain-v1 and the
 * quote and bar files), with known defects seeded in. The real 19 Nov 2026 files were checked read-only, and their numbers are in docs/twins/PHASE6_DATA_ENGINE.md. No market data is copied into the repository.
 */
const dir = mkdtempSync(join(tmpdir(), "twins-feed-")), ASOF = "2031-01-06T05:00:00.000Z", NOW = new Date("2031-01-06T05:01:00Z"); // Monday 10:30 IST, one minute later
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const put = (name: string, doc: unknown) => writeFileSync(join(dir, name), JSON.stringify(doc));
const bars = Array.from({ length: 300 }, (_, i) => { const c = 25000 * (1 + 0.002 * Math.sin(i / 3)); return { t: new Date(Date.parse("2030-12-20T03:45:00Z") + i * 900_000).toISOString(), o: c, h: c * 1.001, l: c * 0.999, c, v: 0 }; });
bars[10] = { ...bars[10]!, h: 1, l: 2 }; // a bar whose high is below its low
put("owner-feed.ohlc.json", { format: "twins-ohlc-v1", source: "kite-owner-feed", as_of: ASOF, series: { "NSE:NIFTY": { interval_seconds: 900, bars } } });
const quotes: Record<string, unknown> = {};
for (const s of [25000, 25050, 25100]) for (const k of ["CE", "PE"]) quotes[`NSE:NIFTY:2031-01-08:${s}:${k}`] = { premium: 100, bid: 99.5, ask: 100.5, iv: null, delta: null, gamma: null, theta: null, vega: null, open_interest: 1000, volume: 10, underlying_price: 25040 };
quotes["NSE:NIFTY:2031-01-08:25150:CE"] = { premium: 50, bid: 51, ask: 49, iv: null, delta: null, gamma: null, theta: null, vega: null, open_interest: 10, volume: 0, underlying_price: 25040 }; // crossed
put("owner-feed.option-quotes.json", { format: "twins-option-quotes-v1", source: "kite-rest", as_of: ASOF, quotes });
put("owner-feed.option-chain.json", { format: "twins-option-chain-v1", source: "kite-rest", as_of: ASOF, chains: { "NSE:NIFTY:2031-01-08": { underlying_price: 25040, as_of: ASOF, rows: [{ strike: 25000, option_type: "CE", iv: null, open_interest: 1000, volume: 1 }, { strike: 25000, option_type: "CE", iv: null, open_interest: 1000, volume: 1 }, { strike: 25050, option_type: "PE", iv: null, open_interest: null, volume: 1 }] } } });
put("owner-feed.last-price.json", { format: "x", source: "kite-owner-feed", as_of: ASOF, prices: { "NSE:NIFTY": { price: 25040, as_of: ASOF } } });
writeFileSync(join(dir, "owner-feed.quotes.json"), "{ not json");
const cal = { holidays: new Set<string>(), configured: false };

describe("options analytics view (step 7)", () => {
  const v = optionsAnalyticsView(dir, NOW, cal);
  it("passes the BFF's strict relay schema", () => { const p = OptionsAnalyticsRelay.safeParse(v); expect(p.success, JSON.stringify(p.success ? null : p.error.issues).slice(0, 500)).toBe(true); });
  it("historical volatility of each underlying, calculated, with its method and inputs; the bad bar is dropped, never repaired", () => {
    const u = v.underlyings[0]!; expect(u).toMatchObject({ underlying: "NSE:NIFTY", intervalSeconds: 900, bars: 300 });
    expect(u.hvCloseToClose).toMatchObject({ availability: "AVAILABLE", calculated: true, method: "HV_CLOSE_TO_CLOSE", inputs: { bars: 299, window: 100, periodsPerYear: 6300 } });
    expect(u.hvParkinson.value).toBeGreaterThan(0); expect(u.volatilityRatio.availability).toBe("AVAILABLE");
  });
  it("chain liquidity is computed; OI buildup, IV rank and Greeks are UNAVAILABLE with the reason, never guessed", () => {
    const c = v.chains[0]!; expect(c).toMatchObject({ key: "NSE:NIFTY:2031-01-08", contracts: 7 });
    expect(c.liquidity).toMatchObject({ availability: "PARTIAL", value: { twoSided: 6, medianSpreadPct: 1, byGrade: { A: 6, B: 0, C: 0, D: 0 } } }); // the crossed quote is not counted
    expect(c.oiBuildup).toEqual({ classified: 0, reason: "needs two observations of the same contract" });
    expect(c.ivRank).toMatchObject({ availability: "UNAVAILABLE", reason: "no current implied volatility from the provider" });
    expect(c.greeks).toMatchObject({ availability: "UNAVAILABLE", providerGreeks: 0, reason: expect.stringMatching(/D9/) });
    expect(v).toMatchObject({ riskFreeRate: null, riskFreeRateReason: "not configured: owner decision D9" });
  });
  it("freshness and lineage travel with the numbers; without a feed directory nothing is invented", () => {
    expect(v.freshness.quotes).toMatchObject({ state: "FRESH", ageSeconds: 60 });
    expect(v.lineage.find((l) => l.file === "owner-feed.option-quotes.json")).toMatchObject({ provider: "kite-rest", asOf: ASOF, sha256: createHash("sha256").update(readFileSync(join(dir, "owner-feed.option-quotes.json"))).digest("hex") });
    expect(optionsAnalyticsView(null, NOW, cal)).toMatchObject({ status: "NO_FEED", underlyings: [], chains: [] });
  });
});

describe("feed freshness, quality and lineage report (step 8)", () => {
  const q = feedQualityView(dir, NOW, cal), f = (name: string) => q.files.find((x) => x.file === name)!;
  it("passes the BFF's strict relay schema", () => { const p = AdminDataQualityRelay.safeParse(q); expect(p.success, JSON.stringify(p.success ? null : p.error.issues).slice(0, 500)).toBe(true); });
  it("each seeded defect is counted by its check, and nothing is repaired", () => {
    const fails = (name: string) => Object.fromEntries(f(name).checks.filter((c) => c.failed > 0).map((c) => [c.id, c.failed]));
    expect(fails("owner-feed.ohlc.json")).toEqual({ "NSE:NIFTY:bar_valid": 1, "NSE:NIFTY:ohlc_range": 1 });
    expect(fails("owner-feed.option-quotes.json")).toEqual({ not_crossed: 1 });
    expect(fails("owner-feed.option-chain.json")).toEqual({ "NSE:NIFTY:2031-01-08:unique_strikes": 1, "NSE:NIFTY:2031-01-08:open_interest": 1 });
    expect(f("owner-feed.last-price.json")).toMatchObject({ state: "GOOD", score: 100 });
  });
  it("states: a missing file is MISSING, a broken one UNREADABLE (with its hash: the bytes are on record), a defective one FLAGGED or BAD by its score", () => {
    expect(f("owner-feed.instrument-reference.json")).toMatchObject({ state: "MISSING", score: null, freshness: null });
    expect(f("owner-feed.quotes.json")).toMatchObject({ state: "UNREADABLE", lineage: { present: true, readable: false } }); expect(f("owner-feed.quotes.json").lineage.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(f("owner-feed.option-chain.json").state).toBe("BAD"); // 2 of 6 checks failed
    expect(f("owner-feed.ohlc.json").freshness).toMatchObject({ kind: "PRICE_BARS_15M", state: "FRESH" });
  });
  it("reconciliation is BLOCKED on a second provider, and names the one in use", () => {
    expect(q.reconciliation).toMatchObject({ state: "SINGLE_SOURCE", status: "BLOCKED_EXTERNAL_DEPENDENCY", providers: ["kite-owner-feed", "kite-rest"] });
  });
});
