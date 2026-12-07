# R3 scheduler reliability (R3-D)

**Implementation:**
- `packages/shared/src/ops/{cron,schedules,calendar}.ts`: evaluator, registry, policies, missed-run detection.
- `services/scheduler/src/{durable,scheduledJob,index}.ts`: slot claims, catch-up, wiring.
- `packages/database/src/stores/opsStore.ts`: persistence.
- Migration 0063: `ops_schedule_runs`.

**Tests:**
- `tests/unit/observability/r3Cron.test.ts` (13);
- `tests/unit/worker/r3ScheduledSlots.test.ts` (9);
- `tests/integration/ops/r3Scheduler.test.ts` (11, real PostgreSQL as a role built from the real scripts).

## 1. Schedule identity and idempotent execution

- **A schedule** is its id plus its cron expression and time zone. **A slot** is the cron's scheduled instant (node-cron passes it), floored to the minute; it is not the possibly-late wall clock.
- **Claim before run.** Every fire goes through `runScheduledJob` with a slot hook. The hook INSERTs `(schedule_id, slot)` with `UNIQUE (schedule_id, slot)`, so exactly one claimant runs a slot, even with two schedulers. Tested: 4 concurrent fires from 2 instances → 1 ran, 3 `already_claimed`.
- The outcome is recorded after the run:
  - RAN, SKIPPED_BY_SAFETY or FAILED with the error class;
  - duration;
  - the writer's database role, stamped by a trigger.
- **Database down at claim time:** the slot does NOT run (`not_recorded`). It stays unaccounted and its policy handles it later. A slot is never run without its record.
- **Safety gates are unchanged.** The static test "every scheduler cron callback goes through runScheduledJob" still passes. `trade_state` and `research_intake` keep their gates, and a safety skip is now recorded as SKIPPED_BY_SAFETY.

## 2. Catch-up policies

| Policy | Missed slots | Used by |
|---|---|---|
| **RUN_ONCE** | ONE catch-up run for the newest missed slot inside the schedule's catch-up window; older ones recorded MISSED | `market_bars_enqueue` (window 6 h; the job id is per symbol per day), `ops_retention_prune` |
| **RECONCILE** | the job evaluates current state, so one catch-up run reconciles every missed slot; the others are recorded MISSED (`CAUGHT_UP_BY_LATER_RUN`) | `risk_decision_expiry`, `circuit_breaker_evaluation`, `ops_alert_evaluation` |
| **SKIP** | recorded MISSED (`NOT_RUN`), never run late | `opportunity_cycle_enqueue` (a stale scan has no value) |
| **MANUAL_REVIEW** | recorded MISSED (`NEEDS_MANUAL_REVIEW`), never run automatically; a CRITICAL alert | every `trade_state` job, whatever it declares (enforced by `effectivePolicy`; none exists yet) |

**A newer success covers older misses.** When a successful run exists for a slot NEWER than every missed slot, the missed slots are recorded MISSED (`CAUGHT_UP_BY_LATER_RUN`) and nothing runs late. RECONCILE jobs evaluate current state, and RUN_ONCE needs only one run, which already happened. This refinement was found on the real stack: after a restart, slots still inside the grace period would otherwise have caused a second, pointless catch-up at the next pass. It is tested on real PostgreSQL and re-verified on the real stack.

**Bounded:**
- one catch-up run per schedule per pass;
- at most the newest 200 expected slots considered, inside a 24 h look-back;
- passes run 5 s after start and every 10 min.

Tested: a 3-day outage of an every-minute schedule considers ≤ 200 slots and runs once.

**Abandoned runs:** a RUNNING slot whose claimant has no fresh scheduler heartbeat (2 min) and is older than 30 min is closed FAILED / `ABANDONED`. It is never re-run blindly.

## 3. Missed-run detection

`scheduleStatus` compares the schedule's expected slots with its history over the last 24 h, after a grace period per schedule (3–15 min):
- the window never starts before the schedule's first recorded slot, or before the scheduler's start, so a new schedule is not "missed";
- slots in the future are ignored.

| Finding | Meaning | State |
|---|---|---|
| unaccounted slot | expected, no row at all: nobody claimed it | DEGRADED (FAILED for MANUAL_REVIEW) |
| open MISSED | recorded MISSED and not yet followed by a successful run | DEGRADED |
| recovered MISSED | a MISSED row followed by a successful run (the policy handled it) | HEALTHY |
| newest run FAILED, or RUNNING > 30 min | | DEGRADED / FAILED |

The scheduler **publishes its resolved schedule list in its heartbeat**, so readers judge missed runs against what actually runs (environment overrides included), never a guess.

## 4. Cron evaluator and time zone

- **Fields:** 5 fields, or 6 with a single fixed seconds value. Names JAN–DEC and SUN–SAT; weekday 7 = Sunday.
- **Day matching:** day-of-month and day-of-week are combined with **AND**, exactly as node-cron 4 matches. This is not the classic Vixie OR.
- **Unsupported tokens** (`L`, `W`, `#`, `?`, sub-minute seconds) are refused. The schedule still runs (node-cron), but its detection is reported as unavailable (`detectable: false`) instead of guessed.
- **Time zone** is explicit: `TWINS_SCHEDULER_TIMEZONE`, default `UTC`, the zone every default expression is written in. The value is passed to node-cron. Only zones the evaluator handles exactly are accepted (UTC and IST, which has no daylight saving); anything else refuses to start with a clear message.

## 5. NSE sessions and holidays

- Session-aware schedules (`market_bars_enqueue`, `opportunity_cycle_enqueue`) expect no slot on weekends or on **configured exchange holidays**.
- The holidays are the SAME configuration as the Kite market-hours module (`TWINS_KITE_HOLIDAYS`, from the exchange circular), parsed by the same rules. A unit test asserts parity with `marketState` for every day of a year.
- Nothing is invented. With no holidays configured, a holiday's slots are expected, and a missed one is **reported**, never silently excused.
- Job execution is unchanged: R3 changes what is *expected*, not what runs.

## 6. Defect fixed: the opportunity job id

- **Before:** `jobId: opportunity-${slot}` with `slot = "2026-11-16T04:00Z"`. BullMQ 6 refuses any custom id with a single `:` (`Custom Id cannot contain :`), so every scheduled enqueue threw, and the catch logged only `opportunity enqueue failed: Error`.
- **After:** `opportunityJobId(slot)` = `opportunity-2026-11-16T0400Z`. It is stable per slot, so duplicates are still deduplicated, and the slot key in the job data is unchanged.
- **Proof:** the real-Redis test asserts the old id is refused, and the new id is accepted and deduplicates.

## 7. Schedules

| Id | Default cron (UTC) | Effect | Policy | Catch-up window |
|---|---|---|---|---|
| `market_bars_enqueue` | `0 4 * * 1-5` | market_data | RUN_ONCE | 6 h |
| `risk_decision_expiry` | `* * * * *` | risk_housekeeping | RECONCILE | 24 h |
| `circuit_breaker_evaluation` | `* * * * *` | risk_housekeeping | RECONCILE | 24 h |
| `opportunity_cycle_enqueue` | `*/15 3-10 * * 1-5` | research_intake | SKIP | — |
| `ops_alert_evaluation` (new) | `* * * * *` | operations | RECONCILE | 24 h |
| `ops_retention_prune` (new) | `17 21 * * *` | operations | RUN_ONCE | 24 h |
