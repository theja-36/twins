/**
 * TWINS background worker — BullMQ consumer (spec section 46).
 *
 * Consumes jobs from Redis queues and runs the data-ingestion + validation
 * pipeline. Two queues are active:
 *
 *   signal_queue   — Telegram message ingestion → signal extraction →
 *                    market context refresh → validation pipeline
 *   market_queue   — standalone market-bar ingestion (driven by scheduler)
 *
 * Safety invariants (spec section 2/45/47):
 * - The shared live-trading guard (@twins/config) runs first; the process exits if live trading is configured.
 * - All database writes go through Drizzle (PostgreSQL is the source of
 *   record; Redis is ephemeral queue transport only, spec section 47).
 * - A failed job is recorded in the `jobs` table (via runIngestionJob) and
 *   moved to the BullMQ dead-letter queue; errors are never silently swallowed.
 * - Idempotency: duplicate Telegram updates carry the same BullMQ job ID
 *   (set by the API) and are rejected at the queue level before reaching
 *   this handler. Storage-level deduplication (telegram_messages unique
 *   index) is the backstop.
 */

import { loadExchangeCalendar, loadMarketFeedScope, manualScanExpired, mayUseMarketData } from "@twins/shared";
import { UnrecoverableError, Queue, Worker, type Job } from "bullmq";
import { startLiveReconcileLoop } from "./liveReconcile";
import { assertIntakeEnabled, configureRuntimeState, currentRuntimeState, pgStateSource, SafetyRefusalError } from "@twins/runtime-state";
import { loadStopLossConfig } from "@twins/stop-loss";
import { enforceRuntimeRoleSeparation } from "@twins/audit-chain";
import { DEFAULT_REDUCE_ONLY_POLICY, getRiskDecision, intelligenceOf, reduceOnlySize, runResearchProbe } from "@twins/risk";
import { buildSourceHealth, observeProviderFiles } from "@twins/providers";
import { recordShadowObservation } from "./shadowStore.js";
import { loadReduceOnlyShadowFlag, loadShadowPersistFlag, runReduceOnlyShadow, type ShadowDeps, type ShadowInputs } from "./reduceOnlyShadow.js";
import { shadowVolatilityFromFile } from "./volatilityInput.js";
import { loadPaperConfig, snapshotPriceSource, startPaperLoop } from "@twins/paper";
import { alerterFromEnv, observe, recordProcessStart, type Alerter } from "@twins/alerting";
import { loadOpportunityConfig, runOpportunityCycle, runResearchOnly } from "@twins/opportunity";
import { channelPlaybookStrategyProvider, databaseSpecProvider, loadEvaluationConfig, fileSpecProvider, runEvaluationCycle, loadDistributionDefault, loadAdminApprovalMode, type SpecProvider } from "@twins/planning";
import { dispatchApprovalNotifications, loadDecisionConfig, retryInboxDeliveries, runDecisionCycle } from "@twins/decision";
import { loadOutcomeLearningConfig, runLearningCycle } from "@twins/outcomes";
import { liveBarsFromCandles, loadBacktestCycleConfig, loadCodeCommit, loadGateConfig, loadLearningCycleConfig, loadValidationPolicy, opportunityGate, runBacktestCycle, runStrategyLearningCycle } from "@twins/quant";
import { loadOptionSnapshotConfig, runOptionSnapshotCycle } from "./optionSnapshots";
import { loadFollowUpConfig, runFollowUpCycle } from "./telegramFollowUps";
import { loadCounterfactualConfig, runCounterfactualCycle } from "./counterfactuals";
import { advanceOpenOrders, loadExecutionConfig, monitorPositions, runAutoExecutionCycle, paperPortfolioProvider, snapshotPriceProvider, type AlertEvent, type PriceProvider } from "@twins/execution";
import { ohlcRegimeProvider, createDefaultRegistry, createRunObserver, loadObservabilityConfig, logProviderAvailability, observeConfigLoad, createProductionRegistry, historicalDatasetReference, advisoryUntilSourced, loadAgentEngineConfig, loadAgentRulesConfig, resolveCalendarMacroProviders, resolveHistoricalProviders, resolveInstrumentReference, resolveNewsConstituentProviders, resolveOhlcProviders, resolveQuoteProviders, runAgentEngine, runAgentEngineShadow, type AgentRulesConfig } from "@twins/agents";
import { createPendingRiskDecisionForOptionsClaim, createPendingRiskDecisionForSignal, recordIntelligenceForOptionsClaim, recordIntelligenceForSignal, RiskDecisionError, sizeLatestRiskDecisionForOptionsClaim, sizeLatestRiskDecisionForSignal, evaluatePortfolioRisk, evaluateMarketRisk, type MarketAlert, type MarketDataProvider } from "@twins/risk";
import { withIntakeGate } from "./safetyGate.js";
import { ProgressTracker, workerOptionsFor } from "./reliability.js";
import { processOutboxQueueJob, startOutboxReconciler, type OutboxJobPayload } from "./outbox.js";
import { loadWebCrawlConfig, processWebCrawlJob, startWebCrawlLoop, WEB_CRAWL_QUEUE, type WebCrawlJobData } from "./webCrawl.js";
import { Redis } from "ioredis";
import { describeErrorSafely, installOutageGuard, throttledErrorLogger, type StructuredLogger } from "@twins/shared";
import { buildJobLogContext } from "./correlationLog.js";
import { InvalidJobInputError, ReconciliationRequiredError } from "./jobErrors.js";
import { parseJobTimestamp } from "./jobTimestamp.js";
/** Consecutive planning cycles in which at least one account's halt state could not be established (see runEvaluationCycle: fail closed). Alerts after this many, or at once on a configuration fault. */
let planningHaltFailureStreak = 0;
const PLANNING_HALT_ALERT_AFTER = 2;
import { parseCapture, processTelegramEventsJob, type CapturePayload, type TelegramEventsJobPayload } from "./telegramEvents.js";
import { randomUUID } from "node:crypto";
import { enforceLiveTradingGuard, loadConfig } from "@twins/config";
import { createBoundedDb, startHeartbeat, distributionPolicies, recordDistribution, withdrawnFrom, latestAutoReleasePolicy, recordAutoRelease, recordReleaseScreening, autoReleasesFor, candidateVerdicts, type Db } from "@twins/database";
import { createSecurityMonitor } from "./securityMonitor.js";
import { annotateNewsEvidence, seedFinancialReference } from "@twins/entities";
import {
  createRegistryIntakePolicy,
  getRevisionStates,
  ingestMarketBars,
  ingestTelegramMessages,
  recordCaptureEvent,
  recordTelegramNewsEvidence,
  resolveTelegramSource,
  runIngestionJob,
  type RegistryIntakePolicy,
} from "@twins/ingestion";
import { loadTelegramCandidateConfig, runTelegramCandidateCycle, classifyClaimOnIntake, loadClassifyOnIntakeFlag, analyzeTelegramText, applySourceDefaultBasis, assessOptionsClaim, parseSourceBasisConfig, createManualReferenceContractMaster, createProviderSnapshotContractMaster, parseProviderSnapshotFile, createSignalFromTelegramMessage, parseManualReferenceFile, recordOptionsIntake, unconfiguredContractMaster, unavailablePremiumProvider, TELEGRAM_PARSER_VERSION, type OptionsContractMaster } from "@twins/signals";
import { readFileSync } from "node:fs";
import { findValidationByKey, validateSignal } from "@twins/decision-intelligence";
import { loadSignalMarketRefresh, SIGNAL_MARKET_REFRESH_ENV, type SignalMarketRefresh } from "./marketRefresh";
import { loadMarketIngestionConfig, startMarketIngestion } from "./marketIngestion";
import {
  marketDataProviders,
  YahooFinanceAdapter,
  YAHOO_PROVIDER_NAME,
} from "@twins/adapter-market";
import {
  telegramProviders,
  TelegramBotWebhookAdapter,
  TELEGRAM_BOT_WEBHOOK_PROVIDER_NAME,
  chatIdOfQueuedMessage,
  textSha256Hex,
  USER_CAPTURE_PROVIDER_NAME,
  loadTelegramIntakePolicy,
  type NormalizedTelegramMessage,
  type TelegramIntakePolicy,
} from "@twins/adapter-telegram";
import type { MarketBarRequest } from "@twins/types";

// ─── Config & safety gate ──────────────────────────────────────────────────

enforceLiveTradingGuard("worker");
const config = loadConfig();

// Standard process logger: JSON lines plus alerts for the events in the alert policy (docs/twins/OPERATIONAL_ALERTING.md).
const observed = observe("worker");

console.log(
  `[worker] starting appEnv=${config.appEnv} tradingMode=${config.tradingMode} liveTradingEnabled=${config.liveTradingEnabled}`,
);

// ─── Process-owned bounded database lifecycle (audit REL-01 / CORE-01) ─────
// Bounded connection pool sized for worker concurrency (2 signal + 4 market + headroom).
// Dedicated close() drains the pool gracefully on shutdown.
export const workerDb = createBoundedDb({
  max: 10,
  idleTimeoutMillis: 30000,
});

// ─── Runtime safety state (Stage 1 / Task 2) ───────────────────────────────
// Every critical loop reads the database-backed controls (kill switch, intake, trading) through this one per-process instance. Fail closed:
// an unreadable state refuses. Not configured under NODE_ENV=test, where the vitest setup installs an explicit test source instead.
if (process.env["NODE_ENV"] !== "test") {
  configureRuntimeState({ source: pgStateSource(workerDb.pool), logger: observed.logger });
  // Role separation (Stage 1 / Task 3): outside local development the worker must run as the least-privilege role, or it refuses to start (exit 82).
  if (config.appEnv !== "development") await enforceRuntimeRoleSeparation("worker", workerDb.pool);
  // P0 hardening (HB-03 / HB-04): the research-assessment check needs read access to the agent tables and a database engine flag that agrees with TWINS_AGENT_ENGINE_ENABLED. When the check applies
  // a missing grant or a mismatch stops the process here (fail closed) instead of failing per request or being skipped.
  await runResearchProbe(workerDb.db, observed.logger);
}

// ─── Register concrete adapters ────────────────────────────────────────────

marketDataProviders.register(YAHOO_PROVIDER_NAME, new YahooFinanceAdapter());
telegramProviders.register(
  TELEGRAM_BOT_WEBHOOK_PROVIDER_NAME,
  new TelegramBotWebhookAdapter(),
);

// ─── Job-payload types (must match what the API / scheduler enqueues) ──────

export interface TelegramJobPayload {
  jobType: "telegram_messages";
  providerName: string;
  /**
   * End-to-end correlation LOG metadata minted at intake. Optional: jobs queued before this field
   * existed have none and are processed normally (a worker-generated id is used and flagged).
   * Never a deduplication key.
   */
  correlation?: { correlationId: string; requestId: string; receivedAt: string };
  telegram: {
    params: { channelIdentifier: string; sinceExternalMessageId?: string };
    /** Already-normalized message passed from the webhook handler to avoid a
     *  second Telegram API call. If absent the worker would call fetchMessages()
     *  but since we use a webhook-driven adapter that throws on fetchMessages(),
     *  this field is always required for telegram jobs. */
    normalizedMessage: NormalizedTelegramMessage;
    exchange: string;
    instrumentType: string;
    /**
     * Provenance of a read-only User API capture (live or history). ABSENT on the original Bot API webhook jobs, which
     * follow their existing path unchanged.
     */
    capture?: CapturePayload;
  };
}

export interface MarketBarsJobPayload {
  jobType: "market_bars";
  providerName: string;
  market: {
    request: { instrument: { symbol: string; exchange: string }; timeframe: string; from: string; to: string };
    instrumentType: string;
    maxStalenessMs?: number;
  };
}

/** Everything the signal queue can carry: message jobs (Bot API or User API capture) and observed-deletion event jobs. */
export type SignalQueueJobPayload = TelegramJobPayload | TelegramEventsJobPayload | OutboxJobPayload;
export type WorkerJobPayload = SignalQueueJobPayload | MarketBarsJobPayload;

// ─── Queue boundary ────────────────────────────────────────────────────────

/**
 * Queue-processing boundary for telegram jobs. Only permanent invalid input
 * (InvalidJobInputError) is translated into BullMQ's UnrecoverableError, which
 * fails the job immediately without consuming remaining attempts. Every other
 * error propagates unchanged so normal attempts/backoff apply. The message
 * carries only the job id and external message id - no payload or secrets.
 */
