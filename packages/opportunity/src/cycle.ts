import { candidateResearchContext, runCandidateResearch, type AgentEngineConfig, type AgentRegistry, type LastPriceProvider, type OhlcProvider, type OrchestrationDeps, type RegimeProvider } from "@twins/agents";
import { ACTIVE_CANDIDATE_STATES, activeRuleSet, applyRevalidation, beginScan, completeScan, createCandidateQueue, failScan, insertScanCandidates, listCandidates, storeResearchPackage, type Db } from "@twins/database";
import { refuseUnlessSafe } from "@twins/risk";
import { opportunityConfigSha256, type OpportunityConfig } from "./config";
import type { ScanCalendar } from "./screen";
import { dispatchResearch, type DispatchResult } from "./dispatch";
import { revalidate } from "./lifecycle";
import { buildUniverse, runOpportunityScan, SCAN_ENGINE_VERSION, SCAN_KIND } from "./scan";
import { SETUP_DETECTOR_VERSION } from "./setups";
import type { ActiveLearnedRules } from "./learnedRules";

/**
 * One engine cycle for a scheduled slot: scan -> revalidate active candidates -> research. Idempotent per slot (the scan is keyed on the slot; research claims are atomic), so a redelivered or retried job repeats nothing.
 * Creates RESEARCH candidates only: no order, no approval, no decision. The runtime safety state (kill switch / intake control) is checked first and stops the cycle without an error.
 */
export interface CycleDeps {
  db: Db; config: OpportunityConfig; ohlc: OhlcProvider | null; lastPrice: LastPriceProvider | null; regime: RegimeProvider | null; /** Optional calendar source for the scan gate (none is wired in production yet: the gate then reports CALENDAR_UNAVAILABLE). */ calendar?: ScanCalendar | null; registry: AgentRegistry; agentConfig: AgentEngineConfig;
  /** Limits revalidation and research to these instruments (isolation for tests and staged roll-outs); production leaves it unset. */
  /** V-1: the instrument's tick from the instrument terms (the worker passes its spec provider's answer); absent = unknown, recorded as missing evidence. */
  tickSize?: (underlying: string, exchange: string) => Promise<number | null>;
  scope?: { underlyings: readonly string[] };
  /** 5 Dec 2026: the VALIDATED rules of the ACTIVE learned rule set; absent = read from the database (signal_rule_sets, 0120). A read failure scans without rules (recorded in the report). */
  learnedRules?: () => Promise<ActiveLearnedRules | null>;
  now?: () => Date; isEligible?: (underlying: string) => boolean | Promise<boolean>; research?: OrchestrationDeps; refuse?: (operation: string) => Promise<void>; log?: (event: string, fields: Record<string, unknown>) => void;
}
export interface CycleReport {
  slotKey: string; skipped: "DISABLED" | "SAFETY_REFUSED" | null;
  scan: { state: string; status: string | null; errorKind: string | null; created: number; duplicates: number; superseded: number; skipped: number } | null;
  revalidation: { checked: number; valid: number; invalidated: number; expired: number; unverifiable: number };
  research: DispatchResult | null;
  /** 5 Dec 2026: the learned rules the scan used (absent when the slot did not scan). */
  learnedRules?: { mode: string; ruleSetVersion: number | null; rules: number };
}
const refusal = (e: unknown): boolean => typeof e === "object" && e !== null && (e as { code?: unknown }).code === "safety_refused";

