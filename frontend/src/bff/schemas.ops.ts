/**
 * R3 Operations Centre: STRICT relay schemas for the administrator operations routes (the API module opsApi). Shapes proved against the REAL API output by tests/integration/api-contracts/r3OpsShapes.test.ts.
 * Undeclared fields are STRIPPED. Owners appear only as the database's 12-hex pseudonym; no prompt, message, user id, e-mail, SQL text, URL or credential is declared anywhere here.
 */
import { z } from "zod";

const txt = (n = 300) => z.string().max(n), ts = z.string().max(40), id = z.string().max(80), n = z.number(), int = z.number().int();
export const OpsStateE = z.enum(["HEALTHY", "DEGRADED", "FAILED", "STALE", "UNKNOWN", "UNAVAILABLE"]);
const Quant = z.object({ samples: int.nonnegative(), p50: n.nullable(), p95: n.nullable(), p99: n.nullable(), max: n.nullable() });
const Sect = <T extends z.ZodTypeAny>(data: T) => z.object({ state: OpsStateE, data: data.nullable(), reason: txt(40).optional() });
const Verdict = z.object({ state: OpsStateE, reasons: z.array(txt(120)).max(40) });
const Counts = z.record(z.string().max(20), int);

export const OpsOverviewRelay = z.object({
  asOf: ts, overall: OpsStateE,
  tiles: z.object({
    api: z.object({ state: OpsStateE, requests: int, errorRate: n, p95Ms: n.nullable() }), database: z.object({ state: OpsStateE }), redis: z.object({ state: OpsStateE }), workers: z.object({ state: OpsStateE }), queues: z.object({ state: OpsStateE }),
    scheduler: z.object({ state: OpsStateE }), budgets: z.object({ state: OpsStateE, uncertain: int }), alerts: z.object({ state: OpsStateE, open: int, critical: int }), backups: z.object({ state: OpsStateE }),
    canary: z.object({ state: OpsStateE }),
    // Step 45 (host-disk-policy-v1): free space of the file system that holds the TWINS data and backups. Numbers and codes only, never a path. UNKNOWN (an unreadable probe) has null numbers.
    // Optional: an API from before step 45 does not send it.
    host: z.object({ state: OpsStateE, level: z.enum(["OK", "WARN", "CRITICAL", "UNKNOWN"]), freeBytes: n.nonnegative().nullable(), totalBytes: n.nonnegative().nullable(), freePercent: n.min(0).max(100).nullable(), policyVersion: txt(40) }).optional(),
  }),
});
export const OpsApiRelay = z.object({
  asOf: ts, uptimeSeconds: int, since: ts, requests: int, statusClasses: Counts, errorRate: n, latencyMs: Quant, authFailures: z.object({ unauthenticated: int, forbidden: int }), rateLimitRejections: int, rateLimitDegraded: int,
  routes: z.array(z.object({ route: txt(160), total: int, byClass: Counts, methods: z.array(txt(10)).max(8), errorRate: n, latencyMs: Quant })).max(200), note: txt(400),
});
export const OpsDatabaseRelay = z.object({
  asOf: ts,
  pools: z.array(z.object({
    pool: txt(20), ping: Sect(n), connections: z.object({ total: int, idle: int, waiting: int.nullable(), max: int.nullable() }).nullable(), exhausted: z.boolean(), acquireMs: Quant, queryMs: Quant, slowQueries: int,
    queryErrors: z.array(z.object({ sqlstateClass: txt(8), kind: txt(30), count: int })).max(60), acquireErrors: z.array(z.object({ kind: txt(20), count: int })).max(10),
    roleUsage: Sect(z.object({ role: txt(80).optional(), sessions: int.optional(), active: int.optional(), idle_in_tx: int.optional(), lock_waits: int.optional(), oldest_tx_s: n.optional() })), state: OpsStateE,
  })).max(6),
  database: Sect(z.object({ deadlocks: z.union([int, txt(24)]).optional(), conflicts: z.union([int, txt(24)]).optional(), temp_files: z.union([int, txt(24)]).optional(), backends: int.optional(), rollbacks: z.union([int, txt(24)]).optional(), stats_reset: ts.nullable().optional() })),
  slowQueryThresholdMs: n, note: txt(400),
});
export const OpsRedisRelay = z.object({
  asOf: ts,
  clients: z.array(z.object({ client: txt(20), configured: z.boolean(), status: txt(20).optional(), ping: Sect(n).optional(), events: z.array(z.object({ event: txt(20), count: int })).max(10).optional(), state: OpsStateE })).max(4),
  memory: Sect(z.object({ usedBytes: n.nullable(), peakBytes: n.nullable(), maxBytes: n.nullable(), policy: txt(30).nullable() })), rateLimiter: z.object({ degradedActivations: int }), note: txt(400),
});
const QueueProgress = z.object({ name: txt(60), concurrency: int, active: int, completed: int, failed: int, retried: int, stalled: int, lastStartedAt: ts.nullable(), lastCompletedAt: ts.nullable(), lastFailedAt: ts.nullable(), lastFailureCode: txt(60).nullable(), maxDurationMs: n.nullable(), lockDurationMs: n.nullable() });
const LoopProgress = z.object({ name: txt(60), intervalMs: n, ticks: int, failures: int, lastTickAt: ts.nullable(), lastOkAt: ts.nullable(), lastFailureCode: txt(60).nullable(), running: z.boolean() });
export const OpsWorkersRelay = z.object({
  asOf: ts,
  processes: z.array(z.object({
    component: txt(40), instanceId: id, dbRole: txt(64), pid: int.nullable(), version: txt(40).nullable(), startedAt: ts, lastBeatAt: ts, beatAgeSeconds: int.nullable(), beats: int, state: z.enum(["STARTING", "RUNNING", "DRAINING", "STOPPED"]), verdict: Verdict,
    details: z.object({ queues: z.array(QueueProgress).max(12), loops: z.array(LoopProgress).max(16), eventLoopMaxBlockMs: n.nullable(), notes: z.array(txt(80)).max(10) }),
  })).max(100),
  queues: z.array(z.object({ name: txt(60), available: z.boolean(), waiting: int.optional(), active: int.optional(), delayed: int.optional(), failed: int.optional(), completed: int.optional(), workers: int.optional(), oldestWaitingAt: ts.nullable().optional(), oldestWaitingAgeSeconds: int.nullable(), verdict: Verdict })).max(20),
  // D-1 (27 Nov 2026): earlier instances a later start replaced; history only, not counted in the health. Optional: an API from before the fix does not send it.
  previous: z.object({ count: int.nonnegative(), recent: z.array(z.object({ component: txt(40), instanceId: id, pid: int.nullable(), startedAt: ts, lastBeatAt: ts, endedAs: z.enum(["STOPPED", "NO_FINAL_BEAT"]) })).max(10), note: txt(300) }).optional(),
  workerState: OpsStateE, note: txt(400),
});
const RunRow = z.object({ id: id.optional(), scheduleId: txt(64), slot: ts, instanceId: id, dbRole: txt(64).optional(), outcome: z.enum(["RUNNING", "RAN", "SKIPPED_BY_SAFETY", "SKIPPED_BY_POLICY", "FAILED", "MISSED"]), catchUp: z.boolean(), startedAt: ts, finishedAt: ts.nullable(), durationMs: n.nullable(), errorCode: txt(60).nullable() });
export const OpsSchedulerRelay = z.union([
  z.object({
    asOf: ts, scheduler: z.object({ instanceId: id, dbRole: txt(64), startedAt: ts, lastBeatAt: ts, verdict: Verdict, timezone: txt(40).nullable() }).nullable(),
    schedules: z.array(z.object({
      id: txt(64), policy: z.enum(["RUN_ONCE", "RECONCILE", "SKIP", "MANUAL_REVIEW"]), enabled: z.boolean(), detectable: z.boolean(), detectError: txt(40).nullable(), cron: txt(120), timezone: txt(40), lastRun: RunRow.nullable(), lastSuccessAt: ts.nullable(),
      nextExpectedAt: ts.nullable(), previousExpectedAt: ts.nullable(), expectedInWindow: int, unaccountedMissed: z.array(ts).max(50), recordedMissed: int, openMissed: int, failedInWindow: int, runningTooLong: z.array(ts).max(50),
      state: z.enum(["HEALTHY", "DEGRADED", "FAILED", "UNKNOWN", "DISABLED"]), effect: txt(30), sessionAware: z.boolean(), catchUpWindowMs: n,
    })).max(30),
    exchangeHolidaysConfigured: z.boolean(), history: z.array(RunRow).max(200), note: txt(400),
  }),
  z.object({ asOf: ts, state: OpsStateE, reason: txt(40).optional() }),
]);
export const OpsProvidersRelay = z.object({
  asOf: ts,
  integrations: Sect(z.array(z.object({ providerId: txt(60), adminState: txt(30), authState: txt(30), connectivityState: txt(30), ingestionState: txt(30), instances: int, lastTestOk: int, lastTestFailed: int, newestTestAt: ts.nullable() })).max(200)),
  providerOutcomes: z.object({ state: OpsStateE, timeouts: z.array(z.object({ provider: txt(40), model: txt(120), outcome: txt(30), requests: int })).max(200) }), note: txt(400),
});
export const OpsBudgetsRelay = z.object({
  asOf: ts, ai: Sect(z.record(z.string().max(40), n)), news: Sect(z.object({ actualUsd: n, reservedUsd: n })),
  uncertainSummary: Sect(z.array(z.object({ kind: txt(10), category: txt(40), n: int, totalUsd: n, oldestAt: ts.nullable() })).max(20)), classes: z.record(z.string().max(20), txt(200)),
});
export const UncertainItem = z.object({
  kind: z.enum(["AI", "NEWS"]), runId: id, ownerRef: z.string().regex(/^[0-9a-f]{12}$/), category: z.enum(["AI_UNCERTAIN_COST", "AI_UNSETTLED", "NEWS_START_UNCERTAIN", "NEWS_RUN_UNSETTLED"]), createdAt: ts, reservationState: txt(20),
  reservedUsd: n, uncertainUsd: n.nullable(), actualUsd: n.nullable(), estimatedUsd: n.nullable(), runStatus: txt(20).nullable(), task: txt(40).nullable(), provider: txt(40).nullable(), model: txt(120).nullable(), sourceId: txt(60).nullable(),
  actorId: txt(120).nullable(), externalRunRecorded: z.boolean().nullable(), externalRunId: txt(64).nullable(), costCapUsd: n.nullable(),
  attempts: z.array(z.object({ provider: txt(40).nullable().optional(), model: txt(120).nullable().optional(), outcome: txt(20).nullable().optional(), code: txt(60).nullable().optional(), ms: n.nullable().optional() })).max(10), escalations: int,
});
export const OpsReservationsRelay = z.object({ asOf: ts, items: z.array(UncertainItem).max(200), note: txt(400) });
export const OpsReconciliationsRelay = z.object({ asOf: ts, items: z.array(z.object({ id, kind: txt(10), runId: id, ownerRef: txt(12), category: txt(40), decision: txt(30), evidenceKind: txt(40), evidenceRef: txt(120), reason: txt(500), amountUsd: n.nullable(),
  before: z.record(z.string().max(30), z.union([n, txt(30), z.boolean(), z.null()])), after: z.record(z.string().max(30), z.union([n, txt(30), z.boolean(), z.null()])), adminId: id, createdAt: ts })).max(100) });
