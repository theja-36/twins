/**
 * STRATEGY VALIDATION -> OPPORTUNITY ELIGIBILITY (`quant-eligibility-v1`). PURE. Answers one question for one user and one opportunity candidate: is there a strategy version, for the rule
 * family that produced this setup, that is currently allowed to feed the PAPER-opportunity path?
 *
 *   ELIGIBLE            the strategy is VALIDATED or APPROVED_FOR_PAPER, and the definition of its CURRENT version holds a PASS validation report that is not older than the validity period.
 *   VALIDATION_EXPIRED  as above, but the PASS report is older than the validity period: the evidence has to be refreshed.
 *   RESEARCH_ONLY       the strategy is in RESEARCH, CANDIDATE or VALIDATION_PENDING (which includes every strategy whose last verdict was INSUFFICIENT_EVIDENCE).
 *   REJECTED / SUSPENDED / RETIRED   the strategy is in that state.
 *   NO_STRATEGY         the user has no strategy for this family (or the candidate does not record its setup class).
 *   NOT_APPLICABLE      the candidate did not come from the independent opportunity engine (a channel signal is the user's own instruction, gated by research, risk and approval as before).
 *
 * WHAT ELIGIBLE MEANS, AND DOES NOT: the candidate may CONTINUE to the unchanged decision path, where the independent research challenger, the deterministic capital and risk engine, the
 * mandatory stop-loss rule and a person's approval all still apply and can each still refuse it. Eligibility grants nothing by itself. Validation gates are research gates on past data, not a
 * forecast: an eligible strategy can lose money.
 *
 * Evidence follows the DEFINITION: a version whose definition is byte-identical (same SHA-256) to an earlier version of the same strategy shares that version's reports. That is what makes a
 * rollback to a previously validated definition possible without pretending that a different definition was tested.
 */
export const ELIGIBILITY_VERSION = "quant-eligibility-v1";
export type GateMode = "OFF" | "ANNOTATE" | "ENFORCE";
/** REGIME_EXCLUDED / REGIME_UNKNOWN (step 15) are decided by the live gate after eligibility: the version is validated, but its regime rule refuses the entry, or the regime could not be read. */
export type EligibilityStatus = "ELIGIBLE" | "NO_STRATEGY" | "RESEARCH_ONLY" | "REJECTED" | "SUSPENDED" | "RETIRED" | "VALIDATION_EXPIRED" | "NOT_APPLICABLE" | "REGIME_EXCLUDED" | "REGIME_UNKNOWN";
export interface GateConfig { mode: GateMode; maxValidationAgeDays: number }
export const DEFAULT_GATE_CONFIG: GateConfig = { mode: "ENFORCE", maxValidationAgeDays: 180 };
/** `TWINS_QUANT_OPPORTUNITY_GATE` = enforce (default) | annotate | off; `TWINS_QUANT_VALIDATION_MAX_AGE_DAYS` = 1..3650 (default 180). Strict parsing: a typo refuses to start rather than silently disabling the gate. */
export function loadGateConfig(env: Record<string, string | undefined> = process.env): GateConfig {
  const m = env["TWINS_QUANT_OPPORTUNITY_GATE"], d = env["TWINS_QUANT_VALIDATION_MAX_AGE_DAYS"];
  if (m !== undefined && m !== "" && m !== "enforce" && m !== "annotate" && m !== "off") throw new Error('TWINS_QUANT_OPPORTUNITY_GATE must be exactly "enforce", "annotate" or "off"');
  let days = DEFAULT_GATE_CONFIG.maxValidationAgeDays; if (d !== undefined && d !== "") { days = Number(d); if (!Number.isInteger(days) || days < 1 || days > 3650) throw new Error("TWINS_QUANT_VALIDATION_MAX_AGE_DAYS must be an integer between 1 and 3650"); }
  return { mode: m === "annotate" ? "ANNOTATE" : m === "off" ? "OFF" : "ENFORCE", maxValidationAgeDays: days };
}
/** One strategy of the family, at its CURRENT version, with the newest PASS report held by that version's definition. */
export interface StrategyFact { strategyId: string; strategyName: string; state: string; strategyVersionId: string; version: number; family: string; latestVerdict: string | null; pass: { reportId: string; createdAt: string; policyVersion: string; fromVersion: number } | null }
export interface Eligibility { status: EligibilityStatus; family: string | null; strategyId: string | null; strategyVersionId: string | null; strategyVersion: number | null; validationReportId: string | null; policyVersion: string | null; detail: string; considered: Array<{ strategy: string; state: string; version: number; latestVerdict: string | null; pass: boolean; ageDays: number | null }> }

