import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { PlatformError, authorize, ownerScope, toErrorBody, type Permission } from "@twins/types";
import type { AuthService } from "@twins/auth";
import { loadQuantBars, countQuantSignalSets, getQuantDataset, getQuantRun, getQuantSignalSet, getQuantStrategy, listQuantConfigs, listQuantDatasets, listQuantFeeSchedules, listQuantInstruments, listSizingTerms, listQuantLearningFindings, listQuantOpportunityLinks, listQuantRuns, listQuantSignalOutcomes, listQuantSignalSetRuns, listQuantSignalSets, listQuantSignals, listQuantStrategies, listQuantTrades,
  quantOptionCoverage, quantStrategiesWithLinks, quantStrategyFacts, quantUsage, requestQuantRunCancel, type Db, type QuantTradeRow } from "@twins/database";
import { CONFIDENCE_FACTORS, CSV_LIMITS, DATASET_FORMAT, DEFAULT_GATE_CONFIG, DEFAULT_VALIDATION_POLICY, ELIGIBILITY_VERSION, ENGINE_VERSION, FEES_FORMAT, LEARNING_POLICY, LEARNING_POLICY_VERSION, METRICS_VERSION, OPTIONS_FORMAT, OUTCOME_CLASSES, PROVIDER_CANDLE_SUPPORT, QUANT_LIMITS, QuantError, RECONSTRUCTION_VERSION, REGIME_VERSION, REPLAY_VERSION, SIGNAL_FORMAT, SIZING_TERMS_FORMAT, SIGNAL_LIMITS, STRATEGY_CATEGORIES, STRATEGY_STATES, TERMS_FORMAT,
  addStrategyVersion, createRun, createSignalReplay, createStrategy, reviewSignalMessage, signalReviewQueue, dhanCandleSource, families, importCsvDataset, importDataset, importOptionSnapshots, importProviderDataset, importSignalSet, replayParameters, reviewFinding, rollbackStrategy, runSensitivity, saveFeeSchedules, saveInstrumentTerms, saveSizingTerms, setupEvidence, strategyLearning, transitionStrategy,
  chartIndicators, buildKnowledgeModel, knowledgeModel, knowledgeOverview, publishKnowledgeModel, withdrawKnowledgeModel, type CandleProvider, type GateConfig, type HistoricalCandleSource, type ValidationPolicy } from "@twins/quant";
import type { SnapshotConfig } from "@twins/agents";
import { applyContractMaster, contractMasterOverview, INSTRUMENT_MASTER_IMPORT_FORMAT, InstrumentMasterApplyError, InstrumentMasterImportError, previewContractMasterImport } from "@twins/signals";
import { bearerSessionToken, requireAdmin, requireSession } from "./authApi.js";
import { body, limit, query, uuid } from "./userApi.js";

/**
 * R5 QUANT RESEARCH routes: datasets, research strategies and their versions, backtest configurations and runs, trades, statistics and validation reports. Session-protected and owner-scoped like
 * every private route: identity is the verified session, never the body or the query. Permissions: `quant:read` (view) and `quant:write` (import, create, queue, cancel, move a strategy). An ADMIN
 * holds neither (they are private permissions), so an administrator receives 404, never another user's research.
 * A backtest is QUEUED here and executed by the worker; no route simulates, and no route can place, size or approve a trade. PAPER research only.
 */
