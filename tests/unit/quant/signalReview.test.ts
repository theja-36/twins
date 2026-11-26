/**
 * WS-6: hand review of reconstructed signal messages. The replay figures reused here (a BUY of 100 at 100.00 closed on instruction at 103.00: gross 300.00, charges 65.97, net 234.03) were calculated
 * independently of the engine for r5SignalReplay.test.ts; this file checks that a HAND-linked update produces exactly the result a machine-linked one does, labelled as a person's link, and nothing more.
 */
import { describe, expect, it } from "vitest";
import type { FeeSchedule } from "../../../packages/planning/src/index";
import { REVIEW_VERSION, applyReviews, prepareSeries, replaySignals, reviewProblem,
  type BacktestSpec, type BarInput, type FollowUpRecord, type OriginalRecord, type ReplaySignal, type ReviewableMessage, type SignalReview } from "../../../packages/quant/src/index";

const T0 = Date.parse("2026-01-05T09:15:00+05:30");
const at = (min: number): string => new Date(T0 + min * 60_000).toISOString();
const bar = (i: number, o: number, h: number, l: number, c: number): BarInput => ({ t: T0 + i * 300_000, o: o.toFixed(2), h: h.toFixed(2), l: l.toFixed(2), c: c.toFixed(2), v: "1000" });
const FEES: FeeSchedule = { feeVersion: "test-fees-1", sourceKind: "FIXTURE", sourceRef: null, effectiveFrom: "2020-01-01T00:00:00Z", effectiveTo: null, segment: "TEST", brokerage: { kind: "FLAT", perOrder: "20" }, exchangeChargePct: "0.05", sebiPct: "0.0001", stampDutyBuyPct: "0.003", sttSellPct: "0.0625", sttBuyPct: "0", gstPctOnServices: "18", otherPerOrder: "0" };
const SPEC: BacktestSpec = { instruments: ["NSE:TEST"], intervalSeconds: 300, from: "2026-01-01", to: "2026-01-31", capital: "1000000", sizing: { kind: "FIXED_LOTS", lots: 2 }, execution: { slippageBps: 0, spreadBps: 0, targetIndex: 0, maxHoldBars: null, squareOffIntraday: false, allowShort: true, embargoBars: 0 },
  terms: { "NSE:TEST": { lotSize: 50, tickSize: "0.05", segment: "TEST", source: "test" } }, fees: [FEES], split: { kind: "NONE" }, parameterGrid: [], seed: null };
const rec = (o: Partial<OriginalRecord> = {}): OriginalRecord => ({ kind: "ORIGINAL", market: "NSE", marketSource: "batch_default", instrumentType: "equity", underlying: "TEST", expiryDate: null, strike: null, optionType: null, side: "BUY", entry: { type: "at", price: 100 }, stopLoss: 95, targets: [105, 110], levelBasis: null, timeValidity: null, missing: [], ambiguous: [], warnings: [], editedLate: false, updates: [], duplicateOf: null, versions: { reconstruction: "t", normalizer: "t", parser: "t" }, ...o });
const orig = (ref: string, min: number, s: Partial<ReplaySignal> = {}, o: Partial<OriginalRecord> = {}): ReplaySignal => ({ id: `00000000-0000-4000-8000-0000000000${ref.padStart(2, "0")}`, sourceRef: ref, messageAt: T0 + min * 60_000, state: "PARSED", confidence: 0.9, record: rec(o), ...s });
const follow = (ref: string, min: number, relation: string, value: Record<string, unknown> = {}, candidates: string[] = []) => ({ sourceRef: ref, messageAt: at(min), relation, state: "NEEDS_REVIEW" as const, record: { kind: "FOLLOW_UP", value, link: null, candidates, note: null } as FollowUpRecord });
const BARS = [bar(0, 100, 101, 99, 100), bar(1, 100, 101, 99.5, 100.5), bar(2, 103, 104, 102, 103)];
const replay = async (signals: ReplaySignal[], review?: ReturnType<typeof applyReviews>["summary"]) => replaySignals({ signals, parameters: {}, spec: SPEC, series: [prepareSeries("NSE:TEST", 300, BARS)], sourceLabel: "Fixture channel", ...(review ? { review } : {}) });

