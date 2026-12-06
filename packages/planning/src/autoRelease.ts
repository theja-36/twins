/**
 * AUTOMATIC RELEASE at the administrator's review gate. PURE.
 *
 * OWNER DECISION, 5 Dec 2026 (explicit; authorises this financial-behaviour change): "Signals the system filters with a success score above 75 must go to traders automatically. The admin does not
 * need to approve each one." The platform default is therefore ON at 75: a candidate with no review whose score is 75 OR MORE passes the gate on every pipeline tick, with no administrator step.
 *
 * THE COMPARISON (exact): `score >= threshold`, inclusive. The score has two decimals (confidence-strength-v1 rounds to 0.01), the threshold is a whole number: 75.00 is released, 74.99 and 74.9
 * are held back. A score that is not a finite number is never released.
 *
 * THE SCORE ("success score" in the owner's words): the candidate's confidence STRENGTH, 0-100, model confidence-strength-v1 (packages/confidence). It is built from explainable research
 * components and capped when evidence is missing, stale or fixture-backed. It is NOT a probability of winning: no calibration run on real outcomes exists, so it is labelled a strength everywhere.
 * (If a calibration run ever reaches CALIBRATED, `successScoreOf` reports the calibrated probability BESIDE the strength; the gate keeps comparing the strength until the owner decides otherwise.)
 *
 * Below the threshold a candidate is NOT sent: it stays in the administrator's queue as "held back (score x < 75)", where a manual review can still release it ("Release anyway"). The owner can
 * change the threshold (or turn the rule off) through the versioned rule (distribution_auto_release_policies); with no rule row the platform default applies.
 *
 * EVERY OTHER GATE STAYS. The release only passes the review gate. A candidate is held back, whatever its score, when: the runtime safety state refuses new work (the kill switch, intake off, or an
 * unreadable state); it has expired; it rests on FIXTURE data; its stop-loss is structurally invalid; its research is halted or neither SUPPORTIVE nor NEUTRAL. After the gate each trader's own
 * policy (signals, sources, underlyings, paper permission, ceilings) can only withhold it, and the trader's own risk checks, halts, kill switch, sizing and approval (or their own auto-execution
 * rule) still apply. A person's review always wins: a REJECTED candidate is never released.
 */
export const AUTO_RELEASE_DEFAULT_MIN_SCORE = 75;
export const AUTO_RELEASE_SCREEN_VERSION = "auto-release-screen-v2";
export type AutoReleaseRuleSource = "OWNER_POLICY" | "PLATFORM_DEFAULT";
export interface EffectiveAutoReleaseRule { source: AutoReleaseRuleSource; version: number | null; enabled: boolean; minScore: number }
/** The rule in force: the owner's latest version, or (no version at all) the platform default, enabled at 75. */
export function effectiveAutoReleaseRule(row: { version: number; enabled: boolean; minStrength: number } | null): EffectiveAutoReleaseRule {
  return row ? { source: "OWNER_POLICY", version: row.version, enabled: row.enabled, minScore: row.minStrength } : { source: "PLATFORM_DEFAULT", version: null, enabled: true, minScore: AUTO_RELEASE_DEFAULT_MIN_SCORE };
}
/** Inclusive: 75 or more. */
export const meetsReleaseThreshold = (score: number, minScore: number): boolean => Number.isFinite(score) && score >= minScore;

