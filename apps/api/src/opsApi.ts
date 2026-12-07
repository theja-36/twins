import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { sql } from "drizzle-orm";
import { Queue } from "bullmq";
import type { Redis } from "ioredis";
import { PlatformError, toErrorBody } from "@twins/types";
import type { AuthService } from "@twins/auth";
import type { Db } from "@twins/database";
import { aiBudgetUsage, aiPlatformBreakdown, budgetUncertainList, budgetUncertainSummary, firstSlots, integrationSummary, listAlerts, listHeartbeats, platformBudgetUsage, recentScheduleRuns, reconcileBudget, reconciliationLog, captureCoverageRows, type HeartbeatRecord } from "@twins/database";
import { CAPTURE_COVERAGE_VERSION, CAPTURE_POLICY, captureCoverage, heartbeatVerdict, hostDiskVerdict, problemsFirst, loadExchangeCalendar, OPS_ALERT_RULES, queueVerdict, replacedInstances, scheduleStatus, worstState, type HeartbeatRow, type HostDiskVerdict, type OpsState, type PublishedSchedule, type QueueProgress } from "@twins/shared";
import { MESSAGE_TYPES, MESSAGE_TYPE_VERSION, liveMessageType } from "@twins/quant";
import { requireAdmin, requireSession } from "./authApi.js";
import { apiMetrics } from "./opsMetrics.js";
import { OBSERVED_QUEUES } from "./adminObservability.js";

/**
 * R3 OPERATIONS CENTRE API (ADMIN session only; every route calls requireAdmin, a trader gets 403 and no session 401). Read-only except ONE write: the evidenced budget reconciliation, which goes through
 * the database door (twins_budget_reconcile: active administrator, evidence rules, bounded amount, idempotency) with its audit row in the same transaction.
 * Every section is read independently with a bounded wait: an unreadable one is reported UNAVAILABLE and the others are still returned; nothing is guessed healthy. No trader-private content is returned:
 * owners appear only as the database's 12-hex pseudonym, and no prompt, message, order or position detail is read.
 */
export interface OpsDeps { auth: AuthService; db: Db; redis: Redis | undefined; rateLimitRedis: () => Redis | null; statusDir: string | undefined; pools: () => Array<{ label: string; db: Pick<Db, "execute"> }>; /** Step 45: reads and judges the free disk space of the host (host-disk-policy-v1; never throws). Absent: the overview has no host tile. */ hostDisk?: () => Promise<HostDiskVerdict>; now?: () => Date }
const within = <T>(p: Promise<T>, ms = 2500): Promise<T> => Promise.race([p, new Promise<never>((_, r) => setTimeout(() => r(new Error("timeout")), ms))]);
const rowsOf = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Array<Record<string, unknown>>;
type Section<T> = { state: OpsState; data: T | null; reason?: string };
async function section<T>(fn: () => Promise<T>, judge: (v: T) => OpsState = () => "HEALTHY", ms = 2500): Promise<Section<T>> {
  try { const v = await within(fn(), ms); return { state: judge(v), data: v }; } catch (e) { return { state: "UNAVAILABLE", data: null, reason: (e as Error)?.message === "timeout" ? "TIMEOUT" : "UNREADABLE" }; }
}
const ageS = (iso: string | null | undefined, now: number): number | null => (iso ? Math.max(0, Math.round((now - Date.parse(iso)) / 1000)) : null);

// ---------------------------------------------------------------- readers
async function timedPing(fn: () => Promise<unknown>): Promise<number> { const t0 = performance.now(); await fn(); return Math.round((performance.now() - t0) * 10) / 10; }

function apiView(): Record<string, unknown> {
  const m = apiMetrics(); const reqs = m.http.requests.snapshot().series; const auth = m.http.authFailures.snapshot().series; const rl = m.http.rateLimited.snapshot().series;
  const byRoute = new Map<string, { route: string; total: number; byClass: Record<string, number>; methods: string[] }>();
  for (const s of reqs) { const k = s.labels["route"]!; const e = byRoute.get(k) ?? { route: k, total: 0, byClass: {}, methods: [] }; e.total += s.value ?? 0; e.byClass[s.labels["status_class"]!] = (e.byClass[s.labels["status_class"]!] ?? 0) + (s.value ?? 0); if (!e.methods.includes(s.labels["method"]!)) e.methods.push(s.labels["method"]!); byRoute.set(k, e); }
  const statusTotals: Record<string, number> = {}; let total = 0;
  for (const e of byRoute.values()) for (const [c, n] of Object.entries(e.byClass)) { statusTotals[c] = (statusTotals[c] ?? 0) + n; total += n; }
  const routes = [...byRoute.values()].map((e) => ({ ...e, errorRate: e.total ? Math.round((((e.byClass["5xx"] ?? 0) / e.total) * 10_000)) / 10_000 : 0, latencyMs: m.http.duration.quantiles({ route: e.route }) })).sort((a, z) => z.total - a.total).slice(0, 200);
  return { uptimeSeconds: Math.round((Date.now() - m.startedAt.getTime()) / 1000), since: m.startedAt.toISOString(), requests: total, statusClasses: statusTotals, errorRate: total ? Math.round((((statusTotals["5xx"] ?? 0) / total) * 10_000)) / 10_000 : 0,
    latencyMs: m.http.duration.quantilesAll(), authFailures: { unauthenticated: auth.filter((s) => s.labels["status"] === "401").reduce((a, s) => a + (s.value ?? 0), 0), forbidden: auth.filter((s) => s.labels["status"] === "403").reduce((a, s) => a + (s.value ?? 0), 0) },
    rateLimitRejections: rl.reduce((a, s) => a + (s.value ?? 0), 0), rateLimitDegraded: m.redis.rateLimitDegraded.total(), routes, seriesOverflow: m.registry.overflowCounts(),
    note: "Counted in THIS API process since it started; latency quantiles cover the newest 512 requests per route inside the last 5 minutes. Routes are templates: no URL, query or body is recorded." };
}