describe("which reviews may be recorded", () => {
  const msg = (o: Partial<ReviewableMessage> & { sourceRef: string }): ReviewableMessage => ({ messageAt: at(10), relation: "EXIT", state: "NEEDS_REVIEW", record: { kind: "FOLLOW_UP" }, ...o });
  const set = new Map<string, ReviewableMessage>([
    ["o1", msg({ sourceRef: "o1", messageAt: at(1), relation: "ORIGINAL", state: "PARSED", record: { kind: "ORIGINAL" } })],
    ["o2", msg({ sourceRef: "o2", messageAt: at(2), relation: "ORIGINAL", state: "NEEDS_REVIEW", record: { kind: "ORIGINAL" } })],
    ["dup", msg({ sourceRef: "dup", messageAt: at(3), relation: "ORIGINAL", state: "DUPLICATE", record: { kind: "ORIGINAL" } })],
    ["late", msg({ sourceRef: "late", messageAt: at(30), relation: "ORIGINAL", state: "PARSED", record: { kind: "ORIGINAL" } })],
    ["f1", msg({ sourceRef: "f1" })],
    ["f-linked", msg({ sourceRef: "f-linked", state: "PARSED" })],
    ["chat", msg({ sourceRef: "chat", relation: "NONE", record: { kind: "OTHER" } })],
  ]);
  const p = (r: Partial<SignalReview>): string | null => reviewProblem(set, { sourceRef: "f1", resolution: "LINK_TO_SIGNAL", linkToRef: "o1", ...r });
  it("an open follow-up may be linked to an earlier, usable original, or marked not a signal", () => {
    expect(p({})).toBeNull();
    expect(p({ resolution: "NOT_A_SIGNAL", linkToRef: null })).toBeNull();
    expect(p({ sourceRef: "o2", resolution: "NOT_A_SIGNAL", linkToRef: null })).toBeNull(); // an ambiguous original may be marked not a signal
  });
  it.each([
    [{ sourceRef: "nope" }, "MESSAGE_NOT_FOUND"], [{ sourceRef: "f-linked" }, "NOT_AWAITING_REVIEW"], [{ sourceRef: "o1", resolution: "NOT_A_SIGNAL" as const, linkToRef: null }, "NOT_AWAITING_REVIEW"],
    [{ resolution: "DELETE" as never }, "RESOLUTION_UNKNOWN"], [{ resolution: "NOT_A_SIGNAL" as const }, "LINK_TARGET_NOT_ALLOWED"], [{ linkToRef: null }, "LINK_TARGET_REQUIRED"],
    [{ sourceRef: "o2" }, "ONLY_A_FOLLOW_UP_CAN_BE_LINKED"], [{ sourceRef: "chat" }, "ONLY_A_FOLLOW_UP_CAN_BE_LINKED"], [{ linkToRef: "ghost" }, "LINK_TARGET_NOT_FOUND"], [{ linkToRef: "f-linked" }, "LINK_TARGET_NOT_AN_ORIGINAL"],
    [{ linkToRef: "o2" }, "LINK_TARGET_NOT_USABLE"], [{ linkToRef: "dup" }, "LINK_TARGET_NOT_USABLE"], [{ linkToRef: "late" }, "LINK_TARGET_NOT_EARLIER"], [{ linkToRef: "f1" }, "LINK_TARGET_NOT_AN_ORIGINAL"],
  ])("%j is refused: %s", (r, why) => { expect(p(r)).toBe(why); });
});

