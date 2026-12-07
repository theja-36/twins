# TWINS final readiness report (19–20 November 2026)

All work is in the repository at `feat/master-build`, **uncommitted, as instructed. Nothing has been committed or pushed.** During verification `localhost:3300` was neither accessed nor modified. **Afterwards, on your approval ("Yes, deploy", 20 November), this build and migrations 0071–0073 were deployed to `localhost:3300` at 06:36 UTC (12:06 IST); evidence in section 9a.** No real broker order was placed, and no code path exists that could place one.

Evidence levels used throughout, never mixed:

- **VERIFIED LOCALLY**: proven by automated tests on this machine: unit; PostgreSQL integration on a throwaway database under the least-privilege roles; browser tests of the real frontend and BFF against a stub backend that replays real captured service output. Data is synthetic or fixture unless stated.
- **MOCKED PROVIDER**: the whole internal path is real; the external provider is a fake written from its documentation. Never counted as real-provider verification.
- **REAL PROVIDER**: verified against the real external service (only what earlier passes recorded on the instance; nothing new this pass).
- **BLOCKED (external)**: needs something only you or a third party can supply.

## 10. Final readiness classification (summary first)

| Classification | Status | Evidence |
|---|---|---|
| Development implementation complete | **Yes, for the agreed internal scope, with two documented internal exclusions**: saving chart drawings per user (needs a new table; drawings last while the page is open) and a decision "watch" button (stored by the backend but nothing consumes it: there is no notification channel). Everything else in modules A–H is built. | sections 3, 7 |
| Internal functionality verified | **Yes, on synthetic data, with one exception**: the 34 marketplace sandbox tests did not run (their pinned sandbox image is not on this machine and pulling it needs your approval). Every other suite passes on the final code: browser 1 128 / 1 128, root unit 5 104 / 5 104, frontend unit 707 / 707, integration 1 773 passed / 0 failed. | sections 1–6 |
| Paper workflow verified | **Locally yes, on synthetic data only**: scan → candidate → research → distribution → sizing and risk → decision → human approval → paper order → fill → position management → outcome → decision outcome view, through the real engine on PostgreSQL and in the browser. **Not yet on real market data.** | integration (trading pipeline, realOutputShapes, distribution); browser (trader journey, approvals, control) |
| External integrations verified | **No.** Real-provider evidence is limited to what earlier passes recorded on the instance (Kite sign-in, index bars, a scan to "no candidate", an option-data read). Every new integration this pass is MOCKED PROVIDER or BLOCKED. | section 8 |
| Live trading eligible | **No.** Live trading is disabled and locked by design; it is your separate, last stage. | section 5 |
| Production ready | **No.** Deployed only to the local instance (`localhost:3300`, 74 of 74 migrations since 20 Nov 12:06 IST), not to any production host; no real-market or real-provider verification of this pass's work; the signed-in smoke test on your own accounts is still yours to do; off-host backup not configured. | sections 8, 9, 9a |

## 1. Final browser end-to-end results