export type ReleaseScreenOutcome = "RELEASED" | "HELD_BELOW_THRESHOLD" | "HELD_RESEARCH" | "HELD_FIXTURE_DATA" | "HELD_INVALID_STOP" | "HELD_EXPIRED" | "HELD_SAFETY";
export interface ReleaseScreenInput {
  score: number; minScore: number; assessment: string | null; halted: boolean; fixtureBacked: boolean; safetyRefused: boolean;
  candidate: { side: "BUY" | "SELL"; entryLow: number | null; entryHigh: number | null; stopLoss: number | null; dataSource: string; expiresAt: Date }; now: Date;
}
const fmt = (n: number): string => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0$/, ""));
/** The administrator's label for a candidate held below the threshold, e.g. "held back (score 74.9 < 75)". */
export const heldBackLabel = (score: number, minScore: number): string => `held back (score ${fmt(score)} < ${minScore})`;
/** STRUCTURE only (the mandatory evidence-based stop-loss validation runs later, in each trader's qualification): present, positive, and on the losing side of every permitted entry. */
export function releaseStopProblem(c: ReleaseScreenInput["candidate"]): string | null {
  const s = c.stopLoss;
  if (s === null || !Number.isFinite(s) || s <= 0) return "no positive stop-loss";
  const entries = [c.entryLow, c.entryHigh].filter((e): e is number => e !== null);
  if (entries.some((e) => !Number.isFinite(e) || e <= 0)) return "an entry price is not positive";
  if (c.side === "BUY" && entries.some((e) => s >= e)) return "a long needs the stop below every entry";
  if (c.side === "SELL" && entries.some((e) => s <= e)) return "a short needs the stop above every entry";
  return null;
}
/** The gate's decision for ONE candidate with no review under an ENABLED rule. The first failing check wins; the score is compared last. */
export function screenForRelease(i: ReleaseScreenInput): { outcome: ReleaseScreenOutcome; reason: string } {
  if (i.safetyRefused) return { outcome: "HELD_SAFETY", reason: "the runtime safety state refuses new work (kill switch, intake off or unreadable)" };
  if (i.candidate.expiresAt.getTime() <= i.now.getTime()) return { outcome: "HELD_EXPIRED", reason: "the candidate has expired" };
  if (i.candidate.dataSource === "FIXTURE" || i.fixtureBacked) return { outcome: "HELD_FIXTURE_DATA", reason: "fixture data never reaches traders automatically" };
  const stop = releaseStopProblem(i.candidate);
  if (stop) return { outcome: "HELD_INVALID_STOP", reason: `stop-loss: ${stop}` };
  if (i.halted) return { outcome: "HELD_RESEARCH", reason: "the research is halted or missing" };
  if (i.assessment !== "RESEARCH_SUPPORTIVE" && i.assessment !== "RESEARCH_NEUTRAL") return { outcome: "HELD_RESEARCH", reason: `the research is ${i.assessment ?? "missing"}, not supportive or neutral` };
  if (!meetsReleaseThreshold(i.score, i.minScore)) return { outcome: "HELD_BELOW_THRESHOLD", reason: heldBackLabel(i.score, i.minScore) };
  return { outcome: "RELEASED", reason: `score ${fmt(i.score)} >= ${i.minScore}` };
}

/**
 * ONE number per candidate, labelled honestly. `value` is the strength (0-100) the gate compares; `kind` says what it is. `winProbability` is a calibrated probability (0-1) only when a calibration run
 * is CALIBRATED, otherwise null; it is never substituted for the strength silently.
 */
export interface SuccessScore { value: number; scale: "0-100"; kind: "STRENGTH_UNCALIBRATED" | "STRENGTH_CALIBRATED"; model: string; winProbability: number | null; label: string }
export function successScoreOf(score: number, model: string, calibration: { status: "UNCALIBRATED" | "CALIBRATING" | "CALIBRATED"; probability: number | null } | null = null): SuccessScore {
  const calibrated = calibration?.status === "CALIBRATED" && calibration.probability !== null && Number.isFinite(calibration.probability);
  const p = calibrated ? (calibration?.probability ?? null) : null;
  return { value: score, scale: "0-100", kind: calibrated ? "STRENGTH_CALIBRATED" : "STRENGTH_UNCALIBRATED", model, winProbability: p,
    label: calibrated ? `Strength ${fmt(score)}/100; calibrated win probability ${fmt(Math.round((p ?? 0) * 1000) / 10)}%` : `Strength ${fmt(score)}/100 (not a win probability; not yet calibrated on real outcomes)` };
}