export async function runOpportunityCycle(slotKey: string, d: CycleDeps): Promise<CycleReport> {
  const now = (d.now ?? (() => new Date()))(), c = d.config;
  const report: CycleReport = { slotKey, skipped: null, scan: null, revalidation: { checked: 0, valid: 0, invalidated: 0, expired: 0, unverifiable: 0 }, research: null };
  if (!c.enabled) return { ...report, skipped: "DISABLED" };
  try { await (d.refuse ?? refuseUnlessSafe)("opportunity.cycle"); } catch (e) { if (refusal(e)) return { ...report, skipped: "SAFETY_REFUSED" }; throw e; }

  // 1. scan (idempotent per slot)
  const begin = await beginScan(d.db, { scanKind: SCAN_KIND, slotKey, parameters: { universe: c.universe, exchange: c.exchange, confluence: c.confluenceTimeframesSeconds, minRank: c.minRankScore, minRewardRisk: c.minRewardRisk, configSha256: opportunityConfigSha256(c), engine: SCAN_ENGINE_VERSION }, detectorVersion: SETUP_DETECTOR_VERSION, dataSource: c.dataSource, now, leaseMs: c.researchLeaseMinutes * 60_000 });
  if (begin.state === "STARTED" || begin.state === "RESTARTED") {
    const universe = await buildUniverse(c, d.isEligible);
    // GR-03: the active underlying-level candidates (the scanner's and administrators' ideas; a channel claim names an option, so it is not compared) that a new proposal on a correlated instrument must not double
    const active = (await listCandidates(d.db, { states: ACTIVE_CANDIDATE_STATES, limit: 200, ...(d.scope ? { scope: d.scope } : {}) }))
      .filter((x) => x.optionType === null && (x.source === "INDEPENDENT" || x.source === "ADMIN_IDEA")).map((x) => ({ candidateId: x.id, underlying: x.underlying, side: x.side, rankScore: x.rankScore, source: x.source }));
    const mode = c.learnedRules ?? "boost";
    let learnedSet: ActiveLearnedRules | null = null;
    if (mode !== "off") { try { learnedSet = await (d.learnedRules ?? (() => loadActiveLearnedRules(d.db)))(); } catch { learnedSet = null; d.log?.("opportunity.learned_rules.unavailable", { slotKey }); } }
    report.learnedRules = learnedSet ? { mode, ruleSetVersion: learnedSet.version, rules: learnedSet.rules.length } : { mode, ruleSetVersion: null, rules: 0 };
    const out = await runOpportunityScan({ learned: { set: learnedSet, mode }, ...(d.tickSize ? { tickSize: d.tickSize } : {}), active, universe, ohlc: d.ohlc, regime: d.regime, calendar: d.calendar ?? null, config: c, now, slotKey });
    try {
      if (out.status === "FAILED") {
        await failScan(d.db, begin.scanId, { errorKind: out.errorKind ?? "UNKNOWN", universeSize: out.universeSize, skipped: out.skipped, now });
        report.scan = { state: begin.state, status: "FAILED", errorKind: out.errorKind, created: 0, duplicates: 0, superseded: 0, skipped: out.skipped.length };
        d.log?.("opportunity.scan.failed", { slotKey, errorKind: out.errorKind, universeSize: out.universeSize });
      } else {
        const ins = await insertScanCandidates(d.db, begin.scanId, out.drafts.map((x) => ({ ...x })));
        await completeScan(d.db, begin.scanId, { candidateCount: ins.created.length, universeSize: out.universeSize, skipped: out.skipped, now });
        report.scan = { state: begin.state, status: "COMPLETED", errorKind: null, created: ins.created.length, duplicates: ins.duplicates, superseded: ins.superseded, skipped: out.skipped.length };
      }
    } catch (e) {
      await failScan(d.db, begin.scanId, { errorKind: "PERSISTENCE", universeSize: out.universeSize, skipped: out.skipped, now }).catch(() => undefined);
      throw e; // the queue retries the slot; a FAILED slot is restarted
    }
  } else report.scan = { state: begin.state, status: null, errorKind: null, created: 0, duplicates: 0, superseded: 0, skipped: 0 };

  // 2. revalidate every active candidate against the latest price; one that cannot be checked is left unrefreshed
  const active = await listCandidates(d.db, { states: ACTIVE_CANDIDATE_STATES, limit: 200, ...(d.scope ? { scope: d.scope } : {}) });
  for (const cand of active) {
    let price: { price: number; asOf: string } | null = null;
    if (d.lastPrice) { try { price = await d.lastPrice.price({ market: cand.exchange, symbol: cand.underlying }); } catch { price = null; } }
    const r = revalidate({ side: cand.side, invalidation: (cand.invalidation ?? null) as never, stopLoss: cand.stopLoss, targets: cand.targets, expiresAt: cand.expiresAt }, price, now, c.maxPriceAgeMinutes);
    report.revalidation.checked++;
    await applyRevalidation(d.db, cand.id, r, now);
    if (r.outcome === "VALID") report.revalidation.valid++; else if (r.outcome === "INVALIDATED") report.revalidation.invalidated++; else if (r.outcome === "EXPIRED") report.revalidation.expired++; else report.revalidation.unverifiable++;
  }

  // 3. research (source-agnostic)
  report.research = await researchStage(d, now);
  return report;
}

