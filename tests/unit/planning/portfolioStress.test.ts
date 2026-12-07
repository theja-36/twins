import { describe, expect, it } from "vitest";
import { PORTFOLIO_STRESS_ASSUMPTIONS, portfolioStress, type OpenPositionForStress } from "../../../packages/planning/src/stress";
import { DEFAULT_SCENARIOS, runStress } from "../../../packages/risk/src/stress/scenarios";

/** B-11 (Phase 5 plan, step 6): the stress test of a trader's own open paper positions. */
const T = "2031-01-06T05:00:00.000Z";
const pos = (o: Partial<OpenPositionForStress> = {}): OpenPositionForStress => ({ instrument: "RELIANCE", exchange: "NSE", side: "BUY", quantity: "30", stopLoss: "2850", instrumentKind: "equity", mark: { price: "3000", asOf: T, source: "memory-fixture" }, ...o });

describe("portfolioStress", () => {
  it("stresses marked equity positions with runStress at beta 1, against the daily loss limit as a percent of available capital", () => {
    const r = portfolioStress({ positions: [pos(), pos({ instrument: "INFY", quantity: "40", stopLoss: "1380", mark: { price: "1450", asOf: T, source: "f" } })], availableCapital: "500000", maxDailyLoss: "10000" });
    expect(r).toMatchObject({ version: "portfolio-stress-v1", method: "scenario-stress-v1", state: "OK", reason: null, capital: 500000, maxLossPct: 2 });
    expect(r.stressed.map((s) => [s.instrument, s.quantity, s.price, s.stop])).toEqual([["RELIANCE", 30, 3000, 2850], ["INFY", 40, 1450, 1380]]);
    const direct = runStress([{ symbol: "RELIANCE", side: "BUY", quantity: 30, price: 3000, beta: 1, stop: 2850 }, { symbol: "INFY", side: "BUY", quantity: 40, price: 1450, beta: 1, stop: 1380 }], 500000, 2, DEFAULT_SCENARIOS);
    expect(r.report).toEqual(direct); // the same library, the same numbers: nothing is recomputed or rounded differently here
    expect(r.report!.grantsApproval).toBe(false); expect(r.assumptions).toEqual([...PORTFOLIO_STRESS_ASSUMPTIONS]);
  });
  it("a stop caps the loss: a 10% gap loses the stop distance plus the gap-through, not the whole move", () => {
    const r = portfolioStress({ positions: [pos()], availableCapital: "500000", maxDailyLoss: "10000" });
    const gap = r.report!.results.find((x) => x.id === "GAP_DOWN_10")!;
    expect(gap.pnl).toBeCloseTo(-(150 * 30 + 3000 * 0.015 * 30), 2); // 4 500 + 1 350, against 9 000 for the full move
    const noStop = portfolioStress({ positions: [pos({ stopLoss: null })], availableCapital: "500000", maxDailyLoss: "10000" });
    expect(noStop.report!.results.find((x) => x.id === "GAP_DOWN_10")!.pnl).toBeCloseTo(-9000, 2);
  });
  it("never values a position by guesswork: unmarked, option and unknown-kind positions are left out and listed with the reason", () => {
    const r = portfolioStress({ positions: [pos(), pos({ instrument: "TCS", mark: null }), pos({ instrument: "NIFTY 24500 CE", exchange: "NFO", instrumentKind: "option" }), pos({ instrument: "X", instrumentKind: "unknown" }), pos({ instrument: "BAD", quantity: "abc" })], availableCapital: "500000", maxDailyLoss: "10000" });
    expect(r.state).toBe("OK"); expect(r.stressed.map((s) => s.instrument)).toEqual(["RELIANCE"]);
    expect(r.excluded).toEqual([{ instrument: "TCS", exchange: "NSE", reason: "NO_FRESH_MARK" }, { instrument: "NIFTY 24500 CE", exchange: "NFO", reason: "OPTION_NEEDS_RATE" }, { instrument: "X", exchange: "NSE", reason: "UNKNOWN_INSTRUMENT_KIND" }, { instrument: "BAD", exchange: "NSE", reason: "INVALID_POSITION" }]);
  });
  it("states: no open position, nothing stressable, no capital profile, no policy", () => {
    expect(portfolioStress({ positions: [], availableCapital: "500000", maxDailyLoss: "10000" })).toMatchObject({ state: "NO_OPEN_POSITIONS", report: null, maxLossPct: 2 });
    expect(portfolioStress({ positions: [pos({ mark: null })], availableCapital: "500000", maxDailyLoss: "10000" })).toMatchObject({ state: "NOTHING_STRESSABLE", report: null, reason: expect.stringMatching(/listed with the reason/) });
    expect(portfolioStress({ positions: [pos()], availableCapital: null, maxDailyLoss: "10000" })).toMatchObject({ state: "UNAVAILABLE", report: null, reason: expect.stringMatching(/capital profile/) });
    expect(portfolioStress({ positions: [pos()], availableCapital: "0", maxDailyLoss: "10000" })).toMatchObject({ state: "UNAVAILABLE" });
    expect(portfolioStress({ positions: [pos()], availableCapital: "500000", maxDailyLoss: null })).toMatchObject({ state: "UNAVAILABLE", reason: expect.stringMatching(/maximum daily loss/) });
  });
  it("a SELL position loses on the up move; a breach is flagged against the trader's own limit", () => {
    const r = portfolioStress({ positions: [pos({ side: "SELL", stopLoss: null, quantity: "100" })], availableCapital: "100000", maxDailyLoss: "1000" });
    const up = r.report!.results.find((x) => x.id === "MARKET_UP_5")!;
    expect(up.pnl).toBeCloseTo(-15000, 2); expect(up.breachesLimit).toBe(true); expect(r.report!.anyBreach).toBe(true);
  });
});
