# Phase 9, step 22: Telegram capture coverage, delay and gaps (TG-14, TG-15; 27 November 2026)

Found by the GR-16 re-verification:
- TG-14: "a per-channel message-sequence gap detector is not built".
- TG-15: "live per-source coverage reporting is partial".

Branch `feat/p5-step22-capture-coverage`, worktree `.claude/worktrees/p5-step22`, on top of step 21.

**Status:**
- Repository only. No migration, and no change to the capture client or to what is captured.
- Nothing deployed, nothing committed.

## 1. What it does

Everything is computed from the stored, immutable rows (`telegram_messages` and the observed deletions). Nothing is estimated. Policy `telegram-capture-coverage-v1`.

| Part | Meaning |
|---|---|
| Sequence gaps (TG-14) | <ul><li>The User API capture accepts channels only, and a channel's server message ids form one sequence.</li><li>An id between two stored messages that TWINS does not hold is a **gap record**: "ids not stored".</li><li>An observed deletion explains its id. Otherwise the reason is unknown: deleted before capture saw it, a message without text or a service message (neither is stored), or missed.</li><li>A gap is never read as "no messages".</li><li>Ids before the first and after the last stored message of the window cannot be checked, and the report says so.</li></ul> |
| Capture delay (TG-14) | <ul><li>For a live message: the time from its own timestamp to TWINS accepting it, and then the wait for the worker.</li><li>Not measured: a history import, a message first seen already edited, and the Bot API path.</li><li>A source clock ahead of TWINS is counted apart, never as a delay.</li></ul> |
| Coverage (TG-15) | <ul><li>Per channel and capture method: messages, first and last time, lowest and highest id, how many were first seen already edited, and what the method cannot see.</li><li>Deletions appear only as observed. Nothing is claimed as recovered.</li><li>An ACTIVE registry channel with nothing stored is listed as **NOTHING_STORED**: "not evidence that it posted nothing".</li></ul> |
| Warnings | <ul><li>`ops.capture.gap`: 20 or more ids in one run that are not stored and that no observed deletion explains.</li><li>`ops.capture.delayed`: a live message accepted more than 300 s after its own time.</li><li>Both are WARNING, look at the last 24 h, and use the scheduler's existing deduplication, cooldown (6 h), resolution and delivery.</li><li>The thresholds are engineering defaults the owner may tighten. A breach blocks and changes nothing.</li></ul> |

| Layer | Change |
|---|---|
| `packages/shared/src/ops/captureCoverage.ts` | The pure computation: `captureCoverage`, `captureFactsOf` and `BLIND_SPOTS`. |
| `packages/shared/src/ops/alertRules.ts` | The two rules and their evaluation. They are evaluated only when capture facts are given. |
| `packages/database/src/stores/captureCoverageStore.ts` | Five set-based reads, however many channels there are. It reads the window's originals (the newest 20 000 per channel, marked `truncated` when there are more), the observed deletions inside the id range, the all-time spans, and the ACTIVE registry channels. |
| API `GET /admin/operations/capture` | Administrator only, read-only, 7 days. It is in the route catalogue and the BFF relay, with a strict relay schema. |
| Scheduler (`opsAlerts.ts`) | Reads the last 24 h. If the read fails it is an unavailable input, so nothing resolves on it. |
| Operations → Providers | A "Telegram capture coverage" frame: <ul><li>the channels with their state;</li><li>the runs of ids not stored, largest first;</li><li>what each capture method holds and cannot see;</li><li>the notes.</li></ul> Silence is UNKNOWN, never healthy. |

## 2. Proof

| Suite | Result |
|---|---|
| `tests/unit/ops/captureCoverage.test.ts` | 9/9: <ul><li>an injected run of 25 ids is a gap record and raises `ops.capture.gap`;</li><li>observed deletions explain their ids;</li><li>small runs are listed and not warned on, and exactly 20 warns;</li><li>live and history rows share one sequence;</li><li>an injected 900 s delay raises `ops.capture.delayed`;</li><li>a history import, a first-seen-edited row, a missing acceptance time and a clock ahead are never delays;</li><li>NOTHING_STORED and NOT_CHECKABLE;</li><li>the blind spots;</li><li>the rules are stated.</li></ul> **Negative control:** with the threshold changed to `>` and the deletions ignored, 2 tests fail; the file was restored byte-identical and they pass again. |
| `tests/integration/ops/captureCoverage.test.ts` (real PostgreSQL; the scheduler's real system role; rows dated 2032) | 4/4: <ul><li>the store returns the originals (a revision row and an older message are left out), the deletions inside the id range only, and the spans;</li><li>a row limit truncates and says so;</li><li>the injected gap (25 ids, 3 seen deleted, 22 unexplained) and the 900 s delay are recorded;</li><li>the scheduler's pass raises both warnings for that channel only, and resolves them two days later;</li><li>an ACTIVE registry channel with nothing stored is NOTHING_STORED (inside a rolled-back transaction).</li></ul> |
| `tests/integration/api-contracts/r3OpsShapes.test.ts` | 16/16. The real route output passes the strict relay schema, and the seeded channel is GAPS_AND_DELAYED. That output (only that channel) is the new `real.capture` in `frontend/e2e/fixtures/ops.sample.json`. |
| Ops integration (`r3Scheduler`, `canaryFeedAlerts`) | pass, unchanged |
| Contracts and ops unit suites | 17 files / 117 tests |
| Frontend | <ul><li>`ops.test.tsx`: 17/17, with the new case: the run, the delay, the blind spots, the policy; NOTHING_STORED is UNKNOWN, not healthy; the empty state.</li><li>`allowlist.test.ts`: passes.</li><li>Type-check and lint: clean.</li></ul> |
| Browser | `operations.spec.ts` gains the frame in the sections test, and the Providers tab in the axe and no-horizontal-scroll test at all six widths and both themes. **Not yet run:** the spare ports are busy with the step 19 and 20 suites. It runs in the final full regression. |

## 3. Limits

- The warnings reach anyone only once the scheduler runs (A-4) and an alert destination exists (O3).
- Messages without text are not stored by the capture client, so a few missing ids are normal. Sending their ids (content-free) would let the report explain them. That would change the capture client and needs a migration, so it is left for later.
- Filling a gap is a bounded history import, which already exists and needs the owner's yes.

## 4. A test-only fix found by the step 20 regression: the position monitor scoped to each test's trader

**What failed.** The step 20 full integration run on a fresh database gave 1 998 passed and 1 failed. The failure: `paperExecutionApi.test.ts`, "entry, exits, realised P&L … reconcile to the cent", timed out at 20 s. In the step 19 run it took 1.45 s, and in step 17, 6.3 s.

**Root cause.**
- The test called `monitorPositions` three times without a scope, so each call walked every active account in the shared test database.
- By the end of the run there were 311 accounts, one transaction each, under a load average near 18.
- On the same database with 69 accounts, the unscoped test took 3 045 ms against 365 ms scoped.
- Unscoped calls also acted on other tests' leftover OPEN positions (22 at the end of the run). So "at least one exit" could have been satisfied by another test's position.

**Fix (tests only).**
- The remaining 15 unscoped calls now pass `{ users: [<this test's trader>] }`, as `tradingPipeline.ts` already did (Phase 5, 5.9):
  - `paperExecutionApi` 3;
  - `masterWorkflow` 5;
  - `r5EndToEnd` 1;
  - `stage07` 6.
- The paging test (`r2MonitorPaging`) runs on its own scratch database and stays unscoped.
- The production monitor is unchanged: it still walks every active account.
- The four files pass 61/61; the test that timed out takes 365 ms.