async function databaseView(d: OpsDeps): Promise<Record<string, unknown>> {
  const m = apiMetrics(); const out: Record<string, unknown>[] = [];
  for (const { label, db } of d.pools()) {
    const pool = m.pools.get(label);
    const ping = await section(() => timedPing(() => db.execute(sql`select 1`)));
    // per-role usage: pg_stat_activity shows an ordinary role full detail of ITS OWN sessions only (no superuser monitoring is used)
    const role = await section(async () => rowsOf(await db.execute(sql`select current_user as role, count(*)::int as sessions, count(*) filter (where state = 'active')::int as active, count(*) filter (where state = 'idle in transaction')::int as idle_in_tx,
      count(*) filter (where wait_event_type = 'Lock')::int as lock_waits, coalesce(max(extract(epoch from now() - xact_start)) filter (where state <> 'idle'), 0)::float as oldest_tx_s from pg_stat_activity where usename = current_user`))[0] ?? {});
    const errs = m.db.errors.snapshot().series.filter((s) => s.labels["pool"] === label).map((s) => ({ sqlstateClass: s.labels["sqlstate_class"], kind: s.labels["kind"], count: s.value }));
    const acqErr = m.db.acquireErrors.snapshot().series.filter((s) => s.labels["pool"] === label).map((s) => ({ kind: s.labels["kind"], count: s.value }));
    const waiting = pool?.waitingCount ?? null; const max = (pool as unknown as { options?: { max?: number } })?.options?.max ?? null;
    const exhausted = pool !== undefined && max !== null && pool.totalCount >= max && (waiting ?? 0) > 0;
    out.push({ pool: label, ping, connections: pool ? { total: pool.totalCount, idle: pool.idleCount, waiting, max } : null, exhausted, acquireMs: m.db.acquire.quantiles({ pool: label }), queryMs: m.db.query.quantiles({ pool: label }),
      slowQueries: m.db.slow.value({ pool: label }), queryErrors: errs, acquireErrors: acqErr, roleUsage: role,
      state: ping.state !== "HEALTHY" ? "FAILED" : exhausted || acqErr.length ? "DEGRADED" : "HEALTHY" });
  }
  const stats = await section(async () => rowsOf(await d.db.execute(sql`select deadlocks::bigint as deadlocks, conflicts::bigint as conflicts, temp_files::bigint as temp_files, numbackends::int as backends, xact_rollback::bigint as rollbacks, stats_reset from pg_stat_database where datname = current_database()`))[0] ?? {});
  return { pools: out, database: stats, slowQueryThresholdMs: Number(process.env["TWINS_DB_SLOW_QUERY_MS"] ?? "500"), note: "Pool figures are THIS API process's pools; deadlocks are the database-wide cumulative counter since its statistics reset. No SQL text is recorded." };
}

async function redisView(d: OpsDeps): Promise<Record<string, unknown>> {
  const m = apiMetrics();
  const clients = [["queue", d.redis ?? null], ["rate_limit", d.rateLimitRedis()]] as const;
  const out = [];
  for (const [label, c] of clients) {
    if (!c) { out.push({ client: label, state: "UNKNOWN", configured: false }); continue; }
    const ping = await section(() => timedPing(() => c.ping()), (ms) => (ms > 100 ? "DEGRADED" : "HEALTHY"), 1500);
    const events = m.redis.events.snapshot().series.filter((s) => s.labels["client"] === label).map((s) => ({ event: s.labels["event"], count: s.value }));
    out.push({ client: label, configured: true, status: c.status, ping, events, state: ping.state === "UNAVAILABLE" ? "FAILED" : ping.state });
  }
  const memory = d.redis ? await section(async () => {
    const info = String(await d.redis!.info("memory")); const get = (k: string): number | null => { const mm = new RegExp(`^${k}:(\\d+)`, "m").exec(info); return mm ? Number(mm[1]) : null; };
    return { usedBytes: get("used_memory"), peakBytes: get("used_memory_peak"), maxBytes: get("maxmemory"), policy: /^maxmemory_policy:([a-z-]+)/m.exec(info)?.[1] ?? null };
  }, () => "HEALTHY", 1500) : { state: "UNKNOWN" as OpsState, data: null, reason: "NOT_CONFIGURED" };
  return { clients: out, memory, rateLimiter: { degradedActivations: m.redis.rateLimitDegraded.total() }, note: "INFO memory is reported only where the Redis user may run INFO; otherwise UNAVAILABLE. Connectivity is not health of the queues: see Queues & workers." };
}

