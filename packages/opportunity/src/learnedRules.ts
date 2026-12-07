import type { RankDetail } from "./rank";
import type { SetupClass, SetupSignal } from "./setups";

/**
 * LEARNED RULES in the scanner (5 Dec 2026, `learned-rule-features-v1`). The ONE shared vocabulary of the features a learned rule may name, computed the same way for a decoded HISTORICAL call
 * (packages/quant signalLearning) and for a setup the scanner finds on CURRENT market data, and the matching of a setup against the VALIDATED rules of the ACTIVE rule set.
 *
 *   direction    BULLISH / BEARISH on the underlying: an equity or index BUY and an option BUY of a CE are bullish; an equity SELL and an option BUY of a PE are bearish (an option SELL is UNKNOWN:
 *                it may open or close, see the outcome evaluator's SELL_INTENT_UNRESOLVED)
 *   entryStyle   breakout (enter as the price moves through a level in the trade's direction), pullback (enter on a move against it), level (at / near / range), market, unspecified
 *   timeOfDay    the IST session bucket of the moment the call became known: PRE_MARKET, OPENING (09:15-10:30), MIDDAY, CLOSING (14:00-15:30), AFTER_HOURS
 *   rewardRisk   the first target's reward:risk: LT_1, 1_2, 2_3, GTE_3 (INVALID / UNKNOWN when it cannot be read)
 *   underlying   the underlying symbol, upper case
 * PURE and deterministic. A rule NEVER places, sizes or approves anything: a matching setup becomes an ordinary INDEPENDENT research candidate, with the rule named as evidence, and goes through
 * the same research, stop-loss validation, risk and release gates as every other candidate. Only VALIDATED rules (minimum samples, walk-forward consistency, chronological holdout) of the set an
 * administrator ACTIVATED are ever passed here; with no active set the scanner behaves exactly as before.
 */
export const LEARNED_RULE_FEATURES_VERSION = "learned-rule-features-v1";
export const RULE_FEATURES = ["direction", "entryStyle", "timeOfDay", "rewardRisk", "underlying"] as const;
export type RuleFeature = (typeof RULE_FEATURES)[number];
export type RuleFeatures = Record<RuleFeature, string>;
export type LearnedRulesMode = "off" | "boost" | "require";
export const LEARNED_RULE_POINTS = 15;
const IST_MIN = 330;
const fin = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export function timeOfDayIst(at: Date): string {
  const m = Math.floor(((at.getTime() + IST_MIN * 60_000) % 86_400_000 + 86_400_000) % 86_400_000 / 60_000);
  return m < 555 ? "PRE_MARKET" : m < 630 ? "OPENING" : m < 840 ? "MIDDAY" : m < 930 ? "CLOSING" : "AFTER_HOURS";
}
export function rewardRiskBucketOf(entry: number | null, stop: number | null, t1: number | null, bullishLevels: boolean | null): string {
  if (entry === null || stop === null || t1 === null || bullishLevels === null || !fin(entry) || !fin(stop) || !fin(t1) || entry <= 0 || stop <= 0 || t1 <= 0) return "UNKNOWN";
  if (bullishLevels ? !(stop < entry && t1 > entry) : !(stop > entry && t1 < entry)) return "INVALID";
  const rr = Math.abs(t1 - entry) / Math.abs(entry - stop);
  return rr < 1 ? "LT_1" : rr < 2 ? "1_2" : rr < 3 ? "2_3" : "GTE_3";
}
/** The entry style of a stated entry: `levelsRise` is true when the stated levels profit from a RISE (an equity BUY, any option BUY: the premium), false for an equity SELL. */
export function entryStyleOf(entryType: string | null | undefined, levelsRise: boolean | null): string {
  if (entryType === "market") return "market";
  if (entryType === "at" || entryType === "near" || entryType === "range") return "level";
  if ((entryType === "above" || entryType === "below") && levelsRise !== null) return (entryType === "above") === levelsRise ? "breakout" : "pullback";
  return "unspecified";
}
const SETUP_STYLE: Record<SetupClass, string> = { BREAKOUT_LONG: "breakout", BREAKDOWN_SHORT: "breakout", MOMENTUM_LONG: "breakout", MOMENTUM_SHORT: "breakout", PULLBACK_LONG: "pullback", REVERSAL_LONG: "pullback", REVERSAL_SHORT: "pullback" };
/** The features of a setup the scanner found now (levels on the underlying itself). */
export function setupFeatures(underlying: string, s: Pick<SetupSignal, "setup" | "side" | "entry" | "stop" | "targets">, now: Date): RuleFeatures {
  const bullish = s.side === "BUY";
  return { direction: bullish ? "BULLISH" : "BEARISH", entryStyle: SETUP_STYLE[s.setup], timeOfDay: timeOfDayIst(now), rewardRisk: rewardRiskBucketOf(s.entry, s.stop, s.targets[0] ?? null, bullish), underlying: underlying.toUpperCase() };
}