/** The rule family that corresponds to an independent candidate's recorded setup class (the opportunity engine's detectors are the SETUP_ families of the research engine). */
export function familyOfCandidate(source: string, evidence: unknown): string | null {
  if (source !== "INDEPENDENT" || !Array.isArray(evidence)) return null;
  for (const e of evidence) { const r = e as Record<string, unknown> | null; if (r && typeof r === "object" && r["kind"] === "setup" && typeof r["setupClass"] === "string" && /^[A-Z][A-Z_]{2,34}$/.test(r["setupClass"])) return `SETUP_${r["setupClass"]}`; }
  return null;
}
export function evaluateEligibility(i: { source: string; family: string | null; strategies: readonly StrategyFact[]; now: Date; config: GateConfig }): Eligibility {
  const none = { strategyId: null, strategyVersionId: null, strategyVersion: null, validationReportId: null, policyVersion: null };
  if (i.source !== "INDEPENDENT") return { status: "NOT_APPLICABLE", family: null, ...none, detail: i.source === "ADMIN_IDEA" ? "an administrator's idea is not produced by a strategy of the opportunity engine" : "a channel signal is not produced by a strategy of the opportunity engine", considered: [] };
  if (!i.family) return { status: "NO_STRATEGY", family: null, ...none, detail: "the candidate does not record which setup rule produced it", considered: [] };
  const mine = i.strategies.filter((s) => s.family === i.family), age = (s: StrategyFact): number | null => (s.pass ? Math.floor((i.now.getTime() - Date.parse(s.pass.createdAt)) / 86_400_000) : null);
  const considered = mine.map((s) => ({ strategy: s.strategyName, state: s.state, version: s.version, latestVerdict: s.latestVerdict, pass: !!s.pass, ageDays: age(s) }));
  const live = mine.filter((s) => (s.state === "VALIDATED" || s.state === "APPROVED_FOR_PAPER") && s.pass), fresh = live.filter((s) => (age(s) as number) <= i.config.maxValidationAgeDays && (age(s) as number) >= 0);
  const best = [...fresh].sort((a, b) => Number(b.state === "APPROVED_FOR_PAPER") - Number(a.state === "APPROVED_FOR_PAPER") || Date.parse((b.pass as NonNullable<StrategyFact["pass"]>).createdAt) - Date.parse((a.pass as NonNullable<StrategyFact["pass"]>).createdAt) || a.strategyId.localeCompare(b.strategyId))[0];
  if (best && best.pass) return { status: "ELIGIBLE", family: i.family, strategyId: best.strategyId, strategyVersionId: best.strategyVersionId, strategyVersion: best.version, validationReportId: best.pass.reportId, policyVersion: best.pass.policyVersion, detail: `${best.strategyName} v${best.version} is ${best.state} with a PASS report ${age(best)} day(s) old`, considered };
  const pick = (f: (s: StrategyFact) => boolean): StrategyFact | undefined => mine.find(f), ref = (s: StrategyFact) => ({ strategyId: s.strategyId, strategyVersionId: s.strategyVersionId, strategyVersion: s.version, validationReportId: s.pass?.reportId ?? null, policyVersion: s.pass?.policyVersion ?? null });
  const expired = live[0]; if (expired) return { status: "VALIDATION_EXPIRED", family: i.family, ...ref(expired), detail: `${expired.strategyName} v${expired.version}: its PASS report is ${age(expired)} day(s) old; the validity period is ${i.config.maxValidationAgeDays} day(s)`, considered };
  const sus = pick((s) => s.state === "SUSPENDED"); if (sus) return { status: "SUSPENDED", family: i.family, ...ref(sus), detail: `${sus.strategyName} v${sus.version} is SUSPENDED`, considered };
  const res = pick((s) => s.state === "RESEARCH" || s.state === "CANDIDATE" || s.state === "VALIDATION_PENDING" || s.state === "VALIDATED" || s.state === "APPROVED_FOR_PAPER");
  if (res) return { status: "RESEARCH_ONLY", family: i.family, ...ref(res), detail: `${res.strategyName} v${res.version} is ${res.state}${res.latestVerdict ? ` (latest verdict ${res.latestVerdict})` : " (never validated)"}`, considered };
  const rej = pick((s) => s.state === "REJECTED"); if (rej) return { status: "REJECTED", family: i.family, ...ref(rej), detail: `${rej.strategyName} v${rej.version} was REJECTED`, considered };
  const ret = pick((s) => s.state === "RETIRED"); if (ret) return { status: "RETIRED", family: i.family, ...ref(ret), detail: `${ret.strategyName} is RETIRED`, considered };
  return { status: "NO_STRATEGY", family: i.family, ...none, detail: `no strategy of family ${i.family} exists for this user`, considered };
}
