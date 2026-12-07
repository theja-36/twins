# TWINS full-platform test report (25 November 2026)

*Part of the full-platform audit ([FULL_PLATFORM_AUDIT.md](FULL_PLATFORM_AUDIT.md)). Every number below is from a run in this session, on this machine, with its output kept in the session's scratchpad (`runs/*.txt`). **No real provider was called; every test below uses synthetic data or offline fakes, except where a row says "real" (read-only observation of the persistent instance's own records).** Nothing ran against the persistent instance's data.*

## 1. Environment

| Item | Value |
|---|---|
| Code | branch `feat/master-build`, HEAD `ef028ec` + uncommitted working tree (all sessions' work, including this mission's) |
| Host | macOS (Darwin 27.0.0), Node v26.13.0 |
| Test database | throwaway Docker `postgres:16-alpine` on `127.0.0.1:55493` with its data in **tmpfs** (nothing on disk), created fresh, migrated with the repository's migrator: **86 migrations** (`scripts/ci/verify-migrations.mjs` passed) |
| Test Redis | throwaway `redis:7-alpine` on `127.0.0.1:56493` |
| Context | `TWINS_CI=1`, `LIVE_TRADING=false`, `TRADING_MODE=paper` (the suite refuses any other target) |
| Browser | installed Chrome (`PW_CHANNEL=chrome`), stub harness on spare ports **3170 / 4070** (never :3180), production build of the working tree (`next build` + standalone) |

## 2. Results

| Suite | Result | When (UTC) | Notes |
|---|---|---|---|
| Root unit (vitest; includes the Python capture suites) | **5 302 / 5 302** passed, 359 files | 22:54 | before this mission's changes: 5 289 / 5 289 (358 files) at 22:33; +13 new tests |
| Root unit, intermediate run | 5 301 / 5 302 | 22:46 | **1 failure, real and caught**: the Kite package's no-order guard refused my first account module because it named portfolio paths. Fixed by removing those fetches (the guard was kept). See §4 |
| Frontend unit (vitest, jsdom) | **786 / 786** passed, 92 files | 22:39 | +1 new component test |
| Integration, full suite, fresh 86-migration database | **1 889 passed, 0 failed, 57 skipped** (166 files passed, 8 skipped) | 22:33–22:41 | before the ten-trader test was added. The 57 skips, from the run's own output: 34 marketplace sandbox (3 files; pinned image absent, D20), 12 crash-recovery (4 files; they need the dedicated Redis on 127.0.0.1:16379), 3 env-guard (rehearsal context only), and 8 individual tests skipped inside files that passed |
| Integration, full suite again on a NEW fresh database, with the ten-trader test | **1 898 passed, 0 failed, 57 skipped** (167 files passed, 8 skipped) | 22:56–23:03 | = 1 889 + the 9 new tests; same 57 skips; audit chains afterwards **PASS 32 / 32** (23:03:14 UTC) |
| Ten-trader isolation (new) | **9 / 9** | 22:45 | ran alone first; a control test found and removed a vacuous probe |
| Audit chain verification (`npm run audit:verify -- --require-ddl-watch`) after the integration run | **PASS, 32 / 32 chains**; protection triggers ok; DDL watch installed | 22:42 | the integration run appended real rows to every chain |
| Kite package unit (all files) | **242 / 242**, 21 files | 22:49 | includes the new `account.test.ts` (10) and the existing no-order guard |
| Playwright: Integration Hub specs (`r4IntegrationHub.spec.ts`, `hubExperience.spec.ts`) | **18 / 18** | 22:41 and 22:56 | second run asserts the new "What depends on …" panel; axe (WCAG 2.2 AA) and no horizontal scroll at 1440, 1280, 1024, 820, 390, 320 px include it |
| Typecheck, whole repository (`tsc -b`) | **clean** | 22:46 | frontend `tsc --noEmit` clean as well |
| Lint on every changed file (root and frontend ESLint) | **0 errors, 0 warnings** | 22:50 | two warnings in my first test draft were fixed |

### 2a. Final integration run

