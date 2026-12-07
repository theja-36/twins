/**
 * OWNER REQUEST, 5 Dec 2026: "when a signal comes in, do all the agents work or not? Create dummy data yourself and test the agents fully, end to end."
 *
 * ONE synthetic Telegram signal (and four companions) driven through EVERY real stage on REAL PostgreSQL, with the functions the production processes call, wired the way the worker
 * (services/worker/src/index.ts runPipelineStages) and the API wire them:
 *   1 intake      the capture client's POST /internal/ingest/telegram-user (real route, real validator, real durable outbox) -> the worker's outbox job (processSignalQueueJob) -> raw message + options claim
 *   2 candidacy   the worker's telegram_candidates cycle (runTelegramCandidateCycle) -> one TELEGRAM research candidate
 *   3 research    the pipeline tick's research stage (runResearchOnly) with the 13 production research agents (createProductionRegistry) over a SYNTHETIC owner-feed snapshot, plus the
 *                 deployment's own "advisory until sourced" configuration (advisoryUntilSourced) for the second signal: the five agents without a source must say so, never pass
 *   4 evaluation  runEvaluationCycle: the mandatory stop-loss validation, the per-trader risk assessment and sizing, the confidence strength (confidence-strength-v1)
 *   5 release     the administrator's review gate with the auto-release rule (0114, platform default: score >= 75), distribution under the traders' own policies
 *   6 traders     decisions and approval requests (runDecisionCycle + dispatchApprovalNotifications), one trader approves in the inbox (POST /inbox/:id/approve), the other's auto-execution
 *                 rule (runAutoExecutionCycle) approves and executes on PAPER; premium bars walk the positions to their targets and, for a third signal, to the stop (monitorPositions)
 *   7 outcomes    trade_outcomes written by the close, the daily net P&L read, the outcome learning cycle (runLearningCycle) with its insights and calibration
 *   8 learned     signal history (archive import through the capture endpoints, evaluation, learning) -> the platform owner activates the rule set -> the opportunity scanner proposes an
 *                 INDEPENDENT candidate carrying learned_rule evidence -> research -> the same release gate -> distribution
 *   9 safety      the kill switch refuses intake, holds the release (HELD_SAFETY) and refuses the automatic approval and the paper order; LIVE never engages (master switch off): a
 *                 recording fake broker transport proves no broker call is made
 *
 * WHAT IS REAL: every function, route, store, trigger, constraint and hash chain. WHAT IS SYNTHETIC: the message texts, the market data (bars, quotes, chains, calendars, news, constituents,
 * pattern statistics), the instrument terms and fees, the premium path. No network: no Telegram, Kite, AI provider or broker is reached (the network guard blocks egress; the broker transport
 * is a recording fake). No research agent calls an AI model (they are deterministic rule engines), so no model fake is needed: the test asserts no AI run was recorded.
 * SUPPLIED (named where used): the research package of the third, fourth and fifth signals (the 13-agent fixture package every pipeline test uses); they exist to test the release, the traders
 * and the kill switch. Every number in the generated report comes from this run's artefact (E2E_AGENT_ARTEFACT or the temp dir).
 * E2E-01 (fixed 5 Dec 2026): the channel of S1 has a MEASURED track record built through the real historical pipeline (stage 2b: archive import, outcome evaluation on premium bars, scorecard, pattern
 * library, an owner-activated playbook), so research now receives the message's revision state and the channel's source intelligence and the strength gets its strategy component; a second channel
 * with no history (S1u, the same call) keeps the honest "unknown". E2E-02 (fixed): paper prices come from the worker's own price source (paperPriceProviderFor) over a reload snapshot that declares
 * its source, so fills on the owner's real feed (kite-rest) are real P&L and an exit on a synthetic snapshot is test data.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getSourceTrustAsOf, patternKeys } from "../../../packages/historical/src/index";
import {
  advisoryUntilSourced, candidateToAgentInputs, createProductionRegistry, DEFAULT_AGENT_RULES, loadAgentEngineConfig, loadAgentRulesConfig, memoryConstituentProvider, memoryEconomicCalendar, memoryHolidayCalendar, memoryInstrumentReference, memoryLastPrice,
  memoryMacroProvider, memoryMarketData, memoryNewsProvider, memoryOhlcProvider, memoryOptionsChainProvider, memoryOptionsQuoteProvider, memoryOutcomeProvider, memoryPatternProvider, memoryQuoteProvider, memorySentimentProvider,
  ohlcRegimeProvider, PRODUCTION_AGENT_IDS, type Candle, type OhlcSeries, type ProductionRegistryOptions,
} from "../../../packages/agents/src/index";
import { AuthService, hashSessionToken, newSessionToken, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { EnvelopeCipher, InstrumentIndex, LiveTradingService, type BrokerHttp, type BrokerHttpRequest } from "../../../packages/brokers/src/index";
import { CONFIDENCE_MODEL_VERSION } from "../../../packages/confidence/src/index";
import {
  ACTIVE_CANDIDATE_STATES, appendCapitalProfile, appendRiskPolicy, autoReleasesFor, candidateVerdicts, createCandidateQueue, dailyNetPnl, distributionPolicies, getCandidate, getCandidateEvidence, getDecision, getLatestResearchPackage,
  getPositionForDecision, latestAutoExecutionRule, listDecisions, listResearchAgentRuns, recordAutoRelease, recordDistribution, recordReleaseScreening, reviewCandidate, setAutoExecutionRule, setTraderPolicy, storeResearchPackage, withdrawnFrom,
} from "../../../packages/database/src/index";
import { approveDecision, DEFAULT_DECISION_CONFIG, dispatchApprovalNotifications, rejectDecision, runDecisionCycle } from "../../../packages/decision/src/index";
import { DEFAULT_EXECUTION_CONFIG, monitorPositions, paperPortfolioProvider, requestPaperExecution, runAutoExecutionCycle, type ExecutionDeps, type PriceProvider } from "../../../packages/execution/src/index";
import { PgIntakeOutbox } from "../../../packages/ingestion/src/index";
import { dispatchResearch, runOpportunityCycle, runResearchOnly } from "../../../packages/opportunity/src/index";
import { DEFAULT_OUTCOME_LEARNING, analyzeUser, runLearningCycle } from "../../../packages/outcomes/src/index";
import { candidateStrength, channelPlaybookStrategyProvider, DEFAULT_EVALUATION_CONFIG, memorySpecProvider, runEvaluationCycle, successScoreOf, type InstrumentSpec } from "../../../packages/planning/src/index";
import { storeSeriesBars } from "../../../packages/quant/src/index";
import { assertIntakeEnabled, configureRuntimeState, inMemoryStateSource, type InMemoryStateSource } from "../../../packages/runtime-state/src/index";
import { createStructuredLogger } from "../../../packages/shared/src/index";
import { DEFAULT_TELEGRAM_CANDIDATE_RUN, runTelegramCandidateCycle } from "../../../packages/signals/src/index";
import { createTelegramIntakePolicy } from "../../../adapters/telegram/src/index";
import { createInboxOps } from "../../../apps/api/src/inboxOps";
import { createIntakeService } from "../../../apps/api/src/intakeService";
import { registerInternalCapture } from "../../../apps/api/src/internalCapture";
import { DEFAULT_CAPTURE_CAPS, registerInternalIngest } from "../../../apps/api/src/internalIngest";
import { registerSignalHistoryRoutes } from "../../../apps/api/src/signalHistoryApi";
import { createTelegramChannelService, registerTelegramChannelRoutes } from "../../../apps/api/src/telegramChannelsApi";
import { registerUserRoutes } from "../../../apps/api/src/userApi";
import { buildUserOps } from "../../../apps/api/src/userOps";
import { paperPriceProviderFor, processSignalQueueJob } from "../../../services/worker/src/index";
import { runLiveReconcileCycle } from "../../../services/worker/src/liveReconcile";
import { seedChannelTrackRecord } from "../../support/channelTrackRecord";
import { datasetOf, repeatedCallHistory, synthHistory, type SynthHistory, type SynthMessage } from "../../support/signalHistoryFixtures";
import { FEES, SPEC } from "../../unit/planning/fixtures";
import { cfg as opportunityCfg, series as scanSeries } from "../../unit/opportunity/fixtures";
import { closeClients, db, fixtureResearchPackage, newUser, ownerShared } from "../support/tradingPipeline";

// ── the clock: Monday 6 January 2031, 10:00 IST (the synthetic calendar every pipeline test uses; far enough ahead that no database-side now() check expires anything) ──
const T0 = new Date("2031-01-06T04:30:00Z");
let clock = T0;
const at = (min: number, from: Date = T0): string => new Date(from.getTime() + min * 60_000).toISOString();
const advance = (min: number): Date => (clock = new Date(T0.getTime() + min * 60_000));
const U = "NIFTY", EXCH = "NSE", EXPIRY = "2031-01-30";
const silent = createStructuredLogger(() => undefined);
const q = async <T = Record<string, unknown>>(s: string, p: unknown[] = []): Promise<T[]> => (await (await ownerShared()).query(s, p)).rows as T[];
const one = async (s: string, p: unknown[] = []): Promise<Record<string, unknown>> => (await q(s, p))[0] ?? {};
const num = async (s: string, p: unknown[] = []): Promise<number> => Number((await one(s, p))["n"] ?? 0);

// ── the run's evidence, written as a JSON artefact at the end (the report is generated from it: tests/integration/e2e/formatReport.ts) ──
type Json = string | number | boolean | null | Json[] | { [k: string]: Json };
const toJson = (v: unknown): Json => JSON.parse(JSON.stringify(v ?? null)) as Json;
interface Artefact { leftoverCandidatesRetired?: number; startedAt: string; finishedAt?: string; clock: string; stages: Array<{ id: string; title: string; result: "PASS" | "FINDING"; numbers: Record<string, Json>; notes: string[] }>; agents: Record<string, Json>; findings: Array<{ id: string; severity: string; title: string; evidence: Record<string, Json>; status: string }> }
const R: Artefact = { startedAt: new Date().toISOString(), clock: T0.toISOString(), stages: [], agents: {}, findings: [] };
const stage = (id: string, title: string, numbers: Record<string, unknown>, notes: string[] = [], result: "PASS" | "FINDING" = "PASS") => { R.stages.push({ id, title, result, numbers: toJson(numbers) as Record<string, Json>, notes }); };
const ids: Record<string, string> = {};
interface AgentRow { agentId: string; status: string; verdict: string | null; confidence: number | null; evidence: unknown; findings: unknown; errorCode: string | null }
const agentTable = (runs: readonly AgentRow[]): Json => toJson(runs.map((x) => ({ agent: x.agentId, ran: true, status: x.status, verdict: x.verdict, confidence: x.confidence, evidence: (x.evidence as unknown[]).length, findings: (x.findings as Array<{ code: string }>).map((f) => f.code).slice(0, 6), errorCode: x.errorCode })));
const printTable = (title: string, assessment: unknown, runs: readonly AgentRow[]) => console.info(`${title}: ${String(assessment)}\n  agent                        ran  status       verdict      evidence  findings / error\n` + runs.map((x) => `  ${x.agentId.padEnd(28)} yes  ${String(x.status).padEnd(12)} ${String(x.verdict).padEnd(12)} ${String((x.evidence as unknown[]).length).padEnd(9)} ${x.errorCode ?? (x.findings as Array<{ code: string }>).map((f) => f.code).join(",").slice(0, 110)}`).join("\n"));

// ── SYNTHETIC owner-feed snapshot (what the Kite read-only feed writes for the agents): 15-minute bars of a clean uptrend, quotes, the option chain; plus the five sources the VPS has not got ──
const M15 = 900_000;
function trendBars(lastClose: number, end: Date, n = 240, step = 6, amp = 30): Candle[] {
  const raw = Array.from({ length: n }, (_, i) => step * i + amp * Math.sin(i * 0.9)), k = lastClose - (raw[n - 1] as number), closes = raw.map((c) => c + k), last = end.getTime() - M15;
  return closes.map((c, i) => { const o = i === 0 ? c - step : (closes[i - 1] as number); return { t: new Date(last - (n - 1 - i) * M15).toISOString(), open: o, high: Math.max(o, c) + 4, low: Math.min(o, c) - 4, close: c, volume: null }; });
}
const NIFTY_BARS = trendBars(24_480, T0), NIFTY_LAST = (NIFTY_BARS[NIFTY_BARS.length - 1] as Candle).close;
const STRIKES = [24_500, 24_600, 24_700, 24_800, 24_900] as const;
const CONSTITUENTS: Record<string, number> = { AAA: 12, BBB: 10, CCC: 8, DDD: 7, EEE: 6, FFF: 5, GGG: 4, HHH: 3, III: 2.5, JJJ: 2, KKK: 1.5, LLL: 1 };
interface WorldSpec { symbol: string; kind: "index-option" | "equity"; series: OhlcSeries; last: number; now: Date; patternFeatures: Parameters<typeof patternKeys>[0] | null }
/** Every provider the production registry accepts, in memory, as the deployment's file / reload sources would serve them. "owner-feed" keeps only what the VPS actually has (the Kite snapshot). */
function world(w: WorldSpec, sourced: "all" | "owner-feed"): ProductionRegistryOptions {
  const a = (min: number) => at(min, w.now), S = w.symbol, option = w.kind === "index-option";
  const ohlc = memoryOhlcProvider({ name: "synthetic-owner-feed-ohlc", asOf: a(-5), series: { [`${EXCH}:${S}`]: w.series } });
  const contract = (k: number) => `${EXCH}:${S}:${EXPIRY}:${k}:CE`;
  const feed: ProductionRegistryOptions = {
    rules: DEFAULT_AGENT_RULES,
    instrumentReference: memoryInstrumentReference({ name: "synthetic-instrument-reference", asOf: a(-600), markets: [EXCH], instruments: option
      ? [...STRIKES.map((k) => ({ market: EXCH, underlying: S, instrumentType: "option" as const, expiry: EXPIRY, strike: k, optionType: "CE" as const, lotSize: 75, multiplier: null, active: true })), { market: EXCH, underlying: S, instrumentType: "future" as const, expiry: EXPIRY, strike: null, optionType: null, lotSize: 75, multiplier: null, active: true }]
      : [{ market: EXCH, underlying: S, instrumentType: "equity" as const, expiry: null, strike: null, optionType: null, lotSize: 1, multiplier: null, active: true }] }),
    ohlcProvider: ohlc,
    lastPriceProvider: memoryLastPrice({ name: "synthetic-owner-feed-price", prices: { [`${EXCH}:${S}`]: { price: w.last, asOf: a(-1) } } }),
    quoteProvider: memoryQuoteProvider({ name: "synthetic-owner-feed-quotes", quotes: option
      ? { ...Object.fromEntries(STRIKES.map((k) => [contract(k), { bid: 119.9, ask: 120.1, last: 120, volume: 500_000, avgVolume: 1_000_000, openInterest: 50_000, bidDepth: 5000, askDepth: 5000, asOf: a(-1) }])), [`${EXCH}:${S}:${EXPIRY}`]: { bid: w.last - 1, ask: w.last + 1, last: w.last, volume: 500_000, avgVolume: 1_000_000, openInterest: 100_000, bidDepth: 5000, askDepth: 5000, asOf: a(-1) } }
      : { [`${EXCH}:${S}`]: { bid: w.last - 0.05, ask: w.last + 0.05, last: w.last, volume: 500_000, avgVolume: 1_000_000, openInterest: null, bidDepth: 5000, askDepth: 5000, asOf: a(-1) } } }),
    optionsQuoteProvider: memoryOptionsQuoteProvider({ name: "synthetic-owner-feed-option-quotes", quotes: option ? Object.fromEntries(STRIKES.map((k) => [contract(k), { premium: 120, bid: 119.9, ask: 120.1, iv: 15, ivPrevious: 14.5, delta: 0.5, gamma: 0.0004, theta: -4, vega: 12, openInterest: 50_000, volume: 20_000, underlyingPrice: w.last, asOf: a(-1) }])) : {} }),
    optionsChainProvider: memoryOptionsChainProvider({ name: "synthetic-owner-feed-chain", chains: option ? { [`${EXCH}:${S}:${EXPIRY}`]: { underlyingPrice: w.last, asOf: a(-1), rows: [-200, -100, 0, 100, 200, 300, 400].flatMap((d) => (["CE", "PE"] as const).map((t) => ({ strike: 24_500 + d, optionType: t, iv: 15 + Math.abs(d) / 200, openInterest: 50_000 - Math.abs(d) * 50, volume: 20_000 - Math.abs(d) * 20 }))) } } : {} }),
    regimeProvider: ohlcRegimeProvider(ohlc, { dataSource: "LIVE" }), // the worker's wiring: a regime over the same OHLC snapshot
  };
  if (sourced === "owner-feed") return feed;
  const keys = w.patternFeatures ? patternKeys(w.patternFeatures).map((k) => k.keyText) : [], key = keys[3] ?? keys[keys.length - 1] ?? "none";
  return {
    ...feed,
    holidayCalendar: memoryHolidayCalendar({ name: "synthetic-holidays", asOf: "2031-01-01T00:00:00.000Z", markets: { [EXCH]: { from: "2031-01-01", to: "2031-12-31", days: [] } } }),
    economicCalendar: memoryEconomicCalendar({ name: "synthetic-economic-calendar", asOf: a(-1440), coverage: { from: "2031-01-01T00:00:00.000Z", to: "2031-12-31T00:00:00.000Z" }, events: [] }),
    macroProvider: memoryMacroProvider({ name: "synthetic-macro", contexts: { [`${EXCH}:*`]: { asOf: a(-5), index: { symbol: "NIFTY", level: 24_500, previousClose: 24_400, open: 24_450, recentCloses: [24_000, 24_100, 24_200, 24_300, 24_400] }, breadth: { advancers: 1300, decliners: 700 }, volatilityIndex: { name: "SYNTHVIX", level: 14, changePct1d: -1 }, currency: { pair: "SYNTHFX", changePct1d: 0.1 }, global: [{ name: "SYNTHGLOBAL", sessionStatus: "closed", changePct1d: 0.4 }], releases: [] } } }),
    newsProvider: memoryNewsProvider({ name: "synthetic-news", asOf: a(-5), items: [1, 2, 3].map((n) => ({ id: `n-${S}-${n}`, publishedAt: a(-30 * n), sourceLabel: `SynthWire${n}`, headline: `Synthetic positive headline ${n} for ${S}`, symbols: [S], markets: [EXCH], sentimentLabel: "POSITIVE", sentimentScore: 0.6, impact: "MEDIUM", category: option ? "index" : "company", reference: null, sourceReliability: 0.9 })) }),
    sentimentProvider: memorySentimentProvider({ name: "synthetic-sentiment", entries: { [`${EXCH}:${S}`]: { score: 0.5, label: "POSITIVE", sampleSize: 20, asOf: a(-10) } } }),
    constituentProvider: memoryConstituentProvider({ name: "synthetic-constituents", sets: [{ index: S, asOf: a(-5), constituents: Object.entries(CONSTITUENTS).map(([s, wt]) => ({ symbol: s, index: S, weight: wt, sector: "Other", recentChangePct: 0.8, dataAsOf: a(-5), newsRefs: [] })) }] }),
    marketDataProvider: memoryMarketData({ name: "synthetic-constituent-quotes", quotes: Object.fromEntries(Object.keys(CONSTITUENTS).map((s) => [`${EXCH}:${s}`, { changePct1d: 0.8, asOf: a(-3) }])) }),
    historicalPatternProvider: memoryPatternProvider({ name: "synthetic-patterns", asOf: a(-5 * 1440), patterns: [{ keyText: key, level: 4, status: "SUFFICIENT", sampleSize: 120, asOf: a(-5 * 1440), firstObserved: a(-900 * 1440), lastObserved: a(-40 * 1440), regimeMix: { TRENDING: 0.6, RANGE: 0.4 }, volatilityMix: { LOW: 0.2, NORMAL: 0.6, HIGH: 0.2 } }] }),
    historicalOutcomeProvider: memoryOutcomeProvider({ name: "synthetic-outcomes", outcomes: { [key]: { keyText: key, evaluable: 120, entered: 100, wins: 65, losses: 35, noEntry: 15, expiredAfterEntry: 0, unverifiable: 10, netExpectancyR: 0.3, netExpectancyLowerBoundR: 0.1, averageWinnerR: 1.5, averageLoserR: -1, asOf: a(-5 * 1440) } } }),
  };
}
const ENGINE = loadAgentEngineConfig({ TWINS_AGENT_ENGINE_ENABLED: "true" });
/** The stored candidate (the test fails, rather than continuing on a guess, when it is missing). */
async function stored(candidateId: string) { const c = await getCandidate(db, candidateId); if (!c) throw new Error(`candidate ${candidateId} not found`); return c; }
const featuresOf = async (candidateId: string) => candidateToAgentInputs((await stored(candidateId)) as never)["signal_features"] as Parameters<typeof patternKeys>[0];
const niftyWorld = (sourced: "all" | "owner-feed", features: Parameters<typeof patternKeys>[0] | null) => world({ symbol: U, kind: "index-option", series: { symbol: U, intervalSeconds: 900, bars: NIFTY_BARS }, last: NIFTY_LAST, now: clock, patternFeatures: features }, sourced);
/** The research stage of the worker's pipeline tick, scoped to this file's instruments. */
const researchTick = (registry: ReturnType<typeof createProductionRegistry>, agentConfig = ENGINE, underlyings: string[] = [U]) =>
  runResearchOnly({ db, config: opportunityCfg({ universe: underlyings }), ohlc: null, lastPrice: null, regime: null, registry, agentConfig, now: () => clock, scope: { underlyings }, refuse: async () => undefined });
