import { validateStopLoss } from "@twins/stop-loss";
import { abs, dec, mul, str, type Dec } from "@twins/planning";
import { invalidationBreach, invalidationLevel, type PositionRules } from "./position";

/**
 * EX-06 / RE-06 / OL-06 (Phase 9 step 38): the owner's MANAGEMENT POLICY (decision D-011; the mandate D-027 and D-032; the open-position contract D-035). PURE: it reads no clock, price or database.
 *
 * What it is. An administrator (the owner) approves a versioned policy (management-policy-v1). A paper position is BOUND to the version in force when the trader's execution request opened it, and
 * from then on the monitor may take only the actions that version explicitly permits (D-027: "bounded dynamic exits and protective-stop adjustments only within the explicitly approved management
 * policy"; D-032: "explicitly permitted management actions need no fresh approval"). A position bound to no version is managed by the fixed rules alone (position-rules-v1), exactly as before.
 *
 * The sequence (EX-06). At each CHECKPOINT (a target other than the last, once its rung has exited), a fresh CONTINUATION REVIEW, stored with its inputs:
 *   THESIS_INTACT  the price is not at or beyond the thesis invalidation level the candidate recorded (NOT_RECORDED when there is none: an option, or a source without one)
 *   TIME_LEFT      at least `minMinutesLeft` minutes remain to the position's holding deadline (NOT_RECORDED when the policy sets no minimum or the position has no deadline)
 * A check without its input is NOT_RECORDED: shown, and neither passes nor fails the review. The review PASSES when no check failed.
 *   PASS  -> onReviewPass: NONE (the fixed rules only), BREAKEVEN (stop to the average entry) or LOCK_R (stop to the entry plus `lockR` initial risks, 0 < lockR <= 1), each only TIGHTER than the
 *            stop in force and validated by the mandatory stop-loss rule against the current price (a refused move is recorded, never forced). The next target is the next checkpoint.
 *   FAIL  -> onReviewFail: HOLD_UNDER_RULES (the fixed rules continue) or EXIT_REMAINING (the remaining quantity exits, reason REVIEW_EXIT).
 * Continuous thesis monitoring (step 36) -> onInvalidation: ALERT_ONLY (one alert, as before) or EXIT_REMAINING (reason THESIS_INVALIDATED). The holding deadline and the stop stay the fixed rules'.
 * Nothing here can widen a stop, add quantity, re-enter or extend a deadline: the closed action set has no such action.
 */
export const MANAGEMENT_POLICY_VERSION = "management-policy-v1";
export const ON_REVIEW_PASS = ["NONE", "BREAKEVEN", "LOCK_R"] as const;
export const ON_REVIEW_FAIL = ["HOLD_UNDER_RULES", "EXIT_REMAINING"] as const;
export const ON_INVALIDATION = ["ALERT_ONLY", "EXIT_REMAINING"] as const;
export type OnReviewPass = (typeof ON_REVIEW_PASS)[number]; export type OnReviewFail = (typeof ON_REVIEW_FAIL)[number]; export type OnInvalidation = (typeof ON_INVALIDATION)[number];
export const CONTINUATION_REVIEW = "CONTINUATION_REVIEW";
export const REVIEW_EXIT = "REVIEW_EXIT";
export const THESIS_EXIT = "THESIS_INVALIDATED";

export interface ManagementRules { onReviewPass: OnReviewPass; lockR: string | null; onReviewFail: OnReviewFail; onInvalidation: OnInvalidation; minMinutesLeft: number | null }
export interface ManagementPolicy extends ManagementRules { version: number; approvedBy: string; approvedAt: string; note: string }
const LOCK_R = /^(0\.\d{1,2}|1(\.0{1,2})?)$/;

