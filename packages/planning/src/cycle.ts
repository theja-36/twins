import { listActiveAccounts, listActiveControls, listCandidates, getEffectiveCapitalProfile, getEffectiveRiskPolicy, recordUserHalt } from "@twins/database";
import { haltTriggers, DEFAULT_RISK_EXTRAS } from "./risk";
import { candidateStrength, evaluateCandidateForAccount, type EvaluationDeps } from "./evaluate";
import { effectiveAutoReleaseRule, screenForRelease, type AutoReleaseRuleSource, type ReleaseScreenOutcome } from "./autoRelease";
import { adminGate, distributionDecision, type AdminApprovalMode, type DistributionDecision, type DistributionDefault, type OwnPolicyFigures, type TraderPolicy } from "./distribution";

/** D27: the distribution step. `policies` lists every ACTIVE trader with their latest administrator policy; `record` stores one decision per (candidate, trader) and must succeed before anything is evaluated. */
export interface DistributionDeps { policies: () => Promise<TraderPolicy[]>; dflt: DistributionDefault; record: (userId: string, d: { candidateId: string } & DistributionDecision) => Promise<boolean>; /** Phase 2 (0088): true when an administrator reassigned this candidate AWAY from this trader; such a pair is never evaluated for them again. */ withdrawn?: (userId: string, candidateId: string) => Promise<boolean>;
  /** GR-05 (0091): the administrator's approval before distribution (see adminGate). `verdicts` returns the review of each candidate that has one. Absent: no gate (tests, and the behaviour before step 10). */
  approval?: { mode: AdminApprovalMode; verdicts: (candidateIds: readonly string[]) => Promise<ReadonlyMap<string, { decision: "APPROVED" | "REJECTED" }>>;
    /** Phase 10 step 42 (0100) + owner decision 5 Dec 2026 (0114): the AUTO-RELEASE rule (see autoRelease.ts). A candidate with NO review passes the gate when the rule in force is enabled and
     * `screenForRelease` says RELEASED (score >= threshold, research SUPPORTIVE or NEUTRAL and not halted, not FIXTURE, a structurally valid stop, not expired, the safety state allows new work).
     * `policy` returns the owner's latest rule version, or null for none: then the PLATFORM DEFAULT applies (enabled at 75). A rule that cannot be read holds everything (fail closed).
     * The release is recorded once (`record`, with its audit row) before it counts; a held candidate is recorded by `screened` (optional) so the administrator sees why.
     * `safety` (optional) throws when the runtime safety state refuses new work (the kill switch): nothing is released that tick. Absent `autoRelease`: the manual review is required, as before. */
    autoRelease?: { policy: () => Promise<{ version: number; enabled: boolean; minStrength: number } | null>;
      record: (o: { candidateId: string; ruleSource: AutoReleaseRuleSource; policyVersion: number | null; strength: number; minStrength: number; confidenceModel: string; researchPackageId: string | null }) => Promise<void>;
      screened?: (o: { candidateId: string; outcome: Exclude<ReleaseScreenOutcome, "RELEASED">; strength: number | null; minStrength: number; ruleSource: AutoReleaseRuleSource; policyVersion: number | null; confidenceModel: string; reason: string }) => Promise<void>;
      safety?: () => Promise<void>;
      /** the candidates (of those asked) already released automatically in an earlier tick: they stay released (like an approval) and are not screened again. Unreadable: they are screened again. */
      alreadyReleased?: (candidateIds: readonly string[]) => Promise<ReadonlySet<string>> } } }

