import type { Db } from "@twins/database";
import { abandonStaleRuns, claimScheduleSlot, finishScheduleRun, firstSlots, listHeartbeats, recentScheduleRuns, recordMissedSlots } from "@twins/database";
import { expectedSlots, type CronSpec, type ExchangeCalendar, type PublishedSchedule } from "@twins/shared";
import { runScheduledJob, type ScheduledJobSpec, type SlotHook } from "./scheduledJob.js";

/**
 * R3: the scheduler's DURABLE history and bounded catch-up (ops_schedule_runs, migration 0063).
 *  - every fire claims its slot first (runScheduledJob + slot hook): one claimant per slot, its outcome recorded;
 *  - at start-up and every `catchUpEveryMs`, each schedule's expected slots in the look-back window are compared with the history; the slots nobody ran are handled by the schedule's POLICY
 *    (packages/shared/src/ops/schedules.ts): RUN_ONCE / RECONCILE run ONE catch-up for the newest missed slot (inside the catch-up window) and record the others MISSED; SKIP and MANUAL_REVIEW record
 *    them MISSED and never run late. At most one catch-up run per schedule per pass, at most 200 slots considered: catch-up is bounded.
 *  - a RUNNING slot whose claimant no longer beats is closed FAILED (ABANDONED): it is never re-run blindly.
 * Without a database (unit tests) the hook claims nothing and records nothing; the scheduler then behaves exactly as before R3.
 */
type X = Pick<Db, "execute">;
export interface DurableEntry { published: PublishedSchedule & { spec: CronSpec | null }; job: ScheduledJobSpec; run: () => Promise<void> }
export interface CatchUpReport { scheduleId: string; missing: number; recordedMissed: number; caughtUp: string | null; outcome: string | null; truncated: boolean }

/** BullMQ 6 refuses a custom job id with a single ':' ("Custom Id cannot contain :"), so the slot's minute is written without colons: opportunity-2026-11-16T0400Z. The job DATA keeps the slot key as before. */
export const opportunityJobId = (slot: Date): string => `opportunity-${slot.toISOString().slice(0, 16).replace(/:/g, "")}Z`;
/** The slot a fire belongs to: the cron's scheduled instant (node-cron passes it), floored to the minute. */
export const slotOf = (scheduledAt: Date | undefined, now: Date): Date => new Date(Math.floor((scheduledAt && Number.isFinite(scheduledAt.getTime()) ? scheduledAt : now).getTime() / 60_000) * 60_000);

export class DurableSchedules {
  private readonly entries = new Map<string, DurableEntry>();
  readonly startedAt: Date;
  private readonly lastOutcome = new Map<string, { slot: string; outcome: string }>();
  constructor(private readonly d: { db: X | null; instanceId: string; calendar: ExchangeCalendar; log: (event: string, fields: Record<string, unknown>) => void; now?: () => Date; lookbackMs?: number; staleRunMs?: number }) {
    this.startedAt = this.now();
  }
  private now(): Date { return (this.d.now ?? (() => new Date()))(); }
  register(e: DurableEntry): void { this.entries.set(e.published.id, e); }
  published(): PublishedSchedule[] { return [...this.entries.values()].map((e) => { const { spec: _spec, ...p } = e.published; return p; }); }
  /** The per-schedule summary the heartbeat carries (what actually runs, and its newest outcome in this process). */
  heartbeatSchedules(): Array<PublishedSchedule & { lastSlot: string | null; lastOutcome: string | null }> {
    return this.published().map((p) => ({ ...p, lastSlot: this.lastOutcome.get(p.id)?.slot ?? null, lastOutcome: this.lastOutcome.get(p.id)?.outcome ?? null }));
  }

  slot(scheduleId: string, scheduledAt: Date | undefined, catchUp = false): SlotHook {
    const slot = slotOf(scheduledAt, this.now()); const db = this.d.db; let runId: string | null = null;
    return {
      scheduleId, slot,
      claim: async () => { if (!db) return true; runId = await claimScheduleSlot(db, { scheduleId, slot, instanceId: this.d.instanceId, catchUp }); return runId !== null; },
      finish: async (outcome, durationMs, errorCode) => {
        this.lastOutcome.set(scheduleId, { slot: slot.toISOString(), outcome });
        if (db && runId) await finishScheduleRun(db, runId, { outcome, durationMs, errorCode });
      },
    };
  }

