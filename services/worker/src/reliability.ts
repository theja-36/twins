import { monitorEventLoopDelay, type IntervalHistogram } from "node:perf_hooks";
import type { Worker, Job } from "bullmq";
import type { LoopProgress, QueueProgress } from "@twins/shared";

/**
 * R3: worker reliability. Three things, all measured rather than assumed:
 *
 * 1. EXPLICIT LOCK SETTINGS per queue (QUEUE_POLICIES). BullMQ renews a job's lock every lockDuration/2 from a TIMER, so a long ASYNCHRONOUS job keeps its lock however long it runs; the lock is lost
 *    only when (a) the process dies, or (b) the event loop is blocked longer than lockDuration (the renewal timer cannot fire). Both were reproduced on real Redis (tests/integration/runtime/
 *    r3BullmqLocks.test.ts). The settings below size lockDuration well above the longest synchronous stretch each handler can have, and stalledInterval so a crashed worker's job is recovered in
 *    about lockDuration + stalledInterval. maxStalledCount 1: a job that stalls twice is FAILED (visible), never re-run indefinitely. Every handler is idempotent under re-delivery (per job type below).
 * 2. PROGRESS, not liveness: every worker event (active, completed, failed, stalled) and every interval-loop tick is counted here and published in the process heartbeat, so health is "jobs are moving",
 *    never "a process exists" or "Redis answers".
 * 3. EVENT-LOOP BLOCKING is measured (perf_hooks.monitorEventLoopDelay). The heartbeat reports the worst block since the previous beat; a block above half of a queue's lockDuration is reported as a
 *    lock-renewal risk BEFORE it causes a stall.
 */
export interface QueuePolicy { queue: string; lockDurationMs: number; stalledIntervalMs: number; maxStalledCount: number; concurrency: number; purpose: string; idempotency: string; retry: string; sideEffects: string; paidExternalCall: boolean }
export const QUEUE_POLICIES: Readonly<Record<string, QueuePolicy>> = {
  signal_queue: { queue: "signal_queue", lockDurationMs: 60_000, stalledIntervalMs: 30_000, maxStalledCount: 1, concurrency: 2,
    purpose: "durable Telegram intake: claim the outbox row, ingest the message, run the signal pipeline",
    idempotency: "the durable outbox claim (lease, attempt counter) and the message's unique key: a re-delivered job finds the row already claimed or processed (tests/integration/runtime/crashRecovery.test.ts)",
    retry: "BullMQ attempts set by the producer (outbox reconciler) with backoff; the outbox dead-letters after its own maximum", sideEffects: "database rows only (signals, validations, claims)", paidExternalCall: false },
  market_queue: { queue: "market_queue", lockDurationMs: 60_000, stalledIntervalMs: 30_000, maxStalledCount: 1, concurrency: 4,
    purpose: "fetch daily bars for one watchlist symbol from the market-data provider",
    idempotency: "job id per symbol per day (scheduler) and an upsert of bars: a re-run inserts nothing new", retry: "attempts 3, exponential 2 s (scheduler); provider calls have their own timeout",
    sideEffects: "market_bars rows; one free provider request per attempt", paidExternalCall: false },
  opportunity_queue: { queue: "opportunity_queue", lockDurationMs: 300_000, stalledIntervalMs: 60_000, maxStalledCount: 1, concurrency: 1,
    purpose: "one opportunity cycle per slot: scan (CPU-bound ranking over the universe), revalidate, research, then the evaluation and decision cycles",
    idempotency: "the scan is idempotent per slot key (beginScan: STARTED / RESTARTED / already COMPLETED), research uses leases, the decision cycle supersedes rather than duplicates",
    retry: "attempts 3, exponential 5 s (scheduler); a slot that keeps failing stays FAILED and is visible", sideEffects: "research candidates, research packages, PAPER decisions (never an order)", paidExternalCall: false },
  web_crawl_queue: { queue: "web_crawl_queue", lockDurationMs: 120_000, stalledIntervalMs: 60_000, maxStalledCount: 1, concurrency: 1,
    purpose: "one bounded crawl of one web source (Crawlee, asynchronous network I/O; parsing is per page and short)",
    idempotency: "the web_crawl_jobs claim (lease, attempt counter); per attempt the collection run is keyed webjob:<job>:<attempt>; evidence dedupes by source + URL; observations are append-only",
    retry: "BullMQ attempts 1 (the job row owns retries: backoff + jitter, DEAD_LETTER after max_attempts); a stalled job's lease expires and the loop re-offers it", sideEffects: "public web pages fetched under the egress policy; news_evidence, run, observation rows", paidExternalCall: false },
};

const MAX_BLOCK_FRACTION = 0.5;
const nowIso = (): string => new Date().toISOString();
const safeCode = (e: unknown): string => { const n = e instanceof Error ? (e.name === "Error" ? "ERROR" : e.name) : "ERROR"; return /^[A-Za-z0-9_]{1,60}$/.test(n) ? n : "ERROR"; };

