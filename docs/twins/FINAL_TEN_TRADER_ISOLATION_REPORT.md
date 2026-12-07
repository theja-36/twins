# TWINS ten-trader isolation report (26 November 2026)

*Deliverable 10. Test: `tests/integration/database/tenTraderIsolation.test.ts` (15 tests), on a fresh 86-migration PostgreSQL 16 database (tmpfs, throwaway), under the REAL API role built from `infrastructure/staging/app-role.sql` (NOSUPERUSER, NOBYPASSRLS) and bound exactly as the API binds (`twins_bind_session(token)`). Synthetic data only. The persistent instance has 2 administrators and 1 trader; nothing there was touched.*

## 1. Setup

- **Two administrators** (A and B), each with an Admin ID from the database's own generator.
- **Ten traders**: five owned by A, five by B, each with a Trader ID, a paper account, a **different capital profile** (100 000 … 1 000 000) and a **different risk policy** (max concurrent positions 5 … 14, daily loss limit 2 000 … 20 000), and each running the real paper chain to a closed trade (scan → research package (declared fixture) → evaluation → decision → approval → paper fill → partial exit → stop → close).

## 2. What is proven

| Property | Result |
|---|---|
| The role is the real runtime role and every chain table forces row-level security | pass |
| Ten tokens bind ten distinct identities | pass |
| Each trader reads exactly their own capital and their own policy (ten different values) | pass |
| Reads, all 90 ordered pairs, 12 chain tables (accounts, capital profiles, risk policies, execution permissions, decisions, approvals, execution requests, paper orders, fills, positions, position events, trade outcomes): own rows visible, none of the nine others'; another trader's decision and position not fetchable even by id | pass |
| Writes, all 90 pairs: UPDATE / DELETE aimed at another trader changes 0 rows; INSERT under another trader's id refused | pass |
| Controls: outside row-level security every table holds all ten traders' rows, and each probe UPDATE is valid SQL that changes rows (so the zeros are isolation, not absent data). The control found that append-only tables refuse UPDATE for everyone, and the write probes were moved to updatable tables | pass |
| An administrator's session reads no trader's trading rows; an unbound session reads nothing | pass |
| Suspension: a deactivated trader's token stops binding; the other nine are unaffected | pass |
| A revoked or expired session never binds | pass |
| **Administrator ownership**: each administrator manages exactly their own five traders, never the other's | pass |
| **Access Codes**: another administrator cannot rotate or revoke a trader's code; rotating ONE trader's code ends that trader's sessions only (nine still bind); a revocation does the same; revoking a never-issued code is `NO_CODE` and touches nothing | pass |
| A trader cannot use the administrator's Access Code door on another trader | pass |
| Other users' sessions are not readable by a trader | pass |
| **KNOWN GAP G-19: the audit trail** | **fails the secure expectation** (written as `it.fails`): a trader bound through the API role can read every `audit_events` row (567 in the test). The table has no row-level security and the runtime roles hold SELECT; this was already listed in `R2_TABLE_OWNERSHIP_MATRIX.md` (MEDIUM). Only the API keeps the audit trail administrator-only (`/admin/audit`). The test flips to a failure the day row-level security lands |

## 3. What is not proven here

- The same properties through the HTTP API for ten users at once (the API's per-route authorisation is covered for every route by `tests/unit/security/hostileApi.test.ts` and for two traders by `r2TenancySweep`).
- Concurrency under ten simultaneous traders (a load test exists for the API: `tests/integration/perf`; not re-run here).
- The real instance with ten traders (it has one trader, with no Access Code yet).

## 4. Recommended fix for G-19 (needs your approval)

A migration enabling and forcing row-level security on `audit_events` with a policy "actor is the bound user, or the bound user is an active administrator", for SELECT only: several writers append audit rows directly as the runtime role (for example `apps/api/src/news/sourceService.ts`), so INSERT must stay open to them, and the hash-chain triggers must still see the chain head. It needs a rehearsal on a restored copy of the live data and the usual deploy procedure. Not written in this mission because a mistake there could break the audit chain.
