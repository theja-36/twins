import { CronUnsupported, firesBetween, nextFire, parseCron, previousFire, type CronSpec } from "./cron";
import { isExchangeTradingDay, type ExchangeCalendar } from "./calendar";

/**
 * R3: the scheduler's schedule REGISTRY and the catch-up policy of every scheduled job. A policy says what happens to a slot that did not run (the scheduler was down, or the slot was claimed and
 * never finished):
 *  - RUN_ONCE       run ONCE for the newest missed slot inside the catch-up window (the job is idempotent per slot or per day); older missed slots are recorded MISSED.
 *  - RECONCILE      the job evaluates CURRENT state (expiry, breakers, alerts): one catch-up run reconciles every missed slot; they are recorded MISSED and the one run is marked catch_up.
 *  - SKIP           never run late (a stale research scan has no value): missed slots are recorded MISSED and the next regular slot runs.
 *  - MANUAL_REVIEW  never run automatically: missed slots are recorded MISSED and a CRITICAL alert asks an operator. Every trade_state job gets this policy whatever is declared (enforced below).
 * Nothing here invents a schedule: the cron expressions are the scheduler's own (environment or default), and the scheduler publishes the resolved list in its heartbeat so readers judge missed runs
 * against what actually runs.
 */
export type CatchUpPolicy = "RUN_ONCE" | "RECONCILE" | "SKIP" | "MANUAL_REVIEW";
export type ScheduleEffect = "market_data" | "risk_housekeeping" | "trade_state" | "research_intake" | "operations";
export interface ScheduleDefinition { id: string; envVar: string | null; defaultCron: string; effect: ScheduleEffect; policy: CatchUpPolicy; catchUpWindowMs: number; sessionAware: boolean; graceMs: number; purpose: string }

export const SCHEDULE_DEFINITIONS: readonly ScheduleDefinition[] = [
  { id: "market_bars_enqueue", envVar: "MARKET_CRON_EXPRESSION", defaultCron: "0 4 * * 1-5", effect: "market_data", policy: "RUN_ONCE", catchUpWindowMs: 6 * 3600_000, sessionAware: true, graceMs: 5 * 60_000, purpose: "enqueue the daily market-bars fetch for the watchlist (job id per symbol per day)" },
  { id: "risk_decision_expiry", envVar: "TWINS_RISK_EXPIRY_CRON", defaultCron: "* * * * *", effect: "risk_housekeeping", policy: "RECONCILE", catchUpWindowMs: 24 * 3600_000, sessionAware: false, graceMs: 3 * 60_000, purpose: "append EXPIRED versions of stale legacy risk decisions" },
  { id: "circuit_breaker_evaluation", envVar: "TWINS_BREAKER_CRON", defaultCron: "* * * * *", effect: "risk_housekeeping", policy: "RECONCILE", catchUpWindowMs: 24 * 3600_000, sessionAware: false, graceMs: 3 * 60_000, purpose: "record and alert the daily and weekly loss circuit breakers" },
  { id: "opportunity_cycle_enqueue", envVar: "TWINS_OPPORTUNITY_CRON", defaultCron: "*/15 3-10 * * 1-5", effect: "research_intake", policy: "SKIP", catchUpWindowMs: 0, sessionAware: true, graceMs: 5 * 60_000, purpose: "enqueue one opportunity cycle (scan, revalidate, research) per slot" },
  { id: "ops_alert_evaluation", envVar: "TWINS_OPS_ALERT_CRON", defaultCron: "* * * * *", effect: "operations", policy: "RECONCILE", catchUpWindowMs: 24 * 3600_000, sessionAware: false, graceMs: 3 * 60_000, purpose: "evaluate the operational alert rules and deliver new alerts" },
  { id: "ops_retention_prune", envVar: "TWINS_OPS_PRUNE_CRON", defaultCron: "17 21 * * *", effect: "operations", policy: "RUN_ONCE", catchUpWindowMs: 24 * 3600_000, sessionAware: false, graceMs: 15 * 60_000, purpose: "prune finished schedule runs, resolved alerts and silent heartbeats past retention" },
];

/** The effective policy: a trade_state job is MANUAL_REVIEW whatever was declared (it must never run late on its own). */
export const effectivePolicy = (d: Pick<ScheduleDefinition, "effect" | "policy">): CatchUpPolicy => (d.effect === "trade_state" ? "MANUAL_REVIEW" : d.policy);

/** What the scheduler publishes per schedule in its heartbeat (and what readers evaluate). */
export interface PublishedSchedule { id: string; cron: string; timezone: string; policy: CatchUpPolicy; effect: ScheduleEffect; enabled: boolean; sessionAware: boolean; graceMs: number; catchUpWindowMs: number; detectable: boolean; detectError: string | null }

export function resolveSchedule(def: ScheduleDefinition, env: Record<string, string | undefined>, timezone: string, enabled: boolean): PublishedSchedule & { spec: CronSpec | null } {
  const cron = (def.envVar && env[def.envVar]) || def.defaultCron;
  let spec: CronSpec | null = null, detectError: string | null = null;
  try { spec = parseCron(cron); nextFire(spec, new Date(), timezone); } catch (e) { spec = null; detectError = e instanceof CronUnsupported ? e.code : "UNPARSEABLE"; }
  return { id: def.id, cron, timezone, policy: effectivePolicy(def), effect: def.effect, enabled, sessionAware: def.sessionAware, graceMs: def.graceMs, catchUpWindowMs: def.catchUpWindowMs, detectable: spec !== null, detectError, spec };
}

