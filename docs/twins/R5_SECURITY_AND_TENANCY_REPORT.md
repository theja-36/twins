# R5 security and tenancy report

> **Superseded in part (2026-11-16).** The R5 scope-completion pass built what this report lists as missing. The current status, evidence and remaining blockers are in `R5_FINAL_CLOSURE_REPORT.md`; where the two differ, that report is correct. The description of what existed before R5 is unchanged.

**Result:** ten new tables, all owner-scoped with FORCE row-level security. No role, door, SECURITY DEFINER function or role-script change. The legacy backtest tables stay closed. Verified on real PostgreSQL with roles built from the role scripts.

## 1. Ownership model

| Data | Owner | Who reads | Who writes |
|---|---|---|---|
| Private dataset and its bars | the user | the user | the user (insert only; immutable) |
| Platform dataset and its bars | the platform | every signed-in trader | **no runtime role**; the database owner only |
| Strategy, versions, history | the user | the user | the user; versions and history are immutable |
| Configuration, run, trades, statistics, validation report | the user | the user | the user queues; the worker, bound to that user, records results |

A user's private data is never another user's input: a configuration can name only a dataset its owner can see, enforced by the insert policy, not only by the service.

## 2. Verified on real PostgreSQL

| Check | Result |
|---|---|
| FORCE row-level security on all ten tables | pass |
| Append-only tables refuse UPDATE and DELETE for every role, including the database owner | pass |
| A finished run cannot change; a run cannot change owner or configuration; nothing can be deleted | pass |
| Runtime grants are exactly the generic rule: SELECT, INSERT (plus UPDATE on the two lifecycle tables); no DELETE or TRUNCATE | pass, for the API role and the worker role |
| No door role (`twins_telegram_door`, `twins_usage_reader`, `twins_ops_door`, `twins_marketplace_door`, `twins_budget_door`) can read any quant table | pass |
| Another user: empty lists, null details, no bars, NOT_FOUND on every reference; zero rows by SQL on every table | pass |
| Another user's own configuration naming someone's private dataset | refused by row-level security |
| Platform dataset: readable and usable by both users; a run on it stays its owner's | pass |
| Platform dataset or bars written by the API role or the worker role | refused by row-level security |
| Legacy `backtests`, `backtest_results`: no privilege for API, worker, auth or platform roles | pass |
| The R2 tenancy sweep over every FORCE-RLS table, with the new tables | pass. Five non-canonical policies and one foreign key are recorded there as reviewed exceptions, each with its reason (datasets can be PLATFORM; a configuration may name a platform dataset, never another user's private one) |

## 3. API and BFF

| Control | State |
|---|---|
| Authentication | session bearer, as every private route |
| Permissions | `quant:read`, `quant:write`: private permissions, held by a trader, **not by an administrator** (404 on every route) |
| Identity | from the verified session only; a body naming a user is refused |
| Strict bodies | unknown keys refused at the BFF and again at the API |
| Body size | BFF default 4 096 characters; three Quant Lab routes have their own limits (dataset import 12 MB, run 40 000, strategy version 12 000), each with a strict schema; an oversized body is refused before it is read in full |
| CSRF and same-origin on writes | unchanged, applies to the six new writes |
| Type confusion | an id must be a string before it is pattern-checked (a hostile object found by the existing hostile-input suite was fixed) |
| Rate limiting | the existing per-client write limit |

## 4. Job isolation and resource limits

- A backtest runs only in the worker, never inside a request.
- Bounded: runs per cycle, open runs per user, bars × parameter sets per run, bars per user.
- Leased: a dead worker's run is retried after the lease and failed after three starts.
- Results are stored atomically; a failed or cancelled run stores no trades or statistics.
- The cycle is off unless `TWINS_QUANT_BACKTESTS_ENABLED=true`.

## 5. Isolation from execution

No R5 module imports or writes to the decision, risk, approval, order, fill or position code or tables. There is no broker adapter and no order path. `liveTradingEnabled` stays false.

## 6. Licensing and export

- A dataset carries its provider and licence note, shown wherever it is used.
- There is no export route: research data leaves only as the screens show it.
- R5 does not fetch data from any provider. Importing licensed data is the user's act with their own file.

## 7. Findings fixed during the stage

1. **A validation line was commented out by an edit** in the BFF write handler; the existing relay tests failed at once and it was corrected before any run that counts.
2. **A hostile body could reach a regular expression with an object** on the run-creation route (500 instead of 422); found by the existing hostile-input suite and fixed.
3. **Unimplemented tables were removed from the migration**, so no unused, grantable schema ships.

## 8. Residual risks

- **Retention.** Research rows are never deleted. With the quotas this is bounded (2 000 000 bars per user), but there is no purge or archive path.
- **Dataset licence is a statement.** The system records the licence note; it cannot verify the user's right to the data.
- **A PLATFORM dataset needs an owner-run load.** No tool exists yet; it must not become a runtime privilege.
- **The worker role can read and write every user's research** when bound to that user, like every other worker cycle.