export interface TelegramJobOptions {
  /** Durable-intake retry backoff (tests inject a fast policy; production uses the default). */
  outboxRetryPolicy?: { baseMs: number; maxMs: number };
  /** Contract master for options assessments (tests inject one). Default: the explicitly configured one, else NONE. */
  optionsMaster?: OptionsContractMaster;
  /** Structured logger (tests inject a capture sink). Defaults to JSON lines on the console. */
  logger?: StructuredLogger;
  /**
   * Classify each newly recorded options claim right after it is stored (Master Build Stage 03). Default: TWINS_CLASSIFY_ON_INTAKE read at startup (default false). Evidence only: it
   * never blocks, delays or fails the intake, and decides nothing.
   */
  classifyOnIntake?: boolean;
  /**
   * Which chats may be ingested and whether only options messages may proceed. Default: the policy read from
   * TWINS_TELEGRAM_ALLOWED_CHAT_IDS / TWINS_TELEGRAM_OPTIONS_ONLY at startup (missing/empty = NO chat approved).
   * Tests inject an explicit policy.
   */
  intakePolicy?: Pick<TelegramIntakePolicy, "isChatApproved" | "optionsOnly">;
  /**
   * Which market bars the validation analyses. Default (and the only production behaviour): the Yahoo daily bars this worker just
   * refreshed - never synthetic rows. Tests that run the pipeline on SYNTHETIC bars name that source and context explicitly,
   * so they do not depend on whatever real bars happen to be in the database (which age out of the freshness window).
   */
  analysisMarket?: { source: string; timeframe: string; context?: "analysis" | "synthetic" };
  /**
   * Whether the equity-signal path fetches market bars from Yahoo Finance before validating (an EXTERNAL provider call). Default: TWINS_SIGNAL_MARKET_REFRESH
   * read at startup, which is OFF unless it is exactly `yahoo` (./marketRefresh.ts). Tests that exercise the refresh pass it explicitly.
   */
  marketRefresh?: SignalMarketRefresh;
}

export type TelegramJobOutcomeKind =
  | "validation_created"
  | "validation_already_existed"
  | "no_signal"
  | "ambiguous_message_no_signal"
  | "options_claim_not_ingested"
  | "rejected_data_quality"
  | "message_row_missing"
  /** The queued message's chat is not on the approved list: nothing was written or started. */
  | "chat_not_approved"
  /** Options-only mode: the message is not an options message: nothing was written or started. */
  | "non_options_blocked"
  /** ADR-030: a NEWS channel's message: stored raw, then written to the news evidence ledger (never parsed as a signal). */
  | "news_evidence_recorded"
  | "news_evidence_duplicate"
  | "news_evidence_skipped";

export interface TelegramJobOutcome {
  outcome: TelegramJobOutcomeKind;
  signalId?: string;
  validationId?: string;
  /** Reason codes of an unsupported/unverified options intake (codes only; the raw message stays in telegram_messages). */
  reasonCodes?: string[];
  /** The options_claims row recorded (or found, on a retry) for this message and parser version. */
  optionsClaimId?: string;
}

/**
 * Options assessments use NO contract master (and no premium provider) unless one is explicitly configured:
 * TWINS_OPTIONS_MANUAL_REFERENCE=<path to a manual-format reference file>. A configured but malformed file fails at
 * startup (fail-closed). The CLI's sample/manual reference files are never attached implicitly.
 */
const optionsReferencePath = process.env["TWINS_OPTIONS_MANUAL_REFERENCE"];
const optionsProviderSnapshotPath = process.env["TWINS_OPTIONS_PROVIDER_SNAPSHOT"];
if (optionsReferencePath && optionsProviderSnapshotPath) {
  throw new Error("TWINS_OPTIONS_MANUAL_REFERENCE and TWINS_OPTIONS_PROVIDER_SNAPSHOT are both set; configure exactly one (references are never merged or silently chosen)");
}
// An imported provider snapshot (provider-listed only) is enabled ONLY by TWINS_OPTIONS_PROVIDER_SNAPSHOT; never by default.
export const configuredOptionsMaster: OptionsContractMaster | null = optionsReferencePath
  ? createManualReferenceContractMaster(parseManualReferenceFile(JSON.parse(readFileSync(optionsReferencePath, "utf8"))))
  : optionsProviderSnapshotPath
    ? createProviderSnapshotContractMaster(parseProviderSnapshotFile(JSON.parse(readFileSync(optionsProviderSnapshotPath, "utf8"))))
    : null;

const defaultWorkerLogger = observed.logger;

/** Mandatory stop-loss sanity bounds (TWINS_STOPLOSS_MAX_RISK_PCT_*); a malformed override makes the worker refuse to start. */
const stopLossConfig = loadStopLossConfig();

/**
 * Fail-closed intake policy for this process: TWINS_TELEGRAM_ALLOWED_CHAT_IDS (missing/empty approves NO chat; malformed
 * throws here, so the worker does not start) and TWINS_TELEGRAM_OPTIONS_ONLY ("true"/"false"; anything else throws).
 */
const defaultIntakePolicy: Pick<TelegramIntakePolicy, "isChatApproved" | "optionsOnly"> = loadTelegramIntakePolicy();
/** ADR-030: the allowlist above OR an ACTIVE channel in the Integration Hub's registry (migration 0083), with its purpose. One per database handle. */
const registryPolicies = new WeakMap<object, RegistryIntakePolicy>();
export function registryIntakePolicyFor(db: Db): RegistryIntakePolicy {
  let p = registryPolicies.get(db as object);
  if (!p) { p = createRegistryIntakePolicy(db as never, defaultIntakePolicy, { onError: () => defaultWorkerLogger.warn("worker.intake.registry_unavailable", {}) }); registryPolicies.set(db as object, p); }
  return p;
}
type JobPolicy = Pick<TelegramIntakePolicy, "isChatApproved" | "optionsOnly"> & Partial<Pick<RegistryIntakePolicy, "refresh" | "purposeOf">>;

export async function processTelegramQueueJob(
  job: Job<TelegramJobPayload>,
  correlationId?: string,
  db: Db = workerDb.db,
  options: TelegramJobOptions = {},
): Promise<void> {
  // Runtime safety boundary: before ANYTHING is read, written or logged as started. A refusal is not a job failure (see safetyGate.ts).
  await assertIntakeEnabled("worker.telegram_job");
  const log = (options.logger ?? defaultWorkerLogger).child(buildJobLogContext(job, correlationId));
  const startedAt = Date.now();
  log.info("worker.job.started");
  try {
    const result = await processTelegramJob(job, correlationId, db, {
      logger: log,
      ...(options.intakePolicy ? { intakePolicy: options.intakePolicy } : {}),
      ...(options.analysisMarket ? { analysisMarket: options.analysisMarket } : {}),
      ...(options.marketRefresh ? { marketRefresh: options.marketRefresh } : {}),
    });
    log.info("worker.job.completed", { ...result, durationMs: Date.now() - startedAt });
  } catch (err) {
    const permanent = err instanceof ReconciliationRequiredError || err instanceof InvalidJobInputError;
    // Safe diagnostics only (code + class name); the error message is never logged.
    log.error("worker.job.failed", { ...describeErrorSafely(err), retryable: !permanent, durationMs: Date.now() - startedAt });
    if (err instanceof ReconciliationRequiredError) {
      throw new UnrecoverableError(
        `${err.message} (reconciliation required; jobId=${job.id ?? "unknown"})`,
      );
    }
    if (err instanceof InvalidJobInputError) {
      const messageId = job.data?.telegram?.normalizedMessage?.externalMessageId ?? "unknown";
      throw new UnrecoverableError(
        `${err.message} (permanent invalid input; jobId=${job.id ?? "unknown"} externalMessageId=${messageId})`,
      );
    }
    throw err;
  }
}

/**
 * Queue boundary for observed-deletion event jobs (User API capture). Same log context and error mapping as message jobs:
 * only permanent invalid input becomes an UnrecoverableError; everything else propagates for the normal attempts/backoff.
 */
export async function processTelegramEventsQueueJob(
  job: Job<TelegramEventsJobPayload>,
  correlationId?: string,
  db: Db = workerDb.db,
  options: TelegramJobOptions = {},
): Promise<void> {
  await assertIntakeEnabled("worker.telegram_events_job");
  const log = (options.logger ?? defaultWorkerLogger).child(buildJobLogContext(job, correlationId));
  const startedAt = Date.now();
  log.info("worker.job.started");
  try {
    const eventsPolicy: JobPolicy = options.intakePolicy ?? registryIntakePolicyFor(db); if (eventsPolicy.refresh) await eventsPolicy.refresh(); // ADR-030: registry channels too
    const result = await processTelegramEventsJob(job.data, db, { logger: log, intakePolicy: eventsPolicy });
    log.info("worker.job.completed", { ...result, durationMs: Date.now() - startedAt });
  } catch (err) {
    const permanent = err instanceof InvalidJobInputError;
    log.error("worker.job.failed", { ...describeErrorSafely(err), retryable: !permanent, durationMs: Date.now() - startedAt });
    if (err instanceof InvalidJobInputError) {
      throw new UnrecoverableError(`${err.message} (permanent invalid input; jobId=${job.id ?? "unknown"})`);
    }
    throw err;
  }
}

/**
 * The signal queue handler: ONLY `jobType: "telegram_events"` goes to the events handler; every other payload (all existing
 * jobs, including legacy ones) takes the unchanged message path.
 */
export async function processSignalQueueJob(
  job: Job<SignalQueueJobPayload>,
  correlationId?: string,
  db: Db = workerDb.db,
  options: TelegramJobOptions = {},
): Promise<void> {
  const data = job.data as { jobType?: unknown } | undefined;
  if (data?.jobType === "telegram_outbox") {
    // Durable intake (Stage 2 / Task 2): the job carries only the outbox row id. Jobs queued before this change keep their full payload and take the paths below.
    await processOutboxQueueJob(job as unknown as Job<OutboxJobPayload>, db, {
      logger: options.logger ?? defaultWorkerLogger,
      ...(options.outboxRetryPolicy ? { retryPolicy: options.outboxRetryPolicy } : {}),
      runPipeline: (pseudoJob) => processSignalQueueJob(pseudoJob as Job<SignalQueueJobPayload>, correlationId, db, options),
    });
    return;
  }
  if (data?.jobType === "telegram_events") {
    return processTelegramEventsQueueJob(job as Job<TelegramEventsJobPayload>, correlationId, db, options);
  }
  return processTelegramQueueJob(job as Job<TelegramJobPayload>, correlationId, db, options);
}


/**
 * Stage 3 / Task 1: the first (PENDING) risk decision for a validated signal or a recorded options claim. Nothing is sized, limited or sent for approval
 * here. Fail closed: a database or runtime-state error propagates (the intake outbox retries; the creation is idempotent per subject). A safety refusal
 * keeps its identity so the intake gate pauses the job instead of consuming an attempt.
 */
/**
 * The market-data seam for the market-risk gates (Stage 3 / Task 5). NO live market-data provider exists (Zerodha / vendor feeds are out of scope), so this is
 * unset in every real process: a portfolio-passed decision then stays PENDING and can never become approval-eligible (fail closed). Tests inject synthetic ones.
 */
let marketDataProvider: MarketDataProvider | undefined;
export function configureMarketDataProvider(provider: MarketDataProvider | undefined): void {
  marketDataProvider = provider;
}
let marketAlerter: Alerter | null | undefined;
function alertMarket(log: StructuredLogger, a: MarketAlert): void {
  if (marketAlerter === undefined) {
    try { marketAlerter = alerterFromEnv(process.env, "worker", log); } catch { marketAlerter = null; }
  }
  marketAlerter?.alert({ ...a, dedupeKey: `${a.code}:${a.details.reason}:${a.details.kind}` });
}

