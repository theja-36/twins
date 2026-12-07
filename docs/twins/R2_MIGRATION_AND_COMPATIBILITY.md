# R2 migrations and compatibility

## 1. New migrations

Both migrations are hand-written, forward-only and additive. They create indexes only: no data, policy, privilege or function changes. No historical migration was edited; 0000–0057 are byte-identical, as `migrationUpgrade0057.test.ts` and `migrationUpgrade0058.test.ts` assert against the recorded hashes.

| Migration | Objects | Reason (measured) |
|---|---|---|
| `0058_tenant_list_indexes.sql` | `paper_positions_user_opened_idx (user_id, opened_at, id)`, `paper_orders_user_created_idx (user_id, created_at, id)`, `user_decisions_user_created_idx (user_id, created_at DESC, id)`, `news_runs_user_started_idx (user_id, started_at)` | The trader lists and the usage aggregate sorted or scanned every row (`R2_DATABASE_PERFORMANCE.md` §2). The same orders are the keyset-cursor orders. |
| `0059_tenant_scaling_indexes.sql` | `accounts_user_created_idx (user_id, created_at, id)`, `integration_test_runs_instance_created_idx (instance_id, created_at DESC)` | Two whole-table scans whose cost grows with other tenants' data (§4 of the performance doc). |

### What each migration file documents in its header

| Item | 0058 | 0059 |
|---|---|---|
| Preconditions | 0057 applied (journal order); no data precondition | 0058 applied; none |
| Locking | Plain `CREATE INDEX` inside drizzle's transaction (`CONCURRENTLY` is not allowed there): a SHARE lock per table, so **reads continue and writes wait**. Verified: during the build a concurrent SELECT succeeds and an INSERT times out with 55P03. Build time 0.41–0.69 s per index at 200k–300k rows. | Same; 94 ms / 127 ms at 102k / 200k rows |
| Low-lock path for large tables | The operator pre-builds the index with `CREATE INDEX CONCURRENTLY IF NOT EXISTS` under the **same name and columns**. The migration then records itself and keeps that index (tested: same OID). | Same |
| Guard | A same-named **INVALID** index, left by a failed concurrent build, makes the migration refuse with a message naming it. Nothing is recorded and nothing is half-applied (tested). | Same guard |
| Backfill / constraints | None | None |
| Recovery | One transaction, so a failure leaves nothing. Reverse with `DROP INDEX CONCURRENTLY` on the names; nothing depends on them. | Same |

The drizzle schema TypeScript declares the three trading-table indexes from 0058 (`tradeExecution.ts`, `userDecisions.ts`) and the accounts index from 0059, for documentation parity. The Stage 10 tables have no drizzle schema.

## 2. How the migrations were tested

| Test | What it proves |
|---|---|
| Fresh database (0000–0059 by the real migrator, then the full integration suite) | The chain applies cleanly. The `stage02` chain check reports the repository's chain exactly. |
| `tests/integration/database/migrationUpgrade0058.test.ts` test 1 | A database built at 0057 **with legacy data** for two traders is upgraded. Data is byte-identical (count + md5 per table); the indexes are valid and ready and serve each owner list in index order with no sort. **The privileges of a runtime role created by the real `app-role.sql` are unchanged.** |
| `migrationUpgrade0058` tests 2, 3, 4 | The pre-built concurrent index is kept; the INVALID index is refused; reads proceed and writes wait during the build. |
| `migrationUpgrade0059.test.ts` | The same upgrade, kept-index and invalid-index cases for 0059 |
| `twins_perf` upgrade (about 1 M rows) | 0058 applied in 1.7 s end to end. Runtime grants md5 identical before and after. Planner uses each index. |
| `tests/unit/rehearsal/targetConfig.test.ts`, `tests/unit/ingestion/intakeOutbox.test.ts`, `migrationUpgrade0057.test.ts` | The chain length went from 58 to 60 entries. These tests count the chain and were updated (each migration added before did the same); every assertion is otherwise unchanged. |

**Runtime-role permissions after migrating:** neither migration touches grants. The R2 sweep rebuilds both runtime roles from the real scripts **after** migrating and runs every isolation check under them.

## 3. API contract changes (session routes)

All changes are additive, except the documented ordering fix (R2-D03).

