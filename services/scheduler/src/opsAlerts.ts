import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import type { Redis } from "ioredis";
import { Queue } from "bullmq";
import type { Db } from "@twins/database";
import { alertsAwaitingDelivery, armUndeliveredAlerts, signalChannelActivity, budgetUncertainSummary, captureCoverageRows, listHeartbeats, markAlertDelivery, raiseAlert, recentScheduleRuns, resolveAlertsExcept, firstSlots } from "@twins/database";
import { assessChannelSilence, assessFreshness, captureCoverage, captureFactsOf, evaluateOpsAlerts, FEED_FILE_KINDS, heartbeatVerdict, HOST_DISK_ALERT, hostDiskVerdict, queueVerdict, RULE, scheduleStatus, type AuditVerifyFacts, type CanaryFacts, type ExchangeCalendar, type FeedFacts, type HeartbeatRow, type HostDiskVerdict, type PublishedSchedule, type QueueProgress, type OpsAlertCandidate, type ProviderReconciliationFacts } from "@twins/shared";
import { buildAlert, type AlertContext, type AlertSender } from "@twins/alerting";

/**
 * R3: the operational alert evaluator (the scheduler's ops_alert_evaluation job, every minute by default). Facts are read from the database (heartbeats, schedule history, the uncertain-spend summary),
 * Redis (queue counts) and the exported backup status; the pure rules (packages/shared/src/ops/alertRules.ts) turn them into candidates; this module owns the lifecycle:
 *  - DEDUPLICATION: one OPEN row per (rule, subject), occurrences counted;  COOLDOWN: a rule+subject resolved within its cooldown is re-opened in place, NOT re-delivered;
 *  - RESOLUTION: an OPEN alert whose condition is absent at evaluation is RESOLVED;  ESCALATION: a higher severity re-arms delivery;
 *  - DELIVERY: an alert whose rule is external goes to the configured AlertSender; DELIVERED is recorded ONLY when the sender confirms (send() === true). No sender configured => NOT_CONFIGURED,
 *    never "sent". Failed deliveries are retried with back-off up to 5 attempts. In-app (the row itself) and external delivery are separate states;
 *  - AUDIT: every OPENED / REOPENED / ESCALATED / RESOLVED transition and every delivery outcome is an audit_events row (codes and ids only).
 * Step 45: the host disk (host-disk-policy-v1) is one more fact, read by the injected `hostDisk` probe on every evaluation. A reading that cannot be taken raises ops.host.disk_unreadable and keeps an
 * already OPEN ops.host.disk_low open: an unreadable disk is not evidence that space came back.
 */
type X = Pick<Db, "execute" | "transaction">;
export interface OpsAlertDeps { /** T4 (T-1): trading hours of silence before a followed SIGNAL channel alerts (null or absent: the rule is off). */ channelSilenceHours?: number | null; db: X; redis: Redis | null; sender: AlertSender | null; context: AlertContext; statusDir: string | null; /** GR-15: the owner feed directory (TWINS_OWNER_FEED_DIR), read only; null: no feed rule */ feedDir?: string | null; /** Step 45: reads and judges the host's free disk space (never throws); absent: no disk rule */ hostDisk?: () => Promise<HostDiskVerdict>; /** Step 45 (GR-01): the pairs of providers with STORED observations of the same instrument, already judged (packages/dataquality; reads the database only, never a provider); absent: no reconciliation rule */ providerReconciliation?: (now: Date) => Promise<ProviderReconciliationFacts[]>; calendar: ExchangeCalendar; schedules: () => PublishedSchedule[]; schedulerStartedAt: Date; expectedComponents: string[]; queues: readonly string[]; now?: () => Date; log: (event: string, fields: Record<string, unknown>) => void }
export interface OpsAlertReport { candidates: number; opened: number; touched: number; resolved: number; delivered: number; deliveryFailed: number; notConfigured: number; inputsUnavailable: string[]; /** SA-12: alerts raised before a destination existed, re-armed for delivery this pass */ armed?: number }

const audit = (db: Pick<Db, "execute">, type: string, alertId: string, meta: Record<string, string | number | boolean | null>): Promise<unknown> =>
  db.execute(sql`insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) values (gen_random_uuid(), ${type}, 'ops_alert', ${alertId}::uuid, 'system', 'scheduler', ${JSON.stringify(meta)}::jsonb)`);