// Stage 5: the agent engine. DISABLED by default (TWINS_AGENT_ENGINE_ENABLED): then the registry is empty, nothing is loaded and the risk flow below is exactly as before. Only when it is
// explicitly enabled are the production agents (signal integrity, instrument verification) registered - with the configured rules and instrument reference. A malformed configuration
// or an unreadable instrument-reference file throws here, at start-up (fail closed).
// Stage 5 / Task 9: a malformed configuration is logged (redacted: setting names, never values) before start-up fails; the engine's records are bounded (see observability.ts).
const observabilityConfig = observeConfigLoad(defaultWorkerLogger, "agent-observability", () => loadObservabilityConfig());
const agentEngineConfig = observeConfigLoad(defaultWorkerLogger, "agent-engine", () => loadAgentEngineConfig());
// Stage 05: the Independent Opportunity Engine. DISABLED by default; a malformed setting fails start-up (fail closed). When enabled it reads the OHLC / last-price providers from the agent rules, loaded SEPARATELY below so that the production agents still exist only when the agent engine is explicitly enabled.
const opportunityConfig = observeConfigLoad(defaultWorkerLogger, "opportunity-engine", () => loadOpportunityConfig());
// Market feed scope (owner decision D3): with TWINS_MARKET_FEED_OWNER set, candidates are evaluated and decisions created only for that user. Unset: every account, as before. Malformed: the worker does not start.
const marketFeedScope = loadMarketFeedScope(process.env);
// Stage 06: capital / risk / confidence / simulation evaluation of READY candidates. DISABLED by default. Specifications and fees come ONLY from an operator file (TWINS_SPECS_FILE); with none, instruments are BLOCKED (SPEC_UNAVAILABLE), never guessed.
const evaluationConfig = observeConfigLoad(defaultWorkerLogger, "evaluation", () => loadEvaluationConfig());
// D27: what a trader with no administrator policy receives ("all", the behaviour before D27, or "none"). Strict: a bad value stops the worker at start-up.
const distributionDefault = observeConfigLoad(defaultWorkerLogger, "distribution", () => loadDistributionDefault());
/** GR-05 (0091): the administrator's approval before distribution ("required" by default; "off" distributes by policy alone). OWNER TO CONFIRM (O10). */
const adminApprovalMode = observeConfigLoad(defaultWorkerLogger, "distribution_admin_approval", () => loadAdminApprovalMode());
// Stage 07: decisions and PAPER trade management. Both DISABLED by default. There is no live price source (G-20): the management loop reads only the file last-price snapshot, labelled by the source the snapshot declares (LIVE only for the registered Kite feed, FIXTURE otherwise: E2E-02); missing or stale prices are recorded as monitoring UNAVAILABLE. Live execution modes cannot be enabled by any setting.
const decisionConfig = observeConfigLoad(defaultWorkerLogger, "decisions", () => loadDecisionConfig());
// R5: the strategy-validation gate for opportunities (TWINS_QUANT_OPPORTUNITY_GATE = enforce | annotate | off; enforce when unset). Strictly parsed: a typo refuses to start instead of silently disabling the gate.
const quantGateConfig = observeConfigLoad(defaultWorkerLogger, "quant-opportunity-gate", () => loadGateConfig());
const executionConfig = observeConfigLoad(defaultWorkerLogger, "execution", () => loadExecutionConfig());
const specProvider: SpecProvider | null = evaluationConfig.enabled || decisionConfig.enabled || executionConfig.enabled || executionConfig.managementEnabled ? observeConfigLoad(defaultWorkerLogger, "specs", () => (process.env["TWINS_SPECS_FILE"] ? fileSpecProvider(process.env["TWINS_SPECS_FILE"]) : databaseSpecProvider(workerDb.db))) : null;
const agentRules = agentEngineConfig.enabled || agentEngineConfig.shadow ? observeConfigLoad(defaultWorkerLogger, "agent-rules", () => loadAgentRulesConfig()) : null;
const agentRegistries = new WeakMap<Db, ReturnType<typeof createDefaultRegistry>>();
const agentReference = agentRules ? observeConfigLoad(defaultWorkerLogger, "agent-instrument-reference", () => resolveInstrumentReference(agentRules.instrument.referenceSource)) : null;
const agentProviders = agentRules ? observeConfigLoad(defaultWorkerLogger, "agent-providers", () => ({ ...resolveCalendarMacroProviders(agentRules), ...resolveNewsConstituentProviders(agentRules), ...resolveOhlcProviders(agentRules), ...resolveQuoteProviders(agentRules), ...resolveHistoricalProviders(agentRules) })) : null;
// Owner decision D18 ("advisory until sourced"): with TWINS_AGENT_UNSOURCED_ADVISORY=true, a research agent whose source is not configured is not required and not waited on (still run and recorded).
const unsourced = agentRules ? advisoryUntilSourced(agentEngineConfig, agentProviders ?? {}) : { config: agentEngineConfig, advisory: [] as string[] };
const agentRunConfig = unsourced.config;
if (unsourced.advisory.length) defaultWorkerLogger.info("agent_engine.advisory_until_sourced", { agents: unsourced.advisory });
if (agentRules) logProviderAvailability(defaultWorkerLogger, observabilityConfig, { ...(agentProviders ?? {}), instrumentReference: agentReference }, { enabled: agentEngineConfig.enabled, shadow: agentEngineConfig.shadow });
// Stage 05: provider settings for the opportunity engine (file snapshots only; nothing live exists). Independent of the agent engine's own gating.
const opportunityProviders = opportunityConfig.enabled ? (agentProviders ?? observeConfigLoad(defaultWorkerLogger, "opportunity-providers", () => resolveOhlcProviders(loadAgentRulesConfig()))) : null;
// Step 15: the strategy gate reads the canonical regime (`quant-regime-v1`) from the SAME OHLC snapshot the scanner reads, at the strategy rule's own timeframe, to enforce a version's regime rule.
// No snapshot configured: a version WITH a rule is refused (REGIME_UNKNOWN, fail closed); versions without one are unaffected.
const gateOhlc = opportunityProviders?.ohlcProvider ?? agentProviders?.ohlcProvider ?? null;
const quantStrategyGate = opportunityGate(workerDb.db, quantGateConfig, undefined, { bars: gateOhlc ? liveBarsFromCandles(gateOhlc) : null });
const agentRegistryFor = (db: Db): ReturnType<typeof createDefaultRegistry> => {
  if (!agentRules) return createDefaultRegistry();
  let r = agentRegistries.get(db);
  // 26 Nov 2026: market-context-v1 gets a regime provider over the SAME OHLC snapshot the market agents read (evidence only; the evaluation, decision and
  // management cycles below keep `regime: null`, an owner decision). No OHLC provider = no regime provider = UNAVAILABLE, exactly as before.
  if (!r) { r = createProductionRegistry({ rules: agentRules, instrumentReference: agentReference, historicalReference: historicalDatasetReference(db), ...(agentProviders ?? {}), regimeProvider: agentProviders?.ohlcProvider ? ohlcRegimeProvider(agentProviders.ohlcProvider, { dataSource: "LIVE" }) : null }); agentRegistries.set(db, r); }
  return r;
};
const agentEngineFor = (log: StructuredLogger, db: Db) => async (decisionId: string) => {
  const observer = createRunObserver(log, observabilityConfig, { riskDecisionId: decisionId });
  try {
    const result = await runAgentEngine(db, decisionId, { registry: agentRegistryFor(db), config: agentRunConfig, emit: observer.emit });
    observer.completed(result);
    return result;
  } catch (error) {
    observer.failed(error);
    throw error;
  }
};

/** Shadow mode (HB-06): evaluate and LOG only. Never throws, never halts, writes nothing; the caller ignores the outcome except for the log line. */
const agentShadowFor = (log: StructuredLogger, db: Db) => async (decisionId: string): Promise<void> => {
  const r = await runAgentEngineShadow(db, decisionId, { registry: agentRegistryFor(db), config: agentRunConfig });
  if (r.skipped === "SHADOW_OFF" || r.skipped === "ENGINE_ENFORCING") return;
  if (r.skipped !== undefined) { log.warn("agent_engine.shadow.failed", { riskDecisionId: decisionId, reason: r.skipped, errorCode: "errorCode" in r ? r.errorCode : "ERROR" }); return; }
  const count = (k: string) => r.agents.filter((a) => a.status === k).length;
  const fields = { riskDecisionId: r.riskDecisionId, status: r.status, assessment: r.assessment, wouldHalt: r.wouldHalt, durationMs: r.durationMs, agents: r.agents.length, completed: count("COMPLETED"), failed: count("FAILED"), timedOut: count("TIMEOUT"), skippedAgents: count("SKIPPED"), unavailable: count("UNAVAILABLE"), perAgent: r.agents.map((a) => `${a.agentId}:${a.status}:${a.verdict}`).join(",").slice(0, 900) };
  if (r.wouldHalt) log.warn("agent_engine.shadow.assessed", fields); else log.info("agent_engine.shadow.assessed", fields);
  if (shadowPersistEnabled) {
    try { await recordShadowObservation(db, { kind: "agent_engine", riskDecisionId: r.riskDecisionId, decisionVersion: r.decisionVersion, result: { status: r.status, assessment: r.assessment, wouldHalt: r.wouldHalt, durationMs: r.durationMs, agents: r.agents.map((a) => ({ agentId: a.agentId, status: a.status, verdict: a.verdict, confidence: a.confidence })) } }); }
    catch { log.warn("agent_engine.shadow.persist_failed", { riskDecisionId: r.riskDecisionId }); }
  }
};

// P0 #3 reduce-only sizing SHADOW (design: docs/twins/design/SHADOW_WIRING_1_3.md). Default OFF; log-only; reads files and the decision, writes nothing, is never used by a decision. A malformed flag, or the flag
// on together with the enforcing engine, fails at start-up (fail closed; the start-up guard already refuses live trading).
// Per-source default level basis for option stops (TWINS_SOURCE_DEFAULT_LEVEL_BASIS, default: none). A malformed value fails at start-up.
const sourceBasisConfig = parseSourceBasisConfig(process.env);
// Durable copy of shadow results (HB-25, migration 0032). Default OFF; best-effort; nothing reads it to decide.
const shadowPersistEnabled = loadShadowPersistFlag(process.env);
const defaultClassifyOnIntake = loadClassifyOnIntakeFlag(process.env); // strict: a malformed value stops the worker at startup
const defaultSignalMarketRefresh = loadSignalMarketRefresh(process.env); // strict as well; OFF unless exactly "yahoo" (no external call by default)
const reduceOnlyShadowEnabled = loadReduceOnlyShadowFlag(process.env, { enforcingEngine: agentEngineConfig.enabled });
const HIGH_IMPACT = new Set(["HIGH", "CRITICAL"]);
const THIN_SAMPLE = 30;
async function gatherShadowInputs(db: Db | undefined, decisionId: string): Promise<ShadowInputs> {
  const dir = process.env["TWINS_PROVIDERS_DIR"] || "/var/lib/twins-providers";
  let unusableSources: number | null = null;
  try { unusableSources = buildSourceHealth({ now: new Date(), observations: observeProviderFiles(dir) }).providers.filter((p) => !p.usable).length; } catch { /* unknown stays null */ }
  let hoursToHighImpactEvent: number | null = null;
  try {
    const ref = process.env["TWINS_AGENT_ECONOMIC_CALENDAR"] ?? "";
    if (/^(file|reload):/.test(ref)) { // reload: = the provider exporter's file (FRED world data); read fresh on every call either way
      const doc = JSON.parse(readFileSync(ref.replace(/^(file|reload):/, ""), "utf8")) as { events?: Array<{ at?: string; impact?: string }> };
      const now = Date.now();
      const hours = (doc.events ?? []).filter((e) => typeof e.at === "string" && HIGH_IMPACT.has(String(e.impact)) && Date.parse(e.at) >= now).map((e) => (Date.parse(e.at as string) - now) / 3_600_000);
      hoursToHighImpactEvent = hours.length ? Math.min(...hours) : null;
    }
  } catch { /* unknown stays null */ }
  let thinEvidence = true, unitRisk: number | null = null, volatilityRatio: number | null = null;
  try {
    const d = db ? await getRiskDecision(db, decisionId) : null;
    if (d) {
      // B-13 (Phase 6 step 7): the decision's own underlying's short/long volatility ratio, only from FRESH feed bars; otherwise null (the factor stays off)
      volatilityRatio = shadowVolatilityFromFile(process.env["TWINS_AGENT_OHLC_PROVIDER"], `${d.market ?? process.env["TWINS_AGENT_OHLC_MARKET"] ?? "NSE"}:${d.symbol}`, new Date(), loadExchangeCalendar()).ratio;
      const intel = intelligenceOf(d);
      thinEvidence = intel === null ? true : (intel.confidence.sampleSize ?? 0) < THIN_SAMPLE;
      const entry = d.entryPrice === null ? NaN : Number(d.entryPrice), level = d.stopLoss === null ? NaN : Number(d.stopLoss);
      unitRisk = Number.isFinite(entry) && Number.isFinite(level) ? Math.abs(entry - level) : null;
    }
  } catch { /* defaults stay */ }
  // drawdown: these risk decisions are platform-level (signal-derived, no trading account), so there is no account equity to measure; the ENFORCED drawdown limit is per account, in the planning pre-flight,
  // on the paper realised equity curve (B-13). It stays null: the factor is off and listed as unknown, never guessed. Volatility: see above (null unless the feed's bars are fresh).
  return { drawdownPct: null, volatilityRatio, hoursToHighImpactEvent, unusableSources, thinEvidence, unitRisk };
}
const reduceOnlyShadowDeps = (log: StructuredLogger, db: Db | undefined): ShadowDeps => ({
  enabled: reduceOnlyShadowEnabled, log,
  ...(shadowPersistEnabled && db ? { persist: (o: Parameters<NonNullable<ShadowDeps["persist"]>>[0]) => recordShadowObservation(db, o) } : {}),
  compute: (i) => reduceOnlySize(i, DEFAULT_REDUCE_ONLY_POLICY),
  gather: (o) => gatherShadowInputs(db, o.id),
});