const asRow = (h: HeartbeatRecord): HeartbeatRow => h as unknown as HeartbeatRow;
async function liveQueue(redis: Redis, name: string): Promise<{ name: string; available: boolean; waiting?: number; active?: number; delayed?: number; failed?: number; completed?: number; workers?: number; oldestWaitingAt?: string | null }> {
  const q = new Queue(name, { connection: redis });
  q.on("error", () => undefined); // step 45: a Redis error on this short-lived handle is the "not available" answer below (the shared client's own listener logs the outage)
  try {
    const [c, workers, oldest] = await within(Promise.all([q.getJobCounts("waiting", "active", "delayed", "failed", "completed"), q.getWorkersCount(), q.getJobs(["waiting"], 0, 0, true)]));
    return { name, available: true, waiting: c["waiting"] ?? 0, active: c["active"] ?? 0, delayed: c["delayed"] ?? 0, failed: c["failed"] ?? 0, completed: c["completed"] ?? 0, workers, oldestWaitingAt: oldest[0]?.timestamp ? new Date(oldest[0].timestamp).toISOString() : null };
  } catch { return { name, available: false }; } finally { await q.close().catch(() => undefined); }
}
async function workersView(d: OpsDeps, now: number): Promise<Record<string, unknown>> {
  const hbs = await section(() => listHeartbeats(d.db));
  const all = hbs.data ?? []; const dbNow = all[0] ? Date.parse(all[0].dbNow) : now;
  // D-1: an instance a later start replaced is history (listed under `previous`), never part of the health below; the newest instance of each component always stays
  const replaced = replacedInstances(all.map(asRow), dbNow);
  const rows = all.filter((h) => !replaced.has(h.instanceId));
  const earlier = all.filter((h) => replaced.has(h.instanceId)).sort((a, z) => Date.parse(z.lastBeatAt) - Date.parse(a.lastBeatAt));
  const previous = { count: earlier.length, recent: earlier.slice(0, 10).map((h) => ({ component: h.component, instanceId: h.instanceId, pid: h.pid, startedAt: h.startedAt, lastBeatAt: h.lastBeatAt, endedAs: h.state === "STOPPED" ? "STOPPED" : "NO_FINAL_BEAT" })),
    note: "Earlier instances that a later start replaced. STOPPED ended cleanly; NO_FINAL_BEAT ended without its last heartbeat (a crash, a kill or a reboot). They are not counted in the health." };
  const processes = rows.map((h) => ({ component: h.component, instanceId: h.instanceId, dbRole: h.dbRole, pid: h.pid, version: h.version, startedAt: h.startedAt, lastBeatAt: h.lastBeatAt, beatAgeSeconds: ageS(h.lastBeatAt, dbNow), beats: h.beats, state: h.state,
    verdict: heartbeatVerdict(asRow(h), dbNow), details: { queues: (h.details["queues"] as unknown[] | undefined) ?? [], loops: (h.details["loops"] as unknown[] | undefined) ?? [], eventLoopMaxBlockMs: h.details["eventLoopMaxBlockMs"] ?? null, notes: h.details["notes"] ?? [] } }));
  const reports: QueueProgress[] = rows.filter((h) => h.component === "worker" && dbNow - Date.parse(h.lastBeatAt) < 120_000).flatMap((h) => (h.details["queues"] as QueueProgress[] | undefined) ?? []);
  const queues = [];
  for (const name of OBSERVED_QUEUES) {
    const live = d.redis ? await liveQueue(d.redis, name) : { name, available: false };
    queues.push({ ...live, oldestWaitingAgeSeconds: ageS((live as { oldestWaitingAt?: string | null }).oldestWaitingAt ?? null, now), verdict: queueVerdict(live, reports.filter((r) => r.name === name), dbNow), consumers: reports.filter((r) => r.name === name) });
  }
  const worker = processes.filter((p) => p.component === "worker" && p.state !== "STOPPED");
  return { processes, previous, queues, workerState: hbs.state === "UNAVAILABLE" ? "UNAVAILABLE" : worker.length ? worstState(worker.map((w) => w.verdict.state)) : "UNKNOWN",
    note: "Health is judged from each process's own heartbeat and job progress, never from a process existing, Redis answering or a queue being reachable." };
}