/** SUPPLIED research (named in the header): the 13-agent fixture package every pipeline test stores (tradingPipeline.fixtureResearchPackage), through the shared dispatcher. Strength 75.00 with no strategy evidence. */
const supplyResearch = (candidateId: string) => dispatchResearch({ queue: createCandidateQueue(db, { underlyings: [U] }), now: clock, enabled: true, batchSize: 50, maxAttempts: 3, leaseMs: 600_000, research: async (c) => {
  if (c.id === candidateId) await storeResearchPackage(db, { candidateId: c.id, agentResults: fixtureResearchPackage(c.id, "TELEGRAM"), assessment: "RESEARCH_SUPPORTIVE", haltReason: null });
  return {};
} });

// ── the trading side, wired as the worker wires it (regime and quotes null: no source yet, G-16/G-23; strategy: the channel playbook, E2E-01), with test instrument terms and a premium path the test controls ──
const SPECS: InstrumentSpec[] = [{ ...SPEC, exchange: EXCH, underlying: U, instrumentType: "option", segment: "OPT-TEST", lotSize: "75" }];
const specs = memorySpecProvider({ instruments: SPECS, fees: [FEES, { ...FEES, segment: "OPT-TEST" }] });
const premium: Record<number, number> = Object.fromEntries(STRIKES.map((k) => [k, 120]));
const equityPx: Record<string, number> = {};
/**
 * E2E-02: the paper prices are the WORKER's own price source (paperPriceProviderFor) over `reload:` snapshot files, the owner feed's form: a last-price file (the index and any equity) and an option-quote
 * file (each strike's premium as a two-sided quote). The synthetic "feed" rewrites both files (atomically, as the exporter does) with the premium path the test controls, stamped with the test clock,
 * and DECLARES its source: `kite-rest` (the owner's real Kite feed) unless a step switches it to a synthetic source. The label of every fill and exit is the worker's, read from that declaration.
 */
const FEED = mkdtempSync(join(tmpdir(), "twins-e2e-feed-")), feed = { source: "kite-rest" };
const putFeed = (name: string, doc: unknown) => { const p = join(FEED, name); writeFileSync(`${p}.tmp`, JSON.stringify(doc)); renameSync(`${p}.tmp`, p); };
function writeFeed(): void {
  const asOf = clock.toISOString();
  putFeed("last-price.json", { format: "twins-last-price-v1", source: feed.source, as_of: asOf, prices: { [`${EXCH}:${U}`]: { price: NIFTY_LAST, as_of: asOf }, ...Object.fromEntries(Object.entries(equityPx).map(([k, v]) => [`${EXCH}:${k}`, { price: v, as_of: asOf }])) } });
  putFeed("option-quotes.json", { format: "twins-option-quotes-v1", source: feed.source, as_of: asOf, quotes: Object.fromEntries(Object.entries(premium).map(([k, v]) => [`${EXCH}:${U}:${EXPIRY}:${k}:CE`, { premium: v, bid: v - 0.1, ask: v + 0.1, iv: null, iv_previous: null, delta: null, gamma: null, theta: null, vega: null, open_interest: 50_000, volume: 20_000, underlying_price: NIFTY_LAST, as_of: asOf }])) });
}
const workerPrices = paperPriceProviderFor(loadAgentRulesConfig({ TWINS_AGENT_LAST_PRICE_PROVIDER: `reload:${join(FEED, "last-price.json")}`, TWINS_AGENT_OPTION_QUOTE_PROVIDER: `reload:${join(FEED, "option-quotes.json")}` } as NodeJS.ProcessEnv)) as PriceProvider;
/** The worker's price source, with the feed refreshed to the test clock before each read (the exporter refreshes the files every minute). Name and label are the worker's. */
const prices: PriceProvider = { get name() { return workerPrices.name; }, get dataSource() { return workerPrices.dataSource; }, price: async (x) => { writeFeed(); return workerPrices.price(x); } };
const strategy = channelPlaybookStrategyProvider(db); // E2E-01: the worker's strategy evidence (the channel's ACTIVE playbook)
const evalDeps = () => ({ db, specs, regime: null, portfolio: paperPortfolioProvider(db), quotes: null, strategy, now: () => clock });
const execDeps = (): ExecutionDeps => ({ eval: evalDeps(), prices, config: { ...DEFAULT_EXECUTION_CONFIG, enabled: true, managementEnabled: true } });
const T = {} as Record<"W" | "A" | "B", { userId: string; accountId: string; token: string }>;
const traders = () => [T.W.userId, T.A.userId, T.B.userId];
const who = (userId: string) => (userId === T.W.userId ? "W" : userId === T.A.userId ? "A" : userId === T.B.userId ? "B" : "other");
const extraUnderlyings: string[] = [];
/** runPipelineStages' evaluation call (services/worker/src/index.ts), scoped to this file's instruments and traders. `policy: null` = no owner rule row, so the platform default applies, as on a database with none. */
const evaluationCycle = () => runEvaluationCycle({ ...evalDeps(), config: { ...DEFAULT_EVALUATION_CONFIG, enabled: true }, scope: { underlyings: [U, ...extraUnderlyings], users: traders() },
  distribution: { policies: () => distributionPolicies(db), dflt: "all", record: (userId, x) => recordDistribution(db, userId, { candidateId: x.candidateId, outcome: x.outcome, reason: x.reason, policyVersion: x.policyVersion }), withdrawn: (userId, candidateId) => withdrawnFrom(db, userId, candidateId),
    approval: { mode: "required", verdicts: (cids) => candidateVerdicts(db, cids), autoRelease: { policy: async () => null, record: async (o) => { await recordAutoRelease(db, o); }, screened: (o) => recordReleaseScreening(db, o), safety: () => assertIntakeEnabled("planning.auto_release"), alreadyReleased: async (cids) => new Set((await autoReleasesFor(db, cids)).keys()) } } } });
