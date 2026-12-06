import { refuseUnlessSafe } from "@twins/risk";
import type { AgentEngineConfig } from "../config";
import { orchestrate, type OrchestrationDeps } from "../orchestrator";
import type { AgentRegistry } from "../registry";
import { SIGNAL_INTEGRITY_AGENT_ID } from "../agents/signalIntegrity";
import { candidateToAgentInputs, type ResearchCandidate } from "./candidateInput";
import { mapOptionsRisk, optionEvidenceFromSpecialist, type ContractFacts } from "./optionsRiskMapping";
import { researchRunKey, toAgentRunRecords } from "./runRecords";
import { buildResearchPackage, toResearchPackageRow, type ResearchPackage } from "./package";

/** Where a finished package is saved. The agents package writes nothing itself: the caller passes a sink (the database store in production, a list in tests). */
export interface ResearchPackageSink { save(candidateId: string, build: (version: number) => ReturnType<typeof toResearchPackageRow>): Promise<{ id: string; version: number; deduplicated?: boolean; stored?: unknown }> }
export type CandidateResearchResult =
  | { skipped: "ENGINE_DISABLED" | "CANDIDATE_EXPIRED" }
  | { skipped?: undefined; packageId: string; version: number; research: ResearchPackage; /** true when this run had already stored its package (a crash between saving and completing): nothing new was written */ deduplicated?: boolean };

/**
 * WHICH AGENTS ARE REQUIRED (owner decision D17b, 19 November 2026). A candidate the scanner produced by itself (`source: "INDEPENDENT"`) has no signal: there is no parsed message to check for integrity.
 * For such a candidate the Signal Integrity agent is NOT in the required list of this run. It still runs and its outcome is still recorded; the configuration stored with the package states the required
 * list that was actually applied. A Telegram-originated candidate, and every stored risk decision of a Telegram signal, keep the configured list unchanged.
 * It is also WAIVED as a dependency (`waivedAgents`): the Independent Challenger, which otherwise waits for every peer, no longer skips because an agent the owner decided is not required for
 * this candidate did not complete (found 19 November 2026: without this a scanner candidate's challenger could never run, whatever data was connected).
 * Phase 7 step 9: an administrator's idea (`ADMIN_IDEA`) has no parsed message either, so the same rule applies to it; every OTHER agent and gate is unchanged for it.
 */
export function requiredAgentsFor(candidate: Pick<ResearchCandidate, "source">, config: AgentEngineConfig): AgentEngineConfig {
  return candidate.source !== "TELEGRAM" && config.requiredAgents.includes(SIGNAL_INTEGRITY_AGENT_ID) ? { ...config, requiredAgents: config.requiredAgents.filter((id) => id !== SIGNAL_INTEGRITY_AGENT_ID), waivedAgents: [...new Set([...(config.waivedAgents ?? []), SIGNAL_INTEGRITY_AGENT_ID])] } : config;
}
/**
 * Researches ONE candidate from EITHER pipeline with the common research infrastructure: candidate -> agent inputs -> specialist agents -> synthesis -> research package -> saved.
 * Nothing here reads message text, sizes a position, checks a limit or creates a decision: the package is evidence for the decision engine, which keeps its own deterministic gates.
 * Fails closed: a disabled engine does nothing, and the runtime safety check (kill switch / live guard) is applied before any agent runs.
 */
