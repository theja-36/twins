import { sql } from "drizzle-orm";
import type { Db } from "../client";
import { withUser } from "../withUser";

/**
 * R3 (migration 0063): persistence of the operational tables and the budget-reconciliation doors.
 *  - heartbeats: each process upserts ITS OWN row; the database stamps db_role (a trigger), so the reader sees which role wrote it.
 *  - schedule runs: a slot is CLAIMED by inserting it (UNIQUE (schedule_id, slot)): exactly one claimant runs it, even with two schedulers; MISSED slots are recorded, never silently skipped.
 *  - alerts: one OPEN row per (rule, subject); occurrences are counted; resolution and re-opening inside the cooldown keep one row; delivery state is what the SENDER confirmed.
 *  - reconciliation: only through the SECURITY DEFINER doors, under the administrator's own session binding, with an audit row in the SAME transaction (refusals are audited too).
 */
type X = Pick<Db, "execute">;
const x = (tx: unknown): X => tx as X;
const rowsOf = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Array<Record<string, unknown>>;
const iso = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(v as string).toISOString());
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

// ---------------------------------------------------------------- heartbeats
export interface HeartbeatInput { component: string; instanceId: string; pid: number | null; version: string | null; startedAt: Date; state: "STARTING" | "RUNNING" | "DRAINING" | "STOPPED"; details: Record<string, unknown> }
export interface HeartbeatRecord { component: string; instanceId: string; dbRole: string; pid: number | null; version: string | null; startedAt: string; lastBeatAt: string; beats: number; state: HeartbeatInput["state"]; details: Record<string, unknown>; dbNow: string }
const MAX_DETAILS = 15_000;
/** Keeps the details under the column's size check: drops the bulkiest arrays first rather than failing the beat. */
export function boundDetails(d: Record<string, unknown>): Record<string, unknown> {
  let out = { ...d };
  for (const k of ["notes", "schedules", "loops", "queues"]) { if (JSON.stringify(out).length <= MAX_DETAILS) break; const v = out[k]; if (Array.isArray(v)) out = { ...out, [k]: v.slice(0, 4), truncated: true }; }
  if (JSON.stringify(out).length > MAX_DETAILS) out = { intervalMs: d["intervalMs"] ?? null, truncated: true };
  return out;
}
export async function upsertHeartbeat(db: X, h: HeartbeatInput): Promise<void> {
  await db.execute(sql`insert into ops_process_heartbeats (component, instance_id, pid, version, started_at, last_beat_at, beats, state, details)
    values (${h.component}, ${h.instanceId}, ${h.pid}, ${h.version}, ${h.startedAt.toISOString()}::timestamptz, now(), 1, ${h.state}, ${JSON.stringify(boundDetails(h.details))}::jsonb)
    on conflict (component, instance_id) do update set pid = excluded.pid, version = excluded.version, started_at = excluded.started_at, last_beat_at = now(), beats = ops_process_heartbeats.beats + 1, state = excluded.state, details = excluded.details`);
}
/** Every recorded instance, newest beat first within each component. The default is the store's maximum (500): every restart adds a row, and a smaller page cut the newer components' rows
 * off once one component had many (27 Nov 2026 audit, D-1); the readers decide what is current (`replacedInstances`). */
export async function listHeartbeats(db: X, limit = 500): Promise<HeartbeatRecord[]> {
  return rowsOf(await db.execute(sql`select h.*, now() as db_now from ops_process_heartbeats h order by h.component, h.last_beat_at desc limit ${Math.min(Math.max(limit, 1), 500)}`)).map((r) => ({
    component: r["component"] as string, instanceId: r["instance_id"] as string, dbRole: r["db_role"] as string, pid: num(r["pid"]), version: (r["version"] as string | null) ?? null, startedAt: iso(r["started_at"])!, lastBeatAt: iso(r["last_beat_at"])!,
    beats: Number(r["beats"]), state: r["state"] as HeartbeatInput["state"], details: (r["details"] ?? {}) as Record<string, unknown>, dbNow: iso(r["db_now"])! }));
}

