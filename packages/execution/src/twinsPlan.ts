import type { EmergencyPolicy } from "./emergency";
import type { ManagementRules } from "./management";
import { invalidationLevel, type PositionRules } from "./position";

/**
 * PL-02 (Phase 9 step 39): the TWINS_PLAN of one case version (`twins-plan-v1`), SEPARATE from the source's plan and never changing it. PURE: built from the stored candidate (the case version),
 * its decision, the position's own rules when it is open, and the owner's policies. Every field is either SUPPORTED by a stored record (named in `basis`) or explicitly ABSENT (listed in `absent`).
 *   sourcePlan       the levels the candidate recorded (a channel's claim, or the detector's / administrator's setup), copied as they are
 *   entry            the trigger and the PERMITTED range: exactly the candidate's (D-032: a price outside it blocks the entry and never authorises chasing), inside the decision's validity window
 *   initialStop      the candidate's stop, with the mandatory stop-loss rule's recorded result
 *   levels           each target TYPED (D-027 / D-033): PARTIAL_EXIT (its ladder rung exits whole lots), REVIEW_CHECKPOINT (a continuation review runs there under a management policy),
 *                    HARD_EXIT_OBJECTIVE (the last target: everything that remains exits); a level TWINS takes no action at has no type and says so
 *   partialExits     the ladder's rungs in WHOLE LOTS of the permitted size: lot-feasible or not, never a fraction of a lot
 *   stopAdjustment   only ever tighter, validated; the fixed rules' breakeven and trail; what the management policy adds
 *   continuation     the management policy: BOUND (the open position's), WOULD_BIND (the version a new execution binds now) or ABSENT (the fixed rules only)
 *   invalidation     the thesis level and what a breach does, or ABSENT
 *   timeExit         the intraday square-off, the maximum hold and the expiry exit of the rules
 *   fallback         the emergency-position policy, or ABSENT (an emergency then changes nothing, D-035)
 * Nothing here is an order, and nothing here changes a decision, a position or the source's levels.
 */
export const TWINS_PLAN_VERSION = "twins-plan-v1";
export type LevelType = "PARTIAL_EXIT" | "REVIEW_CHECKPOINT" | "HARD_EXIT_OBJECTIVE";
export interface TwinsPlanInput {
  candidate: { id: string; origin: string; side: "BUY" | "SELL"; entryKind: string; entryLow: number | null; entryHigh: number | null; stopLoss: number | null; targets: readonly number[]; invalidation: unknown; expiry: string | null };
  decision: { id: string; validFrom: Date; validUntil: Date; permittedSize: { lots: number; quantity: number } | null; stopLossValidation: unknown };
  rules: Pick<PositionRules, "ladder" | "breakevenAfterTarget" | "trailAfterR" | "sessionCloseExitMinutes" | "maxHoldMinutes" | "expiryExitMinutes" | "instrumentKind">;
  rulesSource: "POSITION" | "DEFAULTS";
  management: { status: "BOUND" | "WOULD_BIND"; version: number; rules: ManagementRules } | null;
  emergency: Pick<EmergencyPolicy, "version" | "actions"> | null;
}
export interface PlanLevel { index: number; price: number; types: LevelType[]; exitLots: number | null; review: string | null; note: string }
export interface TwinsPlan {
  version: typeof TWINS_PLAN_VERSION; caseRef: { candidateId: string; decisionId: string; origin: string };
  sourcePlan: { entry: { kind: string; low: number | null; high: number | null }; stop: number | null; targets: number[]; note: string };
  entry: { trigger: string; permittedRange: { low: number | null; high: number | null } | null; validFrom: string; validUntil: string; chase: string };
  initialStop: { level: number | null; validation: string | null };
  levels: PlanLevel[];
  partialExits: { lotFeasible: boolean; lots: number | null; rungs: Array<{ target: number; lots: number }>; reason: string };
  stopAdjustment: { onlyTighter: true; validator: "stop-loss-v1"; breakevenAfterTarget: number | null; trailAfterR: string | null; management: string | null };
  continuation: { status: "BOUND" | "WOULD_BIND" | "ABSENT"; policyVersion: number | null; onReviewPass: string | null; lockR: string | null; onReviewFail: string | null; minMinutesLeft: number | null; checks: string[] };
  invalidation: { level: number; breachWhen: "BELOW" | "ABOVE"; condition: string | null; onBreach: "ALERT_ONLY" | "EXIT_REMAINING" } | null;
  timeExit: { sessionCloseIst: string | null; maxHoldMinutes: number | null; expiry: string | null; expiryExitIst: string | null };
  fallback: { emergencyPolicyVersion: number; actions: Record<string, string> } | null;
  basis: string[]; absent: string[];
}
const hhmm = (m: number | null): string | null => (m === null ? null : `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")} IST`);
const validationOf = (v: unknown): string | null => { const r = (v as { result?: unknown } | null)?.result; return typeof r === "string" ? r : null; };

/** The rungs of the cumulative ladder in WHOLE lots (as position-rules-v1 exits them): rung i takes floor(lots x the ladder's sum to i) less the earlier rungs; the last target takes the rest. */
export function ladderLots(lots: number, targets: number, ladder: readonly string[]): number[] {
  const cum = (i: number): number => { if (i >= targets - 1) return lots; let f = 0; for (let k = 0; k <= i; k++) f += Number(ladder[k] ?? "0"); return Math.floor(lots * f + 1e-9); };
  return Array.from({ length: targets }, (_, i) => cum(i) - (i > 0 ? cum(i - 1) : 0));
}

