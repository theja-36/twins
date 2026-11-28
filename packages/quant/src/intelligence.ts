/**
 * The QUANTITATIVE-INTELLIGENCE service (R5, continued): signal histories and their replay, the data centre (CSV, provider, terms, fees, options), the strategy-validation gate for opportunities,
 * and the learning cycle. Like service.ts, the user id always comes from the caller's verified session (API) or the worker's own enumeration, never from input.
 * Nothing here places, sizes, approves or executes a trade. The gate can only make a decision more conservative; the learning cycle only writes findings and proposals for a person.
 */
import { sql } from "drizzle-orm";
import { countQuantSignalSets, getCandidateEvidence, getQuantRun, getQuantDataset, getQuantSignalSet, getQuantStrategy, getQuantStrategyVersion, insertQuantFeeSchedules, insertQuantInstruments, insertSizingTerms, insertQuantLearningFinding, insertQuantOptionDataset, insertQuantSignalSet, listQuantInstruments, listQuantLearningFindings, loadQuantBars,
  quantAttributedOutcomes, quantBaselineOfReport, quantStrategiesWithLinks, quantStrategyFacts, recordQuantOpportunityLink, reviewQuantLearningFinding, rollbackQuantStrategy, addQuantStrategyVersion, createQuantStrategy,
  insertQuantSignalReview, listQuantSignalReviews, listQuantSignalsNeedingReview, loadQuantSignalsByRef, type Db, type QuantAttributedOutcomeRow, type QuantDatasetRow, type QuantLearningFindingRow, type QuantSignalReviewRow, type QuantSignalSetRow, type QuantStrategyRow } from "@twins/database";
import type { FeeSchedule } from "@twins/planning";
import { DEFAULT_GATE_CONFIG, evaluateEligibility, familyOfCandidate, type Eligibility, type GateConfig } from "./eligibility";
import { viewAt } from "./indicators";
import { csvToDatasetDocument, optionContractProblem, prepareFeeSchedules, prepareInstrumentTerms, prepareOptionSnapshots, prepareSizingTerms, providerDatasetDocument, type CandleRequest, type HistoricalCandleSource } from "./intake";
import { LEARNING_POLICY, LEARNING_POLICY_VERSION, analyseStrategy, compareVersions, rollingOf, type AttributedOutcome, type Baseline, type LearningReport } from "./learning";
import { transitionProblem, type StrategyState } from "./lifecycle";
import { REGIME_VERSION, regimeAt, type Regime } from "./regime";
import { liveRegime, regimeVerdict, ruleOfDefinition, type LiveBarSource, type LiveRegimeReading, type RegimeRule } from "./regimeRules";
import { QUANT_LIMITS, buildReplayDefinition, createRun, importDataset, transitionStrategy } from "./service";
import { REVIEW_VERSION, reviewProblem, type ReviewableMessage } from "./review";
import { reconstructSignals, type SignalState } from "./signals";
import { QuantError, canonicalJson, prepareSeries, sha256, type BarInput, type Series } from "./types";
import { DEFAULT_VALIDATION_POLICY, thresholdSensitivity, type ValidationPolicy } from "./validation";
import type { RunResult } from "./run";

type Tx = Pick<Db, "transaction">;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const reasonText = (v: unknown, min = 5): string => { if (typeof v !== "string" || v.trim().length < min || v.length > 400 || /[\u0000-\u001f]/.test(v)) throw new QuantError("VALIDATION", "reason"); return v.trim(); };

// ── signal histories ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Reconstructs and stores one of the user's own signal histories. The user's statement of their right to use it (`permissionNote`) is required and is kept with the set. */
export async function importSignalSet(db: Tx, userId: string, raw: unknown): Promise<{ status: "CREATED" | "EXISTS"; set: QuantSignalSetRow }> {
  const set = reconstructSignals(raw), u = await countQuantSignalSets(db, userId);
  if (u.sets >= QUANT_LIMITS.maxSignalSets) throw new QuantError("QUOTA", "signal sets"); if (u.messages + set.messageCount > QUANT_LIMITS.maxSignalMessages) throw new QuantError("QUOTA", "signal messages");
  return insertQuantSignalSet(db, userId, set);
}
/**
 * The review queue of one signal history (WS-6): every message reconstruction left NEEDS_REVIEW, with the review in force for it (if any). Null when the history is not the caller's.
 */
