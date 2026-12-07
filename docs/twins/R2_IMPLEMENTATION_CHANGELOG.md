# R2 implementation changelog

**Working tree:** 485 status entries at the R2 baseline, 513 after (28 new entries). No commit was made.

**Untouched:** the protected paths (`.vscode/`, `TWINS_MASTER_SPEC.md`, `TWINS_Planning_Pack/`, `docs/audit-2026-11/`) and `/Users/sara/twins-frontend`.

**Constraints observed:**
- No historical migration was edited.
- No risk, sizing, capital-allocation or approval logic was changed.
- PAPER only.

## Database

| File | Change |
|---|---|
| `packages/database/drizzle/0058_tenant_list_indexes.sql` | **New.** 4 indexes, with an INVALID-index guard and full header (reason, preconditions, locking, low-lock path, recovery) |
| `packages/database/drizzle/0059_tenant_scaling_indexes.sql` | **New.** 2 indexes, same structure |
| `packages/database/drizzle/meta/_journal.json` | Entries 58 and 59 |
| `packages/database/src/schema/tradeExecution.ts`, `userDecisions.ts`, `accounts.ts` | Declare the 0058 and 0059 indexes on the tables that have a drizzle schema |
| `packages/database/src/stores/keyset.ts` | **New.** Cursor wire form (`<kind>1.<µs>.<uuid>`, strict decode, list-bound), integer-only timestamp conversion, `pageOf` |
| `packages/database/src/stores/executionStore.ts` | **New** `pagePaperOrders`, `pagePaperPositions` (oldest or newest first), and the generators `eachPaperOrder` / `eachPaperPosition`. The old list functions are unchanged. |
| `packages/database/src/stores/decisionStore.ts` | **New** `pageDecisions`. `listDecisions` is unchanged. |
| `packages/database/src/stores/newsSourceStore.ts` | Usage aggregate: the month bound is repeated in WHERE (identical result) |
| `packages/database/src/stores/index.ts` | Exports `keyset` |

## Execution (background cycles)

| File | Change |
|---|---|
| `packages/execution/src/monitor.ts` | **R2-D01:** OPEN positions and working orders are iterated completely, in keyset pages; the first 200 are no longer the whole set. **R2-D02:** four position look-ups use the exact `getPaperPosition` / `getPositionForDecision` instead of scanning the oldest 500. The per-position logic is unchanged. |

## API and contracts

| File | Change |
|---|---|
| `apps/api/src/userApi.ts` | `cursor` on `/decisions`, `/execution/orders` and `/execution/positions` (strict; an invalid one is 422 VALIDATION). `nextCursor` in each response. `cursorOf()` helper. |
| `apps/api/src/userOps.ts` | **New** `decisionsPage`. `orders` and `positions` return pages and are **newest first (R2-D03)**. Marks are read once per instrument per request. |
| `packages/api-contracts/src/catalogue.ts` | `cursor` added to the three entries' optional query |
| `packages/api-contracts/src/wire.ts` | `nextCursor?: string \| null` on `DecisionsResponse`, `OrdersResponse` and `PositionsResponse` |

## Frontend (no redesign)

| File | Change |
|---|---|
| `frontend/src/bff/allowlist.ts` | `cursor` accepted only in its list's exact form |
| `frontend/src/bff/schemas.control.ts`, `schemas.decisions.ts`, `schemas.ts` | `nextCursor` (list-bound pattern, nullable, optional) |
| `frontend/src/api/controlHooks.ts` | **New** `usePaperOrderPages` / `usePaperPositionPages` (`useInfiniteQuery`). Header comment corrected. |
| `frontend/src/components/control/PaperTradingScreen.tsx` | Scope text says "latest first, up to 200 at a time; no total". Adds the "Show older …" button and "All … are loaded". The pre-R2-backend warning is kept. |

## Tests

| File | Kind | Count |
|---|---|---|
| `tests/integration/database/r2TenancySweep.test.ts` | **New.** Real PostgreSQL, real API and system roles, 41 owner tables | 25 |
| `tests/integration/database/r2Pagination.test.ts` | **New.** Keyset pages under the session-token path, ownership per page, concurrency | 15 |
| `tests/integration/trading/r2MonitorPaging.test.ts` | **New.** R2-D01/R2-D02 reproduction, failing before the fix | 3 |
| `tests/integration/database/migrationUpgrade0058.test.ts` | **New.** Upgrade with data, pre-built index, invalid guard, locking | 4 |
| `tests/integration/database/migrationUpgrade0059.test.ts` | **New.** Upgrade with data, pre-built index, invalid guard | 3 |
| `tests/unit/database/keysetCursor.test.ts` | **New.** Cursor format, hostile values, route 422 | 5 |
| `tests/unit/security/legacyBoundary.test.ts` | **New.** Operator book behind the service key | 5 |
| `frontend/src/bff/pagination.relay.test.ts` | **New.** Relay of `cursor` / `nextCursor` | 6 |
| `frontend/src/components/control/paperPaging.test.tsx` | **New.** UI paging, legacy backend, copy | 3 |
| `tests/support/contractHarness.ts`, `tests/unit/api/userApi.test.ts` | Fake ops return pages (shape change only) | — |
| `tests/unit/trading/fillRecovery.test.ts` | Mock gains `eachPaperOrder`, `eachPaperPosition`, `getPaperPosition`, with the same semantics as the list mocks | — |
| `tests/unit/api-contracts/wireShapes.test.ts`, `tests/integration/api-contracts/paperAndControlShapes.test.ts` | Envelope now includes `nextCursor`. Stronger: the cursor reaches the next older row, and a foreign cursor is refused. `cursor=x` stays refused. | — |
| `tests/unit/rehearsal/targetConfig.test.ts`, `tests/unit/ingestion/intakeOutbox.test.ts`, `tests/integration/database/migrationUpgrade0057.test.ts` | Chain length 58 → 60 | — |

## Documentation

All in `docs/twins/`:
- `R2_TENANCY_AUDIT.md`
- `R2_TABLE_OWNERSHIP_MATRIX.md`
- `R2_LEGACY_PIPELINE_REMEDIATION.md`
- `R2_RLS_AND_PRIVILEGE_VERIFICATION.md`
- `R2_DATABASE_PERFORMANCE.md`
- `R2_MIGRATION_AND_COMPATIBILITY.md`
- `R2_TEST_RESULTS.md`
- this file

## Not changed, by decision

D-R2-1 … D-R2-4 (`R2_TENANCY_AUDIT.md` §3): legacy retirement or role split, `counterfactual_reviews`, `backtests`, and the login look-up door.
