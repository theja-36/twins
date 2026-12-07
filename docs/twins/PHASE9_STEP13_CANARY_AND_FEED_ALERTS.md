# Phase 9, step 13: alerts for the canary and the market-data feeds (GR-11, GR-15)

27 November 2026. Owner's Autonomous Completion Directive. Branch `feat/p5-step13-alerts` (worktree `.claude/worktrees/p5-step13`), built on the step 12 state.

**Status:**
- Repository only. No migration. Nothing is deployed and nothing is committed.
- The scheduler that evaluates these alerts stays OFF on :3180 until the owner switches it on (A-4).

## 1. What changed

GR-11 asked for the canary's result in Operations: done in step 11. GR-15 asked for per-source freshness thresholds and **breach alerts**: the thresholds existed (`freshness-policy-v1`, Phase 6), the alerts did not. A failed canary was also visible only to someone who opened Operations.

**Three new rules** (`packages/shared/src/ops/alertRules.ts`):

| Rule | Severity | When | Silent when |
|---|---|---|---|
| `ops.canary.failed` | CRITICAL, delivered | the canary's newest result is FAILED, or REFUSED (not an isolated database) | — |
| `ops.canary.stale` | WARNING, delivered | the canary ran before but its newest result is older than 26 h, or unreadable | the canary has never run on this host (not yet scheduled: owner's decision) |
| `ops.data.feed_stale` | WARNING, delivered | an owner-feed file is not FRESH by its rule (e.g. 15-minute bars: 30 min in session; out of session: since the last close) | a feed this host does not produce |

**Where the facts come from** (`services/scheduler/src/opsAlerts.ts`, the existing `ops_alert_evaluation` job):
- **The canary:** `canary.json` in `TWINS_STATUS_DIR`.
- **The feeds:** each owner-feed file's OWN time (`as_of`) in `TWINS_OWNER_FEED_DIR`.
  - A file is re-read only when its size or modification time changes.
  - Nothing is fetched; only files on disk are read.
  - The file-to-rule map (`FEED_FILE_KINDS`) is now one shared list, used by both the API's data-quality view and the scheduler.
- **The launcher:** `start_scheduler` passes both directories (read only).

The alert lifecycle is unchanged (dedupe, cooldown, resolution, delivery, audit).

## 2. Tests

All on SYNTHETIC files.

| Suite | Result |
|---|---|
| Unit (`tests/unit/ops/canaryFeedAlerts.test.ts`) | 4/4: the rules declared; never-run and old callers silent; FAILED / REFUSED / 26 h boundary / unreadable; each non-fresh feed per file with its rule's numbers. With the existing rule tests: 12/12 |
| Integration (`tests/integration/ops/canaryFeedAlerts.test.ts`, real PostgreSQL, real system role) | 2/2: <ul><li>a FAILED canary opens a CRITICAL alert, the next pass resolves it;</li><li>an hour-old bar feed in session opens the feed alert with its numbers, fresh data resolves it;</li><li>a feed not produced stays silent.</li></ul> The existing scheduler tests: 13/13 |
| Real-API shapes (`r3OpsShapes`) | 15/15; the stub fixture's alert rules recaptured (11 → 14) |
| Operations screen (`ops.test.tsx`) | 16/16 |