export async function signalReviewQueue(db: Tx, userId: string, setId: string): Promise<{ policyVersion: string; awaiting: number; resolved: number; items: Array<{ seq: number; sourceRef: string; messageAt: string; relation: string; kind: string; rawText: string; candidates: string[]; ambiguous: string[]; review: QuantSignalReviewRow | null }> } | null> {
  const set = await getQuantSignalSet(db, userId, setId); if (!set) return null;
  const open = await listQuantSignalsNeedingReview(db, userId, setId, REVIEW_QUEUE_LIMIT), reviews = new Map((await listQuantSignalReviews(db, userId, setId)).map((r) => [r.sourceRef, r]));
  const items = open.map((m) => { const rec = m.record as { kind?: string; candidates?: unknown; ambiguous?: unknown }; return { seq: m.seq, sourceRef: m.sourceRef, messageAt: m.messageAt, relation: m.relation, kind: String(rec.kind ?? "OTHER"), rawText: m.rawText, candidates: Array.isArray(rec.candidates) ? rec.candidates.filter((c): c is string => typeof c === "string").slice(0, 20) : [], ambiguous: Array.isArray(rec.ambiguous) ? rec.ambiguous.filter((c): c is string => typeof c === "string").slice(0, 20) : [], review: reviews.get(m.sourceRef) ?? null }; });
  return { policyVersion: REVIEW_VERSION, awaiting: items.filter((i) => i.review === null).length, resolved: items.filter((i) => i.review !== null).length, items };
}
export const REVIEW_QUEUE_LIMIT = 500;
/**
 * Records one hand review. The history, its messages and their hashes are never touched: a review is a separate append-only row, and a later review of the same message supersedes it without erasing it.
 * Refused (never repaired) when the message is not awaiting review, the resolution does not fit the message, or the link target is not an earlier, usable original of the SAME history.
 */
export async function reviewSignalMessage(db: Tx, userId: string, setId: string, raw: { sourceRef: unknown; resolution: unknown; linkToRef?: unknown; reason: unknown }): Promise<{ review: QuantSignalReviewRow } | null> {
  const set = await getQuantSignalSet(db, userId, setId); if (!set) return null;
  const REF = /^[A-Za-z0-9_.:-]{1,120}$/;
  if (typeof raw.sourceRef !== "string" || !REF.test(raw.sourceRef)) throw new QuantError("VALIDATION", "sourceRef");
  if (raw.resolution !== "LINK_TO_SIGNAL" && raw.resolution !== "NOT_A_SIGNAL") throw new QuantError("VALIDATION", "resolution");
  const linkToRef = raw.linkToRef === undefined || raw.linkToRef === null ? null : typeof raw.linkToRef === "string" && REF.test(raw.linkToRef) ? raw.linkToRef : null;
  if (raw.linkToRef !== undefined && raw.linkToRef !== null && linkToRef === null) throw new QuantError("VALIDATION", "linkToRef");
  if (typeof raw.reason !== "string" || raw.reason.trim().length < 10 || raw.reason.length > 400) throw new QuantError("VALIDATION", "reason (10 to 400 characters)");
  const rows = await loadQuantSignalsByRef(db, userId, setId, linkToRef === null ? [raw.sourceRef] : [raw.sourceRef, linkToRef]);
  const byRef = new Map<string, ReviewableMessage>(rows.map((m) => [m.sourceRef, { sourceRef: m.sourceRef, messageAt: m.messageAt, relation: m.relation, state: m.state as SignalState, record: m.record as ReviewableMessage["record"] }]));
  const problem = reviewProblem(byRef, { sourceRef: raw.sourceRef, resolution: raw.resolution, linkToRef });
  if (problem) throw new QuantError(problem);
  return { review: await insertQuantSignalReview(db, userId, { setId, sourceRef: raw.sourceRef, resolution: raw.resolution, linkToRef, reason: raw.reason.trim(), policyVersion: REVIEW_VERSION }) };
}
/**
 * Queues a REPLAY of one signal history: finds or creates the user's replay strategy for that history, adds a version when the settings changed (pinned to the history's content hash), and
 * queues a run through the SAME queue, worker and validation as every backtest. Nothing is simulated in the request.
 */
export async function createSignalReplay(db: Tx, userId: string, setId: string, o: { datasetId: string; name: unknown; spec: unknown; parameters?: unknown; notes?: unknown }): Promise<{ strategy: QuantStrategyRow; strategyVersionId: string; runId: string; configId: string }> {
  const set = await getQuantSignalSet(db, userId, setId); if (!set) throw new QuantError("NOT_FOUND", "signal set");
  const spec = o.spec as { instruments?: unknown; intervalSeconds?: unknown } | null, def = buildReplayDefinition(set, { parameters: o.parameters, universe: spec?.instruments, timeframeSeconds: [spec?.intervalSeconds], notes: o.notes });
  const s = await createQuantStrategy(db, userId, { name: `Replay: ${set.name}`.slice(0, 80), category: "SIGNAL_REPLAY", hypothesis: `The signals published by "${set.sourceLabel}" were profitable after costs when followed exactly as written. Tested by replaying the reconstructed history; nothing is fitted.`.slice(0, 1000) });
  const v = await addQuantStrategyVersion(db, userId, s.strategy.id, { family: def.family, definition: def as unknown as Record<string, unknown>, definitionSha256: sha256(canonicalJson(def)) });
  if (!v.version) throw new QuantError(v.status === "RETIRED" ? "RETIRED" : "NOT_FOUND");
  const run = await createRun(db, userId, { strategyVersionId: v.version.id, datasetId: o.datasetId, name: o.name, spec: o.spec });
  return { strategy: s.strategy, strategyVersionId: v.version.id, runId: run.run.id, configId: run.config.id };
}

