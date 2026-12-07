/**
 * TWINS API server (spec section 7/49/50).
 *
 * Current routes:
 *   GET  /health                            — liveness check, no auth
 *   POST /webhooks/telegram                 — Telegram Bot API webhook receiver
 *   GET  /signals/:id/validation            — retrieve persisted validation result
 *
 * Auth model (spec section 41 - single-operator internal tool for now):
 * A static bearer token / API key in the `Authorization` header is required
 * for operator-facing routes. The secret is read from `TWINS_API_KEY` in the
 * environment. The webhook endpoint requires a shared secret token
 * (`X-Telegram-Bot-Api-Secret-Token`) to verify the request genuinely came from
 * Telegram (configured when registering the webhook with setWebhook).
 *
 * Security & failsafe enforcement (R0A / SEC-01 / SEC-02 / SEC-03):
 * - Fail-closed: TELEGRAM_WEBHOOK_SECRET and TWINS_API_KEY are mandatory.
 * - The webhook secret is verified in an `onRequest` hook, i.e. BEFORE Fastify reads or
 *   parses the body (Fastify order, unchanged in v5: onRequest -> preParsing -> parsing -> validation ->
 *   handler). Missing or incorrect secrets are rejected with 403 without parsing the body,
 *   enqueueing jobs or modifying storage. Authenticated requests are then body-limited (1 MB),
 *   parsed and schema-validated.
 * - Body content never reaches logs: the JSON parser is wrapped so parse errors carry a fixed
 *   message (the stock message embeds a fragment of the body), and a custom error handler logs
 *   only status/code/class name, never `error.message`.
 * - String comparisons use constant-time byte comparisons (constantTimeCompare).
 *
 * Enqueue-and-return pattern: the webhook handler enqueues a BullMQ job and
 * returns 202 immediately. Full validation runs in the worker process,
 * ensuring the HTTP response is not blocked by database operations (spec
 * section 46 - queue architecture).
 */

import { loadExchangeCalendar, loadMarketFeedScope } from "@twins/shared";
import { createKiteAdapter } from "./integrations/adapters/kite.js";
import { createDhanAdapter } from "./integrations/adapters/dhan.js";
import { createUpstoxAdapter } from "./integrations/adapters/upstox.js";
import { createUpstoxAnalyticsAdapter } from "./integrations/adapters/upstoxAnalytics.js";
import { createDhanDataAdapter } from "./integrations/adapters/dhanData.js";
import { createApifyAdapter } from "./integrations/adapters/apify.js";
import { createNewsFeedAdapter } from "./integrations/adapters/newsFeed.js";
import { NewsSourceService } from "./news/sourceService.js";
import { loadFeedScheduleConfig, startFeedSchedule } from "./news/feedSchedule.js";
import { autoEnableAfterApproval, loadNewsAutoEnable, type AutoTestMemory } from "./news/autoEnable.js";
import { loadOwnerFeedScheduleConfig, startOwnerFeedSchedule } from "./integrations/ownerFeedSchedule.js";
import { runMarketFeedRefresh, runOptionDataRefresh } from "./integrations/ownerFeedRun.js";
import { addIntegrationEvent, getMarketDataSourceChoice, listCollectionRuns, listIntegrationEvents, listIntegrationInstances, runWithSchedulePrincipal, type SchedulePurpose } from "@twins/database";
import { createTelegramAdapter } from "./integrations/adapters/telegramBot.js";
import { createFredAdapter } from "./integrations/adapters/fred.js";
import { createWhatsAppAdapter } from "./integrations/adapters/whatsapp.js";
import { readAuditVerification } from "./auditVerification.js";
import { registerMarketRegimeRoute } from "./marketRegime.js";
import { TelegramConnectionService } from "./telegram/connectionService.js";
import { FredService } from "./fred/fredService.js";
import { createAiAdapter } from "./integrations/adapters/aiProviders.js";
import { AiService } from "./ai/aiService.js";
import { AgentService } from "./ai/agents.js";
import { registerAiRoutes } from "./aiApi.js";
import { ExpertService } from "./experts/service.js";
import { registerExpertRoutes } from "./expertsApi.js";
import { MarketplaceService } from "./marketplace/service.js";
import { registerMarketplaceRoutes } from "./marketplaceApi.js";
import { registerProviderPanelRoutes, registerTelegramWebhookRoute } from "./providerPanelsApi.js";
import { registerNewsSourceRoutes } from "./newsSourcesApi.js";
import { registerWebIntelRoutes } from "./webIntelApi.js";
import { WebIntelService, usableRuleVersion, type WebQueue } from "./web/webIntelService.js";
import { createWebTestGuard } from "./web/fetchEligibility.js";
import { createWebCrawlerAdapter } from "./integrations/adapters/webCrawler.js";
import { AuthService, configurePasswordHashing, sqlAuditSink, sqlAuthStore } from "@twins/auth";
import { LocalRateLimiter, RedisRateLimiter, type RateLimiter } from "./rateLimit/limiter.js";
import { registerRateLimitHook } from "./rateLimit/hook.js";
import { registerAuthRoutes } from "./authApi.js";
import { registerSessionCredentialHook } from "./sessionCredential.js";
import { listUsersForAdmin } from "./adminReads.js";
import { feedQualityView } from "./feedAnalytics.js";
import { storedProviderReconciliation, storedReconciliationUnreadable } from "@twins/dataquality";
import { installGracefulShutdown } from "./shutdown.js";
import { auditTrail, dataSources, queueHealth } from "./adminObservability.js";
import { registerUserRoutes } from "./userApi.js";
import { buildUserOps } from "./userOps.js";
import { superviseTraderBot, traderBotConnectGuard } from "./traderBot.js";
import { createTelegramSignalsAdapter } from "./integrations/adapters/telegramSignals.js";
import { buildTelegramIntelOps, marketFeedGate, registerTelegramIntelRoutes } from "./telegramIntelApi.js";
import { registerHistoryIntelRoutes } from "./intelligenceApi.js";
import { buildOpportunityOps, registerOpportunityRoutes } from "./opportunityApi.js";
import { bullScanQueue, registerScanNowRoutes } from "./scanNowApi.js";
import { readQuotedOptions, registerContractChoiceRoutes } from "./contractChoiceApi.js";
import { registerAdminIdeaRoutes } from "./adminIdeaApi.js";
import { registerAdminReviewRoutes } from "./adminReviewApi.js";
import { loadAdminApprovalMode } from "@twins/planning";
import { loadOpportunityConfig } from "@twins/opportunity";
import { reloadingOhlcProvider } from "@twins/agents";
import { refuseUnlessSafe } from "@twins/risk";
import { ACTIVE_CANDIDATE_STATES, auditRefusedAdminIdea, insertAdminIdea, listCandidates, optionIvHistory, optionSnapshotBefore, optionSnapshotCoverage, traderBotCredential, traderBotSource } from "@twins/database";
import { registerTraderRoutes } from "./traderApi.js";
import { buildTraderOps } from "./traderOps.js";
import { loadMailTransport } from "./mail/transport.js";
import { accessCodeInEmailFromEnv, createMailer, type Mailer } from "./mail/notifier.js";
import { mailStatusView, reliableTransport, type ReliableTransport } from "./mail/delivery.js";
import { buildResearchOps, registerResearchRoutes } from "./researchApi.js";
import { STATUS_CODES } from "node:http";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { eq, sql } from "drizzle-orm";
import { enforceLiveTradingGuard, loadConfig } from "@twins/config";
import { autoReleasesFor, candidateVisibleToTrader, createBoundedDb, getCandidate, getDb, getPool, insertChosenContractCandidate, latestAutoReleasePolicy, latestReleaseScreenings, listRecentAutoReleases, listReviewQueue, reviewCandidate, schema, startHeartbeat, type BoundedDbHandle, type Db } from "@twins/database";
import { runResearchProbe } from "@twins/risk";
import { configureRuntimeState, evaluateSafety, pgStateSource, type SafetyRefusalError } from "@twins/runtime-state";
import { enforceApiRoleBoundaries, enforceRuntimeRoleSeparation } from "@twins/audit-chain";
import { getValidationEligibility } from "@twins/signals";
import { describeUpdateChat, loadTelegramIntakePolicy, normalizeRawUpdate, type TelegramIntakePolicy } from "@twins/adapter-telegram";
import { registerInternalIngest, resolveCaptureCaps, resolveCaptureIngestToken, type CaptureCaps } from "./internalIngest.js";
import { ProviderDataError } from "@twins/types";
import { buildMessageOutboxInput, createRegistryIntakePolicy, OUTBOX_JOB_ID, OUTBOX_JOB_RETENTION, OUTBOX_QUEUE_JOB_NAME, PgIntakeOutbox, type IntakeOutbox } from "@twins/ingestion";
import { registerInternalCapture } from "./internalCapture.js";
import { createTelegramChannelService, registerTelegramChannelRoutes } from "./telegramChannelsApi.js";
import { kiteMarketBarsResolver, registerSignalHistoryRoutes } from "./signalHistoryApi.js";
import { alerterFromEnv, observe, recordProcessStart } from "@twins/alerting";
import { currentRuntimeState } from "@twins/runtime-state";
import { buildStatus } from "./statusSurface.js";
import { registerReadinessRoute } from "./readiness.js"; // Phase C: GET /health/ready (readiness, distinct from liveness)
import { migrationHead } from "@twins/database";
import { registerRiskRoutes } from "./riskApi.js";
import { registerIntelligenceRoutes } from "./intelligenceApi.js";
import { buildProviderStatus, registerProviderStatusRoutes } from "./providerStatus.js";
import { registerIntegrationRoutes } from "./integrationsApi.js";
import { buildCatalogue } from "./integrations/catalogue.js";
import { createCallbackReceiver, loadCallbackConfig } from "./integrations/callbackReceiver.js";
import { EnvelopeCipher, loadKeyRing, secretAad } from "./integrations/secretCipher.js";
import { IntegrationService } from "./integrations/service.js";
import { registerPaperRoutes } from "./paperApi.js";
import { quantApiFromDb, registerQuantRoutes } from "./quantApi.js";
import { loadGateConfig, loadValidationPolicy } from "@twins/quant";
import { registerAgentsRoutes } from "./agentsApi.js";
import { collectNotifications, registerNotificationsRoutes } from "./notificationsApi.js";
import { registerSystemRoutes } from "./systemApi.js";
import { registerAdminRoutes } from "./adminApi.js";
import { apiMetrics, instrumentPool, instrumentRedis, registerHttpMetrics } from "./opsMetrics.js";
import { registerOpsRoutes } from "./opsApi.js";
import { registerMessageLabelRoutes } from "./messageLabelsApi.js";
import { registerEmergencyPolicyRoutes } from "./emergencyPolicyApi.js";
import { registerManagementPolicyRoutes } from "./managementPolicyApi.js";
import { registerAutoReleaseRoutes } from "./autoReleaseApi.js";
import { registerTradingModeRoutes, tradingModeStore } from "./tradingModeApi.js";
import { buildLiveTradingService, liveGateFactsFor, registerBrokerRoutes } from "./brokerApi.js";
import { registerOpenApiRoute } from "./openapi.js";
import { registerLiveRoutes } from "./liveApi.js";
import { createIntakeService, type IntakeEnqueue } from "./intakeService.js";
import {
  acceptCorrelationId,
  constantTimeCompare,
  describeErrorSafely,
  hostDiskReader,
  installOutageGuard,
  loadHostDiskConfig,
  newCorrelationId,
  newRequestId,
  throttledErrorLogger,
  type StructuredLogger,
} from "@twins/shared";