// ---------------------------------------------------------------- schedule runs
export type RunOutcome = "RUNNING" | "RAN" | "SKIPPED_BY_SAFETY" | "SKIPPED_BY_POLICY" | "FAILED" | "MISSED";
export interface ScheduleRunRecord { id: string; scheduleId: string; slot: string; instanceId: string; dbRole: string; outcome: RunOutcome; catchUp: boolean; startedAt: string; finishedAt: string | null; durationMs: number | null; errorCode: string | null }
const mapRun = (r: Record<string, unknown>): ScheduleRunRecord => ({ id: r["id"] as string, scheduleId: r["schedule_id"] as string, slot: iso(r["slot"])!, instanceId: r["instance_id"] as string, dbRole: r["db_role"] as string, outcome: r["outcome"] as RunOutcome,
  catchUp: r["catch_up"] === true, startedAt: iso(r["started_at"])!, finishedAt: iso(r["finished_at"]), durationMs: num(r["duration_ms"]), errorCode: (r["error_code"] as string | null) ?? null });
/** Claims one slot. Returns the run id when THIS caller owns it, null when another claimant (or an earlier run) already holds it. */
export async function claimScheduleSlot(db: X, c: { scheduleId: string; slot: Date; instanceId: string; catchUp: boolean }): Promise<string | null> {
  const r = rowsOf(await db.execute(sql`insert into ops_schedule_runs (schedule_id, slot, instance_id, outcome, catch_up) values (${c.scheduleId}, ${c.slot.toISOString()}::timestamptz, ${c.instanceId}, 'RUNNING', ${c.catchUp})
    on conflict (schedule_id, slot) do nothing returning id`));
  return (r[0]?.["id"] as string | undefined) ?? null;
}
export async function finishScheduleRun(db: X, id: string, f: { outcome: Exclude<RunOutcome, "RUNNING" | "MISSED">; durationMs: number; errorCode: string | null }): Promise<boolean> {
  const code = f.errorCode && /^[A-Za-z0-9_]{1,60}$/.test(f.errorCode) ? f.errorCode : f.errorCode ? "ERROR" : null;
  const r = rowsOf(await db.execute(sql`update ops_schedule_runs set outcome = ${f.outcome}, finished_at = now(), duration_ms = ${Math.max(0, Math.round(f.durationMs))}, error_code = ${code} where id = ${id}::uuid and outcome = 'RUNNING' returning id`));
  return r.length === 1;
}
/** Records slots that nobody ran (bounded by the caller). Existing rows are kept as they are. Returns how many were recorded now. */
export async function recordMissedSlots(db: X, scheduleId: string, slots: Date[], instanceId: string, errorCode: string): Promise<number> {
  if (!slots.length) return 0;
  const arr = `{${slots.map((s) => s.toISOString()).join(",")}}`;
  const r = rowsOf(await db.execute(sql`insert into ops_schedule_runs (schedule_id, slot, instance_id, outcome, finished_at, duration_ms, error_code)
    select ${scheduleId}, s, ${instanceId}, 'MISSED', now(), 0, ${errorCode} from unnest(${arr}::timestamptz[]) s on conflict (schedule_id, slot) do nothing returning id`));
  return r.length;
}
/** A RUNNING row whose claimant died (no heartbeat from that instance any more) is closed as FAILED (ABANDONED): the slot is never re-run blindly. */
export async function abandonStaleRuns(db: X, olderThanMs: number, aliveInstances: string[]): Promise<number> {
  const arr = `{${aliveInstances.map((s) => `"${s.replace(/"/g, "")}"`).join(",")}}`;
  const r = rowsOf(await db.execute(sql`update ops_schedule_runs set outcome = 'FAILED', finished_at = now(), error_code = 'ABANDONED', duration_ms = (extract(epoch from now() - started_at) * 1000)::integer
    where outcome = 'RUNNING' and started_at < now() - make_interval(secs => ${Math.round(olderThanMs / 1000)}) and not (instance_id = any (${arr}::text[])) returning id`));
  return r.length;
}
export async function latestSlot(db: X, scheduleId: string): Promise<Date | null> {
  const r = rowsOf(await db.execute(sql`select max(slot) as s from ops_schedule_runs where schedule_id = ${scheduleId}`));
  return r[0]?.["s"] ? new Date(r[0]["s"] as string) : null;
}
export async function recentScheduleRuns(db: X, sinceIso: string, limit = 2000): Promise<ScheduleRunRecord[]> {
  return rowsOf(await db.execute(sql`select * from ops_schedule_runs where slot >= ${sinceIso}::timestamptz order by slot desc limit ${Math.min(Math.max(limit, 1), 5000)}`)).map(mapRun);
}
export async function firstSlots(db: X): Promise<Record<string, string>> {
  return Object.fromEntries(rowsOf(await db.execute(sql`select schedule_id, min(slot) as s from ops_schedule_runs group by 1`)).map((r) => [r["schedule_id"] as string, iso(r["s"])!]));
}

