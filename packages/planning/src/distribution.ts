/**
 * DISTRIBUTION (decision D27, 19 November 2026). PURE. Decides whether ONE opportunity candidate reaches ONE trader. Runs inside the evaluation cycle BEFORE a candidate is sized for the trader's
 * account: a candidate that is withheld is never evaluated, decided or offered to that trader; a candidate that is distributed is then sized and decided with the TRADER'S OWN capital, risk policy
 * and halts, and still needs the trader's own approval. Distribution never creates an order and never approves anything.
 *
 * The administrator's per-trader policy (trader_policies, written only through an audited database door):
 *   signalsEnabled       false: the trader receives nothing.
 *   sources              null: both origins; otherwise only TELEGRAM and/or INDEPENDENT.
 *   underlyings          null: every underlying; otherwise only those listed.
 *   paperAllowed         false: nothing is offered (paper is the only execution mode, so an opportunity the trader cannot act on is not sent).
 *   maxRiskPct, maxDailyLoss, maxLots   ceilings on the trader's OWN risk policy: while the trader's policy is looser than a ceiling, nothing is offered (fail closed) until the trader tightens it.
 *   maxCapital           (D39) a ceiling on the trader's OWN declared total capital: while it is above the ceiling, nothing is offered until the trader lowers it. Sizing always uses the trader's own figure.
 * A trader with NO policy gets the platform default (`TWINS_DISTRIBUTION_DEFAULT`): "all" (the behaviour before D27: every active account is evaluated) or "none" (nothing until an administrator sets a policy).
 */
export const DISTRIBUTION_VERSION = "distribution-v1";
export type DistributionDefault = "all" | "none";
export interface TraderPolicy { userId: string; version: number | null; signalsEnabled: boolean | null; sources: readonly string[] | null; underlyings: readonly string[] | null; maxRiskPct: number | null; maxDailyLoss: number | null; maxLots: number | null; paperAllowed: boolean | null; maxCapital?: number | null }
export interface DistributionCandidate { source: string; underlying: string }
/** The trader's own effective risk policy, as numbers (null: none in force). */
export interface OwnPolicyFigures { riskPercent: number; maxDailyLoss: number; maxLots: number; /** the trader's own declared total capital, when a capital profile exists */ capital?: number | null }
export type DistributionReason = "trader_not_active" | "default_all" | "default_none" | "policy_allows" | "signals_disabled" | "source_not_allowed" | "underlying_not_allowed" | "paper_not_allowed" | "risk_policy_above_trader_ceiling" | "capital_above_trader_ceiling" | "admin_rejected";
export interface DistributionDecision { outcome: "DISTRIBUTED" | "WITHHELD"; reason: DistributionReason; policyVersion: number | null }

export function loadDistributionDefault(env: Record<string, string | undefined> = process.env): DistributionDefault {
  const v = env["TWINS_DISTRIBUTION_DEFAULT"];
  if (v === undefined || v === "") return "all";
  if (v !== "all" && v !== "none") throw new Error('TWINS_DISTRIBUTION_DEFAULT must be exactly "all" or "none"');
  return v;
}

/**
 * GR-05 (migration 0091, Phase 8 step 10): the ADMINISTRATOR'S APPROVAL before distribution. It runs before the per-trader policy and can only hold a candidate back, never push one through:
 *   "required"  a candidate reaches NO trader until an active administrator has APPROVED it; a REJECTED candidate is withheld from every trader (reason admin_rejected); a candidate with no review
 *               is not distributed yet and nothing is recorded, so a later approval still reaches every trader whose own policy allows it. If the reviews cannot be read, nothing is distributed
 *               this cycle (fail closed).
 *   "off"       distribution by policy alone (the behaviour before step 10).
 * `TWINS_DISTRIBUTION_ADMIN_APPROVAL`; the default is "required", the requirement as written. OWNER TO CONFIRM (O10).
 */
export type AdminApprovalMode = "required" | "off";
export function loadAdminApprovalMode(env: Record<string, string | undefined> = process.env): AdminApprovalMode {
  const v = env["TWINS_DISTRIBUTION_ADMIN_APPROVAL"];
  if (v === undefined || v === "") return "required";
  if (v !== "required" && v !== "off") throw new Error('TWINS_DISTRIBUTION_ADMIN_APPROVAL must be exactly "required" or "off"');
  return v;
}
/** PURE. What the gate does with one candidate: PASS to the per-trader policy, HOLD (not distributed yet, nothing recorded) or REJECT (withheld from every trader). */
export function adminGate(mode: AdminApprovalMode, verdict: "APPROVED" | "REJECTED" | null | "UNREADABLE"): "PASS" | "HOLD" | "REJECT" {
  if (mode === "off") return "PASS";
  return verdict === "APPROVED" ? "PASS" : verdict === "REJECTED" ? "REJECT" : "HOLD";
}

export function distributionDecision(policy: TraderPolicy | undefined, c: DistributionCandidate, own: OwnPolicyFigures | null, dflt: DistributionDefault): DistributionDecision {
  if (!policy || policy.version === null) return dflt === "all" ? { outcome: "DISTRIBUTED", reason: "default_all", policyVersion: null } : { outcome: "WITHHELD", reason: "default_none", policyVersion: null };
  const v = policy.version, held = (reason: DistributionReason): DistributionDecision => ({ outcome: "WITHHELD", reason, policyVersion: v });
  if (policy.signalsEnabled !== true) return held("signals_disabled");
  if (policy.paperAllowed !== true) return held("paper_not_allowed");
  if (policy.sources !== null && !policy.sources.includes(c.source)) return held("source_not_allowed");
  if (policy.underlyings !== null && !policy.underlyings.includes(c.underlying)) return held("underlying_not_allowed");
  if (own) {
    const over = (mine: number, ceiling: number | null): boolean => ceiling !== null && Number.isFinite(mine) && mine > ceiling;
    if (over(own.riskPercent, policy.maxRiskPct) || over(own.maxDailyLoss, policy.maxDailyLoss) || over(own.maxLots, policy.maxLots)) return held("risk_policy_above_trader_ceiling");
    if (own.capital !== undefined && own.capital !== null && over(own.capital, policy.maxCapital ?? null)) return held("capital_above_trader_ceiling");
  }
  return { outcome: "DISTRIBUTED", reason: "policy_allows", policyVersion: v };
}
