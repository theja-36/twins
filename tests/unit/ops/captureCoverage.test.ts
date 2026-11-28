/**
 * PHASE 9 STEP 22 (TG-14 / TG-15): Telegram capture coverage, delay and message-sequence gaps (telegram-capture-coverage-v1), on injected fixtures.
 *  - an injected gap raises a gap record and the ops.capture.gap warning; an observed deletion explains its ids; small gaps are listed, not warned on;
 *  - an injected delay raises ops.capture.delayed; history imports, first-seen-edited rows and a source clock ahead of TWINS are never counted as delays;
 *  - nothing stored is NOTHING_STORED with a note that it is not evidence of silence: no gap is ever inferred as "no messages";
 *  - each capture method's range carries what that method cannot see.
 */
import { describe, expect, it } from "vitest";
import { BLIND_SPOTS, CAPTURE_COVERAGE_VERSION, CAPTURE_POLICY, captureCoverage, captureFactsOf, evaluateOpsAlerts, OPS_ALERT_RULES, type OpsAlertInputs, type StoredMessage } from "../../../packages/shared/src/ops/index";

const T0 = Date.parse("2026-11-27T04:00:00.000Z"), at = (s: number): string => new Date(T0 + s * 1000).toISOString();
/** A live message `id`, posted at second `s` and accepted `lag` seconds later (then 0.4 s in the queue). */
const live = (id: number, s: number, lag = 1, extra: Partial<StoredMessage> = {}): StoredMessage => ({ id, at: at(s), method: "api_live", observedAt: at(s + lag), receivedAt: at(s + lag + 0.4), firstSeenEdited: false, ...extra });
const base = { sourceId: "6f9b1c2e-0000-4000-8000-000000000001", channel: "tg_chat_-1001234567890", from: at(-86_400), to: at(3_600), deletedIds: [] as number[], spans: [], truncated: false };
const alertsOf = (capture: OpsAlertInputs["capture"]) => evaluateOpsAlerts({ now: T0, components: [], queues: [], schedules: [], budgets: [], backup: { exported: true, lastOkAt: new Date(T0).toISOString(), lastAttemptOk: true }, redisOk: true, capture }).filter((a) => a.ruleId.startsWith("ops.capture."));