export const OpsAlertsRelay = z.object({
  asOf: ts,
  alerts: z.array(z.object({ id, ruleId: txt(80), subject: txt(120), severity: z.enum(["INFO", "WARNING", "CRITICAL"]), state: z.enum(["OPEN", "RESOLVED"]), firstSeenAt: ts, lastSeenAt: ts, resolvedAt: ts.nullable(), occurrences: int, summary: txt(300),
    deliveryState: z.enum(["NOT_CONFIGURED", "NOT_REQUIRED", "PENDING", "DELIVERED", "FAILED"]), deliveryAttempts: int, lastDeliveryAt: ts.nullable(), deliveredAt: ts.nullable() })).max(200),
  rules: z.array(z.object({ id: txt(80), severity: z.enum(["INFO", "WARNING", "CRITICAL"]), trigger: txt(300), threshold: txt(200), cooldownMs: n, resolution: txt(200), external: z.boolean() })).max(40),
});
const FileView = z.object({ status: z.enum(["OK", "FAILED", "NOT_EXPORTED"]), at: ts.nullable().optional(), ageSeconds: int.nullable().optional(), detail: txt(80).optional(), step: txt(40).optional(), failure: txt(60).optional(), checked: int.optional(), problems: int.optional(), problemCount: int.optional(), bytes: int.optional(), provider: txt(20).optional(), crossHost: z.boolean().optional() });
export const OpsBackupsRelay = z.object({
  asOf: ts, statusDirConfigured: z.boolean(), local: FileView, localVerify: FileView, encryption: z.enum(["ENCRYPTED_AND_DECRYPT_VERIFIED", "NOT_EXPORTED", "VERIFICATION_FAILED"]),
  offhost: FileView.extend({ verification: FileView, state: z.enum(["OK", "FAILED", "NOT_EXPORTED", "VERIFIED_OFFHOST", "UPLOADED_UNVERIFIED"]) }),
  restoreDrill: FileView.extend({ state: z.enum(["NOT_EXPORTED", "FAILED", "CROSS_HOST_RESTORE_VERIFIED", "SAME_HOST_RESTORE_ONLY"]) }), auditVerification: FileView, note: txt(400),
});
export const OpsAuditRelay = z.object({ asOf: ts, events: z.array(z.object({ id, at: ts, eventType: txt(80), entityType: txt(60), entityId: id.nullable(), actorType: txt(20), actorId: txt(80).nullable(), metadata: z.record(z.string().max(40), z.union([z.string().max(120), n, z.boolean(), z.null()])).nullable() })).max(200) });