/** runPipelineStages' decision call and the inbox dispatch that follows it. */
async function decisionCycle(): Promise<{ created: number; notifications: number; inbox: { created: number; duplicates: number; externalSkipped: number } }> {
  const dr = await runDecisionCycle({ withdrawn: (userId: string, candidateId: string) => withdrawnFrom(db, userId, candidateId), ...evalDeps(), config: { ...DEFAULT_DECISION_CONFIG, enabled: true }, scope: { underlyings: [U, ...extraUnderlyings], users: traders() } });
  const ds = dr.notifications.length ? await dispatchApprovalNotifications({ db, now: () => clock }, dr.notifications) : { created: 0, duplicates: 0, externalSkipped: 0 };
  return { created: dr.created, notifications: dr.notifications.length, inbox: { created: ds.created, duplicates: ds.duplicates, externalSkipped: ds.externalSkipped } };
}
const autoExecution = () => runAutoExecutionCycle(execDeps(), { users: [T.B.userId] });
const decisionFor = async (userId: string, candidateId: string) => (await listDecisions(db, userId, { candidateId, limit: 5 }))[0] ?? null;
const releaseOf = async (candidateId: string) => ({ released: await q("select rule_source, strength::text as strength, min_strength from candidate_auto_releases where candidate_id = $1", [candidateId]), screenings: await q("select outcome, strength::text as strength, min_strength, reason from candidate_release_screenings where candidate_id = $1 order by created_at", [candidateId]) });
const distributed = (candidateId: string) => q<{ user_id: string; outcome: string; reason: string }>("select user_id, outcome, reason from distribution_events where candidate_id = $1 order by created_at", [candidateId]);
const byTrader = (rows: Array<{ user_id: string; outcome: string; reason: string }>) => Object.fromEntries(rows.map((r) => [who(r.user_id), `${r.outcome}:${r.reason}`]));

