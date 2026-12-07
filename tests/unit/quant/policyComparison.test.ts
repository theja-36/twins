/**
 * PHASE 9 STEP 23 (SV-07 / OL-06): the source's own plan against TWINS's fixed paper management (`replay-policy-v1`, `position-rules-v1` mirrored), on hand-made FIXTURE bars.
 *  - TWINS's ladder (0.5 at the first target, the rest at the last), breakeven after the first target and the 1R trail at bar closes, each from the next bar;
 *  - a target skipped by the ladder never under-counts the target reached;
 *  - before the entry an ending follow-up withdraws the call; after it the channel's instructions are not followed;
 *  - the SOURCE policy is exactly the replay as before (same outcomes, same checksum);
 *  - the comparison uses the identical cases and one cost model, counts ambiguous paths apart, excludes what either cannot score, and declares no winner;
 *  - the mirrored rules equal packages/execution/src/position.ts.
 * Nothing here is market data and no result says anything about any channel.
 */
import { describe, expect, it } from "vitest";
import type { FeeSchedule } from "../../../packages/planning/src/index";
import { DEFAULT_RULES_BASE, POSITION_RULES_VERSION } from "../../../packages/execution/src/position";
import { continuationReview } from "../../../packages/execution/src/management";
import { dec } from "../../../packages/planning/src/index";
import { POLICY_VERSION, SOURCE_POLICY, TWINS_FIXED_POLICY, adaptivePolicy, comparePolicies, prepareSeries, replaySignals,
  type BacktestSpec, type BarInput, type OriginalRecord, type ReplayPolicy, type ReplaySignal, type SignalOutcome, type SignalUpdate } from "../../../packages/quant/src/index";

const T0 = Date.parse("2026-01-05T09:15:00+05:30"); // a Monday, the session open
const bar = (i: number, o: number, h: number, l: number, c: number): BarInput => ({ t: T0 + i * 300_000, o: o.toFixed(2), h: h.toFixed(2), l: l.toFixed(2), c: c.toFixed(2), v: "1000" });
const FEES: FeeSchedule = { feeVersion: "test-fees-1", sourceKind: "FIXTURE", sourceRef: null, effectiveFrom: "2020-01-01T00:00:00Z", effectiveTo: null, segment: "TEST", brokerage: { kind: "FLAT", perOrder: "20" }, exchangeChargePct: "0.05", sebiPct: "0.0001", stampDutyBuyPct: "0.003", sttSellPct: "0.0625", sttBuyPct: "0", gstPctOnServices: "18", otherPerOrder: "0" };
const spec = (o: Partial<BacktestSpec["execution"]> = {}, lots = 2): BacktestSpec => ({ instruments: ["NSE:TEST"], intervalSeconds: 300, from: "2026-01-01", to: "2026-01-31", capital: "1000000", sizing: { kind: "FIXED_LOTS", lots }, execution: { slippageBps: 0, spreadBps: 0, targetIndex: 0, maxHoldBars: null, squareOffIntraday: false, allowShort: true, embargoBars: 0, ...o },
  terms: { "NSE:TEST": { lotSize: 50, tickSize: "0.05", segment: "TEST", source: "test" } }, fees: [FEES], split: { kind: "NONE" }, parameterGrid: [], seed: null });
const rec = (o: Partial<OriginalRecord> = {}): OriginalRecord => ({ kind: "ORIGINAL", market: "NSE", marketSource: "batch_default", instrumentType: "equity", underlying: "TEST", expiryDate: null, strike: null, optionType: null, side: "BUY", entry: { type: "at", price: 100 }, stopLoss: 95, targets: [105, 110], levelBasis: null, timeValidity: null, missing: [], ambiguous: [], warnings: [], editedLate: false, updates: [], duplicateOf: null, versions: { reconstruction: "t", normalizer: "t", parser: "t" }, ...o });
/** A signal whose message arrives one minute into bar 0, so the first bar it may use is bar 1. */
const sig = (o: Partial<OriginalRecord> = {}, s: Partial<ReplaySignal> = {}): ReplaySignal => ({ id: "00000000-0000-4000-8000-000000000001", sourceRef: "1", messageAt: T0 + 60_000, state: "PARSED", confidence: 0.9, record: rec(o), ...s });
const upd = (minutesAfterT0: number, relation: SignalUpdate["relation"], value: Record<string, unknown> = {}): SignalUpdate => ({ ref: `u${minutesAfterT0}`, at: new Date(T0 + minutesAfterT0 * 60_000).toISOString(), relation, value, method: "REPLY" });
const lead = bar(0, 100, 101, 99, 100); // bar 0 is in progress when the message arrives: never used

