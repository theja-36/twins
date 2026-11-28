/**
 * PHASE 9 STEP 28 (OL-02): what a decision's plan would have done had it been taken (`counterfactual-plan-v1`), on hand-made FIXTURE bars. Gross R, before costs.
 */
import { describe, expect, it } from "vitest";
import { COUNTERFACTUAL_VERSION, counterfactualOfPlan, type Bar, type CounterfactualPlan } from "../../../packages/quant/src/index";

const T0 = Date.parse("2031-01-06T04:00:00.000Z"), at = (k: number): string => new Date(T0 + k * 900_000).toISOString();
const bar = (k: number, o: number, h: number, l: number, c: number): Bar => ({ t: at(k), open: o, high: h, low: l, close: c });
const plan = (o: Partial<CounterfactualPlan> = {}): CounterfactualPlan => ({ side: "BUY", entryKind: "at", entryLow: 100, entryHigh: 100, stop: 98, targets: [104, 108], from: at(0), entryUntil: at(4), ...o });
const run = (bars: Bar[], p = plan(), h = 10) => counterfactualOfPlan(p, { intervalSeconds: 900, bars }, h);

describe("counterfactual-plan-v1", () => {
  it("a limit entry fills at the level, then the first target: TARGET_1 at +2R gross", () => {
    const c = run([bar(0, 100.5, 101, 99.8, 100.2), bar(1, 100.2, 104.5, 100, 104.2)]);
    expect(c).toMatchObject({ version: COUNTERFACTUAL_VERSION, status: "TARGET_1", entry: { at: at(0), price: 100 }, exit: { at: at(1), price: 104, reason: "TARGET_1" }, rGross: 2, barsHeld: 2, ambiguous: false });
  });
  it("a bar opening below a buy level fills at the open (in the trader's favour); a gap through the stop exits at the open, worse than -1R", () => {
    const c = run([bar(0, 99.5, 100, 99.2, 99.8), bar(1, 97, 97.5, 96.5, 97)]);
    expect(c).toMatchObject({ status: "STOPPED", entry: { price: 99.5 }, exit: { price: 97, reason: "STOP" } }); expect(c.rGross).toBeCloseTo((97 - 99.5) / 1.5, 4);
  });
  it("on the entry bar only the stop counts; a later bar holding both the stop and the target is AMBIGUOUS, taken at the stop", () => {
    expect(run([bar(0, 100.5, 105, 99.9, 104.8), bar(1, 104.8, 105, 104, 104.5)])).toMatchObject({ status: "TARGET_1", exit: { at: at(1), price: 104.8 } }); // the entry bar's 105 is not credited; bar 1 OPENS beyond the target, so it fills at that open
    const amb = run([bar(0, 100.5, 101, 99.9, 100.5), bar(1, 100.5, 104.5, 97.5, 100)]); expect(amb).toMatchObject({ status: "AMBIGUOUS", ambiguous: true, exit: { price: 98, reason: "STOP" }, rGross: -1 });
    const both = run([bar(0, 100.5, 104.2, 97.9, 100)]); expect(both).toMatchObject({ status: "AMBIGUOUS", ambiguous: true, exit: { at: at(0), reason: "STOP" } }); // the entry bar traded through the stop and the target
  });
  it("NOT_ENTERED when no bar trades into the level before the window closes; PENDING when the bars end first (nothing concluded)", () => {
    expect(run([bar(0, 101, 102, 100.5, 101.5), bar(1, 101.5, 102, 101, 101.8), bar(4, 102, 103, 101, 102)])).toMatchObject({ status: "NOT_ENTERED", reason: "ENTRY_WINDOW_CLOSED", entry: null });
    expect(run([bar(0, 101, 102, 100.5, 101.5)])).toMatchObject({ status: "PENDING", reason: "BARS_END_IN_ENTRY_WINDOW" });
    expect(run([bar(0, 100.5, 101, 99.9, 100.5), bar(1, 100.5, 101, 100, 100.8)])).toMatchObject({ status: "PENDING", reason: "BARS_END_BEFORE_OUTCOME", entry: { price: 100 } });
  });
  it("still open after the horizon: OPEN_AT_HORIZON at that close; a bar before the decision is never used", () => {
    const bars = [bar(-1, 99, 99.5, 98.5, 99), bar(0, 100.5, 101, 99.9, 100.5), ...[1, 2, 3].map((k) => bar(k, 100.5, 101, 100, 101))];
    expect(run(bars, plan(), 3)).toMatchObject({ status: "OPEN_AT_HORIZON", entry: { at: at(0), price: 100 }, exit: { at: at(3), price: 101, reason: "HORIZON" }, rGross: 0.5, barsHeld: 4 });
  });
  it("a sell plan is the mirror image; a market entry fills at the first open", () => {
    const sell = run([bar(0, 99.5, 100.2, 99, 99.8), bar(1, 99.8, 100, 95.5, 96)], plan({ side: "SELL", entryLow: 100, entryHigh: 100, stop: 102, targets: [96] }));
    expect(sell).toMatchObject({ status: "TARGET_1", entry: { price: 100 }, exit: { price: 96 }, rGross: 2 });
    expect(run([bar(0, 100.4, 101, 100, 100.8), bar(1, 100.8, 105, 100.5, 104)], plan({ entryKind: "market" }))).toMatchObject({ status: "TARGET_1", entry: { price: 100.4 } });
  });
  it("never guessed: no stop, no target, no level, no bars, or a fill beyond the stop", () => {
    expect(run([], plan({ stop: null }))).toMatchObject({ status: "NOT_MEASURABLE", reason: "NO_STOP" }); expect(run([], plan({ targets: [] }))).toMatchObject({ status: "NOT_MEASURABLE", reason: "NO_TARGET" });
    expect(run([], plan({ entryLow: null, entryHigh: null }))).toMatchObject({ status: "NOT_MEASURABLE", reason: "NO_ENTRY_LEVEL" });
    expect(counterfactualOfPlan(plan(), null, 10)).toMatchObject({ status: "NO_MARKET_DATA", reason: "NO_BARS" });
    expect(run([bar(0, 97.5, 98, 97, 97.5)])).toMatchObject({ status: "NOT_MEASURABLE", reason: "FILL_BEYOND_STOP" });
  });
});
