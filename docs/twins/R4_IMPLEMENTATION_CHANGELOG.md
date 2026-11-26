# R4 implementation changelog

## Repository and safety

- **Branch and status.** Branch `feat/master-build`, HEAD `ef028ec`. **Nothing committed, pushed, merged or deployed.**
- **Pre-R4 baseline** (recorded first, in the scratchpad `r4/`): 598 status entries, 64 migrations (0000–0063), the full tracked patch and an archive of every untracked file. The R4 file list below was produced by rebuilding that baseline tree and comparing every path byte for byte.
- **Not touched.** Protected paths (`.vscode/`, `TWINS_MASTER_SPEC.md`, `TWINS_Planning_Pack/`, `docs/audit-2026-11/`) and `/Users/sara/twins-frontend`. No compose file, environment example, frontend hosting or infrastructure file was changed. R3's `infrastructure/staging/app-role.sql` and `system-role.sql` are byte-identical to the baseline.
- **No external contact.** No staging or production contact; no provider API call; no paid call; no new dependency, image or download. The only network reads were public documentation pages (`R4_OFFICIAL_DOCUMENTATION_REGISTER.md`).
- **Trading.** No trading, sizing, risk, approval or execution behaviour changed. PAPER only; `liveTradingEnabled` stays false.
- **Housekeeping.** One process was stopped: an orphaned mock API left by an earlier stage of this same session (PID 42716, started 2026-11-08 from this session's scratchpad, script already deleted, listening on 127.0.0.1:4999, used by nothing in the repository). No container was stopped.

## 1. New files (36: 21 code, fixture and test files and 15 documents)

| Area | Files |
|---|---|
| Migration | `packages/database/drizzle/0064_market_data_checks.sql` |
| Canonical market data (shared, pure) | `packages/shared/src/marketdata/{decimal,observation,series,reconcile,instruments,index}.ts` |
| Bounded response reading | `packages/shared/src/http/boundedBody.ts` |
| Store | `packages/database/src/stores/marketDataStore.ts` |
| Upstox adapter | `apps/api/src/integrations/adapters/upstox.ts` |
| Provider readiness | `apps/api/src/integrations/readiness.ts` |
| Gate B runner | `scripts/ops/provider-verify.ts` |
| Frontend | `frontend/src/components/integrations/ProviderReadiness.tsx` |
| Tests | `tests/unit/marketdata/r4CanonicalContract.test.ts`, `tests/unit/integrations/r4Adapters.test.ts`, `tests/unit/integrations/r4ReadinessAndVerify.test.ts`, `tests/integration/integrations/r4MarketDataChecks.test.ts`, `tests/integration/database/migrationUpgrade0064.test.ts`, `frontend/src/components/integrations/ProviderReadiness.test.tsx`, `frontend/e2e/r4IntegrationHub.spec.ts` |
| e2e fixture | `frontend/e2e/fixtures/r4.sample.json` (captured from the real service; synthetic provider values) |
| Documents | `docs/twins/R4_*.md` (15) |

## 2. Changed files (35)

| File | Change |
|---|---|
| `apps/api/src/integrations/contract.ts` | Optional enum-only `evidence` on test results (`EVIDENCE_KEYS`, `cleanEvidence`); the `MarketDataCapable` capability (`observe`) |
| `apps/api/src/integrations/service.ts` | Evidence recorded on TEST_PASSED events; `checkMarketData` (read-only, own connections, two different providers, refusals before any call, append-only record + events + audit); `marketDataChecks`; `readiness` |
| `apps/api/src/integrationsApi.ts` | `GET /integrations/readiness`; `GET` and `POST /integrations/market-data/checks` |
| `apps/api/src/index.ts` | Upstox adapter registered in the catalogue |
| `apps/api/src/integrations/adapters/kite.ts` | `observe` (canonical quote); test evidence (plan, quote-timestamp kind) |
| `apps/api/src/integrations/adapters/dhan.ts` | **Fix:** `tokenValidity` parsed strictly as IST (`parseDhanValidity`); `dataPlan` evidence; fail-closed freshness kept |
| `apps/api/src/integrations/adapters/aiProviders.ts` | **Fix:** OpenRouter's test calls `GET /api/v1/key` (`keyCheck`); bounded reading |
| `apps/api/src/integrations/adapters/{http,fred,apify,telegramBot}.ts` | Bounded reading while streaming; Apify first back-off 500 ms (documented) |
| `packages/shared/src/index.ts`, `packages/database/src/stores/index.ts` | Exports |
| `packages/database/drizzle/meta/_journal.json` | Entry 64 |
| `packages/api-contracts/src/catalogue.ts` | Three private routes |
| `frontend/src/bff/schemas.integrations.ts` | Strict relay schemas (readiness, canonical observation, checks), the check body, test evidence; credential bound 512 → 2048 (the longest manifest field) |
| `frontend/src/bff/allowlist.ts` | Write allow-list + `integrations.marketDataCheck` |
| `frontend/src/api/integrationHooks.ts`, `integrationTypes.ts` | Readiness and verification hooks and types; two refusal texts |
| `frontend/src/components/integrations/IntegrationHubScreen.tsx` | The two new sections; the test message distinguishes "not measured" from "no data" |
| `frontend/e2e/stubBackend.mjs` | R4 routes over the captured fixture; three e2e users |
| Pins, each extended and none loosened | `tests/unit/api-contracts/catalogueParity.test.ts` (private 71 → 74), `requestRules.test.ts` (values for the new body), `tests/support/contractHarness.ts` (stubs for the three service methods; also a pre-existing unused-parameter lint error renamed `_o`), `tests/unit/ingestion/intakeOutbox.test.ts` and `tests/unit/rehearsal/targetConfig.test.ts` (64 → 65 migrations), `tests/integration/database/migrationUpgrade0057/58/59/63.test.ts` (chain length), `tests/unit/integrations/aiProviders.test.ts` (it pinned the OpenRouter defect; now asserts the `/key` call), `tests/integration/auth/aiGovernance.test.ts` and `integrationExperts.test.ts` (their fake OpenRouter answered every GET with the model list; it now also answers the documented `/api/v1/key`, found by the first full integration run), `frontend/src/bff/allowlist.test.ts` (+2 relayed reads, +1 write), `frontend/src/bff/integrations.relay.test.ts` (the over-bound secret is now 2049 characters) |

## 3. Migration

**0064_market_data_checks.** Forward-only.

- **What it creates:** one new, empty table, one index, one append-only trigger (reusing `twins_integration_guard`), ENABLE + FORCE RLS and one owner-only policy. No existing table, function or policy is altered.
- **Lock and downtime:** only the catalogue locks of CREATE TABLE, CREATE INDEX on the empty table and CREATE POLICY. Safe online.
- **Measured:** 0063 → 0064 on a populated scratch database took **24–46 ms** over three runs (migrator run including connect).
- **Tested:**
  - fresh install: all 65 migrations on a brand-new database in the full run;
  - upgrade: existing integration rows byte-identical; the role scripts re-run cleanly; the runtime role gets SELECT, INSERT only.

## 4. New provider adapter

Upstox (read-only): profile, full quote, v3 candles, instrument-master parsing. See `R4_UPSTOX_INTEGRATION.md`.

## 5. Dependencies

None added.

## 6. Environment variables

The application has no new variables. Only the verification runner reads these, and only in the owner's own shell:
- `TWINS_VERIFY_KITE_ACCESS_TOKEN` (with the existing `TWINS_KITE_API_KEY` and `TWINS_KITE_PLAN`);
- `TWINS_VERIFY_UPSTOX_ACCESS_TOKEN`;
- `TWINS_VERIFY_DHAN_CLIENT_ID`, `TWINS_VERIFY_DHAN_ACCESS_TOKEN`;
- `TWINS_VERIFY_FRED_API_KEY`, `TWINS_VERIFY_FRED_SERIES`;
- `TWINS_VERIFY_TELEGRAM_BOT_TOKEN`;
- `TWINS_VERIFY_APIFY_TOKEN`;
- `TWINS_VERIFY_OPENAI_API_KEY`, `TWINS_VERIFY_ANTHROPIC_API_KEY`, `TWINS_VERIFY_OPENROUTER_API_KEY`.

## 7. Database role changes

None. See `R4_SECURITY_AND_COST_CONTROL.md` §2.
