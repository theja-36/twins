# Phase 4 live acceptance audit (27 November 2026)

*Owner's Master Execution Directive, Stage 1. The audit is **read-only**:*
- *nothing on :3180, its database, its services or its configuration was changed;*
- *nothing was committed, pushed or deployed;*
- *the owner's accounts were never used.*

*Evidence was taken between 06:34 and 07:17 UTC. Every file named here is kept in the scratchpad folder `accept/`. The only repository file written is this report (new, uncommitted).*

## 1. Verdict

**Phase 4 passes acceptance on everything that can be checked without the owner's own accounts. Five defects were found; none is a Phase 4 layout or theme defect.**

| Defect | Severity | What |
|---|---|---|
| D-1 | P1 | operations display |
| D-4 | P1 | monitoring gap |
| D-3 | P2 | repository secret-scan gate |
| D-5 | P3 | a trader can open playbook detail, which the backend refuses |
| D-6 | P3 | missing app icon, so a console 404 |

- **Reported facts, independently verified:**
  - build `zcObz6goHaElRis0wF2m5` is what :3180 serves;
  - :3190 is stopped;
  - 90/90 migrations;
  - the API, PostgreSQL, Redis and Telegram capture are healthy, and the worker *process* is healthy;
  - the 26 Nov 22:10 backup checks out (sha256 OK), and the rollback copy (Phase 3 build `hBPRBIBpJNewE2sfAoQSK`) is in place;
  - the scheduler is off;
  - paper pipeline ON, live trading OFF (`TRADING_ENABLED=false`, kill switch clear).
- **One reported fact is out of date:** "Phase 4 changes are not committed". They are committed as `2cb4698` + `f3e3b69` on `feat/master-build`, not pushed.
- **Signed out on the live :3180:** all 47 routes send the visitor to sign-in. The public pages are accessible (axe 16/16) in light and dark with no console errors. The API and relay refuse every call that has no session.
- **On a byte copy of the deployed build** (spare ports, synthetic data):
  - full browser suite **1 236 passed / 0 failed / 0 flaky (35 specs, 34.5 min)**;
  - responsive and accessibility sweep **light 420/420 and dark 420/420**;
  - role gate and console sweep **188 visits, every role gate as declared; console errors only from D-5 and D-6**.
- **Safety:** Kite is read-only, no runtime code can place a live order, and no external message or paid call has been made (all counts 0). Safety unit tests 1 334/1 334; isolation, approval and permission integration 247/248 (the one failure is a reused-database artifact).
- **Not tested:** every signed-in page *on the live instance*. That needs the owner's own sign-ins: **USER ACTION REQUIRED U-1 to U-4** (§6).
- **D-4:** no ops alert can fire on :3180, because the alert rules run only inside the scheduler, which is off by design.
- **The visible live defect is D-1:** the Operations Centre shows the platform as **FAILED** because of a dead worker row left by the 22 Nov reboot. The running worker is healthy.

## 2. Platform checks (directive items 1–5, 14–16)