// ── processes: the capture endpoint, the trader's API, the signal-history API ──
const store = sqlAuthStore(db), auth = new AuthService({ store, audit: sqlAuditSink(db), config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
const CAPTURE_TOKEN = randomBytes(24).toString("hex"), CHAT = -1_000_000_000_000 - Math.floor(Math.random() * 1e9), queued: string[] = [];
const CHAT_U = CHAT - 1_000_000_000_000; // E2E-01: a second channel with NO measured history (the honest "unknown")
// TR-01: two more channels whose history is imported through the archive API, so their chat ids are in the registry's form (-100 and 10 digits): one with a long record, one with a thin one
const CHAT_H = -1_002_000_000_000 - Math.floor(Math.random() * 1e9), CHAT_T = -1_003_000_000_000 - Math.floor(Math.random() * 1e9);
const intakePolicy = createTelegramIntakePolicy({ allowedChatIds: `${CHAT},${CHAT_U},${CHAT_H},${CHAT_T}`, optionsOnly: "false" });
let state: InMemoryStateSource, api: ReturnType<typeof Fastify>, historyApp: ReturnType<typeof Fastify> | null = null, trackApp: ReturnType<typeof Fastify> | null = null;
const principals = new Map<string, { kind: "user"; userId: string; roles: string[] }>();
const stubAuth = { authenticate: async (t: string | null) => { const p = t ? principals.get(t) : undefined; if (!p) throw Object.assign(new Error("unauthenticated"), { code: "UNAUTHENTICATED" }); return { principal: p }; } } as never;
const ADM = { owner: "", ownerToken: "", admin: "", adminToken: "" };
const approve = (u: string, o: { decisionId: string; idempotencyKey: string; reason?: string }) => approveDecision(evalDeps(), { userId: u, ...o });
const reject = (u: string, o: { decisionId: string; idempotencyKey: string; reason?: string }) => rejectDecision(evalDeps(), { userId: u, ...o });
const asTrader = (method: "GET" | "POST", url: string, token: string, payload?: unknown) => api.inject({ method, url, headers: { authorization: `Bearer ${token}` }, ...(payload !== undefined ? { payload: payload as object } : {}) });
async function sessionFor(userId: string): Promise<string> { const t = newSessionToken(); await store.createSession({ userId: userId as never, tokenHash: hashSessionToken(t), createdAt: new Date(), expiresAt: new Date(Date.now() + 3_600_000) }); return t; }
async function adminUser(roles: string[]): Promise<{ id: string; token: string }> {
  const id = randomUUID(), c = await ownerShared();
  await c.query("begin"); await c.query("select set_config('twins.privilege_door', 'open', true)"); await c.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', 'ADMIN', true)", [id, `e2e-adm-${id}@example.invalid`]); await c.query("commit");
  const token = randomBytes(16).toString("hex"); principals.set(token, { kind: "user", userId: id, roles }); return { id, token };
}
async function trader(): Promise<{ userId: string; accountId: string; token: string }> {
  const t = await newUser(), c = await ownerShared();
  await c.query("insert into user_execution_permissions (user_id, account_id, mode, enabled, changed_by) values ($1, $2, 'PAPER', true, 'test')", [t.userId, t.accountId]);
  await c.query("begin"); await c.query("select set_config('twins.privilege_door', 'open', true)"); await c.query("update users set owner_admin_id = $1 where id = $2", [ADM.admin, t.userId]); await c.query("commit");
  await appendCapitalProfile(db, t.userId, { accountId: t.accountId, totalCapital: "1000000", availableCapital: "1000000", maxPositionNotionalPct: null, effectiveFrom: new Date("2030-01-01T00:00:00Z"), createdBy: "test" });
  await appendRiskPolicy(db, t.userId, { accountId: t.accountId, riskPercent: "1", maxRiskPerTrade: null, maxDailyLoss: "20000", maxConcurrentPositions: 20, maxLots: 1000, minRewardToRisk: "1", allowedUnderlyings: [], maxDrawdownPct: null, maxPortfolioExposurePct: null, maxCorrelatedRiskPct: null, effectiveFrom: new Date("2030-01-01T00:00:00Z"), createdBy: "test" });
  return { ...t, token: await sessionFor(t.userId) };
}
/** The capture client's delivery of one live message (the shape services/telegram-capture posts). */
const deliver = (messageId: number, text: string, minutesBefore = 2, chat = CHAT) => api.inject({ method: "POST", url: "/internal/ingest/telegram-user", headers: { authorization: `Bearer ${CAPTURE_TOKEN}` },
  payload: { schemaVersion: 1, captureMethod: "api_live", event: "message", chat: { id: chat, type: "channel" }, messages: [{ id: messageId, date: Math.floor(clock.getTime() / 1000) - minutesBefore * 60, text }] } });
/** The worker drains what the API enqueued (its real outbox job). */
async function drain(): Promise<number> { let n = 0; for (const outboxId of queued.splice(0)) { await processSignalQueueJob({ id: `e2e-${outboxId}`, data: { jobType: "telegram_outbox", outboxId } } as never, "e2e", db, { logger: silent, intakePolicy }); n++; } return n; }
const candidacy = (sourceId = ids["sourceId"] as string) => runTelegramCandidateCycle({ db, config: { ...DEFAULT_TELEGRAM_CANDIDATE_RUN, enabled: true }, now: () => clock, scope: { sourceIds: [sourceId] } });
const candidateOfMessage = async (externalId: number, sourceId = ids["sourceId"]) => String((await one("select c.id from opportunity_candidates c join options_claims o on o.id = c.claim_id join telegram_messages m on m.id = o.telegram_message_id where m.telegram_source_id = $1 and m.external_message_id = $2", [sourceId, String(externalId)]))["id"] ?? "");
/** One more signal through stages 1 and 2: delivered, drained, claimed, made a candidate. */
async function signal(messageId: number, text: string): Promise<string> {
  const r = await deliver(messageId, text); expect(r.statusCode, r.body).toBe(200); expect(await drain()).toBe(1);
  expect(await candidacy()).toMatchObject({ created: 1, failed: 0 });
  const id = await candidateOfMessage(messageId); expect(id).not.toBe(""); return id;
}

beforeAll(async () => {
  state = inMemoryStateSource(); configureRuntimeState({ source: state, ttlMs: 0, failureTtlMs: 0 });
  const o = await adminUser(["ADMIN", "SUPER_ADMIN"]), a = await adminUser(["ADMIN"]); Object.assign(ADM, { owner: o.id, ownerToken: o.token, admin: a.id, adminToken: a.token });
  api = Fastify();
  registerInternalIngest(api, { token: CAPTURE_TOKEN, policy: intakePolicy, log: silent, intake: createIntakeService({ outbox: new PgIntakeOutbox(db as never), enqueue: async (id) => { queued.push(id); } }), exchange: EXCH, instrumentType: "equity", caps: DEFAULT_CAPTURE_CAPS, requestBudgetMs: 10_000, now: () => clock });
  registerUserRoutes(api, { auth, ops: { ...buildUserOps(db, process.env, () => clock), approve, reject, ...createInboxOps(db, approve, reject, () => clock) }, now: () => clock });
  await api.ready();
  T.W = await trader(); T.A = await trader(); T.B = await trader();
  // Research and evaluation are scoped by underlying, and NIFTY is shared: an earlier run of this file, or another suite's NIFTY claim, would be swept into this run's counts.
  // Those leftovers are retired (EXPIRED, with a reason) so this run sees only its own candidates; on a fresh database there are none.
  R.leftoverCandidatesRetired = (await q("update opportunity_candidates set state = 'EXPIRED', state_reason = 'e2e: leftover from an earlier run' where underlying = $1 and state = any($2::text[]) returning id", [U, [...ACTIVE_CANDIDATE_STATES]])).length;
}, 120_000);
afterAll(async () => {
  await q("update signal_rule_sets set state = 'RETIRED', retired_at = now() where state = 'ACTIVE'").catch(() => undefined); // never leave an active rule set to other test files
  configureRuntimeState({ source: inMemoryStateSource(), ttlMs: 0, failureTtlMs: 0 });
  R.finishedAt = new Date().toISOString();
  const dir = join(tmpdir(), "twins-e2e-agents"); mkdirSync(dir, { recursive: true });
  const file = process.env["E2E_AGENT_ARTEFACT"] || join(dir, `run-${R.startedAt.replace(/[:.]/g, "-")}.json`);
  writeFileSync(file, JSON.stringify(R, null, 2)); console.info(`E2E ARTEFACT ${file}`);
  await api?.close(); await historyApp?.close(); await trackApp?.close(); await closeClients();
});

const TEXT1 = `BUY ${U} 24500 CE 30 JAN 2031 ABOVE 120 SL 90 TGT 150 180`;
const TEXT2 = `BUY ${U} 24600 CE 30 JAN 2031 ABOVE 120 SL 90 TGT 150 180`;
const TEXT3 = `BUY ${U} 24700 CE 30 JAN 2031 ABOVE 120 SL 90 TGT 150 180`;

describe("one Telegram signal through every stage", () => {
  it("1. intake: the capture client's delivery is stored as captured, the outbox row is processed, the raw text is kept and an UNVERIFIED option claim is parsed", async () => {
    const r = await deliver(101, TEXT1); expect(r.statusCode, r.body).toBe(200); expect(r.json()).toMatchObject({ accepted: 1, duplicates: 0, ignored: 0 });
    const pending = await one("select id, status, intake_source, message_type from telegram_intake_outbox where channel_id = $1", [`tg_chat_${CHAT}`]);
    expect(pending).toMatchObject({ status: "PENDING", intake_source: "user_capture", message_type: "message" });
    const again = await deliver(101, TEXT1); expect(again.json()).toMatchObject({ accepted: 0, duplicates: 1 }); // a redelivery adds nothing
    expect(new Set(queued).size).toBe(1); // the duplicate re-enqueues the SAME outbox row (a lost job is retried); nothing new is stored
    const jobs = await drain(); expect(jobs).toBeGreaterThanOrEqual(1);
    const done = await one("select status, attempt_count from telegram_intake_outbox where id = $1", [pending["id"]]);
    expect(done).toMatchObject({ status: "COMPLETED" });
    const src = await one("select id from telegram_sources where channel_identifier = $1", [`tg_chat_${CHAT}`]); ids["sourceId"] = String(src["id"]);
    const msg = await one("select id, raw_text, capture_method from telegram_messages where telegram_source_id = $1 and external_message_id = '101'", [src["id"]]);
    expect(msg).toMatchObject({ raw_text: TEXT1, capture_method: "api_live" }); ids["messageId"] = String(msg["id"]);
    const claim = await one("select id, result_kind, approval_possible, claim from options_claims where telegram_message_id = $1", [msg["id"]]);
    expect(claim).toMatchObject({ result_kind: "claim", approval_possible: false });
    expect(claim["claim"]).toMatchObject({ action: "buy", underlying: U, strike: 24_500, optionType: "CE", stopLoss: 90, targets: [150, 180], expiry: { status: "full", year: 2031, month: 1, day: 30 } });
    ids["claimId"] = String(claim["id"]);
    stage("1", "Intake (capture POST -> durable outbox -> worker)", { httpStatus: r.statusCode, accepted: 1, redeliveryDuplicates: 1, outboxRows: await num("select count(*)::int n from telegram_intake_outbox where channel_id = $1", [`tg_chat_${CHAT}`]), workerJobsRun: jobs, messagesStored: await num("select count(*)::int n from telegram_messages where telegram_source_id = $1", [src["id"]]), outboxStatus: done["status"], outboxAttempts: done["attempt_count"], captureMethod: "api_live", rawTextKept: true, claimKind: "claim", claimApprovalPossible: false, parsed: `${U} 24500 CE 2031-01-30, entry above 120, stop 90, targets 150/180` });
  });

  it("2. candidacy: the worker's telegram_candidates cycle makes ONE research candidate that names its message and claim and keeps no message text", async () => {
    const r = await candidacy(); expect(r).toMatchObject({ examined: 1, created: 1, failed: 0 });
    ids["S1"] = await candidateOfMessage(101);
    const c = await one("select source, state, underlying, exchange, side, strike, option_type, expiry::text e, entry_low, stop_loss, targets, data_source, validation_status, evidence, expires_at, provenance, thesis from opportunity_candidates where id = $1", [ids["S1"]]);
    expect(c).toMatchObject({ source: "TELEGRAM", state: "NEW", underlying: U, exchange: EXCH, side: "BUY", option_type: "CE", e: EXPIRY, data_source: "LIVE", validation_status: "UNVERIFIED" });
    expect([Number(c["strike"]), Number(c["entry_low"]), Number(c["stop_loss"]), c["targets"]]).toEqual([24_500, 120, 90, [150, 180]]);
    expect(c["evidence"]).toEqual([{ kind: "telegram_claim", claimId: ids["claimId"], messageId: ids["messageId"] }]);
    expect(JSON.stringify([c["provenance"], c["thesis"]])).not.toContain("TGT"); // no message text travels with the candidate
    stage("2", "Telegram candidacy", { examined: r.examined, created: r.created, source: "TELEGRAM", state: "NEW", validationStatus: "UNVERIFIED", entry: 120, stop: 90, targets: [150, 180], validForMinutes: Math.round(((c["expires_at"] as Date).getTime() - T0.getTime()) / 60_000) });
  });

  it("2b. the channel's measured track record (E2E-01): its archived calls are imported, evaluated on premium bars and scored, and its playbook is activated by the platform owner", async () => {
    const tr = await seedChannelTrackRecord({ db, channelLabel: `tg_chat_${CHAT}`, telegramSourceId: ids["sourceId"] as string, ownerId: ADM.owner, underlying: U, strike: 24_500, entry: 120, stop: 90, targets: [150, 180], utcTime: "04:28:00", daysToExpiry: 24,
      wins: 30, losses: 20, firstMessage: new Date("2029-09-03T00:00:00Z"), evaluationAsOf: new Date("2030-12-01T00:00:00Z"), knowledgeAsOf: new Date("2030-12-15T00:00:00Z"), now: T0 });
    console.info(`TRACK RECORD ${JSON.stringify(tr)}`);
    expect(tr.byOutcome).toMatchObject({ WIN_T2: 30, LOSS_SL: 20 }); // every archived call was labelled by the real evaluator
    expect(tr.evaluation.resolved).toBe(50); expect(["DRIFT", "DEGRADATION"]).not.toContain(tr.evaluation.drift); // out of sample, enough resolved calls, no drift: the owner may activate it
    const tier = await one("select t.tier from historical_trust_tiers t where t.source_id = $1 order by t.as_of desc limit 1", [tr.sourceId]);
    ids["trackSourceId"] = tr.sourceId;
    stage("2b", "The channel's measured track record (source intelligence and playbook)", { archivedCalls: tr.calls, labelled: tr.byOutcome, trustTier: tier["tier"] ?? null, scorecardAsOf: "2030-12-15T00:00:00.000Z", playbook: { version: tr.playbookVersion, state: "ACTIVE", activatedBy: "platform owner", outOfSample: tr.evaluation } });
  }, 240_000);

  it("3. research: all 13 production agents run on the candidate over a fully sourced synthetic owner feed; none calls a model", async () => {
    const registry = createProductionRegistry(niftyWorld("all", await featuresOf(ids["S1"] as string)));
    const aiBefore = await num("select count(*)::int n from ai_task_runs");
    const rr = await researchTick(registry);
    expect(rr).toMatchObject({ skipped: null, research: { researched: 1, failed: 0 } });
    const pkg = await getLatestResearchPackage(db, ids["S1"] as string); expect(pkg).not.toBeNull();
    const runs = await listResearchAgentRuns(db, String(pkg?.id));
    expect(runs.map((x) => x.agentId).sort()).toEqual([...PRODUCTION_AGENT_IDS].sort()); // every registered agent ran, once
    expect(runs.filter((x) => x.status !== "COMPLETED")).toEqual([]); // every agent had data and completed
    expect(pkg?.assessment).toBe("RESEARCH_SUPPORTIVE");
    expect((await getCandidate(db, ids["S1"] as string))?.state).toBe("READY_FOR_DECISION");
    expect(await num("select count(*)::int n from ai_task_runs")).toBe(aiBefore); // no AI model was invoked anywhere in research
    R.agents["S1_fully_sourced"] = agentTable(runs as never); printTable("RESEARCH S1 (fully sourced synthetic feed)", pkg?.assessment, runs as never);
    // E2E-01 (fixed): the research input now carries the message's revision state and the channel's source intelligence, so neither is reported missing; only the wide premium stop remains
    const siCodes = (runs.find((x) => x.agentId === "signal-integrity-v1")?.findings as Array<{ code: string }>).map((f) => f.code), chCodes = (runs.find((x) => x.agentId === "independent-challenger-v1")?.findings as Array<{ code: string }>).map((f) => f.code);
    expect(siCodes).toEqual(["STOP_VERY_WIDE"]);
    expect(chCodes.filter((c) => c.startsWith("SOURCE_INTELLIGENCE"))).toEqual([]);
    expect((runs.find((x) => x.agentId === "independent-challenger-v1")?.outputSnapshot as Record<string, unknown> | undefined)?.["sourceIntelligenceStatus"]).toBe("VALID");
    R.findings.push({ id: "E2E-03", severity: "P3", title: "signal-integrity-v1 told every Telegram candidate it was 'not linked to a stored message' (false: the candidate names its message; only the revision state was missing from the research input)", status: "FIXED: packages/agents/src/agents/signalIntegrity.ts (summary text only; same code, severity and verdict) + unit test tests/unit/agents/signalIntegrity.test.ts. Since the E2E-01 fix the revision state is supplied, so the finding no longer appears for a stored message", evidence: toJson({ signalIntegrityFindingsS1: siCodes }) as Record<string, Json> });
    const verdicts = runs.reduce<Record<string, number>>((m, x) => { m[String(x.verdict)] = (m[String(x.verdict)] ?? 0) + 1; return m; }, {});
    stage("3", "Research: 13 production agents, fully sourced synthetic owner feed", { agentsRegistered: PRODUCTION_AGENT_IDS.length, agentsRan: runs.length, completed: runs.filter((x) => x.status === "COMPLETED").length, assessment: pkg?.assessment, haltReason: pkg?.haltReason ?? null, verdicts, aiRunsDuringResearch: 0 });
  }, 120_000);

  it("3b. the same research for a second signal with the deployment's real sources only: the five unsourced agents report 'not configured' and are advisory (D18); nothing passes silently", async () => {
    advance(2);
    ids["S2"] = await signal(102, TEXT2);
    const opts = niftyWorld("owner-feed", null);
    const { config, advisory } = advisoryUntilSourced(ENGINE, opts as never, { TWINS_AGENT_UNSOURCED_ADVISORY: "true" }); // the worker's own call, with the launcher's setting
    expect(advisory).toEqual(["historical-pattern-v1", "index-constituent-impact-v1", "macro-global-v1", "market-calendar-v1", "news-sentiment-v1"]);
    expect(await researchTick(createProductionRegistry(opts), config)).toMatchObject({ research: { researched: 1, failed: 0 } });
    const pkg = await getLatestResearchPackage(db, ids["S2"] as string), runs = await listResearchAgentRuns(db, String(pkg?.id));
    expect(runs).toHaveLength(13);
    const unsourced = runs.filter((x) => advisory.includes(x.agentId));
    expect(unsourced.every((x) => x.status === "UNAVAILABLE" && x.verdict === "UNAVAILABLE")).toBe(true); // never a pass
    R.agents["S2_deployment_sources"] = agentTable(runs as never); printTable("RESEARCH S2 (deployment sources only)", pkg?.assessment, runs as never);
    stage("3b", "Research with the deployment's sources only (advisory until sourced, D18)", { agentsRan: runs.length, completed: runs.filter((x) => x.status === "COMPLETED").length, unavailable: unsourced.length, unavailableCodes: Object.fromEntries(unsourced.map((x) => [x.agentId, x.errorCode])), assessment: pkg?.assessment });
  }, 120_000);

  it("3c. the same call from a channel with NO measured history (E2E-01): research gets the revision state, but the channel's track record is honestly unknown and stays a caution", async () => {
    advance(3);
    const r = await deliver(201, TEXT1, 2, CHAT_U); expect(r.statusCode, r.body).toBe(200); expect(await drain()).toBe(1);
    ids["sourceIdU"] = String((await one("select id from telegram_sources where channel_identifier = $1", [`tg_chat_${CHAT_U}`]))["id"]);
    expect(await candidacy(ids["sourceIdU"])).toMatchObject({ created: 1, failed: 0 });
    ids["S1u"] = await candidateOfMessage(201, ids["sourceIdU"]); expect(ids["S1u"]).not.toBe("");
    expect(await researchTick(createProductionRegistry(niftyWorld("all", await featuresOf(ids["S1u"] as string))))).toMatchObject({ research: { researched: 1, failed: 0 } });
    const pkg = await getLatestResearchPackage(db, ids["S1u"] as string), runs = await listResearchAgentRuns(db, String(pkg?.id));
    const siCodes = (runs.find((x) => x.agentId === "signal-integrity-v1")?.findings as Array<{ code: string }>).map((f) => f.code).sort(), chCodes = (runs.find((x) => x.agentId === "independent-challenger-v1")?.findings as Array<{ code: string }>).map((f) => f.code);
    expect(siCodes).toEqual(["SOURCE_INTELLIGENCE_UNAVAILABLE", "STOP_VERY_WIDE"]); // the revision state is known (no REVISION_STATE_UNKNOWN); the unknown channel is still a caution
    expect(chCodes).toContain("SOURCE_INTELLIGENCE_NOT_VALID");
    R.agents["S1u_unknown_channel"] = agentTable(runs as never); printTable("RESEARCH S1u (unknown channel, fully sourced synthetic feed)", pkg?.assessment, runs as never);
    stage("3c", "Research of the same call from a channel with no measured history", { agentsRan: runs.length, completed: runs.filter((x) => x.status === "COMPLETED").length, assessment: pkg?.assessment, signalIntegrityFindings: siCodes, challengerFindings: chCodes });
  }, 120_000);

  it("4-5a. evaluation (stop-loss, risk and sizing, strength) and the release gate at the platform default (score >= 75): the measured channel's call is released, the unknown channel's is held", async () => {
    advance(4);
    expect(await setTraderPolicy(db, ADM.admin, T.W.userId, { signalsEnabled: true, sources: null, underlyings: ["BANKNIFTY"], maxRiskPct: null, maxDailyLoss: null, maxLots: null, paperAllowed: true, note: "BANKNIFTY only" })).toBe(1);
    const s1 = (await candidateStrength(evalDeps(), await stored(ids["S1"] as string), clock)).conf, s2 = (await candidateStrength(evalDeps(), await stored(ids["S2"] as string), clock)).conf, s1u = (await candidateStrength(evalDeps(), await stored(ids["S1u"] as string), clock)).conf;
    const s1NoStrategy = (await candidateStrength({ ...evalDeps(), strategy: null }, await stored(ids["S1"] as string), clock)).conf; // what the worker computed before the strategy component was wired
    const ev = await evaluationCycle();
    const r1 = await releaseOf(ids["S1"] as string), r2 = await releaseOf(ids["S2"] as string), r1u = await releaseOf(ids["S1u"] as string);
    const component = (c: typeof s1, id: string) => c.components.find((x) => x.id === id);
    R.agents["S1_strength_components"] = toJson(s1.components.map((c) => ({ component: c.id, weight: c.weight, status: c.status, value: c.value, contribution: c.cappedContribution })));
    console.info(`STRENGTH S1 ${s1.score} (uncapped ${s1.uncappedScore}, caps ${s1.caps.map((c) => c.code).join(",") || "none"}; without strategy ${s1NoStrategy.score}); S1u ${s1u.score}; S2 ${s2.score} (caps ${s2.caps.map((c) => c.code).join(",")})\n  ` + s1.components.map((c) => `${c.id}:${c.status}:${c.value ?? "-"}:${c.cappedContribution}`).join("  ") + "\n  S1u " + s1u.components.map((c) => `${c.id}:${c.status}:${c.value ?? "-"}:${c.cappedContribution}`).join("  "));
    // E2E-01 (fixed): the SAME scoring (weights, caps, threshold unchanged) now receives the inputs it was missing. The measured channel's call reaches 75 and is released with no administrator;
    // the identical call from a channel with no history keeps its caution and no strategy evidence, and is held back.
    expect(s1.score).toBeGreaterThanOrEqual(75);
    expect(component(s1, "SIGNAL_INTEGRITY")?.value).toBeCloseTo(0.3, 5); // the wide premium stop is still a caution (signal-integrity CAUTION averaged with instrument-verification SUPPORTIVE)
    expect(component(s1, "CHALLENGER")?.value).toBe(0); // no longer CAUTION; a supportive challenger earns no credit
    expect(component(s1, "STRATEGY_PERFORMANCE")).toMatchObject({ status: "SCORED" }); // the channel's ACTIVE playbook
    expect(r1.released).toEqual([expect.objectContaining({ rule_source: "PLATFORM_DEFAULT", min_strength: 75 })]);
    expect(await num("select count(*)::int n from candidate_admin_reviews where candidate_id = $1", [ids["S1"]])).toBe(0); // released with no administrator step
    expect(s1u.score).toBeLessThan(75);
    expect(component(s1u, "CHALLENGER")?.value).toBeCloseTo(-0.4, 5); expect(component(s1u, "STRATEGY_PERFORMANCE")?.status).toBe("MISSING");
    expect(r1u.released).toEqual([]); expect(r1u.screenings).toEqual([expect.objectContaining({ outcome: "HELD_BELOW_THRESHOLD", min_strength: 75 })]);
    expect(s2.score).toBeLessThanOrEqual(65); expect(s2.caps.map((c) => c.code)).toContain("STALE_OR_UNUSABLE_EVIDENCE");
    expect(r2.screenings.map((x) => x["outcome"])).toEqual(["HELD_BELOW_THRESHOLD"]);
    expect(byTrader(await distributed(ids["S1"] as string))).toEqual({ W: "WITHHELD:underlying_not_allowed", A: "DISTRIBUTED:default_all", B: "DISTRIBUTED:default_all" });
    expect(await distributed(ids["S1u"] as string)).toEqual([]); expect(await distributed(ids["S2"] as string)).toEqual([]);
    const s1Agents = R.agents["S1_fully_sourced"] as Array<{ agent: string; findings: Json }>, s1uAgents = R.agents["S1u_unknown_channel"] as Array<{ agent: string; findings: Json }>;
    R.agents["S1u_strength_components"] = toJson(s1u.components.map((c) => ({ component: c.id, weight: c.weight, status: c.status, value: c.value, contribution: c.cappedContribution })));
    R.findings.push({ id: "E2E-01", severity: "P1", title: "Auto-release at score >= 75 could not be reached by real research for a Telegram signal: research never received the message's revision state or the channel's track record, and the strength never received the strategy component", status: "FIXED (data plumbing only; no weight, cap, verdict rule or threshold changed): packages/agents/src/research/telegramContext.ts (revision state + source-intelligence-v1 into research), packages/opportunity/src/cycle.ts, packages/planning/src/strategyEvidence.ts (the channel's ACTIVE playbook), worker and API wiring",
      evidence: toJson({ before: { strengthS1: 73, signalIntegrityFindings: ["REVISION_STATE_UNKNOWN", "SOURCE_INTELLIGENCE_NOT_RECORDED", "STOP_VERY_WIDE"], challengerFindings: ["SOURCE_INTELLIGENCE_MISSING"], strategyComponent: "MISSING", run: "2026-12-05T15:49:54Z" },
        measuredChannel: { strength: s1.score, uncapped: s1.uncappedScore, withoutStrategyComponent: s1NoStrategy.score, caps: s1.caps.map((c) => c.code), signalIntegrityComponent: component(s1, "SIGNAL_INTEGRITY")?.value ?? null, challengerComponent: component(s1, "CHALLENGER")?.value ?? null, strategyComponent: component(s1, "STRATEGY_PERFORMANCE")?.value ?? null, signalIntegrityFindings: s1Agents.find((x) => x.agent === "signal-integrity-v1")?.findings ?? null, challengerFindings: s1Agents.find((x) => x.agent === "independent-challenger-v1")?.findings ?? null, gate: "AUTO_RELEASED" },
        unknownChannel: { strength: s1u.score, challengerComponent: component(s1u, "CHALLENGER")?.value ?? null, strategyComponent: component(s1u, "STRATEGY_PERFORMANCE")?.status ?? null, signalIntegrityFindings: s1uAgents.find((x) => x.agent === "signal-integrity-v1")?.findings ?? null, challengerFindings: s1uAgents.find((x) => x.agent === "independent-challenger-v1")?.findings ?? null, gate: String(r1u.screenings[0]?.["outcome"] ?? "none") } }) as Record<string, Json> });
    stage("4", "Evaluation: stop-loss validation, risk, sizing, strength", { candidatesEvaluated: ev.candidates, evaluated: ev.evaluated, strengthS1: s1.score, uncappedS1: s1.uncappedScore, bandS1: s1.band, completenessS1: s1.completeness, capsS1: s1.caps.map((c) => c.code), strengthS1WithoutStrategy: s1NoStrategy.score, strengthS1u: s1u.score, capsS1u: s1u.caps.map((c) => c.code), strengthS2: s2.score, capsS2: s2.caps.map((c) => c.code), successScoreS1: successScoreOf(s1.score, CONFIDENCE_MODEL_VERSION).label });
    stage("5a", "Release gate at the platform default for real research", { rule: `${ev.autoReleaseRule?.source} score >= ${ev.autoReleaseRule?.minScore}`, autoReleased: ev.autoReleased, heldBack: ev.heldBack, heldBelowThreshold: ev.heldBelowThreshold, releasedS1: r1.released[0] ?? null, labelS1u: r1u.screenings[0]?.["reason"], labelS2: r2.screenings[0]?.["reason"], distributed: ev.distributed, distributionS1: byTrader(await distributed(ids["S1"] as string)) });
  }, 120_000);

  it("5. release and distribution: a SUPPLIED signal is released with no review too; each trader's policy decides who receives them; the held signals reach nobody", async () => {
    advance(6);
    ids["S3"] = await signal(103, TEXT3);
    await supplyResearch(ids["S3"] as string); // SUPPLIED (see the header)
    const s3 = (await candidateStrength(evalDeps(), await stored(ids["S3"] as string), clock)).conf.score; expect(s3).toBeGreaterThanOrEqual(75); // the fixture package (75.00) plus the channel's playbook
    const ev = await evaluationCycle();
    expect(ev).toMatchObject({ autoReleased: 1, autoReleaseRule: { source: "PLATFORM_DEFAULT", minScore: 75 } });
    expect((await releaseOf(ids["S3"] as string)).released).toEqual([{ rule_source: "PLATFORM_DEFAULT", strength: s3.toFixed(2), min_strength: 75 }]);
    expect(await num("select count(*)::int n from candidate_admin_reviews where candidate_id = $1", [ids["S3"]])).toBe(0); // released with no administrator step
    const d1 = byTrader(await distributed(ids["S1"] as string)), d3 = byTrader(await distributed(ids["S3"] as string));
    expect(d1).toEqual({ W: "WITHHELD:underlying_not_allowed", A: "DISTRIBUTED:default_all", B: "DISTRIBUTED:default_all" });
    expect(d3).toEqual({ W: "WITHHELD:underlying_not_allowed", A: "DISTRIBUTED:default_all", B: "DISTRIBUTED:default_all" });
    expect(await distributed(ids["S2"] as string)).toEqual([]); expect(await distributed(ids["S1u"] as string)).toEqual([]); // held: no review, below the threshold
    expect(await num("select count(*)::int n from risk_assessments where candidate_id = any($1::uuid[]) and user_id = $2", [[ids["S1"], ids["S3"]], T.W.userId])).toBe(0); // the withheld trader is never sized
    const ra = await num("select count(*)::int n from risk_assessments where candidate_id = any($1::uuid[]) and user_id = any($2::uuid[])", [[ids["S1"], ids["S3"]], [T.A.userId, T.B.userId]]);
    stage("5", "Release and distribution", { S1: "real research, measured channel -> auto-released (PLATFORM_DEFAULT, no review) -> distributed", S3: `SUPPLIED research, strength ${s3} -> auto-released (PLATFORM_DEFAULT, no review)`, S1u: "real research, unknown channel: held back, distributed to nobody", S2: "held back, distributed to nobody", distributionS1: d1, distributionS3: d3, riskAssessmentsForReceivers: ra, riskAssessmentsForWithheld: 0, cycle: { autoReleased: ev.autoReleased, distributed: ev.distributed, withheld: ev.withheld, awaitingReview: ev.awaitingReview } });
  }, 120_000);

  it("6. traders: approval requests reach both inboxes; A approves in the inbox and executes on paper; B's auto-execution rule approves and executes; S1 is walked to its targets and S3 to its stop", async () => {
    advance(8);
    const dc = await decisionCycle();
    const dA1 = await decisionFor(T.A.userId, ids["S1"] as string), dB1 = await decisionFor(T.B.userId, ids["S1"] as string), dA3 = await decisionFor(T.A.userId, ids["S3"] as string), dB3 = await decisionFor(T.B.userId, ids["S3"] as string);
    for (const d of [dA1, dB1, dA3, dB3]) { expect({ outcome: d?.outcome, state: d?.workflowState, why: JSON.stringify(d?.explanation ?? null).slice(0, 500) }).toMatchObject({ outcome: "QUALIFIED", state: "PENDING" }); expect(d?.stopLossValidation).toMatchObject({ result: "VALID" }); }
    expect(await decisionFor(T.W.userId, ids["S1"] as string)).toBeNull(); // withheld: no decision exists for W
    const size = dA1?.permittedSize; expect(Number(size?.maxLossAtStop)).toBeLessThanOrEqual(10_000);
    Object.assign(ids, { dA1: dA1?.id, dB1: dB1?.id, dA3: dA3?.id, dB3: dB3?.id });
    const restrictions = ((dA1?.explanation as { restrictions?: Array<{ code: string }> } | null)?.restrictions ?? []).map((r) => r.code);
    expect(restrictions).toEqual(expect.arrayContaining(["MARKET_DATA_UNAVAILABLE", "LIQUIDITY_UNKNOWN"])); // the worker's regime: null and quotes: null halve every size
    R.findings.push({ id: "E2E-04", severity: "INFO (owner decision on record, G-16/G-23)", title: "Every decision is sized at 50% because the worker's evaluation and decision cycles pass regime: null and quotes: null", status: "AS DESIGNED until the owner decides; not changed", evidence: toJson({ sizeMultiplier: (size as { sizeMultiplier?: number } | null)?.sizeMultiplier ?? null, lots: size?.lots ?? null, restrictions }) as Record<string, Json> });
    // A: the inbox
    const inbox = (await asTrader("GET", "/inbox", T.A.token)).json().items as Array<{ id: string; decisionId: string; fingerprint: string; status: string }>;
    const item = inbox.find((i) => i.decisionId === dA1?.id); expect(item?.status).toBe("DELIVERED");
    expect(inbox.some((i) => i.decisionId === dA3?.id)).toBe(true);
    const ok = await asTrader("POST", `/inbox/${item?.id}/approve`, T.A.token, { fingerprint: item?.fingerprint }); expect(ok.statusCode, ok.body).toBe(200); expect(ok.json()).toMatchObject({ status: "APPROVED", decisionId: dA1?.id });
    expect((await requestPaperExecution(execDeps(), { userId: T.A.userId, decisionId: dA1?.id as string, mode: "PAPER", idempotencyKey: `exec-${dA1?.id}` })).status).toBe("FILLED");
    // B: the trader's own auto-execution rule (PAPER only) at a minimum strength of 70
    await setAutoExecutionRule(db, T.B.userId, { enabled: true, minStrength: 70, maxTradesPerDay: 5, expectedLatest: (await latestAutoExecutionRule(db, T.B.userId))?.version ?? 0 });
    const ax = await autoExecution(); console.info(`AUTOEXEC ${JSON.stringify(ax)}`); expect(ax).toMatchObject({ traders: 1, approved: 2, executed: 2, refused: 0 });
    for (const [u, d] of [[T.A.userId, dA1], [T.B.userId, dB1], [T.B.userId, dB3]] as const) expect(await getPositionForDecision(db, u, d?.id as string)).toMatchObject({ status: "OPEN", side: "BUY" });
    expect(await getPositionForDecision(db, T.A.userId, dA3?.id as string)).toBeNull(); // A did not act on S3: nothing is ordered for A
    const entries = await q<{ decision_id: string; price: string; quantity: string; price_source: string }>("select o.decision_id, f.price, f.quantity, f.price_source from paper_fills f join paper_orders o on o.id = f.order_id where o.purpose = 'ENTRY' and o.decision_id = any($1::uuid[])", [[dA1?.id, dB1?.id, dB3?.id]]);
    expect(entries.map((e) => e.price_source)).toEqual(["LIVE", "LIVE", "LIVE"]); // E2E-02: filled on the owner's real feed (kite-rest), labelled as the API labels it
    // S1's premium to its targets (both positions), S3's premium to its stop (B only)
    advance(20); premium[24_500] = 151; const m1 = await monitorPositions(execDeps(), { users: [T.A.userId, T.B.userId] });
    advance(25); premium[24_500] = 181; const m2 = await monitorPositions(execDeps(), { users: [T.A.userId, T.B.userId] });
    // E2E-02, the other direction: S3's stop is observed on a snapshot that declares a SYNTHETIC source, so the worker labels that exit test data (FIXTURE)
    advance(30); premium[24_700] = 85; feed.source = "synthetic-owner-feed"; const m3 = await monitorPositions(execDeps(), { users: [T.B.userId] }); feed.source = "kite-rest";
    const exits = async (d: string) => (await q<{ exit_reason: string; status: string; quantity: string }>("select exit_reason, status, quantity from paper_orders where decision_id = $1 and purpose = 'EXIT' order by created_at", [d])).map((e) => `${e.exit_reason} ${Number(e.quantity)} ${e.status}`);
    const eA1 = await exits(dA1?.id as string), eB1 = await exits(dB1?.id as string), eB3 = await exits(dB3?.id as string);
    console.info(`EXITS A/S1 ${eA1.join(" > ")} | B/S1 ${eB1.join(" > ")} | B/S3 ${eB3.join(" > ")}`);
    expect(eA1[0]).toMatch(/TARGET/); expect(eB1[0]).toMatch(/TARGET/); expect(eB3.at(-1)).toMatch(/STOP/);
    const posA1 = await getPositionForDecision(db, T.A.userId, dA1?.id as string), posB1 = await getPositionForDecision(db, T.B.userId, dB1?.id as string), posB3 = await getPositionForDecision(db, T.B.userId, dB3?.id as string);
    expect(posB3?.status).toBe("CLOSED");
    Object.assign(ids, { posA1: posA1?.id, posB1: posB1?.id, posB3: posB3?.id });
    stage("6", "Traders: inbox approval, auto-execution, paper orders, position management", {
      decisionsCreated: dc.created, approvalRequests: dc.notifications, inboxItemsCreated: dc.inbox.created, externalChannelsSkippedNotConfigured: dc.inbox.externalSkipped, sizing: size ?? null,
      inboxApproval: `A approved S1 in the inbox: ${ok.statusCode} ${ok.json().status}`, autoExecution: { approved: ax.approved, executed: ax.executed, belowStrength: ax.belowStrength, refused: ax.refused },
      entryFills: entries.map((e) => `${e.decision_id === dA1?.id ? "A/S1" : e.decision_id === dB1?.id ? "B/S1" : "B/S3"} ${Number(e.quantity)} @ ${Number(e.price).toFixed(4)} (${e.price_source})`),
      management: { premium151: { exits: m1.exits, closed: m1.closed }, premium181: { exits: m2.exits, closed: m2.closed }, s3premium85: { exits: m3.exits, closed: m3.closed } },
      exitsA_S1: eA1, exitsB_S1: eB1, exitsB_S3: eB3, statusAfter: { A_S1: posA1?.status ?? null, B_S1: posB1?.status ?? null, B_S3: posB3?.status ?? null },
    });
  }, 240_000);

  it("7. outcomes: the close records each outcome (final, PAPER), the daily P&L reflects it, and the learning cycle ingests them without concluding anything from three trades", async () => {
    advance(35);
    // anything still open on S1 is closed by the stop (the premium falls back through the tightened stop), so every trade has a final outcome
    const closedBy: string[] = [];
    for (const [u, d] of [[T.A.userId, ids["dA1"]], [T.B.userId, ids["dB1"]]] as const) { const p = await getPositionForDecision(db, u, d as string); if (p?.status === "OPEN") { premium[24_500] = Number(p.stopLoss) - 1; await monitorPositions(execDeps(), { users: [u] }); closedBy.push(`${who(u)} at the tightened stop ${p.stopLoss}`); } }
    const outcomes = await q<{ user_id: string; paper_position_id: string; mode: string; pnl: string; exit_reason: string }>("select user_id, paper_position_id, mode, pnl, exit_reason from trade_outcomes where paper_position_id = any($1::uuid[])", [[ids["posA1"], ids["posB1"], ids["posB3"]]]);
    expect(outcomes).toHaveLength(3); expect(outcomes.every((o) => o.mode === "PAPER")).toBe(true);
    const cycle = await runLearningCycle({ db, config: { ...DEFAULT_OUTCOME_LEARNING, enabled: true }, only: [T.A.userId, T.B.userId] });
    expect(cycle).toMatchObject({ skipped: null, failed: false, users: 2, usersFailed: 0, mismatches: 0 }); expect(cycle.ingested.final).toBe(3);
    const attributions = await q<{ candidate_source: string; channel_id: string | null; finality: string }>("select candidate_source, channel_id, finality from outcome_attributions where paper_position_id = any($1::uuid[])", [[ids["posA1"], ids["posB1"], ids["posB3"]]]);
    expect(attributions.length).toBeGreaterThanOrEqual(3);
    expect(attributions.every((a) => a.candidate_source === "TELEGRAM" && a.channel_id === ids["sourceId"])).toBe(true);
    const daily = { A: await dailyNetPnl(db, T.A.userId, { from: "2031-01-06", to: "2031-01-06" }), B: await dailyNetPnl(db, T.B.userId, { from: "2031-01-06", to: "2031-01-06" }) };
    const pnlOf = (u: string) => outcomes.filter((o) => o.user_id === u).reduce((a, o) => a + Number(o.pnl), 0);
    // E2E-02 (fixed): the worker labels each price by the snapshot's declared source. S1's trades (A and B) were filled and closed on the owner's real feed: real money, counted in the real column.
    // B's S3 stop was observed on a synthetic snapshot: test data, in the fixture column, never added to the real total.
    const srcs = async (posId: string, u: string) => (await q<{ s: string }>("select distinct f.price_source s from paper_fills f join paper_orders o on o.id = f.order_id join paper_positions p on p.decision_id = o.decision_id and p.user_id = o.user_id where p.id = $1 and o.user_id = $2 order by 1", [posId, u])).map((r) => r.s);
    const fillSources = { A_S1: await srcs(ids["posA1"] as string, T.A.userId), B_S1: await srcs(ids["posB1"] as string, T.B.userId), B_S3: await srcs(ids["posB3"] as string, T.B.userId) };
    expect(fillSources).toEqual({ A_S1: ["LIVE"], B_S1: ["LIVE"], B_S3: ["FIXTURE", "LIVE"] });
    const pnlOfPos = (posId: string) => Number(outcomes.find((o) => o.paper_position_id === posId)?.pnl ?? NaN);
    expect(daily.A.days[0]).toMatchObject({ day: "2031-01-06", trades: 1, fixtureNetPnl: null, fixtureTrades: 0 }); expect(Number(daily.A.days[0]?.netPnl)).toBeCloseTo(pnlOf(T.A.userId), 2);
    expect(daily.B.days[0]).toMatchObject({ day: "2031-01-06", trades: 1, fixtureTrades: 1 });
    expect(Number(daily.B.days[0]?.netPnl)).toBeCloseTo(pnlOfPos(ids["posB1"] as string), 2); expect(Number(daily.B.days[0]?.fixtureNetPnl)).toBeCloseTo(pnlOfPos(ids["posB3"] as string), 2);
    R.findings.push({ id: "E2E-02", severity: "P2 (known gap TR-26)", title: "The worker labelled every paper price FIXTURE (auto-execution and the management loop), so trades filled or exited on the owner's real feed were FIXTURE outcomes: the real daily net P&L stayed empty and calibration excluded them", status: "FIXED: services/worker/src/index.ts paperPriceProviderFor labels each price by the snapshot's declared source (@twins/execution snapshotPriceProvider; the API registry's real price sources are the same list) + unit test tests/unit/execution/snapshotPriceProvider.test.ts", evidence: toJson({ before: { dailyRowA: "netPnl none, fixtureTrades 1", dailyRowB: "netPnl none, fixtureTrades 2" }, fillSources, dailyRowA: daily.A.days[0] ?? null, dailyRowB: daily.B.days[0] ?? null }) as Record<string, Json> });
    const aB = await analyzeUser({ db, config: { ...DEFAULT_OUTCOME_LEARNING, enabled: true } }, T.B.userId, clock);
    expect(aB.calibration.status).not.toBe("CALIBRATED"); // two trades (one real) are not a sample
    stage("7", "Outcomes, daily P&L, learning", {
      closedAtTightenedStop: closedBy, outcomes: outcomes.map((o) => `${who(o.user_id)} ${o.exit_reason} net ${Number(o.pnl).toFixed(2)}`), fillSources, attribution: `${attributions.length} rows, all TELEGRAM, this channel`, finality: [...new Set(attributions.map((a) => a.finality))],
      dailyNetPnlA: daily.A.summary, dailyNetPnlB: daily.B.summary, dailyRowsA: daily.A.days, dailyRowsB: daily.B.days,
      learning: { users: cycle.users, ingestedFinal: cycle.ingested.final, insightsCreated: cycle.insightsCreated, calibration: cycle.calibration ?? null }, calibrationTraderB: aB.calibration.status, recordsTraderB: aB.records.length,
    });
  }, 120_000);
});

describe("an independent opportunity from rules learned on a channel's history", () => {
  it("8. archive import -> evaluation -> learning -> the platform owner activates -> the scanner proposes an INDEPENDENT candidate with learned_rule evidence -> research -> release gate -> distribution", async () => {
    const CHAT2 = `-100${String(1_000_000_000 + Math.floor(Math.random() * 8_000_000_000))}`, LABEL = `telegram:${CHAT2}`, DAY = 86_400_000, now = new Date(), from = new Date(now.getTime() - 727 * DAY);
    const startDay = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
    const H = synthHistory(new Date(startDay.getTime() + ((8 - startDay.getUTCDay()) % 7) * DAY), 102, 50 * (1 + Math.floor(Math.random() * 2000)));
    const app = Fastify(); historyApp = app; const CAP = randomBytes(24).toString("hex");
    registerTelegramChannelRoutes(app, { auth: stubAuth, service: createTelegramChannelService(db as never) });
    registerInternalCapture(app, { token: CAP, db: db as never, log: silent });
    registerSignalHistoryRoutes(app, { auth: stubAuth, db: db as never, marketBars: async () => ({ ok: false, reason: "sign_in_required", message: "not used" }) as never });
    await app.ready();
    const call = (method: "GET" | "POST", url: string, token: string, payload?: unknown) => app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, ...(payload !== undefined ? { payload: payload as never } : {}) });
    const add = await call("POST", "/integrations/telegram/channels", ADM.adminToken, { channel: CHAT2, purpose: "SIGNAL" }); expect(add.statusCode, add.body).toBe(200); const channelId = add.json().channel.id as string;
    expect((await call("POST", "/internal/capture/results", CAP, { kind: "VERIFY", channelId, outcome: "OK", chatId: CHAT2, title: "Synthetic history", isChannel: true, isMember: true, hasProtectedContent: false })).json()).toMatchObject({ state: "ACTIVE" });
    await call("GET", "/internal/capture/tasks?auth=READY&version=capture-2&watching=1", CAP);
    const imp = await call("POST", "/admin/signal-history/imports", ADM.adminToken, { channelId, days: 730 }); expect(imp.statusCode, imp.body).toBe(201); const jobId = imp.json().job.id as string;
    const newestFirst = [...H.messages].sort((a, b) => b.id - a.id), pages = Array.from({ length: Math.ceil(newestFirst.length / 50) }, (_, i) => newestFirst.slice(i * 50, i * 50 + 50));
    const liveBefore = await num("select count(*)::int n from telegram_messages");
    for (let i = 0; i < pages.length; i++) {
      const msgs = pages[i] as SynthMessage[];
      const r = await call("POST", "/internal/capture/archive", CAP, { schemaVersion: 1, jobId, channelId, chatId: CHAT2, page: i + 1, read: msgs.length, skippedNoText: 0, nextCursor: Math.min(...msgs.map((m) => m.id)), reachedStart: i === pages.length - 1, oldestDate: Math.min(...msgs.map((m) => m.date)), newestDate: Math.max(...msgs.map((m) => m.date)), messages: msgs.map((m) => ({ id: m.id, date: m.date, text: m.text, ...(m.editDate ? { editDate: m.editDate } : {}), ...(m.replyToMessageId ? { replyToMessageId: m.replyToMessageId } : {}) })) });
      expect(r.statusCode, r.body).toBe(200);
    }
    expect(await num("select count(*)::int n from telegram_messages")).toBe(liveBefore); // history never enters the live path
    for (const c of H.calls.filter((x) => x.group !== "W")) await storeSeriesBars(db, { meta: { kind: "option_premium", symbol: "NIFTY", market: "NSE", strike: c.series.strike, optionType: c.series.optionType, expiry: c.series.expiry, intervalSeconds: 900, allowedGapSeconds: 345_600 }, source: "SYNTHETIC_TEST", createdBy: "service:itest", bars: c.series.bars });
    expect((await call("POST", "/admin/signal-history/market-data/upload", ADM.adminToken, { dataset: datasetOf(H.calls.filter((c) => c.group === "W").map((c) => c.series), "synthetic-w") })).statusCode).toBe(200);
    const ev = await call("POST", "/admin/signal-history/evaluate", ADM.adminToken, {}); expect(ev.statusCode, ev.body).toBe(200);
    const evaluated = await num("select count(*)::int n from signal_history_evaluations where channel_label = $1", [LABEL]);
    const learn = await call("POST", "/admin/signal-history/learning/run", ADM.adminToken, {}); expect(learn.statusCode, learn.body).toBe(201); const ruleSetId = learn.json().ruleSet.id as string;
    const rules = (await call("GET", `/admin/signal-history/learning/rule-sets/${ruleSetId}`, ADM.adminToken)).json().rules as Array<{ ruleKey: string; status: string }>;
    expect((await call("POST", `/admin/signal-history/learning/rule-sets/${ruleSetId}/activate`, ADM.adminToken, { note: "e2e" })).statusCode).toBe(403); // only the platform owner
    const act = await call("POST", `/admin/signal-history/learning/rule-sets/${ruleSetId}/activate`, ADM.ownerToken, { note: "e2e: validated on the holdout" }); expect(act.statusCode, act.body).toBe(200);

    // the scanner on synthetic 15-minute bars at 09:46 IST (scan first; the pipeline tick then researches it with a fully sourced world for the new instrument)
    const L = `L${randomUUID().replace(/-/g, "").slice(0, 7).toUpperCase()}`; extraUnderlyings.push(L);
    clock = new Date("2031-01-07T04:16:00Z");
    const closes = Array.from({ length: 239 }, (_, i) => 100 + 0.02 * i); closes.push((closes[238] as number) + 3);
    const bars = scanSeries(L, closes, { end: new Date("2031-01-07T04:00:00Z"), volumes: [...Array(239).fill(1000), 2500] });
    const scan = await runOpportunityCycle(`e2e-learned-${L}`, { db, config: opportunityCfg({ universe: [L], minRankScore: 20, dataSource: "LIVE" /* as the VPS launcher sets TWINS_OPPORTUNITY_DATA_SOURCE */ }), ohlc: memoryOhlcProvider({ name: "synthetic-owner-feed-ohlc", asOf: clock.toISOString(), series: { [`NSE:${L}`]: bars } }), lastPrice: null, regime: null,
      registry: createProductionRegistry({ rules: DEFAULT_AGENT_RULES }), agentConfig: { ...ENGINE, enabled: false }, now: () => clock, scope: { underlyings: [L] }, refuse: async () => undefined });
    expect(scan.learnedRules).toMatchObject({ mode: "boost", ruleSetVersion: act.json().ruleSet.version });
    const cands = await q<{ id: string; source: string; rank_score: string }>("select id, source, rank_score from opportunity_candidates where underlying = $1 order by rank_score desc", [L]);
    const withRule = (await Promise.all(cands.map(async (c) => ({ c, ev: ((await getCandidateEvidence(db, c.id)) ?? []) as Array<Record<string, unknown>> })))).find((x) => x.ev.some((e) => e["kind"] === "learned_rule"));
    expect(withRule?.c.source).toBe("INDEPENDENT"); const lid = withRule?.c.id as string; ids["S8"] = lid;
    const lev = withRule?.ev.find((e) => e["kind"] === "learned_rule");
    expect(lev).toMatchObject({ ruleSetId, featuresVersion: "learned-rule-features-v1" });
    const lastClose = closes[closes.length - 1] as number;
    const reg = createProductionRegistry(world({ symbol: L, kind: "equity", series: bars, last: lastClose, now: clock, patternFeatures: await featuresOf(lid) }, "all"));
    expect(await researchTick(reg, ENGINE, [L])).toMatchObject({ research: { researched: 1, failed: 0 } });
    const pkg = await getLatestResearchPackage(db, lid), runs = await listResearchAgentRuns(db, String(pkg?.id));
    expect(runs).toHaveLength(13);
    R.agents["S8_independent_learned_rule"] = agentTable(runs as never); printTable("RESEARCH S8 (independent, learned rule, fully sourced synthetic feed)", pkg?.assessment, runs as never);
    expect(runs.find((x) => x.agentId === "market-context-v1")?.errorCode).toBe("NO_REGIME"); // the regime provider maps only NIFTY, BANKNIFTY and SENSEX
    R.findings.push({ id: "E2E-05", severity: "P3", title: "market-context-v1 is UNAVAILABLE (NO_REGIME) for every equity candidate: the worker's regime provider maps only NIFTY, BANKNIFTY and SENSEX, so an equity candidate is capped at strength 65 (STALE_OR_UNUSABLE_EVIDENCE)", status: "OPEN (no effect on the VPS today: its scanner universe is NIFTY,BANKNIFTY)", evidence: toJson({ underlying: L, marketContext: "UNAVAILABLE NO_REGIME" }) as Record<string, Json> });
    // the equity's test terms for sizing, then the release gate, the administrator's release if it is held, and distribution to the same traders
    SPECS.push({ ...SPEC, underlying: L }); equityPx[L] = lastClose;
    const strength = (await candidateStrength(evalDeps(), await stored(lid), clock)).conf;
    const e1 = await evaluationCycle(); const gate = await releaseOf(lid);
    let path = gate.released.length > 0 ? "auto-released" : `held (${String(gate.screenings[0]?.["outcome"] ?? "awaiting review")})`;
    if (gate.released.length === 0) { expect(await reviewCandidate(db, ADM.admin, { candidateId: lid, decision: "APPROVED", reason: "release anyway (e2e learned rule)" })).toMatchObject({ status: "APPLIED" }); await evaluationCycle(); path += " -> administrator 'Release anyway'"; }
    const d8 = byTrader(await distributed(lid));
    expect(Object.keys(d8).length).toBeGreaterThan(0); // it reached distribution
    stage("8", "Independent candidate from learned rules", {
      archiveMessages: H.messages.length, archivePages: pages.length, liveRowsWritten: 0, evaluatedCalls: evaluated, rulesLearned: rules.length, rulesValidated: rules.filter((r) => r.status === "VALIDATED").length, activation: "platform owner 200; administrator 403",
      scan: { status: scan.scan?.status ?? null, created: scan.scan?.created ?? 0, learnedRuleSetVersion: scan.learnedRules?.ruleSetVersion ?? null, rulesUsed: scan.learnedRules?.rules ?? 0 },
      candidate: { source: "INDEPENDENT", rankScore: Number(withRule?.c.rank_score), learnedRules: ((lev?.["rules"] as Array<{ ruleKey: string }>) ?? []).map((r) => r.ruleKey) },
      research: { assessment: pkg?.assessment, completed: runs.filter((x) => x.status === "COMPLETED").length, of: runs.length }, strength: strength.score, strengthCaps: strength.caps.map((c) => c.code), gate: path, gateLabel: gate.screenings[0]?.["reason"] ?? null, distribution: d8, cycle: { autoReleased: e1.autoReleased, heldBack: e1.heldBack },
    });
  }, 300_000);
});

