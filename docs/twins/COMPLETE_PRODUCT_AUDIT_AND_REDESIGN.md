# TWINS — Complete Product Audit, Redesign and Completion (24 November 2026)

Owner directive: "TWINS — Complete Product Audit, Premium UI/UX Redesign & Full-Stack Completion" (24 Nov 2026). This report follows its Part 14. Every statement here comes from the repository, a test run, or a database built from the repository's migrations during this session. Where something comes from an earlier record and was not re-checked here, the report says so.

**Levels of evidence used throughout** (Part 7): *Implemented* (code exists) · *Unit tested* · *Integration tested* (real PostgreSQL 16, real roles) · *Browser tested* (Playwright against the stub backend, synthetic data) · *Deployed* (running on the persistent app at `http://localhost:3180`) · *Verified with real external data*. These are different claims. A route that loads is not counted as a working screen.

**Deployed on 25 Nov 2026 at 03:29 UTC, on the owner's approval ("Yes, deploy it"):** migration 0085, the API, the worker and the web app (v6 with D51–D53) on `http://localhost:3180` (§0.0). **Nothing was committed or pushed.** Until that deploy the persistent app, its database, its accounts and its sessions were not touched, and no migration was applied to it. Crawling, ledger export and external collection stay off. No Higgsfield credits were spent.

---

> **Update 25 Nov 2026, evening: "Complete remaining tasks & premium v7 upgrade".** Tracked in [REMAINING_TASKS_EXECUTION.md](REMAINING_TASKS_EXECUTION.md). **v7 and the e-mail changes were deployed to :3180 at 19:53 UTC on the owner's approval (no migration). Nothing is committed.**
> - Admin sign-in: VERIFIED, no defect; the owner signed in successfully at 06:22 and 18:19 UTC.
> - Owner e-mail correction: script ready and rehearsed; BLOCKED until the owner types the exact address.
> - PostgreSQL 16 client tools: installed and verified.
> - SMTP delivery: retries, status, templates and the Access Code policy are TESTED against a mock server; real sending is blocked on a provider and a verified domain ([EMAIL_DELIVERY.md](EMAIL_DELIVERY.md)).
> - v7 design layer: TESTED across all 69 page states and LIVE on :3180 since 19:53 UTC.

## 0. Update for the master directive of 25 Nov 2026 ("Complete Product Audit, UX/UI Redesign & Full-Stack Completion")

The 25 Nov directive repeats the 24 Nov scope and adds four things. Each is listed below with what was done and its evidence. Final test totals for everything are in §12.

### 0.0 Deployment to :3180 (25 Nov 2026, 03:26–03:31 UTC)

**Approval:** the owner answered "Yes, deploy it" to "Deploy migration 0085 and the new frontend to :3180?". The commit was a separate decision and was not approved, so the deploy ran from the working tree, as 0079–0084 did. Before starting, a check of file times showed that nothing but this report had changed since the final test runs of §12, so no other session's edits went live unseen.

**Steps, in order:**

| UTC | Step | Result |
|---|---|---|
| 03:26 | Fingerprint before (hashes, counts and ids only: git state, containers, volumes, Keychain value fingerprints, build copy, migrations, functions, constraints, grants, every table's row count and content hash) | kept in the session scratchpad |
| 03:26:54 | `twins-local.sh backup` | `~/.twins-local/local/backups/twins-local-20261125T032654Z.dump` (1 786 133 bytes) with its `.sha256` and `.keys.txt` |
| 03:26:54 | Copy of the running build | `~/.twins-local/frontend.before-d51-20261125T032654Z` (the 23 Nov v5 build) |
| 03:27 | `pending-migrations` | applied 85 of 86; none different from the repository; pending: **only** `0085_trader_management_completion` |
| 03:27 | **Rehearsal** on a scratch copy: `restore-check` of that backup into the scratch database `twins_local_restore_check` **inside the existing container** (no new container or app instance), then the real migrator and the five role scripts against the scratch copy only | restored copy equal to live (85 migrations, 3 accounts, 793 audit events, 16 connections, 7 credential versions, 130 policies; 7 of 7 credentials opened with the Keychain key ring). After 0085, exactly the expected changes and nothing else (table below); integrity 73 of 73. Scratch database dropped afterwards. |
| 03:28:55 | `build-frontend` | compiled; new `BUILD_ID` |
| 03:29:16 | `pending-migrations` again, then `up` | migration applied, role scripts re-applied, API, worker and web app restarted (03:29:18–21); `up` took 7 s |
| 03:30–03:31 | Checks after deploy | below |

**What changed on :3180** (fingerprint after `up` against the one taken just before it; identical to the rehearsal):

| Item | Before | After | Why |
|---|---|---|---|
| Migrations | 85 | **86** | 0085 |
| Functions in `public` | 211 | **222** | 11 new; `twins_access_code_rotate(uuid, uuid, text)` and `twins_trader_access_check` replaced with the same signatures and the same grants |
| Constraints | 1 392 | **1 395** | primary key and two foreign keys of the new table; `account_requests_via_check` now also allows `ADMIN_CREATED` |
| Tables | — | **+`access_code_expiry`, 0 rows**, owner-only grants (no runtime role can read it) | D52 |
| `audit_events` / `audit_chain_heads` | 793 | 800 | 7 `ddl.create_function` rows written by the existing DDL audit |
| `ops_process_heartbeats` | 79 | 81 | the restarted services |
| `twins_txn_identity` | — | rewritten | the restarted services' connections |
| Everything else | — | **unchanged** | every other table's content hash (users, sessions, account requests, paper accounts, connections, stored credentials…), containers, volumes, Keychain fingerprints, vault key |

`access_code_expiry` is empty, so every existing Access Code keeps working with no end date. The only trader on :3180 has **no Access Code yet**: issue one in Trader Management (Manage → Access Code). It is now shown once with a **Copy** button, and it is also written to the local outbox.

**Checks after deploy:**
- `verify-db`: **58 PASS, 0 FAIL** (including governance and audit protections, 73 checks, and the same result as seen by `twins_system`).
- API on `127.0.0.1:4100`, no session: all 9 new or changed trader routes answer **401** (an unknown route answers 404, so the routes exist and require a session). Through the web app's relay on :3180 the new reads answer **401 with `no-store`**.
- `http://localhost:3180/login` answers 200 and shows the new sign-in page (show/hide on the Access Code, hints under each field), with no console errors. `/`, `/admin/traders`, `/login/admin` and `/login/trader` redirect to `/login`.
- Logs since the restart: API 0 errors, worker 0 errors. `health`: paper mode, live trading off.

**Unchanged by the deploy:** accounts (2 ADMIN, 1 TRADER); the paper pipeline and research agents stay as the owner set them on 19 Nov (on); crawling off; ledger export off; scheduler not running; live trading off; Moneycontrol stays stopped. No credential, e-mail or password was changed.

**Shipped with it:** the v6 "Reference" UI, which the owner had rolled back on 24 Nov (D51–D53 exist only in the v6 build; this was stated before the approval).

**Rollback options:**
- **UI only:** copy `~/.twins-local/frontend.before-d51-20261125T032654Z` back to `~/.twins-local/frontend` and run `restart-frontend`. The old UI works against the new API, because every route it calls still exists.
- **Database:** 0085 is additive and the old API code works with it. The 3-argument rotate behaves as before, and the sign-in check is unchanged while no expiry row exists. A full restore of the 03:26:54 backup is possible, but it loses everything written after 03:29 UTC (paper pipeline rows, sign-ins, audit). A trader created with `ADMIN_CREATED` prevents re-adding the old constraint.
- **API code:** the API runs from the working tree, which is still uncommitted. Committing it is the remaining safeguard (§13, item 1).

**Also seen during the deploy (read-only):** another failed administrator sign-in at **03:23 UTC**, before the deploy. It was on the same administrator account as §0.1. The account is active and not locked (one failure in the last 15 minutes), and no sign-in has succeeded since. The cause is the same as in §0.1.

### 0.1 Administrator sign-in failure: the exact root cause (read-only evidence, :3180, 25 Nov)

| Check | Evidence | Result |
|---|---|---|
| Is the app up and reachable at the approved address? | `twins-local.sh status`; `GET http://localhost:3180/login` → 200 | yes |
| Does the request reach the API? (the 127.0.0.1 origin trap of 22 Nov) | The API recorded the attempts (`auth.login_failed` in `audit_events`; rows in `auth_login_failures`). A BFF origin refusal never reaches the API. | yes, so the origin check was **not** the cause. The 23 Nov build that :3180 serves has the loopback redirect. |
| Which e-mail spelling was typed? | `auth_login_failures` keys are `sha256("login-failure:" + typed e-mail)`. The stored `…@gamil.com` spelling has **3** failures (24 Nov 19:31, 19:32 and 20:47 UTC); the `…@gmail.com` spelling has **0**. | The stored spelling was typed, so the typo was **not** the cause this time. |
| Account state | The platform owner's row: role ADMIN, **active**. The three audit rows carry the owner's id as target and `inactive: false`. | Found, active, and not locked (5 failures in 15 minutes are needed). |
| Password | In `AuthService.login` (`packages/auth/src/service.ts`), the only remaining refusal for a found, active ADMIN is `verifyPassword(...) === false`. No password change or reset is recorded since the last successful sign-in (23 Nov 20:34 UTC). | **Root cause: the password typed on 24 Nov does not match the stored one.** The hash is the one that worked on 23 Nov. |
| Session / CSRF / cookies / API mapping | The BFF maps 401 to the generic "Sign-in failed…" text, and 403 to its own "not accepted at this address" text. Sessions: none open for the owner. | working as designed |

**Fix (no credentials changed by me, as instructed):**
- If the password is forgotten, use **Forgot password?** on the administrator sign-in. :3180 writes the reset link to the local outbox; the operator reads it with `bash tools/local-persistent/twins-local.sh outbox`.
- That link sets a new password once and signs every session out. It is verified in this session by `e2e/onboarding.spec.ts` (stub) and by `e2e-real/onboarding.real.spec.ts` test 4 (real backend, 4/4).
- The stored `…@gamil.com` spelling still has to be typed until you approve correcting it.

Two things are deliberately **not** changed:
- The refusal message stays generic. Saying "wrong password" would confirm that an e-mail has an account.
- Authentication is not weakened.

### 0.2 Access Code shown once with a copy action; configurable expiry (D52, ADR-033)

**One-time display:**
- The answer that issues a code (approval, direct creation, new code) carries it once (`Cache-Control: no-store`).
- The screen shows it in a "shown once" card with a **Copy** button and a **Done** button. Done forgets it.
- It never appears in a list, the activity, the audit trail or a log. The database still holds only its SHA-256.
- It is still e-mailed (SMTP, or the labelled local outbox).

**Expiry:**
- Each new code can be "Until replaced" (the default), 7, 30 or 90 days. The API accepts 1–365 days; the database accepts one hour to 366 days.
- The database refuses an expired code exactly like a wrong one.
- Trader Management shows the end date, and "Access Code expired" once it passes.

**Already in place, unchanged:**
- 120-bit random codes, hashed;
- rotation invalidates the previous code at once and ends every session;
- revocation;
- rate limits: 10 sign-ins per Trader ID per minute, plus a 5-failure / 15-minute lockout;
- audit rows for issue, rotation and revocation, now also recording the expiry.

### 0.3 Trader Management additions (D53 and UI)

- **Onboarding status** per trader (account created → Access Code issued → first sign-in), derived only from real state.
- **Sign-in history** (successful sign-ins, from the audit trail).
- **Paper portfolio, read-only:** the trader's paper accounts (open, closed and working counts) and open positions, for their own administrator only. Each read is recorded in the trader's activity, and nothing can be changed from it.
- **Not built, and why:**
  - **"Reset onboarding"** is the same as Revoke followed by Issue Access Code (both exist). There is no separate onboarding state to reset.
  - **Login history of failed attempts per trader:** failures are stored only as hashed per-Trader-ID counters, by design, so they are not per-account events.

### 0.4 Preview URL policy

- The extra stub design preview on :3190 (with its stub API on :4090) was stopped with its own script (`frontend/scripts/preview.sh stop`).
- `.claude/launch.json` now lists only `http://localhost:3180`.
- The app's own e-mail links and sign-in origin were already pinned to :3180 (`TWINS_PUBLIC_ORIGIN` follows the launcher's `FE_PORT=3180`).
- Not removed: the Playwright test harness's temporary servers (127.0.0.1:3100/4010, only during a test run) and the integration tests' throwaway databases (created and dropped by the suite).
- Since this directive, no extra application instance (no `verify` instance) has been started.

