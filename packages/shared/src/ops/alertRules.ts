import type { Verdict } from "./health";
import type { ScheduleStatus } from "./schedules";
import type { FreshnessState } from "./freshness";
import { LATENCY_BUDGET_VERSION } from "./latencyBudget";
import { CAPTURE_COVERAGE_VERSION, CAPTURE_POLICY, type CaptureFacts } from "./captureCoverage";
import { CHANNEL_SILENCE_VERSION, type ChannelSilenceVerdict } from "./channelSilence";
import { gibText, HOST_DISK_DEFAULTS, HOST_DISK_POLICY_VERSION, type HostDiskVerdict } from "./hostDisk";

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
  // Phase C (BE-25): the scheduled audit-chain verification (scripts/ops/verify-audit-chain.ts --status-file, written to <TWINS_STATUS_DIR>/audit-verify.json by the launcher's audit-verify command or the
  // staging timer). Like the canary, it raises nothing until a status file exists (never scheduled on this host); once it exists, a broken chain and a stale verification are alerts.
  { id: "ops.audit.verification_failed", severity: "CRITICAL", trigger: "the newest audit-chain verification FAILED (a chain is broken or altered, or a protection trigger is missing)", threshold: "the newest result ok=false", cooldownMs: 6 * 60 * MIN, resolution: "a passing verification", external: true },
  { id: "ops.audit.verification_stale", severity: "WARNING", trigger: "the audit-chain verification ran before but has not passed for more than 26 h, or its status cannot be read", threshold: "> 26 h since the last PASS", cooldownMs: 24 * 60 * MIN, resolution: "a passing verification", external: true },
  { id: "ops.redis.unreachable", severity: "CRITICAL", trigger: "the scheduler cannot ping Redis (queues cannot be fed)", threshold: "ping fails at evaluation", cooldownMs: 15 * MIN, resolution: "ping succeeds", external: true },
  // Phase 9 step 13 (GR-11, GR-15): the end-to-end canary and the market-data feeds. Neither raises anything until it exists here: a canary never run (not yet scheduled) and a feed this host does not produce are silent
  { id: "ops.canary.failed", severity: "CRITICAL", trigger: "the end-to-end canary's newest run FAILED, or was REFUSED (its database is not an isolated canary database)", threshold: "the newest result", cooldownMs: 6 * 60 * MIN, resolution: "a passing run", external: true },
  { id: "ops.canary.slow", severity: "WARNING", trigger: "the end-to-end canary's newest run PASSED but a stage, or the whole run, took longer than its stated budget (canary-latency-v1, XC-06)", threshold: "any stage over its budget", cooldownMs: 24 * 60 * MIN, resolution: "the next run is within its budget", external: true },
  { id: "ops.canary.stale", severity: "WARNING", trigger: "the end-to-end canary ran before but has no result for more than 26 h, or its result cannot be read", threshold: "> 26 h since the newest result", cooldownMs: 24 * 60 * MIN, resolution: "a new result", external: true },
  { id: "ops.data.feed_stale", severity: "WARNING", trigger: "a market-data feed file is not FRESH by its freshness rule (freshness-policy-v1: in session by age, out of session by the last close)", threshold: "the rule for its kind, e.g. 15-minute bars 30 min in session", cooldownMs: 60 * MIN, resolution: "the feed is fresh again", external: true },
  // Phase 9 step 22 (TG-14): Telegram capture gaps and delay, from the stored rows of the last 24 h (telegram-capture-coverage-v1). A channel with nothing stored raises nothing here: a dead capture client is its own heartbeat alert.
  { id: "ops.capture.gap", severity: "WARNING", trigger: "a run of a channel's message ids, between two stored messages of the last 24 h, that TWINS does not hold and no observed deletion explains", threshold: `${CAPTURE_POLICY.gapAlertMinIds} or more such ids in one run`, cooldownMs: 6 * 60 * MIN, resolution: "no such run in the last 24 h (a bounded history import of the range, with the owner's yes, can fill it)", external: true },
  { id: "ops.capture.delayed", severity: "WARNING", trigger: "a live channel message was accepted by TWINS more than the delay budget after its own time, in the last 24 h", threshold: `more than ${CAPTURE_POLICY.delayBudgetSeconds} s`, cooldownMs: 6 * 60 * MIN, resolution: "no such message in the last 24 h", external: true },
  // T4 (5 Dec 2026, T-1): a followed SIGNAL channel that posted nothing for N TRADING hours (signal-channel-silence-v1; TWINS_SIGNAL_CHANNEL_SILENCE_TRADING_HOURS, default 6).
  { id: "ops.telegram.channel_silent", severity: "WARNING", trigger: "an ACTIVE SIGNAL channel has stored no message for the configured number of trading hours (sessions only: weekends, holidays and nights do not count)", threshold: "TWINS_SIGNAL_CHANNEL_SILENCE_TRADING_HOURS (default 6 trading hours)", cooldownMs: 6 * 60 * MIN, resolution: "a new message from the channel is stored, or the channel is paused or removed", external: true },
  // Step 45: the host disk (host-disk-policy-v1). Two outages in 24 hours (30 Nov and 1 Dec 2026) came from a full disk that nothing measured. ONE rule, WARNING or CRITICAL by the reading; an unreadable probe is its own alert, never "fine".
  { id: "ops.host.disk_low", severity: "WARNING", trigger: "the file system that holds the TWINS data and backups directory is running out of free space (a full disk stops Docker, PostgreSQL and Redis)", threshold: `WARNING below ${HOST_DISK_DEFAULTS.warnFreeGb} GiB${HOST_DISK_DEFAULTS.warnFreePercent ? ` or ${HOST_DISK_DEFAULTS.warnFreePercent}%` : ""} free; CRITICAL below ${HOST_DISK_DEFAULTS.criticalFreeGb} GiB${HOST_DISK_DEFAULTS.criticalFreePercent ? ` or ${HOST_DISK_DEFAULTS.criticalFreePercent}%` : ""} (${HOST_DISK_POLICY_VERSION} defaults; a percentage rule can be set per host)`, cooldownMs: 30 * MIN, resolution: "free space is back above the WARNING threshold", external: true },
  { id: "ops.host.disk_unreadable", severity: "WARNING", trigger: "the host's free disk space cannot be read (the probe failed, timed out or returned unusable numbers), so the disk is UNKNOWN, not healthy", threshold: "the probe fails at evaluation", cooldownMs: 60 * MIN, resolution: "the probe reads the free space again", external: true },
  // Step 45 (GR-01): two providers' STORED observations of one instrument disagree (provider-reconciliation-v1, packages/dataquality). Only a DIVERGENT pair raises; one provider, or a pair that cannot be compared, raises nothing here.
  { id: "ops.data.provider_divergence", severity: "WARNING", trigger: "two market-data providers' stored observations of the same instrument, aligned in time and both fresh, differ by more than the reconciliation tolerance (provider-reconciliation-v1)", threshold: "the policy's tolerance: beyond its basis points AND, where the tick size is known, beyond its ticks", cooldownMs: 60 * MIN, resolution: "the newest aligned pair no longer diverges (it matches, or it can no longer be compared)", external: true },
];
export const RULE = Object.fromEntries(OPS_ALERT_RULES.map((r) => [r.id, r])) as Record<string, OpsAlertRule>;