A second, brand-new tmpfs database (container recreated, Redis flushed, 86 migrations applied and verified), then the whole suite: **175 files, 1 898 passed, 0 failed, 57 skipped, 418.6 s**; `tenTraderIsolation.test.ts` 9/9 inside the full run (16.7 s). Then `npm run audit:verify -- --require-ddl-watch`: **AUDIT CHAIN VERIFICATION: PASS**, 32 chains ok, exit 0.

## 3. The directive's test categories, mapped to real tests

| Category (Section 14) | Where | Ran this session | Result |
|---|---|---|---|
| Unit | `tests/unit/**`, `frontend/src/**/*.test.ts(x)` | yes | 5 302 + 786 |
| Integration | `tests/integration/**` | yes | see §2 / §2a |
| Contract | `tests/integration/api-contracts/*` (real output shapes, session binding, provider status), `tests/unit/api-contracts/*`, BFF relay schemas (`frontend/src/bff/*.test.ts`) | yes | pass |
| API authorisation | `tests/unit/security/hostileApi.test.ts` (every session route against a hostile corpus), `r2LoginBoundary`, `roles.spec.ts` (browser, not re-run) | yes (unit, integration) | pass |
| Database integrity | `tests/integration/database.schema.test.ts`, `verify-migrations.mjs`, migration upgrade tests (`migrationUpgrade00*`), audit chain verifier | yes | pass; 32/32 chains |
| Agent execution | `tests/integration/agents/*` (10 files: each agent group on real PostgreSQL) | yes | pass |
| Agent-to-agent orchestration | `agentEngine.test.ts`, `historicalChallengerAgents.test.ts` (challenger after peers), `researchCrashRecovery.test.ts` | yes | pass |
| Real provider tests | **none run** (no credential or permission granted in this mission); real observations of :3180's own records are in §5 | — | — |
| Mock provider tests | Kite (`tests/unit/kite/*`), Apify, Upstox, Dhan, FRED, OpenRouter offline fakes (`tests/unit/integrations/*`), GDELT, news feeds | yes | pass |
| Failure / retry | `runtime/failureHandling`, `crashRecovery`, `executionCrashRecovery`, `outcomeCrashRecovery`, `outbox/durableIntake` (retries, dead letter, replay), Kite client retry tests | yes | pass (crash suites that need the dedicated Redis on 16379 are among the skips) |
| Duplicate prevention | `outbox/durableIntake`, `ingestion/telegram`, `runtime/revisions` (edited messages), opportunity dedupe keys | yes | pass |
| Stale data | `opportunity/engine`, `paper/paperCycle` (fill refused without a fresh price), agent `OHLC_SNAPSHOT_TOO_OLD` cases, market-data STALE verdicts | yes | pass |
| Multi-user isolation | `database/r2TenancySweep` (2 traders × every forced-RLS table), **`database/tenTraderIsolation` (new: 10 traders, 90 pairs)**, `r2LegacyIsolation`, `userBinding` | yes | pass |
| Paper execution | `paper/paperCycle`, `trading/stage07`, `trading/stage07Concurrency`, `demonstration/masterWorkflow` | yes | pass |
| Browser | hub specs 18/18 this session; the full stub suite (736/738 then 14/14 on re-run) was run earlier today by the v7 session and **not re-run here** | partly | pass |
| End-to-end pipeline | `demonstration/masterWorkflow` (Workflow A and B chains, signal → learning and scan → learning, on fixtures), `runtime/e2ePipeline` | yes | pass (fixtures only; nothing end to end on real data, see the pipeline audit) |

## 4. Failures found in this session, with their output

1. **Kite no-order guard (unit, 22:46 UTC)**: `tests/unit/kite/allowlist.test.ts > no-order guard over the package source > contains no order/GTT/portfolio/margin endpoint strings outside the allowlist's own refusal`: `AssertionError: account.ts: expected '…' not to match /["'\`]\/(orders|trades|portfolio|gtt|margins|mf)\b/`. Cause: my new module fetched `/portfolio/holdings` and `/portfolio/positions`. **Fix: the fetches were removed; the guard was not changed.** Holdings/positions keep only pure parsers; where a portfolio read may live is the owner's decision (roadmap G-12). Re-run: 242/242 (Kite), 5 302/5 302 (root).
2. **Ten-trader control (integration, 22:44 UTC)**: `controls … each probe UPDATE is valid SQL that does change rows`: `user_capital_profiles: expected { ok: false, … } to match object { ok: true }`. Cause: capital profiles, risk policies, approvals, fills, position events and outcomes are append-only, so a cross-user UPDATE there is refused for everyone and proves nothing about isolation. **Fix: the probes use the four chain tables that accept an UPDATE** (accounts, execution permissions, decisions, execution requests). Re-run 9/9.