describe("applying reviews to what a replay scores", () => {
  const O1 = orig("1", 1), O2 = orig("2", 2, { state: "NEEDS_REVIEW", confidence: 0.4 }, { side: null, ambiguous: ["side"] });
  const F = follow("9", 8, "EXIT", {}, ["1", "7"]);
  it("no reviews: the signals are untouched and the summary says nothing was applied", () => {
    const r = applyReviews({ originals: [O1, O2], followUps: [F], reviews: [] });
    expect(r.signals).toEqual([O1, O2]); expect(r.summary).toMatchObject({ version: REVIEW_VERSION, reviews: 0, linkedUpdates: 0, signalsWithHandLinks: 0, markedNotASignal: 0, ignored: 0 });
  });
  it("a link adds the follow-up to its original as an update labelled HAND_REVIEW, at the follow-up's own time; the inputs are not changed", () => {
    const before = JSON.stringify([O1, O2, F]);
    const r = applyReviews({ originals: [O1, O2], followUps: [F], reviews: [{ sourceRef: "9", resolution: "LINK_TO_SIGNAL", linkToRef: "1" }] });
    expect(r.signals[0]?.record.updates).toEqual([{ ref: "9", at: at(8), relation: "EXIT", value: {}, method: "HAND_REVIEW" }]);
    expect(r.signals[1]).toEqual(O2); expect(JSON.stringify([O1, O2, F])).toBe(before);
    expect(r.summary).toMatchObject({ reviews: 1, linkedUpdates: 1, signalsWithHandLinks: 1, markedNotASignal: 0, ignored: 0 });
  });
  it("hand-linked and machine-linked updates are merged in time order", () => {
    const withReply = orig("1", 1, {}, { updates: [{ ref: "5", at: at(12), relation: "STOP_UPDATE", value: { stop: "COST" }, method: "REPLY" }] });
    const r = applyReviews({ originals: [withReply], followUps: [F], reviews: [{ sourceRef: "9", resolution: "LINK_TO_SIGNAL", linkToRef: "1" }] });
    expect(r.signals[0]?.record.updates.map((u) => [u.ref, u.method])).toEqual([["9", "HAND_REVIEW"], ["5", "REPLY"]]); // minute 8 before minute 12
  });
  it("an original marked not a signal is flagged, never removed; a follow-up marked not a signal changes no signal", () => {
    const r = applyReviews({ originals: [O1, O2], followUps: [F], reviews: [{ sourceRef: "2", resolution: "NOT_A_SIGNAL", linkToRef: null }, { sourceRef: "9", resolution: "NOT_A_SIGNAL", linkToRef: null }] });
    expect(r.signals).toHaveLength(2); expect(r.signals[1]?.handExcluded).toBe(true); expect(r.signals[0]).toEqual(O1);
    expect(r.summary).toMatchObject({ reviews: 2, linkedUpdates: 0, markedNotASignal: 2, ignored: 0 });
  });
  it("a review that does not fit is ignored and counted, never forced; the digest does not depend on the order reviews arrive in", () => {
    const a: SignalReview = { sourceRef: "9", resolution: "LINK_TO_SIGNAL", linkToRef: "1" }, b: SignalReview = { sourceRef: "2", resolution: "NOT_A_SIGNAL", linkToRef: null }, stale: SignalReview = { sourceRef: "gone", resolution: "NOT_A_SIGNAL", linkToRef: null };
    const x = applyReviews({ originals: [O1, O2], followUps: [F], reviews: [a, b, stale] }), y = applyReviews({ originals: [O1, O2], followUps: [F], reviews: [stale, b, a] });
    expect(x.summary).toMatchObject({ reviews: 3, linkedUpdates: 1, markedNotASignal: 1, ignored: 1 }); expect(y).toEqual(x);
    expect(applyReviews({ originals: [O1, O2], followUps: [F], reviews: [a] }).summary.digest).not.toBe(x.summary.digest);
  });
});