async function recordPendingRiskDecision(
  log: StructuredLogger,
  create: () => ReturnType<typeof createPendingRiskDecisionForSignal>,
  subject: { signalId?: string; optionsClaimId?: string },
  size?: () => ReturnType<typeof sizeLatestRiskDecisionForSignal>,
  evaluate?: (decisionId: string) => ReturnType<typeof evaluatePortfolioRisk>,
  db?: Db,
  intel?: () => ReturnType<typeof recordIntelligenceForSignal>,
  agents?: (decisionId: string) => ReturnType<typeof runAgentEngine>,
  shadow?: (decisionId: string) => Promise<void>,
): Promise<void> {
  try {
    const r = await create();
    if (r.skipped) {
      log.warn("worker.risk_decision.skipped", { reason: r.skipped, ...subject });
      return;
    }
    log.info("worker.risk_decision.recorded", { riskDecisionId: r.id, created: r.created, status: r.status, decisionVersion: r.decisionVersion, ...subject });
    // Stage 4 / Task 5: record point-in-time source intelligence (trust tier + calibrated confidence) as a new decision version BEFORE sizing. Unavailable intelligence is recorded as such
    // (the decision stays PENDING with an explicit reason and cannot be sized or approved); a database / runtime-state error propagates, so the job fails closed and is retried.
    let latestId = r.id;
    if (intel) {
      const ir = await intel();
      if ("skipped" in ir) log.info("worker.source_intelligence.skipped", { reason: ir.skipped, ...subject });
      else { latestId = ir.id; log.info("worker.source_intelligence.recorded", { riskDecisionId: ir.id, created: ir.created, intelligenceStatus: ir.intelligenceStatus, reasonCode: ir.reasonCode, trustTier: ir.trustTier, confidenceTier: ir.confidenceTier, decisionVersion: ir.decisionVersion, ...subject }); }
    }
    // Stage 5 / Task 1: the agent-engine extension point (after source intelligence, before sizing and the later gates). Disabled by default => skipped, nothing changes. When enabled, a
    // BLOCKED / INCOMPLETE / ADVERSE research assessment (or a missing required agent result) stops the flow here: the decision stays PENDING and can never be sized, gated or approved.
    // The assessment never grants approval and never bypasses a later gate. A database or runtime-state error propagates (fail closed).
    if (agents) {
      const ar = await agents(latestId);
      if (!ar.skipped) {
        log.info("worker.agent_engine.recorded", { riskDecisionId: ar.riskDecisionId, runId: ar.runId, created: ar.created, status: ar.status, assessment: ar.assessment, agents: ar.agents, ...subject });
        if (ar.halt) { log.warn("worker.agent_engine.halted", { riskDecisionId: ar.riskDecisionId, assessment: ar.assessment, ...subject }); return; }
      }
    }
    // Shadow mode (HB-06): observe-only. Runs after the enforcing hook, can never halt or fail the flow (errors are swallowed and logged), writes nothing.
    if (shadow) { try { await shadow(latestId); } catch { log.warn("agent_engine.shadow.failed", { riskDecisionId: latestId, reason: "SHADOW_ERROR", errorCode: "ERROR" }); } }
    // Stage 3 / Task 2: append the position-size version. Planning only: no order, broker call or approval is produced.
    const sz = size ? await size() : undefined;
    if (!sz) return;
    if ("skipped" in sz && sz.skipped) log.info("worker.risk_sizing.skipped", { reason: sz.skipped, ...subject });
    else if (!("skipped" in sz)) log.info("worker.risk_sizing.recorded", { riskDecisionId: sz.id, created: sz.created, sizingStatus: sz.sizingStatus, reasonCode: sz.reasonCode, quantity: sz.quantity, decisionVersion: sz.decisionVersion, ...subject });
    // P0 #3 shadow: observe-only, bounded, never throws, result unused. Runs after the v1 sizing record exists.
    if (!("skipped" in sz)) await runReduceOnlyShadow(reduceOnlyShadowDeps(log, db), { id: sz.id, decisionVersion: sz.decisionVersion, sizingStatus: sz.sizingStatus, quantity: sz.quantity });
    // Stage 3 / Task 3: a successfully sized (PENDING) decision is evaluated against the portfolio limits; the result is a new version. Review state only: no order, card or broker call.
    if (evaluate && !("skipped" in sz) && sz.sizingStatus === "SIZED" && sz.status === "PENDING") {
      const pf = await evaluate(sz.id);
      log.info("worker.risk_portfolio.recorded", { riskDecisionId: pf.id, created: pf.created, portfolioOutcome: pf.portfolioOutcome, reasonCode: pf.reasonCode, decisionVersion: pf.decisionVersion, ...subject });
      // Stage 3 / Task 5: a portfolio-passed decision is evaluated against the market-risk gates. Only a PASS becomes APPROVED_FOR_REVIEW (review state: no order, card or broker call).
      if (db && pf.portfolioOutcome === "APPROVED_FOR_REVIEW" && pf.status === "PENDING") {
        if (!marketDataProvider) log.info("worker.risk_market.skipped", { reason: "no_market_data_provider", riskDecisionId: pf.id, ...subject });
        else {
          try {
            const mk = await evaluateMarketRisk(db, pf.id, { provider: marketDataProvider, onMarketAlert: (a) => alertMarket(log, a) });
            log.info("worker.risk_market.recorded", { riskDecisionId: mk.id, created: mk.created, marketOutcome: mk.marketOutcome, reasonCode: mk.reasonCode, decisionVersion: mk.decisionVersion, ...subject });
          } catch (error) {
            // missing market data / event windows is not a job failure: the decision simply stays PENDING (never approved)
            if (error instanceof RiskDecisionError && (error.code === "market_data_unavailable" || error.code === "event_windows_unavailable")) log.warn("worker.risk_market.skipped", { reason: error.code, riskDecisionId: pf.id, ...subject });
            else throw error;
          }
        }
      }
    }
  } catch (error) {
    if (error instanceof RiskDecisionError && error.cause instanceof SafetyRefusalError) throw error.cause;
    throw error;
  }
}

// ─── Telegram pipeline ─────────────────────────────────────────────────────

/**
 * Full Telegram → validation pipeline for one message.
 *
 * Steps:
 *  1. Insert the telegram_messages row (idempotent via unique index).
 *  2. Extract a structured signal from rawText; skip if no BUY/SELL found.
 *  3. Refresh market context for the signal's instrument via Yahoo Finance.
 *  4. Run the full validation pipeline (Phases 5–9).
 *
 * Correlation ID is generated here so every log line for this job can be
 * traced end-to-end. No AI/LLM calls occur anywhere in this path.
 */
/** ADR-030: the public @username a registered channel was verified with (for its t.me link), or null. */
async function registeredUsernameOf(db: Db, chatId: string): Promise<string | null> {
  const { sql } = await import("drizzle-orm");
  const r = (await db.execute(sql`select username from telegram_channels where chat_id = ${chatId} and state <> 'REMOVED' limit 1`)) as unknown as { rows?: Array<Record<string, unknown>> };
  const u = r.rows?.[0]?.["username"]; return typeof u === "string" ? u : null;
}