const REFUSAL: Record<string, "VALIDATION" | "NOT_FOUND" | "CONFLICT"> = { NOT_AWAITING_REVIEW: "CONFLICT", LINK_TARGET_NOT_USABLE: "CONFLICT", ALREADY_REVIEWED: "CONFLICT", NOT_A_PROPOSAL: "CONFLICT", UNKNOWN_VERSION: "CONFLICT", ALREADY_CURRENT: "CONFLICT", NOT_FOUND: "NOT_FOUND", QUOTA: "CONFLICT", VERSION_EXISTS: "CONFLICT", RETIRED: "CONFLICT", ILLEGAL_TRANSITION: "CONFLICT", SYSTEM_ONLY_TRANSITION: "CONFLICT", HUMAN_ONLY_TRANSITION: "CONFLICT", NO_VERSION: "CONFLICT", NO_PASSING_VALIDATION: "CONFLICT", SERIES_NOT_IN_DATASET: "CONFLICT", NO_COMPLETED_REPLAY: "CONFLICT", KNOWLEDGE_EMPTY: "CONFLICT", NOT_REAL_DATA: "CONFLICT", NOT_PUBLISHED: "CONFLICT", SNAPSHOT_WRITE_FAILED: "CONFLICT", DIFF_MISMATCH: "CONFLICT", DIFF_BLOCKED: "CONFLICT" /* step 45: the contract master changed since the dry run, or the diff has a blocker */ };
const translate = (e: unknown): unknown => {
  if (!(e instanceof QuantError)) return e;
  const kind = REFUSAL[e.code] ?? "VALIDATION", detail = e.message.includes(": ") ? e.message.slice(e.message.indexOf(": ") + 2).slice(0, 160) : null;
  return new PlatformError(kind, kind === "NOT_FOUND" ? "not found" : kind === "CONFLICT" ? "not possible in the current state" : "the request is not valid", kind === "NOT_FOUND" ? [] : [e.code.toLowerCase(), ...(detail ? [detail] : [])]);
};
/** What the routes need. The real implementation is `quantApiFromDb`; route tests substitute a double. Every method takes the user id of the verified session. */
export interface QuantApi {
  overview(u: string): Promise<unknown>; datasets(u: string): Promise<unknown[]>; dataset(u: string, id: string): Promise<unknown | null>; importDataset(u: string, raw: unknown): Promise<{ status: "CREATED" | "EXISTS"; dataset: unknown }>;
  strategies(u: string): Promise<unknown[]>; strategy(u: string, id: string): Promise<unknown | null>; createStrategy(u: string, o: { name: unknown; category: unknown; hypothesis: unknown }): Promise<{ strategy: unknown; created: boolean }>;
  addVersion(u: string, id: string, definition: unknown): Promise<{ status: "CREATED" | "UNCHANGED"; version: unknown }>; transition(u: string, id: string, o: { to: unknown; reason: unknown }): Promise<unknown>;
  configs(u: string): Promise<unknown[]>; runs(u: string, limit: number): Promise<unknown[]>; run(u: string, id: string): Promise<unknown | null>; trades(u: string, id: string, o: { afterSeq: number; limit: number }): Promise<Array<Pick<QuantTradeRow, "seq">>>;
  createRun(u: string, o: { strategyVersionId: string; datasetId: string; name: unknown; spec: unknown }): Promise<unknown>; cancel(u: string, id: string): Promise<unknown | null>;
  /** The run's first instrument as candles (at most 5 000, from the run's own dataset and window) with each trade's entry and exit, for the chart. Null: not the caller's run. */
  chart?(u: string, id: string, tfSeconds?: number): Promise<unknown | null>;
  // R5 (continued): signal histories, the data centre, opportunity validation status, learning
  signalSets(u: string): Promise<unknown>; signalSet(u: string, id: string): Promise<unknown | null>; signals(u: string, id: string, o: { afterSeq: number; limit: number; relation: string | null; state: string | null }): Promise<Array<{ seq: number }> | null>; importSignalSet(u: string, raw: unknown): Promise<{ status: "CREATED" | "EXISTS"; set: unknown }>;
  replay(u: string, id: string, o: { datasetId: string; name: unknown; spec: unknown; parameters: unknown }): Promise<unknown>;
  /** WS-6: the review queue of one signal history, and one hand review of a message in it (append-only; null when the history is not the caller's). */
  reviewQueue(u: string, id: string): Promise<unknown | null>; reviewSignal(u: string, id: string, o: { sourceRef: unknown; resolution: unknown; linkToRef?: unknown; reason: unknown }): Promise<unknown | null>; outcomes(u: string, runId: string, o: { limit: number; outcome: string | null }): Promise<unknown[] | null>; sensitivity(u: string, runId: string): Promise<unknown | null>;
  dataCentre(u: string): Promise<unknown>; importCsv(u: string, raw: unknown): Promise<{ status: "CREATED" | "EXISTS"; dataset: unknown }>; importProvider(u: string, o: { provider: unknown; datasetKey: unknown; version: unknown; request: unknown }): Promise<unknown>;
  saveInstruments(u: string, raw: unknown): Promise<unknown>; saveFees(u: string, raw: unknown): Promise<unknown>; importOptions(u: string, raw: unknown): Promise<{ status: "CREATED" | "EXISTS" }>; optionCoverage(u: string): Promise<unknown>;
  opportunityLinks(u: string): Promise<unknown>; learning(u: string): Promise<unknown>; strategyLearning(u: string, id: string): Promise<unknown | null>;
  review(u: string, findingId: string, o: { decision: unknown; reason: unknown }): Promise<unknown>; rollback(u: string, id: string, o: { toVersion: unknown; reason: unknown }): Promise<unknown>;
  /** ADMIN: stores PLATFORM reference data. `u` is the administrator's own verified user id; the database refuses the insert unless that user is an active ADMIN. */
  platformIngest(u: string, kind: unknown, payload: unknown): Promise<unknown>; platformData(u: string): Promise<unknown>;
  /** D32: learned signal knowledge (build, read, publish to the research agents, withdraw). Optional so route doubles without it answer 404. */
  knowledge?: { overview(u: string): Promise<unknown>; model(u: string, id: string): Promise<unknown | null>; build(u: string, o: { name: unknown; setIds: unknown }): Promise<{ status: "CREATED" | "EXISTS"; model: unknown }>; publish(u: string, id: string, o: { reason: unknown }): Promise<unknown>; withdraw(u: string, id: string, o: { reason: unknown }): Promise<unknown> };
}
export interface QuantApiOptions { policy?: ValidationPolicy; gate?: GateConfig; /** where published knowledge is written (the research agents' snapshot directory); default: the agents' own configuration */ snapshot?: SnapshotConfig; /** an authenticated historical-candle source for one user and provider, or null. Absent in this deployment: no external market-data call is made without explicit authorisation. */ candleSource?: (userId: string, provider: CandleProvider) => Promise<HistoricalCandleSource | null> }
export const quantApiFromDb = (db: Db, opt: QuantApiOptions = {}): QuantApi => { const policy = opt.policy ?? DEFAULT_VALIDATION_POLICY, gate = opt.gate ?? DEFAULT_GATE_CONFIG; return ({
  overview: async (u) => ({ usage: await quantUsage(db, u), limits: QUANT_LIMITS, families: families(), categories: STRATEGY_CATEGORIES, states: STRATEGY_STATES, versions: { engine: ENGINE_VERSION, metrics: METRICS_VERSION, regime: REGIME_VERSION, validation: policy.policyVersion }, validationThresholds: policy.thresholds, setupEvidence: await setupEvidence(db, u), tradingMode: "PAPER_RESEARCH_ONLY" }),
  datasets: (u) => listQuantDatasets(db, u), dataset: (u, id) => getQuantDataset(db, u, id), importDataset: (u, raw) => importDataset(db, u, raw),
  strategies: (u) => listQuantStrategies(db, u), strategy: (u, id) => getQuantStrategy(db, u, id), createStrategy: (u, o) => createStrategy(db, u, o), addVersion: (u, id, d) => addStrategyVersion(db, u, id, d), transition: (u, id, o) => transitionStrategy(db, u, id, o),
  chart: async (u, id, tfSeconds) => {
    const r = await getQuantRun(db, u, id); if (!r) return null;
    const spec = r.config.spec as { instruments?: unknown; intervalSeconds?: unknown; from?: unknown; to?: unknown }, trades = await listQuantTrades(db, u, id, { afterSeq: -1, limit: 2000 });
    const instrument = Array.isArray(spec.instruments) && typeof spec.instruments[0] === "string" ? spec.instruments[0] : (trades[0]?.instrument ?? null), interval = Number(spec.intervalSeconds);
    const ds = (await getQuantDataset(db, u, r.config.datasetId)) as { provenance?: string } | null, base = { runId: id, instrument, intervalSeconds: Number.isInteger(interval) && interval > 0 ? interval : null, provenance: ds?.provenance ?? null };
    if (!instrument || base.intervalSeconds === null) return { ...base, bars: [], trades: [], truncated: false };
    const bars = await loadQuantBars(db, u, { datasetId: r.config.datasetId, instrument, intervalSeconds: base.intervalSeconds, from: typeof spec.from === "string" ? spec.from : "1970-01-01T00:00:00Z", to: typeof spec.to === "string" ? spec.to : new Date().toISOString(), limit: 5001 });
    // Phase 05: indicators, levels and higher timeframes are computed HERE from the stored bars (the browser only plots). A timeframe is a whole multiple of the run's interval, at most one week.
    const baseSecs = base.intervalSeconds, want = tfSeconds ?? baseSecs;
    if (want % baseSecs !== 0 || want > 7 * 86_400) throw new PlatformError("VALIDATION", "the timeframe must be a whole multiple of the run's interval, at most one week", ["tf:INVALID"]);
    const kept = bars.slice(0, 5000), candles = kept.map((b) => ({ t: new Date(b.t).toISOString(), o: Number(b.o), h: Number(b.h), l: Number(b.l), c: Number(b.c), v: b.v === null || b.v === undefined ? null : Number(b.v) }));
    const agg = chartIndicators.aggregate(candles, baseSecs, want / baseSecs), span = want * 1000, snap = (iso: string): string => new Date(Math.floor(Date.parse(iso) / span) * span).toISOString();
    const timeframes = [baseSecs, 900, 3600, 86_400].filter((x, i, a) => x >= baseSecs && x % baseSecs === 0 && a.indexOf(x) === i).sort((a, b) => a - b);
    return { ...base, intervalSeconds: want, baseIntervalSeconds: baseSecs, timeframes, partialLast: agg.partialLast, truncated: bars.length > 5000, indicatorsVersion: chartIndicators.CHART_INDICATORS_VERSION,
      bars: want === baseSecs ? kept : agg.bars.map((b) => ({ t: b.t, o: String(b.o), h: String(b.h), l: String(b.l), c: String(b.c), v: b.v === null ? null : String(b.v) })),
      indicators: chartIndicators.indicators(agg.bars), levels: chartIndicators.levels(agg.bars),
      trades: trades.filter((t) => t.instrument === instrument).map((t) => ({ seq: t.seq, segment: t.segment, side: t.side, entryAt: t.entryAt, entryPrice: t.entryPrice, exitAt: t.exitAt, exitPrice: t.exitPrice, exitReason: t.exitReason, netPnl: t.netPnl, entryBarAt: snap(t.entryAt), exitBarAt: snap(t.exitAt) })) };
  },
  configs: (u) => listQuantConfigs(db, u), runs: (u, n) => listQuantRuns(db, u, n), run: (u, id) => getQuantRun(db, u, id), trades: (u, id, o) => listQuantTrades(db, u, id, o), createRun: (u, o) => createRun(db, u, o), cancel: (u, id) => requestQuantRunCancel(db, u, id),
  signalSets: async (u) => ({ sets: await listQuantSignalSets(db, u), usage: await countQuantSignalSets(db, u), limits: { maxSignalSets: QUANT_LIMITS.maxSignalSets, maxSignalMessages: QUANT_LIMITS.maxSignalMessages, maxMessagesPerSet: SIGNAL_LIMITS.maxMessages }, formats: { structured: SIGNAL_FORMAT, telegram: "Telegram Desktop chat export (result.json)" }, versions: { reconstruction: RECONSTRUCTION_VERSION, replay: REPLAY_VERSION }, confidenceFactors: CONFIDENCE_FACTORS, outcomeClasses: OUTCOME_CLASSES, replayParameters: replayParameters() }),
  signalSet: async (u, id) => { const set = await getQuantSignalSet(db, u, id); return set ? { set, runs: await listQuantSignalSetRuns(db, u, id) } : null; },
  signals: async (u, id, o) => ((await getQuantSignalSet(db, u, id)) ? listQuantSignals(db, u, id, o) : null), importSignalSet: (u, raw) => importSignalSet(db, u, raw),
  replay: (u, id, o) => createSignalReplay(db, u, id, o), reviewQueue: (u, id) => signalReviewQueue(db, u, id), reviewSignal: (u, id, o) => reviewSignalMessage(db, u, id, o), outcomes: async (u, runId, o) => ((await getQuantRun(db, u, runId)) ? listQuantSignalOutcomes(db, u, runId, o) : null), sensitivity: (u, runId) => runSensitivity(db, u, runId, policy),
  dataCentre: async (u) => ({ instruments: await listQuantInstruments(db, u, { limit: 500 }), fees: await listQuantFeeSchedules(db, u), providers: (Object.keys(PROVIDER_CANDLE_SUPPORT) as CandleProvider[]).map((p) => ({ provider: p, ...PROVIDER_CANDLE_SUPPORT[p], enabled: p !== "dhan" && !!opt.candleSource })), providerImport: opt.candleSource ? "ENABLED" : "DISABLED",
    formats: { bars: DATASET_FORMAT, instruments: TERMS_FORMAT, fees: FEES_FORMAT, options: OPTIONS_FORMAT }, csv: { ...CSV_LIMITS, columns: ["timestamp | datetime | date (+ time)", "open", "high", "low", "close", "volume (optional)", "oi | open_interest (optional)", "instrument | symbol (optional)"], timezones: ["IST", "UTC"] } }),
  importCsv: (u, raw) => importCsvDataset(db, u, raw),
  importProvider: async (u, o) => { const provider = o.provider; if (provider !== "kite" && provider !== "upstox" && provider !== "dhan") throw new QuantError("VALIDATION", "provider"); if (typeof o.datasetKey !== "string" || typeof o.version !== "string") throw new QuantError("VALIDATION", "datasetKey");
    const rq = o.request as Record<string, unknown> | null; if (!rq || typeof rq !== "object" || Array.isArray(rq) || typeof rq["instrument"] !== "string" || typeof rq["providerInstrumentId"] !== "string" || typeof rq["intervalSeconds"] !== "number" || typeof rq["from"] !== "string" || typeof rq["to"] !== "string") throw new QuantError("VALIDATION", "request");
    const source = provider === "dhan" ? dhanCandleSource : opt.candleSource ? await opt.candleSource(u, provider) : null;
    const r = await importProviderDataset(db, u, source, { datasetKey: o.datasetKey, version: o.version, request: { instrument: rq["instrument"], providerInstrumentId: rq["providerInstrumentId"], intervalSeconds: rq["intervalSeconds"], from: rq["from"], to: rq["to"] } });
    return "dataset" in r ? { status: r.status, reason: null, dataset: r.dataset } : { status: r.status, reason: r.reason, dataset: null }; },
  saveInstruments: (u, raw) => saveInstrumentTerms(db, u, raw), saveFees: (u, raw) => saveFeeSchedules(db, u, raw), importOptions: (u, raw) => importOptionSnapshots(db, u, raw), optionCoverage: async (u) => ({ ...(await quantOptionCoverage(db, u)), format: OPTIONS_FORMAT, realDataValidation: "BLOCKED", blockedBecause: "no licensed historical options dataset has been supplied; nothing is computed from a current option chain" }),
  opportunityLinks: async (u) => ({ gate: { mode: gate.mode, maxValidationAgeDays: gate.maxValidationAgeDays, version: ELIGIBILITY_VERSION, appliesTo: "INDEPENDENT" }, links: await listQuantOpportunityLinks(db, u, 100), strategies: await quantStrategyFacts(db, u, null), validation: { policyVersion: policy.policyVersion, thresholds: policy.thresholds, isDefault: policy.isDefault } }),
  learning: async (u) => { const ss = await quantStrategiesWithLinks(db, u), strategies = []; for (const s of ss.slice(0, 25)) { const l = await strategyLearning(db, u, s.strategyId, { regimes: false }); /* the list needs counts, the recent window and which tests fired: none of them depends on the regime, so the bars are not loaded here */ if (l) strategies.push({ strategyId: l.strategyId, name: l.name, state: l.state, currentVersion: l.currentVersion, status: l.report.status, severity: l.report.severity, attributed: l.report.attributed, verifiable: l.report.verifiable, unverifiable: l.report.unverifiable, signals: l.report.signals.map((x) => x.code), rolling: l.report.rolling, notes: l.report.notes }); }
    return { policy: { version: LEARNING_POLICY_VERSION, ...LEARNING_POLICY }, strategies, findings: await listQuantLearningFindings(db, u, { limit: 100 }) }; },
  knowledge: { overview: (u) => knowledgeOverview(db, u), model: (u, id) => knowledgeModel(db, u, id), build: (u, o) => buildKnowledgeModel(db, u, o),
    publish: (u, id, o) => publishKnowledgeModel(db, u, id, o, { actor: `user:${u}`, ...(opt.snapshot ? { snapshot: opt.snapshot } : {}) }), withdraw: (u, id, o) => withdrawKnowledgeModel(db, u, id, o, { actor: `user:${u}`, ...(opt.snapshot ? { snapshot: opt.snapshot } : {}) }) },
  strategyLearning: (u, id) => strategyLearning(db, u, id), review: (u, id, o) => reviewFinding(db, u, id, o), rollback: (u, id, o) => rollbackStrategy(db, u, id, o, gate),
  platformIngest: async (u, kind, payload) => {
    if (kind === "DATASET") { const r = await importDataset(db, u, payload, { platform: true }); return { kind, status: r.status, id: r.dataset.id, count: r.dataset.barCount }; }
    if (kind === "CSV") { const r = await importCsvDataset(db, u, payload, { platform: true }); return { kind, status: r.status, id: r.dataset.id, count: r.dataset.barCount }; }
    if (kind === "INSTRUMENTS") { const r = await saveInstrumentTerms(db, u, payload, { platform: true }); return { kind, status: r.inserted > 0 ? "CREATED" : "EXISTS", id: null, count: r.inserted }; }
    if (kind === "FEES") { const r = await saveFeeSchedules(db, u, payload, { platform: true }); return { kind, status: r.inserted > 0 ? "CREATED" : "EXISTS", id: null, count: r.inserted }; }
    if (kind === "SIZING_TERMS") { const r = await saveSizingTerms(db, u, payload); return { kind, status: r.inserted > 0 ? "CREATED" : "EXISTS", id: null, count: r.inserted }; } // D4: what sizing reads when no specification file is configured
    if (kind === "OPTIONS") { const r = await importOptionSnapshots(db, u, payload, { platform: true }); return { kind, status: r.status, id: r.datasetId, count: r.rows }; }
    // Step 45 (MD-03, migration 0104): a provider's instruments FILE updates the stored contract master. CONTRACT_MASTER_DIFF is the dry run (writes nothing; `count` = rows an apply would append);
    // CONTRACT_MASTER applies, and only with the dry run's diffSha256 sent back. Provider-listed data: no sizing term is created or changed. Nothing is fetched from any provider.
    if (kind === "CONTRACT_MASTER_DIFF" || kind === "CONTRACT_MASTER") {
      try {
        if (kind === "CONTRACT_MASTER_DIFF") { const r = await previewContractMasterImport(db, u, payload); return r.status === "EXISTS" ? { kind, status: "EXISTS", id: r.import.id, count: 0, import: r.import } : { kind, status: "DIFF", id: null, count: r.diff.rowsToWrite, carriedAs: r.carriedAs, file: r.file, diff: r.diff }; }
        const r = await applyContractMaster(db, u, payload); return { kind, status: r.status, id: r.import.id, count: r.status === "CREATED" ? r.rowsWritten : 0, import: r.import };
      } catch (e) { if (e instanceof InstrumentMasterImportError || e instanceof InstrumentMasterApplyError) throw new QuantError(e.code, e.detail); throw e; }
    }
    throw new QuantError("VALIDATION", "kind");
  },
  platformData: async (u) => { const sizingTerms = await sizingTermsView(db, u); return ({ datasets: (await listQuantDatasets(db, u)).filter((d) => d.visibility === "PLATFORM"), instruments: (await listQuantInstruments(db, u, { limit: 500 })).filter((i) => i.visibility === "PLATFORM"), fees: (await listQuantFeeSchedules(db, u)).filter((f) => f.visibility === "PLATFORM"), sizingTerms,
    // step 45: the stored contract master (what a provider's file listed), beside the sizing terms and compared with the ones in force. A report only: sizing reads `sizingTerms`, never this.
    contractMaster: await contractMasterOverview(db, u, { sizingInForce: sizingTerms.filter((t) => t.inForce) }), options: (await quantOptionCoverage(db, u)).datasets.filter((d) => d.visibility === "PLATFORM"), formats: { bars: DATASET_FORMAT, instruments: TERMS_FORMAT, fees: FEES_FORMAT, options: OPTIONS_FORMAT, sizingTerms: SIZING_TERMS_FORMAT, contractMaster: INSTRUMENT_MASTER_IMPORT_FORMAT }, sizingSource: process.env["TWINS_SPECS_FILE"] ? "FILE" : "DATABASE", licenceRule: "A platform dataset needs a licence note of at least 20 characters and its retrieval time. Simulated data is refused." }); },
}); };
/**
 * The sizing terms an administrator entered, each marked with whether it is the row that DECIDES today for its instrument (the latest start on or before today's IST date, and not ended), and whether
 * it is verified (only an OFFICIAL row is). Read-only; the same rule the sizing provider applies (`sizingTermInForce`), computed here over the listed rows so the screen and sizing cannot disagree.
 */