async function readBackup(statusDir: string | null): Promise<{ exported: boolean; lastOkAt: string | null; lastAttemptOk: boolean | null }> {
  if (!statusDir) return { exported: false, lastOkAt: null, lastAttemptOk: null };
  try {
    const j = JSON.parse(await readFile(join(statusDir, "backup.json"), "utf8")) as { ok?: unknown; epoch?: unknown; last_ok_epoch?: unknown; ts?: unknown };
    const okEpoch = typeof j.last_ok_epoch === "number" ? j.last_ok_epoch : j.ok === true && typeof j.epoch === "number" ? j.epoch : null;
    return { exported: true, lastOkAt: okEpoch ? new Date(okEpoch * 1000).toISOString() : null, lastAttemptOk: typeof j.ok === "boolean" ? j.ok : null };
  } catch { return { exported: false, lastOkAt: null, lastAttemptOk: null }; }
}

/** GR-11: the canary's status file. Absent: the canary has never run on this host (not yet scheduled), which raises nothing. */
async function readCanary(statusDir: string | null): Promise<CanaryFacts> {
  if (!statusDir) return { present: false, readable: false, outcome: null, finishedAt: null, failedStage: null };
  let raw: string;
  try { raw = await readFile(join(statusDir, "canary.json"), "utf8"); } catch { return { present: false, readable: false, outcome: null, finishedAt: null, failedStage: null }; }
  try {
    const j = JSON.parse(raw) as { format?: unknown; outcome?: unknown; finishedAt?: unknown; failure?: { stage?: unknown } | null; latency?: { overBudget?: unknown } | null };
    const outcome = j.outcome === "PASSED" || j.outcome === "FAILED" || j.outcome === "REFUSED" ? j.outcome : null, finished = typeof j.finishedAt === "string" && Number.isFinite(Date.parse(j.finishedAt)) ? j.finishedAt : null;
    if (j.format !== "twins-canary-v1" || !outcome || !finished) return { present: true, readable: false, outcome: null, finishedAt: null, failedStage: null };
    // XC-06 (step 20): the stages of this run that went over their stated budget (an older result has no latency verdict: none)
    const over = Array.isArray(j.latency?.overBudget) ? (j.latency?.overBudget as Array<{ stage?: unknown }>).map((o) => (typeof o?.stage === "string" ? o.stage.slice(0, 40) : null)).filter((x): x is string => x !== null).slice(0, 20) : [];
    return { present: true, readable: true, outcome, finishedAt: finished, failedStage: typeof j.failure?.stage === "string" ? j.failure.stage.slice(0, 40) : null, overBudget: over };
  } catch { return { present: true, readable: false, outcome: null, finishedAt: null, failedStage: null }; }
}
/** Phase C (BE-25): the audit-chain verification's status file, as scripts/ops/verify-audit-chain.ts --status-file writes it ({ ok, ts, epoch, last_ok_epoch, first_failure }). Absent: never run here (no alert). */
export async function readAuditVerify(statusDir: string | null): Promise<AuditVerifyFacts> {
  const none: AuditVerifyFacts = { present: false, readable: false, ok: null, ts: null, lastOkAt: null, firstFailure: null };
  if (!statusDir) return none;
  let raw: string;
  try { raw = await readFile(join(statusDir, "audit-verify.json"), "utf8"); } catch { return none; }
  try {
    const j = JSON.parse(raw) as { ok?: unknown; ts?: unknown; epoch?: unknown; last_ok_epoch?: unknown; first_failure?: unknown };
    if (typeof j.ok !== "boolean" || typeof j.epoch !== "number") return { ...none, present: true };
    const okEpoch = typeof j.last_ok_epoch === "number" ? j.last_ok_epoch : j.ok ? j.epoch : null;
    return { present: true, readable: true, ok: j.ok, ts: new Date(j.epoch * 1000).toISOString(), lastOkAt: okEpoch ? new Date(okEpoch * 1000).toISOString() : null, firstFailure: typeof j.first_failure === "string" ? j.first_failure.replace(/[^A-Za-z0-9_.:-]/g, "").slice(0, 60) : null };
  } catch { return { ...none, present: true }; }
}
/** GR-15: each owner-feed file this host produces, judged by freshness-policy-v1 on the data's OWN time (as_of). A file is re-read only when its size or modification time changes. */
const feedAsOf = new Map<string, { mtimeMs: number; size: number; asOf: string | null }>();
async function readFeeds(feedDir: string | null | undefined, now: Date, calendar: ExchangeCalendar): Promise<FeedFacts[]> {
  if (!feedDir) return [];
  const out: FeedFacts[] = [];
  for (const [file, kind] of FEED_FILE_KINDS) {
    const p = join(feedDir, file);
    let st; try { st = await stat(p); } catch { continue; } // not produced on this host: nothing to judge
    if (!st.isFile() || st.size > 64 * 1024 * 1024) continue;
    let c = feedAsOf.get(p);
    if (!c || c.mtimeMs !== st.mtimeMs || c.size !== st.size) {
      let asOf: string | null = null;
      try { const j = JSON.parse(await readFile(p, "utf8")) as { as_of?: unknown }; asOf = typeof j.as_of === "string" && Number.isFinite(Date.parse(j.as_of)) ? new Date(Date.parse(j.as_of)).toISOString() : null; } catch { asOf = null; }
      c = { mtimeMs: st.mtimeMs, size: st.size, asOf }; feedAsOf.set(p, c);
    }
    const v = assessFreshness({ kind, asOf: c.asOf, now, calendar });
    out.push({ file, kind, state: v.state, ageSeconds: v.ageSeconds, thresholdSeconds: v.thresholdSeconds, session: v.session });
  }
  return out;
}

