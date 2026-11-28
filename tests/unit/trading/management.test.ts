/**
 * Phase 9 step 38 (EX-06, RE-06): the management policy's continuation review, PURE (management-policy-v1). Hand-worked: the checks and their NOT_RECORDED cases, the result, and the one
 * action the policy permits for it (a TIGHTER stop on the safe side of the price, validated; an exit; or nothing), on both sides; and the refusal of an incomplete or unknown policy body.
 */
import { describe, expect, it } from "vitest";
import { continuationReview, describeManagementRules, validateManagementRules, type ManagementRules } from "../../../packages/execution/src/management";
import { dec } from "../../../packages/planning/src/index";

const P = (o: Partial<ManagementRules> = {}): ManagementRules => ({ onReviewPass: "LOCK_R", lockR: "0.5", onReviewFail: "EXIT_REMAINING", onInvalidation: "ALERT_ONLY", minMinutesLeft: 60, ...o });
const NOW = new Date("2031-01-06T05:00:00.000Z"), eq = { instrumentKind: "equity" as const, stopBasis: "price" as const }, opt = { instrumentKind: "option" as const, stopBasis: "premium" as const };
const buy = { side: "BUY" as const, avgEntry: dec("100"), initialStop: dec("98"), stop: dec("98"), price: dec("104.2"), checkpoint: 0, invalidation: { price: 98, breachWhen: "BELOW", condition: "x" }, holdUntil: "2031-01-06T09:45:00.000Z", now: NOW };

describe("continuationReview", () => {
  it("BUY, everything known and passing: LOCK_R 0.5 -> stop 100 + 0.5 x 2 = 101; BREAKEVEN -> 100; NONE -> nothing", () => {
    const r = continuationReview(buy, P(), eq);
    expect(r).toMatchObject({ version: "management-policy-v1", checkpoint: 0, result: "PASS", action: { kind: "MOVE_STOP", stop: dec("101"), reason: "LOCK_R" } });
    expect(r.checks).toEqual([{ name: "THESIS_INTACT", result: "PASS", detail: "price 104.2000 is on the thesis side of the invalidation level" }, { name: "TIME_LEFT", result: "PASS", detail: "285 minutes to the holding deadline (at least 60)" }]); // 05:00Z to 09:45Z
    expect(continuationReview(buy, P({ onReviewPass: "BREAKEVEN", lockR: null }), eq).action).toMatchObject({ kind: "MOVE_STOP", stop: dec("100"), reason: "BREAKEVEN" });
    expect(continuationReview(buy, P({ onReviewPass: "NONE", lockR: null }), eq).action).toMatchObject({ kind: "NONE" });
  });
  it("SELL mirrors it: entry 100, stop 102, price 95.8 -> LOCK_R 0.5 stop 99", () => {
    const r = continuationReview({ ...buy, side: "SELL", initialStop: dec("102"), stop: dec("102"), price: dec("95.8"), invalidation: { price: 102, breachWhen: "ABOVE" } }, P(), eq);
    expect(r).toMatchObject({ result: "PASS", action: { kind: "MOVE_STOP", stop: dec("99") } });
  });
  it("FAIL: the thesis level is breached, or too little time is left; EXIT_REMAINING exits, HOLD_UNDER_RULES keeps the fixed rules", () => {
    const breached = continuationReview({ ...buy, invalidation: { price: 104.5, breachWhen: "BELOW" } }, P(), eq);
    expect(breached).toMatchObject({ result: "FAIL", action: { kind: "EXIT_REMAINING" } }); expect(breached.checks[0]).toMatchObject({ name: "THESIS_INTACT", result: "FAIL", detail: "price 104.2000 is at or below the invalidation level 104.5" });
    const late = continuationReview(buy, P({ minMinutesLeft: 300, onReviewFail: "HOLD_UNDER_RULES" }), eq);
    expect(late).toMatchObject({ result: "FAIL", action: { kind: "NONE", detail: "the review failed: the policy keeps the fixed rules" } }); expect(late.checks[1]).toMatchObject({ result: "FAIL", detail: "285 minutes to the holding deadline, fewer than 300" });
  });
  it("NOT_RECORDED neither passes nor fails: no level, an option (the level is on the underlying), no minimum, no deadline", () => {
    const r = continuationReview({ ...buy, invalidation: null, holdUntil: null }, P(), eq);
    expect(r.checks.map((c) => [c.name, c.result])).toEqual([["THESIS_INTACT", "NOT_RECORDED"], ["TIME_LEFT", "NOT_RECORDED"]]); expect(r.result).toBe("PASS");
    expect(continuationReview(buy, P({ minMinutesLeft: null }), opt).checks.map((c) => c.result)).toEqual(["NOT_RECORDED", "NOT_RECORDED"]);
    expect(continuationReview({ ...buy, invalidation: { price: -1, breachWhen: "BELOW" } }, P(), eq).checks[0]?.result).toBe("NOT_RECORDED"); // not a usable level
  });
  it("a stop is only ever TIGHTER and on the safe side of the price: already tighter -> nothing; a lock beyond the price -> refused", () => {
    expect(continuationReview({ ...buy, stop: dec("101.5") }, P(), eq).action).toMatchObject({ kind: "NONE", detail: expect.stringContaining("already at or beyond 101.0000") });
    expect(continuationReview({ ...buy, price: dec("100.8") }, P({ minMinutesLeft: null }), eq).action).toMatchObject({ kind: "STOP_MOVE_REFUSED", proposed: dec("101"), reason: "NOT_ON_THE_SAFE_SIDE_OF_THE_PRICE" });
  });
});

