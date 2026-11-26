# Audit evidence register

Every finding in this package traces to one or more entries below. "Observed" entries were produced in this audit by read-only commands on 2026-11-14; "Prior" entries are earlier evidence reused with its own verification level stated.

## A. Repository and baseline

| Ref | Evidence | How obtained |
|---|---|---|
| E-01 | Branch `feat/master-build`, HEAD `ef028ec`; `git status --porcelain --untracked-files=all` = 453 entries (75 M, 378 ??) | observed |
| E-02 | Workspace inventory: 2 apps, 32 packages (2 empty: analytics, market), 4 services; source line counts per workspace | observed (`find … | wc -l`) |
| E-03 | Working-tree file inventory grouped by area | prior: `docs/twins/STAGE10_RC_INVENTORY.md` (Stage 10.11) |
| E-04 | Secret scan: tracked files 0 findings; same patterns over 278 modified/untracked text files 0 findings | prior (Stage 10.11, observed then) |

## B. Database (fresh database at 58 migrations, container `twins-pg-fresh`)

| Ref | Evidence | How obtained |
|---|---|---|
| E-10 | 147 tables, 4 views, 121 functions, 35 SECURITY DEFINER, 288 triggers, 164 ENABLE ALWAYS, 57 policies, 46 forced-RLS tables, 1 RLS-not-forced (`twins_txn_identity`), 100 tables without RLS, 199 FKs, 0 tables without PK, 191 jsonb columns | observed (catalogue queries) |
| E-11 | List of the 100 tables without RLS (platform-wide, legacy, or no user column) | observed |
| E-12 | 13 legacy tables with neither `user_id` nor RLS: signals, options_claims, stop_loss_validations, decisions, risk_approvals, risk_decisions, paper_trades, paper_outcomes, claim_reviews, signal_validations, telegram_messages, jobs, analyses | observed |
| E-13 | 24 tables with `user_id` lacking a `user_id`-led index (list in ARCHITECTURE_AUDIT §ARCH-10) | observed |
| E-14 | `account_portfolio_facts` has `account_id` and no RLS | observed |
| E-15 | Door ownership and search_path for the 16 Stage 10 doors; door roles NOLOGIN/NOSUPERUSER/NOBYPASSRLS/no members | prior (Stage 10.9 `integrationDoors.test.ts` 7/7; real-stack grant matrix 12/16 app, 16/16 system) |
| E-16 | Migration headers 0000–0057 (additive except 0057 forward-only correction) | observed |

## C. Code inspection

| Ref | Evidence | How obtained |
|---|---|---|
| E-20 | `packages/auth/src/password.ts`: `DEFAULT_SCRYPT = { N: 2**15, r: 8, p: 1 }`, per-password salt, `maxmem`, NFKC normalisation, `needsRehash` | observed |
| E-21 | `apps/api/src/index.ts` 46,126 bytes; `services/worker/src/index.ts` 1,117 lines; long-line counts: apps/api 249 (>300 ch) / 19 (>600), packages 607 / 43, frontend/src 293 / 21, services 24 / 4 | observed |
| E-22 | No `trustProxy`, `bodyLimit` 1 MiB in API; no HTTP/2 | observed (grep) |
| E-23 | BullMQ workers: concurrency 2 / 4 / 1; no `lockDuration`, `stalledInterval` or `maxStalledCount` set | observed (grep) |
| E-24 | No `prom-client` / `/metrics` / OpenTelemetry anywhere; logging via pino with allow-listed fields | observed (grep) |
| E-25 | Engine headers and core functions read: `planning/sizing.ts`, `stop-loss/validate.ts`, `decision/engine.ts`, `decision/cycle.ts`, `opportunity/{scan,rank,setups}.ts`, `paper/{pnl,loop,learning}.ts`, `execution/{execute,monitor,position,prices}.ts`, `outcomes/{calibration,drift}.ts`, `signals/{extract,intelligence}.ts`, `classification/classify.ts`, `evaluation/classifierEval.ts`, `agents/{orchestrator,synthesis}.ts`, `agents/regime/market.ts`, `agents/agents/{technicalStructure,independentChallenger}.ts`, `risk/{portfolio/engine,correlation/matrix,stress/scenarios,liquidity/guard,breakers/config}.ts`, `confidence/score.ts`, `kite/{feedLoop,rateLimit,tokenStore}.ts`, `historical/importer.ts` | observed |
| E-26 | 17 frontend components with NOT AVAILABLE / planned panels; 27 registry screens; 23 CSS tokens; dark/role token blocks | observed |
| E-27 | Provider adapters' test endpoints: Kite `/quote`, Dhan `/v2/profile`, Apify `/users/me`, Telegram `getMe`, FRED series metadata, AI `GET /models` | observed |
| E-28 | `BrokerProvider.placeOrder` exists only as an interface in `packages/types/src/providers/broker.ts`; no implementation | observed |

## D. Dependencies

