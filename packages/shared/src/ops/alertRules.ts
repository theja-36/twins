import type { Verdict } from "./health";
import type { ScheduleStatus } from "./schedules";

/**
 * R3: the operational alert rules. Pure: facts in, candidate alerts out; the scheduler's evaluator (services/scheduler/src/opsAlerts.ts) owns deduplication, cooldown, resolution, delivery and audit.
 * A rule that cannot be evaluated because its input is unavailable raises nothing by itself: the UNAVAILABLE input is its own alert (e.g. the backup status not exported), never a guessed "healthy".
 * Summaries are fixed templates; details carry identifiers and numbers only.
 */
export type OpsSeverity = "INFO" | "WARNING" | "CRITICAL";
export interface OpsAlertRule { id: string; severity: OpsSeverity; trigger: string; threshold: string; cooldownMs: number; resolution: string; external: boolean }
const MIN = 60_000;
export const OPS_ALERT_RULES: readonly OpsAlertRule[] = [
  { id: "ops.component.heartbeat_missing", severity: "CRITICAL", trigger: "an expected process (worker, scheduler, runner) has no fresh heartbeat", threshold: "no beat for 8 intervals (default 2 min), or never recorded", cooldownMs: 15 * MIN, resolution: "a fresh heartbeat", external: true },
  { id: "ops.component.degraded", severity: "WARNING", trigger: "a process reports a stalled or failing loop, stalled jobs, or failing jobs", threshold: "any such reason in the heartbeat", cooldownMs: 30 * MIN, resolution: "the reason disappears", external: true },
  { id: "ops.queue.not_progressing", severity: "WARNING", trigger: "work waits in a queue that nobody is consuming or completing", threshold: "oldest waiting job > 10 min with no consumer progress for 10 min, or no consumer", cooldownMs: 30 * MIN, resolution: "the queue moves again or empties", external: true },
  { id: "ops.schedule.missed", severity: "WARNING", trigger: "an expected schedule slot has no record, or a recorded MISSED slot is not yet followed by a successful run", threshold: "any, after the schedule's grace period", cooldownMs: 60 * MIN, resolution: "a successful run after the missed slot", external: true },
  { id: "ops.schedule.manual_review", severity: "CRITICAL", trigger: "a MANUAL_REVIEW schedule missed a slot (never run late automatically)", threshold: "any", cooldownMs: 60 * MIN, resolution: "an operator runs or waives it", external: true },
  { id: "ops.schedule.failed", severity: "WARNING", trigger: "the newest run of a schedule FAILED, or a run is still RUNNING past 30 min", threshold: "newest run", cooldownMs: 60 * MIN, resolution: "a later successful run", external: true },
  { id: "ops.budget.uncertain", severity: "WARNING", trigger: "an AI or Apify reservation is uncertain (may have been billed, unknown amount) and kept at its worst case", threshold: "any open item", cooldownMs: 6 * 60 * MIN, resolution: "an administrator reconciles it with evidence", external: true },
  { id: "ops.budget.uncertain_aged", severity: "CRITICAL", trigger: "an uncertain reservation has waited for reconciliation for more than 24 h", threshold: "oldest open item > 24 h", cooldownMs: 12 * 60 * MIN, resolution: "reconciled", external: true },
  { id: "ops.backup.stale", severity: "CRITICAL", trigger: "the last successful backup is older than its window, or the last attempt failed", threshold: "> 26 h since the last successful backup, or ok=false", cooldownMs: 6 * 60 * MIN, resolution: "a successful backup", external: true },
  { id: "ops.backup.status_unavailable", severity: "WARNING", trigger: "the backup status is not exported to this host", threshold: "status file missing or unreadable", cooldownMs: 24 * 60 * MIN, resolution: "the status file appears", external: false },
  { id: "ops.redis.unreachable", severity: "CRITICAL", trigger: "the scheduler cannot ping Redis (queues cannot be fed)", threshold: "ping fails at evaluation", cooldownMs: 15 * MIN, resolution: "ping succeeds", external: true },
];
export const RULE = Object.fromEntries(OPS_ALERT_RULES.map((r) => [r.id, r])) as Record<string, OpsAlertRule>;

