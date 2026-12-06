/**
 * TWINS scheduler — cron-driven market data ingestion (spec section 46/59).
 *
 * Periodically enqueues `market_bars` jobs for a configurable watchlist of
 * NSE/BSE symbols so the worker process keeps market context fresh. The
 * worker (services/worker) consumes these jobs and calls the Yahoo Finance
 * adapter.
 *
 * Configuration (all environment variables, no hard-coded values):
 *   MARKET_WATCHLIST          — comma-separated "SYMBOL:EXCHANGE" pairs
 *                               e.g. "RELIANCE:NSE,INFY:NSE,^NSEI:INDEX"
 *                               Defaults to the four most-traded NSE stocks
 *                               plus the NIFTY 50 index for development.
 *   MARKET_CRON_EXPRESSION    — standard 5-field cron (default: every day at
 *                               9:30 IST = 04:00 UTC "30 4 * * 1-5")
 *   MARKET_LOOKBACK_DAYS      — how many days of history to request each run
 *                               (default: 7, keeps context windows fresh
 *                               without redundant backfills)
 *   MARKET_DATA_PROVIDER      — provider name registered in the worker's
 *                               marketDataProviders registry (default: "yahoo-finance")
 *
 * Redis is used only as ephemeral queue transport (spec section 47);
 * authoritative state lives in PostgreSQL.
 */

import cron from "node-cron";
import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { enforceLiveTradingGuard, loadConfig } from "@twins/config";
import { YAHOO_PROVIDER_NAME } from "@twins/adapter-market";
import { configureRuntimeState, createPooledStateSource } from "@twins/runtime-state";
import { createBoundedDb, instanceIdFor, pruneOps, startHeartbeat } from "@twins/database";
import { enforceRuntimeRoleSeparation } from "@twins/audit-chain";
import { alertContextFromEnv, alerterFromEnv, senderFromEnv } from "@twins/alerting";
import { createStructuredLogger, FIXED_ZONES, loadChannelSilenceConfig, gibText, hostDiskReader, installOutageGuard, loadExchangeCalendar, loadHostDiskConfig, resolveSchedule, SCHEDULE_DEFINITIONS, throttledErrorLogger } from "@twins/shared";
import { breakerAlert, evaluateCircuitBreakers, expireStaleRiskDecisions, loadBreakerConfig, loadExpiryConfig, loadSizingConfig } from "@twins/risk";
import { loadOpportunityConfig } from "@twins/opportunity";
import { reconciliationFactsOf, storedProviderReconciliation } from "@twins/dataquality";
import { runScheduledJob, type ScheduledJobSpec } from "./scheduledJob.js";
import { DurableSchedules, opportunityJobId } from "./durable.js";
import { evaluateOpsAlertsOnce } from "./opsAlerts.js";
import { jobEnabled, providerJobsEnabled } from "./jobPolicy.js";

enforceLiveTradingGuard("scheduler");
const config = loadConfig();

console.log(
  `[scheduler] starting appEnv=${config.appEnv} tradingMode=${config.tradingMode} liveTradingEnabled=${config.liveTradingEnabled}`,
);

// ─── Role separation (risk-control hardening) ───────────────────────────────
// The scheduler writes to the database as the runtime role (risk housekeeping), so outside local development it must run as the least-privilege role or refuse to start (exit 82), exactly like the API and the worker.
// A short-lived single connection is used for the check; not run under NODE_ENV=test, where the vitest setup installs its own state.
if (process.env["NODE_ENV"] !== "test" && config.appEnv !== "development") {
  const roleCheckDb = createBoundedDb(config.databaseUrl, { max: 1, idleTimeoutMillis: 2000 });
  try { await enforceRuntimeRoleSeparation("scheduler", roleCheckDb.pool); } finally { await roleCheckDb.close().catch(() => undefined); }
}

// ─── Runtime safety state (Stage 1 / Task 2) ───────────────────────────────
// The scheduler reads the database-backed controls through its own small lazy pool; an unreadable state fails closed for every
// trade_state job (see ./scheduledJob.ts). Not configured under NODE_ENV=test, where the vitest setup installs an explicit test source.
const runtimeStatePool = process.env["NODE_ENV"] === "test" ? undefined : createPooledStateSource(config.databaseUrl);
if (runtimeStatePool) configureRuntimeState({ source: runtimeStatePool.source });

// ─── Watchlist parsing ──────────────────────────────────────────────────────

interface WatchlistEntry {
  symbol: string;
  exchange: string;
}