| Ref | Evidence | How obtained |
|---|---|---|
| E-30 | fastify 4.29.1, find-my-way 8.2.2, bullmq 6.3.11, next 15.5.29, react 19.3, zod 4.6, drizzle 0.45; engines node ≥20; CI Node 20/22 | observed (`node_modules/*/package.json`, package.json) |
| E-31 | `npm audit --omit=dev --audit-level=high`: root 2 HIGH (fastify direct; find-my-way transitive; fix available via fastify major); frontend 0 | observed |
| E-32 | Root `ci.yml` has no audit step; `frontend.yml` has | observed |

## E. Tests and prior verification

| Ref | Evidence | Level | How obtained |
|---|---|---|---|
| E-40 | Unit 288 files / 3,216 `it`; integration 117 / 1,197; frontend 51 / 389; Playwright 19 / 180 (498 instantiated); 0 `.only/.skip/.todo` | — | observed |
| E-41 | 19 integration files use the non-bypass `session()` role; 35 use `owner()` | — | observed |
| E-42 | Playwright 498/498 after final changes (stub backend, production build), 14.6 min | STUB | prior (Stage 10.11, `pw-1011.txt`) |
| E-43 | Integration on brand-new DB with `TWINS_CRASH_TEST=1` and `TWINS_BACKUP_TEST_PG_CONTAINER`: 1,479 passed, 0 failed, 3 skipped | real PostgreSQL + Docker, fake providers | prior (Stage 10.11) |
| E-44 | Root unit 4,465/4,465; frontend unit 447/447; typecheck clean | — | prior (Stage 10.11) |
| E-45 | Real-stack walkthrough: 52 steps (approve, simulated fill, stop tighten, looser stop refused, exit, expert refusal, marketplace cycle through real runner, two-user isolation, admin/trader separation, phone viewport) | REAL STACK (synthetic data) | prior (Stage 10.10) |
| E-46 | Hostile modules 12/12, lifecycle 9/9, runner recovery 13/13 on real Docker | real Docker | prior (Stages 10.8–10.10) |
| E-47 | D-01…D-05 revert/restore evidence; D-06 fixed | — | prior (Stage 10.11) |
| E-48 | Off-host backup pipeline in container mode: pass (local directory store) | local | prior (Stage 10.11) |

## F. External research (consulted 2026-11-14)

| Ref | Source | Used for |
|---|---|---|
| E-60 | Fastify V5 migration guide; OpenJS "Fastify's growth and success"; endoflife.ai/fastify/4 | Fastify 4 EOL 30 Jun 2025 |
| E-61 | NVD CVE-2026-25224; GitLab advisory mirrors CVE-2026-25223 / 25224 / 16732 | advisory details, fixed versions |
| E-62 | OWASP Password Storage Cheat Sheet (as cited by RustCrypto scrypt and orion docs: N=2^17, r=8, p=1 minimum; Argon2id preferred) | SEC-02 |
| E-63 | NIST SP 800-63B rev 4 (pages.nist.gov/800-63-4/sp800-63b/passwords), verifier rate limiting | SEC-04 |
| E-64 | PostgreSQL CREATE FUNCTION "Writing SECURITY DEFINER Functions Safely" (via pgsql-docs threads) | door hardening confirmation |
| E-65 | Docker rootless docs; gVisor docs | SEC-06 / R6.1 |
| E-66 | OWASP Top 10 for LLM Applications 2025 (LLM01) | SEC-07 |
| E-67 | SEBI circular 4 Feb 2025; extension 30 Sep 2025 (fully mandatory 1 Apr 2026) | F-R01 |
| E-68 | Kite Connect forum threads citing documented limits (quote 1/s, historical 3/s, other 10/s); official exceptions page not fetched | TE-06 |
| E-69 | López de Prado, *Advances in Financial Machine Learning* (2018) ch. 7, 12; Bailey & López de Prado, "The Deflated Sharpe Ratio" (JPM 2014); purged CV summaries | TE-07 / R5.2 |
| E-70 | BullMQ worker options (lockDuration 30 s, stalledInterval 30 s, maxStalledCount 1) | ARCH-06 / R3.2 |
| E-71 | Supabase / PlanetScale RLS performance notes (initplan wrapping, index policy columns) | ARCH-09/10 |

## G. Confirmed vs suspected

| Finding | Status | What would confirm the suspected ones |
|---|---|---|
| F-A01, F-S01, F-A02, F-Q01, F-X01, F-O01, F-M01, F-MP1, SEC-03, SEC-04, SEC-05 | CONFIRMED | — |
| F-D01 impact | SUSPECTED | `EXPLAIN (ANALYZE)` of owner-list queries on a database with ≥10⁵ rows in `paper_fills` / `integration_events` |
| F-W01 | SUSPECTED | an integration test with a 45 s opportunity job under default worker options |
| SEC-09 | SUSPECTED | identify writers/readers of `account_portfolio_facts` and whether rows are per account |

## H. Not verified in this audit (and why)

Staging runtime state (no access by rule); real provider behaviour (no credentials, no paid calls); production-scale performance (no data volume); rootless isolation (host limitation); independent security review F1 and regulatory review F-012 (outside a code audit).