// ---------------------------------------------------------------- alerts
export type AlertSeverity = "INFO" | "WARNING" | "CRITICAL";
export type DeliveryState = "NOT_CONFIGURED" | "NOT_REQUIRED" | "PENDING" | "DELIVERED" | "FAILED";
export interface AlertRecord { id: string; ruleId: string; subject: string; severity: AlertSeverity; state: "OPEN" | "RESOLVED"; firstSeenAt: string; lastSeenAt: string; resolvedAt: string | null; occurrences: number; summary: string; details: Record<string, unknown>; deliveryState: DeliveryState; deliveryAttempts: number; lastDeliveryAt: string | null; deliveredAt: string | null; dbRole: string }
const mapAlert = (r: Record<string, unknown>): AlertRecord => ({ id: r["id"] as string, ruleId: r["rule_id"] as string, subject: r["subject"] as string, severity: r["severity"] as AlertSeverity, state: r["state"] as AlertRecord["state"], firstSeenAt: iso(r["first_seen_at"])!, lastSeenAt: iso(r["last_seen_at"])!,
  resolvedAt: iso(r["resolved_at"]), occurrences: Number(r["occurrences"]), summary: r["summary"] as string, details: (r["details"] ?? {}) as Record<string, unknown>, deliveryState: r["delivery_state"] as DeliveryState, deliveryAttempts: Number(r["delivery_attempts"]), lastDeliveryAt: iso(r["last_delivery_at"]), deliveredAt: iso(r["delivered_at"]), dbRole: r["db_role"] as string });
const SEV: Record<AlertSeverity, number> = { INFO: 0, WARNING: 1, CRITICAL: 2 };
export type AlertTransition = "OPENED" | "REOPENED" | "TOUCHED" | "ESCALATED";
/**
 * Raises (or refreshes) one alert. An OPEN row for the same rule+subject is TOUCHED (occurrences+1; ESCALATED when the severity rises, which re-arms delivery). A row RESOLVED inside the cooldown is
 * REOPENED in place without re-delivery (flapping does not notify twice). Otherwise a new OPENED row. Runs in one statement sequence under the caller's transaction.
 */