export async function processTelegramJob(
  job: Job<TelegramJobPayload>,
  correlationId?: string,
  db: Db = workerDb.db,
  options: TelegramJobOptions = {},
): Promise<TelegramJobOutcome> {
  // When called through processTelegramQueueJob the logger already carries the job context.
  const log = options.logger ?? defaultWorkerLogger.child(buildJobLogContext(job, correlationId));
  const policy: JobPolicy = options.intakePolicy ?? registryIntakePolicyFor(db);
  if (policy.refresh) await policy.refresh();

  // Gate 1 - approved chat. Runs before ANY write or downstream work: no jobs row, source, message, signal, instrument,
  // market request or validation exists for a chat that is not approved. The job completes (it is not retried).
  const queuedMessage = job.data?.telegram?.normalizedMessage;
  const queuedChatId = queuedMessage ? chatIdOfQueuedMessage(queuedMessage) : null;
  if (!policy.isChatApproved(queuedChatId)) { // a null (unusable) id is never approved by a real policy
    log.warn("worker.intake.chat_rejected", { reason: queuedChatId === null ? "chat_id_unusable" : "chat_not_approved", chatId: queuedChatId });
    return { outcome: "chat_not_approved", reasonCodes: [queuedChatId === null ? "chat.id_unusable" : "chat.not_approved"] };
  }
  // ADR-030: what the channel is for. A NEWS channel never reaches the signal parser (and the options-only gate, which is about signals, does not apply to it).
  const purpose = policy.purposeOf ? policy.purposeOf(queuedChatId) : "SIGNAL";

  // Gate 2 - explicit options-only mode (fail closed). Only a message the options path will handle may proceed; an
  // equity-style directive, an equity-ambiguous message, a message with no directive or an unusable text is blocked here,
  // before ingestion, so it can never reach the equity signal / instrument / market-data pipeline. This is a parser
  // classification only: it verifies nothing about an options contract or premium.
  if (policy.optionsOnly && purpose !== "NEWS") {
    const text = queuedMessage?.rawText;
    const analysis = typeof text === "string" ? analyzeTelegramText(text) : undefined;
    const optionsFlow = analysis !== undefined && (analysis.kind === "options_claim" || analysis.kind === "options_unsupported" || (analysis.kind === "ambiguous" && analysis.optionsRelated === true));
    if (!optionsFlow) {
      log.warn("worker.intake.non_options_blocked", { analysisKind: analysis?.kind ?? "unreadable" });
      return { outcome: "non_options_blocked", reasonCodes: ["options_only.not_an_options_message"] };
    }
  }

  const { telegram } = job.data;
  const { exchange, instrumentType } = telegram;
  // BullMQ serialises job data as JSON, so Date fields arrive as ISO strings.
  const normalizedMessage = {
    ...telegram.normalizedMessage,
    messageTimestamp: parseJobTimestamp(telegram.normalizedMessage.messageTimestamp),
    ...(telegram.normalizedMessage.editDate !== undefined && telegram.normalizedMessage.editDate !== null
      ? { editDate: parseJobTimestamp(telegram.normalizedMessage.editDate, "editDate") }
      : {}),
  };


  // User API captures carry their provenance (validated strictly); Bot API webhook jobs have none and stay on the original path.
  const capture = telegram.capture !== undefined ? parseCapture(telegram.capture) : undefined;
  const ingestProviderName = capture ? USER_CAPTURE_PROVIDER_NAME : TELEGRAM_BOT_WEBHOOK_PROVIDER_NAME;

  // Step 1 — Ingest the telegram message (idempotent).
  // We wrap the single already-normalized message in a synthetic provider so
  // runIngestionJob's bookkeeping still fires (jobs + provider_health rows).
  const summary = await runIngestionJob(db, {
    jobType: "telegram_messages",
    queueName: "signal_queue",
    providerName: ingestProviderName,
    providerType: "telegram",
    payload: job.data,
    execute: async () => {
      return ingestTelegramMessages(
        db,
        {
          providerName: ingestProviderName,
          async fetchMessages() {
            return [normalizedMessage];
          },
          async getHealth() {
            return {
              providerName: ingestProviderName,
              providerType: "telegram",
              status: "healthy",
              checkedAt: new Date(),
            };
          },
        },
        telegram.params,
        capture
          ? { captureMethod: capture.captureMethod, observedAt: capture.observedAt, ...(capture.importedAt ? { importedAt: capture.importedAt } : {}) }
          : undefined,
      );
    },
  });

  if (summary.status === "failed") {
    // Throw so BullMQ attempts/backoff apply; returning would report success and lose the message.
    // The underlying error text stays in the `jobs` table; it is not copied into logs or the queue.
    throw Object.assign(new Error("telegram ingestion failed"), { code: "INGESTION_FAILED" });
  }

  const ingestResult = summary.result;
  if (!ingestResult) return { outcome: "message_row_missing" };

  log.info("worker.message.ingested", {
    inserted: ingestResult.inserted,
    duplicates: ingestResult.duplicates,
    rejectedInvalid: ingestResult.rejectedInvalid,
  });
  if (ingestResult.rejectedInvalid > 0) {
    log.warn("worker.message.rejected", { reason: "data_quality" });
    return { outcome: "rejected_data_quality" };
  }

  // Step 2 — Extract signal from the just-ingested message.
  // We need the DB-assigned telegram_messages.id to pass to createSignalFromTelegramMessage.
  const { schema } = await import("@twins/database");
  const { and, eq, isNull } = await import("drizzle-orm");

  // Source-scoped lookup: external message ids are only unique per channel. The source is
  // resolved by chat.id when known (stable across renames), exactly as ingestion did.
  const sourceId = await resolveTelegramSource(db, {
    channelIdentifier: normalizedMessage.channelIdentifier,
    chatId: normalizedMessage.chatId,
    displayName: normalizedMessage.channelDisplayName,
  });
  const [telegramRow] = await db
    .select({ id: schema.telegramMessages.id, originMessageId: schema.telegramMessages.originMessageId, firstSeenEdited: schema.telegramMessages.firstSeenEdited })
    .from(schema.telegramMessages)
    .where(
      and(
        eq(schema.telegramMessages.telegramSourceId, sourceId),
        eq(schema.telegramMessages.externalMessageId, normalizedMessage.externalMessageId),
      ),
    );

  if (!telegramRow) {
    log.warn("worker.message.row_missing");
    return { outcome: "message_row_missing" };
  }

  // Observation record for User API captures: ONE append-only event per message ("seen") or per observed edit
  // ("edited_observed"); the text itself is never copied (SHA-256 only). Idempotent by key, so a redelivery adds nothing.
  if (capture) {
    await recordCaptureEvent(db, {
      telegramSourceId: sourceId,
      telegramMessageId: telegramRow.id,
      externalMessageId: normalizedMessage.originMessageId ?? normalizedMessage.externalMessageId,
      eventType: normalizedMessage.editDate !== undefined ? "edited_observed" : "seen",
      captureMethod: capture.captureMethod,
      observedAt: capture.observedAt,
      sourceEditDate: normalizedMessage.editDate ?? null,
      contentSha256: textSha256Hex(normalizedMessage.rawText),
      meta: {
        ...(capture.importBatchId ? { importBatchId: capture.importBatchId } : {}),
        ...(capture.clientObservedAt ? { clientObservedAt: capture.clientObservedAt } : {}),
        firstSeenEdited: telegramRow.firstSeenEdited,
      },
    });
  }

  // Informational: where this revision stands. Currentness is derived from edit_date,
  // never from arrival order; it is NOT approval invalidation (not implemented).
  const revisionStates = await getRevisionStates(
    db,
    sourceId,
    normalizedMessage.originMessageId ?? normalizedMessage.externalMessageId,
  );
  const ownState = revisionStates.find((r) => r.id === telegramRow.id);
  log.info("worker.revision.state", { state: ownState?.state ?? "unknown", reason: ownState?.reason ?? "n/a" });

  // ADR-030: a NEWS channel's message becomes news EVIDENCE (one row per version), annotated with entities and its event; it is never parsed as a signal.
  if (purpose === "NEWS") {
    const username = await registeredUsernameOf(db, queuedChatId as string);
    const rp = (normalizedMessage as { rawPayload?: { message?: unknown } }).rawPayload, msg = rp && typeof rp === "object" && rp.message && typeof rp.message === "object" ? rp.message : {};
    const raw = msg as Record<string, unknown>; // the captured message's own fields (media METADATA, forward origin); never re-read from text
    const news = await recordTelegramNewsEvidence(db as never, {
      chatId: queuedChatId as string, username, messageId: String(normalizedMessage.originMessageId ?? normalizedMessage.externalMessageId), text: normalizedMessage.rawText,
      publishedAt: normalizedMessage.messageTimestamp, editedAt: normalizedMessage.editDate ?? null, telegramMessageId: telegramRow.id,
      ...(raw["forward"] !== undefined ? { forward: raw["forward"] } : {}), ...(raw["media"] !== undefined ? { media: raw["media"] } : {}),
    });
    if (news.outcome === "SKIPPED") { log.info("worker.news.skipped", { reason: news.reason }); return { outcome: "news_evidence_skipped", reasonCodes: [`news.${news.reason.toLowerCase()}`] }; }
    let annotated = false;
    if (news.outcome === "INSERTED") {
      try { await annotateNewsEvidence(db as never, news.evidenceId); annotated = true; } catch (e) { log.warn("worker.news.annotate_failed", { ...describeErrorSafely(e) }); } // the evidence is stored either way; the backfill retries it
    }
    log.info("worker.news.recorded", { outcome: news.outcome, annotated, edited: normalizedMessage.editDate != null, versionOf: news.versionOf !== null });
    return { outcome: news.outcome === "INSERTED" ? "news_evidence_recorded" : "news_evidence_duplicate" };
  }

  // Step 2 — Canonical signal for (message, parser version). The unique index is
  // the correctness boundary: concurrent or repeated callers all receive the same
  // signal id (created: false / reused: true for the losers). Re-running after a
  // partial failure therefore resumes instead of skipping or duplicating.
  const signalOutcome = await createSignalFromTelegramMessage(db, telegramRow.id, {
    exchange,
    instrumentType,
  });

  if (signalOutcome.reconciliationRequired) {
    throw new ReconciliationRequiredError(signalOutcome.reason ?? "reconciliation required");
  }
  if (policy.optionsOnly && signalOutcome.signalId) {
    // Defence in depth: gate 2 let an options message through, yet an equity signal exists for this message (e.g. created
    // by an older parser version). Options-only mode never continues into validation or market data for it.
    log.warn("worker.intake.non_options_blocked", { analysisKind: "existing_equity_signal" });
    return { outcome: "non_options_blocked", reasonCodes: ["options_only.equity_signal_present"] };
  }
  if (signalOutcome.optionsIntake) {
    // Options-style message: stored raw (telegram_messages) and recorded as an UNVERIFIED options claim row. Never an
    // equity signal, instrument, approval or order. Only a master that was explicitly configured is used (and recorded).
    const intakeParsed = signalOutcome.optionsIntake;
    // Per-source DEFAULT level basis (owner decision 2026-11-07): applied only for sources the owner configured, only when the message is silent and the stop is below 10% of the strike; recorded on the claim.
    const intake = intakeParsed.kind === "claim" ? { ...intakeParsed, claim: applySourceDefaultBasis(intakeParsed.claim, normalizedMessage.channelIdentifier, sourceBasisConfig) } : intakeParsed;
    const master = options.optionsMaster ?? configuredOptionsMaster;
    const assessment = intake.kind === "claim" ? await assessOptionsClaim(intake.claim, master ?? unconfiguredContractMaster, unavailablePremiumProvider, stopLossConfig) : undefined;
    const record = await recordOptionsIntake(db, {
      telegramMessageId: telegramRow.id,
      parserVersion: signalOutcome.parserVersion ?? TELEGRAM_PARSER_VERSION,
      intake,
      assessment,
      master,
      premium: null,
    });
    if (intake.kind === "claim" && (options.classifyOnIntake ?? defaultClassifyOnIntake)) {
      // Evidence only, failure-isolated: a failure is logged (error class name only) and leaves the claim unclassified for the backfill / the next retry of this same message; intake continues.
      const cls = await classifyClaimOnIntake(db, { claimId: record.id, claim: intake.claim, messageText: normalizedMessage.rawText, messageTimestamp: normalizedMessage.messageTimestamp });
      if (cls.status === "failed") log.warn("worker.classification.failed", { optionsClaimId: record.id, errorName: cls.errorName });
      else log.info("worker.classification.recorded", { optionsClaimId: record.id, status: cls.status });
    }
    const reasonCodes = assessment
      ? assessment.reasons.map((x) => x.code)
      : [intake.kind === "ambiguous" ? "directives.ambiguous" : "underlying.unsupported_options_shape"];
    if (intake.kind === "claim") await recordPendingRiskDecision(log, () => createPendingRiskDecisionForOptionsClaim(db, record.id), { optionsClaimId: record.id }, () => sizeLatestRiskDecisionForOptionsClaim(db, record.id, { requireIntelligence: true }), (id) => evaluatePortfolioRisk(db, id), db, () => recordIntelligenceForOptionsClaim(db, record.id), agentEngineFor(log, db), agentShadowFor(log, db));
    log.warn("worker.options.claim_not_ingested", {
      resultKind: intake.kind,
      assessment: assessment?.outcome,
      ...(intake.kind === "claim"
        ? { underlying: intake.claim.underlying, optionType: intake.claim.optionType, strike: intake.claim.strike, action: intake.claim.action, expiryStatus: intake.claim.expiry.status, levelBasis: intake.claim.levelBasis }
        : {}),
      reasonCodes,
      optionsClaimId: record.id,
      recordCreated: record.created,
      differsFromStored: record.differsFromStored,
    });
    return { outcome: "options_claim_not_ingested", reasonCodes, optionsClaimId: record.id };
  }
  if (signalOutcome.unsupported) {
    const reasonCodes = signalOutcome.unsupportedCodes ?? ["unsupported"];
    log.warn("worker.signal.unsupported", { reasonCodes });
    return { outcome: "options_claim_not_ingested", reasonCodes };
  }
  if (!signalOutcome.signalId) {
    log.info("worker.signal.none", { reason: signalOutcome.ambiguous ? "ambiguous_message" : "no_directive" });
    return { outcome: signalOutcome.ambiguous ? "ambiguous_message_no_signal" : "no_signal" };
  }
  const signalId = signalOutcome.signalId;
  log.info("worker.signal.resolved", { signalId, signalCreated: signalOutcome.created, parserVersion: signalOutcome.parserVersion });

  // Validation provenance. Only a row carrying one of this signal's ingestion keys is
  // DEMONSTRABLY an ingestion validation, so only such a row lets us stand down. Keyless
  // validations (legacy or manual) have unknown provenance: they are preserved untouched
  // and are not proof. In that case ONE newly computed snapshot is appended under the
  // distinct key `telegram-ingest-recompute:<signalId>` so it is identifiable as a
  // recomputation made at retry time (its validated_at is the computation time) and is
  // never mistaken for evidence available at the original signal time. Further retries
  // find the key and create nothing.
  const primaryKey = `telegram-ingest:${signalId}`;
  const recomputeKey = `telegram-ingest-recompute:${signalId}`;
  if ((await findValidationByKey(db, primaryKey)) || (await findValidationByKey(db, recomputeKey))) {
    log.info("worker.validation.skipped_existing", { signalId });
    await recordPendingRiskDecision(log, () => createPendingRiskDecisionForSignal(db, signalId), { signalId }, () => sizeLatestRiskDecisionForSignal(db, signalId, { requireIntelligence: true }), (id) => evaluatePortfolioRisk(db, id), db, () => recordIntelligenceForSignal(db, signalId), agentEngineFor(log, db), agentShadowFor(log, db)); // resume: a crash after validation must not leave the signal without its risk decision
    return { outcome: "validation_already_existed", signalId };
  }
  const [unknownProvenance] = await db
    .select({ id: schema.signalValidations.id })
    .from(schema.signalValidations)
    .where(and(eq(schema.signalValidations.signalId, signalId), isNull(schema.signalValidations.idempotencyKey)));
  const validationKey = unknownProvenance ? recomputeKey : primaryKey;
  if (unknownProvenance) {
    log.warn("worker.validation.unknown_provenance", { signalId, resumePolicy: "append_one_recompute_snapshot" });
  }

  // Step 3 — Refresh market context for the signal's instrument.
  // Fetch the last 30 days of daily bars so the Phase 6 context window has
  // data to work with. Failures here are non-blocking: the validation pipeline
  // will proceed with whatever context is already in the DB (it handles missing
  // data gracefully per spec section 2).
  const marketRefresh = options.marketRefresh ?? defaultSignalMarketRefresh;
  if (marketRefresh !== "yahoo") log.info("worker.market_context.refresh_disabled", { signalId, setting: SIGNAL_MARKET_REFRESH_ENV });
  else try {
    const [signal] = await db
      .select({ instrumentId: schema.signals.instrumentId })
      .from(schema.signals)
      .where(eq(schema.signals.id, signalId));

    if (signal) {
      const [instrument] = await db
        .select({ symbol: schema.instruments.symbol, exchange: schema.instruments.exchange })
        .from(schema.instruments)
        .where(eq(schema.instruments.id, signal.instrumentId));

      if (instrument) {
        const now = new Date();
        const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        const marketRequest: MarketBarRequest = {
          instrument: { symbol: instrument.symbol, exchange: instrument.exchange },
          timeframe: "1d",
          from: thirtyDaysAgo,
          to: now,
        };

        await runIngestionJob(db, {
          jobType: "market_bars",
          queueName: "market_queue",
          providerName: YAHOO_PROVIDER_NAME,
          providerType: "market",
          payload: { instrument: instrument.symbol, timeframe: "1d" },
          execute: () =>
            ingestMarketBars(db, marketDataProviders.get(YAHOO_PROVIDER_NAME), marketRequest, {
              instrumentType,
              maxStalenessMs: 24 * 60 * 60 * 1000,
            }),
        });

        log.info("worker.market_context.refreshed", { symbol: instrument.symbol });
      }
    }
  } catch (err) {
    log.warn("worker.market_context.refresh_failed", { blocking: false, ...describeErrorSafely(err) });
  }

  // Step 4 — Run the deterministic validation pipeline (Phases 5–9).
  // validateSignal() calls assembleSignalIntelligence() internally and
  // persists an immutable signal_validations row.
  const validation = await validateSignal(db, signalId, {
    idempotencyKey: validationKey,
    // Explicit analysis inputs: the Yahoo daily bars this worker just refreshed (never synthetic rows), cut at now.
    // No macro relevance rule exists yet, so no macro row is used as evidence.
    asOf: new Date(),
    intelligence: { market: options.analysisMarket ?? { source: YAHOO_PROVIDER_NAME, timeframe: "1d" } },
  });

  log.info("worker.validation.recorded", {
    signalId,
    validationId: validation.validationId,
    validationReused: validation.reused,
    decision: validation.result?.outcome,
  });
  await recordPendingRiskDecision(log, () => createPendingRiskDecisionForSignal(db, signalId), { signalId }, () => sizeLatestRiskDecisionForSignal(db, signalId, { requireIntelligence: true }), (id) => evaluatePortfolioRisk(db, id), db, () => recordIntelligenceForSignal(db, signalId), agentEngineFor(log, db), agentShadowFor(log, db));
  return {
    outcome: validation.reused ? "validation_already_existed" : "validation_created",
    signalId,
    validationId: validation.validationId,
  };
}

// ─── Market bars pipeline (scheduler-driven) ───────────────────────────────

export async function processMarketBarsJob(
  job: Job<MarketBarsJobPayload>,
  correlationId: string,
  db: Db = workerDb.db,
): Promise<void> {
  const { market } = job.data;

  const request: MarketBarRequest = {
    instrument: market.request.instrument,
    timeframe: market.request.timeframe,
    from: new Date(market.request.from),
    to: new Date(market.request.to),
  };

  console.log(
    `[worker][${correlationId}] market_bars job symbol=${market.request.instrument.symbol} timeframe=${market.request.timeframe}`,
  );

  const outcome = await runIngestionJob(db, {
    jobType: "market_bars",
    queueName: "market_queue",
    providerName: job.data.providerName,
    providerType: "market",
    payload: job.data,
    execute: () =>
      ingestMarketBars(db, marketDataProviders.get(job.data.providerName), request, {
        instrumentType: market.instrumentType,
        maxStalenessMs: market.maxStalenessMs,
      }),
  });

  console.log(
    `[worker][${correlationId}] market_bars result status=${outcome.status} inserted=${outcome.result?.inserted ?? 0}`,
  );
}

// ─── BullMQ workers ────────────────────────────────────────────────────────