### 0.5 Final completion report (directive Part 12)

| # | Item | Answer (evidence in this report) |
|---|---|---|
| 1 | Existing screens audited | 42 registered screens + 4 detail routes + 6 pre-session screens (+ the `/invite` redirect), all against the code (§2–§3) |
| 2 | Screens redesigned | 42 carry the v6 layer in the repository. 24 were composed or rebuilt individually (Trader Management this session); 18 were only restyled. The live app shows v6 again since the approved deploy of 25 Nov (§0.0); the owner had rolled it back on 24 Nov. |
| 3 | New screens added | 0 new routes. New capability was added inside existing screens (Trader Management profile, create dialog, one-time code, portfolio) rather than as duplicate pages. |
| 4 | Screens still pending | 18 to recompose individually (owner review per screen), plus the recommended new screens (§9: notification inbox, trade journal, reports, help) |
| 5 | Frontend | Built and stub-tested (§12). Deployed to :3180 on 25 Nov at 03:29 UTC (§0.0). |
| 6 | Backend | See §5.4. Gaps: notification inbox, equity series, market regime. |
| 7 | Integrations | See §6. Real data reached :3180 on 19 Nov (Kite) and 21 Nov (RSS); nothing is flowing today. |
| 8 | Authentication | Sign-in correct and hardened. Root cause of the 24 Nov failures: wrong password (§0.1). D52 and D53 deployed on 25 Nov (§0.0). |
| 9 | Security audit | §7 (no regressions; the definer, tenancy and credential sweeps pass) |
| 10 | Test results | §12 (exact totals) |
| 11 | Known limitations | §12 limitations; §4a UX gaps |
| 12 | External permissions / credentials still needed | SMTP account; Kite daily login; Telegram sign-in; licensed historical and options data; an error-reporting account; an off-host backup target; approval to re-enable collection |
| 13 | Production readiness | **Not production-ready:** nothing committed since 12 Nov, no real e-mail, no scheduled backups, and no external monitoring. The security model and the test depth are production-grade. |
| 14 | Exact remaining work | §8 and §11, in priority order; §13 approval list |

---

## 1. Executive summary

**Maturity.** TWINS is a large, deliberately conservative paper-trading and research platform:
- 42 registered screens, 4 detail routes and 7 pre-session pages;
- 282 browser-reachable API routes (plus service-key platform routes);
- 86 migrations; 200 tables (90 with forced row-level security) and 104 reviewed SECURITY DEFINER functions;
- 4 background services and 37 packages.

Security engineering is the strongest part. Sign-in, ownership, row-level security, definer doors bound to the session user, and an append-only hash-chained audit trail are all tested against real PostgreSQL. Live trading is disabled in code and in tests.

The weakest parts are real data and operations, not the UI:
- Most screens are proven only on synthetic stub data.
- Few providers are connected with real credentials.
- E-mail on the persistent app goes to a local outbox.
- Nothing since 12 Nov is committed.

**What this session delivered** (deployed to :3180 on 25 Nov at 03:29 UTC, §0.0; not committed):
1. **Trader Management completed (Part 4).** An administrator can now do every normal trader operation in the app:
   - create a trader in three steps (details, permissions and limits, review), see the new Trader ID clearly, and never see the Access Code;
   - issue, replace or **revoke** an Access Code, each confirmed and audited;
   - suspend, reactivate or **disable** a trader, and correct a trader's name;
   - read each trader's **activity history**, plus recent onboarding and Access Code activity across all their traders;
   - search, filter by sign-in ability, sort, and page through traders ("show more").

   This needed migration 0085 (five new database doors and one widened CHECK constraint; additive). Evidence:
   - integration tests on fresh PostgreSQL;
   - stub browser journeys;
   - **a real end-to-end browser journey** (6/6, §12): a throwaway verification instance where the real migrator applied 0085, running the real API, real roles and the BFF. It covers every workflow and checks that no Access Code appears in the page, any administrator response, the API, worker or BFF logs, or the audit trail.
2. **Trader sign-in guidance (Part 4.5 / 5).** The sign-in page now says under each field where the value comes from. The Access Code and the administrator password have a show/hide control.
3. **This audit:** the screen inventory, the module and backend audit, the security audit, the roadmap and the approval list.

**Major risks, most severe first:**
1. **839 uncommitted changes** (`git status`, 25 Nov). The last commit is `ef028ec` of 12 Nov (migration 0049). Migrations 0050–0085, the redesign and every feature since exist only in this working tree, and the persistent instance runs from it. A disk failure or a careless `git checkout` loses two weeks of work. *Needs the owner's approval to commit.*
2. **No real e-mail delivery on :3180.** Access Codes and Trader IDs reach the local outbox file only, so the owner reads them in Terminal.
3. **The UI on :3180 is the v5 build of 23 Nov.** The owner rolled v6 back on 24 Nov without recording why. This session's UI work (v6 plus D51) is therefore not what the owner sees.
4. **Real-data evidence is thin and stale** (read-only check of :3180 on 25 Nov):
   - Kite market data last arrived on **19 Nov 09:32 UTC**. That connection's authorisation has expired, and the feed files have not been written since. A second Kite connection is authenticated, but no data has been received on it.
   - Two RSS news sources received real items on **21 Nov**. All news sources are currently administratively disabled.
   - OpenRouter is connected, but its routes are off.
   - Telegram intake is connected, but no message has been received.
   - The web crawler is pending and disabled.
5. **Operational fragility.** Docker does not restart the stack after a reboot (the 22 Nov incident). There is no external monitoring or error reporting. `pg_dump` is not installed on the host, so the backup-drill tests cannot run here.

---

## 2. Frontend inventory

Source: `frontend/src/nav/registry.ts` (the single screen registry), `frontend/src/app/(shell)/[[...slug]]/page.tsx` (route → component), `frontend/src/app/*` (pre-session pages).

| Group | Count | Routes |
|---|---|---|
| Registered screens | **42** | 14 admin-only (`/admin/*`), 6 admin lists that a trader opens only as details (opportunities, research, playbooks, Telegram channels, market intelligence, data providers), 9 quant and learning tools (administrators since D25), 11 trader screens, Integration Hub (trader and admin), Account (shared) |
| Detail routes | 4 | `/opportunities/[id]`, `/research/[id]`, `/decisions/[id]`, `/strategies/[id]` |
| Pre-session pages | 7 | `/login`, `/register`, `/forgot-password`, `/reset-password`, `/invite`, `/setup`, `/provider-return` (+ `not-found`) |
| Development only | 1 | `/design-system` (gallery, behind `TWINS_ENABLE_DESIGN_GALLERY`) |

**Reconciliation of the counts** (checked against the files on 24 Nov):
- The registry holds **42** entries with ids 1–43. Id 4 (Opportunity Detail) has no registry entry: it is the dynamic route `/opportunities/[id]`, which shares the Opportunities gate (`OPPORTUNITY_DETAIL` in the registry). Nothing is missing.
- There are **13** `page.tsx` files:
  - one catch-all that renders all 42 registered screens;
  - 4 detail routes;
  - the design-system gallery;
  - 7 pre-session pages.
- Of the 7 pre-session pages, `/invite` is a redirect to `/register`, kept only for links from the retired D30 invitations. So there are 6 real pre-session screens. `not-found` is Next's 404 page.
- The BFF has 14 authentication relay routes under `/api/auth/*` and one relay for every session route (`/api/session/[...path]`). That relay matches each call against the 282-entry browser catalogue; it is not a generic proxy.

**Trader rail (D25, owner-fixed):** Home, Signals, Trading, Portfolio, Performance, Settings. Reached from links: Approval Center, Decision History, Capital & Risk, Alerts, Integration Hub, Account, Learning Insights (the owner removed it from the rail on 22 Nov).

**Admin rail:** Platform overview, then five accordion groups (v6): Intelligence, Quant & learning, Traders, Integrations, Monitoring.

**Shared building blocks** (`frontend/src/ui/`):
- buttons (4 variants), Field and SecretField, Banner, Brief, Explain, PageHead and SectionPanel;
- Stat with count-up, DataTable (sortable, wide mode, header kept in view), native-`<dialog>` Dialog and Drawer, toasts;
- DataRegion (loading, empty, error, denied, stale, partial), Skeleton, PlannedPanel;
- KeyFigures, Split, StepTrack, Meter, Facts, CheckGroup, Timeline;
- Lucide icons behind `Icon`; 29 line-art SVGs behind `Artwork`; Lightweight Charts (ResultBars, RunChart).

**Protection:**
- Signed-out requests are redirected by middleware and by `serverSession`.
- Role display is gated by `canView` / `canViewDetail`; a mismatch shows an explicit panel.
- The backend authorises every request regardless of what the screen shows.

---

## 3. Screen completion matrix

How to read it:
- **Complete (stub)**: the screen's purpose, real API calls through the BFF, loading, empty and error states, permissions and responsive behaviour are all implemented. It is browser-tested on the stub backend: every screen is in the 6-width × axe sweep (`e2e/responsive-a11y.spec.ts`), and each has at least one interaction spec. It is **not** verified with real external data.
- **Partial**: the screen works, but part of its purpose depends on something missing (a backend route, a provider, licensed data, or an owner action). The column says which.
- **Missing / Broken**: no registered screen is missing a component, and no spec showed one as broken. The full browser run results are in §12.
- **How API and database support was checked:**
  - A screen can reach only routes in the browser catalogue (the BFF allowlist; `frontend/src/bff/allowlist.test.ts`).
  - Every catalogue route exists in the live Fastify route table and the OpenAPI document, with the same permission strings (`tests/unit/api-contracts/catalogueParity.test.ts`, 5 270-test root suite).
  - Every relayed response passes a strict schema.
  - The database side of each route group is covered by the integration suite on a fresh database (§12).
  - Permissions per screen come from the registry's `permission` column and `canView`; `roles.spec.ts` and `security.spec.ts` check them in the browser.

