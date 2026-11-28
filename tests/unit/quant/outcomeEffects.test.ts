/**
 * OL-07 (Phase 9 step 21): where a closed trade's result came from, in units of its PLANNED risk. Every expected number was calculated by hand (shown in the comments); the parts must add up:
 * netR = planR + entryR - costsR. Synthetic trades only.
 */
import { describe, expect, it } from "vitest";
import { analyseTrade, effectsOf, summariseEffects, type AttributedOutcome, type Baseline } from "../../../packages/quant/src/index";

const o = (x: Partial<AttributedOutcome>): AttributedOutcome => ({ id: "t", closedAt: "2031-01-06T05:00:00Z", openedAt: "2031-01-06T04:00:00Z", instrument: "NSE:SYNTH", side: "BUY", pnl: 0, rMultiple: 0, exitReason: "STOP_HIT", entryPrice: 100, exitPrice: 100, plannedEntryLow: 100, plannedEntryHigh: 100, plannedStop: 98, regime: null, quantity: 10, ...x });
const baseline = (expectancyR: number | null): Baseline => ({ trades: 50, winRate: 0.4, expectancyR, profitFactor: 1.2, maxDrawdownPct: 5, reportId: "r", runId: "u", regimeExpectancyR: {} });
// long, stopped THROUGH the stop: planned entry 100, stop 98 (unit 2), 10 units; filled 100.2, out at 97.5; gross (97.5-100.2)x10 = -27, net -30, so costs 3
const LONG_STOP = o({ id: "a", pnl: -30, entryPrice: 100.2, exitPrice: 97.5, exitReason: "STOP_HIT" });
// short, at target: planned entry 200, stop 204 (unit 4), 5 units; filled 199.8, out at 192; gross -(192-199.8)x5 = 39, net 37, so costs 2
const SHORT_TARGET = o({ id: "b", side: "SELL", pnl: 37, entryPrice: 199.8, exitPrice: 192, exitReason: "TARGET_HIT", plannedEntryLow: 200, plannedEntryHigh: 200, plannedStop: 204, quantity: 5 });

describe("one trade's result, split exactly", () => {
  it("a long stopped through its stop: netR -1.5 = planR -1.25 + entryR -0.1 - costsR 0.15", () => {
    const e = analyseTrade(LONG_STOP, null).effects!; // -30/(2x10) = -1.5; (97.5-100)/2 = -1.25; (100-100.2)/2 = -0.1; 3/20 = 0.15
    expect(e).toEqual({ netR: -1.5, planR: -1.25, entryR: -0.1, costsR: 0.15 });
    expect(e.planR + e.entryR - e.costsR).toBeCloseTo(e.netR, 9);
  });
  it("a short at its target: netR 1.85 = planR 2 + entryR -0.05 - costsR 0.1", () => {
    const e = analyseTrade(SHORT_TARGET, null).effects!; // 37/(4x5) = 1.85; -(192-200)/4 = 2; -(200-199.8)/4 = -0.05; 2/20 = 0.1
    expect(e).toEqual({ netR: 1.85, planR: 2, entryR: -0.05, costsR: 0.1 }); expect(e.planR + e.entryR - e.costsR).toBeCloseTo(e.netR, 9);
  });
  it("never estimated: no quantity, no planned stop, no prices or no result means no split", () => {
    for (const x of [{ quantity: null }, { quantity: undefined }, { plannedStop: null }, { exitPrice: null }, { entryPrice: null }, { pnl: null }, { plannedEntryLow: null, plannedEntryHigh: null }, { plannedStop: 100 }])
      expect(effectsOf(o({ pnl: -30, entryPrice: 100.2, exitPrice: 97.5, ...x }), x.plannedEntryLow === null ? null : 100), JSON.stringify(x)).toBeNull();
  });
});

describe("the strategy's summary, and selection against the validated baseline", () => {
  it("means over the measurable trades; selection = mean planR 0.375 - validated 0.3 = 0.075", () => {
    const trades = [analyseTrade(LONG_STOP, null), analyseTrade(SHORT_TARGET, null), analyseTrade(o({ id: "c", quantity: null, pnl: 5, exitPrice: 101 }), null)];
    // (-1.5+1.85)/2 = 0.175; (-1.25+2)/2 = 0.375; (-0.1-0.05)/2 = -0.075; (0.15+0.1)/2 = 0.125
    expect(summariseEffects(trades, baseline(0.3))).toEqual({ trades: 2, meanNetR: 0.175, meanPlanR: 0.375, meanEntryR: -0.075, meanCostsR: 0.125, selectionVsValidatedR: 0.075 });
    expect(summariseEffects(trades, null).selectionVsValidatedR).toBeNull(); expect(summariseEffects(trades, baseline(null)).selectionVsValidatedR).toBeNull(); // no baseline, no selection claim
    expect(summariseEffects([], baseline(0.3))).toEqual({ trades: 0, meanNetR: null, meanPlanR: null, meanEntryR: null, meanCostsR: null, selectionVsValidatedR: null });
  });
});
