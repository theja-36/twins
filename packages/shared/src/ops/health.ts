/**
 * R3: health derivation from EVIDENCE OF PROGRESS, never from liveness proxies. A PID, a Redis connection or a reachable queue is not health: a worker is healthy only when its own heartbeat is
 * fresh AND the queues it consumes are moving (or empty) AND its interval loops are ticking. Pure functions of recorded facts and a clock, so the rules are unit-tested exactly as they run.
 */
export type OpsState = "HEALTHY" | "DEGRADED" | "FAILED" | "STALE" | "UNKNOWN" | "UNAVAILABLE";
export const OPS_STATE_RANK: Readonly<Record<OpsState, number>> = { HEALTHY: 0, UNKNOWN: 1, STALE: 2, DEGRADED: 3, UNAVAILABLE: 4, FAILED: 5 };
export const worstState = (states: readonly OpsState[]): OpsState => states.reduce<OpsState>((w, s) => (OPS_STATE_RANK[s] > OPS_STATE_RANK[w] ? s : w), "HEALTHY");

/** What a process reports in ops_process_heartbeats.details (bounded: at most 12 queues and 16 loops are kept by the writer). */
export interface QueueProgress { name: string; concurrency: number; active: number; completed: number; failed: number; retried: number; stalled: number; lastStartedAt: string | null; lastCompletedAt: string | null; lastFailedAt: string | null; lastFailureCode: string | null; maxDurationMs: number | null; lockDurationMs: number | null }
export interface LoopProgress { name: string; intervalMs: number; ticks: number; failures: number; lastTickAt: string | null; lastOkAt: string | null; lastFailureCode: string | null; running: boolean }
export interface HeartbeatDetails { intervalMs: number; queues?: QueueProgress[]; loops?: LoopProgress[]; schedules?: Array<{ id: string; lastSlot: string | null; lastOutcome: string | null }>; dbPools?: Record<string, { total: number; idle: number; waiting: number }>; redis?: { status: string; reconnects: number }; notes?: string[] }
export interface HeartbeatRow { component: string; instanceId: string; dbRole: string; pid: number | null; version: string | null; startedAt: string; lastBeatAt: string; beats: number; state: "STARTING" | "RUNNING" | "DRAINING" | "STOPPED"; details: HeartbeatDetails }
/** Live queue facts read from Redis by the reader (never from the worker's own report). */
export interface QueueLive { name: string; available: boolean; waiting?: number; active?: number; delayed?: number; failed?: number; oldestWaitingAt?: string | null; workers?: number }

export interface Verdict { state: OpsState; reasons: string[] }
const age = (iso: string | null | undefined, now: number): number | null => { if (!iso) return null; const t = Date.parse(iso); return Number.isFinite(t) ? now - t : null; };

export interface HealthThresholds { staleAfterBeats: number; failedAfterBeats: number; queueStuckMs: number; loopStalledIntervals: number }
export const DEFAULT_HEALTH: HealthThresholds = { staleAfterBeats: 3, failedAfterBeats: 8, queueStuckMs: 10 * 60_000, loopStalledIntervals: 4 };