// ── data centre ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export async function importCsvDataset(db: Tx, userId: string, raw: unknown, o: { platform?: boolean } = {}): Promise<{ status: "CREATED" | "EXISTS"; dataset: QuantDatasetRow }> { return importDataset(db, userId, csvToDatasetDocument(raw), o); }
/**
 * Imports one series through a provider source the CALLER supplies (an authenticated adapter of the user's own connection). This function never creates a source and so never makes a call
 * by itself; with no source it reports why. The fetched bars pass through the same checks as a file.
 */
export async function importProviderDataset(db: Tx, userId: string, source: HistoricalCandleSource | null, o: { datasetKey: string; version: string; request: CandleRequest }): Promise<{ status: "CREATED" | "EXISTS"; dataset: QuantDatasetRow } | { status: "NOT_SUPPORTED" | "NOT_CONNECTED" | "ERROR" | "DISABLED"; reason: string }> {
  if (!source) return { status: "DISABLED", reason: "provider import is not enabled on this deployment: no external market-data call is made without explicit authorisation" };
  const doc = await providerDatasetDocument(source, o); if (doc.status !== "OK") return doc;
  return importDataset(db, userId, doc.document);
}
export async function saveInstrumentTerms(db: Tx, userId: string, raw: unknown, o: { platform?: boolean } = {}): Promise<{ inserted: number; existing: number }> { return insertQuantInstruments(db, userId, prepareInstrumentTerms(raw), { platform: o.platform === true }); }
export async function saveFeeSchedules(db: Tx, userId: string, raw: unknown, o: { platform?: boolean } = {}): Promise<{ inserted: number; existing: number }> {
  const fees = prepareFeeSchedules(raw); if (o.platform === true && fees.some((f) => f.sourceKind === "FIXTURE")) throw new QuantError("LICENCE_REQUIRED", "a fixture fee schedule cannot be a platform schedule");
  return insertQuantFeeSchedules(db, userId, fees as unknown as Array<FeeSchedule & { segment: string }>, { platform: o.platform === true });
}
/** Sizing terms from the administrator's screen (D4). The DATABASE allows the insert only while the bound user is an active administrator; a trader's call is refused there, not here. */
export async function saveSizingTerms(db: Tx, adminUserId: string, raw: unknown): Promise<{ inserted: number; existing: number }> { return insertSizingTerms(db, adminUserId, prepareSizingTerms(raw)); }
/** Stores historical option observations. Every row must name a contract in the dated master and be observed before that contract expired; a current chain is refused by `prepareOptionSnapshots`. */
export async function importOptionSnapshots(db: Tx, userId: string, raw: unknown, o: { platform?: boolean } = {}): Promise<{ status: "CREATED" | "EXISTS"; datasetId: string; rows: number; instruments: number }> {
  const p = prepareOptionSnapshots(raw), platform = o.platform === true;
  if (platform && (p.licenceNote.trim().length < 20 || p.provenance === "SIMULATED")) throw new QuantError("LICENCE_REQUIRED", "a platform option dataset needs real licence metadata");
  const terms = await listQuantInstruments(db, userId, { instruments: p.instruments, limit: 5000 }), problem = optionContractProblem(p, terms); if (problem) throw new QuantError("CONTRACT_CHECK_FAILED", problem);
  const r = await insertQuantOptionDataset(db, userId, { datasetKey: p.datasetKey, version: p.version, provider: p.provider, provenance: p.provenance, licenceNote: p.licenceNote, retrievedAt: p.retrievedAt, contentSha256: p.contentSha256,
    descriptor: { kind: "OPTION_SNAPSHOTS", rows: p.rows.length, instruments: p.instruments.length, first: p.first, last: p.last, fieldCoverage: p.fieldCoverage }, rows: p.rows as unknown as Array<Record<string, unknown>> }, { platform });
  if (r.status === "CONFLICT" || !r.datasetId) throw new QuantError("VERSION_EXISTS", "this dataset key and version already holds different content: a version is immutable, use a new version");
  return { status: r.status, datasetId: r.datasetId, rows: p.rows.length, instruments: p.instruments.length };
}