function readEnv(name: string): string | undefined {
  return process.env[name];
}

/**
 * Producer-side bound for ONE webhook enqueue (HTTP request path only; the worker's BullMQ retry policy is a
 * different mechanism and is untouched). Default 3000 ms: a healthy local/staging enqueue takes milliseconds,
 * so 3 s leaves large headroom for a slow-but-working Redis while staying far below typical reverse-proxy and
 * Telegram delivery timeouts (tens of seconds), so a dependency problem becomes a prompt 503 that Telegram
 * retries instead of a hung connection. Override with TWINS_ENQUEUE_TIMEOUT_MS (or the `enqueueTimeoutMs`
 * option); allowed range 250-30000 ms, anything else fails startup (fail-closed configuration).
 */
export const DEFAULT_ENQUEUE_TIMEOUT_MS = 3000;
export const MIN_ENQUEUE_TIMEOUT_MS = 250;
export const MAX_ENQUEUE_TIMEOUT_MS = 30_000;

export function resolveEnqueueTimeoutMs(option: number | undefined, env: string | undefined): number {
  const raw = option ?? (env !== undefined && env.trim() !== "" ? Number(env) : undefined);
  if (raw === undefined) return DEFAULT_ENQUEUE_TIMEOUT_MS;
  if (!Number.isFinite(raw) || raw < MIN_ENQUEUE_TIMEOUT_MS || raw > MAX_ENQUEUE_TIMEOUT_MS) {
    throw new Error(`TWINS_ENQUEUE_TIMEOUT_MS must be a number between ${MIN_ENQUEUE_TIMEOUT_MS} and ${MAX_ENQUEUE_TIMEOUT_MS}.`);
  }
  return Math.floor(raw);
}

/**
 * What is known about a webhook submission that did NOT return success:
 *  - not_attempted         : nothing was sent to the queue (Redis not ready within the bound) - confirmed.
 *  - failed_unconfirmed    : the queue call rejected with a connectivity-class error; the job may or may not exist.
 *  - timed_out_unconfirmed : the bound elapsed while the call was still pending; the call is NOT cancelled and
 *                            may still complete later, so the job may or may not exist.
 * The deterministic job id makes a retry of the same update safe in all three cases.
 */
export type SubmissionKnowledge = "not_attempted" | "failed_unconfirmed" | "timed_out_unconfirmed";

export class QueueUnavailableError extends Error {
  readonly statusCode = 503;
  readonly code = "QUEUE_UNAVAILABLE";
  constructor(readonly submission: SubmissionKnowledge) {
    super("Service Unavailable"); // generic on purpose; never carries the underlying error text
    this.name = "QueueUnavailableError";
  }
}

const UNAVAILABLE_CODES = new Set(["ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "EPIPE", "ENOTFOUND", "EHOSTUNREACH", "EAI_AGAIN", "NR_CLOSED"]);
/** Connectivity-class failures of the Redis/BullMQ producer (matched on name/code, with a closed-connection message fallback). */
export function isDependencyUnavailable(err: unknown): boolean {
  const e = err as { name?: unknown; code?: unknown; message?: unknown; errors?: unknown[] } | null;
  if (!e || typeof e !== "object") return false;
  if (e.name === "MaxRetriesPerRequestError") return true;
  if (typeof e.code === "string" && UNAVAILABLE_CODES.has(e.code)) return true;
  if (Array.isArray(e.errors) && e.errors.some((x) => isDependencyUnavailable(x))) return true; // AggregateError (dual-stack connect)
  return typeof e.message === "string" && /Connection is closed|Stream isn't writeable/.test(e.message);
}

type Settled<T> = { kind: "ok"; value: T } | { kind: "error"; error: unknown } | { kind: "timeout" };
/** Resolves with whichever comes first: the promise's outcome or the deadline. Does NOT cancel the promise. */
function settleWithin<T>(p: Promise<T>, ms: number): Promise<Settled<T>> {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve({ kind: "timeout" }), ms);
    p.then(
      (value) => { clearTimeout(t); resolve({ kind: "ok", value }); },
      (error: unknown) => { clearTimeout(t); resolve({ kind: "error", error }); },
    );
  });
}

/** 503 for a paused intake. The body names the reason code only; Retry-After tells a well-behaved client when to retry. */
export function replyIntakePaused(reply: FastifyReply, log: StructuredLogger, refusal: SafetyRefusalError): FastifyReply {
  log.warn("api.intake.paused", { operation: refusal.operation, reason: refusal.reason, statusCode: 503 });
  return reply.code(503).header("Retry-After", "30").send({ error: "intake_paused", reason: refusal.reason });
}

/** Counts this process start for crash/restart-loop detection (best effort; needs Redis). */
async function recordApiStart(logger: ReturnType<typeof observe>["logger"]): Promise<void> {
  const redis = new Redis(loadConfig().redisUrl, { maxRetriesPerRequest: 1, connectTimeout: 3000, lazyConnect: true });
  redis.on("error", () => undefined);
  try {
    await redis.connect();
    await recordProcessStart({ incr: async (key, ttl) => { const n = await redis.incr(key); if (n === 1) await redis.expire(key, ttl); return n; } }, "api", logger);
  } catch { /* not counted */ } finally {
    redis.disconnect();
  }
}

/**
 * R2 closure: the API's dedicated database roles, each in its own small pool, opened only when its connection string is configured. auth -> auth-role.sql (the AuthService store), platform ->
 * platform-role.sql (the shared-service-key routes over the legacy operator book). Without the variable the API falls back to its main pool, which only local development may do (see the start-up check).
 */
// Phase C SE-13 (migration 0106): trader_bot -> trader-bot-role.sql, the trader Telegram bot loop ONLY (the one role holding the Telegram-link binding door; no HTTP route uses it)
// Final-audit completion (migration 0108): feed_schedule -> feed-schedule-role.sql, the owner market-feed and RSS collection schedules ONLY (the one role holding the schedule-principal door)
const ROLE_POOL_ENV = { auth: "TWINS_AUTH_DATABASE_URL", platform: "TWINS_PLATFORM_DATABASE_URL", trader_bot: "TWINS_TRADER_BOT_DATABASE_URL", feed_schedule: "TWINS_FEED_SCHEDULE_DATABASE_URL" } as const;
const rolePools: Partial<Record<keyof typeof ROLE_POOL_ENV, BoundedDbHandle>> = {};
function rolePool(kind: keyof typeof ROLE_POOL_ENV): BoundedDbHandle | null {
  const url = readEnv(ROLE_POOL_ENV[kind]);
  if (!url) return null;
  return (rolePools[kind] ??= createBoundedDb(url, { max: 4, idleTimeoutMillis: 30_000 }));
}

export interface ApiOptions {
  apiKey?: string;
  /** R1-C: the rate limiter. Default: Redis-backed when the app owns its Redis connection, in-process otherwise. */
  rateLimiter?: RateLimiter;
  telegramWebhookSecret?: string;
  /**
   * The queue the webhook enqueues into. When omitted the API creates and owns a REAL BullMQ queue
   * from REDIS_URL. There is no environment-based fake: tests must inject a clearly test-owned fake
   * (unit) or a real test queue (integration). `getJob` (optional) lets the webhook link a duplicate
   * request to the job it deduplicated onto.
   */
  telegramQueue?: Pick<Queue, "add"> & Partial<Pick<Queue, "getJob">>;
  db?: Db;
  /**
   * R2 closure D-R2-4: the AuthService store's handle (sign-in, sessions, password changes, user creation, role/active doors). Default: the TWINS_AUTH_DATABASE_URL pool (auth-role.sql); with `db` given
   * (tests) or in local development without that variable, `db`. Outside development the API refuses to start without the dedicated pool (enforceApiRoleBoundaries).
   */
  authDb?: Db;
  /** R2 closure D-R2-1: the handle of every shared-service-key / admin-key route and of the admin session's legacy notification feed. Default: the TWINS_PLATFORM_DATABASE_URL pool (platform-role.sql), else `db`. */
  platformDb?: Db;
  /**
   * Phase C SE-13 (migration 0106): the trader Telegram bot loop's handle (trader-bot-role.sql: the Telegram-link binding door, the link list and THE bot credential door; the API role holds none of
   * them). Default: the TWINS_TRADER_BOT_DATABASE_URL pool; with `db` given (tests), `db`; in local development without the variable, `db`. Otherwise, without it the bot stays OFF.
   */
  traderBotDb?: Db;
  /**
   * Migration 0108 (gaps B-18, I-8, I-9): the handle of the two schedules that run outside any request (owner market feed, RSS collection). feed-schedule-role.sql: the schedule-principal door
   * binds ONLY a user the deployment allow-listed for that schedule; the API role holds no such door. Default: the TWINS_FEED_SCHEDULE_DATABASE_URL pool; with `db` given (tests), `db`; in local
   * development without the variable, `db`. Otherwise, without it the schedules do not start, and say so with a warning and an operator alert.
   */
  feedScheduleDb?: Db;
  /** The durable intake outbox. Defaults to the PostgreSQL implementation over `db`; tests may inject a clearly test-owned in-memory one. */
  intakeOutbox?: IntakeOutbox;
  logger?: boolean | object;
  /** Producer-side bound for one webhook enqueue in ms (default 3000, range 250-30000); see DEFAULT_ENQUEUE_TIMEOUT_MS. */
  enqueueTimeoutMs?: number;
  /** Structured end-to-end correlation log sink; defaults to JSON lines on the console. */
  structuredLogger?: StructuredLogger;
  /** D36: tests inject a recording mailer; null turns e-mail off. Absent = from the environment (TWINS_MAIL_TRANSPORT). */
  mailer?: Mailer | null;
  /**
   * Which Telegram chats may be ingested. Default: read from TWINS_TELEGRAM_ALLOWED_CHAT_IDS (missing/empty = NO chat is
   * approved; a malformed value makes buildApp throw, i.e. the API does not start). Tests inject an explicit policy.
   */
  telegramIntakePolicy?: Pick<TelegramIntakePolicy, "isChatApproved" | "approvedChatCount">;
  /**
   * Token of the INTERNAL User API capture endpoint (POST /internal/ingest/telegram-user). Default: TWINS_CAPTURE_INGEST_TOKEN.
   * Unset or empty = the endpoint does not exist. A set token must be 32+ safe characters and differ from the API key and the
   * webhook secret, otherwise the API refuses to start.
   */
  captureIngestToken?: string;
  /** Volume caps of the internal capture endpoint (defaults 60 requests/min, 600 live messages/hour, 2000 history messages/day). */
  captureCaps?: Partial<CaptureCaps>;
}

