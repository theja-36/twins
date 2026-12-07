/**
 * STRATEGY RESEARCH LIFECYCLE. A strategy moves only along these edges. Two edges are reserved:
 *   VALIDATION_PENDING -> VALIDATED happens ONLY from a PASS validation report on the strategy's CURRENT version (the system records it; a person cannot assert it);
 *   VALIDATED -> APPROVED_FOR_PAPER happens ONLY by a person's explicit action, and only while that PASS report is for the current version.
 * A new version always returns the strategy to RESEARCH: evidence belongs to the exact version that produced it. Nothing here touches live trading; APPROVED_FOR_PAPER means "may be offered as a
 * paper opportunity", and every such opportunity still passes the deterministic risk engine and human approval.
 */
export const STRATEGY_STATES = ["RESEARCH", "CANDIDATE", "VALIDATION_PENDING", "VALIDATED", "REJECTED", "APPROVED_FOR_PAPER", "SUSPENDED", "RETIRED"] as const;
export type StrategyState = (typeof STRATEGY_STATES)[number];
export type Actor = "USER" | "SYSTEM";
const EDGES: Record<StrategyState, Partial<Record<StrategyState, Actor[]>>> = {
  RESEARCH: { CANDIDATE: ["USER"], RETIRED: ["USER"] },
  CANDIDATE: { VALIDATION_PENDING: ["USER"], RESEARCH: ["USER", "SYSTEM"], RETIRED: ["USER"] },
  VALIDATION_PENDING: { VALIDATED: ["SYSTEM"], REJECTED: ["SYSTEM", "USER"], CANDIDATE: ["SYSTEM", "USER"], RESEARCH: ["SYSTEM"], RETIRED: ["USER"] },
  VALIDATED: { APPROVED_FOR_PAPER: ["USER"], SUSPENDED: ["USER"], REJECTED: ["USER"], RESEARCH: ["SYSTEM"], RETIRED: ["USER"] }, // SUSPENDED (R5): a person accepts a degradation proposal for a strategy that already feeds paper opportunities
  REJECTED: { RESEARCH: ["USER", "SYSTEM"], RETIRED: ["USER"] },
  APPROVED_FOR_PAPER: { SUSPENDED: ["USER", "SYSTEM"], RESEARCH: ["SYSTEM"], RETIRED: ["USER"] },
  SUSPENDED: { APPROVED_FOR_PAPER: ["USER"], RESEARCH: ["SYSTEM"], RETIRED: ["USER"] },
  RETIRED: {},
};
export interface TransitionFacts { hasVersion: boolean; /** a PASS validation report exists for the strategy's CURRENT version */ passReportForCurrentVersion: boolean }
/** null = allowed; otherwise the refusal code. */
export function transitionProblem(from: StrategyState, to: StrategyState, actor: Actor, facts: TransitionFacts): string | null {
  const who = EDGES[from][to]; if (!who) return "ILLEGAL_TRANSITION"; if (!who.includes(actor)) return actor === "USER" ? "SYSTEM_ONLY_TRANSITION" : "HUMAN_ONLY_TRANSITION";
  if ((to === "CANDIDATE" || to === "VALIDATION_PENDING") && !facts.hasVersion) return "NO_VERSION";
  if ((to === "VALIDATED" || to === "APPROVED_FOR_PAPER") && !facts.passReportForCurrentVersion) return "NO_PASSING_VALIDATION";
  return null;
}
/** What the system does with a validation verdict for a strategy that is waiting for one. */
export const stateAfterVerdict = (verdict: "PASS" | "FAIL" | "INSUFFICIENT_EVIDENCE"): StrategyState => (verdict === "PASS" ? "VALIDATED" : verdict === "FAIL" ? "REJECTED" : "CANDIDATE");