// ── strategy validation -> opportunity gate ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Step 15: what the live gate read and decided about the canonical regime, recorded on the opportunity link and the decision. */
export interface GateRegime { regimeVersion: string; timeframeSeconds: number; status: LiveRegimeReading["status"] | "NO_SOURCE" | "SOURCE_FAILED" | "RULE_UNREADABLE"; regime: Regime | null; barAt: string | null; verdict: "ALLOWED" | "EXCLUDED" | "UNKNOWN" | null; exclude: string[] | null; detail: string }
export interface GateRef { mode: "ENFORCE" | "ANNOTATE"; status: Eligibility["status"]; family: string | null; strategyId: string | null; strategyVersionId: string | null; strategyVersion: number | null; validationReportId: string | null; policyVersion: string | null; linkId: string | null; detail: string; regime: GateRegime | null }
const signalBarOf = (evidence: unknown): Date | null => {
  if (!Array.isArray(evidence)) return null;
  for (const e of evidence) { const r = e as Record<string, unknown> | null; if (r && r["kind"] === "setup" && typeof r["signalBarAt"] === "string") { const t = Date.parse(r["signalBarAt"]); if (Number.isFinite(t)) return new Date(t); } }
  return null;
};
/**
 * The canonical regime for one ELIGIBLE strategy version at decision time, and its rule's verdict. With a rule, anything short of a label refuses (fail closed): no bar source, a failing
 * source, too few, stale or unusable bars, INSUFFICIENT_DATA. Without a rule, the reading (when a source exists) is recorded for the learning engine and decides nothing.
 */
async function regimeAtDecision(db: Db, userId: string, versionId: string, candidate: { exchange?: string; underlying?: string }, evidence: unknown, bars: LiveBarSource | null, now: Date): Promise<{ rule: RegimeRule | null; regime: GateRegime | null }> {
  const v = await getQuantStrategyVersion(db, userId, versionId), rr = ruleOfDefinition(v?.definition), tfs = Array.isArray(v?.definition["timeframeSeconds"]) ? (v?.definition["timeframeSeconds"] as number[]) : [];
  const unknown = (tf: number, status: GateRegime["status"], detail: string, exclude: string[] | null): GateRegime => ({ regimeVersion: "quant-regime-v1", timeframeSeconds: tf, status, regime: null, barAt: null, verdict: exclude ? "UNKNOWN" : null, exclude, detail });
  if (rr === "UNREADABLE") return { rule: null, regime: unknown(tfs[0] ?? 0, "RULE_UNREADABLE", "the version's regime rule could not be read", []) };
  const tf = rr?.timeframeSeconds ?? tfs[0]; if (!tf) return { rule: rr, regime: null };
  const ex = rr ? [...rr.exclude] : null;
  if (!bars || !candidate.exchange || !candidate.underlying) return { rule: rr, regime: rr ? unknown(tf, "NO_SOURCE", "no live bar source is configured for the strategy's regime rule", ex) : null };
  let got: readonly BarInput[] | null;
  try { got = await bars({ exchange: candidate.exchange, underlying: candidate.underlying, intervalSeconds: tf, to: now, limit: 400 }); } catch { return { rule: rr, regime: unknown(tf, "SOURCE_FAILED", "the live bar source failed", ex) }; }
  // freshness: the latest completed bar of the rule's timeframe may open at most one interval before the candidate's signal bar (whatever the signal's own timeframe): with a current feed there is
  // always such a bar at decision time, and a decision is never taken on a regime older than its signal
  const sb = signalBarOf(evidence), r = liveRegime(got, { instrument: `${candidate.exchange}:${candidate.underlying}`, timeframeSeconds: tf, now, notBefore: sb ? new Date(sb.getTime() - tf * 1000) : null });
  return { rule: rr, regime: { regimeVersion: r.regimeVersion, timeframeSeconds: tf, status: r.status, regime: r.regime, barAt: r.barAt, verdict: rr ? (r.status === "OK" && r.regime ? regimeVerdict(rr, r.regime) : "UNKNOWN") : null, exclude: ex, detail: r.detail } };
}
/**
 * The gate the decision cycle calls for each (user, candidate): evaluates eligibility from the user's own strategies and RECORDS the finding (exact strategy version and validation report) before
 * any decision is made on it. OFF returns null (no gate). A database error propagates: the cycle then makes no decision for that account (fail closed).
 * Step 15: an ELIGIBLE version with a regime rule is then held to it on LIVE bars (`o.bars`), with the same `regimeAt` and `regimeVerdict` the backtest used: REGIME_EXCLUDED or REGIME_UNKNOWN.
 */
