# TWINS authoritative live state (26 November 2026, 00:04 UTC)

*Deliverable 1 of the "Final End-to-End Completion Mission". Every value below was read at 26 Nov 2026 00:04–00:06 UTC from the persistent instance (`localhost:3180`, database `twins_local` in container `twins-pg-local`) with read-only queries (`default_transaction_read_only=on`), the launcher's `status` and `telegram-capture status`, `docker ps`, and the live logs. Nothing was changed during this reconciliation.*

## 1. The two "conflicting" reports, reconciled

Both reports came from this same session, at different times; neither is wrong for its moment.

| Report | Time | What it said | Why |
|---|---|---|---|
| Full-platform audit | 25 Nov 22:30 UTC | capture stopped since 22 Nov 21:19 UTC; 38 real messages | true then: the capture container had exited (last exit 0) and nothing was received after 22 Nov |
| Follow-up | 25 Nov 23:42–23:57 UTC | capture connected to 3 channels; 54 intake jobs completed; proxy reconnect fixed | the owner approved `telegram-capture start` (23:42); the client caught up 15 missed messages (38 → 53); the egress proxy was fixed and restarted (23:54:44) |

**Current truth (00:04 UTC, 26 Nov):** capture running and signed in, 3 channels, 53 messages, 54 intake jobs completed, 0 failed.

## 2. Runtime

| Item | Value | Source |
|---|---|---|
| Containers running | `twins-pg-local` (healthy, up 2 days), `twins-redis-local` (healthy), `twins-tg-capture-local` (up 22 min), `twins-tg-egress-local` (up 9 min) | `docker ps` |
| Other TWINS containers | demo, web, master, crash, int, fresh: all **exited** days ago (not part of :3180) | `docker ps -a` |
| Processes | API `127.0.0.1:4100`, web `127.0.0.1:3180`, broker callback `127.0.0.1:8765`, worker running; **scheduler not running (by design)**; ledger export off | launcher `status` |
| API health | `{"status":"ok","tradingMode":"paper","liveTradingEnabled":false}` | launcher `status` |
| Heartbeats | API RUNNING (started 25 Nov 23:45:20, last beat 00:04:50); worker RUNNING (started 25 Nov 19:53:36, last beat 00:04:43) | `ops_process_heartbeats` |
| Deployed web build | built 2026-11-25T23:45:14Z from `ef028ec` + working tree (BUILD_ID `CYrrbS3rmJZFd3k8LCMf4`) | `~/.twins-local/frontend/BUILD_INFO` |
| Migrations | 86 of 86 | launcher `status` |
| Accounts | ADMIN 2, TRADER 1; 1 live session | `users`, `user_sessions` |
| Provider connections | 16; credential versions 7 (vault key `k20261116`) | launcher `status` |
| Git | branch `feat/master-build`, HEAD `ef028ec`, **859 changed or untracked paths, nothing committed** | `git status --porcelain` |

## 3. Telegram capture

| Item | Value |
|---|---|
| Client / proxy | running / running; image `twins-local-capture:tdlib-1.8.68`; credentials in the Keychain |
| Authentication | `READY` |
| Last heartbeat to TWINS | 2026-11-26 00:04:24 UTC |
| Channels | 3 ACTIVE, verified 21 Nov 20:52–21:02 UTC: 1 SIGNAL (history import DONE), 2 NEWS |
| Messages | 53 = 31 `api_history` (message times 16–20 Nov, imported 21 Nov 22:05 UTC) + 22 `api_live` (latest message time 25 Nov 14:11 UTC, latest received 25 Nov 23:42 UTC) |
| Message events | 53 `seen`, **3 `deleted_observed`** (recorded 25 Nov 23:42:11, during the catch-up) |
| Intake outbox | 54 COMPLETED, 0 pending, 0 dead |
| Proxy since the fix (restart 25 Nov 23:54:44) | **1** reconnect (the restart itself) in 10 minutes; proxy log: 1 `egress.allowed`, 1 `egress.ready ranges=9` (before the fix: one reconnect every ~15.6 s) |

## 4. What real data has produced (totals)

| Stage | Count | Note |
|---|---|---|
| Signals / option claims / risk decisions | 2 / 16 / 36 (all PENDING) | the 2 "signals" are the parser defect below |
| Research runs | 18 orchestrator, 234 agent | none completed favourably |
| News evidence / events | 8 / 8 | all promotional or link posts: untyped, no entities (correct) |
| Opportunity scans / candidates | 1 / 0 | 19 Nov |
| Decisions, approvals, paper orders, fills, positions, outcomes, AI runs | **0 each** | |
| Live broker orders / positions | 0 / 0 | live trading disabled |

## 5. `jobs` table: two failed jobs, and what they revealed

| When (UTC) | Job | Result |
|---|---|---|
| 21 Nov 22:05:16 | `market_bars` on `market_queue`, provider **Yahoo Finance**, instrument `ONLY.NS` | failed after 3 attempts: HTTP 404 |
| 25 Nov 23:42:11 | the same | the same |

53 jobs succeeded. **These two failures exposed two defects, both fixed in the repository in this mission (not yet live):**
1. The Telegram parser read "Buy only above …" (a message with no instrument) as an equity signal for the symbol `ONLY` and created an instrument for it. Fixed by parser `telegram-regex-v4` (filler words are never instruments).
2. The equity-signal path in the worker called **Yahoo Finance** unconditionally, an external provider call nobody had approved, independent of the scheduler (which is kept off for exactly that reason). Fixed: `TWINS_SIGNAL_MARKET_REFRESH` is OFF unless set to exactly `yahoo`. **The full-platform audit's statement "Yahoo: DISABLED_BY_SAFETY" was wrong and is corrected here.**

Both were put live by the owner-approved restart at 00:38:47 UTC (§7).

## 6. Market data

| Item | Value |
|---|---|
| Kite connections | 2 (feed owner trader `02465d52`; administrator `ba0c06a5`), both configured with plan `connect` |
| Token | expired (feed owner's 20 Nov 00:30 UTC) |
| Feed files | OHLC and last price 19 Nov 06:41 UTC; instrument reference, quotes, option quotes, option chain 19 Nov 09:32 UTC: **six days old** |

## 7. Deploy after this report

**DEPLOYED 26 Nov 2026 00:38:47 UTC on the owner's yes ("Yes, restart")**: `twins-local.sh up` (no migration: `pending-migrations` none; 86 of 86). Backup `twins-local-20261126T003823Z.dump` (1 872 283 B, sha256 OK, restore-check: live = restored, 7/7 credentials open, scratch dropped). API started 00:38:49, worker 00:38:52 (both after the last code change, 00:13:50); the web build is unchanged (BUILD_ID `CYrrbS3rmJZFd3k8LCMf4`); the database, Redis and Telegram capture containers were not touched. After: API health paper / live trading false; private routes 401; `verify-db` 58 PASS, all checks passed; API and worker logs 0 errors; capture reported to the new API at 00:39:06 UTC (READY, 3 channels); data unchanged (3 live sessions, 3 users, 53 messages, 54 intake jobs, 36 risk decisions, 55 jobs, 809 audit events). Live now: parser `telegram-regex-v4`, the Yahoo refresh OFF, news relevance on new events, the regime provider for `market-context-v1`, the read-only broker portfolio module (no route). Not committed. Rollback: the edits listed in `FULL_PLATFORM_TEST_REPORT.md` §9, reverted by hand, then `up`; the backup above for data (no data was changed).
