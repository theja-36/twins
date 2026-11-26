/**
 * 26 Nov 2026: the regime provider over the owner feed's OHLC snapshot (market-context-v1 was UNAVAILABLE `PROVIDER_NOT_CONFIGURED` in every real run).
 * Every bar here is SYNTHETIC. Nothing touches a network or a file.
 */
import { describe, expect, it } from "vitest";
import { marketContextAgent, ohlcRegimeProvider, resample15mTo1h, RESAMPLED_FLAG, type Candle, type OhlcProvider } from "../../../packages/agents/src/index";

const T0 = Date.parse("2026-11-24T04:00:00.000Z"); // a clock hour
const trend = (n: number, step: number, start = T0): Candle[] => Array.from({ length: n }, (_, i) => { const base = 24000 + i * step; return { t: new Date(start + i * 900_000).toISOString(), open: base, high: base + 12, low: base - 4, close: base + 10 }; });
const provider = (bars: Candle[], intervalSeconds = 900): OhlcProvider & { asked: unknown[] } => {
  const asked: unknown[] = [];
  return { name: "fixture", asOf: null, asked, async candles(q) { asked.push(q); return { symbol: q.symbol, intervalSeconds, bars: bars.filter((b) => b.t <= q.to).slice(-q.limit) }; } };
};
const lastAt = (bars: Candle[]) => new Date(Date.parse((bars[bars.length - 1] as Candle).t) + 60_000);

describe("15-minute to 1-hour resampling", () => {
  it("complete clock hours only: open of the first, high/low over all four, close of the last, stamped with the last bar's time", () => {
    const bars = trend(9, 10).map((c) => ({ at: new Date(c.t), open: c.open, high: c.high, low: c.low, close: c.close })); // 2 complete hours + 1 bar
    const h = resample15mTo1h(bars);
    expect(h).toHaveLength(2);
    expect(h[0]).toEqual({ at: new Date(T0 + 3 * 900_000), open: 24000, high: 24030 + 12, low: 24000 - 4, close: 24030 + 10 });
  });
  it("an hour with a missing quarter is dropped, never filled", () => {
    const bars = trend(8, 10).filter((_, i) => i !== 5).map((c) => ({ at: new Date(c.t), open: c.open, high: c.high, low: c.low, close: c.close }));
    expect(resample15mTo1h(bars)).toHaveLength(1);
  });
});

describe("ohlc regime provider", () => {
  it("reads the underlying's own market and symbol, and gives a usable two-timeframe regime on fresh trending bars, labelled as resampled", async () => {
    const bars = trend(260, 8), p = provider(bars); // 65 complete hours: the 1h detector needs more than its 40-bar window (40 hours give INSUFFICIENT_BARS)
    const r = await ohlcRegimeProvider(p, { dataSource: "LIVE" }).regimeFor("nifty", lastAt(bars));
    expect(r).toMatchObject({ regime: "TRENDING_UP", direction: "BULLISH" });
    expect(p.asked[0]).toMatchObject({ market: "NSE", symbol: "NIFTY" });
    expect(r).toMatchObject({ underlying: "NIFTY", dataSource: "LIVE", grantsApproval: false, freshness: { stale: false } });
    expect(r?.timeframes.filter((t) => t.status === "OK").map((t) => t.timeframe).sort()).toEqual(["15m", "1h"]);
    expect(r?.flags).toContain(RESAMPLED_FLAG);
    expect(r?.impliedVolatility).toBeNull(); // not known here: never invented
    expect(r?.eventRisk).toBe("UNKNOWN");
  });
  it("stale bars give a stale regime, which the agent refuses (UNAVAILABLE, never a pass)", async () => {
    const bars = trend(160, 8), reg = ohlcRegimeProvider(provider(bars), { dataSource: "LIVE" });
    const later = new Date(lastAt(bars).getTime() + 6 * 86_400_000); // six days later, like the persistent instance's 19 Nov feed
    expect((await reg.regimeFor("NIFTY", later))?.freshness.stale).toBe(true);
    const agent = marketContextAgent(reg);
    await expect(agent.run({ inputs: { risk_decision: { symbol: "NIFTY", side: "BUY", instrumentType: "option", optionType: "CE" } }, now: later } as never)).rejects.toMatchObject({ code: "REGIME_UNUSABLE" });
  });
  it("an unsupported underlying, an empty series or an unknown interval gives null", async () => {
    const reg = ohlcRegimeProvider(provider(trend(50, 8)), { dataSource: "LIVE" });
    expect(await reg.regimeFor("RELIANCE", new Date(T0 + 86_400_000))).toBeNull();
    expect(await ohlcRegimeProvider(provider([]), { dataSource: "LIVE" }).regimeFor("NIFTY", new Date(T0))).toBeNull();
    expect(await ohlcRegimeProvider(provider(trend(50, 8), 120), { dataSource: "LIVE" }).regimeFor("NIFTY", new Date(T0 + 86_400_000))).toBeNull();
  });
  it("the worker wires it into the research registry only; evaluation, decision and management keep regime: null", async () => {
    const { readFileSync } = await import("node:fs");
    const w = readFileSync(new URL("../../../services/worker/src/index.ts", import.meta.url), "utf8");
    expect(w).toMatch(/regimeProvider: agentProviders\?\.ohlcProvider \? ohlcRegimeProvider\(agentProviders\.ohlcProvider, \{ dataSource: "LIVE" \}\) : null/);
    expect((w.match(/regime: null/g) ?? []).length).toBeGreaterThanOrEqual(4);
  });
});