export interface OpsAlertCandidate { ruleId: string; subject: string; severity: OpsSeverity; summary: string; details: Record<string, string | number | boolean> }
export interface BudgetSummaryRow { kind: string; category: string; n: number; totalUsd: number; oldestAt: string | null }
export interface BackupFacts { exported: boolean; lastOkAt: string | null; lastAttemptOk: boolean | null }
/** GR-11: the canary's status file (canary.json). `present: false`: the canary has never run on this host (not yet scheduled): no alert. */
export interface CanaryFacts { present: boolean; readable: boolean; outcome: "PASSED" | "FAILED" | "REFUSED" | null; finishedAt: string | null; failedStage: string | null; /** XC-06 (step 20): stages of the newest run over their stated budget; absent on an older result */ overBudget?: string[] }
/** Phase C (BE-25): the audit-chain verification's status file (audit-verify.json). `present: false`: never run on this host: no alert. */
export interface AuditVerifyFacts { present: boolean; readable: boolean; ok: boolean | null; ts: string | null; lastOkAt: string | null; firstFailure: string | null }
/** GR-15: one feed file this host produces, judged by freshness-policy-v1. */
export interface FeedFacts { file: string; kind: string; state: FreshnessState; ageSeconds: number | null; thresholdSeconds: number; session: "OPEN" | "CLOSED" }
/** GR-01 (step 45): one pair of providers' stored observations of one instrument, already judged by provider-reconciliation-v1 (packages/dataquality). Neither provider is the truth: both are named. */
export interface ProviderReconciliationFacts { instrument: string; kind: string; providerA: string; providerB: string; verdict: "MATCH" | "DIVERGENT" | "NOT_COMPARABLE"; /** the price field with the largest difference beyond the tolerance */ field: string | null; differenceBps: number | null; toleranceBps: number; dataTime: string | null; policy: string }
export interface OpsAlertInputs {
  now: number;
  components: Array<{ component: string; instanceId: string | null; verdict: Verdict }>;
  queues: Array<{ name: string; verdict: Verdict }>;
  schedules: ScheduleStatus[];
  budgets: BudgetSummaryRow[] | null;
  backup: BackupFacts;
  redisOk: boolean;
  /** Absent (an older caller): no canary or feed rule is evaluated. */
  canary?: CanaryFacts;
  /** Phase C (BE-25). Absent (an older caller): no audit-verification rule is evaluated. */
  audit?: AuditVerifyFacts;
  feeds?: FeedFacts[];
  /** Step 22: one entry per channel with stored messages in the last 24 h. Absent: no capture rule is evaluated. */
  capture?: CaptureFacts[];
  /** Step 45: the newest host-disk reading, already judged by host-disk-policy-v1. Absent (an older caller): no disk rule is evaluated. */
  hostDisk?: HostDiskVerdict;
  /** Step 45 (GR-01): the pairs of providers with stored observations of the same instrument. Absent or empty (one provider, or nothing stored): no reconciliation rule is evaluated. */
  reconciliation?: ProviderReconciliationFacts[];
  /** T4 (T-1): one verdict per ACTIVE SIGNAL channel (signal-channel-silence-v1). Absent: the silence rule is not evaluated (switched off or unreadable). */
  channelSilence?: ChannelSilenceVerdict[];
}
/** The (rule, subject) of the disk-space alert: the evaluator keeps an OPEN one open while the probe is unreadable (an unreadable disk is not evidence that space came back). */
export const HOST_DISK_ALERT = { ruleId: "ops.host.disk_low", subject: "disk" } as const;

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
  if (i.canary?.present) {
    const k = i.canary, age = k.finishedAt ? Math.round((i.now - Date.parse(k.finishedAt)) / 1000) : null;
    if (!k.readable || age === null) out.push(c("ops.canary.stale", "canary", "The end-to-end canary's result cannot be read.", { reason: "unreadable" }));
    else if (k.outcome === "FAILED" || k.outcome === "REFUSED") out.push(c("ops.canary.failed", "canary", k.outcome === "REFUSED" ? "The end-to-end canary refused to run: its database is not an isolated canary database." : "The end-to-end canary failed: a pipeline stage is broken.", { outcome: k.outcome, stage: k.failedStage ?? "unknown", ageSeconds: age }));
    else if (age > 26 * 3600) out.push(c("ops.canary.stale", "canary", "The end-to-end canary has not run for more than 26 hours.", { ageSeconds: age }));
    else if (k.outcome === "PASSED" && k.overBudget && k.overBudget.length > 0) out.push(c("ops.canary.slow", "canary", `The end-to-end canary passed but went over its latency budget (${LATENCY_BUDGET_VERSION}) in: ${k.overBudget.slice(0, 5).join(", ")}.`, { stages: k.overBudget.slice(0, 5).join(",") }));
  }
  if (i.audit?.present) {
    const a = i.audit, okAge = a.lastOkAt ? Math.round((i.now - Date.parse(a.lastOkAt)) / 1000) : null;
    if (a.readable && a.ok === false) out.push(c("ops.audit.verification_failed", "audit", "The audit-chain verification FAILED: a chain is broken or altered, or a protection is missing.", { firstFailure: (a.firstFailure ?? "unknown").slice(0, 60), lastOkAgeSeconds: okAge ?? -1 }));
    else if (!a.readable || okAge === null || okAge > 26 * 3600) out.push(c("ops.audit.verification_stale", "audit", a.readable ? "The audit-chain verification has not passed for more than 26 hours." : "The audit-chain verification's status cannot be read.", { reason: a.readable ? "stale" : "unreadable", lastOkAgeSeconds: okAge ?? -1 }));
  }
  for (const f of i.feeds ?? []) {
    if (f.state === "FRESH") continue;
    out.push(c("ops.data.feed_stale", f.file, f.state === "STALE" ? `The ${f.kind} feed is stale by its freshness rule.` : `The ${f.kind} feed's freshness cannot be established (${f.state.toLowerCase()}).`,
      { state: f.state, kind: f.kind, ageSeconds: f.ageSeconds ?? -1, thresholdSeconds: f.thresholdSeconds, session: f.session }));
  }
  for (const f of i.capture ?? []) {
    if (f.sourceId === null) continue; // nothing stored: no sequence to judge (a dead capture client is the heartbeat rule)
    if (f.alertGaps > 0) out.push(c("ops.capture.gap", `capture:${f.sourceId}`, `Telegram capture: ${f.alertGaps} run(s) of message ids are not stored and no observed deletion explains them (${CAPTURE_COVERAGE_VERSION}).`, { channel: f.channel.slice(0, 60), runs: f.alertGaps, largestRun: f.largestUnexplained }));
    if (f.overBudget > 0) out.push(c("ops.capture.delayed", `capture:${f.sourceId}`, `Telegram capture: ${f.overBudget} live message(s) were accepted more than ${CAPTURE_POLICY.delayBudgetSeconds} s after their own time (${CAPTURE_COVERAGE_VERSION}).`, { channel: f.channel.slice(0, 60), messages: f.overBudget, worstSeconds: f.worstDelaySeconds ?? -1 }));
  }
  if (i.hostDisk) {
    const h = i.hostDisk;
    if (h.level === "UNKNOWN" || h.freeBytes === null || h.totalBytes === null || h.freePercent === null) out.push(c("ops.host.disk_unreadable", HOST_DISK_ALERT.subject, "The host's free disk space cannot be read: it is unknown, not healthy.", { reason: (h.reasons[0] ?? "PROBE_UNREADABLE").slice(0, 60) }));
    else if (h.level !== "OK") out.push(c(HOST_DISK_ALERT.ruleId, HOST_DISK_ALERT.subject,
      `The host disk has ${gibText(h.freeBytes)} GiB free of ${gibText(h.totalBytes)} GiB (${h.freePercent}%): below the ${h.level === "CRITICAL" ? "CRITICAL" : "WARNING"} threshold (${HOST_DISK_POLICY_VERSION}). A full disk stops Docker, PostgreSQL and Redis.`,
      { freeBytes: h.freeBytes, totalBytes: h.totalBytes, freePercent: h.freePercent, reason: h.reasons.slice(0, 2).join(":").slice(0, 120) }, h.level === "CRITICAL" ? "CRITICAL" : "WARNING"));
  }
  for (const v of i.channelSilence ?? []) {
    if (!v.silent) continue;
    out.push(c("ops.telegram.channel_silent", `channel:${v.channelId}`, `Signal channel "${v.label}" has posted nothing for ${(v.silentTradingSeconds / 3600).toFixed(1)} trading hours (threshold ${(v.thresholdSeconds / 3600).toFixed(1)}; ${CHANNEL_SILENCE_VERSION}). Check that the channel is still posting and that the Telegram listener is running.`,
      { channelId: v.channelId, ageSeconds: v.silentTradingSeconds, windowSeconds: v.thresholdSeconds, reason: v.basis }));
  }
  for (const p of i.reconciliation ?? []) {
    if (p.verdict !== "DIVERGENT") continue; // MATCH is agreement; NOT_COMPARABLE is not evidence of a disagreement (a stale feed is ops.data.feed_stale's subject)
    out.push(c("ops.data.provider_divergence", `${p.instrument}/${p.kind}/${p.providerA}/${p.providerB}`, `Two market-data providers disagree about the same instrument beyond the reconciliation tolerance (${p.policy}). Neither is taken as correct.`,
      { instrument: p.instrument.slice(0, 60), kind: p.kind.slice(0, 40), providerA: p.providerA.slice(0, 60), providerB: p.providerB.slice(0, 60), field: p.field ?? "unknown", differenceBps: p.differenceBps ?? -1, toleranceBps: p.toleranceBps, dataTime: p.dataTime ?? "unknown" }));
  }
  return out;
}