const run = async (bars: BarInput[], s: ReplaySignal, policy: ReplayPolicy, sp: BacktestSpec = spec()) => { const r = await replaySignals({ signals: [s], parameters: {}, spec: sp, series: [prepareSeries("NSE:TEST", 300, bars)], sourceLabel: "Fixture channel", policy }); return { o: r.outcomes[0] as SignalOutcome, r }; };
const legsOf = (o: SignalOutcome) => (o.evidence["legs"] as Array<{ price: string; quantity: number; reason: string }>).map((l) => [l.price, l.quantity, l.reason]);
const fill = bar(1, 101, 102, 99.5, 101); // the limit entry at 100 fills here (the bar trades down through it)

describe("TWINS's fixed management in the replay (replay-policy-v1)", () => {
  it("after the first target the stop moves to breakeven, then trails one risk behind the close; the source keeps its stop and reaches target 2", async () => {
    const bars = [lead, fill, bar(2, 101, 106, 100.5, 105.5), bar(3, 104, 104.5, 100, 101), bar(4, 101, 111, 100.5, 110)];
    const src = await run(bars, sig(), SOURCE_POLICY), tw = await run(bars, sig(), TWINS_FIXED_POLICY);
    expect(src.o.outcome).toBe("TARGET_2_HIT"); expect(legsOf(src.o)).toEqual([["105.0000", 50, "TARGET"], ["110.0000", 50, "TARGET"]]);
    expect(tw.o.outcome).toBe("TARGET_1_HIT"); expect(legsOf(tw.o)).toEqual([["105.0000", 50, "TARGET"], ["100.5000", 50, "STOP"]]); // bar 2 closes at 105.5: 5.5 in favour >= 1R (5), the stop trails to 100.5
    expect(tw.o.evidence).toMatchObject({ initialStop: "95.0000", finalStop: "100.5000" }); expect((tw.o.evidence["notes"] as string[]).some((n) => n.startsWith("BREAKEVEN_AFTER_TARGET_1@"))).toBe(true);
  });
  it("the 1R trail alone, before any target: stopped at the moved stop is BREAKEVEN; the source runs on to its target", async () => {
    const bars = [lead, fill, bar(2, 101, 105.5, 100.5, 105), bar(3, 104, 104, 99, 100), bar(4, 100, 111, 99.5, 110)];
    const src = await run(bars, sig({ targets: [110] }), SOURCE_POLICY), tw = await run(bars, sig({ targets: [110] }), TWINS_FIXED_POLICY);
    expect(src.o.outcome).toBe("TARGET_1_HIT");
    expect([tw.o.outcome, tw.o.reason]).toEqual(["BREAKEVEN", "STOPPED_AT_MOVED_STOP"]); expect(legsOf(tw.o)).toEqual([["100.0000", 100, "STOP"]]);
  });
  it("a move takes effect from the NEXT bar: the bar that triggers it can still stop at the old level", async () => {
    // bar 2 reaches 1R and closes there, but it also traded down to the original stop: the stop is taken at 95 in bar 2, before any move
    const tw = await run([lead, fill, bar(2, 101, 106, 94, 105)], sig({ targets: [110] }), TWINS_FIXED_POLICY);
    expect(tw.o.outcome).toBe("STOPLOSS_HIT"); expect(legsOf(tw.o)).toEqual([["95.0000", 100, "STOP"]]);
  });
  it("the ladder is cumulative on the initial lots: 4 lots and three targets exit 2 at the first and 2 at the last; the target reached is still target 3", async () => {
    const bars = [lead, fill, bar(2, 101, 116, 100.5, 115.5)];
    const src = await run(bars, sig({ targets: [105, 110, 115] }), SOURCE_POLICY, spec({}, 4)), tw = await run(bars, sig({ targets: [105, 110, 115] }), TWINS_FIXED_POLICY, spec({}, 4));
    expect(legsOf(src.o)).toEqual([["105.0000", 50, "TARGET"], ["110.0000", 50, "TARGET"], ["115.0000", 100, "TARGET"]]); expect(src.o.outcome).toBe("TARGET_3_HIT");
    expect(legsOf(tw.o)).toEqual([["105.0000", 100, "TARGET"], ["115.0000", 100, "TARGET"]]); expect(tw.o.outcome).toBe("TARGET_3_HIT"); // a skipped rung never under-counts
    const one = await run(bars, sig({ targets: [105, 110] }), TWINS_FIXED_POLICY, spec({}, 1)); // one lot cannot be split: everything rides to the last target, and there is no breakeven rung
    expect(legsOf(one.o)).toEqual([["110.0000", 50, "TARGET"]]);
  });
  it("follow-ups: before the entry an ending reply withdraws the call; after it, the channel's instructions are not followed", async () => {
    const before = [lead, bar(1, 102, 103, 101, 102), bar(2, 101, 102, 99.5, 101), bar(3, 101, 106, 100.5, 105.5)]; // the reply (minute 6) arrives before the entry bar (bar 2)
    const tgt = sig({ updates: [upd(6, "TARGET_UPDATE", { targets: [104] })] });
    expect((await run(before, tgt, SOURCE_POLICY)).o.outcome).toBe("TARGET_1_HIT"); // the source applies its new target
    const w = await run(before, tgt, TWINS_FIXED_POLICY); expect([w.o.outcome, w.o.reason]).toEqual(["CANCELLED", "WITHDRAWN_BY_FOLLOW_UP"]); expect(w.o.evidence).toMatchObject({ rule: "telegram-follow-up-v1", relation: "TARGET_UPDATE" });
    const after = [lead, fill, bar(2, 101, 101.5, 99, 100), bar(3, 100, 100.5, 97, 98), bar(4, 98, 99, 94, 95)];
    const moved = sig({ targets: [110], updates: [upd(11, "STOP_UPDATE", { stop: 98 })] });
    const s2 = await run(after, moved, SOURCE_POLICY), t2 = await run(after, moved, TWINS_FIXED_POLICY);
    expect(legsOf(s2.o)).toEqual([["98.0000", 100, "STOP"]]); // the source's moved stop
    expect(legsOf(t2.o)).toEqual([["95.0000", 100, "STOP"]]); expect(t2.o.evidence["updatesNotApplied"]).toEqual([{ ref: "u11", relation: "STOP_UPDATE", why: "TWINS_OWN_MANAGEMENT" }]);
  });
  it("SOURCE is the replay exactly as before: no policy and the SOURCE policy give the same outcomes and checksum; TWINS_FIXED is a different, labelled result", async () => {
    const bars = [lead, fill, bar(2, 101, 106, 100.5, 105.5), bar(3, 104, 104.5, 100, 101), bar(4, 101, 111, 100.5, 110)], series = [prepareSeries("NSE:TEST", 300, bars)];
    const a = await replaySignals({ signals: [sig()], parameters: {}, spec: spec(), series, sourceLabel: "x" }), b = await replaySignals({ signals: [sig()], parameters: {}, spec: spec(), series, sourceLabel: "x", policy: SOURCE_POLICY }), c = await replaySignals({ signals: [sig()], parameters: {}, spec: spec(), series, sourceLabel: "x", policy: TWINS_FIXED_POLICY });
    expect(b.result.checksum).toBe(a.result.checksum); expect(b.outcomes).toEqual(a.outcomes); expect("policy" in (a.result.summary as Record<string, unknown>)).toBe(false);
    expect(c.result.checksum).not.toBe(a.result.checksum); expect((c.result.summary as Record<string, unknown>)["policy"]).toMatchObject({ version: POLICY_VERSION, kind: "TWINS_FIXED", rulesVersion: "position-rules-v1" });
  });
});

