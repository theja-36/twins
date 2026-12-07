# Multi-trader security report (26 November 2026)

*Deliverable 8, owner directive of 26 Nov 2026, sections 14 and 15. The ten-trader proof from 26 Nov is in [FINAL_TEN_TRADER_ISOLATION_REPORT.md](FINAL_TEN_TRADER_ISOLATION_REPORT.md). This report gathers the controls and adds this mission's new inbox surface. Every test used **synthetic data** on a throwaway database. No real account was used and the persistent database was not touched.*

## 1. Per-trader separation

| Requirement | Control | Proof |
|---|---|---|
| Tenant isolation | forced row-level security on every trader table, with owner-only policies `user_id = twins_bound_user_id()`; the database binds the user from the session token (`twins_bind_session`), never from a request field; identity fields in a body are refused (`refuseSpoof`) | ten-trader test: 90 ordered pairs, 12 chain tables |
| Individual authentication | per-trader Access Code (one-time, optional expiry, revocable); sessions per person; lockout | auth tests, ten-trader suspension and revocation |
| Individual broker credentials | each trader's own Kite app, key, secret and daily token, vault-encrypted under owner-only RLS; an administrator never reads them | `brokerAccountIsolation` integration test |
| Individual capital and risk profiles | append-only versions per account; administrator ceilings a trader cannot loosen | ten distinct profiles in the ten-trader test |
| Individual signal assignments | `distribution_events` per (candidate, trader); per-trader decisions | distribution tests |
| Individual portfolio and P&L | paper accounts, orders, fills, positions and outcomes under RLS | ten-trader test |
| **Individual approvals (new surface)** | the inbox tables (0086) under forced RLS; approve/reject only through the trader's own session | **`traderInboxApi.test.ts` (10 tests): API 404 for another trader; under the real API role, a trader cannot read, update or insert another trader's rows; no DELETE; deliveries append-only; unbound sees nothing** |
| Individual audit access | **Phase 2, migration 0087**: row-level security on `audit_events`. A bound trader reads only the rows they acted in; a bound active administrator reads all; the API serves the trail to administrators only | `tests/integration/database/auditTenancy.test.ts` (6) and the ten-trader test's G-19 case (no longer an expected failure), both under the real API role |
| Admin permission controls | D25: administrator-only prefixes; traders get 404 on intelligence and source routes; D28 super-admin for administrator changes; an administrator manages only their own traders | contract tests (route-by-route), browser role specs |

## 2. Cross-tenant attempts across sensitive endpoints

- **Every private route** is exercised by the contract tests for its role boundary:
  - `adminRestrictions`: an administrator is refused trader routes, and the same routes answer a trader;
  - `requestRules`: required keys and unknown keys, on every route;
  - permission parity: each route's permission string equals the catalogue's.
- The inbox adds 7 routes, all covered.
- Ownership is proven against PostgreSQL by:
  - the ten-trader test;
  - `brokerAccountIsolation`;
  - the inbox test;
  - `paperExecutionApi`.

## 3. Known gaps (not fixed in this mission)

| Gap | Severity | Why not fixed here |
|---|---|---|
| G-19 residual: an **unbound** transaction under the API role still reads every audit row; the worker's system processes need this | LOW | Every bound trader transaction is restricted by the database. The API reads the table only on administrator-only routes, and `tests/unit/safety/auditReadSurface.test.ts` pins the reviewed reader files, failing on any new one. **G-19 itself is closed in the repository (0087); it is live only after deploy** |
| Administrators may READ inbox notifications and deliveries (not the link tokens), the same rule as `distribution_events`. | by design | Oversight of delivery. An administrator cannot act on, mark or change an item. |
| No external alert destination (G-13) | MEDIUM (operations) | needs an SMTP relay or webhook credential |
| Off-host backup (G-17) | MEDIUM (data safety) | needs a destination |

## 4. Security and reliability checklist (section 15)

| Item | State |
|---|---|
| Secret management, encryption | vault with versioned keys (`k20261116`); secrets never reach the browser, logs or API answers; approval-link tokens are stored only as hashes |
| Role-based permissions | catalogue-driven, tested for parity |
| Audit integrity | hash-chained audit with anchors; append-only tables refuse UPDATE and DELETE for everyone |
| Rate limits | per-person limits on provider tests and account reads; relay write throttle |
| Input validation | strict schemas at the relay and the API (unknown fields refused) |
| Retries and idempotency | idempotency keys on approval, execution and the inbox; durable intake outbox |
| Queue recovery | outbox reconciler; dead-letter with replay log |
| Health checks and observability | heartbeats, Operations Centre, `verify-db` (58 checks) |
| Backups and restore verification | `backup` + `restore-check` before every deploy (last verified 26 Nov 08:48 UTC) |
| Incident recovery | runbooks; rollback copies of each web build |

## 5. What would be needed to call it proven for ten real traders

1. Ten real trader accounts with Access Codes.
2. G-19 fixed.
3. A signed-in check by each role on :3180.

The code paths are the same ones the synthetic ten-trader test runs.


## 6. Phase 2 update (26 Nov 2026)

| Item | Result |
|---|---|
| **G-19 closed in the repository** (migration 0087) | Row-level security is enabled (not forced) on `audit_events`. The hash-chain trigger now runs as its owner, so a trader-bound write still chains to the true head: proven by a test that checks the next chain index and the previous hash. Positive and negative tests run under the real API role (`auditTenancy.test.ts`); audit chains and the tenancy sweep pass on a fresh 90-migration database |
| Reassignment (0088) | `distribution_reassignments` is under forced RLS. Sender and receiver read their own rows, an administrator reads all, and only the door writes. The door refuses unless the bound user is an active administrator managing **both** traders; another administrator's trader is NOT_FOUND |
| Inbox retry door (0088) | identifiers only; each retry runs in the trader's own bound transaction; reviewed in the tenancy sweep |
| Inbox tables (0086) | composite owner keys `(…, user_id)` between owner tables; canonical owner policies; administrator read is a reviewed exception |