const DEFAULT_WATCHLIST = "RELIANCE:NSE,INFY:NSE,TCS:NSE,HDFCBANK:NSE,^NSEI:INDEX";

function parseWatchlist(raw: string | undefined): WatchlistEntry[] {
  const source = raw ?? DEFAULT_WATCHLIST;
  return source
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
    .map((entry) => {
      const colonIdx = entry.lastIndexOf(":");
      if (colonIdx === -1) {
        throw new Error(
          `MARKET_WATCHLIST entry "${entry}" is malformed. Expected "SYMBOL:EXCHANGE" e.g. "RELIANCE:NSE".`,
        );
      }
      return {
        symbol: entry.slice(0, colonIdx),
        exchange: entry.slice(colonIdx + 1),
      };
    });
}

// D-4: provider-free mode (TWINS_SCHEDULER_PROVIDER_JOBS=off) refuses a non-empty watchlist and leaves the default one unused (the job that reads it is disabled)
const providerJobs = providerJobsEnabled(process.env);
const watchlist = providerJobs ? parseWatchlist(process.env["MARKET_WATCHLIST"]) : [];
const lookbackDays = Number(process.env["MARKET_LOOKBACK_DAYS"] ?? "7");
const providerName = process.env["MARKET_DATA_PROVIDER"] ?? YAHOO_PROVIDER_NAME;
const cronExpression = process.env["MARKET_CRON_EXPRESSION"] ?? "0 4 * * 1-5";
const instrumentType = process.env["MARKET_INSTRUMENT_TYPE"] ?? "equity";

if (!cron.validate(cronExpression)) {
  throw new Error(`MARKET_CRON_EXPRESSION "${cronExpression}" is not a valid cron expression.`);
}

console.log(
  `[scheduler] watchlist: ${watchlist.map((w) => `${w.symbol}:${w.exchange}`).join(", ")}`,
);
console.log(providerJobs ? `[scheduler] schedule: "${cronExpression}" (provider: ${providerName}, lookback: ${lookbackDays}d)` : "[scheduler] market-bars schedule: DISABLED (provider-free mode)");

// ─── Queue ──────────────────────────────────────────────────────────────────

// Explicit ioredis client: BullMQ cannot lazily load ioredis under native ESM.
const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 3 });
const marketQueue = new Queue("market_queue", { connection: redis });
// Step 45: a Redis outage is logged (a safe code, at most one line per 10 s) while ioredis reconnects with its own back-off; it must never end the scheduler. Without a listener ioredis and BullMQ
// print every reconnect error themselves. An enqueue that fails is still that slot's recorded failure (./scheduledJob.ts).
const onRedisError = throttledErrorLogger((f) => console.warn(`[scheduler] scheduler.redis.error ${JSON.stringify(f)}`));
redis.on("error", onRedisError);
marketQueue.on("error", onRedisError);

// ─── R3: durable schedule history, catch-up, heartbeat ──────────────────────
// Every schedule is registered with the durable registry (./durable.ts): each fire CLAIMS its slot in ops_schedule_runs before running (one claimant per slot, even with two schedulers) and records its
// outcome; missed slots are found against the cron definition and handled by the schedule's catch-up policy (packages/shared/src/ops/schedules.ts). The time zone is explicit (TWINS_SCHEDULER_TIMEZONE,
// default UTC - the zone every default expression below is written in); only zones the missed-run evaluator handles exactly are accepted. Not active under NODE_ENV=test (no database there).
const schedulerTimezone = process.env["TWINS_SCHEDULER_TIMEZONE"] ?? "UTC";
if (FIXED_ZONES[schedulerTimezone] === undefined) throw new Error(`TWINS_SCHEDULER_TIMEZONE "${schedulerTimezone}" is not supported (use one of: ${Object.keys(FIXED_ZONES).join(", ")})`);
const schedLog = (event: string, fields: Record<string, unknown>): void => console.warn(`[scheduler] ${event} ${JSON.stringify(fields)}`);
// Step 45: an unhandled rejection that is a lost Redis / PostgreSQL connection is logged and survived; any other one still ends the process as before (packages/shared/src/ops/outageGuard.ts). Not under NODE_ENV=test.
if (process.env["NODE_ENV"] !== "test") installOutageGuard({ service: "scheduler", log: schedLog });
const opsDb = process.env["NODE_ENV"] === "test" ? undefined : createBoundedDb(config.databaseUrl, { max: 2, idleTimeoutMillis: 10_000 });
const schedulerInstanceId = instanceIdFor("scheduler");
const durable = new DurableSchedules({ db: opsDb?.db ?? null, instanceId: schedulerInstanceId, calendar: loadExchangeCalendar(), log: schedLog });