export async function sizingTermsView(db: Parameters<typeof listSizingTerms>[0], userId: string, now: Date = new Date()): Promise<Array<Awaited<ReturnType<typeof listSizingTerms>>[number] & { inForce: boolean; verified: boolean }>> {
  const rows = await listSizingTerms(db, userId), today = new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10), decides = new Map<string, string>();
  for (const r of rows) { const k = `${r.exchange}|${r.underlying}|${r.instrumentType}`, cur = decides.get(k); if (r.effectiveFrom <= today && (cur === undefined || (rows.find((x) => x.id === cur) as (typeof rows)[number]).effectiveFrom < r.effectiveFrom)) decides.set(k, r.id); }
  return rows.map((r) => ({ ...r, inForce: decides.get(`${r.exchange}|${r.underlying}|${r.instrumentType}`) === r.id && (r.effectiveTo === null || r.effectiveTo > today), verified: r.sourceKind === "OFFICIAL" }));
}
export function registerQuantRoutes(app: FastifyInstance, deps: { auth: AuthService; quant: QuantApi }): void {
  const { auth, quant } = deps;
  const send = (reply: FastifyReply, e: unknown): FastifyReply => { const { status, body: b } = toErrorBody(translate(e)); return reply.code(status).send(b); };
  const who = async (req: FastifyRequest, perm: Permission): Promise<string> => { const a = await auth.authenticate(bearerSessionToken(req.headers.authorization)); const userId = ownerScope(a.principal); authorize(a.principal, perm, userId); return userId; };
  type R = FastifyRequest<{ Params: Record<string, string>; Querystring: Record<string, string>; Body: unknown }>;
  const get = (path: string, perm: Permission, h: (u: string, req: R) => Promise<unknown>): void => { app.get(path, async (req, reply) => { try { return await h(await who(req, perm), req as R); } catch (e) { return send(reply, e); } }); };
  const post = (path: string, perm: Permission, h: (u: string, req: R, reply: FastifyReply) => Promise<unknown>, bodyLimit?: number): void => { app.post(path, bodyLimit ? { bodyLimit } : {}, async (req, reply) => { try { return await h(await who(req, perm), req as R, reply); } catch (e) { return send(reply, e); } }); };
  /** An id from a JSON body: it must be a string before it is pattern-checked (an object with its own toString must never reach a regular expression). */
  const sid = (v: unknown, name: string): string => { if (typeof v !== "string") throw new PlatformError("VALIDATION", "invalid id", [`invalid: ${name}`]); return uuid(v, name); };
  const found = <T>(v: T | null): T => { if (v === null) throw new PlatformError("NOT_FOUND", "not found"); return v; };

  get("/quant/overview", "quant:read", async (u, req) => { query(req, []); return quant.overview(u); });
  get("/quant/datasets", "quant:read", async (u, req) => { query(req, []); return { datasets: await quant.datasets(u) }; });
  get("/quant/datasets/:id", "quant:read", async (u, req) => { query(req, []); return { dataset: found(await quant.dataset(u, uuid(req.params["id"], "id"))) }; });
  // one dataset version per request; the body is the whole `twins-quant-bars-v1` document (bounded by DATASET_LIMITS and this route's own body limit)
  post("/quant/datasets", "quant:write", async (u, req, reply) => { const b = body(req, ["dataset"], ["dataset"]), r = await quant.importDataset(u, b["dataset"]); return reply.code(r.status === "CREATED" ? 201 : 200).send({ dataset: r.dataset, created: r.status === "CREATED" }); }, 24 * 1024 * 1024);
  get("/quant/strategies", "quant:read", async (u, req) => { query(req, []); return { strategies: await quant.strategies(u) }; });
  get("/quant/strategies/:id", "quant:read", async (u, req) => { query(req, []); return found(await quant.strategy(u, uuid(req.params["id"], "id"))); });
  post("/quant/strategies", "quant:write", async (u, req, reply) => { const b = body(req, ["name", "category", "hypothesis"], ["name", "category", "hypothesis"]), r = await quant.createStrategy(u, { name: b["name"], category: b["category"], hypothesis: b["hypothesis"] }); return reply.code(r.created ? 201 : 200).send(r); });
  post("/quant/strategies/:id/versions", "quant:write", async (u, req, reply) => { const b = body(req, ["definition"], ["definition"]), r = await quant.addVersion(u, uuid(req.params["id"], "id"), b["definition"]); return reply.code(r.status === "CREATED" ? 201 : 200).send({ version: r.version, created: r.status === "CREATED" }); });
  post("/quant/strategies/:id/transition", "quant:write", async (u, req, reply) => { const b = body(req, ["to", "reason"], ["to", "reason"]); return reply.code(200).send({ strategy: await quant.transition(u, uuid(req.params["id"], "id"), { to: b["to"], reason: b["reason"] }) }); });
  get("/quant/configs", "quant:read", async (u, req) => { query(req, []); return { configs: await quant.configs(u) }; });
  get("/quant/runs", "quant:read", async (u, req) => { const q = query(req, ["limit"]); return { runs: await quant.runs(u, limit(q["limit"], 50)) }; });
  get("/quant/runs/:id", "quant:read", async (u, req) => { query(req, []); return found(await quant.run(u, uuid(req.params["id"], "id"))); });
  get("/quant/runs/:id/chart", "quant:read", async (u, req) => { const q = query(req, ["tf"]), tf = q["tf"] === undefined ? undefined : Number(q["tf"]); if (tf !== undefined && (!Number.isInteger(tf) || tf < 60)) throw new PlatformError("VALIDATION", "invalid timeframe", ["tf:INVALID"]); if (!quant.chart) throw new PlatformError("NOT_FOUND", "not found"); return found(await quant.chart(u, uuid(req.params["id"], "id"), tf)); });
  get("/quant/runs/:id/trades", "quant:read", async (u, req) => { const q = query(req, ["after", "limit"]), after = q["after"] === undefined ? -1 : Number(q["after"]); if (!Number.isInteger(after) || after < -1) throw new PlatformError("VALIDATION", "after must be a sequence number"); const id = uuid(req.params["id"], "id"); found(await quant.run(u, id)); const lim = limit(q["limit"], 100), trades = await quant.trades(u, id, { afterSeq: after, limit: lim }); return { trades, nextAfter: trades.length === lim ? (trades[trades.length - 1]?.seq ?? null) : null }; });
  post("/quant/runs", "quant:write", async (u, req, reply) => { const b = body(req, ["strategyVersionId", "datasetId", "name", "spec"], ["strategyVersionId", "datasetId", "name", "spec"]); return reply.code(200).send(await quant.createRun(u, { strategyVersionId: sid(b["strategyVersionId"], "strategyVersionId"), datasetId: sid(b["datasetId"], "datasetId"), name: b["name"], spec: b["spec"] })); });
  post("/quant/runs/:id/cancel", "quant:write", async (u, req, reply) => { body(req, []); return reply.code(200).send({ run: found(await quant.cancel(u, uuid(req.params["id"], "id"))) }); });

  // ── R5 (continued) ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
  const word = (v: string | undefined, name: string): string | null => { if (v === undefined) return null; if (!/^[A-Z][A-Z0-9_]{1,30}$/.test(v)) throw new PlatformError("VALIDATION", "invalid filter", [`invalid: ${name}`]); return v; };
  const seq = (v: string | undefined): number => { const n = v === undefined ? -1 : Number(v); if (!Number.isInteger(n) || n < -1) throw new PlatformError("VALIDATION", "after must be a sequence number"); return n; };
  const BIG = 24 * 1024 * 1024;
  get("/quant/signal-sets", "quant:read", async (u, req) => { query(req, []); return quant.signalSets(u); });
  get("/quant/signal-sets/:id", "quant:read", async (u, req) => { query(req, []); return found(await quant.signalSet(u, uuid(req.params["id"], "id"))); });
  get("/quant/signal-sets/:id/signals", "quant:read", async (u, req) => { const q = query(req, ["after", "limit", "relation", "state"]), lim = limit(q["limit"], 100), signals = found(await quant.signals(u, uuid(req.params["id"], "id"), { afterSeq: seq(q["after"]), limit: lim, relation: word(q["relation"], "relation"), state: word(q["state"], "state") })); return { signals, nextAfter: signals.length === lim ? (signals[signals.length - 1]?.seq ?? null) : null }; });
  // one signal history per request: the user's own export, with their statement of the right to use it
  post("/quant/signal-sets", "quant:write", async (u, req, reply) => { const b = body(req, ["set"], ["set"]), r = await quant.importSignalSet(u, b["set"]); return reply.code(r.status === "CREATED" ? 201 : 200).send({ set: r.set, created: r.status === "CREATED" }); }, BIG);
  // WS-6: the review queue and one hand review. A review never edits a message: it is a separate, append-only record with a required reason, and only messages left NEEDS_REVIEW can be reviewed.
  get("/quant/signal-sets/:id/reviews", "quant:read", async (u, req) => { query(req, []); return found(await quant.reviewQueue(u, uuid(req.params["id"], "id"))); });
  post("/quant/signal-sets/:id/reviews", "quant:write", async (u, req, reply) => { const b = body(req, ["sourceRef", "resolution", "linkToRef", "reason"], ["sourceRef", "resolution", "reason"]); return reply.code(200).send(found(await quant.reviewSignal(u, uuid(req.params["id"], "id"), { sourceRef: b["sourceRef"], resolution: b["resolution"], linkToRef: b["linkToRef"], reason: b["reason"] }))); });
  post("/quant/signal-sets/:id/replay", "quant:write", async (u, req, reply) => { const b = body(req, ["datasetId", "name", "spec", "parameters"], ["datasetId", "name", "spec"]); return reply.code(200).send(await quant.replay(u, uuid(req.params["id"], "id"), { datasetId: sid(b["datasetId"], "datasetId"), name: b["name"], spec: b["spec"], parameters: b["parameters"] })); });
  get("/quant/runs/:id/outcomes", "quant:read", async (u, req) => { const q = query(req, ["limit", "outcome"]); return { outcomes: found(await quant.outcomes(u, uuid(req.params["id"], "id"), { limit: limit(q["limit"], 200), outcome: word(q["outcome"], "outcome") })) }; });
  get("/quant/runs/:id/sensitivity", "quant:read", async (u, req) => { query(req, []); return found(await quant.sensitivity(u, uuid(req.params["id"], "id"))); });
  get("/quant/data-centre", "quant:read", async (u, req) => { query(req, []); return quant.dataCentre(u); });
  post("/quant/datasets/csv", "quant:write", async (u, req, reply) => { const b = body(req, ["file"], ["file"]), r = await quant.importCsv(u, b["file"]); return reply.code(r.status === "CREATED" ? 201 : 200).send({ dataset: r.dataset, created: r.status === "CREATED" }); }, BIG);
  post("/quant/datasets/provider", "quant:write", async (u, req, reply) => { const b = body(req, ["provider", "datasetKey", "version", "request"], ["provider", "datasetKey", "version", "request"]); return reply.code(200).send(await quant.importProvider(u, { provider: b["provider"], datasetKey: b["datasetKey"], version: b["version"], request: b["request"] })); });
  post("/quant/instruments", "quant:write", async (u, req, reply) => { const b = body(req, ["terms"], ["terms"]); return reply.code(200).send(await quant.saveInstruments(u, b["terms"])); }, 4 * 1024 * 1024);
  post("/quant/fees", "quant:write", async (u, req, reply) => { const b = body(req, ["fees"], ["fees"]); return reply.code(200).send(await quant.saveFees(u, b["fees"])); });
  post("/quant/options", "quant:write", async (u, req, reply) => { const b = body(req, ["options"], ["options"]), r = await quant.importOptions(u, b["options"]); return reply.code(r.status === "CREATED" ? 201 : 200).send({ ...r, created: r.status === "CREATED" }); }, BIG);
  get("/quant/options/coverage", "quant:read", async (u, req) => { query(req, []); return quant.optionCoverage(u); });
  get("/quant/opportunity-links", "quant:read", async (u, req) => { query(req, []); return quant.opportunityLinks(u); });
  get("/quant/learning", "quant:read", async (u, req) => { query(req, []); return quant.learning(u); });
  get("/quant/learning/strategies/:id", "quant:read", async (u, req) => { query(req, []); return found(await quant.strategyLearning(u, uuid(req.params["id"], "id"))); });
  post("/quant/learning/findings/:id/review", "quant:write", async (u, req, reply) => { const b = body(req, ["decision", "reason"], ["decision", "reason"]); return reply.code(200).send(await quant.review(u, uuid(req.params["id"], "id"), { decision: b["decision"], reason: b["reason"] })); });
  post("/quant/strategies/:id/rollback", "quant:write", async (u, req, reply) => { const b = body(req, ["toVersion", "reason"], ["toVersion", "reason"]); return reply.code(200).send(await quant.rollback(u, uuid(req.params["id"], "id"), { toVersion: b["toVersion"], reason: b["reason"] })); });

  // D32: learned signal knowledge. Building stores a model; only an explicit publish (with a reason) reaches the research agents, and only for a model built from REAL histories.
  const kn = () => { if (!quant.knowledge) throw new PlatformError("NOT_FOUND", "not found"); return quant.knowledge; };
  get("/quant/knowledge", "quant:read", async (u, req) => { query(req, []); return kn().overview(u); });
  get("/quant/knowledge/:id", "quant:read", async (u, req) => { query(req, []); return { model: found(await kn().model(u, uuid(req.params["id"], "id"))) }; });
  post("/quant/knowledge", "quant:write", async (u, req, reply) => { const b = body(req, ["name", "setIds"], ["name", "setIds"]), r = await kn().build(u, { name: b["name"], setIds: b["setIds"] }); return reply.code(r.status === "CREATED" ? 201 : 200).send({ model: r.model, created: r.status === "CREATED" }); });
  post("/quant/knowledge/:id/publish", "quant:write", async (u, req, reply) => { const b = body(req, ["reason"], ["reason"]); return reply.code(200).send(await kn().publish(u, uuid(req.params["id"], "id"), { reason: b["reason"] })); });
  post("/quant/knowledge/:id/withdraw", "quant:write", async (u, req, reply) => { const b = body(req, ["reason"], ["reason"]); return reply.code(200).send(await kn().withdraw(u, uuid(req.params["id"], "id"), { reason: b["reason"] })); });

  // PLATFORM reference data: ADMIN role only (a role check, like every /admin route). The administrator can add shared market reference data; they still cannot read any trader's research.
  const admin = async (req: FastifyRequest): Promise<string> => { const p = requireAdmin(await requireSession(auth, req)); if (p.kind !== "user") throw new PlatformError("FORBIDDEN", "not permitted"); return p.userId; };
  app.get("/admin/quant/platform", async (req, reply) => { try { query(req, []); return reply.code(200).send(await quant.platformData(await admin(req))); } catch (e) { return send(reply, e); } });
  // Phase C (security audit SE-31, owner decision recorded in docs/twins/PHASEC_SECURITY.md): APPLYING a contract-master file changes platform-wide reference data for every administrator's traders,
  // so, like the platform-wide policies (finding 1), only the platform owner (SUPER_ADMIN) applies it; any administrator may still run the dry run (CONTRACT_MASTER_DIFF), which writes nothing.
  const CONTRACT_MASTER_APPLY_OWNER_ONLY = true;
  app.post("/admin/quant/platform", { bodyLimit: BIG }, async (req, reply) => {
    try {
      const p = requireAdmin(await requireSession(auth, req)); if (p.kind !== "user") throw new PlatformError("FORBIDDEN", "not permitted");
      const b = body(req, ["kind", "payload"], ["kind", "payload"]);
      if (CONTRACT_MASTER_APPLY_OWNER_ONLY && b["kind"] === "CONTRACT_MASTER" && !p.roles.includes("SUPER_ADMIN")) throw new PlatformError("FORBIDDEN", "only the platform owner applies a contract master");
      return reply.code(200).send(await quant.platformIngest(p.userId, b["kind"], b["payload"]));
    } catch (e) { return send(reply, e); }
  });
}
