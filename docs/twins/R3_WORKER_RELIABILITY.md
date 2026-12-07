# R3 worker reliability (R3-C)

**Implementation:**
- `services/worker/src/reliability.ts`: `QUEUE_POLICIES`, `workerOptionsFor`, `ProgressTracker`.
- `services/worker/src/index.ts`: wiring and heartbeat.
- `services/worker/src/outbox.ts`: the tick hook.

**Tests:**
- `tests/integration/runtime/r3BullmqLocks.test.ts`, on REAL Redis in REAL child processes;
- the existing crash suites (`crashRecovery`, `researchCrashRecovery`, `executionCrashRecovery`, `outcomeCrashRecovery`).

## 1. The lock hypothesis, verified rather than assumed

**Hypothesis (R3 brief):** long-running jobs lose their BullMQ lock and are processed twice.

**Method:** real BullMQ 6.3.11 workers on the dedicated test Redis (127.0.0.1:16379). Each case runs in a separate child process (`tests/integration/runtime/crash/r3LockChild.ts`) so that one process's event loop can be blocked, or the process killed, without touching the test runner. The lock settings are short and test-only (lock 1 s, stall check 0.5 s) so the effects appear in seconds.

| Case | Result | Conclusion |
|---|---|---|
| An **asynchronous** job running 4 s (4× its lock), while a second worker runs the stall checker | processed **once**, never stalled | **REFUTED** for async work. BullMQ renews the lock from a timer every lock/2, however long the job awaits. |
| A job that **blocks its event loop** 3.5 s (longer than its lock) | a second worker detects it **stalled** and processes it again; when the first wakes, its handler has already run, and BullMQ refuses its completion (`Missing lock for job … moveToFinished`) | **CONFIRMED, for this cause only**. Blocking longer than the lock means the renewal timer cannot fire, so the job runs twice. |
| **SIGKILL** mid-job | a replacement recovers and completes it within ~1.5 s (lock + stall interval); its return value is the replacement's | re-delivery after a crash is normal; handlers must be idempotent |
| A job that stalls a second time (`maxStalledCount` 1) | ends **FAILED**: "job stalled more than allowable limit" | re-delivery is bounded; never an infinite loop |
| The same job id enqueued twice | **one** job | a double scheduler fire is one job |
| `close()` during an active job | waits for it to complete; nothing is re-delivered | graceful shutdown is safe |
| Redis interruption: every client connection killed server-side (`CLIENT KILL TYPE normal`) | the worker reconnects and processes the next job; nothing is lost | |
| **Docker:** the test Redis container paused 4 s mid-stream (`docker pause twins-redis-crash`) | all 10 jobs (5 before, 5 after) processed **exactly once** | |

**A real defect found by these tests:** BullMQ 6 refuses a custom job id containing exactly one `:`. The pre-R3 scheduler built `opportunity-<YYYY-MM-DDTHH:MMZ>`, so every scheduled opportunity enqueue failed; the error was caught and logged only as `Error`. Fixed in the scheduler (`R3_SCHEDULER_RELIABILITY.md`).

## 2. Production settings, with reasons

Long async work keeps its lock, so lock loss comes only from a dead process or an event-loop block longer than the lock. Each lock is therefore sized well above the longest synchronous stretch its handler can have. The stall interval bounds crash recovery to about lock + interval.

| Queue | Lock | Stall check | Max stalled | Concurrency | Why |
|---|---|---|---|---|---|
| `signal_queue` | 60 s | 30 s | 1 | 2 | async database I/O; synchronous parsing of one message is milliseconds. 60 s tolerates GC pauses, and a crash recovers in ~90 s. The durable outbox lease (5 min) recovers independently. |
| `market_queue` | 60 s | 30 s | 1 | 4 | an async HTTP fetch with its own timeout |
| `opportunity_queue` | 300 s | 60 s | 1 | 1 | the scan ranks the universe in CPU-bound loops; one cycle per 15-minute slot. A crash recovers in ~6 min, inside the slot, and slot idempotency makes the re-run safe. |

Override: `TWINS_QUEUE_<QUEUE>_LOCK_MS`, accepted only between 10 000 and 1 800 000 ms.

**Measured, not assumed:**
- The worker reports its worst **event-loop block** each heartbeat (`perf_hooks.monitorEventLoopDelay`).
- A block above half of a queue's lock is published as `LOCK_RENEWAL_AT_RISK:<queue>` before it can cause a stall.

## 3. Per job type

| Job | Queue | Purpose | Duration | Idempotency under re-delivery | Retry | Failure handling | Side effects | Paid external call |
|---|---|---|---|---|---|---|---|---|
| Telegram intake | signal | claim the outbox row, ingest, run the signal pipeline | ms–s | the durable outbox claim (lease, attempt counter) and the message's unique key (`crashRecovery.test.ts`) | 3, exponential 1 s; the outbox dead-letters after its own maximum | dead-letter + CRITICAL alert (existing) | database rows | **no** |
| Market bars | market | one symbol's daily bars | s | job id per symbol per day + bar upsert | 3, exponential 2 s | failed job visible; next day re-fetches | bars; one free provider request | **no** |
| Opportunity cycle | opportunity | scan, revalidate, research, then evaluation and decision cycles | s–min | scan idempotent per slot key (`beginScan`: STARTED / RESTARTED / COMPLETED); research leases; the decision cycle supersedes rather than duplicates | 3, exponential 5 s | a slot that keeps failing stays FAILED and is visible | research candidates, packages, PAPER decisions (never an order) | **no** |

## 4. Retry classification and paid operations

- **No BullMQ job makes a paid provider call.** The AI calls (`apps/api/src/ai/aiService.ts`) and the Apify collection (`apps/api/src/news/sourceService.ts`) run inside API requests, never in a queue. They keep their own at-most-once rules:
  - AI calls the fallback only after a provider-side failure, and counts any timed-out or unknown-cost attempt as **uncertain** at its worst case;
  - Apify never re-sends a start whose outcome is unknown; the reservation stays at its cap.
- This is pinned by `QUEUE_POLICIES[*].paidExternalCall === false` (asserted in the lock test file).
- Uncertain spend is resolved only by an administrator with evidence (`R3_BUDGET_RECONCILIATION.md`), **never by a retry**.

## 5. Progress, not liveness

`ProgressTracker` counts BullMQ events. It reads only job ids, attempt numbers and the error **class** — never data or messages.
- A failure that will be retried counts as `retried`; only a final failure counts as `failed`.
- Interval-loop ticks are wrapped by `tick()`, which records ticks, failures, last tick, last success and failure class.

**Health rules** (`packages/shared/src/ops/health.ts`, unit-tested):

| Condition | Verdict |
|---|---|
| no heartbeat recorded | UNKNOWN |
| heartbeat older than 3 intervals | STALE |
| heartbeat older than 8 intervals | FAILED |
| a loop not ticking for 4 of its intervals | DEGRADED |
| stalled jobs | DEGRADED |
| failures newer than the last success | DEGRADED |
| waiting work older than 10 min with no consumer progress in 10 min | queue NOT_PROGRESSING, whatever the worker count says |
| work waiting and no consumer at all | queue FAILED |