/** Evaluation settings. DISABLED by default; strict parsing (a malformed value throws at start-up). */
export interface EvaluationConfig { enabled: boolean; batchLimit: number; reevaluateMinutes: number }
export const DEFAULT_EVALUATION_CONFIG: EvaluationConfig = { enabled: false, batchLimit: 50, reevaluateMinutes: 15 };
export function loadEvaluationConfig(env: Record<string, string | undefined> = process.env): EvaluationConfig {
  const b = env["TWINS_EVALUATION_ENABLED"];
  if (b !== undefined && b !== "" && b !== "true" && b !== "false") throw new Error('TWINS_EVALUATION_ENABLED must be exactly "true" or "false"');
  const int = (n: string, d: number, lo: number, hi: number): number => { const v = env[n]; if (v === undefined || v === "") return d; const x = Number(v); if (!Number.isInteger(x) || x < lo || x > hi) throw new Error(`${n} must be an integer between ${lo} and ${hi}`); return x; };
  return { enabled: b === "true", batchLimit: int("TWINS_EVALUATION_BATCH", DEFAULT_EVALUATION_CONFIG.batchLimit, 1, 500), reevaluateMinutes: int("TWINS_EVALUATION_REEVALUATE_MINUTES", DEFAULT_EVALUATION_CONFIG.reevaluateMinutes, 1, 1440) };
}
/** `haltCheckFailed`: accounts whose halt state could not be established this cycle (their candidates were NOT evaluated: fail closed). `haltConfigFault`: at least one of them failed with a configuration error (permission denied or missing function), which a retry cannot fix and an operator must see. */
/** `awaitingReview` / `adminRejected` (GR-05): candidates the administrator's gate held back this cycle (no review yet, or the reviews could not be read) and candidates the administrator rejected. */
export interface EvaluationCycleReport { skipped: "DISABLED" | null; candidates: number; accounts: number; distributed: number; withheld: number; evaluated: number; recent: number; notConfigured: number; failed: number; haltsSet: number; haltCheckFailed: number; haltConfigFault: boolean; verdicts: Record<string, number>; autoReleased: number; awaitingReview: number; adminRejected: number; /** held back at the gate by the auto-release screen this cycle (below the threshold or another gate) */ heldBack: number; heldBelowThreshold: number; /** the auto-release rule in force this cycle (null: not wired, or unreadable) */ autoReleaseRule: { source: AutoReleaseRuleSource; version: number | null; enabled: boolean; minScore: number } | null }
const pgCode = (e: unknown): string | null => { const o = e as { code?: unknown; cause?: { code?: unknown } } | null; const c = o?.code ?? o?.cause?.code; return typeof c === "string" ? c : null; };
/** SQLSTATE 42501 (insufficient privilege) and 42883 (undefined function): the runtime role cannot call the halt door. Not retried. */
const CONFIG_FAULT = new Set(["42501", "42883"]);
/** Evaluates every READY_FOR_DECISION candidate (either source) for every active account that has a capital profile and a risk policy, and records the daily-loss / drawdown halts the portfolio state calls for. One account's failure never stops the others. */
/**
 * Isolation for tests and staged roll-outs; production leaves it unset.
 * - `underlyings` limits the candidates.
 * - `users` (27 Nov 2026) limits the accounts.
 *
 * Without `users`, every active account is evaluated, as the product requires. Inside a shared test database that also means every account earlier tests left behind: about 10 ms per account
 * per cycle (measured on 27 Nov 2026, 605 accounts: 6.4 s for one candidate), which pushed cycle tests past their time limit.
 */
