# :3180 restored after the reboot of 27 November 2026 (option (a), the owner's typed yes)

*A restoration, not a deployment. No new code was started, no migration was applied, nothing was committed or pushed, and no backup was deleted.*

**Every later `restart-api`, `up`, `status` and `verify-db` must run from the clean checkout's launcher:**

```bash
bash /Users/sara/.twins-local/backend-f3e3b69/tools/local-persistent/twins-local.sh status
```

The launcher in `/Users/sara/twins` would start the API and worker from that working tree, which holds uncommitted Phase 5 steps 1–5 code (R-1). `restart-frontend` keeps serving the saved build whichever launcher runs it.

## What runs, and from where

| Part | Source | Evidence |
|---|---|---|
| API (pid 24435) and worker (pid 24611) | `~/.twins-local/backend-f3e3b69`: a detached git worktree at **f3e3b69**, with nothing uncommitted | process working folder; `git status` empty; `@twins/database` resolves inside the copy |
| Web app on http://localhost:3180 | `~/.twins-local/frontend`, Next `BUILD_ID` **zcObz6goHaElRis0wF2m5** (the Phase 4 build of 26 Nov 22:11:33Z) | no file newer than its build stamp (2 161 files; digest of the copy `9c9ff03f31d4f3b2`, taken 27 Nov) |
| Database | `twins_local`, **90 of 90** migrations, none pending, none different | `pending-migrations` before and after; `up` applied nothing |

f3e3b69 is the last known-good backend:
- **Deploy point.** 3ce349f was committed at 15:45 UTC on 26 Nov, and `up` ran at 15:49:24 from that tree.
- **Same code.** From 3ce349f to f3e3b69 there are no changes in `apps`, `packages`, `services`, `adapters`, `infrastructure`, `tools` or the package files. The only other change is the `verify-db` ops script.
- **No restarts since.** The API ran as one process (pid 98738) from 26 Nov 15:49:29Z to 27 Nov 11:52 UTC, and the worker started once.

## Sequence (27 Nov 2026, UTC)

| Time | Step | Result |
|---|---|---|
| ~11:59 | The Mac rebooted (macOS 27.0 → 27.2) | The API, worker and web app stopped. Postgres had shut down cleanly at 11:53:52 (a checkpoint, so no crash recovery). |
| 12:27 | `docker start twins-pg-local twins-redis-local` | Both healthy; 90 of 90 recorded; `pending-migrations`: none pending; Redis PONG |
| 12:28 | `backup` | `~/.twins-local/local/backups/twins-local-20261127T122816Z.dump` (2 015 030 bytes), SHA-256 OK |
| 12:28 | `restore-check`, then `restore-drop` | Restored copy equal to live: 90 migrations, 4 accounts, 852 audit events, 17 connections, 9 credential versions, 139 row-security policies. 9 of 9 credentials open with the Keychain key. The scratch database was dropped; the backup file is kept. |
| 12:29 | `docker start twins-tg-egress-local twins-tg-capture-local` | The existing containers, not re-created. `twins-fpa-pg` and `twins-fpa-redis` were not touched. |
| 12:29 | `up` from the clean checkout | API `ok` (paper, live trading off), worker running, scheduler not running, ledger export off, web app on :3180 |

## Checks after the restore

| Check | Result |
|---|---|
| `verify-db` | **59 of 59 PASS** |
| API health | `{"status":"ok","tradingMode":"paper","liveTradingEnabled":false}`. Session routes answer 401 without a session. |
| Worker | Started with `tradingMode=paper liveTradingEnabled=false`; heartbeats every minute; no errors in its log |
| PostgreSQL / Redis | healthy / healthy (PONG) |
| Telegram capture | READY, 3 channels watched, last contact 12:31:08Z. One warning at 12:29:38 while the API was still starting. |
| Web app | `/login` 200; `/` redirects to `/login`; the static path of build `zcObz6goHaElRis0wF2m5` answers 200 |
| Safety | `TRADING_ENABLED` false, kill switch off, intake on (all version 1, unchanged since the seed); legacy paper switch OFF; the paper pipeline ON as set on 19 Nov (paper stages only); scheduler not running; web crawling off; ledger export off |
| Kite | read-only by code (`packages/kite/src/allowlist.ts`): only read GETs and the sign-in token exchange; every order, modification or cancellation is refused. The token has been expired since 20 Nov. |

**Left by the reboot (D-1):** the API row of 26 Nov 15:49 still says RUNNING, with its last beat at 11:52:52 and no final beat. The worker of 26 Nov stopped cleanly at 11:52:53. The steps 1–5 fix for this is not deployed.

**Not verified here:** signing in with the owner's own accounts. That is the owner's action: I never sign in as them.

## Second restore: the 18:30 UTC restart (macOS 27.2.1 update), the owner's typed yes "Yes, restore :3180 now"

The same sequence, from the same clean checkout (`~/.twins-local/backend-f3e3b69`, f3e3b69, nothing uncommitted).
- An orderly shutdown (a shutdownStall report, no panic).
- No migration applied.
- No code other than f3e3b69 and the pinned web build was started.
- No backup was deleted.
- `twins-fpa-pg` and `twins-fpa-redis` were not touched.

| Time (UTC) | Step | Result |
|---|---|---|
| 18:34 | `docker start twins-pg-local twins-redis-local` | both healthy; 90 of 90 recorded; `pending-migrations`: none pending, none different |
| 18:34 | `backup` | `~/.twins-local/local/backups/twins-local-20261127T183449Z.dump` (2 020 819 bytes), SHA-256 OK |
| 18:35 | `restore-check`, then `restore-drop` | <ul><li>the restored copy equals live: 90 migrations, 4 accounts, 852 audit events, 17 connections, 9 credential versions, 139 row-security policies;</li><li>9 of 9 credentials open with the Keychain key;</li><li>the scratch database dropped</li></ul> |
| 18:35 | `docker start twins-tg-egress-local twins-tg-capture-local` | the existing containers (not re-created) |
| 18:35 | `up` from the clean checkout | <ul><li>API `ok` (paper, live trading off);</li><li>worker running;</li><li>scheduler not running;</li><li>ledger export off;</li><li>web app on :3180 from the pinned build</li></ul> |

**Checks after the second restore:**

| Check | Result |
|---|---|
| `verify-db` | **59 of 59 PASS**, 0 FAIL |
| Processes | API (pid 8975) and worker (pid 9691) run from `~/.twins-local/backend-f3e3b69` |
| Web | <ul><li>`BUILD_ID` `zcObz6goHaElRis0wF2m5`;</li><li>`/login` 200, `/` redirects to `/login`;</li><li>`/auth/me` without a session: 401</li></ul> |
| Capture | READY, 3 channels watched, last contact 18:36:28Z. One `control_unavailable` warning at start-up while the API was starting, as this morning. |
| Safety | <ul><li>`TRADING_ENABLED` false, kill switch off, intake on (all version 1);</li><li>the legacy paper switch OFF (seeded by 0031);</li><li>the paper pipeline ON as set on 19 Nov;</li><li>scheduler not running; web crawling off; ledger export off;</li><li>no error lines in the worker log</li></ul> |
| Kite | read-only by code (`packages/kite/src/allowlist.ts` in the running checkout) |