export interface BuildAppResult {
  app: FastifyInstance;
  telegramQueue?: Pick<Queue, "add">;
}

/**
 * Validates configuration and constructs the Fastify API instance.
 * Exported for test isolation (app.inject) and process execution.
 */
export async function buildApp(options: ApiOptions = {}): Promise<FastifyInstance> {
  enforceLiveTradingGuard("api");
  const apiKey = options.apiKey ?? readEnv("TWINS_API_KEY");
  if (!apiKey || apiKey.trim().length === 0) {
    throw new Error("TWINS_API_KEY environment variable is required to start the API.");
  }

  const webhookSecret =
    options.telegramWebhookSecret ?? readEnv("TELEGRAM_WEBHOOK_SECRET");
  if (!webhookSecret || webhookSecret.trim().length === 0) {
    throw new Error(
      "TELEGRAM_WEBHOOK_SECRET environment variable is required to start the API with webhook receiver enabled.",
    );
  }

  const config = loadConfig();
  // Fail-closed intake policy: throws on a malformed allowlist (the API then refuses to start).
  const intakePolicy = options.telegramIntakePolicy ?? loadTelegramIntakePolicy();
  const enqueueTimeoutMs = resolveEnqueueTimeoutMs(options.enqueueTimeoutMs, readEnv("TWINS_ENQUEUE_TIMEOUT_MS"));
  // Internal capture endpoint configuration: fail closed (throws) when set but unusable; absent when unset.
  const captureToken = resolveCaptureIngestToken(options.captureIngestToken, readEnv("TWINS_CAPTURE_INGEST_TOKEN"), { apiKey, webhookSecret });
  const captureCaps = resolveCaptureCaps(options.captureCaps, process.env);

  // Resources created here are owned by the app and closed in onClose below.
  // BullMQ's native-ESM path cannot lazily require ioredis from connection
  // options, so the client is constructed explicitly (REDIS_URL honoured).
  let ownedRedis: Redis | undefined;
  let ownedQueue: Queue | undefined;
  let telegramQueue: Pick<Queue, "add"> & Partial<Pick<Queue, "getJob">>;
  if (options.telegramQueue) {
    telegramQueue = options.telegramQueue;
  } else {
    // No NODE_ENV-based stub exists: a missing/unreachable real queue makes enqueue fail (5xx), never a
    // false acceptance. Producer: bounded per-request retries so enqueue failures surface as errors.
    ownedRedis = new Redis(config.redisUrl, { maxRetriesPerRequest: 3 });
    ownedQueue = new Queue("signal_queue", { connection: ownedRedis });
    telegramQueue = ownedQueue;
  }

  const db = options.db ?? getDb();
  const authDb = options.authDb ?? options.db ?? rolePool("auth")?.db ?? db; // R2 closure D-R2-4
  const platformDb = options.platformDb ?? options.db ?? rolePool("platform")?.db ?? db; // R2 closure D-R2-1
  const traderBotDb: Db | null = options.traderBotDb ?? options.db ?? rolePool("trader_bot")?.db ?? (config.appEnv === "development" ? db : null); // Phase C SE-13
  const feedScheduleDb: Db | null = options.feedScheduleDb ?? options.db ?? rolePool("feed_schedule")?.db ?? (config.appEnv === "development" ? db : null); // 0108

  const app = Fastify({
    logger: options.logger ?? (process.env["NODE_ENV"] === "test" ? false : true),
    // The HTTP request id is server-generated and unique per request. Fastify would otherwise
    // trust a client-supplied `request-id` header as the request id.
    requestIdHeader: false,
    genReqId: () => newRequestId(),
  });
  registerSessionCredentialHook(app); // F5: the caller's own session token reaches the database for this request only
  // R3: request metrics by ROUTE TEMPLATE (never the URL, query or body) and per-pool database instrumentation; bounded, in-process (./opsMetrics.ts)
  registerHttpMetrics(app);
  const poolOf = (h: unknown): import("pg").Pool | null => ((h as { $client?: import("pg").Pool } | undefined)?.$client ?? null);
  instrumentPool(poolOf(db), "runtime");
  if (authDb !== db) instrumentPool(poolOf(authDb), "auth");
  if (platformDb !== db) instrumentPool(poolOf(platformDb), "platform");
  if (traderBotDb && traderBotDb !== db) instrumentPool(poolOf(traderBotDb), "trader_bot");
  if (feedScheduleDb && feedScheduleDb !== db) instrumentPool(poolOf(feedScheduleDb), "feed_schedule");
  instrumentRedis(ownedRedis, "queue");
  const structuredLog = (options.structuredLogger ?? observe("api").logger).child({ service: "api" });

  // R1-C: API-wide distributed rate limiting. Registered before any route so it covers every route. With Redis (the deployed shape) the counters are shared by every API process, on a DEDICATED
  // connection that fails fast (no offline queue, bounded commands) so the limiter can never stall a request; without Redis (tests, tools that inject a queue) the same policies are enforced in-process.
  let rateLimitRedis: Redis | null = null;
  const rateLimiter: RateLimiter = options.rateLimiter ?? (ownedRedis
    ? (() => {
        rateLimitRedis = new Redis(loadConfig().redisUrl, { enableOfflineQueue: false, maxRetriesPerRequest: 1, connectTimeout: 1000, commandTimeout: 150, retryStrategy: (n) => Math.min(2000, 100 * n) });
        rateLimitRedis.on("error", () => undefined); // failures surface through the limiter (onDegraded), never as an unhandled event
        let last = 0;
        instrumentRedis(rateLimitRedis, "rate_limit");
        return new RedisRateLimiter(rateLimitRedis, { onDegraded: (code) => { apiMetrics().redis.rateLimitDegraded.inc({ code }); const t = Date.now(); if (t - last >= 10_000) { last = t; structuredLog.warn("api.rate_limit.degraded", { code }); } } });
      })()
    : new LocalRateLimiter());
  const authForLimits: { current: AuthService | null } = { current: null };
  registerRateLimitHook(app, {
    limiter: rateLimiter,
    resolveUser: async (token) => { const a = authForLimits.current; if (!a) return null; const r = await a.authenticate(token); return r.principal.kind === "user" ? r.principal.userId : null; },
    log: (event, fields) => structuredLog.warn(event, fields),
  });
  app.addHook("onClose", async () => { await rateLimitRedis?.quit().catch(() => undefined); });

  // Owned Redis/Queue diagnostics. ioredis emits an `error` on every reconnect attempt and BullMQ re-emits it;
  // record a safe code (never the message) at most once per 10 s so an outage cannot flood the logs. Logging is
  // all this does: it does not hide failed requests or mark anything healthy.
  if (ownedRedis && ownedQueue) {
    let lastLoggedAt = 0;
    let suppressed = 0;
    const onRedisError = (err: unknown) => {
      const now = Date.now();
      if (now - lastLoggedAt < 10_000) { suppressed += 1; return; }
      structuredLog.warn("api.redis.error", { ...describeErrorSafely(err), suppressedSinceLast: suppressed });
      lastLoggedAt = now;
      suppressed = 0;
    };
    ownedRedis.on("error", onRedisError);
    ownedQueue.on("error", onRedisError);
  }
  /** Waits (within the bound) for the owned Redis client to be ready; true if ready. Injected queues skip this. */
  const waitForQueueReady = ownedRedis
    ? (ms: number): Promise<boolean> =>
        new Promise((resolve) => {
          const redis = ownedRedis;
          if (redis.status === "ready") return resolve(true);
          const done = (ok: boolean) => { clearTimeout(timer); redis.off("ready", onReady); resolve(ok); };
          const onReady = () => done(true);
          const timer = setTimeout(() => done(false), ms);
          redis.once("ready", onReady);
        })
    : undefined;

  /**
   * Durable intake (Stage 2 / Task 2): every accepted Telegram entry is written to the PostgreSQL outbox first; only then is a Redis job that carries
   * just the outbox row id enqueued, under the same bound as before. A Redis failure after the durable write is not a request failure: the worker's
   * reconciler re-enqueues the row. The job id embeds the attempt count, so duplicate enqueues of one attempt collapse while a later retry is a new job.
   */
  const intakeOutbox = options.intakeOutbox ?? new PgIntakeOutbox(db);
  const enqueueOutboxJob: IntakeEnqueue = async (outboxId, attemptCount, deadlineMs) => {
    const remaining = () => Math.max(0, deadlineMs - Date.now());
    if (waitForQueueReady && !(await waitForQueueReady(remaining()))) throw new QueueUnavailableError("not_attempted");
    const outcome = await settleWithin(
      Promise.resolve().then(() =>
        telegramQueue.add(OUTBOX_QUEUE_JOB_NAME, { jobType: OUTBOX_QUEUE_JOB_NAME, outboxId }, { jobId: OUTBOX_JOB_ID(outboxId, attemptCount), attempts: 3, backoff: { type: "exponential", delay: 1000 }, ...OUTBOX_JOB_RETENTION }),
      ),
      remaining(),
    );
    if (outcome.kind === "timeout") throw new QueueUnavailableError("timed_out_unconfirmed");
    if (outcome.kind === "error") throw outcome.error;
  };
  const intakeService = createIntakeService({ outbox: intakeOutbox, enqueue: enqueueOutboxJob });

  // Keep the stock JSON parser's protections (prototype/constructor poisoning -> error) but replace its
  // error: the stock SyntaxError message embeds a fragment of the request body, which Fastify would log.
  const stockJsonParser = app.getDefaultJsonParser("error", "error");
  app.removeContentTypeParser("application/json");
  app.addContentTypeParser("application/json", { parseAs: "string" }, (request, body, done) => {
    void stockJsonParser(request, body as string, (err, parsed) => {
      if (err) {
        done(Object.assign(new Error("Malformed or unsupported JSON body"), { statusCode: 400, code: "TWINS_MALFORMED_BODY" }), undefined);
      } else {
        done(null, parsed);
      }
    });
  });

  // One error boundary for the whole API. Logs status, code and error CLASS only (never `error.message`,
  // which can embed row values or body fragments); 5xx responses are generic; 4xx keep their message
  // (validation messages name properties but not values; the parser message above is fixed).
  app.setErrorHandler((thrown: unknown, request: FastifyRequest, reply: FastifyReply) => {
    // Fastify 5 types the thrown value as unknown (anything can be thrown): read the three fields defensively; a non-object behaves as a plain 500.
    const e = (typeof thrown === "object" && thrown !== null ? thrown : {}) as { statusCode?: unknown; code?: unknown; message?: unknown };
    const error = { statusCode: e.statusCode, code: e.code, message: typeof e.message === "string" ? e.message : "" };
    const raw = typeof error.statusCode === "number" ? error.statusCode : 500;
    const statusCode = raw >= 400 && raw < 600 ? raw : 500;
    const safe = describeErrorSafely(thrown);
    const code = typeof error.code === "string" && /^[A-Za-z0-9_]{1,64}$/.test(error.code) ? error.code : safe.errorCode;
    request.log[statusCode >= 500 ? "error" : "warn"]({ statusCode, errorCode: code, errorName: safe.errorName }, "request failed");
    void reply.code(statusCode).send(
      statusCode >= 500
        ? { statusCode, error: STATUS_CODES[statusCode] ?? STATUS_CODES[500], message: STATUS_CODES[statusCode] ?? STATUS_CODES[500] }
        : { statusCode, code, error: STATUS_CODES[statusCode] ?? "Error", message: error.message },
    );
  });

  function checkBearerToken(authorizationHeader: string | undefined): boolean {
    if (!authorizationHeader) return false;
    const [scheme, token] = authorizationHeader.split(" ");
    if (scheme?.toLowerCase() !== "bearer" || !token) return false;
    return constantTimeCompare(token, apiKey);
  }

  // ── Health check (no auth) ──────────────────────────────────────────────────
  // Stage 01: accounts and sessions (session tokens only; the shared service key is never a user identity). Registration is closed unless TWINS_REGISTRATION_OPEN=true.
  // R1-B: bound concurrent password derivations (each can hold 128 MiB). TWINS_AUTH_HASH_CONCURRENCY: 1-16, default 2. Size it to the container: baseline + N x 128 MiB must fit the memory limit.
  { const raw = process.env["TWINS_AUTH_HASH_CONCURRENCY"]; if (raw !== undefined && raw !== "" && !/^(?:[1-9]|1[0-6])$/.test(raw)) throw new Error("TWINS_AUTH_HASH_CONCURRENCY must be an integer from 1 to 16");
    configurePasswordHashing({ maxConcurrent: raw ? Number(raw) : 2, maxQueued: 64, maxWaitMs: 10_000 }); }
  // D36: e-mail (verification codes, reset links, invitations). Off unless configured; a broken configuration stops the start (never a silent fallback). Links use TWINS_PUBLIC_ORIGIN only.
  // 25 Nov 2026: the configured transport is wrapped once in the reliable delivery layer (status, bounded retries, idempotency, rate limits, dead letters; mail/delivery.ts). Events carry ids,
  // categories and SMTP step/code only: never a recipient, subject or body.
  let mailDelivery: ReliableTransport | null = null;
  const mailer: Mailer | null = options.mailer !== undefined ? options.mailer : (() => {
    const t = loadMailTransport(process.env); if (!t) return null;
    const origin = readEnv("TWINS_PUBLIC_ORIGIN"); if (!origin) throw new Error("TWINS_PUBLIC_ORIGIN is required when TWINS_MAIL_TRANSPORT is set (every e-mailed link is built from it)");
    mailDelivery = reliableTransport(t, { onEvent: (e) => { const f = { id: e.id, category: e.category, attempt: e.attempt, ...(e.step ? { step: e.step } : {}), ...(e.code !== undefined ? { code: e.code } : {}) }; if (e.type === "mail.sent") structuredLog.info(`api.${e.type}`, f); else structuredLog.warn(`api.${e.type}`, f); } });
    return createMailer(mailDelivery, origin, { accessCodeInEmail: accessCodeInEmailFromEnv(process.env, t.kind) });
  })();
  const authService = new AuthService({ store: sqlAuthStore(authDb), audit: sqlAuditSink(authDb), config: { registrationOpen: process.env["TWINS_REGISTRATION_OPEN"] === "true" }, ...(mailer ? { notifier: mailer } : {}), onBackgroundError: (what) => structuredLog.warn("api.mail.background_failed", { what }) });
  authForLimits.current = authService;
  registerTraderRoutes(app, { auth: authService, ops: buildTraderOps(db, mailer) }); // D27/D28: an administrator manages traders and distribution; a trader reads their own signals and policy; D34/D35 invitations
  const userOps = buildUserOps(db);
  registerUserRoutes(app, { auth: authService, ops: userOps }); // session-protected, owner-scoped decisions / approvals / capital / risk / paper / analytics
  const intelOps = buildTelegramIntelOps(db);
  registerHistoryIntelRoutes(app, { auth: authService, ops: intelOps }); // Stage 03: archive similarity and score tables (read-only, session-protected)
  // Market feed scope (owner decision D3): unset = unscoped, as before; a user id = market-derived reads for that user only. A malformed value stops the API at start-up.
  const marketFeed = loadMarketFeedScope(process.env);
  const traderMay = (userId: string, candidateId: string) => candidateVisibleToTrader(db, userId, candidateId); // D33: distributed to this trader, or named by their own decision
  registerOpportunityRoutes(app, { auth: authService, ops: buildOpportunityOps(db), marketFeed, traderMay });
  // step 17: the options analytics read the stored option-snapshot history (written by the worker's provider-free snapshot cycle)
  registerMarketRegimeRoute(app, { auth: authService, snapshotDir: process.env["TWINS_AGENT_SNAPSHOT_DIR"] ?? "data/agent-snapshots", marketFeed,
    optionHistory: async (file, asOf) => { const p = await optionSnapshotBefore(db, file, asOf); return { previous: p ? { at: p.snapshot.dataAsOf, rows: p.rows } : null, ivHistory: await optionIvHistory(db, file, { from: new Date(asOf.getTime() - 365 * 86_400_000), before: asOf, limit: 5000 }), coverage: await optionSnapshotCoverage(db, file) }; } });
  registerScanNowRoutes(app, { auth: authService, marketFeed, queue: ownedRedis ? bullScanQueue(ownedRedis) : null, audit: async (userId, event, meta) => { await db.execute(sql`insert into audit_events (id, event_type, entity_type, actor_type, actor_id, metadata) values (gen_random_uuid(), ${event}, 'opportunity_scan', 'user', ${userId}, ${JSON.stringify(meta)}::jsonb)`); } }); // "scan now": the feed owner queues one scan by hand (its own module: the opportunity API above stays read-only)
  // D22: the feed owner chooses a quoted option contract for a scanner candidate on an index; it becomes a new candidate (researched, decided and approved like any other)
  registerContractChoiceRoutes(app, { auth: authService, marketFeed, quoted: () => readQuotedOptions(process.env["TWINS_OWNER_FEED_DIR"] || null),
    store: { getCandidate: async (id) => { const c = await getCandidate(db, id); return c ? { id: c.id, source: c.source, state: c.state, underlying: c.underlying, exchange: c.exchange, side: c.side, strike: c.strike, optionType: c.optionType, expiresAt: c.expiresAt } : null; }, choose: (o) => insertChosenContractCandidate(db, o) } });
  // Phase 7 step 9 (GR-04): an administrator's own idea, the third candidate origin. Same level rules and structure screen as a scanner candidate, then the same lifecycle, research and risk preflight.
  // Reads only the local feed file named by TWINS_AGENT_OHLC_PROVIDER (no provider call); the safety state is checked first.
  { const spec = /^(?:file|reload):(.+)$/.exec(process.env["TWINS_AGENT_OHLC_PROVIDER"] ?? "");
    registerAdminIdeaRoutes(app, { auth: authService, marketFeed, config: loadOpportunityConfig(process.env), ohlc: spec?.[1] ? reloadingOhlcProvider(spec[1]) : null, refuse: refuseUnlessSafe,
      store: {
        activePeers: async () => (await listCandidates(db, { states: ACTIVE_CANDIDATE_STATES, limit: 200 })).filter((c) => c.optionType === null && (c.source === "INDEPENDENT" || c.source === "ADMIN_IDEA")).map((c) => ({ candidateId: c.id, underlying: c.underlying, side: c.side, rankScore: c.rankScore, source: c.source })),
        insert: (d) => insertAdminIdea(db, d), refused: (o) => auditRefusedAdminIdea(db, o),
      } }); }
  // Phase 8 step 10 (GR-05, migration 0091): the administrator's approval before distribution. The queue and the review door; the worker's distribution step reads the verdicts.
  registerAdminReviewRoutes(app, { auth: authService, marketFeed, mode: loadAdminApprovalMode(process.env), refuse: refuseUnlessSafe,
    store: { queue: (viewerId, o) => listReviewQueue(db, viewerId, o), review: (actorId, o) => reviewCandidate(db, actorId, o),
      // owner decision 5 Dec 2026 (0114): the auto-release rule, releases and hold screenings beside the queue (score >= 75 released automatically; below: "held back (score x < 75)")
      release: async (ids) => ({ rule: await latestAutoReleasePolicy(db), released: await autoReleasesFor(db, ids), screenings: await latestReleaseScreenings(db, ids),
        recent: await Promise.all((await listRecentAutoReleases(db, 20)).map(async (x) => ({ ...x, candidate: await getCandidate(db, x.candidateId) }))) }) } });
  // Stage 05: session-protected, read-only opportunity candidates (both sources), lifecycle, evidence and scans (shared data)
  registerResearchRoutes(app, { auth: authService, ops: buildResearchOps(db), marketFeed, traderMay }); // Stage 04: session-protected, read-only research packages and the agent registry (shared data)
  registerTelegramIntelRoutes(app, { auth: authService, ops: intelOps }); // Stage 03: session-protected, read-only Telegram intelligence (shared data, no raw text)
  registerRiskRoutes(app, { db: platformDb, authorized: checkBearerToken }); // Stage 3 / Task 6: bearer-protected internal risk approval API
  registerAgentsRoutes(app, { db: platformDb, authorized: checkBearerToken }); // read-only agent status
  registerNotificationsRoutes(app, { db: platformDb, authorized: checkBearerToken }); // read-only merged system-event feed
  registerSystemRoutes(app, { db: platformDb, authorized: checkBearerToken, readSafety: () => currentRuntimeState().snapshot() }); // read-only safe configuration snapshot
  registerOpenApiRoute(app, { authorized: checkBearerToken });
  const adminToken = process.env["TWINS_ADMIN_API_KEY"];
  registerLiveRoutes(app, { db: platformDb, authorized: checkBearerToken, isChatApproved: (chatId: string) => intakePolicy.isChatApproved(chatId), snapshotDir: process.env["TWINS_AGENT_SNAPSHOT_DIR"] || "/var/lib/twins-snapshots", providersDir: process.env["TWINS_PROVIDERS_DIR"] || "/var/lib/twins-providers", adminConfigured: adminToken !== undefined && adminToken.length >= 32 && adminToken !== apiKey, readSafety: () => currentRuntimeState().snapshot() }); // read-only intake / market / provider files / paper readiness
  // The admin route exists ONLY when a separate, long admin token is configured (it can only flip the audited paper-trading switch).
  const adminKey = process.env["TWINS_ADMIN_API_KEY"];
  if (adminKey !== undefined && adminKey !== "" && adminKey.length >= 32 && adminKey !== apiKey) {
    registerAdminRoutes(app, { db: platformDb, adminAuthorized: (header) => { if (!header) return false; const [scheme, token] = header.split(" "); return scheme?.toLowerCase() === "bearer" && !!token && constantTimeCompare(token, adminKey); } });
  }
  registerPaperRoutes(app, { db: platformDb, authorized: checkBearerToken }); // paper trading: bearer-protected, READ-ONLY (simulation; no order route exists)
  { // D49: OpenRouter is the ONLY AI gateway (direct OpenAI / Anthropic adapters retired). D50: TWINS owns the AI budget; no provider-side key limit is requested.
    // Stage 10.1: the Integration Control Plane (session-protected, owner-scoped, write-only credentials). Without a key ring (TWINS_SECRET_KEYS / TWINS_SECRET_ACTIVE_KEY) credentials cannot be stored: the API still starts and says so.
    const catalogue = buildCatalogue(process.env, [createKiteAdapter(), createDhanAdapter(), createApifyAdapter(), createNewsFeedAdapter(), createTelegramAdapter(), createFredAdapter(), createAiAdapter("openrouter"), createUpstoxAdapter(), createUpstoxAnalyticsAdapter() /* 0116: the Upstox Analytics Token, read-only market data valid one year */, createDhanDataAdapter() /* 0116: Dhan's Data API, read-only market data; a 24-hour token the schedule renews */, createWhatsAppAdapter(), createWebCrawlerAdapter(), createTelegramSignalsAdapter()]), cipher = new EnvelopeCipher(loadKeyRing(process.env));
    const newsService = new NewsSourceService({ db: db as never, cipher, webRulesApproved: async (u, id) => (await usableRuleVersion(db as never, u, id)) !== null }); // 0080: approved AND written for the website the connection points at now
    // Migration 0108 (gaps B-18, I-8, I-9): the two schedules below run OUTSIDE any request. Under the deployed roles the API role cannot bind a user without a session (F5), so they run on their
    // OWN pool (feedScheduleDb, feed-schedule-role.sql) and bind ONLY the owners the deployment allow-listed for them (runWithSchedulePrincipal). Before 0108 they used the API pool and every tick was
    // refused (42501). On the main pool (local development, tests passing `db`) they keep the earlier binding, which only an owner connection can use.
    const scheduleBound = <T>(purpose: SchedulePurpose, fn: () => Promise<T>): Promise<T> => (feedScheduleDb && feedScheduleDb !== db ? runWithSchedulePrincipal(purpose, fn) : fn());
    const scheduleDbOrNull = feedScheduleDb;
    const scheduleNotStarted = (event: string): void => {
      app.log.warn({ event, reason: "no_feed_schedule_pool" }, event); // the switch is on but the deployment gave the schedule no pool: say so loudly instead of failing every tick
      try { alerterFromEnv(process.env, "api").alert({ event, severity: "WARNING", code: "FEED_SCHEDULE_NOT_STARTED", summary: "A TWINS schedule is switched on but cannot start: TWINS_FEED_SCHEDULE_DATABASE_URL is not configured (migration 0108, feed-schedule-role.sql).", details: { event } }); } catch { /* the warning above stands */ }
    };
    const scheduleNews = scheduleDbOrNull && scheduleDbOrNull !== db ? new NewsSourceService({ db: scheduleDbOrNull as never, cipher, webRulesApproved: async (u, id) => (await usableRuleVersion(scheduleDbOrNull as never, u, id)) !== null }) : newsService;
    { // NW-02 (Phase C): scheduled RSS/Atom collection through the same lifecycle; OFF unless TWINS_NEWS_FEED_SCHEDULE=on AND owners are named (./news/feedSchedule.ts)
      const feedCfg = loadFeedScheduleConfig(process.env);
      if (feedCfg.enabled && !scheduleDbOrNull) scheduleNotStarted("news.feed_schedule.not_started");
      else {
        const sdb = scheduleDbOrNull ?? db, newsAlerter = alerterFromEnv(process.env, "api");
        // T4 (news-auto-enable-v1): an approved, never-enabled feed connection is turned on by the schedule through the Hub's own enable path (licence gate, passing test, audit); on by default
        const autoEnableOn = loadNewsAutoEnable(process.env), autoTests: AutoTestMemory = new Map();
        const newsIntegrations = new IntegrationService({ db: sdb, catalogue, cipher, enableGuard: scheduleNews.enableGuard, afterConfigure: scheduleNews.afterConfigure, testGuard: createWebTestGuard(sdb), connectGuard: async () => "SCHEDULE_CANNOT_CONNECT" });
        const stopFeeds = startFeedSchedule(feedCfg, {
          listInstances: (owner) => scheduleBound("NEWS_FEED", () => listIntegrationInstances(sdb as never, owner)), listRuns: (owner, id) => scheduleBound("NEWS_FEED", () => listCollectionRuns(sdb as never, owner, id, 10)),
          collect: (owner, id, key) => scheduleBound("NEWS_FEED", () => scheduleNews.collect(owner, id, { idempotencyKey: key, trigger: "SCHEDULE" })),
          safety: async () => (await evaluateSafety("intake", "api.news_feed_schedule"))?.reason ?? null,
          ...(autoEnableOn ? { autoEnable: (owner: string, id: string) => scheduleBound("NEWS_FEED", () => autoEnableAfterApproval({
            facts: (o, i) => scheduleNews.autoEnableFacts(o, i),
            test: async (o, i) => (await newsIntegrations.test(o, i)).result.ok,
            enable: async (o, i) => { await newsIntegrations.enable(o, i, { actor: "system:news-feed-schedule", reason: "enabled_automatically_after_licence_approval" }); },
          }, owner, id, autoTests)) } : {}),
          alert: (a) => newsAlerter.alert({ event: a.event, severity: "WARNING", code: a.code, summary: a.summary, details: a.details }),
          log: (event, fields) => (event.endsWith("_failed") || event.endsWith("_failing") ? app.log.warn({ event, ...fields }, event) : app.log.info({ event, ...fields }, event)),
        });
        app.addHook("onClose", async () => { stopFeeds(); });
      }
    }
    // The provider callback receiver (local installations): the ONE address a broker sign-in returns to. A malformed setting stops start-up; a port that cannot be bound does not (sign-in is then refused, with the reason, until it can).
    const callbackConfig = loadCallbackConfig(process.env);
    const callbackReceiver = callbackConfig ? createCallbackReceiver(callbackConfig, { info: (event, fields) => app.log.info({ event, ...fields }, event), warn: (event, fields) => app.log.warn({ event, ...fields }, event) }) : null;
    if (callbackReceiver) { await callbackReceiver.start(); app.addHook("onClose", async () => { await callbackReceiver.close(); }); }
    // Stage 10.6 + D49: THE central AI router (one OpenRouter connection, owner-approved models, policy budgets, advisory output only; no access to execution, risk or decisions).
    const aiService = new AiService({ db: db as never, cipher });
    // Phase 2.1 (0081): a website is never contacted by a connection test before its terms are eligible (./web/fetchEligibility.ts)
    const webTestGuard = createWebTestGuard(db);
    const integrations = new IntegrationService({ db, catalogue, cipher, enableGuard: newsService.enableGuard, afterConfigure: newsService.afterConfigure, testGuard: webTestGuard, connectGuard: async (u, m, id) => (await aiService.gateway.connectGuard(u, m, id)) ?? (await traderBotConnectGuard(db, u, m.id, id)), ...(callbackReceiver && callbackConfig ? { loginCallback: { url: callbackConfig.url, ready: () => callbackReceiver.ready() } } : {}) });
    // Phase 10 step 44 (0102): the trader Telegram bot runs while the platform owner's "Telegram signals bot" hub connection is enabled; its token is opened here like every hub credential.
    // A button press goes through the same inbox redemption and approval service as the app, then the same paper execution request. The token is never logged.
    // Phase C SE-13 (migration 0106): the bot runs on its OWN pool and role (traderBotDb, trader-bot-role.sql), the only one holding the Telegram-link doors; its button presses go through user
    // operations built over that pool. Without that pool (outside local development) the bot stays OFF: the API role can no longer bind a trader through a link.
    if (process.env["TWINS_TRADER_BOT"] !== "off" && !traderBotDb) app.log.warn({ event: "trader_bot.not_started", reason: "no_trader_bot_pool" }, "trader_bot.not_started");
    if (process.env["TWINS_TRADER_BOT"] !== "off" && traderBotDb) {
      const botOps = traderBotDb === db ? userOps : buildUserOps(traderBotDb);
      const bot = superviseTraderBot({ db: traderBotDb as never, ops: { redeemLink: (u, o) => botOps.redeemLink(u, o), execute: (u, o) => botOps.execute(u, o) }, log: (event, fields) => app.log.info({ event, ...fields }),
        source: () => traderBotSource(traderBotDb as never),
        // step 45 (0105): the bot has no session and may not name a user (F5), so the sealed token of THE bot connection is read through its own definer door, and opened here
        openToken: async (src) => { const env = await traderBotCredential(traderBotDb as never); if (!env || env.instanceId !== src.instanceId || env.userId !== src.userId || env.version !== src.version) throw new Error("token_unreadable"); return String(cipher.open(env.envelope, secretAad({ userId: src.userId, instanceId: src.instanceId, version: env.version, providerId: "telegram-signals" }))["bot_token"] ?? ""); } });
      app.addHook("onClose", async () => { await bot.stop(); });
    }
    // 0116: the refresh buttons follow the feed owner's chosen market-data source (Kite by default, Upstox or Dhan); read as the caller under row-level security
    const ownerFeedCfg = { scope: marketFeed, dir: process.env["TWINS_OWNER_FEED_DIR"] || null, sourceChoice: async (u: string) => (await getMarketDataSourceChoice(db as never, u)).source };
    registerIntegrationRoutes(app, { auth: authService, catalogue, cipher, service: integrations, ownerFeed: ownerFeedCfg });
    { // The owner feed on schedule during market hours + the daily Kite sign-in reminder (./integrations/ownerFeedSchedule.ts); OFF unless TWINS_OWNER_FEED_SCHEDULE=on and a feed owner is set
      const schedCfg = loadOwnerFeedScheduleConfig(process.env);
      if (schedCfg.enabled && marketFeed.mode === "OWNER_ONLY" && !scheduleDbOrNull) scheduleNotStarted("owner_feed.schedule.not_started");
      else if (schedCfg.enabled && marketFeed.mode === "OWNER_ONLY") {
        const alerter = alerterFromEnv(process.env, "api"), sdb = scheduleDbOrNull ?? db;
        // the schedule's own service over its own pool: the same catalogue, key ring and guards, bound only through the schedule allow-list; it never creates or reconnects a connection
        const scheduleIntegrations = sdb === db ? integrations : new IntegrationService({ db: sdb, catalogue, cipher, enableGuard: scheduleNews.enableGuard, afterConfigure: scheduleNews.afterConfigure, testGuard: createWebTestGuard(sdb), connectGuard: async () => "SCHEDULE_CANNOT_CONNECT" });
        const asOwnerFeed = <T>(fn: () => Promise<T>): Promise<T> => scheduleBound("OWNER_FEED", fn);
        // 0116: the schedule reads the source choice over ITS OWN pool, inside the owner binding (the main pool cannot bind a user without a session)
        const scheduleFeedCfg = { ...ownerFeedCfg, sourceChoice: async (u: string) => (await getMarketDataSourceChoice(sdb as never, u)).source };
        const stopOwnerFeed = startOwnerFeedSchedule(schedCfg, {
          owner: marketFeed.ownerUserId, calendar: loadExchangeCalendar(process.env), publicOrigin: process.env["TWINS_PUBLIC_ORIGIN"]?.startsWith("https://") ? process.env["TWINS_PUBLIC_ORIGIN"] : null,
          listInstances: (owner) => asOwnerFeed(() => listIntegrationInstances(sdb as never, owner)),
          refreshPrices: (owner, id) => asOwnerFeed(() => runMarketFeedRefresh(scheduleIntegrations, scheduleFeedCfg, owner, id)),
          refreshOptions: (owner, id) => asOwnerFeed(() => runOptionDataRefresh(scheduleIntegrations, scheduleFeedCfg, owner, id)),
          sourceChoice: async (owner) => (await asOwnerFeed(() => getMarketDataSourceChoice(sdb as never, owner))).source,
          // 0116 (Dhan): the schedule renews the owner's 24-hour Dhan token through Dhan's own RenewToken call, as the feed owner, over its own pool; the answer carries no credential
          renewCredential: async (owner, id) => { const r = await asOwnerFeed(() => scheduleIntegrations.renewCredential(owner, id)); return { ok: r.ok, errorCode: r.errorCode, expiresAt: r.expiresAt }; },
          verify: async (owner, id) => (await asOwnerFeed(() => scheduleIntegrations.test(owner, id))).result.ok,
          remind: (summary, reason) => alerter.alert({ event: "market_feed.signin_required", severity: "WARNING", code: "KITE_SIGNIN_REQUIRED", summary, details: { reason } }),
          // T4 (kite-session-v1): the evening "your session ends at 06:00 IST" notice, with the one-click sign-in link
          notice: (summary, reason) => alerter.alert({ event: "market_feed.session_ending", severity: "WARNING", code: "KITE_SESSION_ENDS_0600_IST", summary, details: { reason } }),
          // T4 (gap I-4): once-a-day notices are recorded on the owner's Kite connection (an integration event), so a restart never sends one twice
          noticeSent: async (owner, id, key) => (await asOwnerFeed(() => listIntegrationEvents(sdb as never, owner, id, 50))).some((e) => e.kind === "SIGN_IN_NOTICE_SENT" && e.detail["key"] === key),
          recordNotice: (owner, id, key) => asOwnerFeed(() => addIntegrationEvent(sdb as never, owner, id, { kind: "SIGN_IN_NOTICE_SENT", dimension: "AUTH", detail: { key, reason: "owner_feed_schedule_notice", evidence: "alert:market_feed" }, actor: "system:owner-feed-schedule" })),
          alert: (a) => alerter.alert({ event: a.event, severity: "WARNING", code: a.code, summary: a.summary, details: a.details }),
          log: (event, fields) => (event.endsWith("_failed") || event.endsWith("_failing") ? app.log.warn({ event, ...fields }, event) : app.log.info({ event, ...fields }, event)),
        });
        app.addHook("onClose", async () => { stopOwnerFeed(); });
      } else app.log.info({ event: "owner_feed.schedule.disabled", reason: schedCfg.enabled ? "no_feed_owner" : "switch_off" }, "owner_feed.schedule.disabled");
    }
    registerNewsSourceRoutes(app, { auth: authService, service: newsService, integrations });
    // Web Intelligence (Crawlee, 20 Nov 2026): rules, previews, versions, crawl jobs (queued for the worker), holds and monitoring. Administrators only. The queue is optional: without Redis the job rows are durable and the worker's loop queues them.
    const webBull = ownedRedis ? new Queue("web_crawl_queue", { connection: ownedRedis }) : null;
    if (webBull) app.addHook("onClose", async () => { await webBull.close().catch(() => undefined); });
    // Step 45: this long-lived queue had no `error` listener, so BullMQ printed every Redis reconnect error itself; same safe, throttled line as the intake queue's
    if (webBull) webBull.on("error", throttledErrorLogger((f) => structuredLog.warn("api.redis.error", { queue: "web_crawl_queue", ...f })));
    const webService = new WebIntelService({ db: db as never, queue: webBull as unknown as WebQueue | null });
    registerWebIntelRoutes(app, { auth: authService, service: webService, news: newsService });
    // ADR-030: Telegram signal and news channels (registry managed here, carried out by the capture client) and the shared source monitoring. Administrators only.
    registerTelegramChannelRoutes(app, { auth: authService, service: createTelegramChannelService(db as never) });
    // 5 Dec 2026: signal history (archive import, decode + evaluate, performance, learned rules). Administrators only; the feed owner lends their read-only Kite for index bars.
    registerSignalHistoryRoutes(app, { auth: authService, db: db as never, defaultMarket: readEnv("TELEGRAM_SIGNAL_EXCHANGE") ?? "NSE",
      marketBars: kiteMarketBarsResolver({ scope: marketFeed, listInstances: (u) => listIntegrationInstances(db as never, u), feedSource: (u, id) => integrations.feedSource(u, id) }) });
    // Stage 10.5: Telegram webhook connections and FRED. The webhook hands verified, approved-chat updates to the SAME intake service/outbox/worker as the platform bot (no second pipeline).
    const exchange = readEnv("TELEGRAM_SIGNAL_EXCHANGE") ?? "NSE", instrumentType = readEnv("TELEGRAM_SIGNAL_INSTRUMENT_TYPE") ?? "equity";
    const telegramService = new TelegramConnectionService({ db: db as never, cipher, intake: {
      normalize: (u) => normalizeRawUpdate(u), chatOf: (u) => { const c = describeUpdateChat(u); return c === null ? null : { chatId: c.chatId === null ? null : String(c.chatId) }; },
      paused: async () => (await evaluateSafety("intake", "api.webhook.telegram.connection")) !== null,
      submit: async (n, ctx) => { const normalized = n as ReturnType<typeof normalizeRawUpdate> & object; const correlationId = newCorrelationId(); const r = await intakeService.submit(buildMessageOutboxInput({ intakeSource: "bot_webhook", normalized, correlationId, receivedAt: ctx.receivedAt, payload: { jobType: "telegram_messages", providerName: "telegram-bot-webhook", correlation: { correlationId, requestId: ctx.connectionId, receivedAt: ctx.receivedAt.toISOString() }, telegram: { params: { channelIdentifier: normalized.channelIdentifier }, normalizedMessage: normalized, exchange, instrumentType } } }), Date.now() + enqueueTimeoutMs, structuredLog); return { outcome: r.outcome }; } } });
    integrations.attachHooks({ beforeDisconnect: telegramService.beforeDisconnect });
    const fredService = new FredService({ db: db as never, cipher });
    registerProviderPanelRoutes(app, { auth: authService, telegram: telegramService, fred: fredService });
    registerTelegramWebhookRoute(app, { telegram: telegramService });
    // D49: the TWINS agents that use the router. Research explanations read the stored package exactly as the research route would serve it to this user (same market-data licence gate).
    const researchOpsForAi = buildResearchOps(db), feedGate = marketFeedGate(marketFeed);
    const aiAgents = new AgentService({ ai: aiService, db: db as never, researchPackage: async (userId, id) => { try { feedGate(userId); } catch { return null; } const p = await researchOpsForAi.byId(id); return p ? p.agentResults : null; } });
    registerAiRoutes(app, { auth: authService, ai: aiService, agents: aiAgents });
    // Stage 10.7: Integration Expert agents (advisory; read-only typed tools; reasoning only through the Stage 10.6 router).
    registerExpertRoutes(app, { auth: authService, experts: new ExpertService({ db: db as never, catalogue, ai: aiService, platformStatus: () => buildProviderStatus({ env: process.env, snapshotDir: process.env["TWINS_AGENT_SNAPSHOT_DIR"] ?? "data/agent-snapshots", providersDir: process.env["TWINS_PROVIDERS_DIR"] ?? "/var/lib/twins-providers" }) }) });
    // Stage 10.8: open-source marketplace. The API validates and queues typed jobs only; the separate marketplace runner (scripts/ops/marketplace-runner.ts) is the only holder of container-runtime access.
    registerMarketplaceRoutes(app, { auth: authService, marketplace: new MarketplaceService({ db: db as never }) });
    // R5: quantitative research (datasets, research strategies, backtest configurations and runs). The API validates and QUEUES; the worker executes. Research only: nothing here reaches execution.
    // R5 (continued): the validation policy and the opportunity gate are read strictly from the environment (a typo refuses to start). No candle source is wired: provider import stays DISABLED until external market-data calls are explicitly authorised.
    registerQuantRoutes(app, { auth: authService, quant: quantApiFromDb(db, { policy: loadValidationPolicy(), gate: loadGateConfig() }) });
  }
  registerProviderStatusRoutes(app, { auth: authService, status: () => buildProviderStatus({ env: process.env, snapshotDir: process.env["TWINS_AGENT_SNAPSHOT_DIR"] ?? "data/agent-snapshots", providersDir: process.env["TWINS_PROVIDERS_DIR"] ?? "/var/lib/twins-providers",
    telegramLastMessageAt: async () => { const r = await db.execute(sql`select max(received_at) as last_at from telegram_messages where capture_method = 'bot_webhook'`); const v = (r.rows[0] as { last_at: Date | string | null } | undefined)?.last_at; return v ? new Date(v).toISOString() : null; }, telegramCaptureLastMessageAt: async () => { const r = await db.execute(sql`select max(received_at) as last_at from telegram_messages where capture_method in ('api_live', 'api_history')`); const v = (r.rows[0] as { last_at: Date | string | null } | undefined)?.last_at; return v ? new Date(v).toISOString() : null; } }) }); // Stage 10: session-protected, read-only provider status (shared data)
  registerIntelligenceRoutes(app, { db: platformDb, authorized: checkBearerToken }); // Stage 4 / Task 5: bearer-protected, read-only source intelligence API

  app.get("/health", async () => ({
    status: "ok",
    service: "api",
    appEnv: config.appEnv,
    tradingMode: config.tradingMode,
    liveTradingEnabled: config.liveTradingEnabled,
  }));
  // Phase C: READINESS (database, Redis, migrations at this code's head), unauthenticated and detail-free; /health above stays a pure liveness probe (see ./readiness.ts)
  registerReadinessRoute(app, {
    pingDatabase: async () => { await db.execute(sql`select 1`); },
    pingRedis: ownedRedis ? async () => { await ownedRedis.ping(); } : undefined,
    appliedMigrations: async () => { const r = await db.execute(sql`select (select count(*)::int from drizzle.__drizzle_migrations) as n, (select hash from drizzle.__drizzle_migrations order by id desc limit 1) as h`); const row = r.rows[0] as { n: number | string; h: string | null } | undefined; return { count: Number(row?.n ?? -1), lastHash: row?.h ?? null }; },
    head: migrationHead(),
    log: (event, fields) => app.log.warn({ event, ...fields }),
  });

  // ── Operational status (authenticated: the unauthenticated /health above stays minimal) ──
  const startedAt = new Date();
  const platformStatus = () => buildStatus({
    now: () => new Date(),
    startedAt,
    statusDir: readEnv("TWINS_STATUS_DIR"),
    pingDatabase: async () => { await db.execute(sql`select 1`); },
    pingRedis: ownedRedis ? async () => { await ownedRedis.ping(); } : undefined,
    readSafety: () => currentRuntimeState().snapshot(),
    outboxCounts: async () => {
      const rows = await db.select({ status: schema.telegramIntakeOutbox.status, n: sql<number>`count(*)::int` }).from(schema.telegramIntakeOutbox).groupBy(schema.telegramIntakeOutbox.status);
      return Object.fromEntries(rows.map((r) => [r.status, Number(r.n)]));
    },
  });
  app.get("/health/status", async (request, reply) => {
    if (!checkBearerToken(request.headers.authorization)) return reply.code(401).send({ error: "Unauthorized" });
    return platformStatus();
  });
  // Stage 09.5: the same status, but for an ADMIN SESSION (no shared service key leaves the server), plus a read-only user list. Registered after the status helper exists.
  registerAuthRoutes(app, { auth: authService, admin: { listUsers: (adminId) => listUsersForAdmin(db, adminId), status: platformStatus, notifications: async (limit) => ({ ...(await collectNotifications(platformDb, limit)), note: "System events from audited tables; not the Telegram alert history." }), observability: async () => ({ asOf: new Date().toISOString(), queues: await queueHealth(ownedRedis), mail: mailStatusView(mailDelivery?.status() ?? null, mailer) }), audit: async (limit, adminId) => ({ ...(await auditTrail(db, limit, adminId)), verification: readAuditVerification(process.env["TWINS_STATUS_DIR"] ? `${process.env["TWINS_STATUS_DIR"]}/audit-verify.json` : undefined, new Date()) }), dataSources: () => dataSources(db), dataQuality: async () => { const at = new Date(), cal = loadExchangeCalendar(); /* step 45 (GR-01): provider reconciliation over STORED observations (read-only, no provider call); an unreadable store is NOT_AVAILABLE, never a pass */ return feedQualityView(process.env["TWINS_OWNER_FEED_DIR"] || null, at, cal, await storedProviderReconciliation(db, { now: at, calendar: cal }).catch(() => storedReconciliationUnreadable(at))); }} });
  // R3: the Operations Centre API (ADMIN session only) and the Prometheus text endpoint (shared service key only; no secret, URL, body or user id is in any metric)
  registerOpsRoutes(app, { auth: authService, db, redis: ownedRedis, rateLimitRedis: () => rateLimitRedis, statusDir: readEnv("TWINS_STATUS_DIR"),
    hostDisk: hostDiskReader(loadHostDiskConfig(process.env)), // step 45: free disk space of the host (host-disk-policy-v1); an invalid threshold stops the start
    pools: () => [{ label: "runtime", db }, ...(authDb !== db ? [{ label: "auth", db: authDb }] : []), ...(platformDb !== db ? [{ label: "platform", db: platformDb }] : []), ...(traderBotDb && traderBotDb !== db ? [{ label: "trader_bot", db: traderBotDb }] : []), ...(feedScheduleDb && feedScheduleDb !== db ? [{ label: "feed_schedule", db: feedScheduleDb }] : [])] });
  // Phase 9 step 32 (TG-10): the human-labelled accuracy check of the message-typing rules (ADMIN session only)
  registerMessageLabelRoutes(app, { auth: authService, db });
  registerEmergencyPolicyRoutes(app, { auth: authService, db }); // Phase 9 step 37 (EX-12): the owner's emergency-position policy
  registerManagementPolicyRoutes(app, { auth: authService, db }); // Phase 9 step 38 (EX-06, RE-06): the owner's management policy
  registerAutoReleaseRoutes(app, { auth: authService, db }); // Phase 10 step 42: the administrator's auto-release rule at the review gate
  registerTradingModeRoutes(app, { auth: authService, store: tradingModeStore(db), liveFacts: liveGateFactsFor(buildLiveTradingService(db)) }); // 0107: the trader's Paper / Live mode selection; LIVE is always refused (locked) and audit-logged
  registerBrokerRoutes(app, { auth: authService, live: buildLiveTradingService(db) }); // owner decision 5 Dec 2026: per-trader broker connections and live trading (trader-only; live behind the live master switch, off by default)
  app.get("/metrics", async (request, reply) => {
    if (!checkBearerToken(request.headers.authorization)) return reply.code(401).send({ error: "Unauthorized" });
    return reply.header("content-type", "text/plain; version=0.0.4").header("cache-control", "no-store").send(apiMetrics().registry.renderPrometheus());
  });

  // ── Internal User API capture endpoint (absent unless TWINS_CAPTURE_INGEST_TOKEN is set; never routed publicly) ──
  if (captureToken !== undefined) {
    registerInternalIngest(app, {
      token: captureToken,
      // ADR-030: the allowlist OR an ACTIVE registry channel. An injected policy (tests, custom deployments) is used exactly as given.
      policy: options.telegramIntakePolicy ? intakePolicy : createRegistryIntakePolicy(db as never, intakePolicy, { onError: () => structuredLog.warn("capture.ingest.registry_unavailable", {}) }),
      log: structuredLog,
      intake: intakeService,
      exchange: readEnv("TELEGRAM_SIGNAL_EXCHANGE") ?? "NSE",
      instrumentType: readEnv("TELEGRAM_SIGNAL_INSTRUMENT_TYPE") ?? "equity",
      caps: captureCaps,
      requestBudgetMs: Math.min(30_000, enqueueTimeoutMs * 5),
    });
    registerInternalCapture(app, { token: captureToken, db: db as never, log: structuredLog, defaultMarket: readEnv("TELEGRAM_SIGNAL_EXCHANGE") ?? "NSE", ...(readEnv("TWINS_CAPTURE_MAX_ARCHIVE_PER_DAY") ? { archivePerDay: Math.max(1, Math.min(Number(readEnv("TWINS_CAPTURE_MAX_ARCHIVE_PER_DAY")) || 200_000, 1_000_000)) } : {}) }); // ADR-030: the capture client's control channel (same token)
  }

  // ── Telegram Bot API webhook receiver ──────────────────────────────────────
  const isWebhookAuthorized = (request: FastifyRequest): boolean => {
    const sentSecret = request.headers["x-telegram-bot-api-secret-token"];
    return typeof sentSecret === "string" && constantTimeCompare(sentSecret, webhookSecret);
  };
  const rejectWebhook = (request: FastifyRequest, reply: FastifyReply) => {
    // Unauthenticated callers never influence correlation: nothing from the request is trusted here.
    structuredLog.warn("webhook.intake.rejected", {
      requestId: request.id,
      correlationId: newCorrelationId(),
      reason: "invalid_secret",
      statusCode: 403,
    });
    return reply.code(403).send({ error: "Forbidden" });
  };

  /**
   * POST /webhooks/telegram
   *
   * Expects the Telegram Bot API to POST JSON Update objects to this endpoint.
   * Validates the shared secret header using constant-time comparison, enqueues
   * a `telegram_messages` job, and returns 202.
   *
   * Security (spec section 27, audit SEC-01 & SEC-02):
   * - Fail-closed secret verification in an `onRequest` hook: it runs BEFORE the body is read or
   *   parsed, so unauthenticated requests get 403 whatever their body contains (and are not
   *   body-parsed, size-checked or logged). The handler repeats the check as defence in depth.
   * - Authenticated request bodies are limited to 1MB.
   */
  app.post(
    "/webhooks/telegram",
    {
      bodyLimit: 1024 * 1024,
      onRequest: async (request, reply) => {
        if (!isWebhookAuthorized(request)) return rejectWebhook(request, reply);
        return undefined;
      },
      schema: {
        body: {
          type: "object",
          required: ["update_id"],
          properties: {
            update_id: { type: "number" },
          },
        },
      },
    },
    async (request, reply) => {
      const requestId = request.id;
      // Defence in depth: the onRequest hook above already rejected unauthenticated requests.
      if (!isWebhookAuthorized(request)) return rejectWebhook(request, reply);

      // Runtime safety boundary (Stage 1 / Task 2): while intake is disabled, the kill switch is active or the state is unreadable nothing is
      // enqueued. 503 + Retry-After makes Telegram redeliver the update later, so nothing is lost by pausing.
      const intakeRefusal = await evaluateSafety("intake", "api.webhook.telegram");
      if (intakeRefusal) return replyIntakePaused(reply, structuredLog, intakeRefusal);

      // Authenticated. An externally supplied correlation id is UNTRUSTED: it is used only if it
      // is a short token of safe characters; otherwise an internal id is generated.
      const supplied = acceptCorrelationId(request.headers["x-correlation-id"]);
      const correlationId = supplied ?? newCorrelationId();
      const log = structuredLog.child({
        requestId,
        correlationId,
        correlationSource: supplied ? "client-supplied" : "generated",
      });

      // Exchange for which the signal's symbols are interpreted.
      // Configurable via env; defaults to NSE (India equities, spec section 12).
      // Approved-chat gate: runs after the secret check and BEFORE normalization or any enqueue. The chat is taken from
      // the very message the normalizer would ingest (selectUpdateMessage), so approval and ingestion cannot diverge.
      // An update with no ingestible message passes through (it is acknowledged as ignored and enqueues nothing).
      const chat = describeUpdateChat(request.body);
      if (chat !== null && !intakePolicy.isChatApproved(chat.chatId)) {
        // Minimal metadata only: never the text, the sender, the secret or the raw update. The chat id (a number) is
        // logged so the owner can discover which id to approve. 200 so Telegram does not retry; the body is generic.
        log.warn("webhook.intake.chat_rejected", {
          reason: chat.chatId === null ? "chat_id_unusable" : "chat_not_approved",
          updateKind: chat.kind,
          chatType: chat.chatType,
          chatId: chat.chatId,
          approvedChats: intakePolicy.approvedChatCount,
          statusCode: 200,
        });
        return reply.code(200).send({ status: "ignored", reason: "not accepted" });
      }

      const exchange = readEnv("TELEGRAM_SIGNAL_EXCHANGE") ?? "NSE";
      const instrumentType =
        readEnv("TELEGRAM_SIGNAL_INSTRUMENT_TYPE") ?? "equity";

      let normalized;
      try {
        normalized = normalizeRawUpdate(request.body);
      } catch (err) {
        if (err instanceof ProviderDataError) {
          log.warn("webhook.intake.invalid", { ...describeErrorSafely(err), statusCode: 400 });
          return reply.code(400).send({ error: err.message });
        }
        log.error("webhook.intake.failed", { ...describeErrorSafely(err) });
        throw err;
      }

      // Non-text updates (stickers, polls, etc.) are accepted with 200; nothing to enqueue.
      if (normalized === null) {
        log.info("webhook.intake.ignored", { reason: "no_text_content", statusCode: 200 });
        return reply.code(200).send({ status: "ignored", reason: "no text content" });
      }

      // Business deduplication key (NOT the correlation id): one outbox row per message revision (channel + revision identity + type).
      const jobId = `tg-${normalized.channelIdentifier}-${normalized.externalMessageId}`;
      const receivedAt = new Date();
      const correlation = { correlationId, requestId, receivedAt: receivedAt.toISOString() };
      log.info("webhook.intake.accepted", {
        jobId,
        updateId: normalized.updateId,
        channelIdentifier: normalized.channelIdentifier,
        externalMessageId: normalized.externalMessageId,
        originMessageId: normalized.originMessageId,
      });

      // Durable acceptance: 202 is returned ONLY after the outbox row is committed in PostgreSQL. A database failure is a generic 503
      // (Telegram redelivers the update; nothing was accepted). A Redis failure after the durable write is NOT an error: the worker's
      // reconciler enqueues the row, so the update is acknowledged. The identity makes a redelivery an idempotent duplicate.
      const submitted = await intakeService.submit(
        buildMessageOutboxInput({
          intakeSource: "bot_webhook",
          normalized,
          correlationId,
          receivedAt,
          payload: {
            jobType: "telegram_messages",
            providerName: "telegram-bot-webhook",
            correlation,
            telegram: {
              params: { channelIdentifier: normalized.channelIdentifier },
              normalizedMessage: normalized,
              exchange,
              instrumentType,
            },
          },
        }),
        Date.now() + enqueueTimeoutMs,
        log,
      );
      log.info(submitted.outcome === "duplicate" ? "webhook.enqueue.deduplicated" : "webhook.enqueue.succeeded", { jobId, outboxId: submitted.outboxId, enqueued: submitted.enqueued, statusCode: 202 });

      return reply.code(202).send({ status: "accepted" });
    },
  );

  // ── Operator: get signal validation result ──────────────────────────────────
  /**
   * GET /signals/:id/validation
   *
   * Returns the most recent persisted signal_validations row for the given
   * signal ID, including outcome, theses, and evidence references.
   *
   * Protected by bearer token auth (TWINS_API_KEY).
   */
  app.get<{ Params: { id: string } }>(
    "/signals/:id/validation",
    async (request, reply) => {
      if (!checkBearerToken(request.headers.authorization)) {
        return reply.code(401).send({ error: "Unauthorized" });
      }

      const { id: signalId } = request.params;

      // Confirm the signal exists first to return 404 vs 200-with-empty.
      const [signal] = await platformDb
        .select()
        .from(schema.signals)
        .where(eq(schema.signals.id, signalId));

      if (!signal) {
        return reply.code(404).send({ error: `Signal not found: ${signalId}` });
      }

      // Return the most recent validation row (multiple may exist; each is immutable).
      const validations = await platformDb
        .select()
        .from(schema.signalValidations)
        .where(eq(schema.signalValidations.signalId, signalId));

      if (validations.length === 0) {
        return reply.code(202).send({
          status: "pending",
          signalId,
          message: "Signal has not yet been validated. Check back shortly.",
        });
      }

      // Most recent first.
      const sorted = [...validations].sort(
        (a, b) =>
          new Date(b.validatedAt).getTime() - new Date(a.validatedAt).getTime(),
      );

      const latest = sorted[0];
      if (!latest) return reply.code(202).send({ status: "pending", signalId, message: "Signal has not yet been validated. Check back shortly." });

      // Mandatory stop-loss (Stage 1 / Task 4): whether this verdict is approval-eligible comes from the stop-loss evidence, never from the outcome alone.
      const eligibility = await getValidationEligibility(platformDb, latest.id);

      return reply.code(200).send({
        signalId,
        validationId: latest.id,
        outcome: latest.outcome,
        approvalEligible: eligibility.approvalEligible,
        stopLoss: { result: eligibility.stopLossResult, reasonCode: eligibility.stopLossReasonCode, note: eligibility.note },
        decisionConfidence: Number(latest.decisionConfidence),
        confidenceLabel: latest.confidenceLabel,
        rationale: latest.rationale,
        sourceReliability: {
          level: latest.sourceReliability,
          reason: latest.sourceReliabilityReason,
        },
        bullThesis: latest.bullThesis,
        bearThesis: latest.bearThesis,
        counterThesis: latest.counterThesis,
        counterThesisSeverity: latest.counterThesisSeverity,
        validatedAt: latest.validatedAt,
        signalStatus: signal.status,
        allValidations: sorted.map((v) => ({
          id: v.id,
          outcome: v.outcome,
          validatedAt: v.validatedAt,
        })),
      });
    },
  );

  // ── Operator: unverified options claims recorded for a Telegram message ────────
  /**
   * GET /options-claims/:messageId[?parserVersion=...]
   *
   * `messageId` is the internal telegram_messages id. Returns EVERY recorded parser version for the message, each
   * explicitly labelled (never one chosen silently); `parserVersion` narrows to a single labelled version.
   * Records are UNVERIFIED options claims: not signals, not approvals, never an order (approvalPossible is false and
   * database-constrained). Protected by bearer token auth (TWINS_API_KEY).
   */
  app.get<{ Params: { messageId: string }; Querystring: { parserVersion?: string } }>(
    "/options-claims/:messageId",
    async (request, reply) => {
      if (!checkBearerToken(request.headers.authorization)) {
        return reply.code(401).send({ error: "Unauthorized" });
      }
      const { messageId } = request.params;
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(messageId)) {
        return reply.code(400).send({ error: "messageId must be a UUID" });
      }
      const wanted = request.query.parserVersion;
      const rows = await platformDb.select().from(schema.optionsClaims).where(eq(schema.optionsClaims.telegramMessageId, messageId));
      const claims = rows
        .filter((r) => wanted === undefined || r.parserVersion === wanted)
        .sort((a, b) => a.parserVersion.localeCompare(b.parserVersion))
        .map((r) => ({
          id: r.id,
          parserVersion: r.parserVersion,
          resultKind: r.resultKind,
          claim: r.claim,
          detail: r.detail,
          assessmentOutcome: r.assessmentOutcome,
          reasons: r.reasons,
          verification: r.verification,
          premium: r.premium,
          provenance: r.provenance,
          approvalPossible: false as const,
          createdAt: r.createdAt,
        }));
      if (claims.length === 0) return reply.code(404).send({ error: "No options claim recorded for this message" });
      return reply.code(200).send({
        messageId,
        versionCount: claims.length,
        selectedParserVersion: wanted ?? null,
        notice: "Unverified options claim records: not signals, not approvals. No order was or can be submitted from this record.",
        claims,
      });
    },
  );

  app.addHook("onClose", async () => {
    const errors: unknown[] = [];
    // Bounded: closing a queue/client whose Redis never became ready can wait forever, so give each close a
    // short grace period and then force the connection down (the API owns both and is shutting down).
    const grace = <T>(p: Promise<T>) => settleWithin(p, 2000);
    if (ownedQueue) {
      const r = await grace(ownedQueue.close());
      if (r.kind === "error") errors.push(r.error);
    }
    if (ownedRedis) {
      const r = await grace(ownedRedis.quit());
      if (r.kind !== "ok" || ownedRedis.status !== "end") ownedRedis.disconnect();
    }
    if (errors.length > 0) {
      throw new AggregateError(errors, "API resource cleanup failed");
    }
  });

  return app;
}