export function opportunityGate(db: Db, config: GateConfig = DEFAULT_GATE_CONFIG, now: () => Date = () => new Date(), o: { bars?: LiveBarSource | null } = {}): ((userId: string, candidate: { id: string; source: string; exchange?: string; underlying?: string }) => Promise<GateRef | null>) | null {
  if (config.mode === "OFF") return null;
  return async (userId, candidate) => {
    const evidence = candidate.source === "INDEPENDENT" ? await getCandidateEvidence(db, candidate.id) : null, at = now();
    const family = familyOfCandidate(candidate.source, evidence);
    let e: Eligibility = evaluateEligibility({ source: candidate.source, family, strategies: family ? await quantStrategyFacts(db, userId, family) : [], now: at, config }), regime: GateRegime | null = null;
    if (e.status === "ELIGIBLE" && e.strategyVersionId) {
      const r = await regimeAtDecision(db, userId, e.strategyVersionId, candidate, evidence, o.bars ?? null, at); regime = r.regime;
      if (regime?.verdict === "EXCLUDED") e = { ...e, status: "REGIME_EXCLUDED", detail: `${e.detail}; its regime rule excludes ${regime.regime} (${regime.timeframeSeconds}s bar ${regime.barAt})` };
      else if (regime?.verdict === "UNKNOWN") e = { ...e, status: "REGIME_UNKNOWN", detail: `${e.detail}; its regime rule needs the current regime: ${regime.detail}` };
    }
    const link = await recordQuantOpportunityLink(db, userId, { candidateId: candidate.id, family: family ?? (candidate.source === "INDEPENDENT" ? "UNKNOWN_SETUP" : candidate.source === "ADMIN_IDEA" ? "ADMIN_IDEA" : "CHANNEL_SIGNAL"), mode: config.mode, status: e.status, strategyId: e.strategyId, strategyVersionId: e.status === "NO_STRATEGY" ? null : e.strategyVersionId, validationReportId: e.validationReportId,
      detail: { detail: e.detail.slice(0, 300), policyVersion: e.policyVersion, strategyVersion: e.strategyVersion, maxValidationAgeDays: config.maxValidationAgeDays, considered: e.considered.slice(0, 5), ...(regime ? { regime } : {}) } });
    return { mode: config.mode as "ENFORCE" | "ANNOTATE", status: e.status, family: e.family, strategyId: e.strategyId, strategyVersionId: e.strategyVersionId, strategyVersion: e.strategyVersion, validationReportId: e.validationReportId, policyVersion: e.policyVersion, linkId: link.id, detail: e.detail,
      regime: regime ? { ...regime } : null };
  };
}
/** How the verdict of one stored run moves when each gate is made stricter or looser. Read-only. */
export async function runSensitivity(db: Tx, userId: string, runId: string, policy: ValidationPolicy = DEFAULT_VALIDATION_POLICY): Promise<ReturnType<typeof thresholdSensitivity> | null> {
  const r = await getQuantRun(db, userId, runId); if (!r || r.run.status !== "COMPLETED") return null;
  const ds = await getQuantDataset(db, userId, r.config.datasetId); if (!ds) return null;
  const spec = r.config.spec as { fees?: Array<{ sourceKind?: string }> }, replay = r.run.summary["split"] === "REPLAY";
  let signalProvenance: "REAL" | "FIXTURE" | "SIMULATED" | undefined;
  if (replay) { const st = await getQuantStrategyVersionSet(db, userId, r.config.strategyVersionId); signalProvenance = st ?? "FIXTURE"; }
  return thresholdSensitivity({ metrics: r.metrics, summary: r.run.summary as unknown as RunResult["summary"] }, { provenance: ds.provenance, datasetQuality: ds.quality, feeSources: [...new Set((spec.fees ?? []).map((f) => String(f.sourceKind)))], ...(signalProvenance ? { signalProvenance } : {}) }, policy);
}
async function getQuantStrategyVersionSet(db: Tx, userId: string, versionId: string): Promise<"REAL" | "FIXTURE" | "SIMULATED" | null> {
  const v = await getQuantStrategyVersion(db, userId, versionId), id = String(v?.definition["signalSetId"] ?? "");
  return UUID.test(id) ? (await getQuantSignalSet(db, userId, id))?.provenance ?? null : null;
}