/** Step 3 alone: research every candidate waiting for it, whatever its source (a channel signal, the scanner's or an administrator's idea). */
async function researchStage(d: CycleDeps, now: Date): Promise<DispatchResult> {
  const c = d.config, queue = createCandidateQueue(d.db, d.scope);
  return dispatchResearch({
    queue, now, enabled: d.agentConfig.enabled, batchSize: c.researchBatchSize, maxAttempts: c.researchMaxAttempts, leaseMs: c.researchLeaseMinutes * 60_000, ...(d.log ? { log: d.log } : {}),
    research: async (cand) => {
      // E2E-01: a channel signal's research gets its stored message's revision state and the channel's measured track record (source intelligence, point in time); before, both were always missing.
      // Null for a scanner or administrator candidate (agents/research/telegramContext.ts decides; this stage stays source-agnostic).
      const tc = await candidateResearchContext(d.db, cand);
      if (tc) d.log?.("opportunity.research.context", { candidateId: cand.id, ...tc.facts });
      return runCandidateResearch(cand, {
        registry: d.registry, config: d.agentConfig, deps: { now: () => now, ...(d.research ?? {}) }, ...(d.refuse ? { refuse: d.refuse } : {}),
        ...(tc ? { sourceIntelligence: tc.sourceIntelligence, signalContext: tc.signalContext } : {}),
        sink: { save: (candidateId, build) => storeResearchPackage(d.db, (version) => build(version), candidateId) },
      });
    },
  });
}
/**
 * Phase 10 step 42: the RESEARCH stage on its own, without a scan, for the worker's pipeline tick. A channel signal or an administrator's idea is created between scan slots (or with no scan at all),
 * so it is researched on the next tick instead of waiting for a scan that may never come. The same safety refusal applies (kill switch, intake off): then nothing is researched.
 */
export async function runResearchOnly(d: CycleDeps): Promise<{ skipped: "DISABLED" | "SAFETY_REFUSED" | null; research: DispatchResult | null }> {
  if (!d.config.enabled) return { skipped: "DISABLED", research: null };
  try { await (d.refuse ?? refuseUnlessSafe)("opportunity.research"); } catch (e) { if (refusal(e)) return { skipped: "SAFETY_REFUSED", research: null }; throw e; }
  return { skipped: null, research: await researchStage(d, (d.now ?? (() => new Date()))()) };
}

/** The ACTIVE learned rule set, VALIDATED rules only, in the scanner's shape. */
export async function loadActiveLearnedRules(db: Db): Promise<ActiveLearnedRules | null> {
  const s = await activeRuleSet(db);
  if (!s || s.rules.length === 0) return null;
  return { ruleSetId: s.id, version: s.version, algorithmVersion: s.algorithmVersion, rules: s.rules.map((r) => ({ ruleKey: r.ruleKey, conditions: r.conditions, holdout: r.holdout, train: r.train })) };
}