| Run | Result |
|---|---|
| **Final complete run, final build (20 Nov, 31.6 min, exit 0)** | **1 128 passed, 0 failed, 0 skipped, 0 timed out**, of 1 128 tests |
| Earlier complete run of the previous build (20 Nov, 00:24–01:02; not the final result) | 1 124 passed, 3 failed, 0 skipped, 0 timed out, of 1 127. All three were tests still asserting behaviour that D25/D33 deliberately changed: a trader reading the provider status (`providers.spec.ts`) and a trader opening a playbook (`strategies.spec.ts`, two tests). Playbooks and provider status are administrator intelligence (D25) and only the administrator's screens link to them, so the change is intentional; the tests now sign in as the administrator and add explicit trader refusals. The two files re-run: 23 / 23. |
| Run before that (previous build, 19 Nov) | 1 106 passed, 3 failed of 1 109; one failure revealed a real defect (a trader's opportunity page linked to the administrator-only Market screen), fixed. |

The suite runs one worker by design (the stub holds per-user state), at six widths and in both themes, with accessibility scans (axe, WCAG 2.2 AA tags).

## 2. Unit results (final code)

| Suite | Result |
|---|---|
| Type check (whole monorepo, `tsc -b`) | clean |
| Root unit (backend and packages) | 5 104 / 5 104 in 341 files |
| Frontend unit | 707 / 707 in 82 files; lint clean (including the rule that the browser does no financial arithmetic and the rule that client code never imports the BFF; the latter caught two new imports this pass, fixed) |
| Safety unit suites (live guard, execution boundary, Kite allow-list and order adapter, runtime state, qualified producers) | 473 / 473 in 31 files |

## 3. Integration results

| Run | Result |
|---|---|
| **Final full run (20 Nov; PostgreSQL rebuilt from zero, 74 migrations, least-privilege roles; crash-recovery suites switched on with `TWINS_CRASH_TEST=1`)** | 1 764 passed, 8 failed, 38 skipped, of 1 810 tests in 157 files. **All 8 failures were environmental**: two suites (`crashRecovery`, `r3BullmqLocks`) are hard-wired, by a safety guard, to a dedicated crash-test Redis on `127.0.0.1:16379`, which was not running (connection refused; this host's test Redis is on 56481). No product code was involved. |
| Those two suites re-run on the dedicated crash-test Redis (the throwaway `twins-redis-crash` container, stopped again afterwards; the instance's Redis was not touched) | **10 / 10 passed**: worker SIGKILL after the message commit recovered by a replacement with no duplicate; BullMQ lock behaviour on real Redis (lock kept for async work, lost and re-delivered for event-loop blocking, SIGKILL mid-job recovered, bounded re-delivery, duplicate job id is one job, graceful shutdown, and the Redis container PAUSED for 4 s mid-stream with every job processed exactly once). |
| **Net integration result** | **1 773 passed, 0 failed, 37 skipped.** |
| Other crash-recovery suites (in the main run) | Paper execution (3), outcome collection (6) and candidate research (2): real SIGKILL inside and after the committing transaction; recovery applies each effect exactly once, nothing duplicated. All passed. |

### Skipped tests and why

- **Integration: 37 skipped**, for two reasons only, neither a hidden failure:
  - **34 marketplace sandbox tests** (`marketplaceLifecycle`, `runnerRecovery`, `hostileModules`) run only when the pinned sandbox runtime image is present in the local Docker image store. It is not, and pulling it is an external download I was not authorised to make. Action: approve pulling the pinned image, then run `npx vitest run --config vitest.integration.config.ts tests/integration/marketplace`.
  - **3 rehearsal environment-guard tests** (`envGuard`) run only with `TWINS_REHEARSAL=1` against an approved rehearsal database; in a normal run they are meaningless by design.
- **Browser: 0 skipped.**

## 4. Security and isolation evidence

| Control | Evidence |
|---|---|
| **D33: shared intelligence reaches a trader only through distribution** (fixed this pass: before it, a trader could list every Telegram claim and channel, every candidate including ones withheld from them, scans, playbooks, provider status and the agent registry) | Unit sweep `tests/unit/security/d33SharedAccess.test.ts`: every shared route in the catalogue, served by the real registrars, refuses a trader before any data is read; candidate-scoped routes fail closed without the distribution check and refuse an undistributed candidate; the administrator reaches every list; no shared route escapes the sweep. PostgreSQL over HTTP (`tests/integration/distribution/sharedAccess.test.ts`): the trader reads the candidate sent to them; a withheld one, another trader's, and every list answer 404; the administrator reads the lists. Real research route (`realOutputShapes.test.ts`): a trader reads research for their own decision's candidate, another trader gets 404. Parity test: the server's and the contracts' trader-readable lists are identical. Browser: trader 404 on every Telegram, provider and playbook read; the stub mirrors the rule. |
| No alternate route bypasses D33 | Analytics routes are owner-scoped (computed from the trader's own decisions). Private routes are owner-scoped under forced row-level security. Quant and intelligence tools are administrator-only (D25). **Service-key platform routes** (`/paper/*`, `/market/*`, `/telegram/*`, `/notifications`, `/metrics`, `/system/config`, `/intelligence/source`, and the rest): `tests/integration/perf/serviceKeyRoutes.test.ts` calls all 20 GET routes on the real API with a real trader session: every one refuses it; the service key reaches each. |
| Market regime permission | `/quant/market-regime` requires `quant:read` (administrator only) and the market-feed licence gate; trader 404 in the browser; parity test reads its permission from the source. |
| Admin/trader separation (server-side) | Hostile-API sweep over every catalogue route with both roles; role parity; administrator receives 404 on every trader data route; trader receives 404 on every administrator intelligence route. |
| Cross-trader isolation | Tenancy sweep over every owned table under forced row-level security through a least-privilege session; cross-user HTTP test (trader B reads none of trader A's decisions, approvals, orders, positions, capital, risk, portfolio, analytics or research). |
| Credentials encrypted, never exposed | Hub secrets are envelope-encrypted and write-only. Tests assert the token never appears in responses, test results, histories, credential envelopes or logs: `whatsappCloudLifecycle`, `openRouterPkce`, `ownerOptionFeedService`, `newsSourceManager`, `aiGovernance` (integration); `whatsappCloud`, `aiProviders`, `r4Adapters`, `telegramFred`, `r41Onboarding`, `newsSources` (unit); malformed bodies never echoed into logs (hostile-API sweep). Browser: credential names shown, values never. |
| Session security | HttpOnly SameSite=Strict session cookie, CSRF on every write, same-origin checks, throttles; password change signs every other device out and keeps the current one (unit, real auth role on PostgreSQL, browser). |
| Live trading disabled; no real broker order can be placed; paper and live isolated | The Kite order adapter has no working write transport (the only one refuses every call), the live engine refuses every broker adapter, the Kite read client's allow-list refuses order paths, and no application or worker imports the adapter. Live-guard, execution-boundary and runtime-state suites pass (473 / 473). The worker starts with `tradingMode=paper liveTradingEnabled=false` in every integration run. |
| Dependencies | `npm audit --omit=dev`: 0 known vulnerabilities (backend and frontend). |

## 5. Backup, restore and audit-chain evidence

| Check | Result |
|---|---|
| Backup and restore drill (`tests/integration/backup/offhostBackup.test.ts`, in the final integration run) | Passed: consistent snapshot, encrypted bundle, upload to a local object store, restore into an isolated scratch database, row counts and chain heads matched, audit chain verified, clean-up. Runs through the test container's own `pg_dump` (this host has none). Off-host upload to a real store: BLOCKED (no bucket). |
| Audit-chain verifier (`npm run audit:verify`) on the throwaway database | PASS on all 20 chains (for example `audit_events` 1 313 rows, `telegram_messages` 390, `agent_runs` 384); its status file read back by the Audit Trail reader as PASS. |
| Audit Trail screen | Browser: PASS with its chains, FAIL with the first problem and the last pass, NOT_CONFIGURED claiming nothing. The API never computes a pass itself. |
| Migration rehearsal (0071 + 0072 + 0073) | On a restored copy of your 19 Nov backup (SHA-256 checked): exit 0; users, accounts, sessions and connections unchanged. |
| Failure recovery | Real SIGKILL of worker processes inside and after committing transactions (signal intake, paper execution, outcome collection, candidate research) and BullMQ lock and Redis-pause behaviour: 21 / 21 passed (section 3). |
| Load smoke (final run; the real API on a loopback port, real PostgreSQL) | `/health` 2 000 requests at 50 concurrent: p95 6 ms, p99 51 ms; authenticated status 1 000 at 25: p95 7 ms; position list 1 000 at 25: p95 12 ms; 0 errors, 0 failed connections. |

## 6. Recent work, verified end to end

| Capability | Verification | Level |
|---|---|---|
| NSE/BSE news sources | Real integration service on PostgreSQL: connect an NSE feed, test, refused until an administrator approves the terms, approved, enabled, collected into the evidence ledger; a BSE source pointed at NSE's host refused. A real defect was found and fixed here (the connection form accepted only RBI, SEBI and generic feeds). | VERIFIED LOCALLY, MOCKED PROVIDER (feed served by a fake) |
| Telegram Channels screen | Strict relay schemas validated against real captured service output; browser: channel → claims → claim → comparison with archived history known at the claim's time; candidates and score tables on request; trader refused; accessibility at six widths, both themes. | VERIFIED LOCALLY (synthetic channel data) |
| WhatsApp Cloud API lifecycle and credentials | Real integration service on PostgreSQL: three secrets encrypted and never returned, test, expired token as a fixed code, revoke, disconnect, history without secrets, another administrator sees nothing; signed-webhook verification and normalisation (unit). WhatsApp export import with names and numbers removed in the browser (browser test). | MOCKED PROVIDER; live forwarding BLOCKED |
| Independent Opportunity Engine and historical learning | Knowledge model learned from replayed outcomes, written as agent files, cited by the historical-pattern agent for a candidate found without Telegram (training statistics only; a setup that failed out of sample never supports); build, REAL-only publish, withdraw on PostgreSQL; scanner and evaluation cycle with distribution end to end on PostgreSQL. | VERIFIED LOCALLY (synthetic) |
| Quant Lab comparison and exports | Browser: comparison values equal the server's; downloaded report checksum and trade count equal the server's. | VERIFIED LOCALLY |
| Portfolio unrealised P&L | Unit: marked positions only, exact decimals; integration: route shape; browser: total and unmarked note. | VERIFIED LOCALLY |
| Password change and session revocation | BFF unit, real auth role on PostgreSQL, browser with a second device. | VERIFIED LOCALLY |
| Audit-chain verification display | Real verifier output read back; browser states. | VERIFIED LOCALLY |
| Market regime route and permission | Unit, contract parity, browser (table, empty state, trader refused). | VERIFIED LOCALLY; real data needs your feed refresh |
| Backup and restore | Drill passed (section 5). | VERIFIED LOCALLY |
| Trader/admin separation | Section 4. | VERIFIED LOCALLY |

## 7. Feature-by-feature completion status

| Module | Built and VERIFIED LOCALLY | MOCKED PROVIDER only | BLOCKED (external) |
|---|---|---|---|
| A Integration Hub | Manifest-driven connections, encrypted write-only credentials, tests with fixed error codes, readiness, retries, bounded reads; AI providers; Telegram; RSS/Atom (XXE refused, hosts allow-listed); RBI, SEBI, NSE, BSE with administrator approval; FRED; brokers (a trader connects only a broker); WhatsApp own exports | OpenRouter sign-in, WhatsApp Cloud API, Upstox, Dhan, FRED, Apify, official feed collection | credentials and accounts (section 9) |
| B Independent Opportunity Engine | Scanning, instrument validation, technical, options, liquidity and volatility analysis, causal regime, ranking, deterministic risk and sizing, recommendation, distribution per trader with withheld reasons, delivery as Signals, learned knowledge as evidence, market regime per instrument | — | a real setup passing the unchanged rules |
| C Quant Lab | Datasets and imports, strategy builder and versions, backtests with costs and realistic fills, walk-forward and out-of-sample, validation, sensitivity, charts with server-side indicators, levels, timeframes and drawing tools, comparison, exports, reproducibility | Kite/Upstox candle import | licensed historical data |
| D Historical Learning | Telegram and WhatsApp history import, reconstruction, review, replay with realistic execution, knowledge models (chronological split, fingerprints, strategy × regime, REAL-only publish, withdraw, audit), Telegram Channels screen | — | a channel export you may use; licensed data for its period |
| E Research & AI | Agents with contracts and evidence references, challenger, synthesis, deterministic fallbacks, no-look-ahead tests, advisory verdicts that cannot pass a risk gate | AI routing with budgets | sources for four agents (D18) |
| F Trader Experience | Invitations, sign-in, password change, Signals approve/reject, paper orders and management, Portfolio with marked unrealised result, orders, positions, performance, history, decision outcome, own capital and risk policy, broker connection, D33 isolation | — | — (live trading deferred by you) |
| G Security & production | Sections 4 and 5; load smoke (real API, real PostgreSQL, 0 errors); accessibility; dependency audit | off-host backup upload | an off-host store |
| H Open source | Lightweight Charts adopted (attribution kept); Lean and Radix referenced; Recharts, ECharts, LangGraph.js, rss-parser and unofficial WhatsApp clients rejected with reasons (`OPEN_SOURCE_RESEARCH_2026-11-19.md`) | — | — |

**Final gap audit (all administrator and trader screens, actions, routes and workflows):** all 42 registry screens render real pages (none falls back to a placeholder); every internal link resolves; every data screen has loading, error and empty states; no production screen uses hardcoded sample data (the design gallery has sample buttons but answers 404 unless explicitly enabled); every button checked performs its action. Fixed this pass: D33, NSE/BSE connection, the trader-to-administrator link, the unconnected Telegram reads (new screen), the decision outcome view, two direct BFF imports. Accepted and documented: no per-user notification inbox (alerts are derived from your own records); no self-registration or e-mail reset (invitation links instead; no mail provider); no target-price edit or exit-order cancellation in paper trading (no safe contract); saved chart drawings and the decision watch button (section 10).

## 8. Real external provider verification status

| Provider | Status |
|---|---|
| Kite Connect (your account) | REAL PROVIDER for sign-in, index bars, a scan to "no candidate" and an option-data read (earlier passes, on the instance). Orders: never; the adapter is locked. |
| Telegram bot | Connected on the instance in earlier passes; this pass's Telegram screens verified on synthetic data only. |
| NSE, BSE, RBI, SEBI feeds | MOCKED PROVIDER; no feed URL configured or approved. |
| WhatsApp Cloud API | MOCKED PROVIDER; BLOCKED for live use. |
| OpenRouter, OpenAI, Anthropic | MOCKED PROVIDER; no credentials. |
| Upstox, Dhan, FRED, Apify | MOCKED PROVIDER; no credentials. |
| Off-host object store | Not configured. |

## 9. Remaining blockers and exact actions

| # | Blocker | Exact action | Who |
|---|---|---|---|
| 1 | Deployment of this work | **Done 20 Nov 12:06 IST on your approval** (section 9a). Left for you: the signed-in smoke test (step 6), optional `feed-coholders` (step 3), and step 7 | You |
| 2 | Real market data for the new features | In market hours, sign in to Kite on the instance, press both feed-refresh buttons, then Scan now | You |
| 3 | Real historical learning | Export a channel you may use (Telegram Desktop JSON or WhatsApp "Export chat, without media") and import it as administrator; provide licensed bars for its period | You; a data vendor |
| 4 | Official news feeds | Add each feed URL in the Integration Hub, request approval, approve its terms as administrator | You |
| 5 | Other providers | Add your own credentials in the Integration Hub (never paste them into chat) | You |
| 6 | WhatsApp live forwarding | Meta business account, app, phone number and a public HTTPS endpoint | You |
| 7 | Off-host backups | A bucket and its credentials | You |
| 8 | Open decisions | D19, D23, D11, D21, D9, D20, D8 (`COMPLETION_MATRIX.md` section 8) | You |
| 9 | Live trading | Your separate, final stage | You, later |

### Migrations 0071–0073 (applied 20 Nov 06:36 UTC after a fourth rehearsal; data unchanged)

| Migration | Adds |
|---|---|
| 0071 trader management and distribution (D27, D28) | `trader_policies`, `distribution_events`, `platform_super_admins` (seeded with your existing administrator); 3 definer functions; the 3 user-management doors re-defined (only the super-admin manages administrators) |
| 0072 trader groups and invitations (D29, D30) | `trader_groups`, `trader_group_members`, `trader_invitations` (token hash only); 8 audited door functions |
| 0073 signal knowledge models (D32) | `quant_knowledge_models`, `quant_knowledge_publications` (owner-only, append-only) |

D33 and everything else this pass needed no migration. Impact: eight new tables (empty except one super-admin row), 11 new definer functions (runtime role only), three doors redefined, no column dropped, no row changed or deleted, brief catalogue locks. Behaviour you will notice: intelligence moves to the administrator account (D25) and your trader account sees only what distribution sends it (D33). Rollback: the fresh backup taken in step 2.

### Exact deployment steps (steps 1, 2, 4 and 5 done on 20 Nov; see 9a)

1. `tools/local-persistent/twins-local.sh status` and `tools/local-persistent/twins-local.sh pending-migrations`: expect exactly 0071, 0072 and 0073.
2. `tools/local-persistent/twins-local.sh backup`; check its `.sha256`.
3. Optional (D26): `tools/local-persistent/twins-local.sh feed-coholders <your administrator user id>`.
4. `tools/local-persistent/twins-local.sh build-frontend`, then `tools/local-persistent/twins-local.sh up` (applies the three migrations and restarts; the scheduler stays off).
5. `tools/local-persistent/twins-local.sh verify-db`, `pending-migrations` (expect none), `status`.
6. Smoke as administrator: Traders, Distribution, Quant Lab, Historical signal intelligence, Telegram channels, Market intelligence, Audit Trail. As trader: Home, Signals, Trading, Portfolio, Settings, Account; confirm Market, Telegram channels, Playbooks and Data providers are not reachable.
7. Later, separately, each with a restart you approve: set `TWINS_STATUS_DIR` to the folder the audit verifier writes; after a real export is replayed and a model published, set `TWINS_AGENT_HISTORICAL_PATTERN_PROVIDER=file:<snapshot dir>/historical-patterns.json` and `TWINS_AGENT_HISTORICAL_OUTCOME_PROVIDER=file:<snapshot dir>/historical-outcomes.json`.

## 9a. Deployment to `localhost:3300` (20 November 2026, on your approval "Yes, deploy")

| Step | Result |
|---|---|
| 1. `status`, `pending-migrations` | services running, 71 of 74 applied, the 71 applied files byte-identical to the repository; pending exactly 0071, 0072, 0073 |
| Before-fingerprint | taken (table row hashes, users, functions, policies, roles, containers, volumes, Keychain value hashes, state and feed files, Redis key count; hashes and ids only) |
| 2. `backup` | `~/.twins-local/local/backups/twins-local-20261120T063522Z.dump`, 1 211 674 bytes, SHA-256 check OK. **This is the rollback point.** |
| Fourth rehearsal, on that fresh backup | restored into a scratch database in the throwaway test container (`pg_restore --no-owner --no-privileges --exit-on-error`, exit 0); the repository's migrator, exit 0; 74 migrations; users unchanged (1 ADMIN, 1 TRADER, both active); one super-admin, your administrator; 8 new tables, empty except that row, FORCE row-level security on all 8; every existing table's rows byte-identical, except `audit_events`, which gained 25 rows: the database's own schema-change audit of the migration (12 triggers, 9 functions, 4 table changes). The 510 existing audit rows were byte-identical. Scratch database and copied dump removed, container stopped |
| 3. `feed-coholders` | **not done** (optional; not part of the approval) |
| 4. `build-frontend`, `up` | built 06:36:30 UTC from the working tree; `up` exit 0; migrations applied 06:36:43 UTC |
| 5. `verify-db` | **ALL CHECKS PASSED** (45 checks; row security forced on 80 tables) |
| 5. `pending-migrations` | 74 of 74 applied, none different from the repository, none pending |
| 5. `status` | API, worker, frontend, callback receiver (8765), PostgreSQL and Redis up; scheduler not running; health `paper`, `liveTradingEnabled: false`; 1 ADMIN, 1 TRADER; 3 connections; 3 credential versions on vault key `k20261116` (fingerprint unchanged); research agents and the paper pipeline ON as before |
| After-fingerprint vs before | **every difference explained**: migrations 71 → 74; the 8 new tables; `audit_events` +25 (the same schema-change rows as the rehearsal, actor `twins_owner`) and the audit chain heads advanced; definer functions 135 → 146 (+11) and policies 99 → 108 (the new tables'); `ops_process_heartbeats` +2 and the one row of `twins_txn_identity` (the restart); Redis keys 10 → 12 (transient queue keys). Users, sessions, connections, credentials, every other table, the containers, volumes, Keychain values, feed-owner, pipeline and feed files: **unchanged** |
| Logs after start | API, worker and frontend: no error lines |
| Smoke without signing in | `/login` 200; `/home`, `/channels`, `/traders` redirect to `/login`; with no session the relay answers 401 on Telegram intelligence, market regime, candidates and trader management; the API answers 401 with no credential on those and on the service-key routes (`/paper/positions`, `/metrics`) |
| 6. Smoke signed in as your accounts | **not done by me** (I never sign in with your passwords). Yours to do: as administrator open Traders, Distribution, Quant Lab, Historical signal intelligence, Telegram channels, Market intelligence, Audit Trail; as trader open Home, Signals, Trading, Portfolio, Settings, Account, and confirm Market, Telegram channels, Playbooks and Data providers are not reachable |

What changes for you now: the intelligence tools are on your administrator account (D25); your trader account reads a shared candidate only after distribution sends it (D33). `TWINS_DISTRIBUTION_DEFAULT` is unset, so the default `all` applies: your trader keeps receiving every candidate until you set per-trader policies. The audit-verification panel says "not available" until step 7 sets `TWINS_STATUS_DIR`.