// ── learning ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const metricNum = (m: Record<string, unknown> | null | undefined, k: string): number | null => { const v = m?.[k]; return typeof v === "number" && Number.isFinite(v) ? v : null; };
async function baselineFor(db: Tx, userId: string, reportId: string | null): Promise<{ baseline: Baseline; datasetId: string; intervalSeconds: number | null; sensitivity: unknown | null } | null> {
  if (!reportId) return null; const b = await quantBaselineOfReport(db, userId, reportId); if (!b || !b.oos) return null;
  return { datasetId: b.datasetId, intervalSeconds: b.intervalSeconds, sensitivity: b.sensitivity, baseline: { trades: metricNum(b.oos, "trades") ?? 0, winRate: metricNum(b.oos, "winRate"), expectancyR: metricNum(b.oos, "expectancyR"), profitFactor: metricNum(b.oos, "profitFactor"), maxDrawdownPct: metricNum(b.oos, "maxDrawdownPct"), reportId: b.reportId, runId: b.runId,
    regimeExpectancyR: Object.fromEntries(Object.entries(b.regimes).map(([k, m]) => [k, { trades: metricNum(m, "trades") ?? 0, expectancyR: metricNum(m, "expectancyR") }])) } };
}
/** The market regime at each outcome's entry, from the bars of the dataset the strategy was VALIDATED on (the same label definition). An outcome the dataset does not cover is NOT_AVAILABLE: never guessed. */
async function withRegimes(db: Tx, userId: string, rows: readonly QuantAttributedOutcomeRow[], data: { datasetId: string; intervalSeconds: number | null } | null, recorded = true): Promise<AttributedOutcome[]> {
  const cache = new Map<string, Series | null>();
  const seriesOf = async (instrument: string): Promise<Series | null> => {
    if (cache.has(instrument)) return cache.get(instrument) as Series | null; let s: Series | null = null;
    if (data && data.intervalSeconds) { try { const bars = await loadQuantBars(db, userId, { datasetId: data.datasetId, instrument, intervalSeconds: data.intervalSeconds, from: "1990-01-01T00:00:00Z", to: "2999-01-01T00:00:00Z", limit: QUANT_LIMITS.maxBars }); if (bars.length >= 150) s = prepareSeries(instrument, data.intervalSeconds, bars); } catch { s = null; } }
    cache.set(instrument, s); return s;
  };
  const out: AttributedOutcome[] = [];
  for (const r of rows) {
    // step 15: the regime the live gate RECORDED at decision time wins: same function, same version, read when the entry was decided. The lookup in the validation dataset's bars
    // below is the fallback for links recorded before regime readings existed (and for paper trades the dataset happens to cover); NOT_AVAILABLE otherwise, never guessed.
    let regime: string | null = recorded && r.decisionRegime && r.decisionRegime.regimeVersion === REGIME_VERSION && (!data?.intervalSeconds || r.decisionRegime.timeframeSeconds === data.intervalSeconds) ? r.decisionRegime.regime : null;
    if (regime === null && r.openedAt && r.underlying && r.exchange) { const s = await seriesOf(`${r.exchange}:${r.underlying}`), at = Date.parse(r.openedAt); if (s) { let lo = 0, hi = s.t.length; while (lo < hi) { const mid = (lo + hi) >> 1; if ((s.t[mid] as number) < at) lo = mid + 1; else hi = mid; } const i = lo - 1; if (i >= 0 && at - (s.t[i] as number) <= 5 * 86_400_000) regime = regimeAt(viewAt(s, i)).regime; } }
    out.push({ id: r.id, closedAt: r.closedAt, openedAt: r.openedAt, instrument: r.instrument, side: r.side, pnl: r.pnl, rMultiple: r.rMultiple, exitReason: r.exitReason, entryPrice: r.entryPrice, exitPrice: r.exitPrice, plannedEntryLow: r.plannedEntryLow, plannedEntryHigh: r.plannedEntryHigh, plannedStop: r.plannedStop, regime, quantity: r.quantity, exitIntendedPrice: r.exitIntendedPrice });
  }
  return out;
}
export interface StrategyLearning { strategyId: string; name: string; state: string; currentVersion: number; currentVersionId: string; report: LearningReport; versions: Array<{ version: number; versionId: string; attributed: number; live: ReturnType<typeof rollingOf>; validated: Baseline | null }>; sensitivity: unknown | null }
/**
 * The learning report of ONE strategy: its current version against its validated baseline, and every version's attributed paper outcomes side by side. Computed from stored rows; writes nothing.
 * `regimes: false` skips the market-regime attribution, which is the one expensive step (it loads the validation dataset's bars for every traded instrument): every outcome is then NOT_AVAILABLE and
 * no regime finding or regime proposal can arise. The list view uses it; the detail view and the worker cycle do not.
 */