/** A policy body is valid only when every field is stated from its closed set (LOCK_R needs its lockR, 0.01-1; the others take none). Nothing is filled in. */
export function validateManagementRules(v: unknown): { ok: true; rules: ManagementRules } | { ok: false; problems: string[] } {
  if (!v || typeof v !== "object" || Array.isArray(v)) return { ok: false, problems: ["rules: an object"] };
  const o = v as Record<string, unknown>, p: string[] = [], allowed = ["onReviewPass", "lockR", "onReviewFail", "onInvalidation", "minMinutesLeft"];
  for (const k of Object.keys(o)) if (!allowed.includes(k)) p.push(`rules.${k}: not a field`);
  if (!(ON_REVIEW_PASS as readonly unknown[]).includes(o["onReviewPass"])) p.push(`rules.onReviewPass: one of ${ON_REVIEW_PASS.join(", ")}`);
  if (!(ON_REVIEW_FAIL as readonly unknown[]).includes(o["onReviewFail"])) p.push(`rules.onReviewFail: one of ${ON_REVIEW_FAIL.join(", ")}`);
  if (!(ON_INVALIDATION as readonly unknown[]).includes(o["onInvalidation"])) p.push(`rules.onInvalidation: one of ${ON_INVALIDATION.join(", ")}`);
  const lr = o["lockR"] ?? null;
  if (o["onReviewPass"] === "LOCK_R") { if (typeof lr !== "string" || !LOCK_R.test(lr) || !(Number(lr) > 0)) p.push("rules.lockR: a decimal string above 0 and at most 1 (initial risks locked in) for LOCK_R"); }
  else if (lr !== null) p.push("rules.lockR: only with onReviewPass LOCK_R");
  const mm = o["minMinutesLeft"] ?? null;
  if (mm !== null && (typeof mm !== "number" || !Number.isInteger(mm) || mm < 1 || mm > 1440)) p.push("rules.minMinutesLeft: whole minutes 1-1440, or null for no minimum");
  return p.length ? { ok: false, problems: p } : { ok: true, rules: { onReviewPass: o["onReviewPass"] as OnReviewPass, lockR: (lr as string | null), onReviewFail: o["onReviewFail"] as OnReviewFail, onInvalidation: o["onInvalidation"] as OnInvalidation, minMinutesLeft: mm as number | null } };
}

export type CheckResult = { name: "THESIS_INTACT" | "TIME_LEFT"; result: "PASS" | "FAIL" | "NOT_RECORDED"; detail: string };
export type ReviewAction = { kind: "NONE"; detail: string } | { kind: "MOVE_STOP"; stop: Dec; reason: "BREAKEVEN" | "LOCK_R"; detail: string } | { kind: "STOP_MOVE_REFUSED"; proposed: Dec; reason: string } | { kind: "EXIT_REMAINING"; detail: string };
export interface ContinuationReview { version: typeof MANAGEMENT_POLICY_VERSION; checkpoint: number; checks: CheckResult[]; result: "PASS" | "FAIL"; action: ReviewAction }

