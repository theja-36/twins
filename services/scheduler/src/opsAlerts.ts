import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import type { Redis } from "ioredis";
import { Queue } from "bullmq";
import type { Db } from "@twins/database";
import { alertsAwaitingDelivery, budgetUncertainSummary, listHeartbeats, markAlertDelivery, raiseAlert, recentScheduleRuns, resolveAlertsExcept, firstSlots } from "@twins/database";
import { evaluateOpsAlerts, heartbeatVerdict, queueVerdict, RULE, scheduleStatus, type ExchangeCalendar, type HeartbeatRow, type PublishedSchedule, type QueueProgress, type OpsAlertCandidate } from "@twins/shared";
import { buildAlert, type AlertContext, type AlertSender } from "@twins/alerting";

/**
 * R3: the operational alert evaluator (the scheduler's ops_alert_evaluation job, every minute by default). Facts are read from the database (heartbeats, schedule history, the uncertain-spend summary),
 * Redis (queue counts) and the exported backup status; the pure rules (packages/shared/src/ops/alertRules.ts) turn them into candidates; this module owns the lifecycle:
 *  - DEDUPLICATION: one OPEN row per (rule, subject), occurrences counted;  COOLDOWN: a rule+subject resolved within its cooldown is re-opened in place, NOT re-delivered;
 *  - RESOLUTION: an OPEN alert whose condition is absent at evaluation is RESOLVED;  ESCALATION: a higher severity re-arms delivery;
 *  - DELIVERY: an alert whose rule is external goes to the configured AlertSender; DELIVERED is recorded ONLY when the sender confirms (send() === true). No sender configured => NOT_CONFIGURED,
 *    never "sent". Failed deliveries are retried with back-off up to 5 attempts. In-app (the row itself) and external delivery are separate states;
 *  - AUDIT: every OPENED / REOPENED / ESCALATED / RESOLVED transition and every delivery outcome is an audit_events row (codes and ids only).
 */
type X = Pick<Db, "execute" | "transaction">;
export interface OpsAlertDeps { db: X; redis: Redis | null; sender: AlertSender | null; context: AlertContext; statusDir: string | null; calendar: ExchangeCalendar; schedules: () => PublishedSchedule[]; schedulerStartedAt: Date; expectedComponents: string[]; queues: readonly string[]; now?: () => Date; log: (event: string, fields: Record<string, unknown>) => void }
export interface OpsAlertReport { candidates: number; opened: number; touched: number; resolved: number; delivered: number; deliveryFailed: number; notConfigured: number; inputsUnavailable: string[] }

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

async function liveQueue(redis: Redis, name: string): Promise<{ name: string; available: boolean; waiting?: number; active?: number; workers?: number; oldestWaitingAt?: string | null }> {
  const q = new Queue(name, { connection: redis });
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
  const candidates: OpsAlertCandidate[] = evaluateOpsAlerts({ now: now.getTime(), components, queues, schedules, budgets, backup, redisOk: d.redis ? redisOk : true });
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
    const resolved = await resolveAlertsExcept(d.db, candidates.map((c) => ({ ruleId: c.ruleId, subject: c.subject })));
    for (const a of resolved) await audit(d.db, "ops.alert.resolved", a.id, { rule: a.ruleId, occurrences: a.occurrences });
    r.resolved = resolved.length;
  }
  // external delivery: only what the sender CONFIRMS is DELIVERED
  if (d.sender) {
    for (const a of await alertsAwaitingDelivery(d.db, 5, 5 * 60_000)) {
      const payload = buildAlert({ event: a.ruleId.replace(/[^a-z0-9_.]/g, "_").slice(0, 60), severity: a.severity, code: a.ruleId.split(".").slice(-1)[0] ?? "ops_alert", summary: a.summary, details: { ...a.details, kind: a.subject.slice(0, 60) } }, d.context, now);
      let ok = false; try { ok = await d.sender.send(payload); } catch { ok = false; }
      await markAlertDelivery(d.db, a.id, ok);
      await audit(d.db, ok ? "ops.alert.delivered" : "ops.alert.delivery_failed", a.id, { rule: a.ruleId, attempt: a.deliveryAttempts + 1, destination: d.sender.label.replace(/[^A-Za-z0-9_.:-]/g, "").slice(0, 60) });
      if (ok) r.delivered += 1; else r.deliveryFailed += 1;
    }
  } else r.notConfigured = candidates.filter((c) => RULE[c.ruleId]!.external).length;
  d.log("ops.alerts.evaluated", { ...r, inputsUnavailable: unavailable.join(",") });
  return r;
}