| Route | Change | Compatibility |
|---|---|---|
| `GET /decisions` | **New optional query `cursor`.** The response gains `nextCursor: string \| null`. | Without `cursor` the query and its order (`created_at DESC, id`) are unchanged. |
| `GET /execution/orders`, `GET /execution/positions` | **New optional `cursor`; `nextCursor` in the response. The order is now newest first** (`created_at` / `opened_at` DESC, `id` DESC). | **Behaviour change (R2-D03):** the routes returned the **oldest** 200 rows while every consumer said "latest": the browser contract (`controlHooks.ts`), the screens' own text, and `docs/frontend/stage09-4-control-review.md` ("Latest N"). The new order makes all of those true. The response shape is unchanged; a client that ignores `nextCursor` gets the latest page, which is what it already claimed to show. |
| All three | An invalid or foreign cursor yields `422 VALIDATION` (`invalid: cursor`), like every invalid parameter. It is never silently treated as "first page". | — |

### Cursor format

`<kind>1.<epoch microseconds>.<uuid>`, at most 58 characters, where the kind is `p` (positions), `o` (orders) or `d` (decisions). The format is **opaque but not secret**:
- It binds to its list: a positions cursor is refused by the orders route.
- It carries no ownership. Every page still filters on the bound user under RLS, so a copied cursor only positions the caller inside the caller's own rows (tested).
- The timestamp is integer microseconds, converted back in SQL with integer arithmetic only.

### Catalogue, wire types and OpenAPI

- `packages/api-contracts/src/catalogue.ts`: `cursor` is added to the three entries' optional query keys.
- `wire.ts`: `nextCursor?: string | null` is added to `DecisionsResponse`, `OrdersResponse` and `PositionsResponse`. It is optional, so a backend older than R2 still type-checks.
- `wireShapes.test.ts` asserts the exact key sets.

### Store layer

- **New:** `pagePaperPositions`, `pagePaperOrders`, `pageDecisions`, `eachPaperPosition`, `eachPaperOrder`, and `stores/keyset.ts` (cursor encode/decode, `tsOf` / `usOf`, `pageOf`).
- **Unchanged and still used** by the other cycles: `listPaperPositions`, `listPaperOrders`, `listDecisions`.
- The page functions take `newestFirst` (the API) or default to oldest-first (the cycles).

## 4. BFF and frontend changes (no redesign)

| Layer | Change |
|---|---|
| BFF query allow-list (`frontend/src/bff/allowlist.ts`) | `cursor` passes only in **its own list's exact form**, so a malformed or foreign cursor is refused at the BFF and never reaches the backend. The existing "`cursor=x` is refused" assertion in `control.relay.test.ts` holds unchanged. |
| BFF response schemas (`schemas.control.ts`, `schemas.decisions.ts`, `schemas.ts`) | `nextCursor` is relayed only in its list's exact form, nullable and optional. A pre-R2 response without it still validates. A foreign or malformed one yields 502 (tested). |
| Hooks (`frontend/src/api/controlHooks.ts`) | New `usePaperOrderPages` and `usePaperPositionPages` (`useInfiniteQuery`). They follow `nextCursor` only when the reader asks. Their query keys extend the list keys, so every existing invalidation also refreshes them. The other screens' hooks are unchanged. |
| Paper Trading screen | The scope text now says "latest first, up to 200 at a time; no total". A **"Show older positions / simulated orders"** button appears when the API reports a next page; "All … are loaded" appears when it reports none. Against a pre-R2 backend (no `nextCursor` field) the old honest warning ("the limit of 200 was reached …") is kept. |
| Decision Detail, Alerts | Unchanged code. Their existing text ("latest positions"; "an older position could be missing") is now **accurate**, because the API returns the latest rows. |

## 5. Compatibility matrix

| Combination | Behaviour |
|---|---|
| New API + new frontend | Latest first; older rows reachable page by page |
| New API + pre-R2 frontend | The latest 200, which is what that frontend's text always claimed. `nextCursor` is stripped by the old strict schema. Nothing breaks. |
| Pre-R2 API + new frontend | No `nextCursor` field, so the legacy warning shows and no button appears (unit-tested) |
| Worker / scheduler | Unchanged order (oldest first) for the cycles; complete coverage instead of the first 200 / 500 |

## 6. Rollback

- **Code:** revert the R2 files; no data depends on them.
- **Database:** the indexes can stay; they are harmless to the old code. If removal is wanted, `DROP INDEX CONCURRENTLY` on the six names, then delete the two journal rows only in a database that will be re-migrated (drizzle records by hash). Never edit or remove a migration that staging or production has recorded.