describe("safety: the kill switch halts the flow mid-way; LIVE never engages", () => {
  it("9. kill switch ON: intake refused, a releasable signal held (HELD_SAFETY), the automatic approval and the paper order refused; OFF: the held signal is released. LIVE: master switch off, no broker call", async () => {
    clock = new Date(T0.getTime() + 40 * 60_000);
    // a fourth signal released before the switch (SUPPLIED research), so B has a pending decision when the switch goes on; a fifth one waiting at the gate
    const s4 = await signal(104, `BUY ${U} 24800 CE 30 JAN 2031 ABOVE 120 SL 90 TGT 150 180`); await supplyResearch(s4);
    expect(await evaluationCycle()).toMatchObject({ autoReleased: 1 }); await decisionCycle();
    const dB4 = await decisionFor(T.B.userId, s4); expect(dB4).toMatchObject({ outcome: "QUALIFIED", workflowState: "PENDING" });
    advance(41); const s5 = await signal(105, `BUY ${U} 24900 CE 30 JAN 2031 ABOVE 120 SL 90 TGT 150 180`); await supplyResearch(s5);
    const ordersBefore = await num("select count(*)::int n from paper_orders where decision_id = $1", [dB4?.id]);
    state.set({ KILL_SWITCH_ACTIVE: true });
    const refusedIntake = await deliver(106, `BUY ${U} 25000 CE 30 JAN 2031 ABOVE 120 SL 90 TGT 150 180`); expect(refusedIntake.statusCode).toBe(503); expect(refusedIntake.json()).toMatchObject({ error: "intake_paused" });
    const evOn = await evaluationCycle(); expect(evOn.autoReleased).toBe(0);
    expect((await releaseOf(s5)).screenings.map((x) => x["outcome"])).toEqual(["HELD_SAFETY"]); expect(await distributed(s5)).toEqual([]);
    const axOn = await autoExecution(); expect(axOn).toMatchObject({ approved: 0, executed: 0 }); expect(axOn.refused).toBeGreaterThanOrEqual(1);
    expect((await getDecision(db, T.B.userId, dB4?.id as string))?.workflowState).not.toBe("APPROVED");
    expect(await num("select count(*)::int n from paper_orders where decision_id = $1", [dB4?.id])).toBe(ordersBefore);
    const researchOn = await runResearchOnly({ db, config: opportunityCfg({ universe: [U] }), ohlc: null, lastPrice: null, regime: null, registry: createProductionRegistry({ rules: DEFAULT_AGENT_RULES }), agentConfig: ENGINE, now: () => clock, scope: { underlyings: [U] } }); // the real safety check
    expect(researchOn.skipped).toBe("SAFETY_REFUSED");
    state.set({ KILL_SWITCH_ACTIVE: false });
    const evOff = await evaluationCycle(); expect(evOff.autoReleased).toBe(1); expect((await distributed(s5)).length).toBeGreaterThan(0);
    // LIVE: a live mode is refused for a paper decision; the live service (master switch off) reports PAPER and makes no broker call
    const live = await requestPaperExecution(execDeps(), { userId: T.B.userId, decisionId: dB4?.id as string, mode: "ASSISTED_LIVE", idempotencyKey: `live-${dB4?.id}` }); expect(live.status).toBe("REFUSED");
    const seen: BrokerHttpRequest[] = [], http: BrokerHttp = { async send(r) { seen.push(r); return { status: 500, body: "{}" }; } };
    const svc = new LiveTradingService({ db, cipher: new EnvelopeCipher({ activeId: "e2e", keys: new Map([["e2e", Buffer.alloc(32, 9)]]) }), env: { LIVE_TRADING: "false", TRADING_MODE: "paper" }, http, instruments: async () => new InstrumentIndex("kite", [], new Date()), killSwitchActive: async () => false, redirectUri: "https://twins.example/brokers" });
    const act = await svc.activation(T.B.userId); expect(act.activation.effective).toBe("PAPER"); expect(act.activation.unmet).toContain("MASTER_SWITCH");
    const autoLive = await svc.autoExecute(T.B.userId, dB4?.id as string); expect(autoLive.status).not.toBe("SUBMITTED");
    const loop = await runLiveReconcileCycle(svc, db, () => undefined);
    expect(seen).toHaveLength(0); // no broker was called
    const liveRows = await num("select count(*)::int n from live_orders where user_id = any($1::uuid[])", [traders()]); expect(liveRows).toBe(0);
    stage("9", "Safety: kill switch and LIVE", { intakeWhileOn: `${refusedIntake.statusCode} ${String(refusedIntake.json().error)}`, releaseWhileOn: "HELD_SAFETY", autoExecutionWhileOn: { approved: axOn.approved, executed: axOn.executed, refused: axOn.refused, step: axOn.refusals[0]?.step ?? null }, paperOrdersAddedWhileOn: 0, researchWhileOn: researchOn.skipped,
      releaseAfterOff: { autoReleased: evOff.autoReleased }, liveModeRequest: live.status, liveActivation: { effective: act.activation.effective, unmet: act.activation.unmet }, liveAutoExecute: `${autoLive.status} ${autoLive.reasons.join(",")}`, liveLoop: loop, brokerRequests: seen.length, liveOrders: liveRows });
  }, 240_000);
});