/** Registers one schedule (durable history + catch-up) and, when enabled, starts its cron. The callback goes through runScheduledJob (safety gate + slot claim). */
function schedule(id: string, job: ScheduledJobSpec, run: () => Promise<void>, enabled = true): string {
  const def = SCHEDULE_DEFINITIONS.find((d) => d.id === id);
  if (!def) throw new Error(`unknown schedule ${id}`);
  const published = resolveSchedule(def, process.env, schedulerTimezone, enabled);
  if (!cron.validate(published.cron)) throw new Error(`${def.envVar ?? id} "${published.cron}" is not a valid cron expression.`);
  durable.register({ published, job, run });
  if (enabled) {
    cron.schedule(published.cron, (ctx) => { void runScheduledJob(job, run, { log: schedLog, slot: durable.slot(id, ctx?.date) }).catch((err: unknown) => {
      console.error(`[scheduler] ${id} failed: ${err instanceof Error ? err.name : "Error"}`);
    }); }, { timezone: schedulerTimezone, name: id });
  }
  return published.cron;
}

// ─── Enqueue helpers ────────────────────────────────────────────────────────

/** Phase C (BE-15): the same counts as the outbox producers. The job id still deduplicates a day's fetch while the job is kept (the newest 1000). */
export const MARKET_JOB_RETENTION = { removeOnComplete: { count: 1000 }, removeOnFail: { count: 5000 } } as const;

async function enqueueMarketBarsForWatchlist(): Promise<void> {
  const now = new Date();
  const from = new Date(now.getTime() - lookbackDays * 24 * 60 * 60 * 1000);

  console.log(
    `[scheduler] enqueuing market_bars for ${watchlist.length} symbols (from=${from.toISOString()})`,
  );

  for (const entry of watchlist) {
    const jobId = `market-${entry.exchange}-${entry.symbol}-${now.toISOString().slice(0, 10)}`;
    await marketQueue.add(
      "market_bars",
      {
        jobType: "market_bars",
        providerName,
        market: {
          request: {
            instrument: { symbol: entry.symbol, exchange: entry.exchange },
            timeframe: "1d",
            from: from.toISOString(),
            to: now.toISOString(),
          },
          instrumentType,
          maxStalenessMs: 24 * 60 * 60 * 1000,
        },
      },
      {
        // Deduplicate: one fetch per symbol per calendar day.
        jobId,
        attempts: 3,
        backoff: { type: "exponential", delay: 2000 },
        // Phase C (BE-15, queue-retention-v1): bounded finished-job retention (Redis runs with noeviction, so unbounded history would end in OOM refusals)
        ...MARKET_JOB_RETENTION,
      },
    );
    console.log(`[scheduler] enqueued market_bars job jobId=${jobId}`);
  }
}

// ─── Cron schedule ──────────────────────────────────────────────────────────

schedule("market_bars_enqueue", { name: "market_bars_enqueue", effect: "market_data" }, enqueueMarketBarsForWatchlist, jobEnabled("market_bars_enqueue", process.env));
if (!providerJobs) console.log("[scheduler] provider-free mode (TWINS_SCHEDULER_PROVIDER_JOBS=off): market_bars_enqueue is DISABLED; no job leads to an outside provider call");

// ─── Risk housekeeping (Stage 3 / Task 4) ───────────────────────────────────
// Expires stale risk decisions (appends EXPIRED versions) and records / alerts the daily and weekly loss circuit breakers. Both only remove exposure or record
// state ("risk_housekeeping"), so they keep running under the kill switch. Not started under NODE_ENV=test.
//   TWINS_RISK_EXPIRY_CRON (default every minute)   TWINS_BREAKER_CRON (default every minute)
const riskDb = process.env["NODE_ENV"] === "test" ? undefined : createBoundedDb(config.databaseUrl, { max: 3, idleTimeoutMillis: 10_000 });
if (riskDb) {
  const riskLog = createStructuredLogger((r) => console.log(JSON.stringify(r)));
  // the breaker alerts are specified at INFO/WARNING/CRITICAL, so this alerter delivers INFO too (the destination is still the configured relay/webhook)
  const breakerAlerter = alerterFromEnv({ ...process.env, TWINS_ALERT_MIN_SEVERITY: "INFO" }, "scheduler", riskLog);
  const expiryConfig = loadExpiryConfig();
  const breakerConfig = loadBreakerConfig();
  const expiryCron = schedule("risk_decision_expiry", { name: "risk_decision_expiry", effect: "risk_housekeeping" }, async () => {
    const run = await expireStaleRiskDecisions(riskDb.db, { config: expiryConfig });
    if (run.examined > 0) riskLog.info("scheduler.risk_expiry.run", { examined: run.examined, expired: run.expired.length, alreadyExpired: run.alreadyExpired, skipped: run.skipped.length });
  });
  const breakerCron = schedule("circuit_breaker_evaluation", { name: "circuit_breaker_evaluation", effect: "risk_housekeeping" }, async () => {
    const capital = loadSizingConfig().availableCapital;
    if (capital === null) return; // nothing is sized without configured capital, so there is no loss limit to evaluate
    await evaluateCircuitBreakers(riskDb.db, { capital, breakers: breakerConfig, expiry: expiryConfig, onBreakerEvent: (e) => breakerAlerter.alert({ ...breakerAlert(e), dedupeKey: e.id }) });
    await breakerAlerter.flush();
  });
  console.log(`[scheduler] risk housekeeping: expiry "${expiryCron}", circuit breakers "${breakerCron}"`);
}