async function schedulerView(d: OpsDeps, now: Date): Promise<Record<string, unknown>> {
  const hbs = (await listHeartbeats(d.db)).filter((h) => h.component === "scheduler").sort((a, z) => Date.parse(z.lastBeatAt) - Date.parse(a.lastBeatAt));
  const newest = hbs.find((h) => h.state !== "STOPPED") ?? hbs[0] ?? null;
  const published = ((newest?.details["schedules"] as Array<PublishedSchedule & { lastSlot: string | null; lastOutcome: string | null }> | undefined) ?? []);
  const history = await recentScheduleRuns(d.db, new Date(now.getTime() - 24 * 3600_000).toISOString(), 3000);
  const first = await firstSlots(d.db);
  const cal = (() => { try { return loadExchangeCalendar(); } catch { return { holidays: new Set<string>(), configured: false }; } })();
  const dbNow = newest ? Date.parse(newest.dbNow) : now.getTime();
  const schedules = published.map((p) => ({ ...scheduleStatus(p, history, now, cal, first[p.id] ? new Date(first[p.id]!) : newest ? new Date(newest.startedAt) : null), effect: p.effect, sessionAware: p.sessionAware, catchUpWindowMs: p.catchUpWindowMs }));
  return { scheduler: newest ? { instanceId: newest.instanceId, dbRole: newest.dbRole, startedAt: newest.startedAt, lastBeatAt: newest.lastBeatAt, verdict: heartbeatVerdict(asRow(newest), dbNow), timezone: newest.details["timezone"] ?? null } : null,
    schedules, exchangeHolidaysConfigured: cal.configured, history: history.slice(0, 200),
    note: newest ? "Schedules are the ones the running scheduler published; expected slots come from their cron definitions (session-aware ones skip weekends and the configured exchange holidays)." : "No scheduler heartbeat has been recorded: the schedules cannot be evaluated (UNKNOWN), not assumed healthy." };
}

async function backupsView(statusDir: string | undefined, now: number): Promise<Record<string, unknown>> {
  const read = async (f: string): Promise<{ exported: boolean; record: Record<string, unknown> | null }> => {
    if (!statusDir) return { exported: false, record: null };
    try { return { exported: true, record: JSON.parse(await readFile(join(statusDir, f), "utf8")) as Record<string, unknown> }; } catch { return { exported: false, record: null }; }
  };
  const pick = (r: Record<string, unknown> | null, keys: string[]): Record<string, unknown> => Object.fromEntries(keys.filter((k) => r && r[k] !== undefined && (typeof r[k] !== "string" || /^[A-Za-z0-9_.:\-T+ ]{0,80}$/.test(r[k] as string))).map((k) => [k, r![k]]));
  const files = { local: await read("backup.json"), localVerify: await read("backup-verify.json"), offhost: await read("offhost-backup.json"), offhostVerify: await read("offhost-verify.json"), drill: await read("offhost-drill.json"), audit: await read("audit-verify.json") };
  const view = (f: { exported: boolean; record: Record<string, unknown> | null }, keys: string[]) => {
    if (!f.exported || !f.record) return { status: "NOT_EXPORTED" as const };
    const epoch = typeof f.record["epoch"] === "number" ? (f.record["epoch"] as number) : null;
    return { status: f.record["ok"] === true ? "OK" : "FAILED", at: epoch ? new Date(epoch * 1000).toISOString() : null, ageSeconds: epoch ? Math.round(now / 1000 - epoch) : null, ...pick(f.record, keys) };
  };
  const local = view(files.local, ["detail"]), localVerify = view(files.localVerify, ["checked", "problems", "detail"]), offhost = view(files.offhost, ["step", "failure", "bytes", "provider"]),
    offhostVerify = view(files.offhostVerify, ["step", "checked", "problemCount"]), drill = view(files.drill, ["step", "failure", "crossHost", "provider"]), audit = view(files.audit, []);
  // the claims are derived ONLY from verified evidence: an upload is off-host success only with a passing off-host verification; DR readiness only from a passing CROSS-HOST restore drill
  const offhostState = offhost.status !== "OK" ? offhost.status : offhostVerify.status === "OK" ? "VERIFIED_OFFHOST" : "UPLOADED_UNVERIFIED";
  const drState = drill.status !== "OK" ? (drill.status === "NOT_EXPORTED" ? "NOT_EXPORTED" : "FAILED") : (files.drill.record?.["crossHost"] === true ? "CROSS_HOST_RESTORE_VERIFIED" : "SAME_HOST_RESTORE_ONLY");
  const encryption = localVerify.status === "OK" ? "ENCRYPTED_AND_DECRYPT_VERIFIED" : localVerify.status === "NOT_EXPORTED" ? "NOT_EXPORTED" : "VERIFICATION_FAILED";
  return { statusDirConfigured: !!statusDir, local, localVerify, encryption, offhost: { ...offhost, verification: offhostVerify, state: offhostState }, restoreDrill: { ...drill, state: drState }, auditVerification: audit,
    note: "Only files the host exports are read. Off-host success is claimed only with a passing off-host verification; disaster-recovery readiness only from a passing cross-host restore drill (a scratch restore on the same host is not DR evidence)." };
}