export interface OpsAlertCandidate { ruleId: string; subject: string; severity: OpsSeverity; summary: string; details: Record<string, string | number | boolean> }
export interface BudgetSummaryRow { kind: string; category: string; n: number; totalUsd: number; oldestAt: string | null }
export interface BackupFacts { exported: boolean; lastOkAt: string | null; lastAttemptOk: boolean | null }
export interface OpsAlertInputs {
  now: number;
  components: Array<{ component: string; instanceId: string | null; verdict: Verdict }>;
  queues: Array<{ name: string; verdict: Verdict }>;
  schedules: ScheduleStatus[];
  budgets: BudgetSummaryRow[] | null;
  backup: BackupFacts;
  redisOk: boolean;
}

const c = (ruleId: string, subject: string, summary: string, details: OpsAlertCandidate["details"] = {}, severity?: OpsSeverity): OpsAlertCandidate => ({ ruleId, subject: subject.replace(/[^A-Za-z0-9_.:/-]/g, "_").slice(0, 120) || "platform", severity: severity ?? RULE[ruleId]!.severity, summary, details });

export function evaluateOpsAlerts(i: OpsAlertInputs): OpsAlertCandidate[] {
  const out: OpsAlertCandidate[] = [];
  for (const x of i.components) {
    const subject = x.instanceId ? `${x.component}/${x.instanceId}` : x.component;
    if (x.verdict.state === "FAILED" || x.verdict.state === "UNKNOWN") out.push(c("ops.component.heartbeat_missing", subject, `The ${x.component} process is not reporting a heartbeat.`, { reason: x.verdict.reasons[0] ?? "unknown" }));
    else if (x.verdict.state === "DEGRADED" || x.verdict.state === "STALE") out.push(c("ops.component.degraded", subject, `The ${x.component} process reports degraded progress.`, { reason: x.verdict.reasons.slice(0, 3).join(",").slice(0, 120), count: x.verdict.reasons.length }));
  }
  for (const q of i.queues) if (q.verdict.state === "FAILED" || q.verdict.reasons.includes("NOT_PROGRESSING")) out.push(c("ops.queue.not_progressing", q.name, `Queue ${q.name} has waiting work that is not being consumed.`, { reason: q.verdict.reasons.join(",").slice(0, 120) }));
  for (const s of i.schedules) {
    if (!s.enabled) continue;
    const missed = s.unaccountedMissed.length + s.openMissed;
    if (missed > 0) out.push(s.policy === "MANUAL_REVIEW" ? c("ops.schedule.manual_review", s.id, `Schedule ${s.id} missed a slot that must be reviewed manually.`, { count: missed })
      : c("ops.schedule.missed", s.id, `Schedule ${s.id} missed ${missed === 1 ? "a slot" : "slots"}.`, { count: missed, unit: s.policy }));
    if (s.lastRun?.outcome === "FAILED" || s.runningTooLong.length) out.push(c("ops.schedule.failed", s.id, `The newest run of schedule ${s.id} did not succeed.`, { reason: s.runningTooLong.length ? "running_too_long" : (s.lastRun?.errorCode ?? "failed") }));
  }
  if (i.budgets) for (const b of i.budgets) {
    if (b.category === "AI_RECONCILED" || b.n <= 0) continue;
    const ageS = b.oldestAt ? Math.round((i.now - Date.parse(b.oldestAt)) / 1000) : 0;
    out.push(ageS > 24 * 3600 ? c("ops.budget.uncertain_aged", `${b.kind}/${b.category}`, "Uncertain provider spend has waited more than 24 hours for reconciliation.", { count: b.n, oldestAgeSeconds: ageS, kind: b.kind })
      : c("ops.budget.uncertain", `${b.kind}/${b.category}`, "Provider spend is uncertain and kept at its worst case until reconciled.", { count: b.n, oldestAgeSeconds: ageS, kind: b.kind }));
  }
  if (!i.backup.exported) out.push(c("ops.backup.status_unavailable", "backup", "The backup status is not exported to this host."));
  else if (i.backup.lastAttemptOk === false || !i.backup.lastOkAt || i.now - Date.parse(i.backup.lastOkAt) > 26 * 3600_000) out.push(c("ops.backup.stale", "backup", "No recent successful backup is recorded.", { ageSeconds: i.backup.lastOkAt ? Math.round((i.now - Date.parse(i.backup.lastOkAt)) / 1000) : -1, reason: i.backup.lastAttemptOk === false ? "last_attempt_failed" : "stale" }));
  if (!i.redisOk) out.push(c("ops.redis.unreachable", "redis", "Redis does not answer: queues cannot be fed or consumed."));
  return out;
}