describe("validateManagementRules", () => {
  it("every field from its closed set; lockR with LOCK_R only (0 < lockR <= 1); minutes 1-1440 or null; nothing is filled in", () => {
    expect(validateManagementRules(P())).toEqual({ ok: true, rules: P() });
    expect(validateManagementRules({ ...P(), lockR: null })).toMatchObject({ ok: false, problems: ["rules.lockR: a decimal string above 0 and at most 1 (initial risks locked in) for LOCK_R"] });
    expect(validateManagementRules({ ...P(), onReviewPass: "BREAKEVEN" })).toMatchObject({ ok: false, problems: ["rules.lockR: only with onReviewPass LOCK_R"] });
    for (const lr of ["0", "1.5", "0.555", "abc", 0.5]) expect(validateManagementRules({ ...P(), lockR: lr }).ok, String(lr)).toBe(false);
    expect(validateManagementRules({ ...P(), onReviewFail: "WIDEN_STOP", extra: 1 })).toMatchObject({ ok: false, problems: ["rules.extra: not a field", "rules.onReviewFail: one of HOLD_UNDER_RULES, EXIT_REMAINING"] });
    for (const m of [0, 1441, 2.5, "30"]) expect(validateManagementRules({ ...P(), minMinutesLeft: m }).ok, String(m)).toBe(false);
    expect(validateManagementRules({ onReviewPass: "NONE", onReviewFail: "HOLD_UNDER_RULES", onInvalidation: "ALERT_ONLY" })).toEqual({ ok: true, rules: { onReviewPass: "NONE", lockR: null, onReviewFail: "HOLD_UNDER_RULES", onInvalidation: "ALERT_ONLY", minMinutesLeft: null } });
    for (const bad of [null, [], "x"]) expect(validateManagementRules(bad).ok).toBe(false);
  });
  it("describes FIXED_RULES_ONLY or the configured rules", () => {
    expect(describeManagementRules(null)).toEqual({ version: "management-policy-v1", status: "FIXED_RULES_ONLY", rules: null });
    expect(describeManagementRules(P())).toEqual({ version: "management-policy-v1", status: "CONFIGURED", rules: P() });
  });
});