/**
 * GR-11 (Phase 8 step 11): the END-TO-END CANARY's last result, exactly as `scripts/ops/canary.ts` wrote it (canary.json in the status directory), with the last ten runs (canary-history.jsonl).
 * Only declared fields are passed on. A PASSED result older than CANARY_MAX_AGE_HOURS is STALE: a canary that stopped running is not a canary that passes.
 */
export const CANARY_MAX_AGE_HOURS = 26;
const CANARY_TILE: Record<string, OpsState> = { PASSED: "HEALTHY", STALE: "STALE", FAILED: "FAILED", REFUSED: "DEGRADED", NEVER_RUN: "UNKNOWN", NOT_CONFIGURED: "UNKNOWN", UNREADABLE: "UNKNOWN" };
/** XC-06 (step 20): the canary's latency verdict, re-read field by field (a result written before step 20 has none: null). */
function latencyOf(v: unknown): { version: string; totalMs: number; totalBudgetMs: number; withinBudget: boolean; overBudget: Array<{ stage: string; ms: number; budgetMs: number }> } | null {
  const l = v as Record<string, unknown> | null;
  if (!l || typeof l !== "object" || typeof l["version"] !== "string" || typeof l["totalMs"] !== "number" || typeof l["totalBudgetMs"] !== "number" || typeof l["withinBudget"] !== "boolean" || !Array.isArray(l["overBudget"])) return null;
  const over = (l["overBudget"] as Array<Record<string, unknown>>).filter((o) => typeof o?.["stage"] === "string" && typeof o["ms"] === "number" && typeof o["budgetMs"] === "number").slice(0, 20).map((o) => ({ stage: (o["stage"] as string).slice(0, 40), ms: Math.round(o["ms"] as number), budgetMs: Math.round(o["budgetMs"] as number) }));
  return { version: l["version"].slice(0, 40), totalMs: Math.round(l["totalMs"]), totalBudgetMs: Math.round(l["totalBudgetMs"]), withinBudget: l["withinBudget"], overBudget: over };
}
export async function canaryView(statusDir: string | undefined, now: number): Promise<Record<string, unknown>> {
  const note = "A synthetic run of the whole pipeline (scanner to a closed paper trade's outcome) on an ISOLATED database: no market, provider, broker or network. It proves the stages still connect; it says nothing about markets.";
  if (!statusDir) return { state: "NOT_CONFIGURED", opsState: CANARY_TILE["NOT_CONFIGURED"], note };
  let raw: string;
  try { raw = await readFile(join(statusDir, "canary.json"), "utf8"); } catch { return { state: "NEVER_RUN", opsState: CANARY_TILE["NEVER_RUN"], note }; }
  let r: Record<string, unknown>;
  try { r = JSON.parse(raw) as Record<string, unknown>; } catch { return { state: "UNREADABLE", opsState: CANARY_TILE["UNREADABLE"], note }; }
  const outcome = r["outcome"], finished = typeof r["finishedAt"] === "string" ? Date.parse(r["finishedAt"]) : NaN;
  if (r["format"] !== "twins-canary-v1" || !(outcome === "PASSED" || outcome === "FAILED" || outcome === "REFUSED") || !Number.isFinite(finished)) return { state: "UNREADABLE", opsState: CANARY_TILE["UNREADABLE"], note };
  const ageSeconds = Math.max(0, Math.round((now - finished) / 1000));
  const state = outcome === "PASSED" && ageSeconds > CANARY_MAX_AGE_HOURS * 3600 ? "STALE" : outcome;
  const str = (v: unknown, n: number): string | null => (typeof v === "string" ? v.slice(0, n) : null);
  const stages = (Array.isArray(r["stages"]) ? (r["stages"] as Array<Record<string, unknown>>) : []).slice(0, 20).map((x) => ({ name: str(x["name"], 40) ?? "?", status: x["status"] === "PASSED" || x["status"] === "FAILED" ? x["status"] : "SKIPPED", ms: typeof x["ms"] === "number" ? Math.round(x["ms"]) : 0, detail: str(x["detail"], 300) ?? "" }));
  const f = r["failure"] as Record<string, unknown> | null, db = r["database"] as Record<string, unknown> | null;
  let history: Array<Record<string, unknown>> = [];
  try {
    history = (await readFile(join(statusDir, "canary-history.jsonl"), "utf8")).split("\n").filter(Boolean).slice(-10).reverse().map((l) => JSON.parse(l) as Record<string, unknown>)
      .map((h) => ({ outcome: h["outcome"] === "PASSED" || h["outcome"] === "FAILED" || h["outcome"] === "REFUSED" ? h["outcome"] : "FAILED", startedAt: str(h["startedAt"], 40), durationMs: typeof h["durationMs"] === "number" ? Math.round(h["durationMs"]) : null, failedStage: str((h["failure"] as Record<string, unknown> | null)?.["stage"], 40) }));
  } catch { history = []; }
  return {
    state, opsState: CANARY_TILE[state], startedAt: str(r["startedAt"], 40), finishedAt: new Date(finished).toISOString(), ageSeconds, maxAgeHours: CANARY_MAX_AGE_HOURS, durationMs: typeof r["durationMs"] === "number" ? Math.round(r["durationMs"]) : null,
    database: db ? { name: str(db["name"], 63), migrations: typeof db["migrations"] === "number" ? db["migrations"] : null } : null, dataSource: "SYNTHETIC",
    failure: f ? { stage: str(f["stage"], 40), message: str(f["message"], 300) } : null, stages, caveats: (Array.isArray(r["caveats"]) ? (r["caveats"] as unknown[]) : []).slice(0, 6).map((c) => str(c, 300) ?? ""),
    commit: str((r["code"] as Record<string, unknown> | null)?.["commit"], 40), history, note, latency: latencyOf(r["latency"]),
  };
}