export async function strategyLearning(db: Tx, userId: string, strategyId: string, o: { regimes?: boolean } = {}): Promise<StrategyLearning | null> {
  const d = await getQuantStrategy(db, userId, strategyId); if (!d) return null;
  const cur = d.versions.find((v) => v.version === d.strategy.currentVersion); if (!cur) return null;
  const fact = (await quantStrategyFacts(db, userId, null)).find((f) => f.strategyId === strategyId), base = await baselineFor(db, userId, fact?.pass?.reportId ?? null);
  const rows = await quantAttributedOutcomes(db, userId, { strategyId, limit: 5000 }), sameDefinition = new Set(d.versions.filter((v) => v.definitionSha256 === cur.definitionSha256).map((v) => v.id));
  const mine = await withRegimes(db, userId, rows.filter((r) => sameDefinition.has(r.strategyVersionId)), o.regimes === false ? null : base, o.regimes !== false);
  const versions = [];
  for (const v of d.versions.slice(0, 20)) { const vr = rows.filter((r) => r.strategyVersionId === v.id), rep = d.reports.find((r) => r.strategyVersionId === v.id && r.verdict === "PASS"), vb = rep ? await baselineFor(db, userId, rep.id) : null;
    versions.push({ version: v.version, versionId: v.id, attributed: vr.length, live: rollingOf(vr.map((r) => ({ ...r, regime: null }))), validated: vb?.baseline ?? null }); }
  return { strategyId, name: d.strategy.name, state: d.strategy.state, currentVersion: cur.version, currentVersionId: cur.id, report: analyseStrategy({ outcomes: mine, baseline: base?.baseline ?? null, strategyState: d.strategy.state, regimeTimeframeSeconds: base?.intervalSeconds ?? rows.find((x) => x.decisionRegime)?.decisionRegime?.timeframeSeconds ?? null }), versions, sensitivity: base?.sensitivity ?? null };
}
export async function compareStrategyVersions(db: Tx, userId: string, strategyId: string, a: number, b: number): Promise<ReturnType<typeof compareVersions> | null> {
  const l = await strategyLearning(db, userId, strategyId); if (!l) return null; const va = l.versions.find((v) => v.version === a), vb = l.versions.find((v) => v.version === b); if (!va || !vb) return null;
  return compareVersions({ version: a, baseline: va.validated, live: va.live }, { version: b, baseline: vb.validated, live: vb.live });
}
export interface LearningCycleConfig { enabled: boolean; maxUsers: number }
export function loadLearningCycleConfig(env: Record<string, string | undefined> = process.env): LearningCycleConfig & { intervalMs: number } {
  const b = env["TWINS_QUANT_LEARNING_ENABLED"]; if (b !== undefined && b !== "" && b !== "true" && b !== "false") throw new Error('TWINS_QUANT_LEARNING_ENABLED must be exactly "true" or "false"');
  const v = env["TWINS_QUANT_LEARNING_INTERVAL_MS"], ms = v === undefined || v === "" ? 300_000 : Number(v); if (!Number.isInteger(ms) || ms < 10_000 || ms > 86_400_000) throw new Error("TWINS_QUANT_LEARNING_INTERVAL_MS must be an integer between 10000 and 86400000");
  return { enabled: b === "true", maxUsers: 50, intervalMs: ms };
}
export interface LearningCycleReport { skipped: string | null; users: number; strategies: number; findings: number; proposals: number; failed: number }
/**
 * WORKER CYCLE: for each user's strategies that have fed paper opportunities, compute the learning report and STORE what is new: a DEGRADATION finding when a test fires, and the proposals that
 * follow. It writes findings only. It never moves a strategy, never edits a version and never touches an opportunity or a decision: a person reviews every proposal.
 * A finding is stored once per (version, tests, ten-trade bucket), and a proposal is not repeated while an earlier one for the same version is still waiting for review.
 */