/** GR-11 (Phase 8 step 11): the end-to-end canary's last result. Synthetic, on an isolated database; only these fields pass. */
const CanaryOutcomeE = z.enum(["PASSED", "FAILED", "REFUSED"]);
export const OpsCanaryRelay = z.object({
  asOf: ts, state: z.enum(["PASSED", "STALE", "FAILED", "REFUSED", "NEVER_RUN", "NOT_CONFIGURED", "UNREADABLE"]), opsState: OpsStateE, startedAt: ts.nullable().optional(), finishedAt: ts.optional(), ageSeconds: int.nonnegative().optional(),
  maxAgeHours: int.optional(), durationMs: int.nullable().optional(), database: z.object({ name: txt(63).nullable(), migrations: int.nullable() }).nullable().optional(), dataSource: z.literal("SYNTHETIC").optional(),
  failure: z.object({ stage: txt(40).nullable(), message: txt(300).nullable() }).nullable().optional(),
  stages: z.array(z.object({ name: txt(40), status: z.enum(["PASSED", "FAILED", "SKIPPED"]), ms: int.nonnegative(), detail: txt(300) })).max(20).optional(),
  caveats: z.array(txt(300)).max(6).optional(), commit: txt(40).nullable().optional(),
  history: z.array(z.object({ outcome: CanaryOutcomeE, startedAt: ts.nullable(), durationMs: int.nullable(), failedStage: txt(40).nullable() })).max(10).optional(), note: txt(400),
  /** XC-06 (step 20): the newest run against its stated latency budget; null for a result written before step 20 */
  latency: z.object({ version: txt(40), totalMs: int.nonnegative(), totalBudgetMs: int.positive(), withinBudget: z.boolean(), overBudget: z.array(z.object({ stage: txt(40), ms: int.nonnegative(), budgetMs: int.positive() })).max(20) }).nullable().optional(),
});
/** TG-14 / TG-15 (Phase 9 step 22): Telegram capture coverage, delay and message-sequence gaps per channel, from the stored rows only. */
const CaptureMethodE = z.enum(["api_live", "api_history", "bot_webhook"]);
const CaptureChannel = z.object({
  sourceId: id.nullable(), channel: txt(140), policyVersion: txt(40), window: z.object({ from: ts, to: ts }),
  state: z.enum(["OK", "GAPS", "DELAYED", "GAPS_AND_DELAYED", "NOTHING_STORED", "NOT_CHECKABLE"]),
  spans: z.array(z.object({ method: CaptureMethodE, messages: int.nonnegative(), firstAt: ts.nullable(), lastAt: ts.nullable(), lowestId: int.nullable(), highestId: int.nullable(), firstSeenEdited: int.nonnegative(), blindSpots: z.array(txt(160)).max(6) })).max(3),
  sequence: z.object({ stored: int.nonnegative(), lowestId: int.nullable(), highestId: int.nullable(), missing: int.nonnegative(), deletedObserved: int.nonnegative(), unexplained: int.nonnegative(), gapCount: int.nonnegative(), alertGaps: int.nonnegative(),
    gaps: z.array(z.object({ afterId: int, beforeId: int, missing: int.positive(), deletedObserved: int.nonnegative(), unexplained: int.nonnegative(), afterAt: ts, beforeAt: ts })).max(20) }),
  delay: z.object({ measured: int.nonnegative(), p50Seconds: n.nullable(), p95Seconds: n.nullable(), maxSeconds: n.nullable(), overBudget: int.nonnegative(), clockAhead: int.nonnegative(), queueP95Seconds: n.nullable(), budgetSeconds: int.positive(),
    worst: z.array(z.object({ id: int, at: ts, delaySeconds: n })).max(5) }),
  truncated: z.boolean(), notes: z.array(txt(300)).max(6),
  /** CL-01 / TG-10 (step 27): the channel's newest messages of the window, typed (telegram-message-type-v1); the UNCLASSIFIED ones listed for a person. Absent before step 27. */
  messageTypes: z.object({ version: txt(40), counted: int.nonnegative(), limit: int.positive(),
    byType: z.record(z.enum(["NEW_SIGNAL", "REVISION", "CANCEL", "EXIT_UPDATE", "TARGET_UPDATE", "PERFORMANCE_CLAIM", "COMMENTARY", "UNCLASSIFIED"]), int.nonnegative()),
    review: z.array(z.object({ externalId: txt(40), at: ts, reason: z.enum(["PARSE_AMBIGUOUS", "PARSE_UNSUPPORTED", "FOLLOW_UP_NOT_A_REPLY", "CLAIM_WITH_FOLLOW_UP_WORDING"]).nullable(), relation: txt(30).nullable(), excerpt: txt(140) })).max(10) }).optional(),
});
export const OpsCaptureRelay = z.object({ asOf: ts, policyVersion: txt(40), window: z.object({ from: ts, to: ts, days: int.positive() }), policy: z.object({ delayBudgetSeconds: int.positive(), gapAlertMinIds: int.positive() }), channels: z.array(CaptureChannel).max(50), note: txt(300) });
export const OPS_RELAY_SCHEMAS = {
  "admin.operations.overview": OpsOverviewRelay, "admin.operations.api": OpsApiRelay, "admin.operations.database": OpsDatabaseRelay, "admin.operations.redis": OpsRedisRelay, "admin.operations.workers": OpsWorkersRelay,
  "admin.operations.scheduler": OpsSchedulerRelay, "admin.operations.providers": OpsProvidersRelay, "admin.operations.budgets": OpsBudgetsRelay, "admin.operations.reservations": OpsReservationsRelay,
  "admin.operations.reconciliations": OpsReconciliationsRelay, "admin.operations.alerts": OpsAlertsRelay, "admin.operations.backups": OpsBackupsRelay, "admin.operations.audit": OpsAuditRelay, "admin.operations.canary": OpsCanaryRelay, "admin.operations.capture": OpsCaptureRelay,
} as const;