// ─── Independent Opportunity Engine (Stage 05) ──────────────────────────────
// Enqueues ONE cycle job per cron slot (scan -> revalidate -> research). OFF unless TWINS_OPPORTUNITY_ENABLED=true; the slot is the job id, so a double fire or a restart enqueues the same job once.
// Creates research candidates only ("research_intake": skipped under the kill switch or while intake is off). TWINS_OPPORTUNITY_CRON (default every 15 minutes, 03:45-10:00 UTC Mon-Fri = 09:15-15:30 IST).
const opportunityConfig = loadOpportunityConfig();
const opportunityQueue = opportunityConfig.enabled && process.env["NODE_ENV"] !== "test" ? new Queue("opportunity_queue", { connection: redis }) : null;
if (opportunityQueue) {
  opportunityQueue.on("error", onRedisError);
  // R3 FIX: the job id was `opportunity-<YYYY-MM-DDTHH:MMZ>`, which BullMQ 6 refuses ("Custom Id cannot contain :"): every enqueue failed. The id now drops the colons (opportunityJobId); the slot key in the
  // job data is unchanged. SKIP policy: a missed research slot is recorded MISSED and never run late (a stale scan has no value).
  const oppCron = schedule("opportunity_cycle_enqueue", { name: "opportunity_cycle_enqueue", effect: "research_intake" }, async () => {
    const at = new Date(Math.floor(Date.now() / 60_000) * 60_000); // minute resolution: the same fire is the same slot (SKIP policy: never run late, so "now" is the fired slot)
    const slot = at.toISOString().slice(0, 16) + "Z";
    await opportunityQueue.add("opportunity_cycle", { jobType: "opportunity_cycle", slotKey: slot }, { jobId: opportunityJobId(at), attempts: 3, backoff: { type: "exponential", delay: 5000 }, removeOnComplete: 500, removeOnFail: 500 });
  });
  console.log(`[scheduler] opportunity engine: "${oppCron}" (universe ${opportunityConfig.universe.length}, data source ${opportunityConfig.dataSource})`);
}