// BullMQ Workers require maxRetriesPerRequest: null. Each worker gets its own
// explicit ioredis client (native ESM cannot lazy-load ioredis from options).
const workerRedisClients: Redis[] = [];
// Step 45: a Redis outage is logged (a safe code, at most one line per 10 s for all the worker's clients together) while ioredis reconnects with its own back-off (maxRetriesPerRequest null: BullMQ's
// blocking commands wait for the connection instead of failing). Without a listener ioredis and BullMQ printed every reconnect error themselves. Logging is all this does: progress and health still
// come from the heartbeat (./reliability.ts).
const onWorkerRedisError = throttledErrorLogger((f) => defaultWorkerLogger.warn("worker.redis.error", f));
const onWorkerQueueError = throttledErrorLogger((f) => defaultWorkerLogger.warn("worker.queue.error", f)); // a BullMQ worker's or queue's own `error` event (attached below)
const createWorkerRedis = (): Redis => {
  const client = new Redis(config.redisUrl, { maxRetriesPerRequest: null });
  client.on("error", onWorkerRedisError);
  workerRedisClients.push(client);
  return client;
};
// Step 45: a rejection nobody handled that is a lost Redis / PostgreSQL connection is logged and survived; any other unhandled rejection still ends the process as before
// (packages/shared/src/ops/outageGuard.ts). Not under NODE_ENV=test.
if (process.env["NODE_ENV"] !== "test") installOutageGuard({ service: "worker", log: (event, fields) => defaultWorkerLogger.warn(event, fields) });

// Restart-loop detection: the third start inside 10 minutes raises a CRITICAL alert (best effort; needs Redis).
if (process.env["NODE_ENV"] !== "test") {
  const startRedis = createWorkerRedis();
  void recordProcessStart(
    { incr: async (key, ttl) => { const n = await startRedis.incr(key); if (n === 1) await startRedis.expire(key, ttl); return n; } },
    "worker",
    defaultWorkerLogger,
  ).finally(() => void startRedis.quit().catch(() => undefined));
}

// R3: progress (not liveness) for the process heartbeat: every worker event and interval-loop tick is counted, and event-loop blocking is measured (./reliability.ts)
export const workerProgress = new ProgressTracker(process.env["NODE_ENV"] !== "test");

// In test environment, do not start active BullMQ worker event loops unless explicitly triggered
export const signalWorker: Worker<SignalQueueJobPayload> =
  process.env["NODE_ENV"] === "test"
    ? (null as unknown as Worker<SignalQueueJobPayload>)
    : new Worker<SignalQueueJobPayload>(
        "signal_queue",
        // Intake gate (Stage 1 / Task 2): while intake is disabled, the kill switch is active or the state is unreadable the job goes back to
        // the queue untouched (no attempt consumed, nothing lost) and the worker pauses; see ./safetyGate.ts.
        withIntakeGate((job: Job<SignalQueueJobPayload>) => processSignalQueueJob(job), () => signalWorker, { logger: defaultWorkerLogger }),
        {
          connection: createWorkerRedis(),
          // R3: explicit lock / stall settings and their reasons: ./reliability.ts (QUEUE_POLICIES)
          ...workerOptionsFor("signal_queue"),
        },
      );

export const marketWorker =
  process.env["NODE_ENV"] === "test"
    ? (null as unknown as Worker<MarketBarsJobPayload>)
    : new Worker<MarketBarsJobPayload>(
        "market_queue",
        async (job: Job<MarketBarsJobPayload>) => {
          const correlationId = randomUUID().slice(0, 8);
          await processMarketBarsJob(job, correlationId);
        },
        {
          connection: createWorkerRedis(),
          // R3: explicit lock / stall settings and their reasons: ./reliability.ts (QUEUE_POLICIES)
          ...workerOptionsFor("market_queue"),
        },
      );

// Independent Opportunity Engine (Stage 05). One job per scheduler slot: scan -> revalidate -> research. Candidates are research evidence only. The live regime source is not wired yet (G-16): the regime provider is null, so
// rankings record the regime as missing and the Market Context agent reports UNAVAILABLE. The runtime safety state is checked inside the cycle (kill switch / intake off => the slot is skipped, not failed).
/** The deps of one opportunity cycle (scan, revalidation, research), shared by the opportunity job and the pipeline tick's research stage (Phase 10 step 42). */
const opportunityCycleDeps = (): Parameters<typeof runOpportunityCycle>[1] => ({
    db: workerDb.db, config: opportunityConfig, ohlc: opportunityProviders?.ohlcProvider ?? null, lastPrice: opportunityProviders?.lastPriceProvider ?? null, regime: null,
    registry: agentRegistryFor(workerDb.db), agentConfig: agentRunConfig, log: (event, fields) => defaultWorkerLogger.info(event, fields),
    // V-1: levels on the tick of the SAME instrument terms the risk engine sizes with (cash terms of the underlying; the feed owner's session reads them when a feed owner is set)
    ...(specProvider ? { tickSize: async (underlying: string, exchange: string) => {
      const spec = await specProvider.instrument({ exchange, underlying, instrumentType: "equity", at: new Date(), ...(marketFeedScope.mode === "OWNER_ONLY" ? { userId: marketFeedScope.ownerUserId } : {}) });
      const t = spec ? Number(spec.tickSize) : NaN; return Number.isFinite(t) && t > 0 ? t : null;
    } } : {}),
  });
/**
 * E2E-02 / TR-26 (5 Dec 2026): the worker's PAPER price source (automatic execution and the trade-management loop): the research agents' last-price snapshot and option-quote source, labelled by the
 * snapshot's DECLARED source, exactly as the API labels its paper prices (apiPriceSource): LIVE only for the registered real feed (the owner's Kite snapshot), FIXTURE for anything else. It used to be
 * FIXTURE always, so a trade filled or exited on the owner's real feed was counted as test data. No rules (no snapshot configured): no price source, nothing is filled on a guess.
 */
export function paperPriceProviderFor(rules: AgentRulesConfig | null): PriceProvider | null {
  return rules ? snapshotPriceProvider(resolveOhlcProviders(rules).lastPriceProvider ?? { name: "none", price: async () => null }, resolveQuoteProviders(rules).optionsQuoteProvider) : null;
}
/** E2E-01: the strategy component of the confidence strength, from the candidate's channel playbook (ACTIVE, owner-activated; none: missing, as before). One instance for every cycle. */
const strategyProvider = channelPlaybookStrategyProvider(workerDb.db);
/** Paper prices for an automatic execution: the same provider the trade-management loop uses (the research agents' last-price and option-quote sources); none configured: orders wait, nothing is guessed. */
const paperPrices = () => paperPriceProviderFor(agentRules ?? (() => { try { return loadAgentRulesConfig(); } catch { return null; } })());
/** One pipeline run at a time in this process (the opportunity job and the tick share it): a second caller waits for the first. */
let pipelineLock: Promise<void> = Promise.resolve();
const withPipelineLock = (f: () => Promise<void>): Promise<void> => { const p = pipelineLock.then(f); pipelineLock = p.then(() => undefined, () => undefined); return p; };
/**
 * Phase 10 step 42: the PIPELINE STAGES after research, one function for the opportunity job and the pipeline tick: evaluation (with the administrator's review gate and its auto-release rule), the
 * decisions and their approval requests, then each trader's own auto-execution rule (PAPER only; every approval and execution check still applies).
 */
async function runPipelineStages(): Promise<void> {
  if (evaluationConfig.enabled) {
    // the portfolio is the PAPER portfolio (open paper positions and today's paper result); quotes, strategy performance and the live regime have no source yet (G-16, G-23): they are null, so their inputs are reported missing / restricted, never assumed
    const ev = await runEvaluationCycle({ db: workerDb.db, config: evaluationConfig, distribution: { policies: () => distributionPolicies(workerDb.db), dflt: distributionDefault, record: (userId, x) => recordDistribution(workerDb.db, userId, { candidateId: x.candidateId, outcome: x.outcome, reason: x.reason, policyVersion: x.policyVersion }), withdrawn: (userId, candidateId) => withdrawnFrom(workerDb.db, userId, candidateId), approval: { mode: adminApprovalMode, verdicts: (ids) => candidateVerdicts(workerDb.db, ids), /* Phase 10 step 42 + owner decision 5 Dec 2026 (0114): the auto-release rule; no rule row = the platform default, ON at score >= 75. The kill switch / intake state holds every release. */ autoRelease: { policy: () => latestAutoReleasePolicy(workerDb.db), record: async (o) => { await recordAutoRelease(workerDb.db, o); }, screened: (o) => recordReleaseScreening(workerDb.db, o), safety: () => assertIntakeEnabled("planning.auto_release"), alreadyReleased: async (ids) => new Set((await autoReleasesFor(workerDb.db, ids)).keys()) } } }, marketDataUsers: (u: string) => mayUseMarketData(marketFeedScope, u), specs: specProvider, regime: null, portfolio: paperPortfolioProvider(workerDb.db), quotes: null, strategy: strategyProvider, log: (event, fields) => defaultWorkerLogger.info(event, fields) });
    defaultWorkerLogger.info("planning.cycle.done", { distributed: ev.distributed, withheld: ev.withheld, awaitingReview: ev.awaitingReview, adminRejected: ev.adminRejected, evaluated: ev.evaluated, failed: ev.failed, haltCheckFailed: ev.haltCheckFailed, haltConfigFault: ev.haltConfigFault, verdicts: ev.verdicts, skipped: ev.skipped });
    // Fail-closed escalation (risk-control hardening): accounts whose halt state could not be established were NOT evaluated. A configuration fault (the runtime role cannot call the halt door) alerts at once; a transient one after two consecutive cycles.
    if (ev.haltCheckFailed > 0) {
      planningHaltFailureStreak++;
      defaultWorkerLogger.warn("planning.halt_failure_streak", { accounts: ev.haltCheckFailed, consecutiveCycles: planningHaltFailureStreak, configFault: ev.haltConfigFault });
      if (ev.haltConfigFault || planningHaltFailureStreak >= PLANNING_HALT_ALERT_AFTER) {
        try { (marketAlerter ?? alerterFromEnv(process.env, "worker", defaultWorkerLogger)).alert({ event: "planning.halt_write_failed", severity: "CRITICAL", code: ev.haltConfigFault ? "HALT_CONFIG_FAULT" : "HALT_WRITE_FAILED", summary: `risk halt state could not be established for ${ev.haltCheckFailed} account(s); their candidates were not evaluated (fail closed)`.slice(0, 300), details: { accounts: ev.haltCheckFailed, consecutiveCycles: planningHaltFailureStreak, configFault: ev.haltConfigFault }, dedupeKey: "planning.halt_write_failed" }); } catch { defaultWorkerLogger.warn("planning.halt_alert_failed", {}); }
      }
    } else planningHaltFailureStreak = 0;
  }
  if (decisionConfig.enabled) {
    // R5: every decision carries the strategy-validation finding for its candidate. ENFORCE (the default) keeps an independent candidate research-only unless a validated or approved strategy version with an unexpired PASS report stands behind its setup.
    const dr = await runDecisionCycle({ withdrawn: (userId: string, candidateId: string) => withdrawnFrom(workerDb.db, userId, candidateId), db: workerDb.db, config: decisionConfig, marketDataUsers: (u: string) => mayUseMarketData(marketFeedScope, u), specs: specProvider, regime: null, portfolio: paperPortfolioProvider(workerDb.db), quotes: null, strategy: strategyProvider, ...(quantStrategyGate ? { strategyGate: quantStrategyGate } : {}), log: (event, fields) => defaultWorkerLogger.info(event, fields) });
    // approval requests go to each trader's own inbox (migration 0086), recorded in that trader's bound transaction; external channels (Telegram bot, WhatsApp, e-mail) have no live adapter,
    // so each is recorded SKIPPED_NOT_CONFIGURED and nothing is sent outside TWINS
    for (const n of dr.notifications) defaultWorkerLogger.info("decision.approval_requested", { decisionId: n.decisionId, dedupeKey: n.dedupeKey });
    if (dr.notifications.length > 0) { const ds = await dispatchApprovalNotifications({ db: workerDb.db, log: (event, fields) => defaultWorkerLogger.info(event, fields) }, dr.notifications); defaultWorkerLogger.info("inbox.dispatch.done", { ...ds }); }
    { const rs = await retryInboxDeliveries({ db: workerDb.db, log: (event, fields) => defaultWorkerLogger.info(event, fields) }); if (rs.examined > 0) defaultWorkerLogger.info("inbox.retry.done", { ...rs }); } // 0088: due retries; with no live adapter every due one is dead-lettered, nothing is sent
    defaultWorkerLogger.info("decision.cycle.done", { created: dr.created, superseded: dr.superseded, expired: dr.expired, invalidated: dr.invalidated, outcomes: dr.outcomes, failed: dr.failed });
  }
  if (decisionConfig.enabled && executionConfig.enabled) {
    const ax = await runAutoExecutionCycle({ eval: { db: workerDb.db, specs: specProvider, regime: null, portfolio: paperPortfolioProvider(workerDb.db), quotes: null, strategy: strategyProvider }, prices: paperPrices(), config: executionConfig,
      alert: (al: AlertEvent) => { try { (marketAlerter ?? alerterFromEnv(process.env, "worker", defaultWorkerLogger)).alert({ event: `trade.${al.kind.toLowerCase()}`, severity: al.severity, code: al.kind.toLowerCase(), summary: al.detail.slice(0, 300), details: { decisionId: al.decisionId, mode: "PAPER" }, dedupeKey: al.dedupeKey }); } catch { /* an alert never breaks the cycle */ } },
      log: (event: string, fields: Record<string, unknown>) => defaultWorkerLogger.info(event, fields) });
    if (ax.traders > 0) defaultWorkerLogger.info("auto_execution.done", { traders: ax.traders, examined: ax.examined, approved: ax.approved, executed: ax.executed, belowStrength: ax.belowStrength, capReached: ax.capReached, refused: ax.refused, refusals: ax.refusals.slice(0, 5) });
  }
}