describe("capture sequence gaps (TG-14)", () => {
  it("an injected run of 25 ids not stored is a gap record and raises ops.capture.gap", () => {
    const msgs = [...Array.from({ length: 10 }, (_, k) => live(100 + k, k * 60)), ...Array.from({ length: 5 }, (_, k) => live(135 + k, 1200 + k * 60))]; // 110..134 are not stored
    const c = captureCoverage({ ...base, messages: msgs });
    expect(c).toMatchObject({ policyVersion: CAPTURE_COVERAGE_VERSION, state: "GAPS", sequence: { stored: 15, lowestId: 100, highestId: 139, missing: 25, deletedObserved: 0, unexplained: 25, gapCount: 1, alertGaps: 1 } });
    expect(c.sequence.gaps).toEqual([{ afterId: 109, beforeId: 135, missing: 25, deletedObserved: 0, unexplained: 25, afterAt: at(540), beforeAt: at(1200) }]);
    const a = alertsOf([captureFactsOf(c)]);
    expect(a).toHaveLength(1); expect(a[0]).toMatchObject({ ruleId: "ops.capture.gap", severity: "WARNING", subject: `capture:${base.sourceId}`, details: { runs: 1, largestRun: 25 } });
    expect(a[0]!.summary).toContain("not stored");
  });
  it("observed deletions explain their ids: 25 missing with 10 seen deleted leaves 15, listed but below the warning", () => {
    const msgs = [live(100, 0), live(126, 600)];
    const c = captureCoverage({ ...base, messages: msgs, deletedIds: [101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 99, 126, 200] }); // 99, 126 and 200 are outside the run: never counted
    expect(c.sequence).toMatchObject({ missing: 25, deletedObserved: 10, unexplained: 15, alertGaps: 0 }); expect(c.state).toBe("OK");
    expect(c.sequence.gaps[0]).toMatchObject({ afterId: 100, beforeId: 126, unexplained: 15 }); expect(alertsOf([captureFactsOf(c)])).toEqual([]);
    const all = captureCoverage({ ...base, messages: msgs, deletedIds: Array.from({ length: 25 }, (_, k) => 101 + k) }); // every id seen deleted: fully explained, not listed
    expect(all.sequence).toMatchObject({ missing: 25, unexplained: 0, gapCount: 1 }); expect(all.sequence.gaps).toEqual([]);
  });
  it("small runs (a message without text is not stored) are listed largest first and never warned on; exactly the threshold warns", () => {
    const c = captureCoverage({ ...base, messages: [live(10, 0), live(12, 60), live(15, 120), live(16, 180)] });
    expect(c.sequence.gaps.map((g) => [g.afterId, g.unexplained])).toEqual([[12, 2], [10, 1]]); expect(c.state).toBe("OK");
    expect(c.notes.join(" ")).toMatch(/messages without text and service messages are not stored/);
    const edge = captureCoverage({ ...base, messages: [live(1, 0), live(1 + CAPTURE_POLICY.gapAlertMinIds + 1, 60)] });
    expect(edge.sequence).toMatchObject({ unexplained: CAPTURE_POLICY.gapAlertMinIds, alertGaps: 1 });
    expect(captureCoverage({ ...base, messages: [live(1, 0), live(1 + CAPTURE_POLICY.gapAlertMinIds, 60)] }).sequence.alertGaps).toBe(0);
  });
  it("live and history-import rows share one sequence; duplicates and bad ids are ignored", () => {
    const h = (id: number, s: number): StoredMessage => ({ id, at: at(s), method: "api_history", observedAt: at(s + 9_000), receivedAt: at(s + 9_001), firstSeenEdited: false });
    const c = captureCoverage({ ...base, messages: [h(50, 0), h(51, 60), live(52, 120), live(52, 120), live(0, 1), live(-3, 2), live(1.5, 3)] });
    expect(c.sequence).toMatchObject({ stored: 3, lowestId: 50, highestId: 52, missing: 0 }); expect(c.state).toBe("OK");
  });
});

describe("capture delay (TG-14)", () => {
  it("an injected late live message raises ops.capture.delayed; the median, 95th percentile and most are reported", () => {
    const msgs = [...Array.from({ length: 19 }, (_, k) => live(200 + k, k * 30, 2)), live(219, 600, 900)];
    const c = captureCoverage({ ...base, messages: msgs });
    expect(c.state).toBe("DELAYED"); expect(c.delay).toMatchObject({ measured: 20, p50Seconds: 2, p95Seconds: 2, maxSeconds: 900, overBudget: 1, clockAhead: 0, queueP95Seconds: 0.4, budgetSeconds: CAPTURE_POLICY.delayBudgetSeconds });
    expect(c.delay.worst).toEqual([{ id: 219, at: at(600), delaySeconds: 900 }]);
    const a = alertsOf([captureFactsOf(c)]); expect(a).toHaveLength(1); expect(a[0]).toMatchObject({ ruleId: "ops.capture.delayed", details: { messages: 1, worstSeconds: 900 } });
    const both = captureCoverage({ ...base, messages: [live(1, 0), live(40, 60, 1000)] }); expect(both.state).toBe("GAPS_AND_DELAYED"); expect(alertsOf([captureFactsOf(both)]).map((x) => x.ruleId).sort()).toEqual(["ops.capture.delayed", "ops.capture.gap"]);
  });
  it("never a delay: a history import, a message first seen already edited, no acceptance time, or a source clock ahead of TWINS (counted apart)", () => {
    const c = captureCoverage({ ...base, messages: [
      { id: 1, at: at(0), method: "api_history", observedAt: at(86_000), receivedAt: at(86_001), firstSeenEdited: false },
      live(2, 60, 5_000, { firstSeenEdited: true }), live(3, 120, 1, { observedAt: null }), live(4, 180, -30), { id: 5, at: at(240), method: "bot_webhook", observedAt: null, receivedAt: at(241), firstSeenEdited: false }] });
    expect(c.delay).toMatchObject({ measured: 0, overBudget: 0, clockAhead: 1, p50Seconds: null, maxSeconds: null }); expect(c.state).toBe("OK");
    expect(c.notes.join(" ")).toMatch(/carry a time later than TWINS accepted them/);
  });
});