async function liveQueue(redis: Redis, name: string): Promise<{ name: string; available: boolean; waiting?: number; active?: number; workers?: number; oldestWaitingAt?: string | null }> {
  const q = new Queue(name, { connection: redis });
  q.on("error", () => undefined); // a Redis error while this short-lived handle is open is reported below as "not available", not printed once per reconnect attempt
  try {
    const [c, workers, oldest] = await Promise.all([q.getJobCounts("waiting", "active"), q.getWorkersCount(), q.getJobs(["waiting"], 0, 0, true)]);
    return { name, available: true, waiting: c["waiting"] ?? 0, active: c["active"] ?? 0, workers, oldestWaitingAt: oldest[0]?.timestamp ? new Date(oldest[0].timestamp).toISOString() : null };
  } catch { return { name, available: false }; } finally { await q.close().catch(() => undefined); }
}

export async function evaluateOpsAlertsOnce(d: OpsAlertDeps): Promise<OpsAlertReport> {
  const now = (d.now ?? (() => new Date()))(); const unavailable: string[] = [];
  const hbs = await listHeartbeats(d.db).catch(() => { unavailable.push("heartbeats"); return []; });
  const dbNow = hbs[0] ? Date.parse(hbs[0].dbNow) : now.getTime();
  const components = d.expectedComponents.map((component) => {
    const mine = hbs.filter((h) => h.component === component).sort((a, z) => Date.parse(z.lastBeatAt) - Date.parse(a.lastBeatAt));
    const newest = (mine.find((h) => h.state !== "STOPPED") ?? mine[0] ?? null) as unknown as HeartbeatRow | null;
    return { component, instanceId: null, verdict: heartbeatVerdict(newest, dbNow) };
  });
  const reports: QueueProgress[] = hbs.filter((h) => h.component === "worker" && dbNow - Date.parse(h.lastBeatAt) < 120_000).flatMap((h) => ((h.details as { queues?: QueueProgress[] }).queues ?? []));
  let redisOk = false; const queues: Array<{ name: string; verdict: ReturnType<typeof queueVerdict> }> = [];
  if (d.redis) {
    try { redisOk = (await Promise.race([d.redis.ping(), new Promise<never>((_, r) => setTimeout(() => r(new Error("timeout")), 2000))])) === "PONG"; } catch { redisOk = false; }
    if (redisOk) for (const name of d.queues) queues.push({ name, verdict: queueVerdict(await liveQueue(d.redis, name), reports.filter((r) => r.name === name), dbNow) });
  }
  const history = await recentScheduleRuns(d.db, new Date(now.getTime() - 24 * 3600_000).toISOString(), 5000).catch(() => { unavailable.push("schedule_runs"); return []; });
  const first = await firstSlots(d.db).catch(() => ({} as Record<string, string>));
  const schedules = d.schedules().map((p) => scheduleStatus(p, history, now, d.calendar, first[p.id] ? new Date(first[p.id]!) : d.schedulerStartedAt));
  const budgets = await budgetUncertainSummary(d.db).catch(() => { unavailable.push("budget_summary"); return null; });
  const backup = await readBackup(d.statusDir);
  const auditVerify = await readAuditVerify(d.statusDir); // Phase C (BE-25)
  const canary = await readCanary(d.statusDir), feeds = await readFeeds(d.feedDir, now, d.calendar);
  // Step 22 (TG-14): capture gaps and delay over the last 24 h, from the stored rows; unreadable = an unavailable input (nothing resolves on it)
  const capture = await captureCoverageRows(d.db, { from: new Date(now.getTime() - 24 * 3600_000), to: now, perSourceLimit: 20_000, maxSources: 200 })
    .then((rows) => rows.map((r) => captureFactsOf(captureCoverage(r)))).catch(() => { unavailable.push("capture_coverage"); return undefined; });
  // Step 45: the host disk. The probe never throws by contract; if an injected one does, the reading is UNKNOWN (never OK)
  const hostDisk = d.hostDisk ? await d.hostDisk().catch(() => hostDiskVerdict({ readable: false, reason: "UNREADABLE" })) : undefined;
  // Step 45 (GR-01): provider reconciliation over STORED observations (no provider call); unreadable = an unavailable input (nothing resolves on it)
  const reconciliation = d.providerReconciliation ? await d.providerReconciliation(now).catch(() => { unavailable.push("provider_reconciliation"); return undefined; }) : undefined;
  // T4 (T-1): followed SIGNAL channels that posted nothing for N trading hours (signal-channel-silence-v1); unreadable = an unavailable input (nothing resolves on it)
  const channelSilence = d.channelSilenceHours ? await signalChannelActivity(d.db).then((rows) => assessChannelSilence(rows, now, d.calendar, d.channelSilenceHours as number)).catch(() => { unavailable.push("signal_channels"); return undefined; }) : undefined;
  const candidates: OpsAlertCandidate[] = evaluateOpsAlerts({ now: now.getTime(), components, queues, schedules, budgets, backup, redisOk: d.redis ? redisOk : true, canary, audit: auditVerify, feeds, ...(capture ? { capture } : {}), ...(channelSilence ? { channelSilence } : {}), ...(hostDisk ? { hostDisk } : {}), ...(reconciliation ? { reconciliation } : {}) });
  const r: OpsAlertReport = { candidates: candidates.length, opened: 0, touched: 0, resolved: 0, delivered: 0, deliveryFailed: 0, notConfigured: 0, inputsUnavailable: unavailable };

  for (const c of candidates) {
    const rule = RULE[c.ruleId]!;
    await d.db.transaction(async (tx) => {
      const { alert, transition } = await raiseAlert(tx as unknown as X, { ...c, cooldownMs: rule.cooldownMs, deliveryWanted: rule.external && c.severity !== "INFO", senderConfigured: d.sender !== null });
      if (transition === "TOUCHED") { r.touched += 1; return; }
      r.opened += 1;
      await audit(tx as unknown as X, `ops.alert.${transition.toLowerCase()}`, alert.id, { rule: c.ruleId, severity: alert.severity, delivery: alert.deliveryState });
    });
  }
  if (!unavailable.length) { // never resolve on missing inputs: an unreadable fact is not evidence that a condition cleared
    const stillFiring = candidates.map((c) => ({ ruleId: c.ruleId, subject: c.subject }));
    if (hostDisk?.level === "UNKNOWN") stillFiring.push({ ...HOST_DISK_ALERT }); // an unreadable disk does not resolve a low-disk alert
    const resolved = await resolveAlertsExcept(d.db, stillFiring);
    for (const a of resolved) await audit(d.db, "ops.alert.resolved", a.id, { rule: a.ruleId, occurrences: a.occurrences });
    r.resolved = resolved.length;
  }
  // external delivery: only what the sender CONFIRMS is DELIVERED
  if (d.sender) {
    // SA-12: alerts raised while no destination existed (before this host had one, or by the worker, which sends nothing) are owed a delivery now
    for (const a of await armUndeliveredAlerts(d.db)) { r.armed = (r.armed ?? 0) + 1; await audit(d.db, "ops.alert.delivery_armed", a.id, { rule: a.ruleId, severity: a.severity }); }
    for (const a of await alertsAwaitingDelivery(d.db, 5, 5 * 60_000)) {
      const payload = buildAlert({ event: a.ruleId.replace(/[^a-z0-9_.]/g, "_").slice(0, 60), severity: a.severity, code: a.ruleId.split(".").slice(-1)[0] ?? "ops_alert", summary: a.summary, details: { ...a.details, kind: a.subject.slice(0, 60) } }, d.context, now);
      let ok = false; try { ok = await d.sender.send(payload); } catch { ok = false; }
      await markAlertDelivery(d.db, a.id, ok);
      await audit(d.db, ok ? "ops.alert.delivered" : "ops.alert.delivery_failed", a.id, { rule: a.ruleId, attempt: a.deliveryAttempts + 1, destination: d.sender.label.replace(/[^A-Za-z0-9_.:-]/g, "").slice(0, 60) });
      if (ok) r.delivered += 1; else r.deliveryFailed += 1;
    }
  } else r.notConfigured = candidates.filter((c) => RULE[c.ruleId]!.external).length;
  d.log("ops.alerts.evaluated", { ...r, inputsUnavailable: unavailable.join(","), ...(hostDisk ? { hostDisk: hostDisk.level } : {}) });
  return r;
}