export class ProgressTracker {
  private readonly queues = new Map<string, QueueProgress>();
  private readonly loops = new Map<string, LoopProgress>();
  private readonly starts = new Map<string, number>();
  private readonly eld: IntervalHistogram | null;
  private lastBlockMs = 0;
  constructor(measureEventLoop = true) {
    this.eld = measureEventLoop ? monitorEventLoopDelay({ resolution: 20 }) : null;
    this.eld?.enable();
  }
  queue(name: string): QueueProgress {
    let q = this.queues.get(name);
    if (!q) { const p = QUEUE_POLICIES[name]; q = { name, concurrency: p?.concurrency ?? 1, active: 0, completed: 0, failed: 0, retried: 0, stalled: 0, lastStartedAt: null, lastCompletedAt: null, lastFailedAt: null, lastFailureCode: null, maxDurationMs: null, lockDurationMs: p?.lockDurationMs ?? null }; this.queues.set(name, q); }
    return q;
  }
  /** Counts a BullMQ worker's lifecycle. Never touches job data (only ids, attempt numbers and the error CLASS). */
  attach(worker: Pick<Worker, "on">, name: string): void {
    const q = this.queue(name);
    worker.on("active", (job: Job) => { q.active += 1; q.lastStartedAt = nowIso(); if (job?.id) this.starts.set(`${name}:${job.id}`, Date.now()); });
    worker.on("completed", (job: Job) => { q.active = Math.max(0, q.active - 1); q.completed += 1; q.lastCompletedAt = nowIso(); this.duration(name, job?.id); });
    worker.on("failed", (job: Job | undefined, err: Error) => {
      q.active = Math.max(0, q.active - 1); q.lastFailedAt = nowIso(); q.lastFailureCode = safeCode(err); this.duration(name, job?.id);
      const attempts = job?.opts?.attempts ?? 1;
      if (job && job.attemptsMade < attempts) q.retried += 1; else q.failed += 1; // a failure that will be retried is a RETRY, not a final failure
    });
    worker.on("stalled", () => { q.stalled += 1; });
  }
  private duration(name: string, id: string | undefined): void {
    if (!id) return; const k = `${name}:${id}`; const t = this.starts.get(k); this.starts.delete(k);
    if (t !== undefined) { const q = this.queue(name); q.maxDurationMs = Math.max(q.maxDurationMs ?? 0, Date.now() - t); }
  }
  loop(name: string, intervalMs: number): LoopProgress {
    let l = this.loops.get(name);
    if (!l) { l = { name, intervalMs, ticks: 0, failures: 0, lastTickAt: null, lastOkAt: null, lastFailureCode: null, running: false }; this.loops.set(name, l); }
    return l;
  }
  /** Wraps one interval-loop tick: counts it, marks success or the failure CLASS. A tick that is already running is reported as such and skipped by the caller. */
  async tick<T>(name: string, intervalMs: number, fn: () => Promise<T>): Promise<T | undefined> {
    const l = this.loop(name, intervalMs);
    l.ticks += 1; l.lastTickAt = nowIso(); l.running = true;
    try { const v = await fn(); l.lastOkAt = nowIso(); l.lastFailureCode = null; return v; }
    catch (e) { l.failures += 1; l.lastFailureCode = safeCode(e); return undefined; }
    finally { l.running = false; }
  }
  /** The worst event-loop block (ms) since the previous call; resets the measurement window. */
  takeEventLoopBlockMs(): number {
    if (!this.eld) return 0;
    const ms = Math.round(this.eld.max / 1e6); this.eld.reset(); this.lastBlockMs = ms; return ms;
  }
  /** Queues whose lock renewal the measured blocking puts at risk (block > half the lock). */
  lockRisks(blockMs = this.lastBlockMs): string[] { return [...this.queues.values()].filter((q) => q.lockDurationMs !== null && blockMs > q.lockDurationMs * MAX_BLOCK_FRACTION).map((q) => q.name); }
  details(intervalMs: number): Record<string, unknown> {
    const block = this.takeEventLoopBlockMs();
    const risks = this.lockRisks(block);
    return { intervalMs, queues: [...this.queues.values()].slice(0, 12), loops: [...this.loops.values()].slice(0, 16), eventLoopMaxBlockMs: block, ...(risks.length ? { notes: risks.map((q) => `LOCK_RENEWAL_AT_RISK:${q}`) } : {}) };
  }
  stop(): void { this.eld?.disable(); }
}

/** The BullMQ Worker options for a queue: the explicit lock settings above (an explicit override must stay inside safe bounds). */
export function workerOptionsFor(queue: keyof typeof QUEUE_POLICIES, env: Record<string, string | undefined> = process.env): { lockDuration: number; stalledInterval: number; maxStalledCount: number; concurrency: number } {
  const p = QUEUE_POLICIES[queue]!;
  const key = `TWINS_QUEUE_${queue.toUpperCase()}_LOCK_MS`; const raw = env[key];
  let lock = p.lockDurationMs;
  if (raw !== undefined && raw !== "") { const n = Number(raw); if (!Number.isInteger(n) || n < 10_000 || n > 1_800_000) throw new Error(`${key} must be an integer between 10000 and 1800000`); lock = n; }
  return { lockDuration: lock, stalledInterval: Math.min(p.stalledIntervalMs, lock), maxStalledCount: p.maxStalledCount, concurrency: p.concurrency };
}
