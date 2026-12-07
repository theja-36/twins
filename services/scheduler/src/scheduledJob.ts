import { evaluateSafety } from "@twins/runtime-state";

/**
 * Every scheduled job declares what it can touch, and goes through runScheduledJob (a static test fails if a cron callback bypasses it):
 *  - "market_data"  : only fetches/enqueues external market data. It does not create, modify or act on trade state, so it is not gated
 *                     by the trading/kill-switch state (stale prices would only make later decisions worse; nothing trades from it).
 *  - "trade_state"  : can create, modify or act on trade state (proposals, orders, positions, exits...). It runs only while TRADING_ENABLED
 *                     is true AND the kill switch is inactive AND the state is readable; otherwise it is skipped and a safety event is emitted.
 *  - "risk_housekeeping" : only REMOVES exposure or RECORDS risk state (appends EXPIRED risk-decision versions; records and alerts circuit-breaker state). It never
 *                     creates a decision, approval or order, so - like the kill switch itself - it must keep running while trading is off or the kill switch is on.
 *  - "research_intake" : (Stage 05) creates or researches RESEARCH CANDIDATES only (scans, revalidation, research packages). It never creates a decision, approval or order, so it does not need TRADING_ENABLED
 *                     (trading is off by default and research must still run), but it is intake-class work: it is skipped while the intake control is off, the kill switch is active or the state is unreadable.
 *  - "operations"   : (R3) observes the platform and prunes the operational tables only (alert evaluation, retention). It touches no trading, research or user data, so it is not gated.
 * No trade_state job exists yet; this is the boundary future ones must use.
 *
 * R3 DURABILITY: with a `slot` hook the job's slot is CLAIMED in ops_schedule_runs BEFORE anything runs (one claimant per slot, even with two schedulers), and its outcome (RAN, SKIPPED_BY_SAFETY,
 * FAILED + error class) is recorded after. A slot that cannot be claimed (the database is unreachable) does NOT run: it is left unaccounted, reported as missed, and handled by the schedule's catch-up policy.
 */
export type JobEffect = "market_data" | "risk_housekeeping" | "trade_state" | "research_intake" | "operations";

export interface ScheduledJobSpec {
  name: string;
  effect: JobEffect;
}

/** The durable record of one slot (services/scheduler/src/durable.ts). */
export interface SlotHook {
  readonly scheduleId: string;
  readonly slot: Date;
  claim(): Promise<boolean>;
  finish(outcome: "RAN" | "SKIPPED_BY_SAFETY" | "FAILED", durationMs: number, errorCode: string | null): Promise<void>;
}

export interface ScheduledJobDeps {
  log?: (event: string, fields: Record<string, unknown>) => void;
  slot?: SlotHook;
}

export type ScheduledJobOutcome = "ran" | "skipped_by_safety" | "already_claimed" | "not_recorded";

const errorClass = (e: unknown): string => { const n = e instanceof Error ? (e.name === "Error" ? "ERROR" : e.name) : "ERROR"; return /^[A-Za-z0-9_]{1,60}$/.test(n) ? n : "ERROR"; };

export async function runScheduledJob(spec: ScheduledJobSpec, run: () => Promise<void>, deps: ScheduledJobDeps = {}): Promise<ScheduledJobOutcome> {
  const slot = deps.slot;
  if (slot) {
    let mine: boolean;
    try { mine = await slot.claim(); } catch (e) { deps.log?.("scheduler.slot.claim_failed", { job: spec.name, slot: slot.slot.toISOString(), errorName: errorClass(e) }); return "not_recorded"; }
    if (!mine) { deps.log?.("scheduler.slot.already_claimed", { job: spec.name, slot: slot.slot.toISOString() }); return "already_claimed"; }
  }
  const t0 = Date.now();
  const finish = async (outcome: "RAN" | "SKIPPED_BY_SAFETY" | "FAILED", code: string | null): Promise<void> => {
    if (!slot) return;
    try { await slot.finish(outcome, Date.now() - t0, code); } catch (e) { deps.log?.("scheduler.slot.finish_failed", { job: spec.name, slot: slot.slot.toISOString(), outcome, errorName: errorClass(e) }); }
  };
  if (spec.effect === "trade_state") {
    const refusal = await evaluateSafety("trading", `scheduler.${spec.name}`);
    if (refusal) {
      deps.log?.("scheduler.job.skipped_by_safety", { job: spec.name, effect: spec.effect, reason: refusal.reason });
      await finish("SKIPPED_BY_SAFETY", null);
      return "skipped_by_safety";
    }
  }
  if (spec.effect === "research_intake") {
    let refusal;
    try { refusal = await evaluateSafety("intake", `scheduler.${spec.name}`); } catch { refusal = { reason: "state_unreadable" }; } // fail closed
    if (refusal) {
      deps.log?.("scheduler.job.skipped_by_safety", { job: spec.name, effect: spec.effect, reason: refusal.reason });
      await finish("SKIPPED_BY_SAFETY", null);
      return "skipped_by_safety";
    }
  }
  try { await run(); } catch (e) { await finish("FAILED", errorClass(e)); throw e; }
  await finish("RAN", null);
  return "ran";
}