export async function raiseAlert(db: X, a: { ruleId: string; subject: string; severity: AlertSeverity; summary: string; details: Record<string, unknown>; cooldownMs: number; deliveryWanted: boolean; senderConfigured: boolean }): Promise<{ alert: AlertRecord; transition: AlertTransition }> {
  const open = rowsOf(await db.execute(sql`select * from ops_alerts where rule_id = ${a.ruleId} and subject = ${a.subject} and state = 'OPEN' for update`))[0];
  const initial: DeliveryState = !a.deliveryWanted ? "NOT_REQUIRED" : a.senderConfigured ? "PENDING" : "NOT_CONFIGURED";
  if (open) {
    const escalate = SEV[a.severity] > SEV[open["severity"] as AlertSeverity];
    // an escalation re-arms delivery for the higher severity (delivery is owed again); a plain touch keeps the delivery record as it is
    const r = rowsOf(await db.execute(escalate
      ? sql`update ops_alerts set last_seen_at = now(), occurrences = occurrences + 1, severity = ${a.severity}, summary = ${a.summary}, details = ${JSON.stringify(a.details)}::jsonb, delivery_state = ${initial}, delivered_at = null where id = ${open["id"] as string}::uuid returning *`
      : sql`update ops_alerts set last_seen_at = now(), occurrences = occurrences + 1, summary = ${a.summary}, details = ${JSON.stringify(a.details)}::jsonb where id = ${open["id"] as string}::uuid returning *`));
    return { alert: mapAlert(r[0]!), transition: escalate ? "ESCALATED" : "TOUCHED" };
  }
  const recent = rowsOf(await db.execute(sql`select * from ops_alerts where rule_id = ${a.ruleId} and subject = ${a.subject} and state = 'RESOLVED' and resolved_at > now() - make_interval(secs => ${Math.round(a.cooldownMs / 1000)}) order by resolved_at desc limit 1 for update`))[0];
  if (recent) {
    const r = rowsOf(await db.execute(sql`update ops_alerts set state = 'OPEN', resolved_at = null, last_seen_at = now(), occurrences = occurrences + 1, summary = ${a.summary}, details = ${JSON.stringify(a.details)}::jsonb where id = ${recent["id"] as string}::uuid returning *`));
    return { alert: mapAlert(r[0]!), transition: "REOPENED" };
  }
  const r = rowsOf(await db.execute(sql`insert into ops_alerts (rule_id, subject, severity, state, summary, details, delivery_state) values (${a.ruleId}, ${a.subject}, ${a.severity}, 'OPEN', ${a.summary}, ${JSON.stringify(a.details)}::jsonb, ${initial}) returning *`));
  return { alert: mapAlert(r[0]!), transition: "OPENED" };
}
/** Resolves every OPEN operational alert (`ops.*`) whose (rule, subject) is not in `stillFiring`. Returns the resolved rows. Security alerts (`security.*`, migration 0081) are raised by the database and
 *  resolved only by the worker's security monitor, never here. */
export async function resolveAlertsExcept(db: X, stillFiring: Array<{ ruleId: string; subject: string }>): Promise<AlertRecord[]> {
  const keys = `{${stillFiring.map((k) => `"${`${k.ruleId}|${k.subject}`.replace(/"/g, "")}"`).join(",")}}`;
  return rowsOf(await db.execute(sql`update ops_alerts set state = 'RESOLVED', resolved_at = now() where state = 'OPEN' and rule_id like 'ops.%' and not ((rule_id || '|' || subject) = any (${keys}::text[])) returning *`)).map(mapAlert);
}
export async function markAlertDelivery(db: X, id: string, delivered: boolean): Promise<void> {
  await db.execute(sql`update ops_alerts set delivery_attempts = delivery_attempts + 1, last_delivery_at = now(), delivery_state = ${delivered ? "DELIVERED" : "FAILED"}, delivered_at = case when ${delivered} then now() else delivered_at end where id = ${id}::uuid`);
}
/**
 * Final audit SA-12: an alert raised while no destination was configured is recorded NOT_CONFIGURED, and a later sighting keeps that state (only an escalation re-arms delivery). On the VPS
 * the capture-gap alert opened on the Mac before the cut-over (1738 occurrences) and the worker's CRITICAL integrity alert (raised with no sender by design: the worker sends nothing) were therefore
 * never delivered, although the scheduler had a working relay. Called by the scheduler WHEN it has a destination: every OPEN alert still NOT_CONFIGURED is owed a delivery (PENDING). INFO alerts
 * and rules that never deliver are NOT_REQUIRED, never NOT_CONFIGURED, so nothing else is touched. Returns the re-armed rows.
 */