export async function runCandidateResearch(candidate: ResearchCandidate & { expiresAt?: Date }, o: {
  /** The contract record in force for an option candidate, when a contract master exists (none is configured yet: the mapping then says CONTRACT_MASTER_UNAVAILABLE). */
  contract?: ContractFacts | null;
  registry: AgentRegistry; config: AgentEngineConfig; sink: ResearchPackageSink; deps?: OrchestrationDeps; sourceIntelligence?: Record<string, unknown> | null; refuse?: (action: string) => Promise<void>;
  /** E2E-01: a Telegram candidate's stored revision state and send time (research/telegramContext.ts). */
  signalContext?: NonNullable<Parameters<typeof candidateToAgentInputs>[1]>["signalContext"];
}): Promise<CandidateResearchResult> {
  if (!o.config.enabled) return { skipped: "ENGINE_DISABLED" };
  const now = (o.deps?.now ?? (() => new Date()))();
  if (candidate.expiresAt && candidate.expiresAt.getTime() <= now.getTime()) return { skipped: "CANDIDATE_EXPIRED" };
  await (o.refuse ?? refuseUnlessSafe)("agent_engine.run");
  const config = requiredAgentsFor(candidate, o.config); // D17b: the required list for THIS candidate; the plan, the synthesis and the stored run identity all use it
  const plan = o.registry.resolve(config); // a mis-wired graph throws: a broken engine must not run
  const inputs = candidateToAgentInputs(candidate, { sourceIntelligence: o.sourceIntelligence ?? null, signalContext: o.signalContext ?? null });
  const outcome = await orchestrate(plan, config, inputs, { riskDecisionId: candidate.id, decisionVersion: 1 }, o.deps);
  // The run's identity and its per-agent records travel WITH the package: the sink stores them in one transaction, and a second attempt of the same run finds the package that is already stored (G-43, G-44).
  const runKey = researchRunKey(candidate.id, outcome.results, config), agentRuns = toAgentRunRecords(outcome);
  // the sink assigns the next version and asks for the package built WITH it, so the stored JSON, its hash and the row version always agree
  let research: ResearchPackage | null = null;
  const saved = await o.sink.save(candidate.id, (version) => { research = buildResearchPackage(candidate, version, outcome, { optionsRiskMapping: mapOptionsRisk({ candidate, now, contract: o.contract ?? null, ...optionEvidenceFromSpecialist(outcome.results.find((r) => r.agentId === "options-risk-v1")) }) }); return toResearchPackageRow(research, { runKey, agentRuns }); });
  if (research === null) throw new Error("the sink did not build the package");
  if (saved.deduplicated) return { packageId: saved.id, version: saved.version, research: (saved.stored ?? research) as ResearchPackage, deduplicated: true };
  return { packageId: saved.id, version: saved.version, research: research as ResearchPackage };
}

/**
 * OWNER DECISION D18 (19 November 2026: "Advisory until sourced"). Five research agents have no data source on a deployment until the owner connects one. While an agent's source
 * is NOT configured, that agent is not REQUIRED (its INCOMPLETE result does not make the assessment incomplete) and it is WAIVED as a dependency (the challenger does not wait
 * for it). It still runs and its "no source" result is still recorded and shown. The day its source is configured (read at start-up), it is required again, automatically.
 * Applied ONLY when the setting `TWINS_AGENT_UNSOURCED_ADVISORY=true` is present (the launcher sets it for a deployment whose owner decided D18); otherwise nothing changes.
 * Never touches any other agent, any threshold, the halt rules, risk, sizing or approval.
 */
export const UNSOURCED_ADVISORY_AGENTS = {
  "market-calendar-v1": "holidayCalendar", "macro-global-v1": "macroProvider", "news-sentiment-v1": "newsProvider", "index-constituent-impact-v1": "constituentProvider", "historical-pattern-v1": "historicalPatternProvider",
} as const;
export type UnsourcedAgentSources = Partial<Record<(typeof UNSOURCED_ADVISORY_AGENTS)[keyof typeof UNSOURCED_ADVISORY_AGENTS], unknown>>;
export function advisoryUntilSourced(config: AgentEngineConfig, sources: UnsourcedAgentSources, env: Record<string, string | undefined> = process.env): { config: AgentEngineConfig; advisory: string[] } {
  const flag = env["TWINS_AGENT_UNSOURCED_ADVISORY"];
  if (flag === undefined || flag === "false") return { config, advisory: [] };
  if (flag !== "true") throw new Error("TWINS_AGENT_UNSOURCED_ADVISORY must be true or false");
  const advisory = (Object.entries(UNSOURCED_ADVISORY_AGENTS) as Array<[string, keyof UnsourcedAgentSources]>).filter(([id, src]) => config.requiredAgents.includes(id) && (sources[src] === null || sources[src] === undefined)).map(([id]) => id).sort();
  if (advisory.length === 0) return { config, advisory };
  return { config: { ...config, requiredAgents: config.requiredAgents.filter((id) => !advisory.includes(id)), waivedAgents: [...new Set([...(config.waivedAgents ?? []), ...advisory])].sort() }, advisory };
}