  /** Fires one registered schedule for its slot (the cron callback's body). */
  fire(scheduleId: string, scheduledAt: Date | undefined): Promise<string> {
    const e = this.entries.get(scheduleId); if (!e) return Promise.resolve("unknown");
    return runScheduledJob(e.job, e.run, { log: this.d.log, slot: this.slot(scheduleId, scheduledAt) });
  }

  async catchUpAll(): Promise<CatchUpReport[]> {
    const db = this.d.db; if (!db) return [];
    const now = this.now(); const lookback = this.d.lookbackMs ?? 24 * 3600_000;
    // 1. close RUNNING slots whose claimant is gone (no fresh scheduler heartbeat): FAILED / ABANDONED, never re-run blindly
    try {
      const alive = (await listHeartbeats(db)).filter((h) => h.component === "scheduler" && Date.parse(h.dbNow) - Date.parse(h.lastBeatAt) < 120_000).map((h) => h.instanceId);
      const n = await abandonStaleRuns(db, this.d.staleRunMs ?? 30 * 60_000, [...new Set([...alive, this.d.instanceId])]);
      if (n) this.d.log("scheduler.catch_up.abandoned", { runs: n });
    } catch (e) { this.d.log("scheduler.catch_up.abandon_failed", { errorName: e instanceof Error ? e.name : "Error" }); }
    let first: Record<string, string> = {}, history: Awaited<ReturnType<typeof recentScheduleRuns>> = [];
    try { first = await firstSlots(db); history = await recentScheduleRuns(db, new Date(now.getTime() - lookback).toISOString(), 5000); }
    catch (e) { this.d.log("scheduler.catch_up.read_failed", { errorName: e instanceof Error ? e.name : "Error" }); return []; }
    const reports: CatchUpReport[] = [];
    for (const e of this.entries.values()) {
      const p = e.published; if (!p.enabled || !p.spec) continue;
      // nothing is "missed" before the schedule's first recorded slot (a new schedule) or, without any history, before this process started
      const firstAt = first[p.id] ? new Date(first[p.id]!) : null;
      const from = new Date(Math.max(now.getTime() - lookback, (firstAt ?? this.startedAt).getTime() - 1));
      const { slots, truncated } = expectedSlots(p.spec, p.timezone, p.sessionAware, this.d.calendar, from, new Date(now.getTime() - p.graceMs));
      const have = new Set(history.filter((r) => r.scheduleId === p.id).map((r) => r.slot));
      const missing = slots.filter((s) => !have.has(s.toISOString()));
      const report: CatchUpReport = { scheduleId: p.id, missing: missing.length, recordedMissed: 0, caughtUp: null, outcome: null, truncated };
      if (missing.length) {
        const newest = missing[missing.length - 1]!;
        // a successful run NEWER than every missed slot already covers them (RECONCILE evaluates current state; RUN_ONCE needs one run, and it happened): record them, run nothing late
        const laterRan = history.some((r) => r.scheduleId === p.id && r.outcome === "RAN" && Date.parse(r.slot) > newest.getTime());
        const runLate = (p.policy === "RUN_ONCE" || p.policy === "RECONCILE") && !laterRan && now.getTime() - newest.getTime() <= p.catchUpWindowMs;
        const toRecord = runLate ? missing.slice(0, -1) : missing;
        try { report.recordedMissed = await recordMissedSlots(db, p.id, toRecord, this.d.instanceId, p.policy === "MANUAL_REVIEW" ? "NEEDS_MANUAL_REVIEW" : runLate || (laterRan && p.policy !== "SKIP") ? "CAUGHT_UP_BY_LATER_RUN" : "NOT_RUN"); }
        catch (err) { this.d.log("scheduler.catch_up.record_failed", { schedule: p.id, errorName: err instanceof Error ? err.name : "Error" }); }
        if (runLate) {
          report.caughtUp = newest.toISOString();
          try { report.outcome = await runScheduledJob(e.job, e.run, { log: this.d.log, slot: this.slot(p.id, newest, true) }); }
          catch (err) { report.outcome = "failed"; this.d.log("scheduler.catch_up.run_failed", { schedule: p.id, errorName: err instanceof Error ? err.name : "Error" }); }
        }
        this.d.log("scheduler.catch_up", { schedule: p.id, policy: p.policy, missing: report.missing, recordedMissed: report.recordedMissed, caughtUp: report.caughtUp, outcome: report.outcome, truncated });
      }
      reports.push(report);
    }
    return reports;
  }
}