/** The continuation review at checkpoint `checkpoint` (a target index), and the action the policy permits for its result. */
export function continuationReview(i: { side: "BUY" | "SELL"; avgEntry: Dec; initialStop: Dec; stop: Dec; price: Dec; checkpoint: number; invalidation: unknown; holdUntil: string | null; now: Date }, policy: ManagementRules, r: Pick<PositionRules, "instrumentKind" | "stopBasis">): ContinuationReview {
  const checks: CheckResult[] = [], buy = i.side === "BUY";
  if (r.instrumentKind === "option") checks.push({ name: "THESIS_INTACT", result: "NOT_RECORDED", detail: "an option position: the level is on the underlying, the price here is the premium" });
  else if (invalidationLevel(i.invalidation) === null) checks.push({ name: "THESIS_INTACT", result: "NOT_RECORDED", detail: "no thesis invalidation level was recorded" });
  else { const hit = invalidationBreach(i.invalidation, i.price); checks.push(hit ? { name: "THESIS_INTACT", result: "FAIL", detail: `price ${str(i.price, 4)} is ${hit.breachWhen === "BELOW" ? "at or below" : "at or above"} the invalidation level ${hit.price}` } : { name: "THESIS_INTACT", result: "PASS", detail: `price ${str(i.price, 4)} is on the thesis side of the invalidation level` }); }
  if (policy.minMinutesLeft === null) checks.push({ name: "TIME_LEFT", result: "NOT_RECORDED", detail: "the policy sets no minimum time left" });
  else if (i.holdUntil === null) checks.push({ name: "TIME_LEFT", result: "NOT_RECORDED", detail: "the position has no holding deadline" });
  else { const left = Math.floor((Date.parse(i.holdUntil) - i.now.getTime()) / 60_000); checks.push(left >= policy.minMinutesLeft ? { name: "TIME_LEFT", result: "PASS", detail: `${left} minutes to the holding deadline (at least ${policy.minMinutesLeft})` } : { name: "TIME_LEFT", result: "FAIL", detail: `${Math.max(left, 0)} minutes to the holding deadline, fewer than ${policy.minMinutesLeft}` }); }
  const result = checks.some((c) => c.result === "FAIL") ? "FAIL" : "PASS";
  let action: ReviewAction;
  if (result === "FAIL") action = policy.onReviewFail === "EXIT_REMAINING" ? { kind: "EXIT_REMAINING", detail: "the review failed: the policy exits what remains" } : { kind: "NONE", detail: "the review failed: the policy keeps the fixed rules" };
  else if (policy.onReviewPass === "NONE") action = { kind: "NONE", detail: "the review passed: the policy keeps the fixed rules" };
  else {
    const risk = abs(i.avgEntry - i.initialStop), lock = policy.onReviewPass === "LOCK_R" ? mul(risk, dec(policy.lockR ?? "0"), buy ? "down" : "up") : dec("0");
    const proposed = buy ? i.avgEntry + lock : i.avgEntry - lock, tighter = buy ? proposed > i.stop : proposed < i.stop, safeSide = buy ? proposed < i.price : proposed > i.price;
    if (!tighter) action = { kind: "NONE", detail: `the review passed: the stop ${str(i.stop, 4)} is already at or beyond ${str(proposed, 4)}` };
    else if (!safeSide) action = { kind: "STOP_MOVE_REFUSED", proposed, reason: "NOT_ON_THE_SAFE_SIDE_OF_THE_PRICE" };
    else { const v = validateStopLoss({ instrumentType: r.instrumentKind, side: buy ? "buy" : "sell", stopLoss: str(proposed, 4), entryPrice: str(i.price, 4), levelBasis: r.stopBasis }); action = v.result === "VALID" ? { kind: "MOVE_STOP", stop: proposed, reason: policy.onReviewPass, detail: `the review passed: stop ${str(i.stop, 4)} -> ${str(proposed, 4)} (${policy.onReviewPass === "LOCK_R" ? `${policy.lockR}R locked` : "breakeven"})` } : { kind: "STOP_MOVE_REFUSED", proposed, reason: `${v.result}${v.reasonCode ? `:${v.reasonCode}` : ""}` }; }
  }
  return { version: MANAGEMENT_POLICY_VERSION, checkpoint: i.checkpoint, checks, result, action };
}
/** For a screen: what a version permits, in the fixed words. */
export function describeManagementRules(p: ManagementRules | null): { version: typeof MANAGEMENT_POLICY_VERSION; status: "CONFIGURED" | "FIXED_RULES_ONLY"; rules: ManagementRules | null } {
  return { version: MANAGEMENT_POLICY_VERSION, status: p ? "CONFIGURED" : "FIXED_RULES_ONLY", rules: p ? { onReviewPass: p.onReviewPass, lockR: p.lockR, onReviewFail: p.onReviewFail, onInvalidation: p.onInvalidation, minMinutesLeft: p.minMinutesLeft } : null };
}