describe("a replay with hand reviews", () => {
  const O = orig("1", 1), F = follow("9", 8, "EXIT");
  it("without the link the exit instruction is not applied; with it the result is exactly the machine-linked one, and the evidence says a person linked it", async () => {
    const plain = await replay([O]);
    expect(plain.outcomes[0]?.reason).not.toBe("CLOSED_ON_INSTRUCTION"); expect((plain.result.summary as { replay: Record<string, unknown> }).replay["review"]).toBeUndefined();
    const rv = applyReviews({ originals: [O], followUps: [F], reviews: [{ sourceRef: "9", resolution: "LINK_TO_SIGNAL", linkToRef: "1" }] });
    const hand = await replay(rv.signals, rv.summary);
    expect([hand.outcomes[0]?.outcome, hand.outcomes[0]?.reason, hand.outcomes[0]?.netPnl]).toEqual(["PARTIAL_PROFIT", "CLOSED_ON_INSTRUCTION", "234.0300"]);
    expect(hand.result.trades[0]).toMatchObject({ exitPrice: "103.0000", grossPnl: "300.0000", totalCosts: "65.9700", netPnl: "234.0300" });
    expect((hand.outcomes[0]?.evidence as { updatesApplied?: unknown[] })["updatesApplied"] ?? JSON.stringify(hand.outcomes[0]?.evidence)).toBeTruthy();
    expect(JSON.stringify(hand.outcomes[0]?.evidence)).toContain('"linkedBy":"HAND_REVIEW"');
    expect((hand.result.summary as { replay: { review: Record<string, unknown> } }).replay.review).toMatchObject({ version: REVIEW_VERSION, reviews: 1, linkedUpdates: 1, signalsWithHandLinks: 1, tradesWithHandLinks: 1, digest: rv.summary.digest });
    // the same link made by the reply chain gives the same money, and a different checksum: a hand review is part of what the result is
    const machine = await replay([orig("1", 1, {}, { updates: [{ ref: "9", at: at(8), relation: "EXIT", value: {}, method: "REPLY" }] })]);
    expect(machine.result.trades[0]?.netPnl).toBe("234.0300"); expect(machine.result.checksum).not.toBe(hand.result.checksum);
  });
  it("marking an ambiguous original not a signal cannot raise the scoreable share: it stays an unverifiable original, with its own reason", async () => {
    const amb = orig("2", 2, { state: "NEEDS_REVIEW", confidence: 0.4 }, { side: null, ambiguous: ["side"] });
    // bars on which the first signal reaches both targets, so one of the two originals is scoreable
    const WIN = [bar(0, 100, 101, 99, 100), bar(1, 101, 102, 99.5, 101), bar(2, 101, 106, 100.5, 105.5), bar(3, 105.5, 111, 105, 110)];
    const run = (signals: ReplaySignal[], review?: ReturnType<typeof applyReviews>["summary"]) => replaySignals({ signals, parameters: {}, spec: SPEC, series: [prepareSeries("NSE:TEST", 300, WIN)], sourceLabel: "Fixture channel", ...(review ? { review } : {}) });
    const before = await run([O, amb]);
    const rv = applyReviews({ originals: [O, amb], followUps: [], reviews: [{ sourceRef: "2", resolution: "NOT_A_SIGNAL", linkToRef: null }] });
    const after = await run(rv.signals, rv.summary);
    const share = (r: typeof before) => (r.result.summary as { replay: { originals: number; verifiable: number; verifiableShare: number } }).replay;
    expect(share(before)).toMatchObject({ originals: 2, verifiable: 1, verifiableShare: 0.5 }); expect(share(after)).toMatchObject({ originals: 2, verifiable: 1, verifiableShare: 0.5 });
    expect(before.outcomes.find((o) => o.sourceRef === "2")).toMatchObject({ outcome: "UNVERIFIABLE", reason: "NEEDS_REVIEW" });
    expect(after.outcomes.find((o) => o.sourceRef === "2")).toMatchObject({ outcome: "UNVERIFIABLE", reason: "HAND_MARKED_NOT_A_SIGNAL", netPnl: null });
    expect(after.result.trades).toEqual(before.result.trades); // not one rupee changes
  });
  it("a replay given no review is byte-for-byte what it was before reviews existed", async () => {
    const a = await replay([O]), b = await replaySignals({ signals: [O], parameters: {}, spec: SPEC, series: [prepareSeries("NSE:TEST", 300, BARS)], sourceLabel: "Fixture channel" });
    expect(a.result.checksum).toBe(b.result.checksum); expect(JSON.stringify(a.result.summary)).not.toContain("review");
  });
});