export async function armUndeliveredAlerts(db: X): Promise<AlertRecord[]> {
  return rowsOf(await db.execute(sql`update ops_alerts set delivery_state = 'PENDING' where state = 'OPEN' and delivery_state = 'NOT_CONFIGURED' and severity <> 'INFO' returning *`)).map(mapAlert);
}
/** OPEN alerts still owed an external delivery (PENDING, or FAILED with attempts left and the back-off elapsed). */
export async function alertsAwaitingDelivery(db: X, maxAttempts: number, backoffMs: number): Promise<AlertRecord[]> {
  return rowsOf(await db.execute(sql`select * from ops_alerts where state = 'OPEN' and (delivery_state = 'PENDING' or (delivery_state = 'FAILED' and delivery_attempts < ${maxAttempts} and (last_delivery_at is null or last_delivery_at < now() - make_interval(secs => ${Math.round(backoffMs / 1000)})))) order by first_seen_at limit 50`)).map(mapAlert);
}
export async function listAlerts(db: X, o: { state?: "OPEN" | "RESOLVED"; limit?: number } = {}): Promise<AlertRecord[]> {
  const lim = Math.min(Math.max(o.limit ?? 100, 1), 500);
  return rowsOf(await db.execute(o.state ? sql`select * from ops_alerts where state = ${o.state} order by last_seen_at desc limit ${lim}` : sql`select * from ops_alerts order by (state = 'OPEN') desc, last_seen_at desc limit ${lim}`)).map(mapAlert);
}

