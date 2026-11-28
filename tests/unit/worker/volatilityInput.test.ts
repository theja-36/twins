import { describe, expect, it } from "vitest";
import { ohlcFeedPath, shadowVolatilityRatio } from "../../../services/worker/src/volatilityInput";

/** B-13 completed (Phase 6 step 7): the reduce-only shadow's volatility input is the decision's own underlying's short/long volatility ratio, ONLY from fresh feed bars. */
const NOW = new Date("2031-01-06T05:00:00Z"), cal = { holidays: new Set<string>(), configured: false };
const bars = Array.from({ length: 300 }, (_, i) => { const c = 25000 * (1 + (i > 270 ? 0.01 : 0.001) * (i % 2 ? 1 : -1)); return { t: new Date(Date.parse("2030-12-20T03:45:00Z") + i * 900_000).toISOString(), o: c, h: c * 1.001, l: c * 0.999, c }; });
const doc = (asOf: string) => ({ as_of: asOf, series: { "NSE:NIFTY": { interval_seconds: 900, bars } } });
describe("shadow volatility input", () => {
  it("fresh bars give the ratio (volatility rising here: above 1)", () => {
    const r = shadowVolatilityRatio(doc("2031-01-06T04:50:00Z"), "NSE:NIFTY", NOW, cal); expect(r.reason).toBeNull(); expect(r.ratio!).toBeGreaterThan(1);
  });
  it("stale bars, an unknown underlying or no feed give null with the reason: never a stale input", () => {
    expect(shadowVolatilityRatio(doc("2030-12-30T04:50:00Z"), "NSE:NIFTY", NOW, cal)).toMatchObject({ ratio: null, reason: expect.stringMatching(/^bars stale/) });
    expect(shadowVolatilityRatio(doc("2031-01-06T04:50:00Z"), "NSE:BANKNIFTY", NOW, cal)).toEqual({ ratio: null, reason: "no bars for NSE:BANKNIFTY" });
    expect(ohlcFeedPath("reload:/x/owner-feed.ohlc.json")).toBe("/x/owner-feed.ohlc.json"); expect(ohlcFeedPath("file:/y")).toBe("/y"); expect(ohlcFeedPath("none")).toBeNull(); expect(ohlcFeedPath(undefined)).toBeNull();
  });
});