export async function runStrategyLearningCycle(d: { db: Db; config: LearningCycleConfig; only?: readonly string[] }): Promise<LearningCycleReport> {
  const out: LearningCycleReport = { skipped: null, users: 0, strategies: 0, findings: 0, proposals: 0, failed: 0 };
  if (!d.config.enabled) return { ...out, skipped: "DISABLED" };
  const users = d.only ? [...d.only] : (await d.db.execute(sql`select a_user_id from twins_list_active_account_users(${d.config.maxUsers})`)).rows.map((q) => (q as Record<string, unknown>)["a_user_id"] as string);
  for (const userId of users) {
    try {
      const strategies = await quantStrategiesWithLinks(d.db, userId); if (strategies.length === 0) continue; out.users++;
      for (const s of strategies) {
        const l = await strategyLearning(d.db, userId, s.strategyId); if (!l) continue; out.strategies++;
        if (l.report.status !== "ASSESSED") continue;
        const vid = l.currentVersionId, bucket = Math.floor(l.report.verifiable / 10), ref = { strategyId: s.strategyId, strategyVersionId: vid, policyVersion: LEARNING_POLICY_VERSION };
        if (l.report.signals.length > 0 && (await insertQuantLearningFinding(d.db, userId, { ...ref, kind: "DEGRADATION", severity: l.report.severity, dedupeKey: `deg:${vid}:${l.report.signals.map((x) => x.code).sort().join(".")}:${bucket}`, summary: `${l.report.signals.map((x) => x.code).join(", ")} over ${l.report.verifiable} attributed paper trades`.slice(0, 400), evidence: { signals: l.report.signals, overall: l.report.overall, rolling: l.report.rolling, baseline: l.report.baseline, minTrades: LEARNING_POLICY.minTrades } }))) out.findings++;
        if (l.report.proposals.length === 0) continue;
        const waiting = (await listQuantLearningFindings(d.db, userId, { strategyId: s.strategyId, kinds: ["SUSPENSION_PROPOSAL", "IMPROVEMENT_PROPOSAL"], limit: 100 })).filter((f) => f.strategyVersionId === vid && !f.review);
        for (const p of l.report.proposals) { const tag = p.kind === "IMPROVEMENT_PROPOSAL" ? String(p.evidence["regime"] ?? "x").replace(/[^A-Za-z0-9_]/g, "_") : "all";
          if (waiting.some((f) => f.kind === p.kind && (p.kind === "SUSPENSION_PROPOSAL" || f.evidence["regime"] === p.evidence["regime"]))) continue;
          if (await insertQuantLearningFinding(d.db, userId, { ...ref, kind: p.kind, severity: p.kind === "SUSPENSION_PROPOSAL" ? "ALERT" : "WATCH", dedupeKey: `${p.kind === "SUSPENSION_PROPOSAL" ? "sus" : "imp"}:${vid}:${tag}:${bucket}`, summary: p.summary.slice(0, 400), evidence: { ...p.evidence, sensitivity: p.kind === "IMPROVEMENT_PROPOSAL" ? l.sensitivity : undefined } })) out.proposals++; }
      }
    } catch { out.failed++; }
  }
  return out;
}
/**
 * A PERSON's decision on a proposal. DISMISSED records the reason and changes nothing. ACCEPTED on a suspension proposal moves the strategy to SUSPENDED through the ordinary lifecycle (as the
 * user, under the same rules as any transition); ACCEPTED on an improvement proposal records the decision only: the new version is the person's to write and to validate.
 */
export async function reviewFinding(db: Tx, userId: string, findingId: string, o: { decision: unknown; reason: unknown }): Promise<{ finding: QuantLearningFindingRow; applied: { to: string } | null; notApplied: string | null }> {
  if (o.decision !== "ACCEPTED" && o.decision !== "DISMISSED") throw new QuantError("VALIDATION", "decision");
  const reason = reasonText(o.reason), r = await reviewQuantLearningFinding(db, userId, findingId, { decision: o.decision, reason, actor: `user:${userId.slice(0, 8)}` });
  if (r.status === "NOT_FOUND" || !r.finding) throw new QuantError("NOT_FOUND");
  if (r.status !== "RECORDED") throw new QuantError(r.status);
  if (o.decision !== "ACCEPTED" || r.finding.kind !== "SUSPENSION_PROPOSAL") return { finding: r.finding, applied: null, notApplied: null };
  const d = await getQuantStrategy(db, userId, r.finding.strategyId); if (!d) return { finding: r.finding, applied: null, notApplied: "NOT_FOUND" };
  const problem = transitionProblem(d.strategy.state as StrategyState, "SUSPENDED", "USER", { hasVersion: true, passReportForCurrentVersion: true }); if (problem) return { finding: r.finding, applied: null, notApplied: `${problem} (the strategy is ${d.strategy.state})` };
  try { await transitionStrategy(db, userId, r.finding.strategyId, { to: "SUSPENDED", reason: `accepted degradation proposal: ${reason}`.slice(0, 400) }); return { finding: r.finding, applied: { to: "SUSPENDED" }, notApplied: null }; }
  catch (e) { return { finding: r.finding, applied: null, notApplied: e instanceof QuantError ? e.code : "ERROR" }; }
}
export async function rollbackStrategy(db: Tx, userId: string, strategyId: string, o: { toVersion: unknown; reason: unknown }, gate: GateConfig = DEFAULT_GATE_CONFIG, now: () => Date = () => new Date()): Promise<{ newVersion: number; state: string; carriedReportId: string | null }> {
  if (typeof o.toVersion !== "number" || !Number.isInteger(o.toVersion) || o.toVersion < 1) throw new QuantError("VALIDATION", "toVersion");
  const r = await rollbackQuantStrategy(db, userId, strategyId, { toVersion: o.toVersion, reason: reasonText(o.reason), actor: `user:${userId.slice(0, 8)}`, now: now(), maxAgeDays: gate.maxValidationAgeDays });
  if (r.status !== "ROLLED_BACK" || r.newVersion === null || r.state === null) throw new QuantError(r.status === "ROLLED_BACK" ? "ERROR" : r.status);
  return { newVersion: r.newVersion, state: r.state, carriedReportId: r.carriedReportId };
}