| # | Check | Result | Evidence (27 Nov, read-only) |
|---|---|---|---|
| 1 | Exact build served on :3180 | **PASS** | The page `/login` references `/_next/static/zcObz6goHaElRis0wF2m5/`; `_buildManifest.js` for that ID answers 200. `~/.twins-local/frontend/frontend/.next/BUILD_ID` = `zcObz6goHaElRis0wF2m5`. BUILD_INFO: "built 2026-11-26T22:11:33Z from 7784ba7 (working tree)". That working tree was then committed as `2cb4698` (deploy record, PHASE4_COMPLETION_REPORT §A9). The next-server (pid 78020) started at 22:11:38 UTC and listens on 127.0.0.1:3180 only. |
| 2 | :3190 stopped | **PASS** | `curl :3190` gives 000 and nothing listens on 3190. |
| 3a | API health | **PASS** | `/health` 200: `{"status":"ok","appEnv":"staging","tradingMode":"paper","liveTradingEnabled":false}`. pid 98738 since 26 Nov 15:49 UTC, on 127.0.0.1:4100 only. Heartbeat fresh (06:36:50). API log since the deploy: 2 303 lines, every one level 30 (info). |
| 3b | Worker health | **PASS** (process) / **FAIL** (as the Operations Centre reports it, D-1) | Worker pid 98766 since 15:49, heartbeat fresh, verdict HEALTHY. Worker log since the deploy: 708 info, 3 warn (`agent_engine.halted`, `options.claim_not_ingested`, one `agent_engine.run.completed`: by-design outcomes), 0 errors. The Operations Centre, however, computes the worker state as **FAILED**: see D-1. |
| 3c | PostgreSQL | **PASS** | `twins-pg-local` running, healthy, `restart=unless-stopped`, 127.0.0.1:55470. `verify-db`: **59 PASS / 0 FAIL**. It is read-only: every write probe must be refused and is rolled back. |
| 3d | Redis | **PASS** | `twins-redis-local` running, healthy, 127.0.0.1:56470. |
| 3e | Telegram capture | **PASS** | Capture and egress proxy up 31 h, 0 restarts. Reported auth READY, last contact 06:34:28 UTC, 3 channels watched, no error. 83 messages stored, the newest at 06:25:55 UTC today. Outbox 94 rows. |
| 3g | Worker crash recovery (test DB, real SIGKILL of the test's own child process) | **PASS 11/11** / **NOT TESTED 2 files** | `executionCrashRecovery` 3/3: SIGKILL between fill and position update → applied exactly once; two workers restarting together → one position, one fill. `outcomeCrashRecovery` 6/6 and `researchCrashRecovery` 2/2 also pass. **NOT TESTED:** `crashRecovery` (message intake) and `r3BullmqLocks` (BullMQ lock, stall and reconnect), 8 tests. They need the dedicated test Redis on 127.0.0.1:16379, which is not running (ECONNREFUSED); the kept test Redis is on 56493. Planned for Stage 2 step 5 with a throwaway Redis that I start and remove myself (`accept/itest-crash.txt`). |
| 3h | Ops, queues, intake, paper cycle (integration, test DB) | **PASS 175 / 0** | `marketFeedScope` timed out at 20 s while the browser suite ran in parallel; run on its own it passes 2/2 (`accept/itest-mfs.txt`). Also: `r3OpsApi` 9/9, `r3OpsDatabase` 15/15, `r3Scheduler` 12/12, `durableIntake` 20/20, `systemControls` 21/21, `failureHandling` 3/3, `concurrency` 5/5, `rateLimitRedis` 6/6, `paperCycle` 7/7, `stage07` 24/24, `stage07Concurrency` 5/5, `offhostBackup` 1/1 and others (`accept/itest2.txt`). They do not cover D-1: no test has a dead instance left at RUNNING. |
| 3f | Scheduler | **off (by design)** | `status`: "scheduler not running (by design)". It was not started. |
| 4 | Migrations | **PASS** | 90 of 90 applied; "applied but different from the repository file: none"; pending none. |
| 5a | Live trading disabled | **PASS** | System control `TRADING_ENABLED=false` (v1, since 16 Nov); `KILL_SWITCH_ACTIVE=false`. The launcher exports `LIVE_TRADING=false TRADING_MODE=paper` for every process. API `liveTradingEnabled:false`. |
| 5b | Paper trading enabled | **PASS, with a precision** | The paper pipeline (evaluation → decision → paper execution → management → learning) is ON: launcher file set 19 Nov ("Restart, pipeline on"); agents ON (DB control v2). The *legacy* 0031 paper cycle (`paper_switch`) is OFF and unarmed. It is a separate older path, not the one the pipeline uses. Live counts: 0 decisions, 0 execution requests, 0 paper orders, 0 positions, so no paper trade has happened yet. |
| 14 | Kite read-only | **PASS** | The Kite client's allow-list permits only the read-only market-data GETs, account reads as GET, and POST only for the sign-in token exchange. It "refuses every WRITE verb on order, GTT, portfolio, position, holding, margin and trade paths" and path tricks (`tests/unit/kite/allowlist.test.ts`). `tests/unit/kite`: 21 files pass. The owner feed files date from 19 Nov (token expired 20 Nov); see U-3. |
| 15 | No live order capability | **PASS** | `KiteOrderAdapter` (D24) has three locks: the engine gate refuses BROKER adapters; the only transport is `LOCKED_KITE_ORDER_TRANSPORT`, which throws before building a request; the read client has no write verb. **No runtime code constructs it** (a repository search for `new KiteOrderAdapter` found nothing outside tests). Live `orders` table: 0 rows. `tests/unit/safety`, `broker`, `trading`: pass. |
| 16 | No external messages or paid calls | **PASS** | Live counts: 0 AI usage records, 0 AI task runs, 0 AI budget reservations, 0 of 15 AI routes enabled; 0 Apify (news) budget reservations; 0 web-crawl jobs (crawling OFF); ledger export OFF; 0 trader notifications and 0 deliveries; 0 Telegram webhook updates (the capture client only reads). The mail outbox is the local file (no SMTP configured). |

Safety unit suites run today: **1 334 passed / 0 failed** in 90 files. Full backend unit suite: **5 371 passed / 1 failed** (D-3, the secret-scan gate); backend type check (`tsc -b`) 0 errors; lint 0 errors (1 754 warnings, which predate this audit). Frontend on the committed source: type check 0 errors, lint 0, unit **820 / 820**. They cover safety, kite, broker, trading, broker account, approval bot, mail, provider guards, outcome safety, user API, opportunity lifecycle, security, auth, distribution, decision, paper and risk (`accept/unit-safety.txt`).

## 3. Security, isolation and approvals (items 12–13)

| Check | Result | Evidence |
|---|---|---|
| Every route signed out on **live :3180** | **PASS 47/47** | Each of the 43 routes and 4 detail pages answers `307 → /login`. Unknown paths and `/gallery` also 307 (the gallery is not exposed). `accept/unauth-routes.txt` |
| Live API without a session | **PASS** | `/admin/*`, `/decisions`, `/inbox`, `/integrations/instances` and `/quant/datasets` → 401. Unauthenticated POSTs to agent-run, reassign and approve → 401. Unknown routes → 404. |
| Live relay without a session | **PASS** | `/api/auth/me` and `/api/session/*` → 401. A write to a path not on the allow-list → 404 (fail closed, with or without a foreign Origin). |
| Live response headers | **PASS** | CSP with nonce and `strict-dynamic`, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: same-origin`, a restrictive `Permissions-Policy`, COOP and CORP same-origin. |
| No secrets in browser storage | **PASS** | The session token lives only in an HttpOnly, SameSite=Strict cookie (`frontend/src/bff/security.ts:57-59`). The one readable cookie is the CSRF double-submit token. `localStorage` holds only a non-secret "last seen" timestamp (`src/lib/seenMarker.ts`); nothing uses `sessionStorage`. The `auth` browser spec asserts this. |
| Network exposure | **PASS** | API, web, callback, Postgres and Redis listen on 127.0.0.1 only. Ports :3000, :3100 and :4000 belong to other projects on this Mac, not TWINS. |
| Tenant isolation (integration, real roles, test DB) | **PASS** | `tenTraderIsolation` 15/15 (ten traders, 90 ordered pairs, reads and writes). Also `r2TenancySweep` 25/25, `r2LegacyIsolation` 11/11, `r2OwnershipDecisions` 12/12, `auditTenancy` 7/7, `traderInboxApi` 10/10 ("another trader gets an empty list and 404") and `paperExecutionApi` 12/12 ("another user's session gets 404 on execute and preview"). |
| Approve / Reject: confirmation and server re-check | **PASS** | `approvalWorkflow` 9/9: a stale fingerprint is refused; approval goes through exactly once and a second action is ALREADY_ACTIONED; reject needs a reason; a recommendation changed after delivery is VERSION_CHANGED. `paperExecutionApi`: "a failed risk or capital re-check is refused and no order is created"; six simultaneous requests converge on ONE order. Browser, on the deployed build (§4), the `approvals` spec: "approve (confirm dialog, success, state change)"; "a failed risk re-check is shown as a conflict, nothing is approved, and the state is unchanged"; an expired decision is refused; no-CSRF, wrong-token and foreign-origin requests are refused before the backend; a replay is idempotent; "approval creates no order". |
| Role permissions (integration) | **PASS** | `userRoutes` 12/12, `runtimeRole` 7/7, `traderManagementD51` 14/14, `ownCapitalRisk` 2/2, `distribution` 15/15, `riskApproval` 37/37, `riskDecisions` 25/25, `portfolioRisk` 21/21. |
| One integration failure | **test-environment artifact, not a product defect** | `r2LoginBoundary` "the admin's user list … contains user B". The reused CI database holds 610 users from earlier runs, and the admin list returns the oldest 500 (`listUsersForAdmin`, limit 500), so the new user is not on it. The same test passed on fresh databases on 26 Nov. Fix in Phase 5 (P5-03): the test checks by id, and the list pages. |

Integration run today: **247 passed / 1 failed** (the artifact above) in 20 files, on the existing test database `twins_ci` in the kept test container `twins-fpa-pg` (`accept/itest.txt`). The test containers were not removed or recreated.

## 4. Route-by-route matrix (items 6–11)

**How each column was obtained**

- **Live :3180 signed out:** a plain GET of the route on the real :3180.
- **Live signed in: NOT TESTED ¹** for every route. No test account exists on the live database, and creating one would be a live-database write, which needs approval. The owner's accounts are never used. This is **USER ACTION REQUIRED** (§6).
- **Light / Dark (deployed build):** the repository's full browser suite run against a **byte copy of the build that :3180 serves** (BUILD_ID `zcObz6goHaElRis0wF2m5`, copied from `~/.twins-local/frontend` and compared byte for byte). It ran on the spare ports 3170/4070 against the stub API (synthetic data). The sweep opens each page at six viewports (1440, 1280, 1024, 820, 390 and 320 px). Each must pass axe WCAG 2.0/2.1/2.2 A/AA including colour contrast, with no sideways scroll.
- **Functional specs:** every browser spec that opens the route and drives it (navigation, buttons, forms, filters, tables, uploads, decisions), with today's pass counts.
- **Role gate:** an extra sweep run today (`accept/sweep/zz_routesweep.spec.ts`). Every route is opened as a TRADER and as an ADMIN, in light and in dark, on the same build copy. The outcome is compared with the access the registry declares (`canView` / `canViewDetail`): admin screens refuse a trader, private trading screens refuse an administrator, and every screen opens for the role it is meant for.
- **Console:** the same sweep records console errors, page errors, failed relay calls, sideways scroll and whether the chosen theme was applied.
- **Empty, loading, unavailable and error states:** these are exercised by the functional specs through the stub's failure modes: 32 browser tests are named for an empty, unavailable, failing or not-configured state, and the sweep also opens the minimal and hostile record variants. The "Live data today" column says which state a real user sees now.

**Full suite on the deployed build: 1236 passed, 0 failed, 0 flaky. Routes: 44 of 47 PASS on every column tested; 3 carry a defect: Operations Centre (D-1, live data), Playbook detail (D-5), Home (D-6).** Signed in on the live instance: NOT TESTED for all 47 (USER ACTION REQUIRED).

| Screen | Path | Role | Live :3180 signed out | Live signed in | Light (deployed build) | Dark (deployed build) | Functional specs | Role gate (both roles) | Console / sideways / theme | Live data today | Result |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Home | `/` | Trader | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: auth 12, roles 11, traderJourney 20 | PASS: admin: redirected to /admin/system; trader: opens | FAIL: light/trader: Failed to load resource: the server responded with a status of 404 (Not Found) | 0 decisions: empty states | **FAIL** D-6 |
| Approval Center | `/approvals` | Trader | PASS | NOT TESTED ¹ | PASS 12/12 | PASS 12/12 | PASS: approvals 18, auth 12, phase3 8 | PASS: admin: refused; trader: opens | PASS: 4 visits clean | nothing waiting (0 decisions) | **PASS**  |
| Opportunities | `/opportunities` | Admin | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: phase3 8, screens 18 | PASS: admin: opens; trader: refused | PASS: 4 visits clean | 2 candidates | **PASS**  |
| Research | `/research` | Admin | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: research 39 | PASS: admin: opens; trader: refused | PASS: 4 visits clean | 0 research packages; 1 opportunity scan | **PASS**  |
| Market Intelligence | `/market` | Admin | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: phase2 4, phase3 8, screens 18 | PASS: admin: opens; trader: refused | PASS: 4 visits clean | Kite feed files from 19 Nov (token expired) | **PASS**  |
| Learning Insights | `/insights` | Trader | PASS | NOT TESTED ¹ | PASS 24/24 | PASS 24/24 | PASS: insights 33 | PASS: admin: refused; trader: opens | PASS: 4 visits clean | no closed paper trade | **PASS**  |
| Capital & Risk | `/capital-risk` | Trader | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: phase3 8, roles 11 | PASS: admin: refused; trader: opens | PASS: 4 visits clean | trader limits (per trader) | **PASS**  |
| Trading | `/paper` | Trader | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: control 15, trade-management 7 | PASS: admin: refused; trader: opens | PASS: 4 visits clean | 0 paper orders/positions | **PASS**  |
| Portfolio | `/portfolio` | Trader | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: control 15 | PASS: admin: refused; trader: opens | PASS: 4 visits clean | 0 positions | **PASS**  |
| Decision History | `/decisions` | Trader | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: strategies 19 | PASS: admin: refused; trader: opens | PASS: 4 visits clean | 0 decisions | **PASS**  |
| Performance | `/performance` | Trader | PASS | NOT TESTED ¹ | PASS 12/12 | PASS 12/12 | PASS: control 15, phase3 8 | PASS: admin: refused; trader: opens | PASS: 4 visits clean | no closed paper trade | **PASS**  |
| Platform overview | `/admin/system` | Admin | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: phase3 8 | PASS: admin: opens; trader: refused | PASS: 4 visits clean | 2 admins, 2 traders, 17 connections (does not use the D-1 view) | **PASS**  |
| Users & Access | `/admin/users` | Admin | PASS | NOT TESTED ¹ | PASS 12/12 | PASS 12/12 | PASS: roles 11 | PASS: admin: opens; trader: refused | PASS: 4 visits clean | 2 admins, 2 traders | **PASS**  |
| Account | `/account` | Both | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: auth 12, onboarding 9, traderJourney 20 | PASS: admin: opens; trader: opens | PASS: 4 visits clean | per user | **PASS**  |
| Playbooks | `/strategies` | Admin | PASS | NOT TESTED ¹ | PASS 12/12 | PASS 12/12 | PASS: strategies 19 | PASS: admin: opens; trader: refused | PASS: 4 visits clean | 0 playbooks | **PASS**  |
| Alerts | `/alerts` | Trader | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: alerts-observability 9 | PASS: admin: refused; trader: opens | PASS: 4 visits clean | 0 trader notifications | **PASS**  |
| Alerts & Notifications | `/admin/alerts` | Admin | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: alerts-observability 9 | PASS: admin: opens; trader: refused | PASS: 4 visits clean | 0 open ops alerts | **PASS**  |
| Workers & Queues | `/admin/observability` | Admin | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: alerts-observability 9 | PASS: admin: opens; trader: refused | PASS: 4 visits clean | queue health from Redis (not affected by D-1) | **PASS**  |
| Audit Trail | `/admin/audit` | Admin | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: alerts-observability 9 | PASS: admin: opens; trader: refused | PASS: 4 visits clean | 852 audit events | **PASS**  |
| Data Sources | `/admin/data-sources` | Admin | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: alerts-observability 9 | PASS: admin: opens; trader: refused | PASS: 4 visits clean | capture READY; outbox 94; 1 scan | **PASS**  |
| Data Providers | `/providers` | Admin | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: providers 4 | PASS: admin: opens; trader: refused | PASS: 4 visits clean | 17 provider connections | **PASS**  |
| Integration Hub | `/integrations` | Both | PASS | NOT TESTED ¹ | PASS 54/54 | PASS 54/54 | PASS: experts 5, hubExperience 12, integrations 6, marketplace 4, r41Onboarding 19, r4IntegrationHub 16, sourceLifecycle 4, sources 5, telegramChannels 3, webIntel 7 | PASS: admin: opens; trader: opens | PASS: 4 visits clean | 17 provider connections (2 Kite, token expired) | **PASS**  |
| News Source Approvals | `/admin/news-approvals` | Admin | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: sources 5, webIntel 7 | PASS: admin: opens; trader: refused | PASS: 4 visits clean | 2 news sources, 3 approval records | **PASS**  |
| AI control centre | `/admin/ai` | Admin | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: aiGovernance 6, experts 5 | PASS: admin: opens; trader: refused | PASS: 4 visits clean | 0 of 15 AI routes on; 0 AI runs | **PASS**  |
| Integration Experts | `/admin/experts` | Admin | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: experts 5 | PASS: admin: opens; trader: refused | PASS: 4 visits clean | 0 diagnoses | **PASS**  |
| Marketplace Review | `/admin/marketplace` | Admin | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: marketplace 4 | PASS: admin: opens; trader: refused | PASS: 4 visits clean | 0 approvals, 0 installations | **PASS**  |
| Operations Centre | `/admin/operations` | Admin | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: operations 19 | PASS: admin: opens; trader: refused | PASS: 4 visits clean | DEFECT D-1: Workers tile and overall health read FAILED; 87 of 89 process rows FAILED | **FAIL (live data)** D-1 |
| Quant Lab | `/quant` | Admin | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: r5QuantLab 16 | PASS: admin: opens; trader: refused | PASS: 4 visits clean | 0 strategies, 0 datasets | **PASS**  |
| Signal Intelligence | `/quant/signals` | Admin | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: r5Intelligence 15 | PASS: admin: opens; trader: refused | PASS: 4 visits clean | 0 signal sets imported | **PASS**  |
| Historical Data Centre | `/quant/data` | Admin | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: r5Intelligence 15 | PASS: admin: opens; trader: refused | PASS: 4 visits clean | 0 datasets | **PASS**  |
| Strategy Validation | `/quant/validation` | Admin | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: r5Intelligence 15 | PASS: admin: opens; trader: refused | PASS: 4 visits clean | 0 validation reports | **PASS**  |
| Opportunity Validation | `/quant/opportunities` | Admin | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: r5Intelligence 15 | PASS: admin: opens; trader: refused | PASS: 4 visits clean | 0 gate findings | **PASS**  |
| Learning & Performance | `/quant/learning` | Admin | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: r5Intelligence 15 | PASS: admin: opens; trader: refused | PASS: 4 visits clean | 0 learning findings | **PASS**  |
| Degradation Alerts | `/quant/alerts` | Admin | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: r5Intelligence 15 | PASS: admin: opens; trader: refused | PASS: 4 visits clean | 0 drift events | **PASS**  |
| Options Data Coverage | `/quant/options` | Admin | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: r5Intelligence 15 | PASS: admin: opens; trader: refused | PASS: 4 visits clean | Kite chain/quotes from 19 Nov; no IV | **PASS**  |
| Platform Datasets | `/admin/datasets` | Admin | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: r5Intelligence 15 | PASS: admin: opens; trader: refused | PASS: 4 visits clean | 0 sizing terms, 0 fee schedules | **PASS**  |
| Settings | `/settings` | Trader | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: traderJourney 20 | PASS: admin: refused; trader: opens | PASS: 4 visits clean | per trader | **PASS**  |
| Signals | `/signals` | Trader | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: approvalInbox 5, phase3 8, traderJourney 20 | PASS: admin: refused; trader: opens | PASS: 4 visits clean | 0 decisions distributed | **PASS**  |
| Trader Management | `/admin/traders` | Admin | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: onboarding 9, traderJourney 20 | PASS: admin: opens; trader: refused | PASS: 4 visits clean | 2 traders | **PASS**  |
| Distribution | `/admin/distribution` | Admin | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: phase2 4, traderJourney 20 | PASS: admin: opens; trader: refused | PASS: 4 visits clean | 0 distribution events | **PASS**  |
| Historical Signal Intelligence | `/quant/knowledge` | Admin | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: r5Knowledge 4 | PASS: admin: opens; trader: refused | PASS: 4 visits clean | 0 models | **PASS**  |
| Telegram Channels | `/channels` | Admin | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: r6TelegramChannels 4 | PASS: admin: opens; trader: refused | PASS: 4 visits clean | 3 channels, 83 messages, capture READY | **PASS**  |
| Learn | `/learn` | Trader | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: phase2 4 | PASS: admin: refused; trader: opens | PASS: 4 visits clean | static guide | **PASS**  |
| Decision detail | `/decisions/[id]` | Trader | PASS | NOT TESTED ¹ | PASS 18/18 | PASS 18/18 | PASS: approvals 18, control 15, phase2 4, phase3 8, strategies 19 | PASS: admin: refused; trader: opens | PASS: 4 visits clean | no decision to open | **PASS**  |
| Opportunity detail | `/opportunities/[id]` | Both | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: phase3 8, research 39, screens 18 | PASS: admin: opens; trader: opens | PASS: 4 visits clean | 2 candidates | **PASS**  |
| Research workspace | `/research/[id]` | Both | PASS | NOT TESTED ¹ | PASS 12/12 | PASS 12/12 | PASS: phase3 8, research 39, traderJourney 20 | PASS: admin: opens; trader: opens | PASS: 4 visits clean | research runs blocked (stale feed) | **PASS**  |
| Playbook detail | `/strategies/[id]` | Both | PASS | NOT TESTED ¹ | PASS 6/6 | PASS 6/6 | PASS: strategies 19 | PASS: admin: opens; trader: opens | FAIL: light/trader: Failed to load resource: the server responded with a status of 404 (Not Found); dark/trader: Failed to load resource: the server responded with a status of 404 (Not Found) | 0 playbooks | **FAIL** D-5 |

¹ Signed-in pages on the live instance need a live account. See U-1 and U-2.

Role and console sweep: **188 visits** (47 routes × 2 roles × 2 themes); console and page errors: **3** (D-6 once, D-5 twice); sideways scroll at 1280 px: **0**; chosen theme applied: **188/188**. Relay calls answering 4xx/5xx during the visits: `404 /api/session/intelligence/playbooks/00000000-0000-4000-8000-000000000700` ×2: the backend refusing a trader the playbook detail, which the web app should not have offered (D-5).

Public pages on **live :3180**, signed out (`accept/live-axe.txt`, `accept/live-themes.txt`):
- `/login`, `/login?as=admin`, `/register` and `/forgot-password` at 1440 and 390 px, in light and dark: **16/16** axe clean (WCAG 2.0/2.1/2.2 A/AA), no sideways scroll, **no console errors**.
- Dark: `data-theme=dark`, `color-scheme: dark`, canvas `rgb(11,17,32)`, accent `#60a5fa`, `theme-color` `#0b1120`. Light: canvas `rgb(248,250,252)`, accent `#2563eb`.

## 5. Defects

| ID | Severity | Where | What | Evidence | Fix (Phase 5) |
|---|---|---|---|---|---|
| **D-1** | **P1** (operations: a false FAILED that hides real failures) | Admin › Operations Centre (`/admin/operations`: the Overview's Workers tile and **overall** health, and the "Queues & workers" section). Not Workers & Queues (`/admin/observability`), which reads queue health from Redis directly. | The Operations Centre shows the worker as **FAILED**, and so the whole platform as FAILED, although the running worker is HEALTHY. A worker killed by the 22 Nov reboot (pid 17480, last beat 22 Nov 21:19 UTC) left its row at RUNNING. The ops view (`apps/api/src/opsApi.ts` `workersView`) judges every non-STOPPED worker row and takes the worst. The "Processes" table in Queues & workers lists **89 rows, 87 of them shown as FAILED**: 45 dead API rows left at RUNNING, 1 dead worker at RUNNING and 41 cleanly stopped workers (a STOPPED row is judged FAILED). Only 2 rows are live, 1 API and 1 worker, both healthy. Cause: the API has **no SIGTERM/SIGINT handler** (the worker has one, `services/worker/src/index.ts:1262`), so `restart-api`, `up` and `down` (`pkill`) end it without Fastify's `onClose`, which is where the final STOPPED beat is written. | The repository's own `heartbeatVerdict` + `worstState` run on today's live rows (read-only): worker 98766 HEALTHY, worker 17480 FAILED (HEARTBEAT_MISSING); workerState as the view computes it: **FAILED** (`accept/hbverdict.ts`, `accept/hb-running.json`). No ops alert fired (0 open). | 1. The API closes gracefully on SIGTERM/SIGINT, which writes STOPPED. 2. The view judges a component by its live instances: a row whose beat is past the FAILED threshold while a newer instance of the same component is beating is shown as SUPERSEDED and left out of the state. No database clean-up is needed. Unit, integration and browser tests. Reaches :3180 at the next `up` (owner's yes). |
| **D-4** | **P1** (monitoring gap) | Ops alerting on :3180 | **No ops alert rule ever runs on :3180.** The rules (worker heartbeat missing, queue not progressing, stale schedule, budget, backup…) are evaluated only inside the scheduler (`services/scheduler/src/opsAlerts.ts`, the sole caller of `evaluateOpsAlerts`). The scheduler is off by design, because its daily market-data job would call Yahoo. A real worker or queue failure would therefore raise no alert: the only two alerts ever recorded live are the two security alerts written by the migration role on 26 Nov (both resolved). | repository search for callers; `ops_alerts` history (read-only) | After D-1 (otherwise the dead rows raise false alerts): run the ops-alert evaluation in a loop that calls no provider. Either split the scheduler so its alert loop runs without the market jobs, or evaluate in the worker. Delivery stays on screen until an alert destination exists (O3, external: BLOCKED). Starting any new loop on :3180 needs the owner's yes. |
| **D-3** | **P2** (the repository's own CI gate is red; must be green before any push) | `scripts/ci/secret-scan.mjs`, run by `tests/unit/ci/secretScan.test.ts` | The secret scan reports **6 findings in tracked files**, all added by commit `3ce349f` (26 Nov). So the full backend unit suite has 1 failure: **5 371 / 5 372**. Each value was checked by its shape, without printing it, and **all six are synthetic**: an `sk-or-v1-` token whose body is the literal sequence `abcdefghijklmnopqrstuvwxyz012345` inside a redaction test (`tests/unit/ai/d49Router.test.ts:91`); "synthetic…" and "valid…" fixture strings (`hubExperience.spec.ts:66`, `integrations.relay.test.ts:8`, `IntegrationHubScreen.test.tsx:9`); an `sk-` phrase in the prompt-injection corpus (`tests/support/hostileCorpus.ts:31`); and the disposable demo's local database password word (`tools/local-demo.sh:40`). Nothing real is exposed, and nothing was pushed. | `node scripts/ci/secret-scan.mjs` (ids and locations only); `accept/root-unit.txt` | Allow-list each exact synthetic value with its reason, as the scanner's policy requires (never by file or pattern). For the demo password, read it from the environment rather than allow-listing a password literal. |
| **D-5** | P3 (consistency; no data exposed) | Playbook detail (`/strategies/[id]`) for a TRADER | The web app lets a trader open a playbook detail: `canViewDetail` checks only the `strategies:read` permission, and the page's comment says "TRADER and ADMIN". The API refuses it (D33: shared intelligence is the administrator's; only `CANDIDATE_SCOPED_SHARED_PATHS` are trader-readable, `packages/types/src/platform/auth.ts:20`). So a trader who types the URL gets the page with a not-found state and a console 404, instead of "Not available to you". No trader screen links there: the only links are in the admin-only Playbooks list. The backend stays the authority; nothing leaks. | role sweep: light and dark, trader, `404 /api/session/intelligence/playbooks/…` | Make the detail gate match D33: a trader gets the BlockedPanel for `/strategies/[id]`. Unit test plus sweep. |
| **D-6** | P3 (console error) | Every signed-in session, first page (seen on Home) | The web app has no icon, so the browser's `/favicon.ico` request answers **404** once per browser session and appears as a console error. Signed out, the same request is redirected to sign-in, so the live public pages show no error. | role sweep (light, trader, first visit); a probe logged the console message's source URL `http://127.0.0.1:3170/favicon.ico` (`accept/probe/404.txt`) | Add an app icon (`src/app/icon.svg`, a plain mark, within the design freeze as a genuine defect), or answer `/favicon.ico` with 204 before the session gate. |
| N-1 | note (not a defect) | Admin › Users & Access (`/admin/users`) | The user list returns the oldest 500 accounts, and the screen says so ("showing the oldest N") when it is cut short. With 10 traders this never applies. It is only why the integration test above fails on a database holding 610 leftover test users. | `apps/api/src/adminReads.ts:9-11`; `AdminUsersScreen.tsx:66` | The test checks by id, so it does not depend on list order (P5-03). |
| R-1 | Risk (ops discipline) | API and worker | The live API and worker run **from the repository working tree** through `tsx` (cwd `/Users/sara/twins`, since 26 Nov 15:49). Unlike the web app, they have no pinned build copy. Any `restart-api` or `up` therefore ships whatever is in the tree, committed or not. The running processes have their code in memory, and their lazy imports are all modules already loaded, so editing files does not change them until a restart. | `ps` and `lsof` cwd; the dynamic-import review (only `@crawlee` is loaded lazily, and crawling is OFF) | Phase 5: a `build-backend` copy with BUILD_INFO naming the commit, like the frontend (repository only; using it on :3180 needs the owner's yes). Until then, never restart with uncommitted work in the tree. |
| R-2 | Risk (DR) | Backups | The newest backup is the deploy backup of 26 Nov 22:10 UTC (sha256 OK). Backups are taken only around deploys; there is no schedule and no off-host copy. | `~/.twins-local/local/backups` | G-17 / B-03: scheduled and off-host backup (needs an off-host destination). |
| R-3 | Data reality | Market data | The Kite token expired on 20 Nov, so the owner feed (quotes, chain, OHLC) dates from 19 Nov. Market, options and research screens show 8-day-old data, labelled with their age. Research runs stay blocked. | `status` owner-feed timestamps | U-3 (the owner signs in to Kite again). |

No other defect was found in this audit.

## 6. USER ACTION REQUIRED (the owner's own accounts; no password is ever asked for)

Test-account verification is not real-user acceptance. These steps are the live acceptance only the owner can do, at http://localhost:3180. For each, write back "OK" or what looked wrong (screen and what you saw). The theme button (moon or sun) is in the top bar beside the bell.

| ID | Who | Screen and action | What it proves |
|---|---|---|---|
| U-1 | Admin | Sign in at `/login?as=admin`. Open **Operations Centre** (`/admin/operations`): the Workers tile and overall health should read FAILED today (D-1). Then open Platform overview, Users & Access, Trader Management, Distribution, Audit Trail and Workers & Queues, once in light and once in dark. | live signed-in admin screens; D-1 as you see it |
| U-2 | Admin → trader | In **Trader Management** (`/admin/traders`), issue or rotate the trader's one-time Access Code if they do not have a working one. The trader signs in at `/login` and opens Home, Signals, Approval Center, Trading, Portfolio, Capital & Risk, Settings and Learn. Then, as the trader, type `/admin/system` in the address bar: it must say "Not available to you". | live signed-in trader screens and the trader→admin gate |
| U-3 | Admin (feed owner) | **Integration Hub** → your Zerodha connection → *Sign in to Kite* (read-only; the token expired on 20 Nov). | fresh market data, which Phases 6–8 need |
| U-4 | Two traders | Once each has a paper decision: trader A and trader B sign in on separate browsers. Neither may see the other's decisions, positions or inbox. | isolation with real users (proven so far only with test accounts) |

## 7. Prioritised execution plan (Stages 2–7)

**What I do without asking:** inspect, design, write code, tests and documentation, run every suite on the spare ports and the test containers, and fix defects.

**What waits for the owner's yes typed in this session:**
- any `up`, restart, deploy or replacement of :3180;
- applying a migration to the live database;
- commits and pushes;
- starting the scheduler;
- external messages;
- paid provider or Apify calls;
- live trading or broker write access;
- destructive operations.

New migrations are written in the repository and tested on the test database only. External dependencies get a secure adapter, tests with test doubles, a documented dependency and the status **BLOCKED EXTERNAL DEPENDENCY**.

Order, highest value and lowest risk first. Each step first confirms in the repository what already exists, so nothing is duplicated, and ends with evidence in the master matrix (`COMPLETION_MATRIX.md`, statuses NOT STARTED / IN PROGRESS / IMPLEMENTED / TESTED / VERIFIED / BLOCKED EXTERNAL DEPENDENCY):

| # | Step | Phase | Kind | Needs |
|---|---|---|---|---|
| 1 | **D-1**: graceful API shutdown, plus a superseded-instance rule in the ops view; unit, integration and browser tests | 5 | fix | ships at the next `up` (owner's yes) |
| 1b | **D-4**: ops-alert evaluation that runs without the scheduler's market jobs (a provider-free alert loop), with tests; on-screen delivery until an alert destination exists | 5 | fix | running it on :3180 needs the owner's yes; external delivery BLOCKED (O3) |
| 2 | Promote today's route × role × theme sweep into the repository suite, and make the e2e fixture fail on any console error | 5 | tests | — |
| 3 | **D-3** secret-scan gate back to green (allow-list the exact synthetic values; the demo password comes from the environment); the order-independent `r2LoginBoundary` check (N-1); **D-5** playbook-detail gate matches D33; **D-6** app icon (no console 404) | 5 | fix + test | — |
| 4 | R-1: a pinned `build-backend` copy for API and worker with BUILD_INFO (launcher, repository only) | 5 | ops code | using it on :3180 needs a yes |
| 5 | Recovery: run the two crash suites left NOT TESTED (`crashRecovery`, `r3BullmqLocks`) on a throwaway Redis at 127.0.0.1:16379 that I start and remove; add a test for D-1's dead-instance case | 5 | test | — |
| 6 | Paper realism before new features: **gap-through** stop exits (B-12), **volatility and drawdown inputs** to reduce-only sizing plus one drawdown governor (B-13), **portfolio stress** wired to a route and a screen (B-11) | 8 | build | — |
| 7 | **Options analytics on the existing model.** Reuse `packages/shared/src/options/pricing.ts` (`bsm-generalised-v1`: implied volatility and Greeks, already labelled MODEL_DERIVED and refused when the price cannot be reproduced; inert until D9), `chain.ts` and `termStructure.ts`. Add what is missing: HV (close-to-close and Parkinson); OI buildup and unwinding (price Δ × OI Δ); IV rank and percentile, only with a minimum history; Greeks aggregated per expiry; skew; strike and expiry analysis; spread and liquidity scores. Every value carries source, as-of, method, inputs, availability and `calculated: true`, and is never shown as provider data. Tested on the real 19 Nov Kite dumps, labelled stale. | 6 | build | the risk-free-rate source (D9); until it is set, model-derived values read UNAVAILABLE |
| 8 | Data quality and freshness scoring per source; source health and reconciliation (one provider today: recorded as single-source, BLOCKED for the comparison); lineage on every derived value | 6 | build | second provider (O7) for reconciliation |
| 9 | Independent opportunity engine gaps: strategy-family registry for scans, multi-timeframe evidence, **supporting and contradicting evidence**, duplicate and **correlated-candidate** detection, levels only when justified, full lifecycle events. **Three origins kept apart:** Telegram claim, independent discovery, admin idea. Admin ideas go through the same gates. | 7 | build (+ migration in the repository) | migration applied to live only with a yes |
| 10 | **Admin approval gate** before distribution; trader eligibility and allocation checks recorded | 8 | build + migration | migration yes |
| 11 | Telegram bot and WhatsApp Cloud API notification adapters: integration-ready, with retries, receipts and status, tested with doubles | 8 | integration | **BLOCKED EXTERNAL**: bot token, WhatsApp Business account and template approval (O12) |
| 12 | Paper execution completeness check: limit and market simulation, spread, slippage, partial fills, rejections, expiry, duplicate prevention and position reconciliation (most exist; confirm each with a test, then close the gaps) | 8 | build + tests | official fee schedules (O6) for exact costs |
| 13 | Backtesting: walk-forward, out-of-sample, sensitivity and survivorship code **already exists** (`packages/quant`). Add the code commit per run (GR-10) and point-in-time universe checks, then prove each with a test on fixture data. | 9 | build + tests | licensed history (O11) for real runs: BLOCKED |
| 14 | Learning engine: controlled release (human review, monitored, roll-backable; never changes production silently). Verify each of the 8 stages has code, a test and an audit trail. | 9 | build + tests | real closed paper trades |
| 15 | Scheduled synthetic end-to-end canary on an isolated instance (GR-11); retention schedule (GR-13); provider failover; strategy crowding | 7 | build | scheduler start needs a yes |

**Critical path to a real result:** U-2 and U-3, then fresh data, then the first real candidate → admin gate → trader approval → paper fill → exit → attribution. Code cannot shorten it: each link is an owner or provider action.

**Next:** this report is the Stage 1 checkpoint the directive asks for. Stage 2 starts at step 1 (D-1) when this session continues. Nothing in it is deployed, committed or started on :3180 without the owner's typed yes.