export function twinsPlanOf(i: TwinsPlanInput): TwinsPlan {
  const c = i.candidate, d = i.decision, n = c.targets.length, lots = d.permittedSize?.lots ?? null, basis: string[] = [], absent: string[] = [];
  basis.push(`candidate ${c.id} (origin ${c.origin}): entry, stop, targets and invalidation as recorded`, `decision ${d.id}: validity window and permitted size`, i.rulesSource === "POSITION" ? "the open position's recorded rules" : "the rules a new paper position would carry (position-rules-v1)");
  const rungs = lots === null ? [] : ladderLots(lots, n, i.rules.ladder), m = i.management;
  const levels: PlanLevel[] = c.targets.map((price, k) => {
    const last = k === n - 1, exit = lots === null ? null : (rungs[k] ?? 0), types: LevelType[] = [];
    if (last) types.push("HARD_EXIT_OBJECTIVE");
    else if (exit !== null && exit > 0) { types.push("PARTIAL_EXIT"); if (m) types.push("REVIEW_CHECKPOINT"); }
    const review = !last && exit !== null && exit > 0 ? (m ? `a continuation review under management policy v${m.version}` : "none: no management policy (the fixed rules only)") : null;
    const note = last ? "everything that remains exits here" : exit === null ? "no permitted size: the lots are not known" : exit > 0 ? `${exit} lot(s) exit here` : "the ladder exits nothing here and no review runs here: a stated level TWINS takes no action at";
    return { index: k, price, types, exitLots: exit, review, note };
  });
  if (n === 0) absent.push("targets: the candidate recorded none");
  const feasible = lots !== null && rungs.slice(0, Math.max(n - 1, 0)).some((x) => x > 0);
  const reason = lots === null ? "no permitted size" : n < 2 ? "one target: no partial exit, everything exits at it" : feasible ? `whole lots of ${lots}` : lots < 2 ? "ONE_LOT_CANNOT_BE_SPLIT: everything rides to the last target" : "the ladder gives no earlier rung a whole lot";
  if (!m) absent.push("continuation: no management policy is approved (the fixed rules only)");
  const inv = invalidationLevel(c.invalidation); if (!inv) absent.push("invalidation: no thesis invalidation level was recorded");
  if (!i.emergency) absent.push("fallback: no emergency-position policy is approved (an emergency changes nothing)");
  if (c.stopLoss === null) absent.push("initialStop: the candidate recorded no stop");
  if (i.rules.instrumentKind === "option" && inv) basis.push("the invalidation level is on the underlying; an option position is not checked against it");
  return {
    version: TWINS_PLAN_VERSION, caseRef: { candidateId: c.id, decisionId: d.id, origin: c.origin },
    sourcePlan: { entry: { kind: c.entryKind, low: c.entryLow, high: c.entryHigh }, stop: c.stopLoss, targets: [...c.targets], note: c.origin === "TELEGRAM" ? "the channel's levels as the candidate recorded them; TWINS never changes them" : "the setup's levels as the candidate recorded them; TWINS never changes them" },
    entry: { trigger: c.entryKind, permittedRange: c.entryLow === null && c.entryHigh === null ? null : { low: c.entryLow, high: c.entryHigh }, validFrom: d.validFrom.toISOString(), validUntil: d.validUntil.toISOString(), chase: "never: a price outside the permitted range blocks the entry; the range is never widened" },
    initialStop: { level: c.stopLoss, validation: validationOf(d.stopLossValidation) },
    levels,
    partialExits: { lotFeasible: feasible, lots, rungs: levels.filter((l) => l.types.includes("PARTIAL_EXIT")).map((l) => ({ target: l.price, lots: l.exitLots ?? 0 })), reason },
    stopAdjustment: { onlyTighter: true, validator: "stop-loss-v1", breakevenAfterTarget: i.rules.breakevenAfterTarget, trailAfterR: i.rules.trailAfterR, management: m ? (m.rules.onReviewPass === "NONE" ? "none beyond the fixed rules" : m.rules.onReviewPass === "BREAKEVEN" ? "at a passed review: stop to the entry" : `at a passed review: stop to the entry plus ${m.rules.lockR}R`) : null },
    continuation: m ? { status: m.status, policyVersion: m.version, onReviewPass: m.rules.onReviewPass, lockR: m.rules.lockR, onReviewFail: m.rules.onReviewFail, minMinutesLeft: m.rules.minMinutesLeft, checks: ["THESIS_INTACT", "TIME_LEFT"] }
      : { status: "ABSENT", policyVersion: null, onReviewPass: null, lockR: null, onReviewFail: null, minMinutesLeft: null, checks: [] },
    invalidation: inv ? { level: inv.price, breachWhen: inv.breachWhen, condition: inv.condition, onBreach: m?.rules.onInvalidation ?? "ALERT_ONLY" } : null,
    timeExit: { sessionCloseIst: hhmm(i.rules.sessionCloseExitMinutes), maxHoldMinutes: i.rules.maxHoldMinutes, expiry: c.expiry, expiryExitIst: c.expiry ? hhmm(i.rules.expiryExitMinutes) : null },
    fallback: i.emergency ? { emergencyPolicyVersion: i.emergency.version, actions: { ...i.emergency.actions } } : null,
    basis, absent,
  };
}