describe("coverage and silence (TG-15)", () => {
  it("nothing stored is NOTHING_STORED, never 'no messages', and raises no gap or delay warning", () => {
    const c = captureCoverage({ ...base, messages: [] });
    expect(c.state).toBe("NOTHING_STORED"); expect(c.sequence).toMatchObject({ stored: 0, lowestId: null, missing: 0 }); expect(c.notes[0]).toMatch(/not evidence that the channel posted nothing/);
    expect(captureCoverage({ ...base, sourceId: null, messages: [] }).notes[0]).toMatch(/ACTIVE channel has never had a message stored/);
    expect(alertsOf([captureFactsOf(c), captureFactsOf(captureCoverage({ ...base, sourceId: null, messages: [] }))])).toEqual([]);
    const bot = captureCoverage({ ...base, messages: [], uncheckedInWindow: 4 }); expect(bot.state).toBe("NOT_CHECKABLE"); expect(bot.notes[0]).toMatch(/4 message\(s\) of the window came through the Bot API path/);
  });
  it("each capture method's stored range carries what it cannot see; a truncated read says so", () => {
    const c = captureCoverage({ ...base, truncated: true, messages: [live(1, 0)], spans: [
      { method: "bot_webhook", messages: 3, firstAt: at(-9_000), lastAt: at(-8_000), lowestId: 5, highestId: 9, firstSeenEdited: 0 },
      { method: "api_history", messages: 40, firstAt: at(-80_000), lastAt: at(-1_000), lowestId: 10, highestId: 60, firstSeenEdited: 3 },
      { method: "api_live", messages: 7, firstAt: at(-500), lastAt: at(0), lowestId: 61, highestId: 70, firstSeenEdited: 0 }] });
    expect(c.spans.map((s) => s.method)).toEqual(["api_history", "api_live", "bot_webhook"]);
    expect(c.spans.find((s) => s.method === "api_history")!.blindSpots).toEqual(BLIND_SPOTS.api_history); expect(BLIND_SPOTS.api_history.join(" ")).toMatch(/deletion before the import cannot be seen/);
    expect(BLIND_SPOTS.bot_webhook.join(" ")).toMatch(/never reported to a bot/); expect(c.notes.join(" ")).toMatch(/row limit was reached/);
  });
  it("the two rules are stated, WARNING, delivered externally, and evaluated only when capture facts are given", () => {
    const r = OPS_ALERT_RULES.filter((x) => x.id.startsWith("ops.capture."));
    expect(r.map((x) => [x.id, x.severity, x.external])).toEqual([["ops.capture.gap", "WARNING", true], ["ops.capture.delayed", "WARNING", true]]);
    expect(r[0]!.threshold).toContain(String(CAPTURE_POLICY.gapAlertMinIds)); expect(r[1]!.threshold).toContain(String(CAPTURE_POLICY.delayBudgetSeconds));
    expect(alertsOf(undefined)).toEqual([]);
  });
});

describe("the Operations listing order (problems first)", () => {
  it("warnings first, then silence, then what cannot be checked, then the rest; within a state the store's recency order; capped", async () => {
    const { problemsFirst } = await import("../../../packages/shared/src/ops/index");
    const mk = (id: string, msgs: StoredMessage[], extra: Partial<Parameters<typeof captureCoverage>[0]> = {}) => captureCoverage({ ...base, sourceId: id, messages: msgs, ...extra });
    const ok1 = mk("ok-newest", [live(1, 0), live(2, 60)]), gap = mk("gap", [live(1, 0), live(40, 60)]), quiet = mk("quiet", []), bot = mk("bot", [], { uncheckedInWindow: 2 }), late = mk("late", [live(1, 0, 900)]), ok2 = mk("ok-older", [live(5, 0)]), both = mk("both", [live(1, 0), live(40, 60, 900)]);
    expect(problemsFirst([ok1, gap, quiet, bot, late, ok2, both], 10).map((c) => c.sourceId)).toEqual(["both", "gap", "late", "quiet", "bot", "ok-newest", "ok-older"]);
    expect(problemsFirst([ok1, gap, quiet], 2).map((c) => c.sourceId)).toEqual(["gap", "quiet"]);
  });
});