// ─── R3: operational alerts, retention, heartbeat, catch-up ─────────────────
// ops_alert_evaluation (default every minute) evaluates the operational alert rules and delivers new alerts through the configured sender (DELIVERED only on its confirmation); ops_retention_prune (default
// daily 21:17 UTC) prunes finished schedule runs and resolved alerts older than TWINS_OPS_RETENTION_DAYS (default 30). Expected processes: TWINS_OPS_EXPECTED_COMPONENTS (default api,worker,scheduler).
/** The queues the ops alert rule watches. Phase C (BE-19): web_crawl_queue was missing, so a stuck crawl queue raised nothing. */
export const OPS_ALERT_QUEUES = ["signal_queue", "market_queue", "opportunity_queue", "web_crawl_queue"] as const;
let heartbeat: ReturnType<typeof startHeartbeat> | null = null;
let catchUpTimer: ReturnType<typeof setInterval> | null = null;
if (opsDb) {
  const expected = (process.env["TWINS_OPS_EXPECTED_COMPONENTS"] ?? "api,worker,scheduler").split(",").map((x) => x.trim()).filter((x) => /^[a-z][a-z0-9_-]{1,40}$/.test(x));
  const retentionDays = Number(process.env["TWINS_OPS_RETENTION_DAYS"] ?? "30");
  if (!Number.isInteger(retentionDays) || retentionDays < 7 || retentionDays > 400) throw new Error("TWINS_OPS_RETENTION_DAYS must be an integer between 7 and 400");
  let sender: ReturnType<typeof senderFromEnv> = null;
  try { sender = senderFromEnv(process.env); } catch (e) { console.error(`[scheduler] alert destination misconfigured: ${e instanceof Error ? e.name : "Error"}`); } // NOT_CONFIGURED is recorded, never "sent"
  const alertCtx = alertContextFromEnv(process.env, "scheduler");
  // Step 45: the host disk guard (host-disk-policy-v1). The directory and the thresholds come from the environment; an invalid value stops the start, like every other setting here.
  const hostDiskConfig = loadHostDiskConfig(process.env);
  const hostDisk = hostDiskReader(hostDiskConfig);
  // T4 (T-1): signal-channel silence in trading hours (TWINS_SIGNAL_CHANNEL_SILENCE_TRADING_HOURS, default 6; off/0 disables). An invalid value stops the start.
  const channelSilence = loadChannelSilenceConfig(process.env);
  console.log(`[scheduler] host disk guard: WARNING below ${gibText(hostDiskConfig.policy.warnFreeBytes)} GiB or ${hostDiskConfig.policy.warnFreePercent}% free, CRITICAL below ${gibText(hostDiskConfig.policy.criticalFreeBytes)} GiB or ${hostDiskConfig.policy.criticalFreePercent}% (${hostDiskConfig.policy.version})`);
  schedule("ops_alert_evaluation", { name: "ops_alert_evaluation", effect: "operations" }, async () => {
    await evaluateOpsAlertsOnce({ db: opsDb.db, redis, sender, context: alertCtx, statusDir: process.env["TWINS_STATUS_DIR"] ?? null, feedDir: process.env["TWINS_OWNER_FEED_DIR"] ?? null, hostDisk, calendar: loadExchangeCalendar(), channelSilenceHours: channelSilence.thresholdTradingHours, schedules: () => durable.published(), schedulerStartedAt: durable.startedAt,
      // Step 45 (GR-01): provider reconciliation over STORED observations (two bounded SELECTs on market_observations; no provider call). With one provider it yields no pair and raises nothing.
      providerReconciliation: async (at) => reconciliationFactsOf(await storedProviderReconciliation(opsDb.db, { now: at, calendar: loadExchangeCalendar() })),
      expectedComponents: expected, queues: OPS_ALERT_QUEUES, log: schedLog });
  });
  schedule("ops_retention_prune", { name: "ops_retention_prune", effect: "operations" }, async () => { const r = await pruneOps(opsDb.db, retentionDays); schedLog("ops.retention.pruned", r); });
  heartbeat = startHeartbeat({ db: opsDb.db, component: "scheduler", instanceId: schedulerInstanceId, intervalMs: 15_000, version: process.env["TWINS_BUILD"] ?? process.env["TWINS_IMAGE_TAG"] ?? null,
    collect: () => ({ schedules: durable.heartbeatSchedules(), timezone: schedulerTimezone, redis: { status: redis.status, reconnects: 0 } }), log: schedLog });
  // bounded catch-up: once shortly after start (the heartbeat exists by then) and every 10 minutes
  setTimeout(() => { void durable.catchUpAll().catch(() => undefined); }, 5_000).unref();
  catchUpTimer = setInterval(() => { void durable.catchUpAll().catch(() => undefined); }, 10 * 60_000); catchUpTimer.unref();
}

// ─── Graceful shutdown ──────────────────────────────────────────────────────

async function shutdown(signal: string): Promise<void> {
  console.log(`[scheduler] received ${signal}, shutting down gracefully`);
  try {
    await marketQueue.close();
    await opportunityQueue?.close();
  } catch (err) {
    console.error(`[scheduler] queue close failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  await redis.quit().catch(() => redis.disconnect());
  if (catchUpTimer) clearInterval(catchUpTimer);
  await heartbeat?.stop("STOPPED");
  await opsDb?.close().catch(() => undefined);
  await runtimeStatePool?.close().catch(() => undefined);
  await riskDb?.close().catch(() => undefined);
  process.exit(0);
}

process.on("SIGTERM", () => { void shutdown("SIGTERM"); });
process.on("SIGINT",  () => { void shutdown("SIGINT"); });

console.log(providerJobs ? `[scheduler] running. Next tick at cron: "${cronExpression}"` : "[scheduler] running (provider-free: operational and risk housekeeping jobs only)");
