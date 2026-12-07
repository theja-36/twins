import type { SetupClass } from "./setups";

/**
 * Phase 7 step 9: the STRATEGY-FAMILY REGISTRY for scans. Every setup class the detector can produce belongs to exactly one family, and a family says, in words, what its thesis is, what voids it, which evidence
 * it needs and which evidence contradicts it. The scan records the family of every candidate and skips the families the operator has switched off (TWINS_OPPORTUNITY_FAMILIES).
 * RULE: a family is a DESCRIPTION of rule-based setups. None is calibrated or backtested, so none carries a win rate or a confidence; registering a family grants nothing.
 */
export const STRATEGY_FAMILY_REGISTRY_VERSION = "strategy-families-v1";
export const STRATEGY_FAMILY_IDS = ["TREND_BREAKOUT", "TREND_PULLBACK", "MEAN_REVERSION", "MOMENTUM"] as const;
export type StrategyFamilyId = (typeof STRATEGY_FAMILY_IDS)[number];
export interface StrategyFamily {
  id: StrategyFamilyId; label: string; setupClasses: readonly SetupClass[]; thesis: string; invalidation: string;
  /** Rank factor codes that SUPPORT this family's thesis when present. */
  supportedBy: readonly string[];
  /** Rank factor codes that CONTRADICT it. */
  contradictedBy: readonly string[];
  calibrated: false; backtested: false;
}
export const STRATEGY_FAMILIES: readonly StrategyFamily[] = [
  { id: "TREND_BREAKOUT", label: "Trend breakout", setupClasses: ["BREAKOUT_LONG", "BREAKDOWN_SHORT"], thesis: "a close beyond the prior range starts a move in that direction",
    invalidation: "a close back through the protective stop", supportedBy: ["HTF_ALIGNED", "REGIME_ALIGNED", "VOLUME_CONFIRMED", "SETUPS_AGREE"], contradictedBy: ["HTF_OPPOSED", "REGIME_OPPOSED", "VOLATILITY_EXTREME", "EVENT_RISK_HIGH"], calibrated: false, backtested: false },
  { id: "TREND_PULLBACK", label: "Trend pullback", setupClasses: ["PULLBACK_LONG"], thesis: "in an up-trend, a dip to the fast average that turns up again resumes the trend",
    invalidation: "a close below the protective stop", supportedBy: ["HTF_ALIGNED", "REGIME_ALIGNED", "SETUPS_AGREE"], contradictedBy: ["HTF_OPPOSED", "REGIME_OPPOSED", "VOLATILITY_EXTREME", "EVENT_RISK_HIGH"], calibrated: false, backtested: false },
  { id: "MEAN_REVERSION", label: "Reversal at a swing extreme", setupClasses: ["REVERSAL_LONG", "REVERSAL_SHORT"], thesis: "a rejection pattern at a recent swing extreme, with RSI stretched, turns price back",
    invalidation: "a break beyond the swing extreme and the pattern bar", supportedBy: ["REGIME_NEUTRAL", "HTF_NEUTRAL", "SETUPS_AGREE"], contradictedBy: ["REGIME_OPPOSED", "VOLATILITY_EXTREME", "EVENT_RISK_HIGH"], calibrated: false, backtested: false },
  { id: "MOMENTUM", label: "Momentum continuation", setupClasses: ["MOMENTUM_LONG", "MOMENTUM_SHORT"], thesis: "a stacked trend with RSI in the trending band and a five-bar change of at least one ATR keeps going",
    invalidation: "a close through the momentum stop", supportedBy: ["HTF_ALIGNED", "REGIME_ALIGNED", "VOLUME_CONFIRMED", "SETUPS_AGREE"], contradictedBy: ["HTF_OPPOSED", "REGIME_OPPOSED", "VOLATILITY_EXTREME", "EVENT_RISK_HIGH"], calibrated: false, backtested: false },
];
const BY_SETUP = new Map<SetupClass, StrategyFamily>(STRATEGY_FAMILIES.flatMap((f) => f.setupClasses.map((s) => [s, f] as const)));
/** The family of a setup class. Every class has exactly one (a unit test holds the registry to the detector's classes). */
export function familyOf(setup: SetupClass): StrategyFamily {
  const f = BY_SETUP.get(setup);
  if (!f) throw new Error(`setup class ${setup} has no strategy family`);
  return f;
}
export const isStrategyFamilyId = (v: string): v is StrategyFamilyId => (STRATEGY_FAMILY_IDS as readonly string[]).includes(v);
/** What the scan records about a candidate's family: its id, label and registry version, never a performance figure. */
export const familyEvidence = (f: StrategyFamily) => ({ kind: "strategy_family" as const, registry: STRATEGY_FAMILY_REGISTRY_VERSION, family: f.id, label: f.label, thesis: f.thesis, invalidation: f.invalidation, calibrated: false as const, backtested: false as const });
