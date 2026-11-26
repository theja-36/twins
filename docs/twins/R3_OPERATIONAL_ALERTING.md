# R3 operational alerting (R3-F)

**Implementation:**
- `packages/shared/src/ops/alertRules.ts`: the rules, pure functions.
- `services/scheduler/src/opsAlerts.ts`: the evaluator and lifecycle.
- `packages/database/src/stores/opsStore.ts`: `raiseAlert`, `resolveAlertsExcept`, `markAlertDelivery`, `alertsAwaitingDelivery`.
- Migration 0063: `ops_alerts`.
- `packages/alerting/src/alerter.ts`: `senderFromEnv` (the existing relay / webhook senders).

**Runs as:** the scheduler's `ops_alert_evaluation` job, every minute by default (`TWINS_OPS_ALERT_CRON`), policy RECONCILE.

## 1. Rules

| Rule | Severity | Trigger | Threshold | Cooldown | Resolves when | External |
|---|---|---|---|---|---|---|
| `ops.component.heartbeat_missing` | CRITICAL | an expected process (`TWINS_OPS_EXPECTED_COMPONENTS`, default api, worker, scheduler) has no fresh heartbeat | no beat for 8 intervals, or never recorded | 15 min | a fresh heartbeat | yes |
| `ops.component.degraded` | WARNING | a process reports a stalled or failing loop, stalled jobs or failing jobs | any such reason | 30 min | the reason disappears | yes |
| `ops.queue.not_progressing` | WARNING | waiting work nobody consumes or completes | oldest waiting > 10 min with no consumer progress in 10 min, or no consumer | 30 min | the queue moves or empties | yes |
| `ops.schedule.missed` | WARNING | an expected slot has no record, or a MISSED slot is not yet followed by a success | any, after grace | 60 min | a successful run after it | yes |
| `ops.schedule.manual_review` | CRITICAL | a MANUAL_REVIEW schedule missed a slot | any | 60 min | an operator runs or waives it | yes |
| `ops.schedule.failed` | WARNING | the newest run FAILED, or a run is RUNNING > 30 min | newest run | 60 min | a later success | yes |
| `ops.budget.uncertain` | WARNING | uncertain AI / Apify spend kept at its worst case | any open item | 6 h | reconciled | yes |
| `ops.budget.uncertain_aged` | CRITICAL | an uncertain item waited > 24 h | oldest > 24 h | 12 h | reconciled | yes |
| `ops.backup.stale` | CRITICAL | last successful backup older than its window, or the last attempt failed | > 26 h, or ok = false | 6 h | a successful backup | yes |
| `ops.backup.status_unavailable` | WARNING | the backup status is not exported to the scheduler | file missing / unreadable | 24 h | the file appears | **no** (in-app only) |
| `ops.redis.unreachable` | CRITICAL | the scheduler cannot ping Redis | at evaluation | 15 min | ping succeeds | yes |

**Missing inputs are never treated as a cleared condition.** An input that cannot be read raises its own alert (for example `status_unavailable`), or prevents resolution: the evaluator does not resolve anything in a pass where any input was unavailable.

## 2. Lifecycle

| Step | Behaviour |
|---|---|
| **Deduplication** | one OPEN row per (rule, subject), enforced by a partial unique index; a repeat is TOUCHED (occurrences + 1) |
| **Escalation** | a higher severity on an open alert re-arms delivery |
| **Resolution** | an OPEN alert whose condition is absent at an evaluation with all inputs readable is RESOLVED |
| **Cooldown** | a rule + subject RESOLVED within its cooldown that fires again is REOPENED in place and **not re-delivered** (flapping notifies once) |
| **Audit** | every OPENED / REOPENED / ESCALATED / RESOLVED transition and every delivery outcome is an `audit_events` row (actor `system:scheduler`, codes and ids only) |
| **Retention** | resolved alerts older than `TWINS_OPS_RETENTION_DAYS` (30, clamped 7–400) are pruned by `twins_ops_prune` |

## 3. Delivery: never claimed without confirmation

**In-app and external are separate states.**
- The OPEN row itself is the in-app alert.
- `delivery_state` tracks the external destination:

| State | Meaning |
|---|---|
| `NOT_CONFIGURED` | no relay or webhook configured; the alert is still recorded in-app |
| `NOT_REQUIRED` | INFO, or an in-app-only rule |
| `PENDING` | owed a delivery |
| `DELIVERED` | **only** when `AlertSender.send()` returned true (the relay or webhook answered 2xx) |
| `FAILED` | the sender reported failure; retried after a 5-minute back-off, up to 5 attempts |

A CHECK constraint makes `DELIVERED` impossible without a delivery time. The payload is built by the existing `buildAlert` (an allow-list of detail keys, secret-pattern scrubbing). The destination is shown only as the sender's label (host).

## 4. Tests (real PostgreSQL, system role from the real scripts)

`tests/integration/ops/r3Scheduler.test.ts` (alert evaluator block) and `r3OpsDatabase.test.ts` (alert lifecycle):
- a missing heartbeat opens ONE CRITICAL alert;
- a failing sender → FAILED, attempts 1, no re-attempt inside the back-off;
- after the back-off a confirming sender → DELIVERED, attempts 2;
- every step is audited;
- the process beats again → RESOLVED;
- it disappears again inside the cooldown → REOPENED in place, not re-delivered, still one row;
- no sender → NOT_CONFIGURED;
- the unexported backup status → WARNING, NOT_REQUIRED.

Unit tests (`r3Health.test.ts`) cover every rule's trigger and the redaction of subjects.