No other failure occurred. Nothing was skipped to make a test pass, and no security check was weakened.

## 5. Real-data observations (read-only, persistent instance)

These are not tests; they are what the instance's own records show, in the directive's format.

| Timestamp (UTC) | Provider | Authentication | Data received | Records | Freshness | Validation |
|---|---|---|---|---|---|---|
| 2026-11-19 05:04:46 (last test) | Kite (feed owner) | AUTHENTICATED then; **EXPIRED** since 2026-11-20 00:30 | index bars, last price, instrument reference, quotes, option quotes, chain | feed files: 92 209 B OHLC, 1 067 799 B instrument reference, 49 568 B quotes, 63 695 B option quotes, 8 026 B chain | written 19 Nov 06:41 / 09:32 UTC: **six days old** | 13 hub quote checks, all STALE (last 20 Nov 17:43 UTC) |
| 2026-11-21 22:05 | Telegram (TDLib, SIGNAL channel, history import) | READY | 31 messages (message times 16–20 Nov) | 31 | historical by design | parsed: 1 signal, 11 option claims; all stopped by validation |
| 2026-11-22 03:05–05:31 | Telegram (TDLib, two NEWS channels, live) | READY | 7 messages | 7 evidence rows | live at capture; client stopped 22 Nov 21:19 | UNVERIFIED by design; no event type or entity |
| 2026-11-20 21:12:35 | OpenRouter (owner) | key check passed | none (no completion) | 0 AI runs | n/a | n/a |
| 2026-11-21 20:27 / 20:37 | News feeds (2 connections) | readable | test reads only | **0 ledger rows** | — | see the integration matrix, finding 2 |

## 6. Not run, and why

| Not run | Why |
|---|---|
| `verify-db` against the persistent database | it issues refused write probes inside rolled-back transactions; this mission was limited to SELECTs. Last result: 58 PASS at the 19:53 UTC deploy |
| Real-stack browser journeys (`frontend/e2e-real/*`) | need a throwaway verification instance (`TWINS_LOCAL_INSTANCE=verify…`); last run 25 Nov: 6/6 + 4/4. Not needed for this mission's changes, which have no backend route change |
| Full stub browser suite (~35 min) | only the hub changed in the browser; the two hub spec files (18 tests) were run twice |
| Marketplace sandbox suites | the pinned image is absent and D20 is open (unchanged) |
| Any real provider call | not authorised in this mission |

## 7. Post-deploy verification on :3180 (25 Nov 23:45 UTC, owner-approved deploy of the dependency map)

| Check | Result |
|---|---|
| Backup checksum / restore-check | OK / live = restored (86 migrations, 3 accounts, 805 audit events, 16 connections, 7 of 7 credentials open) |
| Pending migrations before | none (86 of 86) |
| API health | ok, paper, `liveTradingEnabled:false` |
| Private API routes without a session | 401 (`/integrations/readiness`, `/admin/traders`, `/auth/me`, `/decisions`) |
| API process start vs `readiness.ts` change | 23:45:19 vs 22:49:22 UTC: the served code includes the map |
| `verify-db` | **58 PASS, 0 FAIL** |
| Logs | API 0 errors; web app ready |
| Data | 1 live session, 3 users, 53 Telegram messages: unchanged |
| Capture client | reported to the new API at 23:45:43 UTC: READY, 3 channels, no error |

Not verified: the panel in a signed-in browser on :3180 (I did not sign in as the owner). It is browser-tested on the stub harness (18/18).

## 8. Telegram egress proxy fix (25–26 Nov 2026; live since 23:54:44 UTC)