/** CL-01 / TG-10 (Phase 9 step 27): each channel's newest messages of the window, typed by `telegram-message-type-v1`; the UNCLASSIFIED ones are listed for a person, with their reason. */
const TYPED_PER_CHANNEL = 500, REVIEW_LISTED = 10;
function messageTypesOf(typed: ReadonlyArray<{ externalId: string; at: string; text: string; isEdit: boolean; replyTo: number | null; parse: "claim" | "ambiguous" | "unsupported" | null }>): Record<string, unknown> {
  const byType: Record<string, number> = Object.fromEntries(MESSAGE_TYPES.map((t) => [t, 0])), review: Array<Record<string, unknown>> = [];
  for (const m of typed) { const t = liveMessageType(m); byType[t.type] = (byType[t.type] ?? 0) + 1; if (t.type === "UNCLASSIFIED" && review.length < REVIEW_LISTED) review.push({ externalId: m.externalId.slice(0, 40), at: m.at, reason: t.reason, relation: t.relation, excerpt: m.text.replace(/[\u0000-\u001f\u007f]+/g, " ").slice(0, 140) }); }
  return { version: MESSAGE_TYPE_VERSION, counted: typed.length, limit: TYPED_PER_CHANNEL, byType, review };
}
/** TG-14 / TG-15 (Phase 9 step 22): Telegram capture coverage, capture delay and message-sequence gaps over the last 7 days, from the stored rows only. */
export const CAPTURE_REPORT_DAYS = 7;
export async function captureView(db: Db, now: Date): Promise<Record<string, unknown>> {
  const from = new Date(now.getTime() - CAPTURE_REPORT_DAYS * 86_400_000);
  // the 200 most recently active channels are read; the 50 listed put warnings first (a busy database must never push a channel with a gap off the list)
  const rows = await captureCoverageRows(db, { from, to: now, perSourceLimit: 20_000, maxSources: 200, typedPerSource: TYPED_PER_CHANNEL });
  const typesOf = new Map(rows.map((r) => [`${r.sourceId ?? ""}|${r.channel}`, messageTypesOf(r.typed ?? [])] as const));
  const channels = problemsFirst(rows.map((r) => captureCoverage(r)), 50).map((c) => ({ ...c, messageTypes: typesOf.get(`${c.sourceId ?? ""}|${c.channel}`) ?? messageTypesOf([]) }));
  return { policyVersion: CAPTURE_COVERAGE_VERSION, window: { from: from.toISOString(), to: now.toISOString(), days: CAPTURE_REPORT_DAYS }, policy: { delayBudgetSeconds: CAPTURE_POLICY.delayBudgetSeconds, gapAlertMinIds: CAPTURE_POLICY.gapAlertMinIds }, channels,
    note: "From the stored messages only. An id that is not stored is shown as not stored, never as no message. The warnings cover the last 24 hours once the scheduler runs." };
}

// ---------------------------------------------------------------- routes
const RECONCILE_FIELDS = ["kind", "runId", "decision", "amountUsd", "evidenceKind", "evidenceRef", "reason", "idempotencyKey", "confirm"] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const STATUS_OF: Record<string, number> = { RECORDED: 201, DUPLICATE: 200, DENIED: 403, NOT_FOUND: 404, NOT_RECONCILABLE: 409 };