describe("the comparison (SV-07): identical cases, one cost model, ambiguous paths apart", () => {
  it("compares only what both policies can score, with the same costs; counts ambiguity per policy; declares no winner", async () => {
    const bars = [lead, fill, bar(2, 101, 106, 100.5, 105.5), bar(3, 104, 104.5, 100, 101), bar(4, 101, 111, 100.5, 110), bar(5, 110, 110.5, 109, 110)];
    const signals: ReplaySignal[] = [
      sig({}, { id: "00000000-0000-4000-8000-0000000000a1", sourceRef: "a" }), // diverges (above)
      sig({ stopLoss: null }, { id: "00000000-0000-4000-8000-0000000000a2", sourceRef: "b" }), // unscoreable by both: excluded
      sig({ targets: [101.5] }, { id: "00000000-0000-4000-8000-0000000000a3", sourceRef: "c", messageAt: T0 + 360_000 }), // fills at 100 in bar 3 and reaches its one target in bar 4: the same under both
    ];
    const c = await comparePolicies({ signals, parameters: {}, spec: spec(), series: [prepareSeries("NSE:TEST", 300, bars)], sourceLabel: "Fixture channel" });
    expect(c).toMatchObject({ version: POLICY_VERSION, cases: 2, excluded: { count: 1, reasons: { STOP_NOT_STATED: 1 } } });
    expect([c.source.cases, c.twins.cases]).toEqual([2, 2]); expect(c.source.outcomes).toEqual({ TARGET_2_HIT: 1, TARGET_1_HIT: 1 }); expect(c.twins.outcomes).toEqual({ TARGET_1_HIT: 2 });
    expect(c.transitions["TARGET_2_HIT->TARGET_1_HIT"]).toBe(1); expect(c.differing.map((d) => d.sourceRef)).toEqual(["a"]);
    expect(c.source.ambiguous).toBe(0); expect(c.twins.ambiguous).toBe(0); expect(c.note).toMatch(/no policy is declared better/); expect(c.notModelled.join(" ")).toMatch(/an adaptive policy: no management policy is approved/);
    // one cost model: the source's first leg (105 x 50) is the same fill as TWINS's, so their combined charges differ only by the second leg's price
    expect(Number(c.source.netPnl)).toBeGreaterThan(Number(c.twins.netPnl));
  });
  it("an ambiguous bar (stop and target together) is counted for the policy it happens to, never mixed into wins", async () => {
    const bars = [lead, fill, bar(2, 101, 106, 100.5, 105.5), bar(3, 104, 111, 100, 104)]; // after the trail (100.5) bar 3 holds both TWINS's stop and target 2
    const c = await comparePolicies({ signals: [sig()], parameters: {}, spec: spec(), series: [prepareSeries("NSE:TEST", 300, bars)], sourceLabel: "x" });
    expect(c.twins.ambiguous).toBe(1); expect(c.twins.outcomes["AMBIGUOUS"]).toBe(1); expect(c.source.ambiguous).toBe(0); // the source's stop (95) is not in bar 3: its target 2 fills
  });
});