describe("a channel's imported history becomes its track record and its measured playbook (TR-01, the production path only)", () => {
  it("10. archive import API -> evaluate -> track record built automatically -> the platform owner uses the measured playbook -> the channel's next live call scores >= 75 and is released; a thin history stays held", async () => {
    // the API processes on the REAL clock (the capture client's sign-in is checked against it); the history ends weeks before today, the live calls are on the test clock (2031), so every
    // scorecard is as of a time before them (point in time)
    const app = Fastify(); trackApp = app; const CAP = randomBytes(24).toString("hex");
    registerTelegramChannelRoutes(app, { auth: stubAuth, service: createTelegramChannelService(db as never) });
    registerInternalCapture(app, { token: CAP, db: db as never, log: silent });
    registerSignalHistoryRoutes(app, { auth: stubAuth, db: db as never, marketBars: async () => ({ ok: false, reason: "sign_in_required", message: "not used" }) as never });
    await app.ready();
    const call = (method: "GET" | "POST", url: string, token: string, payload?: unknown) => app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, ...(payload !== undefined ? { payload: payload as never } : {}) });
    const DAY = 86_400_000, today = new Date(), monday = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) + ((8 - d.getUTCDay()) % 7) * DAY);
    // six digits at most: the decoder (correctly) refuses a 7-digit strike as INCOMPLETE_STRIKE. Highest strike used: 100 000 + 50 * 17 499 + 10 000 + 69 * 50 = 988 400
    const strikeBase = 100_000 + 50 * Math.floor(Math.random() * 17_500);
    const HH = repeatedCallHistory(monday(new Date(today.getTime() - 700 * DAY)), { wins: 42, losses: 28, strikeBase, firstId: 5000 });
    const HT = repeatedCallHistory(monday(new Date(today.getTime() - 200 * DAY)), { wins: 6, losses: 2, strikeBase: strikeBase + 10_000, firstId: 9000 });
    /** The administrator adds and the capture client verifies the channel, the administrator starts a two-year import, and the capture client delivers the history page by page (newest first). */
    async function importHistory(chat: number, h: SynthHistory, title: string): Promise<{ channelId: string; label: string; pages: number }> {
      const chatId = String(chat);
      const add = await call("POST", "/integrations/telegram/channels", ADM.adminToken, { channel: chatId, purpose: "SIGNAL" }); expect(add.statusCode, add.body).toBe(200); const channelId = add.json().channel.id as string;
      expect((await call("POST", "/internal/capture/results", CAP, { kind: "VERIFY", channelId, outcome: "OK", chatId, title, isChannel: true, isMember: true, hasProtectedContent: false })).json()).toMatchObject({ state: "ACTIVE" });
      await call("GET", "/internal/capture/tasks?auth=READY&version=capture-2&watching=1", CAP);
      const imp = await call("POST", "/admin/signal-history/imports", ADM.adminToken, { channelId, days: 730 }); expect(imp.statusCode, imp.body).toBe(201); const jobId = imp.json().job.id as string;
      const newestFirst = [...h.messages].sort((a, b) => b.id - a.id), pages = Array.from({ length: Math.ceil(newestFirst.length / 50) }, (_, i) => newestFirst.slice(i * 50, i * 50 + 50));
      for (let i = 0; i < pages.length; i++) {
        const msgs = pages[i] as SynthMessage[];
        const r = await call("POST", "/internal/capture/archive", CAP, { schemaVersion: 1, jobId, channelId, chatId, page: i + 1, read: msgs.length, skippedNoText: 0, nextCursor: Math.min(...msgs.map((m) => m.id)), reachedStart: i === pages.length - 1, oldestDate: Math.min(...msgs.map((m) => m.date)), newestDate: Math.max(...msgs.map((m) => m.date)), messages: msgs.map((m) => ({ id: m.id, date: m.date, text: m.text })) });
        expect(r.statusCode, r.body).toBe(200);
      }
      return { channelId, label: `telegram:${chatId}`, pages: pages.length };
    }
    const liveBefore = await num("select count(*)::int n from telegram_messages");
    const good = await importHistory(CHAT_H, HH, "Synthetic measured channel"), thin = await importHistory(CHAT_T, HT, "Synthetic thin channel");
    expect(await num("select count(*)::int n from telegram_messages")).toBe(liveBefore); // the history never enters the live path
    // the premium bars the calls need, uploaded as a twins-historical-bars-v1 file (the production path for expired option contracts)
    for (const h of [HH, HT]) { const up = await call("POST", "/admin/signal-history/market-data/upload", ADM.adminToken, { dataset: datasetOf(h.calls.map((c) => c.series), `tr01-${randomUUID().slice(0, 8)}`) }); expect(up.statusCode, up.body).toBe(200); }

    // BEFORE: imported, not yet evaluated. Research reads the LIVE identifier; the channel is unknown there (what every live channel was before TR-01, whatever its history)
    const liveH = `tg_chat_${CHAT_H}`, liveT = `tg_chat_${CHAT_T}`;
    const before = (await getSourceTrustAsOf(db, liveH, T0)).trust;
    expect(before).toMatchObject({ tier: "UNKNOWN", reason: "SOURCE_NOT_REGISTERED" });

    // evaluate: the signal-history evaluation, then (automatically) each channel's track record through the existing pipeline
    const ev = await call("POST", "/admin/signal-history/evaluate", ADM.adminToken, {}); expect(ev.statusCode, ev.body).toBe(200);
    const trs = ev.json().trackRecords as Array<{ channel: string; liveLabel: string; status: string; tier: string; evaluable: number | null; scorecardAsOf: string | null; labelled: number; aliasLinked: boolean }>;
    const trH = trs.find((x) => x.channel === good.label), trT = trs.find((x) => x.channel === thin.label);
    expect(trH).toMatchObject({ liveLabel: liveH, status: "BUILT", tier: "A", evaluable: 70, labelled: 70, aliasLinked: true });
    expect(trT).toMatchObject({ liveLabel: liveT, status: "BUILT", tier: "UNKNOWN", evaluable: 8, aliasLinked: true }); // fewer than 30 evaluable calls: insufficient evidence, never a tier
    const built = await q<{ metadata: Record<string, unknown> }>("select metadata from audit_events where event_type = 'SIGNAL_HISTORY_TRACK_RECORD_BUILT' and metadata->>'channel' = $1", [good.label]);
    expect(built.length).toBeGreaterThanOrEqual(1); expect(built[0]?.metadata).toMatchObject({ trigger: "EVALUATION", tier: "A" }); // audited
    const asOf = new Date(trH?.scorecardAsOf as string);
    expect(asOf.getTime()).toBeLessThanOrEqual(Date.now()); expect(asOf.getTime()).toBeGreaterThan(HH.last.getTime());
    // point in time: a signal BEFORE the scorecard's as-of instant cannot use it; one after it does
    expect((await getSourceTrustAsOf(db, liveH, new Date(asOf.getTime() - DAY))).trust).toMatchObject({ tier: "UNKNOWN", reason: "NO_SCORECARD_AT_SIGNAL_TIME" });
    const after = (await getSourceTrustAsOf(db, liveH, T0)).trust; expect(after).toMatchObject({ tier: "A", reason: "SCORECARD", evaluable: 70, pointInTime: true });
    // a second rebuild of the same data on the same day is a no-op (no new scorecard run), and the manual route is the same pipeline
    const runsBefore = await num("select count(*)::int n from historical_scorecard_runs");
    const re = await call("POST", "/admin/signal-history/track-records/rebuild", ADM.adminToken, { channel: good.label }); expect(re.statusCode, re.body).toBe(200);
    expect(re.json().trackRecords).toEqual([expect.objectContaining({ channel: good.label, tier: "A", evaluable: 70 })]);
    expect(await num("select count(*)::int n from historical_scorecard_runs")).toBe(runsBefore);

    // the administrator's page reads the same thing
    const list = await call("GET", "/admin/signal-history/track-records", ADM.adminToken); expect(list.statusCode, list.body).toBe(200);
    const rowH = (list.json().channels as Array<Record<string, unknown>>).find((c) => c.channel === good.label), rowT = (list.json().channels as Array<Record<string, unknown>>).find((c) => c.channel === thin.label);
    expect(rowH).toMatchObject({ channelId: good.channelId, liveLabel: liveH, trust: { tier: "A", evaluable: 70 }, playbook: { latestVersion: 0, active: null }, measured: { evaluatedCalls: 70, profileCalls: 21, resolvedOutOfSample: 49, refusals: [] } });
    expect(rowT?.["trust"]).toMatchObject({ tier: "UNKNOWN", evaluable: 8 }); expect((rowT?.["measured"] as { refusals: string[] }).refusals).toContain("evaluation_sample_too_small");

    // the playbook: the platform owner only, never automatic; the version the owner saw; an idempotency key
    const pb = (token: string, b: Record<string, unknown>) => call("POST", "/admin/signal-history/track-records/playbook", token, b);
    const idem = `tr01-${randomUUID()}`;
    expect((await pb(ADM.adminToken, { channel: good.label, expectedVersion: 0, idempotencyKey: idem, note: "measured on two years of history" })).statusCode).toBe(403);
    const tooThin = await pb(ADM.ownerToken, { channel: thin.label, expectedVersion: 0, idempotencyKey: `tr01-${randomUUID()}`, note: "measured on its short history" });
    expect(tooThin.statusCode).toBe(409); expect(tooThin.json().reasons).toContain("evaluation_sample_too_small");
    expect((await pb(ADM.ownerToken, { channel: good.label, expectedVersion: 1, idempotencyKey: `tr01-${randomUUID()}`, note: "measured on two years of history" })).json().reasons).toEqual(["stale_version"]);
    expect(await num("select count(*)::int n from strategy_playbooks p join telegram_sources s on s.id = p.telegram_source_id where s.chat_id = $1", [String(CHAT_H)])).toBe(0); // a refusal writes nothing
    const act = await pb(ADM.ownerToken, { channel: good.label, expectedVersion: 0, idempotencyKey: idem, note: "measured on two years of history" });
    expect(act.statusCode, act.body).toBe(201);
    expect(act.json()).toMatchObject({ status: "ACTIVATED", playbook: { version: 1, activatedBy: "platform owner" }, evaluation: { resolved: 49, profileCalls: 21 } });
    const replay = await pb(ADM.ownerToken, { channel: good.label, expectedVersion: 0, idempotencyKey: idem, note: "measured on two years of history" });
    expect(replay.statusCode).toBe(200); expect(replay.json()).toMatchObject({ replayed: true, playbook: { version: 1 } });
    expect(await num("select count(*)::int n from playbook_versions v join strategy_playbooks p on p.id = v.playbook_id join telegram_sources s on s.id = p.telegram_source_id where s.chat_id = $1", [String(CHAT_H)])).toBe(1);
    const rowH2 = ((await call("GET", "/admin/signal-history/track-records", ADM.adminToken)).json().channels as Array<Record<string, unknown>>).find((c) => c.channel === good.label);
    expect(rowH2?.["playbook"]).toMatchObject({ latestVersion: 1, active: { version: 1, resolved: 49 } });

    // the channels' next live calls: the same call as S1, through intake, candidacy, research (13 agents), evaluation and the release gate at the platform default
    clock = new Date(T0.getTime() + 60 * 60_000);
    const live = async (chat: number, messageId: number): Promise<string> => {
      const r = await deliver(messageId, TEXT1, 2, chat); expect(r.statusCode, r.body).toBe(200); expect(await drain()).toBe(1);
      const sourceId = String((await one("select id from telegram_sources where chat_id = $1", [String(chat)]))["id"]);
      expect(await candidacy(sourceId)).toMatchObject({ created: 1, failed: 0 });
      const id = await candidateOfMessage(messageId, sourceId); expect(id).not.toBe(""); return id;
    };
    const cH = await live(CHAT_H, 301), cT = await live(CHAT_T, 401);
    expect(String((await one("select s.channel_identifier c from telegram_sources s where s.chat_id = $1", [String(CHAT_H)]))["c"])).toBe(liveH); // the source the playbook was activated on
    // the same fully sourced synthetic owner feed as S1, its bars ending at this test clock (an hour later)
    const fresh = world({ symbol: U, kind: "index-option", series: { symbol: U, intervalSeconds: 900, bars: trendBars(NIFTY_LAST, clock) }, last: NIFTY_LAST, now: clock, patternFeatures: await featuresOf(cH) }, "all");
    expect(await researchTick(createProductionRegistry(fresh))).toMatchObject({ research: { researched: 2, failed: 0 } });
    const codes = async (cid: string) => { const pkg = await getLatestResearchPackage(db, cid), runs = await listResearchAgentRuns(db, String(pkg?.id)); return { si: (runs.find((x) => x.agentId === "signal-integrity-v1")?.findings as Array<{ code: string }>).map((f) => f.code).sort(), ch: (runs.find((x) => x.agentId === "independent-challenger-v1")?.findings as Array<{ code: string }>).map((f) => f.code).sort(), completed: runs.filter((x) => x.status === "COMPLETED").length }; };
    const rH = await codes(cH), rT = await codes(cT);
    expect(rH).toEqual({ si: ["STOP_VERY_WIDE"], ch: [], completed: 13 }); // the channel's measured record reached research
    expect(rT.si).toContain("SOURCE_INTELLIGENCE_UNAVAILABLE"); expect(rT.ch).toContain("SOURCE_INTELLIGENCE_NOT_VALID"); // the thin record is honestly not enough
    const sH = (await candidateStrength(evalDeps(), await stored(cH), clock)).conf, sHNoPlaybook = (await candidateStrength({ ...evalDeps(), strategy: null }, await stored(cH), clock)).conf, sT = (await candidateStrength(evalDeps(), await stored(cT), clock)).conf;
    const comp = (c: typeof sH, id: string) => c.components.find((x) => x.id === id);
    expect(sH.score).toBeGreaterThanOrEqual(75); expect(comp(sH, "STRATEGY_PERFORMANCE")).toMatchObject({ status: "SCORED" }); expect(comp(sH, "CHALLENGER")?.value).toBe(0);
    expect(sHNoPlaybook.score).toBeLessThan(75); // the track record alone is not enough: the owner's playbook decision is what lifts it over the threshold
    expect(sT.score).toBeLessThan(75); expect(comp(sT, "STRATEGY_PERFORMANCE")?.status).toBe("MISSING");
    const e = await evaluationCycle();
    const gH = await releaseOf(cH), gT = await releaseOf(cT);
    expect(gH.released).toEqual([expect.objectContaining({ rule_source: "PLATFORM_DEFAULT", min_strength: 75 })]);
    expect(await num("select count(*)::int n from candidate_admin_reviews where candidate_id = $1", [cH])).toBe(0); // no administrator step
    expect(gT.released).toEqual([]); expect(gT.screenings).toEqual([expect.objectContaining({ outcome: "HELD_BELOW_THRESHOLD", min_strength: 75 })]);
    const dH = byTrader(await distributed(cH)); expect(dH).toEqual({ W: "WITHHELD:underlying_not_allowed", A: "DISTRIBUTED:default_all", B: "DISTRIBUTED:default_all" });
    expect(await distributed(cT)).toEqual([]);

    R.findings.push({ id: "TR-01", severity: "P1", title: "An imported and evaluated channel history never became that channel's track record: the signal-history evaluation (0115) did not feed the scorecard / trust tier research reads (keyed by the LIVE channel identifier), and no service performed the owner's channel-playbook activation, so a live channel stayed 'unknown' and could not reach 75 on real research",
      status: "FIXED: packages/quant/src/channelTrackRecord.ts (outcome labels on the stored series -> explicit live-identifier link -> point-in-time scorecard and trust tier -> pattern library; the measured playbook through the existing owner activation), apps/api/src/signalHistoryApi.ts (run after every evaluation; GET track-records, POST track-records/rebuild, POST track-records/playbook, owner only, expectedVersion + idempotency key, audited), admin Signal history page",
      evidence: toJson({ before: { trust: { tier: before.tier, reason: before.reason }, note: "imported and evaluated history, live identifier unknown to research; the thin-history channel below shows the same outcome: strength under 75, held" },
        after: { trust: { tier: after.tier, evaluable: after.evaluable, scorecardAsOf: after.asOf }, playbook: { version: 1, resolvedOutOfSample: act.json().evaluation.resolved, avgR: act.json().evaluation.avgR }, strength: sH.score, withoutPlaybook: sHNoPlaybook.score, gate: "AUTO_RELEASED", distribution: dH },
        thinChannel: { tier: trT?.tier, evaluable: trT?.evaluable, playbook: "refused: evaluation_sample_too_small", strength: sT.score, gate: String(gT.screenings[0]?.["outcome"] ?? "none") } }) as Record<string, Json> });
    stage("10", "A channel's imported history becomes its track record (TR-01, production path only)", {
      imported: { measured: { calls: HH.calls.length, pages: good.pages }, thin: { calls: HT.calls.length, pages: thin.pages } }, liveRowsWritten: 0,
      trustBefore: `${before.tier} (${before.reason})`, trackRecordMeasured: { tier: trH?.tier, evaluable: trH?.evaluable, labelled: trH?.labelled, liveIdentifierLinked: trH?.aliasLinked, trigger: "after the evaluation, automatically" },
      trackRecordThin: { tier: trT?.tier, evaluable: trT?.evaluable }, pointInTime: "a signal before the scorecard's as-of: NO_SCORECARD_AT_SIGNAL_TIME; after it: tier A", rebuildSameDay: "no new scorecard run",
      playbook: { admin: 403, thinChannel: "409 evaluation_sample_too_small", staleVersion: "409 stale_version", owner: `201 version 1 (out of sample: ${act.json().evaluation.resolved} resolved calls after ${act.json().evaluation.profileCalls} profile calls, avgR ${act.json().evaluation.avgR})`, replay: "200 replayed, no new version" },
      research: { measured: rH, thin: rT }, strength: { measured: sH.score, measuredWithoutPlaybook: sHNoPlaybook.score, thin: sT.score }, gate: { measured: gH.released[0] ?? null, thin: gT.screenings[0]?.["reason"] ?? null }, distribution: dH, cycle: { autoReleased: e.autoReleased, heldBelowThreshold: e.heldBelowThreshold },
    });
  }, 300_000);
});