export function registerOpsRoutes(app: FastifyInstance, d: OpsDeps): void {
  const nowD = (): Date => (d.now ?? (() => new Date()))();
  const send = (reply: FastifyReply, e: unknown): FastifyReply => { const { status, body } = toErrorBody(e); return reply.code(status).send(body); };
  const admin = async (req: FastifyRequest): Promise<string> => { const p = requireAdmin(await requireSession(d.auth, req)); if (p.kind !== "user") throw new PlatformError("FORBIDDEN", "not permitted"); return p.userId; };
  const get = (path: string, h: (req: FastifyRequest, userId: string) => Promise<unknown>): void => {
    app.get(path, async (req, reply) => { try { const uid = await admin(req); const body = await h(req, uid); reply.header("cache-control", "no-store"); return { asOf: nowD().toISOString(), ...(body as object) }; } catch (e) { return send(reply, e); } });
  };
  get("/admin/operations/api", async () => apiView());
  get("/admin/operations/database", async () => databaseView(d));
  get("/admin/operations/redis", async () => redisView(d));
  get("/admin/operations/workers", async () => workersView(d, nowD().getTime()));
  get("/admin/operations/scheduler", async () => { const s = await section(() => schedulerView(d, nowD()), () => "HEALTHY", 5000); return s.data ?? { state: s.state, reason: s.reason }; });
  get("/admin/operations/providers", async (_req, uid) => {
    const integrations = await section(() => integrationSummary(d.db));
    const ai = await section(() => aiPlatformBreakdown(d.db, uid));
    const timeouts = (ai.data ?? []).filter((r) => r.outcome === "TIMEOUT" || r.outcome === "PROVIDER_ERROR" || r.outcome === "RATE_LIMITED").map((r) => ({ provider: r.provider, model: r.model, outcome: r.outcome, requests: r.requests }));
    return { integrations, providerOutcomes: { state: ai.state, timeouts }, note: "Authentication (auth_state) and ingestion (ingestion_state) are separate states, counted per provider; no instance, user or configuration is shown. Outcomes are this UTC month's." };
  });
  get("/admin/operations/budgets", async (_req, uid) => ({
    ai: await section(() => aiBudgetUsage(d.db, uid)), news: await section(() => platformBudgetUsage(d.db, uid)), uncertainSummary: await section(() => budgetUncertainSummary(d.db)),
    classes: { ACTUAL: "reported by the provider in the call", ESTIMATED: "reported tokens x a verified price (never shown as actual)", UNCERTAIN: "a call that may have been billed; kept at its worst case", RECONCILED: "an administrator's provider-evidenced amount that replaced an uncertain one" },
  }));
  get("/admin/operations/reservations", async (_req, uid) => ({ items: await budgetUncertainList(d.db, uid, 200), note: "Owners are pseudonyms (12 hex); no prompt, input, output or message is shown. Uncertain items stay counted at their worst case until reconciled." }));
  get("/admin/operations/reconciliations", async (_req, uid) => ({ items: await reconciliationLog(d.db, uid, 100) }));
  get("/admin/operations/alerts", async (req) => { const q = req.query as { state?: string }; const state = q.state === "OPEN" || q.state === "RESOLVED" ? q.state : undefined; return { alerts: await listAlerts(d.db, state ? { state, limit: 200 } : { limit: 200 }), rules: OPS_ALERT_RULES }; });
  get("/admin/operations/backups", async () => backupsView(d.statusDir, nowD().getTime()));
  get("/admin/operations/canary", async () => canaryView(d.statusDir, nowD().getTime()));
  get("/admin/operations/capture", async () => captureView(d.db, nowD()));
  get("/admin/operations/audit", async () => ({ events: rowsOf(await d.db.execute(sql`select id, created_at, event_type, entity_type, entity_id, actor_type, actor_id, metadata from audit_events where event_type like 'ops.alert.%' or event_type = 'budget.reconciliation_requested' order by created_at desc limit 200`)).map((r) => ({
    id: r["id"], at: new Date(r["created_at"] as string).toISOString(), eventType: r["event_type"], entityType: r["entity_type"], entityId: r["entity_id"], actorType: r["actor_type"], actorId: r["actor_id"], metadata: r["metadata"] })) }));
  get("/admin/operations/overview", async () => {
    const now = nowD(); const [w, s, db, rd, b, sum, al, cn] = await Promise.all([section(() => workersView(d, now.getTime()), () => "HEALTHY", 5000), section(() => schedulerView(d, now), () => "HEALTHY", 5000), section(() => databaseView(d), () => "HEALTHY", 5000),
      section(() => redisView(d)), section(() => backupsView(d.statusDir, now.getTime())), section(() => budgetUncertainSummary(d.db)), section(() => listAlerts(d.db, { state: "OPEN", limit: 200 })), section(() => canaryView(d.statusDir, now.getTime()))]);
    // Step 45: the host's free disk space. A reading that cannot be taken is UNKNOWN (never healthy); only numbers and codes are returned, never a path.
    const disk = d.hostDisk ? await d.hostDisk().catch(() => hostDiskVerdict({ readable: false, reason: "UNREADABLE" })) : null;
    const api = apiView();
    const dbState: OpsState = db.data ? worstState(((db.data["pools"] as Array<{ state: OpsState }>) ?? []).map((p) => p.state)) : "UNAVAILABLE";
    const redisState: OpsState = rd.data ? worstState(((rd.data["clients"] as Array<{ state: OpsState; configured: boolean }>) ?? []).filter((c) => c.configured).map((c) => c.state)) : "UNAVAILABLE";
    const schedState: OpsState = s.data && (s.data as { scheduler?: { verdict: { state: OpsState } } | null }).scheduler ? worstState([(s.data as { scheduler: { verdict: { state: OpsState } } }).scheduler.verdict.state, ...(((s.data["schedules"] as Array<{ state: string }>) ?? []).map((x) => (x.state === "DISABLED" ? "HEALTHY" : x.state) as OpsState))]) : s.state === "UNAVAILABLE" ? "UNAVAILABLE" : "UNKNOWN";
    const queueState: OpsState = w.data ? worstState(((w.data["queues"] as Array<{ verdict: { state: OpsState } }>) ?? []).map((q) => q.verdict.state)) : "UNAVAILABLE";
    const uncertain = (sum.data ?? []).filter((r) => r.category !== "AI_RECONCILED").reduce((a, r) => a + r.n, 0);
    const openAlerts = al.data ?? [];
    const backupState: OpsState = !b.data ? "UNAVAILABLE" : (b.data["local"] as { status: string }).status === "NOT_EXPORTED" ? "UNKNOWN" : (b.data["local"] as { status: string }).status === "OK" ? "HEALTHY" : "FAILED";
    const tiles = { api: { state: (api["errorRate"] as number) > 0.05 ? "DEGRADED" : "HEALTHY", requests: api["requests"], errorRate: api["errorRate"], p95Ms: (api["latencyMs"] as { p95: number | null }).p95 }, database: { state: dbState }, redis: { state: redisState },
      workers: { state: w.data ? (w.data["workerState"] as OpsState) : "UNAVAILABLE" }, queues: { state: queueState }, scheduler: { state: schedState }, budgets: { state: sum.state === "UNAVAILABLE" ? "UNAVAILABLE" : uncertain ? "DEGRADED" : "HEALTHY", uncertain },
      alerts: { state: al.state === "UNAVAILABLE" ? "UNAVAILABLE" : openAlerts.some((a) => a.severity === "CRITICAL") ? "FAILED" : openAlerts.length ? "DEGRADED" : "HEALTHY", open: openAlerts.length, critical: openAlerts.filter((a) => a.severity === "CRITICAL").length }, backups: { state: backupState },
      canary: { state: cn.data ? (cn.data["opsState"] as OpsState) : "UNAVAILABLE" } };
    const states = Object.values(tiles).map((t) => t.state as OpsState);
    if (!disk) return { overall: worstState(states), tiles };
    return { overall: worstState([...states, disk.state]), tiles: { ...tiles, host: { state: disk.state, level: disk.level, freeBytes: disk.freeBytes, totalBytes: disk.totalBytes, freePercent: disk.freePercent, policyVersion: disk.version } } };
  });

  // the ONE write: an evidenced reconciliation decision through the database door, audited in the same transaction
  app.post("/admin/operations/reservations/reconcile", async (req, reply) => {
    try {
      const uid = await admin(req);
      const b = req.body as Record<string, unknown> | null;
      if (typeof b !== "object" || b === null || Array.isArray(b)) throw new PlatformError("VALIDATION", "a JSON object is required");
      const extra = Object.keys(b).filter((k) => !(RECONCILE_FIELDS as readonly string[]).includes(k));
      if (extra.length) throw new PlatformError("VALIDATION", "unknown field", extra.map((k) => `not allowed: ${k.slice(0, 40)}`));
      if (b["confirm"] !== "RECONCILE") throw new PlatformError("VALIDATION", "confirmation required", ["confirm must be RECONCILE"]);
      const kind = b["kind"], runId = b["runId"], decision = b["decision"], amount = b["amountUsd"], ek = b["evidenceKind"], ref = b["evidenceRef"], reason = b["reason"], key = b["idempotencyKey"];
      if ((kind !== "AI" && kind !== "NEWS") || typeof runId !== "string" || !UUID.test(runId) || typeof decision !== "string" || typeof ek !== "string" || typeof ref !== "string" || typeof reason !== "string" || typeof key !== "string"
        || (amount !== undefined && amount !== null && (typeof amount !== "number" || !Number.isFinite(amount)))) throw new PlatformError("VALIDATION", "invalid field");
      const result = await reconcileBudget(d.db, uid, { kind, runId, decision: decision as never, amountUsd: typeof amount === "number" ? amount : null, evidenceKind: ek, evidenceRef: ref, reason, idempotencyKey: key });
      if (result === "RECORDED" || result === "DUPLICATE") return reply.code(STATUS_OF[result]!).send({ result });
      // a refusal is a platform error body (fixed message, the door's code as the one reason) so the BFF relays the exact refusal and nothing else
      const [error, message, code] = result === "DENIED" ? ["FORBIDDEN", "only an active administrator may reconcile", "DENIED"] : result === "NOT_FOUND" ? ["NOT_FOUND", "no such reservation", "NOT_FOUND"]
        : result === "NOT_RECONCILABLE" ? ["CONFLICT", "this reservation is not reconcilable (already decided, not uncertain, or too recent)", "NOT_RECONCILABLE"]
        : result.startsWith("REFUSED:") ? ["VALIDATION", "the reconciliation was refused", result.slice(8, 60)] : ["INTERNAL", "internal error", "UNKNOWN"];
      return reply.code(STATUS_OF[result] ?? (error === "VALIDATION" ? 422 : 500)).send({ error, message, reasons: [code] });
    } catch (e) { return send(reply, e); }
  });
}