describe("parity: the mirrored rules are the paper monitor's", () => {
  it("TWINS_FIXED equals packages/execution/src/position.ts DEFAULT_RULES_BASE", () => {
    expect(TWINS_FIXED_POLICY).toEqual({ kind: "TWINS_FIXED", rulesVersion: POSITION_RULES_VERSION, ladder: DEFAULT_RULES_BASE.ladder, breakevenAfterTarget: DEFAULT_RULES_BASE.breakevenAfterTarget, trailAfterR: DEFAULT_RULES_BASE.trailAfterR });
  });
});

/** PHASE 9 STEP 38 (OL-06): the third policy, TWINS_ADAPTIVE = the fixed rules plus the owner's management policy (management-policy-v1), on the same fixture bars. */
describe("TWINS's adaptive management in the replay (OL-06)", () => {
  const lockHalf = { version: 7, onReviewPass: "LOCK_R" as const, lockR: "0.5", onReviewFail: "EXIT_REMAINING" as const, onInvalidation: "ALERT_ONLY" as const, minMinutesLeft: null };
  const bars = [lead, fill, bar(2, 101, 106, 100.5, 105.5), bar(3, 104, 104.5, 100, 101), bar(4, 101, 111, 100.5, 110)];
  it("LOCK_R 0.5 on a passed review: at the first target's bar close the stop goes to 100 + 0.5 x 5 = 102.5 (tighter than the trail's 100.5); the dip to 100 exits there", async () => {
    const tw = await run(bars, sig(), TWINS_FIXED_POLICY), ad = await run(bars, sig(), adaptivePolicy(lockHalf));
    expect(legsOf(tw.o)).toEqual([["105.0000", 50, "TARGET"], ["100.5000", 50, "STOP"]]);
    expect(legsOf(ad.o)).toEqual([["105.0000", 50, "TARGET"], ["102.5000", 50, "STOP"]]); expect(ad.o.outcome).toBe("TARGET_1_HIT");
    expect(ad.o.evidence).toMatchObject({ finalStop: "102.5000", review: { policyVersion: 7, result: "PASS", action: "LOCK_R:102.5000", checks: [{ name: "THESIS_INTACT", result: "NOT_RECORDED" }, { name: "TIME_LEFT", result: "NOT_RECORDED" }] } });
  });
  it("a FAILED review (40 minutes to the 10-bar horizon, fewer than 60) with EXIT_REMAINING exits what remains at that close (REVIEW_EXIT); 30 minutes passes", async () => {
    const sp = spec({ maxHoldBars: 10 }), fail = await run(bars, sig(), adaptivePolicy({ ...lockHalf, minMinutesLeft: 60 }), sp), pass = await run(bars, sig(), adaptivePolicy({ ...lockHalf, minMinutesLeft: 30 }), sp);
    expect(legsOf(fail.o)).toEqual([["105.0000", 50, "TARGET"], ["105.5000", 50, "REVIEW_EXIT"]]); expect(fail.o.outcome).toBe("TARGET_1_HIT");
    expect(fail.o.evidence).toMatchObject({ review: { result: "FAIL", action: "EXIT_REMAINING", checks: [{ name: "THESIS_INTACT" }, { name: "TIME_LEFT", result: "FAIL", detail: "40 minutes to the horizon, fewer than 60" }] } });
    expect(pass.o.evidence).toMatchObject({ review: { result: "PASS", checks: [{}, { name: "TIME_LEFT", result: "PASS", detail: "40 minutes to the horizon (at least 30)" }] } });
    expect(fail.r.result.trades[0]?.exitReason).toBe("TIME_EXIT"); // the stored trade row keeps the backtest's own reason set
  });
  it("NONE on a passed review keeps the fixed rules exactly; no first rung (one lot): no review", async () => {
    const tw = await run(bars, sig(), TWINS_FIXED_POLICY), none = await run(bars, sig(), adaptivePolicy({ ...lockHalf, onReviewPass: "NONE", lockR: null }));
    expect(legsOf(none.o)).toEqual(legsOf(tw.o)); expect(none.o.netPnl).toBe(tw.o.netPnl); expect(none.o.evidence).toMatchObject({ review: { result: "PASS", action: "NONE" } });
    const one = await run(bars, sig(), adaptivePolicy(lockHalf), spec({}, 1)); expect(one.o.evidence["review"]).toBeUndefined();
  });
  it("the replay's review equals the monitor's (management-policy-v1 in packages/execution): the same checks, result and locked stop for the same inputs", async () => {
    const closeAt = T0 + 3 * 300_000, base = { side: "BUY" as const, avgEntry: dec("100"), initialStop: dec("95"), stop: dec("100.5"), price: dec("105.5"), checkpoint: 0, invalidation: null, now: new Date(closeAt) }, eq = { instrumentKind: "equity" as const, stopBasis: "price" as const };
    const m1 = continuationReview({ ...base, holdUntil: null }, lockHalf, eq); expect(m1).toMatchObject({ result: "PASS", action: { kind: "MOVE_STOP", stop: dec("102.5") } });
    const m2 = continuationReview({ ...base, holdUntil: new Date(closeAt + 40 * 60_000).toISOString() }, { ...lockHalf, minMinutesLeft: 60 }, eq);
    expect(m2).toMatchObject({ result: "FAIL", action: { kind: "EXIT_REMAINING" } }); expect(m2.checks.map((c) => c.result)).toEqual(["NOT_RECORDED", "FAIL"]);
    const r2 = await run(bars, sig(), adaptivePolicy({ ...lockHalf, minMinutesLeft: 60 }), spec({ maxHoldBars: 10 }));
    expect((r2.o.evidence["review"] as { checks: Array<{ result: string }> }).checks.map((c) => c.result)).toEqual(m2.checks.map((c) => c.result));
  });
  it("comparePolicies: with a policy, the adaptive side runs on the SAME cases; without one, it is null and the note says so (never invented)", async () => {
    const series = [prepareSeries("NSE:TEST", 300, bars)], input = { signals: [sig()], parameters: {}, spec: spec(), series, sourceLabel: "Fixture channel" };
    const withP = await comparePolicies(input, {}, lockHalf), without = await comparePolicies(input);
    expect(withP).toMatchObject({ cases: 1, adaptivePolicyVersion: 7, adaptive: { policy: "TWINS_ADAPTIVE", cases: 1, trades: 1 }, adaptiveTransitions: { "TARGET_1_HIT->TARGET_1_HIT": 1 }, rules: { adaptive: "management-policy-v1 version 7: on a passed review LOCK_R 0.5R, on a failed one EXIT_REMAINING" } });
    expect(withP.differing[0]).toMatchObject({ twins: "TARGET_1_HIT", adaptive: "TARGET_1_HIT" }); expect(Number(withP.adaptive?.netPnl)).toBeGreaterThan(Number(withP.twins.netPnl)); // 102.5 against 100.5 on the second half
    expect(without).toMatchObject({ adaptive: null, adaptivePolicyVersion: null, adaptiveTransitions: {}, rules: { adaptive: null } }); expect(without.notModelled).toContain("an adaptive policy: no management policy is approved");
  });
});