// ---------------------------------------------------------------- budget doors
export interface UncertainItem { kind: "AI" | "NEWS"; runId: string; ownerRef: string; category: string; createdAt: string; reservationState: string; reservedUsd: number; uncertainUsd: number | null; actualUsd: number | null; estimatedUsd: number | null; runStatus: string | null; task: string | null; provider: string | null; model: string | null; sourceId: string | null; actorId: string | null; externalRunRecorded: boolean | null; externalRunId: string | null; costCapUsd: number | null; attempts: Array<Record<string, unknown>>; escalations: number }
export interface BudgetSummary { kind: string; category: string; n: number; totalUsd: number; oldestAt: string | null }
export interface ReconciliationRecord { id: string; kind: string; runId: string; ownerRef: string; category: string; decision: string; evidenceKind: string; evidenceRef: string; reason: string; amountUsd: number | null; before: Record<string, unknown>; after: Record<string, unknown>; adminId: string; createdAt: string }
export async function budgetUncertainList(db: Pick<Db, "transaction">, adminId: string, limit = 200): Promise<UncertainItem[]> {
  return withUser(db, adminId, async (tx) => rowsOf(await x(tx).execute(sql`select * from twins_budget_uncertain_list(${limit})`)).map((r) => ({
    kind: r["kind"] as UncertainItem["kind"], runId: r["run_id"] as string, ownerRef: r["owner_ref"] as string, category: r["category"] as string, createdAt: iso(r["created_at"])!, reservationState: r["reservation_state"] as string,
    reservedUsd: Number(r["reserved_usd"]), uncertainUsd: num(r["uncertain_usd"]), actualUsd: num(r["actual_usd"]), estimatedUsd: num(r["estimated_usd"]), runStatus: (r["run_status"] as string | null) ?? null, task: (r["task"] as string | null) ?? null,
    provider: (r["provider"] as string | null) ?? null, model: (r["model"] as string | null) ?? null, sourceId: (r["source_id"] as string | null) ?? null, actorId: (r["actor_id"] as string | null) ?? null,
    externalRunRecorded: (r["external_run_recorded"] as boolean | null) ?? null, externalRunId: (r["external_run_id"] as string | null) ?? null, costCapUsd: num(r["cost_cap_usd"]), attempts: (r["attempts"] ?? []) as Array<Record<string, unknown>>, escalations: Number(r["escalations"] ?? 0) })));
}
export async function budgetUncertainSummary(db: X): Promise<BudgetSummary[]> {
  return rowsOf(await db.execute(sql`select * from twins_budget_uncertain_summary()`)).map((r) => ({ kind: r["kind"] as string, category: r["category"] as string, n: Number(r["n"]), totalUsd: Number(r["total_usd"]), oldestAt: iso(r["oldest_at"]) }));
}
export async function reconciliationLog(db: Pick<Db, "transaction">, adminId: string, limit = 100): Promise<ReconciliationRecord[]> {
  return withUser(db, adminId, async (tx) => rowsOf(await x(tx).execute(sql`select * from twins_budget_reconciliation_log(${limit})`)).map((r) => ({ id: r["id"] as string, kind: r["kind"] as string, runId: r["run_id"] as string, ownerRef: r["owner_ref"] as string,
    category: r["category"] as string, decision: r["decision"] as string, evidenceKind: r["evidence_kind"] as string, evidenceRef: r["evidence_ref"] as string, reason: r["reason"] as string, amountUsd: num(r["amount_usd"]), before: (r["before"] ?? {}) as Record<string, unknown>,
    after: (r["after"] ?? {}) as Record<string, unknown>, adminId: r["admin_id"] as string, createdAt: iso(r["created_at"])! })));
}
export interface ReconcileInput { kind: "AI" | "NEWS"; runId: string; decision: "SETTLE_ACTUAL" | "RELEASE_NOT_STARTED" | "CONFIRM_NOT_BILLED" | "ESCALATE"; amountUsd: number | null; evidenceKind: string; evidenceRef: string; reason: string; idempotencyKey: string }
/** One decision through the door, with its audit row (codes only: decision, result, kind, evidence kind; never the reason text) in the SAME transaction. */
export async function reconcileBudget(db: Pick<Db, "transaction">, adminId: string, i: ReconcileInput): Promise<string> {
  return withUser(db, adminId, async (tx) => {
    const r = rowsOf(await x(tx).execute(sql`select twins_budget_reconcile(${i.kind}, ${i.runId}::uuid, ${i.decision}, ${i.amountUsd}::numeric, ${i.evidenceKind}, ${i.evidenceRef}, ${i.reason}, ${i.idempotencyKey}) as result`));
    const result = String(r[0]?.["result"] ?? "DENIED");
    await x(tx).execute(sql`insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) values (gen_random_uuid(), 'budget.reconciliation_requested', ${i.kind === "AI" ? "ai_budget_reservation" : "news_budget_reservation"}, ${i.runId}::uuid, 'user', ${adminId},
      ${JSON.stringify({ decision: i.decision, result, evidenceKind: i.evidenceKind, hasAmount: i.amountUsd !== null })}::jsonb)`);
    return result;
  });
}
export interface IntegrationSummaryRow { providerId: string; adminState: string; authState: string; connectivityState: string; ingestionState: string; instances: number; lastTestOk: number; lastTestFailed: number; newestTestAt: string | null }
export async function integrationSummary(db: X): Promise<IntegrationSummaryRow[]> {
  return rowsOf(await db.execute(sql`select * from twins_ops_integration_summary()`)).map((r) => ({ providerId: r["provider_id"] as string, adminState: r["admin_state"] as string, authState: r["auth_state"] as string, connectivityState: r["connectivity_state"] as string,
    ingestionState: r["ingestion_state"] as string, instances: Number(r["instances"]), lastTestOk: Number(r["last_test_ok"]), lastTestFailed: Number(r["last_test_failed"]), newestTestAt: iso(r["newest_test_at"]) }));
}
export async function pruneOps(db: X, keepDays = 30): Promise<{ scheduleRuns: number; alerts: number; heartbeats: number }> {
  const r = rowsOf(await db.execute(sql`select * from twins_ops_prune(${keepDays})`))[0] ?? {};
  return { scheduleRuns: Number(r["schedule_runs"] ?? 0), alerts: Number(r["alerts"] ?? 0), heartbeats: Number(r["heartbeats"] ?? 0) };
}