**Totals:** 24 Complete (on test data; Trader Management also end to end on a real backend), 18 Partial, 0 Missing, 0 Broken. "Complete" never means verified with real external data or deployed: see the columns and §13.

**UI column:**
- *recomposed* = laid out individually from the v6 canvas;
- *restyled* = carries the shared v6 layer only;
- *D51* = rebuilt this session.

All of it is in the working tree; the persistent app serves v5.

| # | Screen | Route | Role | Status (evidence below) | UI | Backend dependency | Missing / limits | Action |
|---|---|---|---|---|---|---|---|---|
| 1 | Home | `/` | Trader | Partial | v6 recomposed (tabs, KPI cards, P&L bars) | permission `decisions:read`; 7 data hooks | Equity curve needs a server series; capital/buying power only as recorded; real P&L depends on paper pipeline data | Redesign done; build server series |
| 3 | Opportunities | `/opportunities` | Admin (list); trader opens details | Complete (stub) | v6 restyled | permission `opportunities:read`; 2 data hooks | Fixture/stub data in tests; real scans depend on feeds | Restyle → recompose |
| 5 | Research | `/research` | Admin (list); trader opens details | Complete (stub) | v6 restyled | permission `research:read`; 1 data hooks | Real research packages depend on AI routes (OFF) | Recompose |
| 2 | Approval Center | `/approvals` | Trader | Complete (stub) | v6 tabbed with Home | permission `decisions:read`; 1 data hooks | Approval records the decision only; order is a separate request (by design) | — |
| 39 | Signals | `/signals` | Trader | Partial | v6 restyled | permission `decisions:read`; 2 data hooks | List–detail layout from canvas not built | Recompose |
| 9 | Trading | `/paper` | Trader | Partial | v6 restyled | permission `orders:read`; 6 data hooks | Target prices and exit-order cancel have no safe contract; tabs + inspector not built | Recompose; backend contract |
| 10 | Portfolio | `/portfolio` | Trader | Partial | v6 recomposed | permission `positions:read`; 3 data hooks | No live broker balance (paper only); unpriced positions counted not valued | — |
| 12 | Performance | `/performance` | Trader | Partial | v6 restyled | permission `analytics:read`; 0 data hooks | Outcome data fixture-backed; equity curve needs server series | Backend series |
| 8 | Capital & Risk | `/capital-risk` | Trader | Complete (stub) | v6 restyled | permission `capital:read`; 6 data hooks | Loosening a limit has no screen (operator act, by design) | — |
| 38 | Settings | `/settings` | Trader | Complete (stub) | v6 restyled | permission `capital:read`; 4 data hooks | — | — |
| 16 | Playbooks | `/strategies` | Admin (list); trader opens details | Complete (stub) | v6 restyled | permission `strategies:read`; 1 data hooks | Read-only by design | — |
| 43 | Telegram Channels | `/channels` | Admin (list); trader opens details | Partial | v6 restyled | permission `channels:read`; 8 data hooks | Live capture needs the owner's Telegram sign-in | Owner action |
| 6 | Market Intelligence | `/market` | Admin (list); trader opens details | Partial | v6 restyled | permission `market:read`; 4 data hooks | No market-regime or live-quote route (G-16, G-20) | Build backend route |
| 22 | Data Providers | `/providers` | Admin (list); trader opens details | Partial | v6 restyled | permission `market:read`; 1 data hooks | Only test/registry providers; none LIVE-verified on :3180 | Provider credentials |
| 7 | Learning Insights | `/insights` | Trader | Partial | v6 restyled | permission `analytics:read`; 0 data hooks | Advisory; samples small; hidden from rail by owner decision | — |
| 29 | Quant Lab | `/quant` | Admin (quant tools, D25) | Complete (stub) | v6 restyled | permission `quant:read`; 8 data hooks | Real backtests need licensed historical data | Data licence |
| 42 | Historical Signal Intelligence | `/quant/knowledge` | Admin (quant tools, D25) | Complete (stub) | v6 restyled | permission `quant:read`; 5 data hooks | Real channel histories not imported | Owner data |
| 30 | Signal Intelligence | `/quant/signals` | Admin (quant tools, D25) | Complete (stub) | v6 restyled | permission `quant:read`; 13 data hooks | Same | Owner data |
| 31 | Historical Data Centre | `/quant/data` | Admin (quant tools, D25) | Complete (stub) | v6 restyled | permission `quant:read`; 8 data hooks | Licensed historical dataset not supplied | Data licence |
| 32 | Strategy Validation | `/quant/validation` | Admin (quant tools, D25) | Complete (stub) | v6 restyled | permission `quant:read`; 5 data hooks | — | — |
| 33 | Opportunity Validation | `/quant/opportunities` | Admin (quant tools, D25) | Complete (stub) | v6 restyled | permission `quant:read`; 5 data hooks | — | — |
| 34 | Learning & Performance | `/quant/learning` | Admin (quant tools, D25) | Partial | v6 restyled | permission `quant:read`; 3 data hooks | Needs closed paper trades to judge | Data |
| 35 | Degradation Alerts | `/quant/alerts` | Admin (quant tools, D25) | Complete (stub) | v6 restyled | permission `quant:read`; 3 data hooks | — | — |
| 36 | Options Data Coverage | `/quant/options` | Admin (quant tools, D25) | Partial | v6 restyled | permission `quant:read`; 3 data hooks | Historical options data blocked until a licensed dataset | Data licence |
| 11 | Decision History | `/decisions` | Trader | Complete (stub) | v6 restyled | permission `decisions:read`; 1 data hooks | — | — |
| 15 | Account | `/account` | Shared | Complete (stub) | v6 restyled | session only; 2 data hooks | Trader security/sessions shown here; no separate Security page | — |
| 23 | Integration Hub | `/integrations` | Trader + Admin | Partial | v6 recomposed (cards, one button) | permission `integrations:read`; 4 data hooks | Real connectivity needs the owner's provider credentials; crawling OFF | Owner credentials |
| 17 | Alerts | `/alerts` | Trader | Partial | v6 tabbed with Home | permission `decisions:read`; 6 data hooks | No per-user notification inbox in the backend (derived in browser) | Build inbox (backend) |
| 13 | Platform overview | `/admin/system` | Admin | Partial | v6 restyled | permission `system:read`; 1 data hooks | Status rail from canvas not built; heartbeats on Operations Centre | Recompose |
| 40 | Trader Management | `/admin/traders` | Admin | Complete (stub + real PostgreSQL + real-stack browser journey; deployed 25 Nov) | D51 rebuilt this session | permission `traders:manage`; 21 data hooks | Access Code shown once in-app needs owner decision; e-mail only via local outbox on :3180 | Deploy 0085 (approval) |
| 41 | Distribution | `/admin/distribution` | Admin | Complete (stub) | v6 restyled | permission `distribution:manage`; 2 data hooks | — | — |
| 14 | Users & Access | `/admin/users` | Admin | Complete (stub) | v6 restyled | permission `users:manage`; 1 data hooks | Read-only by design (changes on Trader Management) | — |
| 18 | Alerts & Notifications | `/admin/alerts` | Admin | Partial | v6 restyled | permission `system:read`; 1 data hooks | No server-side read state | Backend |
| 28 | Operations Centre | `/admin/operations` | Admin | Complete (stub) | v6 restyled | permission `system:read`; 14 data hooks | Scheduler OFF on :3180 (owner rule) | — |
| 19 | Workers & Queues | `/admin/observability` | Admin | Complete (stub) | v6 restyled | permission `system:read`; 1 data hooks | — | — |
| 20 | Audit Trail | `/admin/audit` | Admin | Partial | v6 restyled | permission `system:read`; 1 data hooks | Payloads hidden; chain verification only by operator tool | — |
| 21 | Data Sources | `/admin/data-sources` | Admin | Complete (stub) | v6 restyled | permission `system:read`; 1 data hooks | Provider health is on Operations Centre | — |
| 24 | News Source Approvals | `/admin/news-approvals` | Admin | Complete (stub) | v6 restyled | permission `system:read`; 8 data hooks | — | — |
| 25 | AI control centre | `/admin/ai` | Admin | Partial | v6 restyled | permission `system:read`; 12 data hooks | OpenRouter routes OFF; connection belongs to a non-owner admin | Owner decision |
| 26 | Integration Experts | `/admin/experts` | Admin | Complete (stub) | v6 restyled | permission `system:read`; 2 data hooks | — | — |
| 27 | Marketplace Review | `/admin/marketplace` | Admin | Partial | v6 restyled | permission `system:read`; 2 data hooks | Sandbox runner (Docker) suites skipped | Infra |
| 37 | Platform Datasets | `/admin/datasets` | Admin | Complete (stub) | v6 restyled | permission `system:read`; 3 data hooks | No licensed dataset ingested | Data licence |


### 3a. Inventories by area

How to read these tables:
- *Implemented* means the code exists and a stub-backed browser spec exercises it.
- *Unit test files* and *browser spec files* count the files that reference the screen's component or route. Every screen is also in the 6-width × axe sweep.
- Nothing in these tables is verified with real external data unless the report says so.

#### Admin Panel (platform, traders, access)

| Screen | Route | Implemented (code + stub browser test) | Partial / missing | Unit test files | Browser spec files (besides the 6-width sweep) | External dependency |
|---|---|---|---|---|---|---|
| Platform overview | `/admin/system` | API status, safety posture, links to every admin area | status rail from the canvas not built (design) | 0 | 3 | none |
| Trader Management | `/admin/traders` | create (3 steps), Trader ID shown, Access Code issue/replace/revoke, suspend/reactivate/disable, rename, limits, end sessions, activity, recent activity, groups, requests, administrators (owner) | showing a new code once in-app (owner decision); e-mail edit deliberately not offered | 1 | 2 | SMTP for real delivery (local outbox today) |
| Distribution | `/admin/distribution` | what reached whom and why something was withheld | — | 0 | 1 | none |
| Users & Access | `/admin/users` | every account, role, state (read-only) | changes are made on Trader Management by design | 0 | 1 | none |

#### Trader Panel (shell screens)

| Screen | Route | Implemented (code + stub browser test) | Partial / missing | Unit test files | Browser spec files (besides the 6-width sweep) | External dependency |
|---|---|---|---|---|---|---|
| Home | `/` | KPI cards, tabs (Overview, Approvals, Activity, Alerts), P&L bars from outcomes, recent activity | equity curve (no server series); figures only as recorded | 1 | many (signs in to Home) | paper pipeline data; market feed for valuations |
| Settings | `/settings` | account, paper account, capital, risk policy, broker connection, one next step each | — | 1 | 1 | broker credentials for the connection card |
| Account | `/account` | Trader ID, Admin ID, verified e-mail, Access Code note, sign out elsewhere; administrators change password | — | 0 | 4 | none |
| Alerts | `/alerts` | alerts derived from own decisions, controls, orders, positions; read marker stored | no server-side notification inbox | 1 | 1 | none (backend work) |