export interface CycleScope { underlyings: readonly string[]; users?: readonly string[] }
export function accountsInScope<A extends { userId: string }>(accounts: readonly A[], scope?: CycleScope): A[] { const users = scope?.users; return users ? accounts.filter((a) => users.includes(a.userId)) : [...accounts]; }
export async function runEvaluationCycle(d: EvaluationDeps & { config: EvaluationConfig; distribution?: DistributionDeps; scope?: CycleScope; /** Market feed scope (D3): candidates are evaluated only for users this allows. Halts are established for every account regardless. Absent: every account, as before. */ marketDataUsers?: (userId: string) => boolean }): Promise<EvaluationCycleReport> {
  const r: EvaluationCycleReport = { skipped: null, candidates: 0, accounts: 0, distributed: 0, withheld: 0, evaluated: 0, recent: 0, notConfigured: 0, failed: 0, haltsSet: 0, haltCheckFailed: 0, haltConfigFault: false, verdicts: {}, autoReleased: 0, awaitingReview: 0, adminRejected: 0, heldBack: 0, heldBelowThreshold: 0, autoReleaseRule: null };
  if (!d.config.enabled) return { ...r, skipped: "DISABLED" };
  const now = (d.now ?? (() => new Date()))(), X = d.extras ?? DEFAULT_RISK_EXTRAS;
  const cands = await listCandidates(d.db, { states: ["READY_FOR_DECISION"], limit: d.config.batchLimit, ...(d.scope ? { scope: { underlyings: d.scope.underlyings } } : {}) });
  const accounts = accountsInScope(await listActiveAccounts(d.db), d.scope);
  const dist = d.distribution, policies = dist ? new Map((await dist.policies()).map((p) => [p.userId, p] as const)) : null;
  r.candidates = cands.length; r.accounts = accounts.length;
  // GR-05: the administrator's verdicts, read ONCE per cycle for every candidate in it. Unreadable: every candidate is held (fail closed); the halts below still run for every account.
  const gate = dist?.approval?.mode === "required" ? dist.approval : null;
  let verdicts: ReadonlyMap<string, { decision: "APPROVED" | "REJECTED" }> | null = null;
  if (gate && cands.length) {
    try { verdicts = await gate.verdicts(cands.map((c) => c.id)); } catch (e) { r.failed++; d.log?.("planning.admin_review_read_failed", { candidates: cands.length, errorName: e instanceof Error ? e.name : "Error", failClosed: true }); }
  }
  // Phase 10 step 42 + owner decision 5 Dec 2026: the AUTO-RELEASE rule, for candidates with no review only (a person's review always wins; a REJECTED candidate is never released).
  // Recorded before it counts; any failure holds (fail closed).
  if (gate?.autoRelease && verdicts) {
    const ar = gate.autoRelease;
    let rule: ReturnType<typeof effectiveAutoReleaseRule> | null = null;
    try { rule = effectiveAutoReleaseRule(await ar.policy()); } catch (e) { d.log?.("planning.auto_release_rule_read_failed", { errorName: e instanceof Error ? e.name : "Error", failClosed: true }); }
    r.autoReleaseRule = rule;
    if (rule && rule.enabled) {
      let safetyRefused = false;
      if (ar.safety) { try { await ar.safety(); } catch (e) { safetyRefused = true; d.log?.("planning.auto_release_safety_refused", { errorName: e instanceof Error ? e.name : "Error", failClosed: true }); } }
      const released = new Map(verdicts);
      let before: ReadonlySet<string> = new Set();
      const unreviewed = cands.filter((c) => !released.has(c.id)).map((c) => c.id);
      if (ar.alreadyReleased && unreviewed.length) { try { before = await ar.alreadyReleased(unreviewed); } catch (e) { d.log?.("planning.auto_release_read_failed", { errorName: e instanceof Error ? e.name : "Error" }); } }
      for (const c of cands) {
        if (released.has(c.id)) continue;
        if (before.has(c.id)) { released.set(c.id, { decision: "APPROVED" }); continue; } // released in an earlier tick: it stays released
        try {
          const st = await candidateStrength(d, c, now), score = st.conf.score;
          const sc = screenForRelease({ score, minScore: rule.minScore, assessment: st.stored?.assessment ?? null, halted: st.halted, fixtureBacked: st.conf.caps.some((k) => k.code === "FIXTURE_BACKED"), safetyRefused,
            candidate: { side: c.side, entryLow: c.entryLow, entryHigh: c.entryHigh, stopLoss: c.stopLoss, dataSource: c.dataSource, expiresAt: c.expiresAt }, now });
          if (sc.outcome !== "RELEASED") {
            r.heldBack++; if (sc.outcome === "HELD_BELOW_THRESHOLD") r.heldBelowThreshold++;
            if (ar.screened) { try { await ar.screened({ candidateId: c.id, outcome: sc.outcome, strength: Number.isFinite(score) ? score : null, minStrength: rule.minScore, ruleSource: rule.source, policyVersion: rule.version, confidenceModel: st.conf.modelVersion, reason: sc.reason }); } catch (e) { d.log?.("planning.auto_release_screening_record_failed", { candidateId: c.id, errorName: e instanceof Error ? e.name : "Error" }); } }
            continue;
          }
          await ar.record({ candidateId: c.id, ruleSource: rule.source, policyVersion: rule.version, strength: score, minStrength: rule.minScore, confidenceModel: st.conf.modelVersion, researchPackageId: st.stored?.id ?? null });
          released.set(c.id, { decision: "APPROVED" }); r.autoReleased++;
          d.log?.("planning.auto_released", { candidateId: c.id, score, threshold: rule.minScore, ruleSource: rule.source, ruleVersion: rule.version });
        } catch (e) { d.log?.("planning.auto_release_failed", { candidateId: c.id, errorName: e instanceof Error ? e.name : "Error", failClosed: true }); }
      }
      verdicts = released;
    }
  }
  const gateFor = (id: string): "PASS" | "HOLD" | "REJECT" => (gate ? adminGate(gate.mode, verdicts ? (verdicts.get(id)?.decision ?? null) : "UNREADABLE") : "PASS");
  for (const c of cands) { const g = gateFor(c.id); if (g === "HOLD") r.awaitingReview++; else if (g === "REJECT") r.adminRejected++; }
  for (const a of accounts) {
    // halts first: a breached daily or drawdown limit must be in force before anything else is evaluated for the account.
    // FAIL CLOSED: if the risk state cannot be read, or a required halt cannot be persisted, this account's candidates are NOT evaluated this cycle (no silent continue). One bounded retry for a transient failure; a configuration fault is not retried.
    let established = false, lastError: unknown = null, own: OwnPolicyFigures | null = null;
    for (let attempt = 0; attempt < 2 && !established; attempt++) {
      try {
        const pol = await getEffectiveRiskPolicy(d.db, a.userId, a.accountId, now);
        const cap = pol && policies?.get(a.userId)?.maxCapital != null ? await getEffectiveCapitalProfile(d.db, a.userId, a.accountId, now) : null; // D39: read only when a capital ceiling is set
        own = pol ? { riskPercent: Number(pol.riskPercent), maxDailyLoss: Number(pol.maxDailyLoss), maxLots: Number(pol.maxLots), capital: cap ? Number(cap.totalCapital) : null } : null;
        const pf = pol && d.portfolio ? await d.portfolio.portfolioFor({ userId: a.userId, accountId: a.accountId, now }) : null;
        let set = 0;
        if (pol && pf) {
          const active = await listActiveControls(d.db, a.userId, now);
          for (const h of haltTriggers(pf, { maxDailyLoss: pol.maxDailyLoss, maxDrawdownPct: pol.maxDrawdownPct }, X, now)) {
            if (active.some((k) => k.userId === a.userId && k.scope === "USER" && k.kind === h.kind)) continue;
            await recordUserHalt(d.db, a.userId, { kind: h.kind, reason: h.reason, expiresAt: h.expiresAt });
            set++;
          }
        }
        r.haltsSet += set; established = true;
      } catch (e) { lastError = e; if (CONFIG_FAULT.has(pgCode(e) ?? "")) break; }
    }
    if (!established) {
      const code = pgCode(lastError), configFault = CONFIG_FAULT.has(code ?? "");
      r.failed++; r.haltCheckFailed++; if (configFault) r.haltConfigFault = true;
      d.log?.("planning.halt_write_failed", { errorName: lastError instanceof Error ? lastError.name : "Error", code, configFault, failClosed: true });
      continue;
    }
    if (d.marketDataUsers && !d.marketDataUsers(a.userId)) continue; // the halts above are in force for this account; nothing market-derived is computed for a user the feed is not licensed to
    for (const c of cands) {
      if (dist?.withdrawn && (await dist.withdrawn(a.userId, c.id))) { r.withheld++; continue; } // Phase 2 (0088): reassigned away from this trader by their administrator: never evaluated for them again
      if (dist && policies) { // D27: one recorded distribution decision per (candidate, trader) BEFORE anything is sized; withheld means never evaluated for this trader
        const g = gateFor(c.id);
        if (g === "HOLD") continue; // GR-05: not reviewed yet (or the reviews are unreadable): not distributed this cycle and NOTHING recorded, so a later approval still reaches this trader
        const p = policies.get(a.userId), dec: DistributionDecision = g === "REJECT" ? { outcome: "WITHHELD", reason: "admin_rejected", policyVersion: p?.version ?? null }
          : p ? distributionDecision(p, { source: c.source, underlying: c.underlying }, own, dist.dflt) : { outcome: "WITHHELD", reason: "trader_not_active", policyVersion: null };
        try { await dist.record(a.userId, { candidateId: c.id, ...dec }); } catch (e) { r.failed++; d.log?.("planning.distribution_record_failed", { candidateId: c.id, errorName: e instanceof Error ? e.name : "Error", failClosed: true }); continue; }
        if (dec.outcome === "WITHHELD") { r.withheld++; continue; }
        r.distributed++;
      }
      try {
        const o = await evaluateCandidateForAccount({ ...d, reevaluateMinutes: d.config.reevaluateMinutes }, { userId: a.userId, accountId: a.accountId, candidate: c });
        if (o.status === "EVALUATED") { r.evaluated++; r.verdicts[o.verdict] = (r.verdicts[o.verdict] ?? 0) + 1; } else if (o.status === "RECENT") r.recent++; else r.notConfigured++;
      } catch (e) { r.failed++; d.log?.("planning.evaluate_failed", { candidateId: c.id, errorName: e instanceof Error ? e.name : "Error" }); }
    }
  }
  return r;
}