export const opportunityWorker =
  process.env["NODE_ENV"] === "test" || !opportunityConfig.enabled
    ? (null as unknown as Worker<{ jobType: "opportunity_cycle"; slotKey: string }>)
    : new Worker<{ jobType: "opportunity_cycle"; slotKey: string }>(
        "opportunity_queue",
        async (job) => {
          // "Scan now" (a slot the feed owner asked for by hand) is a request for that moment: one that waited too long is skipped, never run late. Scheduler slots are not affected.
          if (manualScanExpired(job.data.slotKey, new Date())) { defaultWorkerLogger.warn("opportunity.manual_scan.expired", { slotKey: String(job.data.slotKey).slice(0, 40) }); return; }
          const report = await runOpportunityCycle(job.data.slotKey, opportunityCycleDeps());
          await withPipelineLock(runPipelineStages); // Phase 10 step 42: the same stages the pipeline tick runs, never two at once
          defaultWorkerLogger.info("opportunity.cycle.done", { slotKey: report.slotKey, skipped: report.skipped, scanStatus: report.scan?.status ?? null, created: report.scan?.created ?? 0, researched: report.research?.researched ?? 0 });
          return report;
        },
        { connection: createWorkerRedis(), ...workerOptionsFor("opportunity_queue") }, // R3: explicit lock / stall settings (./reliability.ts)
      );
if (opportunityWorker) {
  workerProgress.attach(opportunityWorker, "opportunity_queue");
  opportunityWorker.on("failed", (job, err) => {
    defaultWorkerLogger.warn("worker.queue.job_failed", { queue: "opportunity_queue", jobId: job?.id, attemptsMade: job?.attemptsMade, maxAttempts: job?.opts?.attempts, ...describeErrorSafely(err) });
  });
}

// Phase 10 step 42: the PIPELINE TICK. Research, evaluation, decisions and auto-execution for every candidate already created (a channel signal, an administrator's idea, the scanner's), without a scan,
// so nothing waits for a scan slot that may never come. Runs only while the paper pipeline is on (evaluation, decisions and the opportunity engine enabled). TWINS_PIPELINE_INTERVAL_MS (default 60 s).
let pipelineTimer: ReturnType<typeof setInterval> | null = null;
if (process.env["NODE_ENV"] !== "test" && evaluationConfig.enabled && decisionConfig.enabled && opportunityConfig.enabled) {
  const pipelineIntervalMs = Number(process.env["TWINS_PIPELINE_INTERVAL_MS"] ?? "60000");
  if (!Number.isInteger(pipelineIntervalMs) || pipelineIntervalMs < 15_000 || pipelineIntervalMs > 3_600_000) throw new Error("TWINS_PIPELINE_INTERVAL_MS must be an integer between 15000 and 3600000");
  let pipelineRunning = false;
  pipelineTimer = setInterval(() => { if (pipelineRunning) return; pipelineRunning = true; void workerProgress.tick("pipeline", pipelineIntervalMs, () => withPipelineLock(async () => {
    const rr = await runResearchOnly(opportunityCycleDeps()); await runPipelineStages();
    if (rr.research && rr.research.researched + rr.research.failed + rr.research.expired > 0) defaultWorkerLogger.info("pipeline.tick.done", { skipped: rr.skipped, research: rr.research });
  })).finally(() => { pipelineRunning = false; }); }, pipelineIntervalMs);
}

// Trade management loop (Stage 07): advances open paper orders and monitors open paper positions at a FRESH price from the explicit provider. Exits are never blocked by the kill switch. Off by default.
let managementTimer: ReturnType<typeof setInterval> | null = null;
if (process.env["NODE_ENV"] !== "test" && executionConfig.managementEnabled) {
  const rules = agentRules ?? (() => { try { return loadAgentRulesConfig(); } catch { return null; } })();
  // option positions are priced on their own contract's premium, from the option-quote source the research agents already read; with none configured an option has no price and nothing is filled or exited on a guess
  const prices = paperPriceProviderFor(rules);
  const mgmtDeps = { eval: { db: workerDb.db, specs: specProvider, regime: null, portfolio: paperPortfolioProvider(workerDb.db), quotes: null, strategy: strategyProvider }, prices, config: executionConfig,
    alert: (a: AlertEvent) => { try { (marketAlerter ?? alerterFromEnv(process.env, "worker", defaultWorkerLogger)).alert({ event: `trade.${a.kind.toLowerCase()}`, severity: a.severity, code: a.kind.toLowerCase(), summary: a.detail.slice(0, 300), details: { positionId: a.positionId, decisionId: a.decisionId, mode: "PAPER" }, dedupeKey: a.dedupeKey }); } catch { defaultWorkerLogger.warn("management.alert_failed", { kind: a.kind }); } },
    log: (event: string, fields: Record<string, unknown>) => defaultWorkerLogger.info(event, fields) };
  let running = false;
  const managementIntervalMs = Number(process.env["TWINS_MANAGEMENT_INTERVAL_MS"] ?? "15000");
  managementTimer = setInterval(() => { if (running) return; running = true; void workerProgress.tick("management", managementIntervalMs, async () => { try { await advanceOpenOrders(mgmtDeps); const m = await monitorPositions(mgmtDeps); if (m.positions > 0) defaultWorkerLogger.info("management.tick", { positions: m.positions, monitored: m.monitored, unmonitored: m.unmonitored, exits: m.exits, closed: m.closed, alerts: m.alerts }); } catch (e) { defaultWorkerLogger.warn("management.tick_failed", { errorName: e instanceof Error ? e.name : "Error" }); throw e; } }).finally(() => { running = false; }); }, managementIntervalMs);
}

// Outcome learning (Stage 08): ONE bounded, leased job that attributes closed paper positions to their decisions, computes analytics from stored outcomes only (no market feed needed), detects drift, writes insights and the
// calibration run log. It READS outcomes and WRITES only attributions, insights and its own run record: it cannot decide, size, approve, execute or change any limit, weight, strategy, playbook or permission. Off by default.
const learningConfig = observeConfigLoad(defaultWorkerLogger, "outcome-learning", () => loadOutcomeLearningConfig());
// Owner decision 5 Dec 2026: per-trader live reconciliation, kill-switch and daily-loss cancels, and live auto-execution (services/worker/src/liveReconcile.ts). Visits only traders with live state.
const liveTimer: ReturnType<typeof setInterval> | null = process.env["NODE_ENV"] !== "test" ? startLiveReconcileLoop({ db: workerDb.db, log: (event, fields) => defaultWorkerLogger.info(event, fields) }) : null;
let learningTimer: ReturnType<typeof setInterval> | null = null;
if (process.env["NODE_ENV"] !== "test" && learningConfig.enabled) {
  let learningRunning = false;
  learningTimer = setInterval(() => { if (learningRunning) return; learningRunning = true; void workerProgress.tick("outcome_learning", learningConfig.intervalMs, () => runLearningCycle({ db: workerDb.db, config: learningConfig, log: (event, fields) => defaultWorkerLogger.info(event, fields) }).then((r) => defaultWorkerLogger.info("learning.cycle.done", { skipped: r.skipped, users: r.users, usersFailed: r.usersFailed, ingested: r.ingested, insightsCreated: r.insightsCreated, calibration: r.calibration, failed: r.failed })).catch((e: unknown) => { defaultWorkerLogger.warn("learning.cycle_error", { errorName: e instanceof Error ? e.name : "Error" }); throw e; })).finally(() => { learningRunning = false; }); }, learningConfig.intervalMs);
}

// R5 quantitative research: ONE bounded cycle that runs QUEUED backtests (at most a few per tick) for users with an active account. It reads research datasets and WRITES only the run's own trades,
// statistics, status and validation report (and the waiting strategy's verdict). It cannot decide, size, approve or execute anything: no order, fill, position, decision or approval table is touched.
// A run is leased; a worker that dies mid-run leaves a lease that expires, and the run is re-run from the start by the next cycle. Off by default (TWINS_QUANT_BACKTESTS_ENABLED=true).
const quantConfig = observeConfigLoad(defaultWorkerLogger, "quant-backtests", () => loadBacktestCycleConfig());
/** GR-10 (0092): the pinned build's commit, recorded on every backtest run this worker claims (null: unknown; the run then says so). */
const workerCodeCommit = loadCodeCommit(process.env);
const quantPolicy = observeConfigLoad(defaultWorkerLogger, "quant-validation-policy", () => loadValidationPolicy());
// Phase 9 step 17 (GR-12): the option-quote snapshot HISTORY. Provider-free: it reads the owner feed's local file and stores it once per data time (append-only). Off by default.
const optionSnapshotConfig = observeConfigLoad(defaultWorkerLogger, "option-snapshots", () => loadOptionSnapshotConfig());
let optionSnapshotTimer: ReturnType<typeof setInterval> | null = null;
if (process.env["NODE_ENV"] !== "test" && optionSnapshotConfig.enabled) {
  let snapRunning = false;
  optionSnapshotTimer = setInterval(() => { if (snapRunning) return; snapRunning = true; void workerProgress.tick("option_snapshots", optionSnapshotConfig.intervalMs, () => runOptionSnapshotCycle({ db: workerDb.db, config: optionSnapshotConfig }).then((r) => { if (r.status === "STORED") defaultWorkerLogger.info("option.snapshot.stored", { dataAsOf: r.dataAsOf, contracts: r.contracts }); else if ("reason" in r) defaultWorkerLogger.info("option.snapshot.skipped", { status: r.status, reason: r.reason }); })).finally(() => { snapRunning = false; }); }, optionSnapshotConfig.intervalMs);
}
// Phase C (MD-06 / MD-08): stored market-data ingestion (owner-feed bars, Upstox candles). OFF by default; a malformed setting stops the worker at start-up (./marketIngestion.ts).
const marketIngestionConfig = loadMarketIngestionConfig(process.env);
const stopMarketIngestion = process.env["NODE_ENV"] !== "test" ? startMarketIngestion(workerDb.db as never, marketIngestionConfig, defaultWorkerLogger) : () => undefined;
const quantLearningConfig = observeConfigLoad(defaultWorkerLogger, "quant-learning", () => loadLearningCycleConfig());
// R5 learning: reads attributed paper outcomes and WRITES findings and proposals only. It never moves a strategy, edits a version or touches a decision: a person reviews every proposal.
let quantLearningTimer: ReturnType<typeof setInterval> | null = null;
if (process.env["NODE_ENV"] !== "test" && quantLearningConfig.enabled) {
  let learningRunning = false;
  quantLearningTimer = setInterval(() => { if (learningRunning) return; learningRunning = true; void workerProgress.tick("quant_learning", quantLearningConfig.intervalMs, () => runStrategyLearningCycle({ db: workerDb.db, config: quantLearningConfig }).then((r) => { if (r.findings + r.proposals + r.failed > 0) defaultWorkerLogger.info("quant.learning.done", { users: r.users, strategies: r.strategies, findings: r.findings, proposals: r.proposals, failed: r.failed }); })).finally(() => { learningRunning = false; }); }, quantLearningConfig.intervalMs);
}
let quantTimer: ReturnType<typeof setInterval> | null = null;
if (process.env["NODE_ENV"] !== "test" && quantConfig.enabled) {
  let quantRunning = false;
  quantTimer = setInterval(() => { if (quantRunning) return; quantRunning = true; void workerProgress.tick("quant_backtests", quantConfig.intervalMs, () => runBacktestCycle({ db: workerDb.db, config: quantConfig, policy: quantPolicy, codeCommit: workerCodeCommit }).then((r) => { if (r.completed + r.failed + r.cancelled > 0) defaultWorkerLogger.info("quant.cycle.done", { users: r.users, completed: r.completed, failed: r.failed, cancelled: r.cancelled }); }).catch((e: unknown) => { defaultWorkerLogger.warn("quant.cycle_error", { errorName: e instanceof Error ? e.name : "Error" }); throw e; })).finally(() => { quantRunning = false; }); }, quantConfig.intervalMs);
}