/** Expected slots in (from, to]: the cron fires, minus non-trading days for a session-aware schedule. Bounded (the newest `limit`). */
export function expectedSlots(spec: CronSpec, timezone: string, sessionAware: boolean, cal: ExchangeCalendar, from: Date, to: Date, limit = 200): { slots: Date[]; truncated: boolean } {
  const { fires, truncated } = firesBetween(spec, from, to, timezone, limit);
  return { slots: sessionAware ? fires.filter((f) => isExchangeTradingDay(f, cal)) : fires, truncated };
}

export interface RunRow { scheduleId: string; slot: string; outcome: "RUNNING" | "RAN" | "SKIPPED_BY_SAFETY" | "SKIPPED_BY_POLICY" | "FAILED" | "MISSED"; catchUp: boolean; startedAt: string; finishedAt: string | null; durationMs: number | null; errorCode: string | null; instanceId: string }
export interface ScheduleStatus {
  id: string; policy: CatchUpPolicy; enabled: boolean; detectable: boolean; detectError: string | null; cron: string; timezone: string;
  lastRun: RunRow | null; lastSuccessAt: string | null; nextExpectedAt: string | null; previousExpectedAt: string | null;
  expectedInWindow: number; unaccountedMissed: string[]; recordedMissed: number; openMissed: number; failedInWindow: number; runningTooLong: string[]; state: "HEALTHY" | "DEGRADED" | "FAILED" | "UNKNOWN" | "DISABLED";
}

/**
 * Compares a schedule's expected slots in the look-back window with its durable history. A slot with no row at all (past its grace period) is UNACCOUNTED: nobody claimed it, so it was missed and
 * not yet recorded (the scheduler records such slots at start-up). The window starts no earlier than `since` (the first recorded run, or the scheduler's start) so a new schedule is not "missed".
 */
export function scheduleStatus(p: PublishedSchedule, history: RunRow[], now: Date, cal: ExchangeCalendar, since: Date | null, windowMs = 24 * 3600_000, runningTooLongMs = 30 * 60_000): ScheduleStatus {
  const rows = history.filter((r) => r.scheduleId === p.id).sort((a, z) => Date.parse(z.slot) - Date.parse(a.slot));
  const lastRun = rows[0] ?? null;
  const lastSuccessAt = rows.find((r) => r.outcome === "RAN")?.finishedAt ?? null;
  const base: Omit<ScheduleStatus, "state"> = { id: p.id, policy: p.policy, enabled: p.enabled, detectable: p.detectable, detectError: p.detectError, cron: p.cron, timezone: p.timezone, lastRun, lastSuccessAt,
    nextExpectedAt: null, previousExpectedAt: null, expectedInWindow: 0, unaccountedMissed: [], recordedMissed: 0, openMissed: 0, failedInWindow: 0, runningTooLong: [] };
  if (!p.enabled) return { ...base, state: "DISABLED" };
  // inclusive of `since` itself (the window is (winStart, now]): the first recorded slot belongs to the window
  const winStart = new Date(Math.max(now.getTime() - windowMs, (since?.getTime() ?? 0) - 1));
  const inWin = rows.filter((r) => Date.parse(r.slot) > winStart.getTime() && Date.parse(r.slot) <= now.getTime()); // a slot "in the future" (clock skew, a test row) is never counted
  base.recordedMissed = inWin.filter((r) => r.outcome === "MISSED").length;
  base.failedInWindow = inWin.filter((r) => r.outcome === "FAILED").length;
  base.runningTooLong = inWin.filter((r) => r.outcome === "RUNNING" && now.getTime() - Date.parse(r.startedAt) > runningTooLongMs).map((r) => r.slot);
  let spec: CronSpec | null = null; try { spec = parseCron(p.cron); } catch { spec = null; }
  if (spec && p.detectable) {
    const nx = nextFire(spec, now, p.timezone), pv = previousFire(spec, now, p.timezone);
    base.nextExpectedAt = nx?.toISOString() ?? null; base.previousExpectedAt = pv?.toISOString() ?? null;
    const { slots } = expectedSlots(spec, p.timezone, p.sessionAware, cal, winStart, new Date(now.getTime() - p.graceMs));
    base.expectedInWindow = slots.length;
    const have = new Set(inWin.map((r) => new Date(r.slot).toISOString()));
    base.unaccountedMissed = slots.map((s) => s.toISOString()).filter((s) => !have.has(s)).slice(-50);
  }
  // a recorded MISSED slot followed by a successful run is RECOVERED (the policy handled it); one after the last success is still open
  const lastOkSlot = Math.max(0, ...inWin.filter((r) => r.outcome === "RAN").map((r) => Date.parse(r.slot)));
  base.openMissed = inWin.filter((r) => r.outcome === "MISSED" && Date.parse(r.slot) > lastOkSlot).length;
  const failing = lastRun?.outcome === "FAILED";
  const state = !p.detectable && !lastRun ? "UNKNOWN"
    : base.runningTooLong.length || (p.policy === "MANUAL_REVIEW" && (base.unaccountedMissed.length || base.openMissed)) ? "FAILED"
    : base.unaccountedMissed.length || failing || base.openMissed ? "DEGRADED" : "HEALTHY";
  return { ...base, state };
}