// ── Start if executed directly as entrypoint ─────────────────────────────────
const argv1 = process.argv[1];
const isDirectRun =
  process.env["NODE_ENV"] !== "test" &&
  !process.env["VITEST"] &&
  argv1 !== undefined &&
  import.meta.url === `file://${argv1}`;

if (isDirectRun) {
  enforceLiveTradingGuard("api"); // before any configuration or connection (buildApp enforces it again)
  // Runtime safety state for this process (Stage 1 / Task 2). The API reads it through the shared pool; unreadable state fails closed.
  const observedApi = observe("api");
  // Step 45: a rejection nobody handled that is a lost Redis / PostgreSQL connection is logged and survived (the 30 Nov and 1 Dec 2026 outages ended this process on one); any other
  // unhandled rejection still ends the process exactly as before (packages/shared/src/ops/outageGuard.ts).
  installOutageGuard({ service: "api", log: (event, fields) => observedApi.logger.warn(event, fields) });
  configureRuntimeState({ source: pgStateSource(getPool()), logger: observedApi.logger });
  void recordApiStart(observedApi.logger);
  // Role separation (Stage 1 / Task 3): outside local development the API must run as the least-privilege role (cannot update, delete or truncate
  // the audit tables, cannot alter them); otherwise it refuses to start (exit 82).
  if (loadConfig().appEnv !== "development") {
    await enforceRuntimeRoleSeparation("api", getPool());
    // R2 closure D-R2-1 / D-R2-4: the dedicated auth and platform pools must exist and every pool must hold exactly its boundary (exit 82 otherwise)
    await enforceApiRoleBoundaries({ runtime: getPool(), auth: rolePool("auth")?.pool ?? null, platform: rolePool("platform")?.pool ?? null, traderBot: rolePool("trader_bot")?.pool ?? null });
  }
  // P0 hardening (HB-03 / HB-04): same research-eligibility probe as the worker, run as the role that serves the approval routes (the platform role); fatal only when the check applies
  await runResearchProbe(rolePool("platform")?.db ?? getDb(), observedApi.logger);
  const port = Number(readEnv("PORT") ?? "4000");
  const server = await buildApp();
  // R3: the API's heartbeat (ops_process_heartbeats) with its request and pool figures; written by the runtime role, which may write only this table among the ops tables.
  // Started and hooked BEFORE listen(): Fastify refuses addHook on a listening instance (found on the real stack).
  const m = apiMetrics();
  const apiHeartbeat = startHeartbeat({ db: getDb(), component: "api", intervalMs: 15_000, version: readEnv("TWINS_BUILD") ?? readEnv("TWINS_IMAGE_TAG") ?? null, log: (event, fields) => observedApi.logger.warn(event, fields),
    collect: () => ({ http: { requests: m.http.requests.total(), errors5xx: m.http.requests.snapshot().series.filter((x) => x.labels["status_class"] === "5xx").reduce((a, x) => a + (x.value ?? 0), 0) },
      dbPools: Object.fromEntries([...m.pools].map(([k, p]) => [k, { total: p.totalCount, idle: p.idleCount, waiting: p.waitingCount }])) }) });
  server.addHook("onClose", async () => { await apiHeartbeat.stop("STOPPED"); });
  // HOST defaults to loopback (security review 2 Dec 2026, finding 13: a hand start must not expose the plain-HTTP API on the LAN); a container sets HOST=0.0.0.0 explicitly (staging compose).
  const host = readEnv("HOST") ?? "127.0.0.1";
  // D-1: SIGTERM/SIGINT close the server, which runs the onClose hooks above, so the heartbeat ends STOPPED instead of staying RUNNING for ever
  installGracefulShutdown({ close: () => server.close(), log: (event, fields) => observedApi.logger.info(event, fields) });
  await server.listen({ port, host });
}