| Run | Result |
|---|---|
| Reproduction against the unfixed proxy (loopback stand-in for Telegram, 17 s silence, real `create_connection`) | client saw end-of-stream after **15.0 s** |
| Same reproduction after the fix | data delivered after 17.0 s |
| `infrastructure/local/test_telegram_egress_proxy.py` | **7/7** (2 new: quiet connection survives the connect timeout; idle timeout still ends a dead connection) |
| Negative control: the new tests against a copy without the fix | **fails** (`b'' != b'after-silence'`), as it must |
| `tests/unit/telegram` (includes the proxy suite) | 101/101 |
| `tests/unit/tools/telegramCapture.test.ts` + `tests/unit/safety` | 260/260 |
| Python capture suite (`services/telegram-capture/tests`) | 125/125 |
| **Live, after the owner-approved egress restart (23:54:44 UTC)** | one reconnect (the restart itself), then none in 2+ minutes (was every ~15.6 s); capture READY, 3 channels, no error; outbox 54/54 completed; no delivery retries |

## 9. Final End-to-End Completion Mission (26 Nov 2026, 00:00–00:47 UTC; repository only)

**Synthetic tests** (throwaway tmpfs PostgreSQL 16 on 127.0.0.1:55493 and Redis on :56493, recreated fresh for the final integration run; `TWINS_CI=1`, `LIVE_TRADING=false`):

| Suite | Result | Notes |
|---|---|---|
| Root unit | **5 335 / 5 335**, 365 files | +33 tests this mission |
| Frontend unit | **786 / 786**, 92 files | frontend code unchanged this mission |
| Integration, full suite, fresh 86-migration database | **1 906 passed, 0 failed, 57 skipped**, 175 files (625.7 s) | the same 57 skips as before (marketplace image absent, crash suites needing Redis on 16379, env-guard) |
| Audit chain verification after it | **PASS, 32 / 32 chains** | |
| Typecheck (`tsc -b`, whole repository) | **clean** | |
| Lint on every changed file | **0 errors** | warnings only on existing lines |
| Browser | hub specs 18/18 (25 Nov, unchanged since) | no browser-visible change this mission |

**New tests this mission:** parser v4 (7), signal market-refresh switch (4), regime provider (5), news relevance (5 unit + 1 integration), Kite portfolio reads + repository guard (4), Kite dump importer (5), ten-trader extension (6 more: ownership, Access Codes, sessions, admin door, known gap G-19 as `it.fails`), refresh-off integration (1). **Changed expectations:** parser-version pins (v3 → v4) in 5 tests; the runtime harness and the network-guard test now opt in to the market refresh explicitly (it is off by default).

**Failures met on the way, with their cause** (none weakened a check):
1. Root unit, 1 of 5 328: `optionsPreview.test.ts` expected "telegram-regex-v3" in the preview text: a missed version pin. Updated.
2. Integration, 3 of 1 962: `historical/import` (second v3 pin), `optionsClaimsPersistence` (expected a Yahoo attempt the new default no longer makes: now opts in, plus a new test that the default attempts nothing), `runtime/e2ePipeline` (its synthetic market provider is reached through the refresh: the harness now opts in). Re-run 36 / 36, then the full suite above.
3. Ten-trader: `twins_create_user` creates only the first administrator (by design): administrators are now created through the privilege door as other tests do; trader 1's sessions had been ended by the revocation test, so the session check uses live traders.

**Real-data observations** (read-only, :3180; not tests): see `FINAL_LIVE_STATE_REPORT.md`. Proxy soak after the fix: **1 reconnect in 33 minutes** (the restart itself) versus one every ~15.6 s before; 0 delivery retries.

**Offline replay on real data** (not a test; no database): the production scanner over the real 19 Nov Kite bars: 329 slots, 48 candidates (`FINAL_OPPORTUNITY_ENGINE_REPORT.md` §3).

**Files changed this mission (for review or rollback):** `packages/signals/src/extract.ts`, `packages/signals/src/ingestSignal.ts`, `packages/signals/src/options/{providerSnapshot,kiteImport,index}.ts`, `services/worker/src/{index,marketRefresh}.ts`, `packages/agents/src/regime/{ohlcRegimeProvider,index}.ts`, `packages/entities/src/{newsRelevance,events,index}.ts`, `apps/api/src/integrations/{brokerAccount,readiness}.ts`, `scripts/options-import-kite.ts`, `package.json` (one script line), tests listed above, `tests/fixtures/options/kite-instruments.TEST-FIXTURE.csv`.
