import { describe, expect, it } from "vitest";
import { SAME_EXPOSURE_MERGE_VERSION, runOpportunityScan, sameExposureGroups, type SetupSignal } from "../../../packages/opportunity/src/index";
import { NOW, breakoutUp, cfg, provider } from "./fixtures";

/**
 * F-1 (27 Nov 2026, same-exposure-merge-v1): setups that fire on the SAME bar with the SAME entry and stop are ONE position. Found by the end-to-end canary and measured on the 19 Nov feed
 * (16 of 29 proposals in 7 such groups, always identical levels). SYNTHETIC values here.
 */
const sig = (setup: string, o: Partial<SetupSignal> = {}): SetupSignal => ({ setup: setup as SetupSignal["setup"], side: "BUY", timeframeSeconds: 900, entry: 107.75, stop: 106.8, targets: [109.25], riskPerUnit: 0.95, invalidation: { price: 106.8, breachWhen: "BELOW", condition: "c" }, reasons: [], signalBarAt: "2031-01-05T09:30:00.000Z", volumeConfirmed: true, ...o });

describe("sameExposureGroups (pure)", () => {
  it("groups by side, signal bar, entry and stop; strongest first, then a fixed setup order", () => {
    const g = sameExposureGroups([{ score: 60, signal: sig("PULLBACK_LONG") }, { score: 60, signal: sig("BREAKOUT_LONG") }, { score: 70, signal: sig("MOMENTUM_LONG") }, { score: 80, signal: sig("BREAKOUT_LONG", { stop: 106.5 }) }, { score: 50, signal: sig("BREAKOUT_LONG", { signalBarAt: "2031-01-05T09:15:00.000Z" }) }]);
    expect(g.map((x) => x.map((y) => `${y.signal.setup}@${y.score}`))).toEqual([["MOMENTUM_LONG@70", "BREAKOUT_LONG@60", "PULLBACK_LONG@60"], ["BREAKOUT_LONG@80"], ["BREAKOUT_LONG@50"]]);
    expect(sameExposureGroups([{ score: 1, signal: sig("BREAKOUT_LONG") }, { score: 1, signal: sig("BREAKDOWN_SHORT", { side: "SELL" }) }])).toHaveLength(2); // opposite sides are never merged
  });
});
describe("in a scan", () => {
  it("the breakout fixture's breakout and pullback (same bar, same levels) become ONE candidate that names the other; the other is recorded as merged, never created", async () => {
    const o = await runOpportunityScan({ tickSize: async () => 0.05, universe: [{ underlying: "AAA", eligible: true }], ohlc: provider({ AAA: breakoutUp("AAA") }), regime: null, config: cfg(), now: NOW, slotKey: "s" });
    expect(o.drafts).toHaveLength(1);
    const d = o.drafts[0]!, ev = (d.evidence as Array<Record<string, unknown>>).find((e) => e["kind"] === "same_exposure_merged");
    expect(d.setup).toBe("BREAKOUT");
    expect(ev).toMatchObject({ version: SAME_EXPOSURE_MERGE_VERSION, alsoMatched: [{ setup: "PULLBACK_LONG", family: "TREND_PULLBACK" }] });
    expect(o.skipped.filter((s) => s.reason === "SAME_EXPOSURE_MERGED").map((s) => s.detail)).toEqual(["PULLBACK_LONG:kept BREAKOUT_LONG"]);
  });
});