// Telegram claim -> candidate cycle (Stage 03, G-19): ONE bounded batch per run turns parsed Telegram claims into NEW candidates (or records why not) for the SHARED research dispatch. It writes only candidates and its append-only
// candidacy audit; it cannot research, size, decide or approve. Off by default; stops with the intake control / kill switch.
const telegramCandidateConfig = observeConfigLoad(defaultWorkerLogger, "telegram-candidates", () => loadTelegramCandidateConfig());
// Phase 9 step 19 (TG-06 / SC-01): a channel's reply that cancels, exits or changes a call withdraws its active candidate (the decision cycle then cancels a pending decision on it). Off by default.
const followUpConfig = observeConfigLoad(defaultWorkerLogger, "telegram-follow-ups", () => loadFollowUpConfig());
let followUpTimer: ReturnType<typeof setInterval> | null = null;
if (process.env["NODE_ENV"] !== "test" && followUpConfig.enabled) {
  let fuRunning = false;
  followUpTimer = setInterval(() => { if (fuRunning) return; fuRunning = true; void workerProgress.tick("telegram_follow_ups", followUpConfig.intervalMs, () => runFollowUpCycle({ db: workerDb.db, config: followUpConfig, now: () => new Date() }).then((r) => { if (r.withdrawn > 0) defaultWorkerLogger.info("telegram.follow_up.withdrawn", { examined: r.examined, withdrawn: r.withdrawn }); })).finally(() => { fuRunning = false; }); }, followUpConfig.intervalMs);
}
// Phase 9 step 28 (OL-02): what the plans of decisions NOT taken would have done, from the scanner's own OHLC snapshot; recorded only in counterfactual_reviews (never an outcome). Off by default.
const counterfactualConfig = observeConfigLoad(defaultWorkerLogger, "counterfactuals", () => loadCounterfactualConfig());
let counterfactualTimer: ReturnType<typeof setInterval> | null = null;
if (process.env["NODE_ENV"] !== "test" && counterfactualConfig.enabled) {
  let cfRunning = false;
  counterfactualTimer = setInterval(() => { if (cfRunning) return; cfRunning = true; void workerProgress.tick("counterfactuals", counterfactualConfig.intervalMs, () => runCounterfactualCycle({ db: workerDb.db, candles: gateOhlc, config: counterfactualConfig, now: () => new Date() }).then((r) => { if (r.recorded > 0) defaultWorkerLogger.info("counterfactuals.recorded", { recorded: r.recorded, pending: r.pending }); })).finally(() => { cfRunning = false; }); }, counterfactualConfig.intervalMs);
}
let telegramCandidateTimer: ReturnType<typeof setInterval> | null = null;
if (process.env["NODE_ENV"] !== "test" && telegramCandidateConfig.enabled) {
  let telegramCandidateRunning = false;
  telegramCandidateTimer = setInterval(() => { if (telegramCandidateRunning) return; telegramCandidateRunning = true; void workerProgress.tick("telegram_candidates", telegramCandidateConfig.intervalMs, () => runTelegramCandidateCycle({ db: workerDb.db, config: telegramCandidateConfig, allowed: () => currentRuntimeState().isIntakeEnabled(), log: (event, fields) => defaultWorkerLogger.info(event, fields) }).then((r) => defaultWorkerLogger.info("telegram.candidate.cycle.done", { skipped: r.skipped, examined: r.examined, created: r.created, superseded: r.superseded, failed: r.failed, byOutcome: r.byOutcome })).catch((e) => { defaultWorkerLogger.error("telegram.candidate.cycle.failed", { errorName: e instanceof Error ? e.name : "Error" }); throw e; })).finally(() => { telegramCandidateRunning = false; }); }, telegramCandidateConfig.intervalMs);
}

// Phase 3 (Part D): the built-in financial reference (exchanges, India macro, NSE sector groups: facts only, no company list) is seeded once at start, idempotently, so new evidence can be
// annotated with entities. Companies come only from the owner's constituents file (scripts/ops/entities-reference.ts). A failure is logged; evidence collection does not depend on it.
if (process.env["NODE_ENV"] !== "test") void seedFinancialReference(workerDb.db as never).then((r) => defaultWorkerLogger.info("entities.reference_seeded", { builtIn: r.builtIn, aliases: r.aliases }), (e: unknown) => defaultWorkerLogger.warn("entities.reference_seed_failed", { ...describeErrorSafely(e) }));

// Phase 2.1 (migration 0081): the security monitor. Read-only checks plus ops alerts and log lines (./securityMonitor.ts). Runs whenever the worker runs (not in tests); TWINS_SECURITY_MONITOR_MS sets the
// interval (default 60 s, 10 s minimum; 0 switches it off). It never changes a protection.
const securityIntervalMs = ((): number => { const n = Number(process.env["TWINS_SECURITY_MONITOR_MS"] ?? 60_000); return Number.isFinite(n) && n === 0 ? 0 : Number.isFinite(n) && n >= 10_000 ? n : 60_000; })();
let securityTimer: ReturnType<typeof setInterval> | null = null;
if (process.env["NODE_ENV"] !== "test" && securityIntervalMs > 0) {
  const securityTick = createSecurityMonitor({ db: workerDb.db, logger: defaultWorkerLogger });
  let securityRunning = false;
  const runSecurity = (): void => { if (securityRunning) return; securityRunning = true; void securityTick().catch((e: unknown) => defaultWorkerLogger.warn("security.monitor_failed", { ...describeErrorSafely(e) })).finally(() => { securityRunning = false; }); };
  setTimeout(runSecurity, 5_000).unref(); securityTimer = setInterval(runSecurity, securityIntervalMs); securityTimer.unref();
}

// Web Intelligence (Crawlee, 20 Nov 2026): crawl jobs from the durable web_crawl_jobs table (outbox pattern) and ONE loop that schedules due sources and re-offers lost or orphaned jobs. OFF unless
// TWINS_WEB_CRAWL_ENABLED=true; both stand still while intake is disabled or the kill switch is active. Every request goes through the egress policy of @twins/webintel (see ./webCrawl.ts).
const webCrawlConfig = observeConfigLoad(defaultWorkerLogger, "web-crawl", () => loadWebCrawlConfig());
const webCrawlQueue = process.env["NODE_ENV"] !== "test" && webCrawlConfig.enabled ? new Queue(WEB_CRAWL_QUEUE, { connection: createWorkerRedis() }) : null;
export const webCrawlWorker = process.env["NODE_ENV"] === "test" || !webCrawlConfig.enabled
  ? (null as unknown as Worker<WebCrawlJobData>)
  : new Worker<WebCrawlJobData>(WEB_CRAWL_QUEUE, async (job) => processWebCrawlJob(job.data, { db: workerDb.db, logger: defaultWorkerLogger, limits: { jobTimeoutMs: webCrawlConfig.jobTimeoutMs }, browser: webCrawlConfig.browser }),
      { connection: createWorkerRedis(), ...workerOptionsFor("web_crawl_queue"), concurrency: webCrawlConfig.concurrency }); // R3: explicit lock / stall settings (./reliability.ts)
const webCrawlLoop = webCrawlQueue ? startWebCrawlLoop({ db: workerDb.db, logger: defaultWorkerLogger, queue: webCrawlQueue, intervalMs: webCrawlConfig.intervalMs, tick: (name, ms, fn) => workerProgress.tick(name, ms, fn) }) : null;
if (webCrawlWorker) {
  workerProgress.attach(webCrawlWorker, WEB_CRAWL_QUEUE);
  webCrawlWorker.on("failed", (job, err) => { defaultWorkerLogger.warn("worker.queue.job_failed", { queue: WEB_CRAWL_QUEUE, jobId: job?.id, ...describeErrorSafely(err) }); });
}

// Outbox reconciler (Stage 2 / Task 2): re-enqueues outbox rows whose Redis job was never created or was lost, and recovers rows orphaned by a dead worker.
// It does nothing while intake is disabled or the kill switch is active. Interval / lease are configurable; defaults 10 s / 5 min.
const positiveMs = (name: string, fallback: number): number => {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1000 || n > 86_400_000) throw new Error(`${name} must be an integer number of milliseconds between 1000 and 86400000`);
  return n;
};
const outboxQueue = process.env["NODE_ENV"] === "test" ? null : new Queue("signal_queue", { connection: createWorkerRedis() });
const outboxReconciler = outboxQueue
  ? startOutboxReconciler(workerDb.db, {
      logger: defaultWorkerLogger,
      queue: outboxQueue,
      intervalMs: positiveMs("TWINS_OUTBOX_RECONCILE_INTERVAL_MS", 10_000),
      leaseMs: positiveMs("TWINS_OUTBOX_LEASE_MS", 300_000),
      tick: (name, ms, fn) => workerProgress.tick(name, ms, fn),
    })
  : null;

if (signalWorker) workerProgress.attach(signalWorker, "signal_queue");
if (marketWorker) workerProgress.attach(marketWorker, "market_queue");
// Step 45: every BullMQ worker and queue re-emits its connection's errors; each gets the same throttled listener (BullMQ otherwise prints them itself, one per reconnect attempt)
if (signalWorker) signalWorker.on("error", onWorkerQueueError);
if (marketWorker) marketWorker.on("error", onWorkerQueueError);
if (opportunityWorker) opportunityWorker.on("error", onWorkerQueueError);
if (webCrawlWorker) webCrawlWorker.on("error", onWorkerQueueError);
if (webCrawlQueue) webCrawlQueue.on("error", onWorkerQueueError);
if (outboxQueue) outboxQueue.on("error", onWorkerQueueError);
if (signalWorker) {
  // Per-attempt detail is logged by processTelegramQueueJob; this reports the queue-level result
  // without the error message (which may embed row values).
  signalWorker.on("failed", (job, err) => {
    defaultWorkerLogger.warn("worker.queue.job_failed", {
      queue: "signal_queue",
      jobId: job?.id,
      attemptsMade: job?.attemptsMade,
      maxAttempts: job?.opts?.attempts,
      ...describeErrorSafely(err),
    });
  });
}

if (marketWorker) {
  marketWorker.on("completed", (job) => {
    console.log(`[worker] market_queue job ${job.id} completed`);
  });
  marketWorker.on("failed", (job, err) => {
    console.error(`[worker] market_queue job ${job?.id} failed: ${err.message}`);
  });
}

// ─── Graceful shutdown ─────────────────────────────────────────────────────

// ─── Paper trading (simulation only; OFF unless TWINS_PAPER_TRADING_ENABLED=true) ────────────────────────
// Turns APPROVED risk decisions into simulated trades and manages them (stop, targets, trailing) against the local last-price snapshot. No broker, no network, no orders/fills/positions row.
// A malformed setting disables the loop and is logged (setting name only); it never stops the worker.
let paperLoop: ReturnType<typeof startPaperLoop> | null = null;
if (process.env["NODE_ENV"] !== "test") {
  try {
    const paperConfig = loadPaperConfig();
    if (paperConfig.enabled) {
      paperLoop = startPaperLoop({ db: workerDb.db, config: paperConfig, prices: snapshotPriceSource(process.env["TWINS_AGENT_SNAPSHOT_DIR"] ?? "/var/lib/twins-snapshots"), log: (event, fields) => defaultWorkerLogger.info(event, fields) });
      defaultWorkerLogger.info("paper.loop.started", { slippageBps: paperConfig.slippageBps });
    }
  } catch (error) {
    defaultWorkerLogger.error("paper.config.invalid", { errorName: error instanceof Error ? error.name : "unknown" });
  }
}

// R3: the worker's heartbeat (ops_process_heartbeats): its own row every TWINS_HEARTBEAT_INTERVAL_MS (default 15 s) with the per-queue and per-loop progress above. Health is judged from THIS progress, never from the
// process existing or Redis answering (packages/shared/src/ops/health.ts).
const heartbeatIntervalMs = positiveMs("TWINS_HEARTBEAT_INTERVAL_MS", 15_000);
const workerHeartbeat = process.env["NODE_ENV"] === "test" ? null : startHeartbeat({ db: workerDb.db, component: "worker", intervalMs: heartbeatIntervalMs, version: process.env["TWINS_BUILD"] ?? process.env["TWINS_IMAGE_TAG"] ?? null,
  collect: () => workerProgress.details(heartbeatIntervalMs), log: (event, fields) => defaultWorkerLogger.warn(event, fields) });

export async function shutdown(signal: string): Promise<void> {
  console.log(`[worker] received ${signal}, shutting down gracefully`);
  await workerHeartbeat?.beatNow("DRAINING");
  paperLoop?.stop();
  if (managementTimer) clearInterval(managementTimer);
  if (liveTimer) clearInterval(liveTimer);
  if (pipelineTimer) clearInterval(pipelineTimer);
  if (learningTimer) clearInterval(learningTimer);
  if (quantTimer) clearInterval(quantTimer);
  if (quantLearningTimer) clearInterval(quantLearningTimer);
  if (optionSnapshotTimer) clearInterval(optionSnapshotTimer);
  stopMarketIngestion();
  if (followUpTimer) clearInterval(followUpTimer);
  if (counterfactualTimer) clearInterval(counterfactualTimer);
  if (telegramCandidateTimer) clearInterval(telegramCandidateTimer);
  if (securityTimer) clearInterval(securityTimer);
  outboxReconciler?.stop();
  webCrawlLoop?.stop();
  const closers: Array<Promise<unknown>> = [];
  if (outboxQueue) closers.push(outboxQueue.close());
  if (signalWorker) closers.push(signalWorker.close());
  if (marketWorker) closers.push(marketWorker.close());
  if (opportunityWorker) closers.push(opportunityWorker.close());
  if (webCrawlWorker) closers.push(webCrawlWorker.close());
  if (webCrawlQueue) closers.push(webCrawlQueue.close());
  for (const r of await Promise.allSettled(closers)) {
    if (r.status === "rejected") console.error(`[worker] close failed: ${String(r.reason)}`);
  }
  await Promise.allSettled(workerRedisClients.map((c) => c.quit().catch(() => c.disconnect())));
  await workerHeartbeat?.stop("STOPPED");
  workerProgress.stop();
  await workerDb.close();
  process.exit(0);
}

process.on("SIGTERM", () => { void shutdown("SIGTERM"); });
process.on("SIGINT",  () => { void shutdown("SIGINT"); });

if (process.env["NODE_ENV"] !== "test") {
  console.log("[worker] listening on signal_queue and market_queue");
}

// Keep the process alive (the BullMQ workers run their event loops internally).
export { dispatchIngestionJob } from "./ingestionDispatch.js";