export interface LearnedRuleView { ruleKey: string; conditions: Partial<RuleFeatures>; holdout: { trades?: number; winRate?: number | null; expectancyR?: number | null } & Record<string, unknown>; train?: Record<string, unknown> }
export interface ActiveLearnedRules { ruleSetId: string; version: number; algorithmVersion: string; rules: readonly LearnedRuleView[] }
export const ruleKeyOf = (conditions: Partial<RuleFeatures>): string => RULE_FEATURES.filter((f) => conditions[f] !== undefined).map((f) => `${f}=${conditions[f] as string}`).join("&");
/** Exact match only: every condition of the rule must equal the setup's feature (an UNKNOWN feature never matches). */
export function matchesRule(f: RuleFeatures, r: Pick<LearnedRuleView, "conditions">): boolean {
  const keys = Object.keys(r.conditions) as RuleFeature[];
  return keys.length > 0 && keys.every((k) => RULE_FEATURES.includes(k) && r.conditions[k] === f[k] && f[k] !== "UNKNOWN" && f[k] !== "INVALID");
}
export function matchingRules(f: RuleFeatures, set: ActiveLearnedRules | null): LearnedRuleView[] {
  return set ? set.rules.filter((r) => matchesRule(f, r)) : [];
}
/** The evidence a matching setup carries into its candidate (what the history showed, out of sample). */
export function learnedRuleEvidence(f: RuleFeatures, set: ActiveLearnedRules, matched: readonly LearnedRuleView[]): Record<string, unknown> {
  return {
    kind: "learned_rule", featuresVersion: LEARNED_RULE_FEATURES_VERSION, ruleSetId: set.ruleSetId, ruleSetVersion: set.version, algorithm: set.algorithmVersion, features: f,
    rules: matched.slice(0, 5).map((r) => ({ ruleKey: r.ruleKey, conditions: r.conditions, holdout: { trades: r.holdout.trades ?? null, winRate: r.holdout.winRate ?? null, expectancyR: r.holdout.expectancyR ?? null } })),
    note: "historical association learned from evaluated channel calls and confirmed on a later, held-out period; it is evidence for research, not a prediction and not an approval",
  };
}
export function loadLearnedRulesMode(env: Record<string, string | undefined> = process.env): LearnedRulesMode {
  const v = env["TWINS_OPPORTUNITY_LEARNED_RULES"];
  if (v === undefined || v === "") return "boost";
  if (v === "off" || v === "boost" || v === "require") return v;
  throw new Error("TWINS_OPPORTUNITY_LEARNED_RULES must be off, boost or require");
}

/** The rank with the learned-rule factor added (a fixed number of points, never a probability). */
export function withLearnedRule(d: RankDetail, matched: readonly LearnedRuleView[], version: number): RankDetail {
  const factors = [...d.factors, { code: "LEARNED_RULE", points: LEARNED_RULE_POINTS, note: `matches ${matched.length} validated learned rule(s) of rule set v${version}: ${matched.slice(0, 3).map((r) => r.ruleKey).join("; ")}` }];
  return { ...d, factors, score: Math.max(0, Math.min(100, Math.round(factors.reduce((a, x) => a + x.points, 0) * 100) / 100)) };
}