#### Trading, signals and portfolio

| Screen | Route | Implemented (code + stub browser test) | Partial / missing | Unit test files | Browser spec files (besides the 6-width sweep) | External dependency |
|---|---|---|---|---|---|---|
| Signals | `/signals` | distributed opportunities sized for the trader, research summary, next step | list-detail layout (design) | 0 | 1 | opportunity feeds |
| Approval Center | `/approvals` | approve, reject, cancel decisions (paper) | — | 0 | 3 | none |
| Trading | `/paper` | paper orders, fills, positions; exit, partial exit, tighten stop, cancel entry | targets and exit-order cancel (no safe contract); tabs + inspector (design) | 2 | 4 | prices for fills |
| Portfolio | `/portfolio` | allocated notional, open positions, realised result, capital facts | unpriced positions are counted, not valued; no broker balance (paper only) | 1 | 3 | prices |
| Performance | `/performance` | recorded outcomes and results | outcome data fixture-backed today; equity curve (server series) | 1 | 3 | closed paper trades |
| Capital & Risk | `/capital-risk` | own capital profile, risk policy, controls; tighten limits | loosening a limit is an operator act (no screen, by design) | 0 | 2 | none |
| Decision History | `/decisions` | decision history and detail | — | 1 | 6 | none |

#### Integration Hub and data sources

| Screen | Route | Implemented (code + stub browser test) | Partial / missing | Unit test files | Browser spec files (besides the 6-width sweep) | External dependency |
|---|---|---|---|---|---|---|
| Integration Hub | `/integrations` | catalogue, own connections, write-only credentials, test, lifecycle, activity, sources, web governance, AI workspace, experts | real connectivity unverified here | 3 | 11 | each provider's own credentials and terms |
| Data Providers | `/providers` | every source with credential presence, state, data age, LIVE/DELAYED/FIXTURE/UNAVAILABLE | nothing LIVE-verified on :3180 this session | 1 | 1 | provider credentials |
| Telegram Channels | `/channels` | live Telegram channels, claims, candidacy, archived comparison | capture needs the owner's Telegram sign-in | 0 | 1 | Telegram (owner account) |
| Data Sources | `/admin/data-sources` | freshness of ingested evidence (messages, intake outbox, scans) | — | 0 | 1 | feeds |
| Integration Experts | `/admin/experts` | advisory specialists on/off, read-only tool lists, usage | — | 1 | 1 | AI routes (OFF) |
| Marketplace Review | `/admin/marketplace` | review and approve exact module versions | sandbox runner suites skipped (Docker runner) | 1 | 1 | none |

#### Learning Engine (Quant & learning)

| Screen | Route | Implemented (code + stub browser test) | Partial / missing | Unit test files | Browser spec files (besides the 6-width sweep) | External dependency |
|---|---|---|---|---|---|---|
| Quant Lab | `/quant` | data centre, strategy lab, backtests with costs, out-of-sample report | no licensed historical dataset | 0 | 4 | licensed history |
| Historical Signal Intelligence | `/quant/knowledge` | replayed channel histories: verified/failed/unverifiable, splits, fingerprints, publish a model | no real channel history imported | 0 | 1 | owner's channel exports |
| Signal Intelligence | `/quant/signals` | import a channel history, reconstruct signals, replay with fills and charges | as above | 1 | 2 | owner's channel exports |
| Historical Data Centre | `/quant/data` | CSV/JSON/provider import with checks; instrument terms, fee schedules | licensed dataset | 1 | 1 | licensed history |
| Strategy Validation | `/quant/validation` | per-criterion verdicts, gates, rollback | — | 1 | 1 | none |
| Opportunity Validation | `/quant/opportunities` | which strategy version made an opportunity eligible | — | 1 | 1 | none |
| Learning & Performance | `/quant/learning` | closed trades attributed to strategy versions | needs closed paper trades | 1 | 1 | paper data |
| Degradation Alerts | `/quant/alerts` | degradation findings and proposals (accept to apply) | — | 1 | 1 | none |
| Options Data Coverage | `/quant/options` | options data held vs blocked | historical options data blocked | 1 | 1 | licensed options data |
| Learning Insights | `/insights` | evidence-backed insights with sample sizes, drift | hidden from the trader rail by the owner | 1 | 3 | data volume |
| Platform Datasets | `/admin/datasets` | add licensed shared reference data | no licensed dataset ingested | 1 | 1 | licences |

#### Research, analytics and monitoring

| Screen | Route | Implemented (code + stub browser test) | Partial / missing | Unit test files | Browser spec files (besides the 6-width sweep) | External dependency |
|---|---|---|---|---|---|---|
| Opportunities | `/opportunities` | scanner candidates, evidence, skip reasons | — | 0 | 4 | market feed for scans (scheduler OFF) |
| Research | `/research` | research packages: agent verdicts, contradictions, evidence, coverage | agents need AI routes (OFF) | 1 | 4 | OpenRouter routes |
| Playbooks | `/strategies` | versioned playbooks, lifecycle, drift (read-only) | — | 1 | 3 | none |
| Market Intelligence | `/market` | channel, claim and playbook intelligence from the archive | no market-regime or live-quote route (G-16, G-20) | 0 | 2 | Kite or a licensed feed |
| News Source Approvals | `/admin/news-approvals` | decide licence-uncertain sources and paid actors with exact inputs | — | 2 | 2 | none |
| AI control centre | `/admin/ai` | AI budget, pause, per-agent budgets, approved models, routing, spend, model health | routes OFF; connection owned by a non-owner admin | 2 | 2 | OpenRouter |
| Operations Centre | `/admin/operations` | API, DB, Redis, queues, workers, scheduler, providers, spend, reservations, alerts, job history, recovery, audit | scheduler not started on :3180 (owner rule) | 1 | 1 | none |
| Workers & Queues | `/admin/observability` | queue depth, job status, connected workers | — | 0 | 1 | none |
| Alerts & Notifications | `/admin/alerts` | recent platform events from audited tables | read state kept in the browser only | 0 | 1 | none |
| Audit Trail | `/admin/audit` | newest audit rows (no payloads), verifier status | chain verification by the operator tool, not the page | 0 | 1 | none |

All 42 registered screens appear exactly once above (checked by the script that generated these tables).

#### Authentication and onboarding

| Page | Route | Implemented | Partial / missing | Browser specs | External dependency |
|---|---|---|---|---|---|
| Sign in, trader | `/login` | Admin ID, Trader ID and Access Code, with a hint under each saying where it comes from (this session); show/hide for the code; the same generic error for every refusal; distinct 403 (wrong address), 429 and 503 messages; lockout after 5 failures per Trader ID | layout kept until the owner's login screenshots arrive | auth, onboarding, traderJourney, trader-management.real | none |
| Sign in, administrator | `/login?as=admin` | e-mail and password, show/hide (this session); "Forgot password?" only when the server can send e-mail; explains approval by the platform owner | — | auth, onboarding | SMTP for real reset e-mails |
| Create account | `/register` | trader request (Admin ID, name, e-mail); administrator request (name, e-mail, 12+ password, e-mail code); says when mail only reached the outbox | — | onboarding, traderJourney | SMTP |
| Forgot / reset password | `/forgot-password`, `/reset-password` | administrators only; a link valid 30 minutes, once; every session ends | traders have no password by design (D47) | onboarding | SMTP |
| First-run setup | `/setup` | one time, with the operator's setup code; closed for good afterwards | — | onboarding, real specs | none |
| Provider return | `/provider-return` | return from a provider's sign-in (OAuth-style), callback receiver on loopback | exercised only with the simulated test provider | r41Onboarding | each provider |
| Invitation link | `/invite` | redirect to `/register` (retired D30 links) | — | — | — |

#### Security and production operations (capabilities rather than screens)

| Capability | Implemented | Evidence level | Gap |
|---|---|---|---|
| Sessions | HttpOnly cookie set by the BFF, idle expiry, CSRF token, origin pinned to one address, loopback redirect | unit + integration + browser; deployed | — |
| Authorization | strict BFF relay, API role and ownership checks, forced row-level security, definer doors bound to the session user (0049) | unit + integration (r2 sweeps, definerExecute, D51); deployed | — |
| Credentials | scrypt passwords (12+), hashed Access Codes (SHA-256, 120 bits), write-only sealed provider credentials, Keychain on the host | unit + integration; deployed | no second factor for administrators (not built) |
| Rate limits and lockouts | per address, per Trader ID, per Admin ID, overall; BFF per source | unit + integration | — |
| Audit trail | hash-chained `audit_events`, DDL watch, operator verifier | integration + `audit:verify`; deployed | the verifier result reaches the screen only via a status folder |
| Backups | `twins-local.sh backup` (pg_dump inside the container), restore-check, off-host scripts | integration (except the host-tool drill: no host `pg_dump`) | 33 manual backups on disk, the newest **24 Nov 07:05 UTC** (taken before each deploy); **no schedule** (no cron or launchd entry); off-host target not configured |
| Monitoring | Operations Centre (heartbeats, queues, providers, spend), ops alerts (scheduler) | integration + browser | no external monitoring or error reporting; scheduler off, so its alerts do not run |
| Recovery | Docker containers with `restart unless-stopped`; documented restart steps | — | Docker Desktop itself does not start after a reboot (22 Nov incident) |
| Live trading | disabled in code (`LIVE_TRADING=false` enforced), no broker order path | unit + integration guards | stays off by rule |

---

## 4. Design-system audit

**Tokens match the directive.** `frontend/src/styles/desk.css` part 1:
- white `#FFFFFF` background and `#F8FAFC` secondary background;
- `#2563EB` primary blue, `#111827` primary text, slate secondary text, `#E5E7EB` borders;
- Geist (local `geist` package), Lucide icons, thin borders and very subtle shadows;
- motion tokens: `--d1` .15s, `--d2` .2s, card .18s, notes .25s, KPI count-up .6s;
- `prefers-reduced-motion` removes all motion (one global rule plus per-component rules);
- light theme only (owner, 22 Nov).

**One system for both panels.** Admin and Trader share every token, component and pattern. The only difference is the admin rail's `#F8FAFC` background.

**Inconsistencies found (evidence):**