/** One process instance, from its own heartbeat. */
export function heartbeatVerdict(hb: HeartbeatRow | null, now: number, t: HealthThresholds = DEFAULT_HEALTH): Verdict {
  if (!hb) return { state: "UNKNOWN", reasons: ["NO_HEARTBEAT_RECORDED"] };
  if (hb.state === "STOPPED") return { state: "FAILED", reasons: ["STOPPED"] };
  const interval = Math.max(1000, hb.details?.intervalMs ?? 15_000);
  const a = age(hb.lastBeatAt, now) ?? Number.POSITIVE_INFINITY;
  if (a > interval * t.failedAfterBeats) return { state: "FAILED", reasons: ["HEARTBEAT_MISSING"] };
  if (a > interval * t.staleAfterBeats) return { state: "STALE", reasons: ["HEARTBEAT_LATE"] };
  const reasons: string[] = [];
  if (hb.state === "DRAINING") reasons.push("DRAINING");
  if (hb.state === "STARTING") reasons.push("STARTING");
  for (const l of hb.details?.loops ?? []) {
    const la = age(l.lastTickAt, now);
    if (la === null ? age(hb.startedAt, now)! > l.intervalMs * t.loopStalledIntervals : la > l.intervalMs * t.loopStalledIntervals) reasons.push(`LOOP_STALLED:${l.name}`);
    else if (l.lastFailureCode && (!l.lastOkAt || (l.lastTickAt && Date.parse(l.lastOkAt) < Date.parse(l.lastTickAt)))) reasons.push(`LOOP_FAILING:${l.name}`);
  }
  for (const q of hb.details?.queues ?? []) if (q.lastFailedAt && (!q.lastCompletedAt || Date.parse(q.lastFailedAt) > Date.parse(q.lastCompletedAt)) && (age(q.lastFailedAt, now) ?? Infinity) < t.queueStuckMs) reasons.push(`JOBS_FAILING:${q.name}`);
  for (const q of hb.details?.queues ?? []) if (q.stalled > 0) reasons.push(`JOBS_STALLED:${q.name}`);
  return { state: reasons.some((r) => r !== "STARTING") ? "DEGRADED" : "HEALTHY", reasons };
}

/**
 * The instances a LATER START of the same component has replaced: history, not health (27 Nov 2026 acceptance audit, D-1). An instance is replaced when another instance of its component started
 * AFTER its last beat and it is no longer beating (STOPPED, or its beat is late). A process killed without its final beat (a reboot, a `pkill` before the API handled SIGTERM) otherwise stays
 * RUNNING in the table for ever and is judged FAILED, which made the whole platform read FAILED while the instance actually running was healthy.
 * The newest instance of a component is never replaced, so a component that is really down (its newest instance dead, nothing started since) is still FAILED. Two instances running side by side
 * are never replaced either: each is beating, or the other one started before its last beat.
 */
export function replacedInstances(rows: readonly HeartbeatRow[], now: number, t: HealthThresholds = DEFAULT_HEALTH): Set<string> {
  const out = new Set<string>();
  for (const r of rows) {
    const quiet = r.state === "STOPPED" || (age(r.lastBeatAt, now) ?? Number.POSITIVE_INFINITY) > Math.max(1000, r.details?.intervalMs ?? 15_000) * t.staleAfterBeats;
    if (!quiet) continue;
    const last = Date.parse(r.lastBeatAt);
    if (rows.some((q) => q.component === r.component && q.instanceId !== r.instanceId && Date.parse(q.startedAt) > last)) out.add(r.instanceId);
  }
  return out;
}

/**
 * A queue's consumption, combining the live Redis counts with the consumers' own progress reports: waiting work older than `queueStuckMs` while no consumer completed or failed anything in that
 * time is NOT_PROGRESSING, whatever the worker count says. No consumer at all with work waiting is FAILED.
 */
export function queueVerdict(live: QueueLive, reports: QueueProgress[], now: number, t: HealthThresholds = DEFAULT_HEALTH): Verdict {
  if (!live.available) return { state: "UNAVAILABLE", reasons: ["REDIS_UNREADABLE"] };
  const waiting = live.waiting ?? 0;
  const oldest = age(live.oldestWaitingAt ?? null, now);
  const lastProgress = Math.max(...reports.flatMap((r) => [r.lastCompletedAt, r.lastFailedAt, r.lastStartedAt].map((x) => (x ? Date.parse(x) : 0))), 0);
  const reasons: string[] = [];
  if (waiting > 0 && reports.length === 0 && (live.workers ?? 0) === 0) return { state: "FAILED", reasons: ["NO_CONSUMER"] };
  if (waiting > 0 && oldest !== null && oldest > t.queueStuckMs && (lastProgress === 0 || now - lastProgress > t.queueStuckMs)) reasons.push("NOT_PROGRESSING");
  if (reports.length === 0 && (live.workers ?? 0) > 0) reasons.push("CONSUMER_NOT_REPORTING");
  if (reports.some((r) => r.stalled > 0)) reasons.push("STALLED_JOBS");
  return { state: reasons.length ? "DEGRADED" : "HEALTHY", reasons };
}
