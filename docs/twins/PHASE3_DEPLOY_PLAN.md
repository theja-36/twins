# Deploy plan: Phases 1–3 to the persistent instance :3180

*Written 26 Nov 2026, 15:45 UTC (21:15 IST). **This is a plan only: nothing in it has been run.** Every step that touches :3180 or its database needs your explicit yes in chat. The facts in §2 were read on 26 Nov 15:42 UTC with read-only commands (`pending-migrations`, `status`, file and log timestamps).*

## 1. What would go live

`up` runs the **whole working tree** (uncommitted): it applies pending migrations, re-applies the role scripts, then restarts the API, worker and web app from the tree. So this deploy ships Phase 1 (approval inbox), Phase 2 (audit RLS, retry/dead-letter, reassignment, limit entry, term structure, dataset universe, v8 UI) and Phase 3 (v9 layouts, option chain) together.

### Database: four additive migrations, applied in ONE transaction

The runner applies all pending migrations inside a single transaction: all four commit together or none do.

| Migration | What it does | Existing data touched | Lock |
|---|---|---|---|
| 0086 trader inbox | 3 new tables (trader notifications, delivery attempts, single-use approval-link tokens), 2 functions, append-only triggers | none | none on existing tables |
| 0087 audit tenancy (G-19) | row-level security on `audit_events` (enabled, not forced) + 2 policies; chain trigger runs as owner; security baseline re-recorded (audited) | `ops_alerts`: resolves **only** the alerts this migration itself raises inside the transaction (older open alerts stay open) | short ACCESS EXCLUSIVE on `audit_events`, no rewrite |
| 0088 retry + reassignment | delivery outcome DEAD_LETTERED, `twins_due_inbox_retries`, `distribution_reassignments` table, `twins_reassign_recommendation` door | none (constraints changed only on 0086's new, empty table) | none on existing tables |
| 0089 dataset universe | 3 columns on `quant_datasets`; existing rows read `UNSTATED` (no row rewritten) | none | short, no rewrite |

0087 is forward-only (its documented rollback is a later migration).

### Role scripts (re-applied by `up`)

Changed since the last `up` (26 Nov 00:38 UTC): `app-role.sql` (grants the two 0088 doors), `auth-role.sql` and `platform-role.sql` (now **INSERT-only** on `audit_events`, which the API's start-up role-boundary check requires after 0087).

### Code

| Service | Running since | What changes |
|---|---|---|
| API | 26 Nov 08:49 UTC | inbox and approval-link routes, reassignment, limit entry, term structure, option chain (`GET /quant/options-chain`), contract catalogue, role-boundary check |
| Worker | 26 Nov 00:38 UTC | inbox dispatch and retry/dead-letter job, reassignment guard in the cycles, limit-entry monitoring, dataset universe validation |
| Web app | built 26 Nov 08:49 UTC | v8 + v9 UI (Phase 2 and 3), Learn, inbox screens |

**Nothing leaves TWINS after the deploy:** the Telegram, WhatsApp and e-mail inbox adapters are hard-wired `NOT_CONFIGURED`; an attempt is recorded as `SKIPPED_NOT_CONFIGURED`, never sent. Only the in-app inbox delivers.

**Unchanged:** paper trading only, live trading disabled, Kite read-only, scheduler off, crawling off, ledger export off, research agents and paper pipeline as set (ON), SMTP settings, accounts, sessions, stored credentials and the vault key.

## 2. Preconditions (read-only, 26 Nov 15:42 UTC)

| Check | Result |
|---|---|
| `pending-migrations` | 86 of 90 applied; pending **exactly** 0086, 0087, 0088, 0089; no applied migration differs from its file |
| Runner will pick them up | their journal times are all later than the newest applied one (0085) |
| `status` | Postgres and Redis healthy; API `ok`, paper, `liveTradingEnabled: false`; worker running; scheduler not running; ledger export off; 2 administrators, 2 traders, 17 connections, 9 stored credentials, 1 active vault key |
| Disk | 13 GiB free; a backup is about 1.9 MB |
| Market | closed (NSE 09:15–15:30 IST); the worker restart interrupts the paper pipeline for seconds |
| Stub preview :3190 | **running**: `build-frontend` refuses while it runs, so it is stopped first |
| Other sessions | all linked sessions idle (the deploy takes the tree as it is) |
| Tests on this tree | root unit 5 372/0, integration 1 940/0/57 on a fresh 90-migration database, frontend unit 819/0, full browser 761/0 ([PHASE3_COMPLETION_REPORT.md](PHASE3_COMPLETION_REPORT.md)) |

## 3. Steps

Window: any time the market is closed (tonight, or before 09:00 IST). Expected outage: about 10 seconds for the API and web app.

| # | Step | Command | Expect, or STOP |
|---|---|---|---|
| 0 | Your yes (and the choices in §6) | — | — |
| 1 | Before-fingerprint (hashes, counts and ids only: migrations, row counts, accounts, sessions, roles' grants, policies, Keychain fingerprints, container and volume ids) | scratchpad script | saved for §4 |
| 2 | Backup + checksum | `bash tools/local-persistent/twins-local.sh backup` | `.dump`, `.sha256`, `.keys.txt` written |
| 3 | Restore check (scratch database `twins_local_restore_check` inside the same container; no new instance) | `… restore-check <dump>` | restored counts equal live; credentials open with the Keychain ring. STOP otherwise |
| 4 | **Rehearsal** on the scratch copy: the real migrator pointed at the scratch database, then the five role scripts against it; compare with live; then drop it (same method as the 0085 deploy) | migrator + `psql -d twins_local_restore_check`, then `… restore-drop` | 90 migrations; +4 tables; RLS + 2 policies on `audit_events`; +3 columns; security integrity clean; only migration-raised alerts resolved. STOP on any other difference |
| 5 | Keep the current web build | copy `~/.twins-local/frontend` to `~/.twins-local/frontend.before-phase3-<time>` | copy present |
| 6 | Stop the stub preview | `bash frontend/scripts/preview.sh stop` | ports 3190 and 4090 free |
| 7 | Build the web app | `bash tools/local-persistent/twins-local.sh build-frontend` | build OK, `BUILD_INFO` updated |
| 8 | Prove again what will be applied | `… pending-migrations` | still exactly 0086–0089. STOP otherwise |
| 9 | Deploy | `bash tools/local-persistent/twins-local.sh up` | migrations + role scripts, then API, worker and web restarted |
| 10 | Verify | `… status`, `… pending-migrations`, `… verify-db` | 90 of 90, none pending; every `verify-db` check PASS (its write probes are rolled back); API health paper / live off; new routes answer 401 without a session, BFF relays 401 `no-store`; `/login` 200 |
| 11 | After-fingerprint, every difference explained (§4) | scratchpad script | no unexplained difference |
| 12 | Your own check in the browser at http://localhost:3180 (I never sign in as your accounts) | — | — |
| 13 | Record the deploy (completion matrix, memory); restart the preview only if you want it | — | — |

## 4. Expected differences (after vs before)

- `drizzle.__drizzle_migrations` +4 rows.
- New tables: `trader_notifications`, `trader_notification_deliveries`, `approval_link_tokens`, `distribution_reassignments` (empty).
- New functions (0086, 0088); `twins_audit_chain_before_insert` becomes SECURITY DEFINER.
- `audit_events`: row-level security on, policies `audit_events_insert` and `audit_events_read`; new audit rows for the DDL, the privileged changes and `security.baseline_updated`.
- `quant_datasets`: 3 new columns, existing rows `UNSTATED`.
- `ops_alerts`: alerts first raised during the migration are RESOLVED with a note; none older changes.
- Grants: auth and platform roles lose SELECT and keep INSERT on `audit_events`; app role gains EXECUTE on the 0088 doors.
- Process ids, `ops_process_heartbeats`, transient BullMQ keys, the web `BUILD_INFO`.

Anything else is a STOP and is reported.

## 5. Rollback

| What fails | When | What happens / what to do |
|---|---|---|
| A migration | inside `up`, before any service is stopped | the transaction rolls back (nothing applied); `up` exits; the current API, worker and web app keep running untouched |
| A role script | inside `up`, after the migrations | `up` exits before stopping services; the current services keep running on the new (additive) schema; the scripts are idempotent, so fix and re-run |
| The new web app | after `up` | copy `frontend.before-phase3-<time>` back and `restart-frontend` (the previous UI works against the new API, which only adds routes) |
| The new API or worker | after `up` | **no copy of the previously running backend code exists**: it was the uncommitted tree as it stood at 00:38 and 08:49 UTC. Options: fix forward (preferred), or `down` (data kept) while fixing. Restoring the backup into the live database discards every write since it and is destructive, so it needs its own yes |

That last row is the main weakness of deploying an uncommitted tree. A commit before the deploy (§6) would make the deployed code a fixed, recoverable point.

## 6. Your decisions

1. **Deploy, yes or no**: covers steps 1–11 (backup, rehearsal on a scratch copy, stopping the preview, build, `up`, `verify-db`).
2. **Commit first?** Recommended: it gives the deploy a code rollback point. Without it, the deploy runs the uncommitted tree as all earlier deploys did.
3. **When**: now (market closed) or a time you name.
4. **The :3190 preview** after the deploy: leave it stopped (one URL, as you asked before) or start it again.

## 7. Executed (26 Nov 2026, on your "Commit, then deploy")

| Step | Time (UTC) | Result |
|---|---|---|
| Commit | 15:45 | `3ce349f` on `feat/master-build` (1 252 files; screenshot images under `docs/` left uncommitted, about 209 MB); not pushed. Secret scan: only deliberate fake test fixtures; no full e-mail address |
| Before-fingerprint | 15:46 | 86 migrations, 4 accounts, 36 sessions, 826 audit events, no alerts |
| Backup + restore-check | 15:47 | `twins-local-20261126T154719Z.dump` (1.9 MB), checksum OK; restored copy equal to live; 9 of 9 credentials open with the Keychain key |
| Rehearsal (scratch copy, same container) | 15:47–15:48 | migrator + 5 role scripts: 90 migrations, +4 tables, RLS + 2 policies on `audit_events`, +3 columns, 16 migration audit rows, 2 alerts raised and resolved inside the migration; integrity 75/0; audit chains PASS. Role attributes in the scripts already equal the live roles, so nothing shared changed. Scratch dropped |
| Keep web build | 15:48 | `~/.twins-local/frontend.before-phase3-20261126T154850Z` |
| Stop preview, build | 15:48–15:49 | :3190 stopped; `build-frontend` from `3ce349f` |
| `pending-migrations`, `up` | 15:49:24–15:49:32 | exactly 0086–0089 pending; `up` OK: 90 of 90, API `ok` (paper, live trading off), worker running, scheduler off, ledger export off |
| `verify-db` | 15:50 | first run 57 PASS / 1 FAIL: its "RLS forced wherever enabled" rule knew only one reviewed exception and not 0087's deliberate one. The rule now names both and a new strict check requires `audit_events` to have exactly its two reviewed policies; rerun **59/59 PASS** |
| Audit chains (read-only) | 15:50 | PASS, 32 chains; `audit_events` 842 rows unbroken |
| Routes | 15:51 | `/inbox`, `/admin/distribution/reassignments`, `/quant/options-chain`, `/quant/options-term-structure`: API 401 without a session; BFF 401 `no-store`; `/login` 200; `/` redirects to sign-in; the v9 stylesheet is served |
| Logs | 15:51 | API and worker: 0 errors since start |
| After-fingerprint | 15:51 | every difference explained: the structural changes above (identical to the rehearsal), +16 audit rows, 2 resolved alerts, +2 heartbeat rows (the restarted API and worker), capture state and transaction identity (runtime). Accounts, sessions and every other table unchanged |

Not done here: your own check of the screens with your accounts (I never sign in as them). The :3190 preview stays stopped (one URL), and nothing is pushed.