| # | Finding | Evidence | Required work |
|---|---|---|---|
| 1 | The stylesheet is **12 stacked layers** (v3 base → v4 → v5 → v6 → D51), each overriding the last | 1 170 lines; part 11 re-declares `.btn`, `.badge`, `.kpis`, `.tabs`, `th`, `.input` and more; 18 `!important` | Consolidate into one token layer and one component layer, deleting overridden rules. Do it with a visual-diff baseline: it is a large, risky refactor, so it is proposed, not done. |
| 2 | 18 of 42 screens are only *restyled*, not individually composed from the reference | the screen tracker and the matrix above | Recompose screen by screen: Signals list–detail, Trading tabs + inspector, Performance equity curve (needs a server series), Admin overview status rail. The owner judges by eye, so each needs the owner's look before it is called done. |
| 3 | Tabs, the "dropdown" (native `<select>`) and badges are CSS patterns, not components | `hub-tabs` markup is repeated in 6+ screens | Extract `Tabs` and `Badge` components; keep native `<select>` (accessible, no dependency). |
| 4 | Two inline styles remained | `ui/workstation.tsx` (a CSS-variable meter: legitimate) and `integrations/TermsEvidence.tsx` (`maxHeight` on a `<pre>`) | **Fixed this session:** the second is now the `.terms-text` class. Only the meter's CSS variables remain. |
| 5 | Chart colours had hex fallbacks that differed from the tokens | `quant/RunChart.tsx` fell back to older gain, loss, muted, line and warn values | **Fixed this session:** fallbacks equal the tokens. Charts still read the tokens first. |
| 6 | The live app (:3180) runs v5 while the repository holds v6 | owner rollback, 24 Nov 07:xx UTC | The owner's decision on v6 (what to change) before any redeploy. |

**Libraries (Part 2): what was kept, and why nothing new was added.**

| Library | Version, licence | Decision |
|---|---|---|
| Next 15 / React 19 | 15.5.29 / 19.3.1, MIT | in place |
| Lucide | `lucide-react` 1.33.0, ISC | in place, tree-shaken per icon |
| Lightweight Charts | 5.2.1, Apache-2.0 (attribution printed) | in place: a financial chart library, smaller than ECharts. Recharts not needed. |
| Zod | 4.6.7, MIT | in place: strict BFF relay schemas and form checks |
| TanStack Query | 5.107.1, MIT | in place: reads and mutations |
| Geist font | 1.9.2, OFL | in place |
| Tailwind | 3.4.19, MIT | in place (utilities only; components live in `desk.css`) |
| shadcn/ui, Radix, Base UI | — | **not added.** Native `<dialog>` gives focus trap, Escape and inert background. The existing components pass axe at 6 widths. Adding Radix would duplicate them. |
| TanStack Table | — | **not added.** `DataTable` covers sort and wide mode; there is no server-side pagination to drive. |
| React Hook Form | — | **not added.** Forms are small; Zod plus local state suffice. |
| Sonner / Vaul / cmdk | — | **not added.** A toast provider, a drawer and a ⌘K "Jump to" already exist. |
| Motion for React | — | **not added.** CSS transitions with tokens cover the required 150–200 ms motion with zero bundle cost. |

**Higgsfield:**
- 0 credits spent; no new assets.
- The 29 line-art SVGs from 22 Nov (`frontend/public/art`, catalogue `docs/frontend/ART_LIBRARY.md`) cover candles, bull/bear, market lines, learning and empty states.
- Higgsfield's role is visual assets only. New art is worth generating only for specific empty states the owner asks for.

---

### 4a. Admin and Trader UX gaps (from the code and the stub screens; the owner's own visual judgement is still needed)

**Both panels:**
- The live app (:3180) shows v5. Everything below refers to the working tree (v6 + D51).
- 18 screens carry the shared v6 layer but were not individually composed from the reference.
- Tabs are repeated markup, not one component. Arrow-key navigation between tabs (the WAI-ARIA pattern) exists on the Operations Centre and, since this session, on Trader Management. The other 5 tab lists (Integration Hub, Connection wizard, Web Intelligence, Telegram Channels, AI control centre) support Tab and Enter only. Extracting one `Tabs` component would fix them all.
- Login: the owner's screenshots never arrived, so the sign-in page keeps its layout; only guidance and show/hide were added.

**Admin:**
- Platform overview: no status rail. Health is two clicks away in the Operations Centre.
- Admin alerts: read state lives in the browser only, so another device shows the same items as unread.
- Audit Trail: no search or filter (the API returns the newest rows only). Its verification caveat was hidden in a folded section; fixed this session.
- Trader Management (D51) shows no list of a trader's individual sessions (sessions are opaque tokens), only "End sessions" and the sign-ins in the activity.
- **Fixed (D52):** a new Access Code is shown once to the issuing administrator, with a copy action, and is also e-mailed. Previously it was only e-mailed, which on :3180 meant reading the local outbox in Terminal.

**Trader:**
- Home and Performance have no equity curve (no server series).
- Signals is a single list (no list-detail layout).
- Trading has no tabs or inspector panel; targets and exit-order cancellation are not offered (no safe contract).
- Alerts are derived in the browser (no inbox).
- There is no trade journal, reports page or help page.
- Learning Insights is reachable but off the rail (owner decision, 22 Nov).
- Account: if the profile read failed, the Trader ID, Admin ID and verification badge were simply absent and the page said nothing. **Fixed this session**: it now says what could not be loaded and offers a retry.

## 5. Backend audit

### 5.1 Inventory

| Area | What exists (files) | API | Database | Tests | Evidence level |
|---|---|---|---|---|---|
| Authentication | `packages/auth`, `apps/api/src/authApi.ts`: scrypt passwords (12+), lockouts, sessions, setup code, account requests, e-mail codes, recovery, trader three-value sign-in | 15 auth routes | doors 0040, 0049, 0060, 0074–0076 | unit + integration (onboarding, r2LoginBoundary) + browser (auth, onboarding) | Deployed (0076) |
| Trader management | `traderApi.ts`, `traderOps.ts`, `traderStore.ts` | 11 → **17** routes (D51 +6) | 0071, 0072, 0075, **0085** | **+10 integration (D51)**, +3 browser (D51), +4 unit | 0085 **deployed 25 Nov 03:29 UTC** |
| Users and sessions | `userApi.ts`, `userOps.ts` | user and session routes | RLS + doors | unit + integration | Deployed |
| Decisions, risk, approvals | `riskApi.ts`, `packages/risk`, `decision` | approve, reject, cancel, execute (paper) | 0014–0019, 0037, 0047 | extensive | Deployed |
| Paper trading | `paperApi.ts`, `packages/paper`, `execution` | orders, positions, exit, stop | 0030, 0031, 0038 | extensive | Deployed; no broker order path exists |
| Opportunity engine | `opportunityApi.ts`, `packages/opportunity`, `scanNowApi.ts` | scans, candidates, contract choice | 0036 | unit + integration | Deployed; scheduler OFF |
| Quant Lab, historical learning | `quantApi.ts`, `packages/quant`, `historical`, `outcomes` | 34 routes (R5) | 0066, 0067, 0073 | unit + integration (captured fixtures) | Deployed; no licensed data |
| Research and AI | `researchApi.ts`, `agentsApi.ts`, `aiApi.ts`, `packages/agents`, `ai` | AI gateway, budgets | 0077, 0078 | integration (aiGovernance) | Deployed; **AI routes OFF**, $10 hard stop |
| Integrations | `integrationsApi.ts`, `integrations/*` (adapters: Kite, Upstox, Dhan, FRED, Apify, RSS, Telegram bot, WhatsApp, AI, web crawler, mock) | hub routes | 0050, 0053, 0057, 0065 | unit + integration + browser | Deployed; real credentials not verified here |
| News and web intelligence | `news/*`, `web/*`, `webIntelApi.ts` | sources, governance, terms | 0051, 0052, 0079–0084 | integration | Deployed; **crawling OFF** |
| Telegram | `adapters/telegram`, `telegramChannelsApi.ts`, `internalCapture.ts` | channel registry | 0083 | integration | Deployed; owner sign-in pending |
| Operations | `opsApi.ts`, `opsMetrics.ts`, `adminObservability.ts` | 14 Operations Centre routes | 0063 heartbeats | integration | Deployed |
| Audit chain | `packages/audit-chain`, `auditVerification.ts` | admin audit read | 0010 chain + DDL watch | integration + `npm run audit:verify` | Deployed |
| Workers | `services/worker` (BullMQ), `scheduler` (off), `telegram-capture`, `approval-bot` | — | heartbeats | integration (runtime, crash) | worker deployed; scheduler not started (owner rule) |

### 5.2 Workflow gaps (backend)

1. **No per-user notification inbox.** Alerts are derived in the browser; only a "read up to" marker is stored (G-gap in the registry).
2. **No market-regime or live-quote route** (G-16, G-20). Market Intelligence shows archive intelligence only.
3. **No server-side equity series**, so Home and Performance cannot draw an equity curve without browser arithmetic, which the lint rule forbids.
4. **Paper trade management:** target prices and exit-order cancellation have no safe contract.
5. **E-mail:** SMTP is implemented (hand-written, no dependency) but not configured on :3180.
6. **Admin alerts** have no server-side read state.

---

### 5.3 Background jobs, retries, validation and monitoring (from the code)

- **Queues** (BullMQ on Redis): `signal_queue`, `market_queue`, `opportunity_queue`, `news_queue`, `macro_queue`, `web_crawl_queue`.
- **Workers:** `services/worker` (safety gate, intake outbox, ingestion dispatch, web crawl, reliability, security monitor).
- **Scheduler:** `services/scheduler` (durable jobs, ops alerts). It is **not started** on :3180 (owner rule), because its default market-bar job would fetch from Yahoo Finance.
- **Retries:**
  - The intake outbox retries with exponential backoff and jitter, then dead-letters (replay is guarded, migration 0013).
  - Queue jobs use 3 attempts with exponential backoff.
  - A safety-gate refusal does not consume an attempt.
  - RSS honours Retry-After and conditional requests (0084).
- **Validation:**
  - Strict request bodies: unknown fields are refused, and a `userId` field is refused as an identity spoof.
  - Strict BFF relay schemas on every response.
  - Database CHECKs and triggers.
  - A hostile-input corpus runs against every session route (`tests/unit/security/hostileApi.test.ts`).
- **Monitoring:** process heartbeats, queue depth, provider and spend views in the Operations Centre. Ops alerts run from the scheduler, so they are inactive while it is off. There is no external error reporting.

### 5.4 Backend completion matrix

| Module | Implemented | Unit | Integration (real PostgreSQL) | Browser (stub) | Deployed on :3180 | Real external data |
|---|---|---|---|---|---|---|
| Authentication and onboarding | ✔ | ✔ | ✔ | ✔ | ✔ (0076) | n/a |
| Trader management D27–D45 | ✔ | ✔ | ✔ | ✔ | ✔ (0075) | n/a |
| Trader management D51–D53 (this session) | ✔ | ✔ | ✔ (+ real-stack browser, §12) | ✔ | ✔ (0085, 25 Nov) | n/a |
| Decisions, risk, approvals | ✔ | ✔ | ✔ | ✔ | ✔ | no (no live market data) |
| Paper trading | ✔ | ✔ | ✔ | ✔ | ✔ | no |
| Opportunity engine | ✔ | ✔ | ✔ | ✔ | ✔ (scheduler off) | no |
| Quant Lab, historical learning | ✔ | ✔ | ✔ (captured fixtures) | ✔ | ✔ | no (no licensed data) |
| AI gateway and budget | ✔ | ✔ | ✔ | ✔ | ✔ (routes OFF) | no |
| Integration Hub | ✔ | ✔ | ✔ | ✔ | ✔ | yes, in the past: Kite data 19 Nov, RSS 21 Nov (read-only check); nothing flowing today |
| News, RSS lifecycle, web governance | ✔ | ✔ | ✔ | ✔ | ✔ (crawling OFF) | 2 RSS sources received items on :3180 on 21 Nov; all disabled now |
| Telegram registry and capture | ✔ | ✔ | ✔ | ✔ | ✔ | needs the owner's sign-in |
| Operations Centre | ✔ | ✔ | ✔ | ✔ | ✔ | n/a |
| Notification inbox | ✘ | — | — | — | — | — |
| Equity / P&L series | ✘ | — | — | — | — | — |
| Market regime, live quotes (G-16, G-20) | ✘ | — | — | — | — | — |

