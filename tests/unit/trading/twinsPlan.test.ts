/** Phase 9 step 39 (PL-02): the TWINS_PLAN, PURE (twins-plan-v1). Hand-worked: the ladder in whole lots, each level's type, what is absent, and the source plan copied and never changed. */
import { describe, expect, it } from "vitest";
import { ladderLots, twinsPlanOf, type TwinsPlanInput } from "../../../packages/execution/src/twinsPlan";
import { DEFAULT_RULES_BASE } from "../../../packages/execution/src/position";

const input = (o: Partial<TwinsPlanInput> = {}, lots = 5, targets = [104, 108, 112]): TwinsPlanInput => ({
  candidate: { id: "c1", origin: "TELEGRAM", side: "BUY", entryKind: "range", entryLow: 99.5, entryHigh: 100.5, stopLoss: 98, targets, invalidation: { price: 98, breachWhen: "BELOW", condition: "x" }, expiry: null },
  decision: { id: "d1", validFrom: new Date("2031-01-06T04:00:00Z"), validUntil: new Date("2031-01-06T05:00:00Z"), permittedSize: { lots, quantity: lots * 50 }, stopLossValidation: { result: "VALID" } },
  rules: { ...DEFAULT_RULES_BASE, instrumentKind: "equity" }, rulesSource: "DEFAULTS", management: null, emergency: null, ...o,
});

describe("ladderLots (position-rules-v1, cumulative, whole lots)", () => {
  it("5 lots, 3 targets, ladder 0.5: 2 at the first, 0 at the second, 3 at the last; 1 lot: all at the last; 1 target: all at it", () => {
    expect(ladderLots(5, 3, ["0.5"])).toEqual([2, 0, 3]); expect(ladderLots(1, 3, ["0.5"])).toEqual([0, 0, 1]); expect(ladderLots(4, 1, ["0.5"])).toEqual([4]); expect(ladderLots(10, 3, ["0.3", "0.3"])).toEqual([3, 3, 4]);
  });
});
describe("twinsPlanOf", () => {
  it("the source plan copied as recorded, never the same arrays; levels typed; no management policy: no review checkpoint, continuation ABSENT; absent fields listed", () => {
    const i = input(), p = twinsPlanOf(i);
    expect(p.sourcePlan).toEqual({ entry: { kind: "range", low: 99.5, high: 100.5 }, stop: 98, targets: [104, 108, 112], note: "the channel's levels as the candidate recorded them; TWINS never changes them" });
    expect(p.sourcePlan.targets).not.toBe(i.candidate.targets); p.sourcePlan.targets.push(999); expect(i.candidate.targets).toEqual([104, 108, 112]); // a copy: changing the plan never changes the source
    expect(p.levels.map((l) => [l.price, l.types, l.exitLots, l.review])).toEqual([[104, ["PARTIAL_EXIT"], 2, "none: no management policy (the fixed rules only)"], [108, [], 0, null], [112, ["HARD_EXIT_OBJECTIVE"], 3, null]]);
    expect(p.partialExits).toEqual({ lotFeasible: true, lots: 5, rungs: [{ target: 104, lots: 2 }], reason: "whole lots of 5" });
    expect(p.continuation).toMatchObject({ status: "ABSENT", policyVersion: null, checks: [] }); expect(p.fallback).toBeNull();
    expect(p.absent).toEqual(["continuation: no management policy is approved (the fixed rules only)", "fallback: no emergency-position policy is approved (an emergency changes nothing)"]);
    expect(p.entry).toMatchObject({ permittedRange: { low: 99.5, high: 100.5 }, chase: expect.stringContaining("never") }); expect(p.timeExit).toEqual({ sessionCloseIst: "15:15 IST", maxHoldMinutes: null, expiry: null, expiryExitIst: null });
  });
  it("with a BOUND management policy and an emergency policy: the first target is also a review checkpoint; the invalidation says what a breach does", () => {
    const p = twinsPlanOf(input({ management: { status: "BOUND", version: 3, rules: { onReviewPass: "LOCK_R", lockR: "0.5", onReviewFail: "EXIT_REMAINING", onInvalidation: "EXIT_REMAINING", minMinutesLeft: 30 } }, emergency: { version: 2, actions: { KILL_SWITCH: "CLOSE_ALL", DAILY_LOSS_HALT: "LEAVE_PROTECTION", DRAWDOWN_HALT: "TIGHTEN_TO_BREAKEVEN" } } }));
    expect(p.levels[0]).toMatchObject({ types: ["PARTIAL_EXIT", "REVIEW_CHECKPOINT"], review: "a continuation review under management policy v3" });
    expect(p.continuation).toEqual({ status: "BOUND", policyVersion: 3, onReviewPass: "LOCK_R", lockR: "0.5", onReviewFail: "EXIT_REMAINING", minMinutesLeft: 30, checks: ["THESIS_INTACT", "TIME_LEFT"] });
    expect(p.invalidation).toEqual({ level: 98, breachWhen: "BELOW", condition: "x", onBreach: "EXIT_REMAINING" }); expect(p.stopAdjustment.management).toBe("at a passed review: stop to the entry plus 0.5R");
    expect(p.fallback).toEqual({ emergencyPolicyVersion: 2, actions: { KILL_SWITCH: "CLOSE_ALL", DAILY_LOSS_HALT: "LEAVE_PROTECTION", DRAWDOWN_HALT: "TIGHTEN_TO_BREAKEVEN" } }); expect(p.absent).toEqual([]);
  });
  it("one lot cannot be split: no partial exit, everything at the last target; no permitted size: lots unknown; no stop, no level, no targets: listed absent", () => {
    expect(twinsPlanOf(input({}, 1)).partialExits).toEqual({ lotFeasible: false, lots: 1, rungs: [], reason: "ONE_LOT_CANNOT_BE_SPLIT: everything rides to the last target" });
    const none = twinsPlanOf({ ...input(), decision: { ...input().decision, permittedSize: null } }); expect(none.levels.map((l) => l.exitLots)).toEqual([null, null, null]); expect(none.partialExits.reason).toBe("no permitted size");
    const bare = twinsPlanOf(input({ candidate: { ...input().candidate, stopLoss: null, invalidation: null, targets: [] } }));
    expect(bare.absent).toEqual(expect.arrayContaining(["targets: the candidate recorded none", "invalidation: no thesis invalidation level was recorded", "initialStop: the candidate recorded no stop"])); expect(bare.invalidation).toBeNull();
  });
});