/** The one write: the evidenced reconciliation. Strict body (unknown keys refused); the database door re-checks every rule. */
export const ReconcileBody = z.object({
  kind: z.enum(["AI", "NEWS"]), runId: z.string().uuid(), decision: z.enum(["SETTLE_ACTUAL", "RELEASE_NOT_STARTED", "CONFIRM_NOT_BILLED", "ESCALATE"]), amountUsd: z.number().nonnegative().max(100_000).optional(),
  evidenceKind: z.enum(["PROVIDER_USAGE_REPORT", "PROVIDER_INVOICE", "PROVIDER_RUN_USAGE", "PROVIDER_CONFIRMED_NOT_STARTED", "PROVIDER_CONFIRMED_NOT_BILLED", "NONE"]),
  evidenceRef: z.string().regex(/^([A-Za-z0-9_.:/#-]{4,120}|none)$/), reason: z.string().min(10).max(500).regex(/^[^\u0000-\u001f]*$/), idempotencyKey: z.string().regex(/^[A-Za-z0-9_.:-]{8,128}$/), confirm: z.literal("RECONCILE"),
}).strict();
export const ReconcileRelay = z.object({ result: z.enum(["RECORDED", "DUPLICATE"]) });
export const OPS_WRITE_BODIES = { "admin.operations.reconcile": ReconcileBody } as const;
export const OPS_WRITE_RESPONSES = { "admin.operations.reconcile": ReconcileRelay } as const;