### 5.5 Remaining scope: what can be finished without external credentials, and what cannot

| Can be completed now (no credentials, no approval needed to build; deploying still needs approval) | Needs real provider access, a licence or the owner's approval |
|---|---|
| Notification inbox: migration, API, Alerts screens | Real e-mail (SMTP account) |
| Server equity / P&L series and charts | Live market data and quotes (Kite login or a licensed feed); market regime |
| Trade journal; reports export | Historical market and options data (licence) |
| Server-side read state for admin alerts | Telegram capture (the owner's sign-in) |
| A Security Centre read view (lockouts, failed sign-ins, rate limits) | AI agents in research (OpenRouter routes on: owner decision) |
| Recomposing the 18 restyled screens (the owner judges each by eye) | Crawling, ledger export, external collection (owner approval) |
| Stylesheet consolidation behind a visual-diff baseline | Error reporting and monitoring service (an account) |
| Docker auto-start guidance, host PostgreSQL client tools (a local install needs the owner's yes) | Off-host backup target (storage account) |

## 6. Integration Hub audit

**Catalogue:**
- The 10 registry providers are shown STATUS_ONLY (their credentials are deployment-level):
  - `kite-market-data`, `kite-instruments`, `kite-option-chain`, `dhan-option-chain` (market data);
  - `fred-macro` (economic data);
  - `gdelt-news`, `gdelt-sentiment` (news);
  - `index-constituents`, `nse-holidays` (reference);
  - `telegram-intake`.
- Contract adapters with connect, test and lifecycle: AI (OpenRouter, the only AI gateway), Apify, Dhan, FRED, RSS news feeds, Kite, Telegram bot, Upstox, WhatsApp, web crawler (Crawlee, **off**). A simulated test provider exists for tests only.

**Hub capabilities that exist:**
- provider registry; write-only credentials sealed with a key ring (`secretCipher.ts`);
- connection testing; six statuses; lifecycle; callback receiver for provider sign-in;
- source approval, terms evidence and immutability;
- RSS conditional GET (ETag / Last-Modified, Retry-After);
- per-user rate limits; AI budget hard stop;
- connection activity log; Integration Experts (advisory, read-only tools).

**Connections on :3180** (read-only query of `integration_instances`, 25 Nov; 16 rows):

| Provider | Instances | State | Last data received |
|---|---|---|---|
| Kite | 2 | one: authorisation **EXPIRED**, disabled; one: authenticated + connected, enabled | **19 Nov 09:32 UTC** (the expired one); never (the other) |
| News feeds (RSS) | 8 | 4 authenticated + connected (2 **receiving**); 2 failed tests; 1 revoked and disconnected; 1 never tested; all administratively **disabled** now | **21 Nov 20:27 and 20:37** (2 sources) |
| OpenRouter | 2 | authenticated, connected, enabled | never (AI routes off) |
| Telegram intake | 1 | authenticated, connected, enabled | never |
| Web crawler | 1 | pending, test failed, disabled | never (crawling off) |
| Anthropic, Apify | 1 each | not authenticated, disabled | never |

So real external data **has** reached the live instance (Kite on 19 Nov, RSS on 21 Nov), but none is flowing today. Re-enabling collection, renewing the Kite login and the Telegram sign-in are the owner's actions.

**Unavailable or blocked:**
- NSE/BSE direct data (licensing);
- historical options data (licensed dataset not supplied);
- crawling (off by owner rule);
- e-mail (no SMTP).

---

### 6a. Integration Hub improvement scope

1. **Health from real traffic.** Record the last successful data receipt per connection, not only the last test. Show "VERIFIED" only after data arrived after the stored credential (the rule already exists for tests; extend it to ingestion).
2. **Retry and backoff visibility.** Show the outbox and queue retry state per source (attempts, next attempt, dead-lettered), with the existing guarded replay as the only action.
3. **Data-quality scoring per source.** Combine freshness, response classes (0084), validation failures and duplicate rates into one explained score.
4. **Usage limits.** Show provider rate limits and the remaining budget beside each connection. The AI budget already does this; market-data and Apify do not.
5. **SMTP as a hub connection.** Today SMTP is configured in the Keychain only; make it a hub entry with a test-send. The secret stays write-only.
6. **Webhooks.** Not needed until a provider pushes data. The callback receiver covers provider sign-in.

## 7. Security audit

**Authentication.**

How each sign-in value is generated, stored, retrieved and validated (from the code and migrations):

| Value | Generated | Stored | Retrieved by | Validated |
|---|---|---|---|---|
| **Admin ID** `ADM-XXXX-XXXX` | the database, `twins_new_admin_code()`: 8 Crockford characters, unique index | `users.admin_code` | the administrator (Trader Management header, Account page); every trader's credentials e-mail | inside `twins_trader_access_check` |
| **Trader ID** `TRD-XXXX-XXXX` | the database, `twins_new_trader_code()`, when the account is created (approval or D51 creation) | `users.trader_code` | the administrator (trader list, creation result); the trader (credentials e-mail, Account page) | inside `twins_trader_access_check` |
| **Access Code** (24 Crockford characters, 120 bits) | the API, `newAccessCode()` (`packages/auth/src/tokens.ts`) | only as `sha256("twins-access-v1", code)` in `users.access_code_hash` (no runtime role can read the column) | **the trader's e-mail only**; never in a response, list, log or activity row (tested) | `twins_trader_access_check` (authentication role): all three must match one ACTIVE trader of that administrator |

- Every refusal gives the same generic answer.
- 5 failures lock that Trader ID for 15 minutes; routes are rate-limited.
- The first successful sign-in marks the e-mail verified.
- **After rotation:** the old code stops working at once and every session of the trader ends.
- **After revocation (D51):** the trader holds no code until a new one is issued.
- Administrators sign in with e-mail and password. Traders have no password path at all (D47).

**Failed-login experience (Part 5).** Checked end to end:
- Wrong values, lockout and a suspended trader all give the same text.
- 403 (a page opened at an address the origin check refuses) has its own message.
- 429 and 503 are distinct.
- Browser-tested: `e2e/auth.spec.ts`, `onboarding.spec.ts`, `traderJourney.spec.ts` (39/39 this session).

**Authorization:**
- The BFF relays only catalogued routes, with strict bodies (Zod `.strict()`), checked against the session origin and CSRF.
- The API checks role and ownership.
- The database enforces forced RLS on 90 tables, and definer doors require `twins_bound_user_id()` (0049) plus ownership (`twins_manages_trader`).
- The D51 tests show an administrator cannot act as another one: the application layer refuses the binding, and each door refuses an unbound caller.

**Secrets:**
- Persistent-instance secrets live in the macOS Keychain.
- Provider credentials are write-only and sealed.
- The secret scan runs in CI (`scan:secrets`).
- No secret was read or printed in this session. The only credentials used were the synthetic stub fixture's, on the local preview.

**Sessions:**
- HttpOnly cookie set by the BFF; idle expiry; "sign out everywhere else"; administrator-ended sessions.
- Suspension, rotation and revocation end trader sessions at once (tested).

**Audit trail:**
- Hash-chained `audit_events` with DDL watch.
- D51 adds `trader.created_by_admin`, `trader.access_code_revoked` and `trader.profile_updated`.

**Operational risks:**
1. Uncommitted work (§1).
2. No SMTP.
3. The platform owner's e-mail is stored as `…@gamil.com` (a typo; it needs the owner's approval to change).
4. Docker does not auto-start the stack.
5. No external monitoring or error reporting.
6. No host `pg_dump` (the backup scripts run inside the containers; the host-side drill tests cannot run).
7. Known, accepted: an unknown Admin ID is answered plainly (enumeration of a 40-bit ID, rate-limited), and 5 wrong codes lock a Trader ID for 15 minutes.

---

## 8. Missing functionality (prioritised)

| P | Item | Why | Depends on |
|---|---|---|---|
| P0 | Commit the working tree (in reviewed slices) | data-loss risk | owner approval |
| P0 | Real e-mail (SMTP provider) | Access Codes reach traders without Terminal | an SMTP account (owner) |
| P0 | Deploy 0085 + the D51 API + UI | Trader Management in the live app | owner approval; rehearsal on a fresh backup |
| P1 | Scheduled backups and an off-host copy | 33 backups exist, all taken by hand before deploys; none is scheduled | a launchd job (local) + a storage account (off-host) |
| P1 | Data flowing again: renew the Kite login, re-enable the approved RSS sources, Telegram sign-in | no external data has arrived since 21 Nov | owner actions |
| P1 | Per-user notification inbox (backend + Alerts) | notifications are derived in the browser today | migration + API |
| P1 | Server equity / P&L series | equity curve on Home and Performance | analytics route |
| P1 | Market regime + live quotes route (G-16, G-20) | Market Intelligence, regime artwork | Kite login or a licensed feed |
| P2 | Trade journal (trader notes on decisions and positions) | trader workflow | migration (owner-scoped table) |
| P2 | Reports export (CSV/PDF of results) | trader and admin reporting | API |
| P2 | Paper exit-order cancel / targets with a safe contract | trade management | design + risk review |
| P3 | Stylesheet consolidation | maintainability | visual-diff baseline |

---

### 8a. Product improvement opportunities (Part 10), ranked by value, data availability, correctness and effort

| Candidate | Data available today? | Value | Effort | Decision |
|---|---|---|---|---|
| Decision explainability (why sized / why withheld, in words) | yes (risk decisions, distribution reasons) | high | low–medium | **next**: extends existing decision detail |
| Data quality scoring per source | yes (freshness, response classes, terms) | high | medium | **next** |
| Exposure monitoring (per trader, paper) | yes (positions) | high | medium | next, server-calculated (the browser does no arithmetic) |
| Learning and calibration reports | partly (needs closed paper trades) | medium | medium | after data accumulates |
| Agent performance monitoring | partly (AI routes OFF) | medium | low | when the AI routes are on |
| Strategy comparison | yes (validation reports) | medium | medium | later |
| Portfolio stress testing / risk attribution | needs price history per open position | medium | high | later |
| Market regime analysis, market breadth, sector intelligence | **no** live or licensed feed (G-16) | high | high | blocked on Kite login or a licence |
| Options analytics: OI, IV, Greeks, volatility surface, skew, term structure | **no** licensed options history; live chain only via Kite | high | high | blocked on data |
| Liquidity and correlation analysis | needs reliable tick / bar data | medium | high | blocked on data |
| Operational health dashboards | yes (Operations Centre) | medium | low | exists; add error reporting (P1) |

## 9. New screen recommendations

| Screen | Role | Why it is needed | Status |
|---|---|---|---|
| Trader profile | Admin | one place for a trader's codes, status, limits and history | **built** as an in-page panel on Trader Management (not a separate route: keeps the list in context) |
| Notifications inbox | Trader, Admin | a real, server-stored inbox replaces the browser-derived alerts | needs backend (P1) |
| Trade journal | Trader | notes and reasons per decision and position; feeds learning | P2 |
| Reports | Trader, Admin | export of results and audit extracts | P2 |
| Help & support | Shared | where values come from, who to ask, paper-only rules | small; content now partly on the sign-in page |
| Platform health rail on Admin overview | Admin | at-a-glance status from Operations Centre data | UI only (canvas exists) |

### 9a. Admin Panel candidates (directive Part 3.2), each checked against the code

| Area | Candidate | Where it is today | Verdict |
|---|---|---|---|
| Platform overview | Admin Dashboard, Platform Health, Operational Overview | `/admin/system` (Platform overview) + `/admin/operations` (Operations Centre: API, DB, Redis, queues, workers, scheduler, providers, spend, backups) | exists; status rail on the overview is the open design item |
| | System Activity, Alerts and Notifications | `/admin/alerts`, `/admin/audit` | exists (read state is browser-only) |
| Users and access | Admin Management | Trader Management → Administrators (platform owner only) | exists |
| | Trader Management, Trader Profile, Create Trader, Edit Trader | `/admin/traders` (D51: list, profile panel, create dialog, rename, limits) | **built this session** |
| | Trader Approval Requests | `/admin/traders` → Pending / Rejected requests | exists |
| | Invitations | administrator authorizations (owner); trader invitation codes retired by D41-D45 | exists / retired by design |
| | Access Code Management | profile panel: issue, replace, revoke, status, history | **completed this session** |
| | Session Management | End sessions (traders, administrators); suspension and code changes end sessions | exists; no per-session list (not needed: sessions are opaque tokens) |
| | Account Status Management | suspend, reactivate, **disable** | **completed this session** |
| | Roles and Permissions | two roles by design (ADMIN, TRADER) + per-trader permissions in the policy | not needed as a screen |
| | Audit Logs | `/admin/audit` | exists |
| Trading administration | Capital Allocation, Capital Usage | per-trader capital ceiling (policy); a trader's own capital on Capital & Risk | exists; no platform-wide capital pool (paper only) |
| | Risk Policies, Risk Limits, Trading Controls | per-trader limits; safety and risk controls via operator scripts and the Operations Centre | exists; loosening limits stays an operator act |
| | Decision Approval, Pending Decisions | traders approve their own decisions (D25); administrators see distribution only | not an admin screen by design |
| | Position Monitoring | background monitor (R2-D01); no admin view of private positions (privacy by design) | not needed |
| | Paper Trading Configuration | paper permission per trader; paper accounts opened by the trader | exists |
| Intelligence and research | Research Overview, Evidence Ledger, Entity and Event Intelligence | `/research`, `/opportunities`, `/market`, terms evidence | exists (market regime missing: G-16) |
| | News Intelligence, Source Monitoring | `/admin/news-approvals`, Integration Hub source lifecycle, `/admin/data-sources` | exists |
| | Market Data Health | `/providers`, Operations Centre providers | exists |
| | Agent Monitoring, Research Quality | `/admin/ai` (routing, spend, model health), Integration Experts | exists (AI routes OFF) |
| | Learning Engine Administration | Quant & learning group (`/quant/*`) | exists |
| Integrations | Integration Hub, Provider Connections, API Credentials, Connection Health, Integration Logs | `/integrations` (cards, connection activity, write-only credentials, tests) | exists |
| | Telegram Channels | `/channels` | exists (owner sign-in pending) |
| | Data Sources, Ingestion Monitoring | `/admin/data-sources`, Operations Centre | exists |
| | Webhook Management | callback receiver for provider sign-in; Telegram webhook secret | no screen; **not needed** until a provider needs managed webhooks |
| Platform operations | Worker, Scheduler, Queue, Database, Service health | `/admin/operations`, `/admin/observability` | exists |
| | Security Centre | sign-in incidents in audit; no single page | candidate (P2): a read-only page of lockouts, rate-limit hits, failed sign-ins |
| | Error Monitoring | none | **missing** (needs an error-reporting service, P1) |
| | Configuration Management | host-only environment + Keychain by design | not a screen (secrets never in the browser) |

### 9b. Trader Panel candidates (directive Part 3.3)

| Candidate | Where it is today | Verdict |
|---|---|---|
| Home Dashboard | `/` (Personal overview) | exists |
| Signals, Signal Details | `/signals` + research detail | exists; list–detail layout is open design work |
| Trading, Order and Decision Queue | `/paper`, `/approvals` | exists |
| Portfolio, Positions, Capital and Buying Power | `/portfolio`, `/capital-risk`, Settings | exists (paper only; no broker balance) |
| Holdings | not supported (options desk, paper only) | not needed |
| Performance, P&L Analytics, Trade History | `/performance`, `/decisions` | exists; equity curve needs a server series |
| Risk Overview | `/capital-risk` | exists |
| Trade Journal | none | **recommended** (P2) |
| Reports | none | **recommended** (P2) |
| Notifications | `/alerts` (derived in the browser) | backend inbox **recommended** (P1) |
| Learning Engine access | `/insights` (hidden from the rail by the owner) | exists |
| Profile, Security, Sessions | `/account` (Trader ID, Admin ID, sign out elsewhere) | exists |
| Settings | `/settings` | exists |
| Help and Support | sign-in help; "About this page" on each screen | small help page recommended |

Candidate areas that are **not** needed as separate screens (they already exist, or would duplicate one):
- Invitations, Access Code Management and Session Management are all inside Trader Management.
- Roles & Permissions: administrator / trader only, by design.
- Queue, Worker and Scheduler Health: Operations Centre plus Workers & Queues.
- Evidence Ledger: research and terms evidence views.
- Capital Usage: Portfolio and Capital & Risk.

---

## 10. External integrations roadmap

Pricing and terms were **not re-verified in this session**. Each entry names what must be verified before building.

| Integration | Purpose | Protocol | Permission / licence | Effort | When |
|---|---|---|---|---|---|
| SMTP provider (e.g. Postmark, SES) | deliver Trader IDs, Access Codes, recovery | SMTP (implemented) | account + verified sending domain | config only | **now** (owner) |
| Kite Connect | quotes, instruments, options chain, OI/IV | REST + WebSocket | paid subscription; daily login; **orders stay disabled** | adapter exists | when the owner logs in |
| Dhan / Upstox | alternate broker data | REST | per-provider terms | adapters exist | later |
| NSE / BSE official data | corporate actions, announcements | licensed vendor feeds | NSE/BSE data licences: website scraping is not permitted | high | later, licensed only |
| SEBI / RBI publications | regulatory news | RSS where published | check each site's terms and robots | low (RSS lifecycle exists) | after terms review |
| Federal Reserve feeds | macro news | RSS | public, terms reviewed earlier | done (test DB) | now (owner approval for collection) |
| Telegram | signal and news channel capture | TDLib | owner's own account | built | owner sign-in |
| OpenRouter | the single AI gateway | REST | $10 hard stop | built | routes on: owner decision |
| OpenAI / Anthropic direct | — | — | — | not justified while OpenRouter is the gateway | no |
| Monitoring / error reporting (e.g. OpenTelemetry + Sentry) | operations | SDK | account | medium | P1 |
| Object storage | backups off-host | S3 API | account | scripts exist (`offhost`) | P1 |

---

## 11. Implementation roadmap

| # | Work | Priority | Depends on | Effort | Verification required |
|---|---|---|---|---|---|
| 1 | Commit in reviewed slices (migrations, API, frontend, docs) | P0 | owner yes | 0.5 day | CI green on a branch |
| 2 | Rehearse 0085 on a fresh backup; deploy 0085 + API + UI (`up`, not only `restart-frontend`, because the API changed) | P0 | owner yes; v6 decision | 0.5 day | pending-migrations proof, before/after fingerprint, verify-db |
| 3 | Configure SMTP | P0 | owner account | 1 hour | a real code arrives; delivery shows SMTP |
| 4 | Owner: approve the pending gmail admin request; decide the `gamil.com` correction; issue the trader's Access Code (now possible in the UI) | P0 | owner | minutes | sign-in works |
| 5 | Notification inbox (migration, API, Alerts screens) | P1 | — | 2 days | integration + browser |
| 6 | Equity series + charts | P1 | — | 1–2 days | integration + browser |
| 7 | Recompose the 18 restyled screens from the canvas, with the owner's look per screen | P1 | owner reviews | 3–5 days | owner sign-off by eye, plus the sweep |
| 8 | Monitoring, error reporting, Docker auto-start, host `pg_dump` | P1 | owner | 1 day | restart drill |
| 9 | Stylesheet consolidation | P3 | visual baseline | 2 days | pixel diff at 6 widths |

---

## 11a. Deployment risks and prerequisites (steps 2–6 done on 25 Nov after the owner's yes, §0.0; step 1, the commit, was not approved and was not done)

**Prerequisites, in order:**
1. **Commit first,** on a branch, in reviewed slices. Today the only copy of migrations 0050–0085 is this working tree.
2. **Take a fresh backup** of :3180 (`twins-local.sh backup`) and keep the build copy (`~/.twins-local/frontend`). Both are the rollback.
3. **Run `pending-migrations`.** It must show exactly `0085_trader_management_completion` pending, and nothing different.
4. **Rehearse 0085 on a restored copy of that backup** (a throwaway container). Compare every table before and after. Expected changes:
   - `account_requests` constraint re-validated;
   - +1 empty table (`access_code_expiry`);
   - +11 functions;
   - 2 functions replaced with the same signatures (`twins_access_code_rotate(uuid, uuid, text)`, `twins_trader_access_check`);
   - new `ddl.*` audit rows;
   - nothing else. No existing row changes, and every existing Access Code keeps working with no expiry.
5. **Deploy with `build-frontend` + `up`.** `restart-frontend` alone is not enough because the API changed; `up` restarts the API and the worker from the working tree.
6. **After deploying:** `verify-db`, then a signed-in check by the owner with their own accounts.

**Risks:**
- `up` restarts the API and worker from the working tree, so every uncommitted backend edit made by other sessions goes live at the same time.
- `build-frontend` ships v6 as well, and the owner rolled v6 back on 24 Nov. Deploying D51 without v6 would need a frontend build of v5 plus D51, which does not exist.
- 0085 drops and re-adds one CHECK constraint (a short lock on `account_requests`, a few rows).
- Rollback is the backup restore. The functions can be dropped by hand, but any trader created through D51 keeps `approved_via = 'ADMIN_CREATED'`, which the old CHECK refuses.

## 12. Testing evidence (this session, 24–25 Nov 2026; exact results of the final runs)

**Environment:**
- Database and Redis: throwaway PostgreSQL 16 and Redis 7 containers on spare loopback ports (`twins-audit-pg` :55491, `twins-audit-redis` :56491), CI context (`TWINS_CI=1`, `LIVE_TRADING=false`, `TRADING_MODE=paper`).
- Stub browser runs: Playwright with installed Chrome (`PW_CHANNEL=chrome`), the stock config on `127.0.0.1:3100` with the stub backend on `:4010`. This is the Playwright harness, not the demo instance.
- Real-stack browser runs: a **throwaway verification instance** (`TWINS_LOCAL_INSTANCE=verify twins-local.sh up`): its own containers, ports 55471/56471/4101, Keychain service and state folder.
  - On it, the launcher's real migrator applied all 86 migrations (0085 included) and re-applied the role scripts. The API passed its start-up privilege checks (paper mode, live trading off; scheduler and ledger export off).
  - This repository's build was served on `localhost:3302` against it.
  - The instance was created fresh for each real run and destroyed afterwards (containers, volumes, Keychain items, state folder).
- **Nothing ran against the persistent app.** Read-only checks before and after: :3180 answered, and its database still recorded 85 migrations (until the approved deploy of §0.0).

**Final results** (25 Nov, after the D52/D53 changes and the last code change; each suite run once on the final code):

| Suite | Command | Result | Failures, skips, limitations |
|---|---|---|---|
| Type check, root | `npx tsc -b` | clean | — |
| Type check, frontend | `cd frontend && npx tsc --noEmit` | clean | — |
| Lint, root | `npx eslint .` | **0 errors**, 1 675 warnings | 18 are non-null assertions in this session's new or updated integration tests (the pattern the existing tests use); the rest predate this session |
| Lint, frontend | `cd frontend && npx eslint .` | clean | — |
| Backend unit (root) | `npx vitest run` | **5 270 / 5 270** (356 files) | — |
| Frontend unit | `cd frontend && npx vitest run` | **782 / 782** (91 files) | — |
| Database integration, freshly created database, real roles | `TWINS_CI=1 LIVE_TRADING=false TRADING_MODE=paper DATABASE_URL=… REDIS_URL=… npx vitest run --config vitest.integration.config.ts` | **1 887 passed, 1 failed, 57 skipped** of 1 945 (174 files, 392 s) | **Failed:** `backup/offhostBackup.test.ts`, `spawn pg_dump ENOENT` (no PostgreSQL client tools on this Mac: environment, not code). **Skipped by design (57):** 34 marketplace sandbox tests (need a Docker runner); 12 crash-recovery and 8 BullMQ-lock tests (CI's dedicated crash job, with Redis on :16379); 3 rehearsal-only guards. |
| Browser, **full** stub suite on the final build | `cd frontend && PW_CHANNEL=chrome npx playwright test` | **738 / 738 passed** (20.9 min) | — |
| Real-stack browser: D51 Trader Management (24–25 Nov, before D52/D53) | `… --config e2e-real/playwright.real.config.ts e2e-real/trader-management.real.spec.ts` | **6 / 6** | Ran on a throwaway verify instance before the 25 Nov directive, which asks for no extra application instance. D52/D53 were therefore verified on the real API, database doors and roles by the integration suite (`traderManagementD51.test.ts`, 14 tests) and in the browser on the stub, **not** by a new real-stack browser run. Both real-stack specs are updated for D52 and ready to run. |
| Real-stack browser: onboarding (24–25 Nov) | `… e2e-real/onboarding.real.spec.ts` | **4 / 4** | as above |

**What the Trader Management evidence covers** (Part 4 of the directive, workflow by workflow):

| Workflow | Integration (real PostgreSQL, real HTTP routes) | Stub browser | Real-stack browser |
|---|---|---|---|
| Create trader (3 steps, initial status, first policy, Trader ID shown) | ✔ incl. atomic policy, duplicate, bad input, no password | ✔ | ✔ |
| Trader signs in with the three values | ✔ | ✔ | ✔ |
| Issue / replace Access Code (old one dead, sessions end) | ✔ | ✔ | ✔ |
| Revoke Access Code (reason required, sessions end) | ✔ | ✔ | ✔ |
| Suspend / reactivate (code kept) | ✔ (existing) | ✔ | ✔ |
| Disable (revoke, then suspend; re-enable needs a new code) | ✔ | ✔ | ✔ |
| Rename (e-mail not editable) | ✔ | ✔ | ✔ |
| Permissions and limits | ✔ (existing + at creation) | ✔ | ✔ |
| End sessions | ✔ (existing) | — | ✔ |
| Activity and audit history; recent activity | ✔ (whitelisted facts only) | ✔ | ✔ |
| Authorization: another administrator, a trader, an unbound database caller | ✔ (404 / 403 / door refuses) | ✔ (relay) | ✔ (relay, 404) |
| Search, filter, sort, show more, arrow-key tabs | — | ✔ | — |
| D52 code shown once (equal to the e-mailed code), gone after Done | ✔ (the code appears in exactly one answer) | ✔ | specs updated, not re-run (no extra instance) |
| D52 validity in days; an expired code refused like a wrong one; EXPIRED in the list | ✔ | ✔ | — |
| D53 onboarding status, sign-in history, read-only paper portfolio (each read audited) | ✔ (portfolio read and refusals) | ✔ | — |

**Credentials are never exposed** (tested, not assumed):
- The Access Code is absent from every API response and list (integration).
- It is absent from the administrator's page and from every `/api/session/admin/*` response the browser received (real stack).
- It is absent from the verification instance's API, worker and frontend/BFF logs (real stack).
- It is absent from every `before_state`, `after_state` and `metadata` in `audit_events` (real stack).
- The database holds only the 64-hex SHA-256 (integration + real stack).
- The relay schemas strip or refuse an `accessCode` field (unit).

The only place the code exists is the trader's e-mail. On a server without SMTP that is the local outbox file, which is by design and labelled in the UI.

**Defects found by these runs and fixed this session:**
1. The activity relay schema used Zod 4's exhaustive `z.record(enum)` (every key required), so the activity panel failed to load. Found by the stub browser journey; now `z.partialRecord`, with unit tests.
2. The activity timeline did not refresh after saving limits, suspending, reactivating or ending sessions (missing query invalidation). Found by the real-stack journey; fixed in `api/hooks.ts`, with stub assertions added.
3. The Audit Trail's "verified by the operator tool" caveat was hidden in a folded section when a verifier result existed (pre-existing). Found by the full stub run; fixed.
4. The shared contract harness lacked the new store methods, so two hostile-input checks reached a 500 on the new routes. Found by the root unit suite; fakes added. The real store was never affected.
5. Layout: six key figures wrapped 4 + 2, and the create dialog's inputs overflowed the dialog. Found by a visual check; fixed in `desk.css` part 12.
6. The Account page silently left out the Trader ID, Admin ID and e-mail status when its profile read failed. Found while verifying this report; it now says so and offers a retry (`AccountPanel.test.tsx`, 3 tests).
7. Test pins: the migration count (85 → 86) in 7 test files, and the explicit admin route lists in 3, were updated. No check was loosened.

**Changed tests** (the actions moved into the trader profile, so the steps open it with **Manage** first; same assertions):
- 4 stub steps in `traderJourney.spec.ts`;
- 1 real-stack step in `onboarding.real.spec.ts`.

**New tests:**
- `tests/integration/auth/traderManagementD51.test.ts` (10 tests);
- `frontend/src/bff/schemas.d51.test.ts` (4);
- `frontend/src/components/AccountPanel.test.tsx` (3);
- 3 D51 journeys in `frontend/e2e/traderJourney.spec.ts`;
- `frontend/e2e-real/trader-management.real.spec.ts` (6);
- for D52/D53: 4 more integration tests in `traderManagementD51.test.ts` (14 in all), 1 new stub journey (code expiry), new checks in 3 stub journeys, and a schema unit test rewritten.

**Limitations, stated plainly:**
- Every screen other than Trader Management and onboarding is browser-tested on synthetic stub data only.
- No signed-in check was made on :3180 with the owner's real accounts.
- No external provider was contacted.
- The host has no PostgreSQL client tools (`pg_dump`), so `tests/integration/backup/offhostBackup.test.ts` cannot run here. Installing them needs the owner's yes.
- 57 integration tests are skipped by design: marketplace sandbox suites need a Docker runner, and some tests run only in the rehearsal context.

---

## 13. Final completion matrix

| Item | Built | Tested | Verified end to end (real backend) | Verified with real external data | Deployed (:3180) | Blocked / awaiting approval |
|---|---|---|---|---|---|---|
| Create trader, Trader ID shown, code e-mailed only (D51) | ✔ | unit, integration, stub browser | ✔ real-stack 6/6 | n/a (no external service) | ✔ 25 Nov | — |
| Access Code issue / replace | ✔ (0075) | ✔ | ✔ | n/a | ✔ since 20 Nov | — |
| Access Code revoke; disable; rename; activity (D51) | ✔ | unit, integration, stub browser | ✔ | n/a | ✔ 25 Nov | — |
| Suspend / reactivate; end sessions; limits | ✔ | ✔ | ✔ | n/a | ✔ (row actions in the profile panel since 25 Nov) | — |
| Trader list: search, filter, sort, show more, arrow-key tabs | ✔ | stub browser | — | n/a | ✔ 25 Nov | — |
| Sign-in guidance + show/hide | ✔ | stub browser; real-stack onboarding 4/4 | ✔ | n/a | ✔ 25 Nov | final look needs the login screenshots |
| Access Code shown once with a copy action; configurable expiry (D52) | ✔ | unit, integration (real API + PostgreSQL), stub browser | ✔ (integration: real routes, roles and doors) | n/a | ✔ 25 Nov | — |
| Trader onboarding status, sign-in history, read-only paper portfolio (D53) | ✔ | unit, integration, stub browser | ✔ (integration) | n/a | ✔ 25 Nov | — |
| Real e-mail delivery | code ✔ | in-memory and outbox transports | outbox only | ✘ | outbox only | SMTP account: **owner** |
| v6 "Reference" UI (all screens) | ✔ | stub browser 736/737, then the fix | — | — | ✔ live again since 25 Nov (shipped with D51–D53; rolled back by the owner on 24 Nov) | what to change: **owner** |
| 18 restyled screens recomposed from the reference | ✘ | — | — | — | — | owner review per screen |
| Notification inbox, equity series, market regime | ✘ | — | — | — | — | backend work (regime: data licence) |
| Crawling, ledger export, external collection | built earlier | ✔ | — | ✘ | **off** | stays off until approved |
| Live trading | ✘ (disabled by design) | guards tested | — | — | disabled | — |
| Commit / push | — | — | — | — | — | **owner** |

**Done on the owner's yes:** deploy of migration 0085 with the API and the UI (25 Nov, 03:29 UTC, §0.0).

**Awaiting the owner's explicit yes** (nothing below was done):
1. Commit the working tree, on a branch, in reviewed slices. Today it is the only copy of migrations 0050–0085 and of the API code now running on :3180.
2. (done, see above)
3. What to change in v6, which is live again since the 25 Nov deploy.
4. SMTP configuration.
5. Correcting the owner's `…@gamil.com` address, and approving the pending gmail administrator request.
6. Installing PostgreSQL client tools on the host (for the backup drill).
7. The login screenshots referred to in the directive. None were attached, so the sign-in page keeps its current layout.
