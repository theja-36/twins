/**
 * OL-07 (Phase 9 steps 21 and 29): where a closed trade's result came from, in units of its PLANNED risk. Every expected number was calculated by hand (shown in the comments); the parts must add up:
 * netR = planR + entryR + exitR - costsR, where exitR (step 29) compares the exit fills with the levels they were meant for, and is null (the exit stays in planR) when those levels were not
 * recorded. Synthetic trades only.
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
    expect(e).toEqual({ netR: -1.5, planR: -1.25, entryR: -0.1, exitR: null, costsR: 0.15 }); // no intended exit level recorded: the exit stays inside planR
    expect(e.planR + e.entryR - e.costsR).toBeCloseTo(e.netR, 9);
  });
  it("a short at its target: netR 1.85 = planR 2 + entryR -0.05 - costsR 0.1", () => {
    const e = analyseTrade(SHORT_TARGET, null).effects!; // 37/(4x5) = 1.85; -(192-200)/4 = 2; -(200-199.8)/4 = -0.05; 2/20 = 0.1
    expect(e).toEqual({ netR: 1.85, planR: 2, entryR: -0.05, exitR: null, costsR: 0.1 }); expect(e.planR + e.entryR - e.costsR).toBeCloseTo(e.netR, 9);
  });
  it("never estimated: no quantity, no planned stop, no prices or no result means no split", () => {
    for (const x of [{ quantity: null }, { quantity: undefined }, { plannedStop: null }, { exitPrice: null }, { entryPrice: null }, { pnl: null }, { plannedEntryLow: null, plannedEntryHigh: null }, { plannedStop: 100 }])
      expect(effectsOf(o({ pnl: -30, entryPrice: 100.2, exitPrice: 97.5, ...x }), x.plannedEntryLow === null ? null : 100), JSON.stringify(x)).toBeNull();
  });
});

// step 29. LONG, first target booked short of it, the rest stopped at a TRAILED stop, through it: planned entry 100, stop 98 (unit 2), 10 units, filled 100.2.
//   exits: 5 at 103.9 meant for the target 104; 5 at 100.6 meant for the trailed stop 101 -> average exit (519.5 + 503)/10 = 102.25, meant (520 + 505)/10 = 102.5
//   gross (102.25 - 100.2) x 10 = 20.5, net 18, so costs 2.5
const LONG_LADDER = o({ id: "d", pnl: 18, entryPrice: 100.2, exitPrice: 102.25, exitIntendedPrice: 102.5, exitReason: "STOP_HIT" });
// step 29. SHORT, the stop gapped through: planned entry 200, stop 204 (unit 4), 5 units, filled 199.8; out at 204.6, meant for the stop 204; gross -(204.6 - 199.8) x 5 = -24, net -26, costs 2
const SHORT_GAP = o({ id: "e", side: "SELL", pnl: -26, entryPrice: 199.8, exitPrice: 204.6, exitIntendedPrice: 204, exitReason: "STOP_HIT", plannedEntryLow: 200, plannedEntryHigh: 200, plannedStop: 204, quantity: 5 });

describe("step 29: the exit fills, separated from the plan's exit", () => {
  it("a long booked short of its target and stopped through a trailed stop: netR 0.9 = planR 1.25 + entryR -0.1 + exitR -0.125 - costsR 0.125", () => {
    const e = analyseTrade(LONG_LADDER, null).effects!; // 18/20 = 0.9; (102.5-100)/2 = 1.25; (100-100.2)/2 = -0.1; (102.25-102.5)/2 = -0.125; 2.5/20 = 0.125
    expect(e).toEqual({ netR: 0.9, planR: 1.25, entryR: -0.1, exitR: -0.125, costsR: 0.125 }); expect(e.planR + e.entryR + (e.exitR as number) - e.costsR).toBeCloseTo(e.netR, 9);
  });
  it("a short whose stop gapped: netR -1.3 = planR -1 (exactly the planned risk) + entryR -0.05 + exitR -0.15 - costsR 0.1", () => {
    const e = analyseTrade(SHORT_GAP, null).effects!; // -26/20 = -1.3; -(204-200)/4 = -1; -(200-199.8)/4 = -0.05; -(204.6-204)/4 = -0.15; 2/20 = 0.1
    expect(e).toEqual({ netR: -1.3, planR: -1, entryR: -0.05, exitR: -0.15, costsR: 0.1 }); expect(e.planR + e.entryR + (e.exitR as number) - e.costsR).toBeCloseTo(e.netR, 9);
  });
  it("planR + exitR is the step 21 planR: the split moves the exit out of the plan's figure and changes nothing else", () => {
    const before = analyseTrade({ ...LONG_LADDER, exitIntendedPrice: null }, null).effects!, after = analyseTrade(LONG_LADDER, null).effects!; // (102.25-100)/2 = 1.125 = 1.25 - 0.125
    expect(before).toEqual({ netR: 0.9, planR: 1.125, entryR: -0.1, exitR: null, costsR: 0.125 }); expect(after.planR + (after.exitR as number)).toBeCloseTo(before.planR, 9);
    expect(analyseTrade({ ...LONG_LADDER, exitIntendedPrice: 0 }, null).effects?.exitR).toBeNull(); // a level that is not a price is not a level: never used
  });
});

describe("the strategy's summary, and selection against the validated baseline", () => {
  it("step 29: two trades with recorded exit levels: -0.2 = 0.125 - 0.075 - 0.1375 - 0.1125; selection 0.125 - 0.3 = -0.175", () => {
    // (0.9-1.3)/2 = -0.2; (1.25-1)/2 = 0.125; (-0.1-0.05)/2 = -0.075; (-0.125-0.15)/2 = -0.1375; (0.125+0.1)/2 = 0.1125
    expect(summariseEffects([analyseTrade(LONG_LADDER, null), analyseTrade(SHORT_GAP, null)], baseline(0.3))).toEqual({ trades: 2, meanNetR: -0.2, meanPlanR: 0.125, meanEntryR: -0.075, meanExitR: -0.1375, exitMeasured: 2, meanCostsR: 0.1125, selectionVsValidatedR: -0.175 });
  });
  it("step 29: a mix: a trade without exit levels adds 0 to meanExitR (its exit is in its planR), so the means still add up; exitMeasured says on how many it was measured", () => {
    const s = summariseEffects([analyseTrade(LONG_LADDER, null), analyseTrade(SHORT_GAP, null), analyseTrade(LONG_STOP, null)], null);
    // net (0.9-1.3-1.5)/3 = -0.633333; plan (1.25-1-1.25)/3 = -0.333333; entry (-0.1-0.05-0.1)/3 = -0.083333; exit (-0.125-0.15+0)/3 = -0.091667; costs (0.125+0.1+0.15)/3 = 0.125
    expect(s).toEqual({ trades: 3, meanNetR: -0.633333, meanPlanR: -0.333333, meanEntryR: -0.083333, meanExitR: -0.091667, exitMeasured: 2, meanCostsR: 0.125, selectionVsValidatedR: null });
    expect((s.meanPlanR as number) + (s.meanEntryR as number) + (s.meanExitR as number) - (s.meanCostsR as number)).toBeCloseTo(s.meanNetR as number, 5);
  });
  it("means over the measurable trades; selection = mean planR 0.375 - validated 0.3 = 0.075", () => {
    const trades = [analyseTrade(LONG_STOP, null), analyseTrade(SHORT_TARGET, null), analyseTrade(o({ id: "c", quantity: null, pnl: 5, exitPrice: 101 }), null)];
    // (-1.5+1.85)/2 = 0.175; (-1.25+2)/2 = 0.375; (-0.1-0.05)/2 = -0.075; (0.15+0.1)/2 = 0.125
    expect(summariseEffects(trades, baseline(0.3))).toEqual({ trades: 2, meanNetR: 0.175, meanPlanR: 0.375, meanEntryR: -0.075, meanExitR: null, exitMeasured: 0, meanCostsR: 0.125, selectionVsValidatedR: 0.075 });
    expect(summariseEffects(trades, null).selectionVsValidatedR).toBeNull(); expect(summariseEffects(trades, baseline(null)).selectionVsValidatedR).toBeNull(); // no baseline, no selection claim
    expect(summariseEffects([], baseline(0.3))).toEqual({ trades: 0, meanNetR: null, meanPlanR: null, meanEntryR: null, meanExitR: null, exitMeasured: 0, meanCostsR: null, selectionVsValidatedR: null });
  });
});
