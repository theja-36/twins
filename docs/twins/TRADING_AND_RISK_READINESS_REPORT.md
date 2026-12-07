# TWINS trading and risk readiness report

*2 Dec 2026. Evidence: `audit/AUDIT_TRADING_RISK.md` (Phase B), `PHASEC_TRADING_RISK.md` and `STEP45_STOP_ENTRY.md` (fixes), coordinator's full regression on a fresh PostgreSQL (2113 integration tests passed, crash suite 20 passed). Paper only; live trading is locked in code.*

## Live facts (2 Dec)

0 risk policies, 0 sizing terms, 0 fee schedules, 0 emergency/management policies, 0 decisions, 0 paper orders, 0 fills, 0 positions. No market data since 19 Nov. Pipeline switch `on`; one trader has a paper auto-execution rule (strength >= 85, max 5/day). Kill switch off. **The live system cannot size or place a paper trade today** (fails closed on missing terms, policy and fresh prices).

## Safety defects found in Phase B and their state

| ID | Defect | Severity | State (repository) | Evidence |
|---|---|---|---|---|
| TR-08 | MARKET entry had no price bound: could fill far above the plan ("chase: never" not enforced) | CRITICAL | **fixed**: request refused and fills wait unless the observed price is within the planned entry and beyond the stop | `phaseCGuards` (PG), `stopEntryEngine` |
| TR-09 / RK-21 | size and "maximum loss at stop" computed at the midpoint of the entry range: actual loss up to ~33% above the approved figure | HIGH | **fixed**: sized at the worst permitted entry; card shows the range and the sizing entry | `phaseCRiskBounds` (hand-worked numbers) |
| TR-13 | kill switch and trader halts held only stop entries; LIMIT/MARKET entries still filled | HIGH | **fixed**: every resting entry and partial remainder is held; exits never held; unreadable safety state = hold (fail-closed) | `phaseCGuards`, `stopEntryEngine` (old pin flipped), crash suite |
| TR-16 | exit orders expired after 30 min and were never re-raised | HIGH | **fixed**: TTL applies to entries only; an expired/cancelled/rejected exit key is re-raised | `phaseCGuards` (exit survives 200 min, re-raised key) |
| TR-17 | monitor exits skipped the exclusive-exit capacity check | MEDIUM | **fixed**: waits with an alert when another exit is pending | `phaseCGuards` |
| RK-14 | administrator's per-trader ceilings applied only when the trader saved a policy | MEDIUM | **fixed**: applied at every evaluation (tighten only); fails closed if unreadable | `phaseCGuards` |
| TR-11 | stop-entry orders unproven on PostgreSQL; CHECK accepted NULL prices | HIGH | **fixed and proven**: migration test 5/5, STOP entry end to end | `migrationUpgrade0103`, `phaseCGuards` |
| TR-27 | resting entries could fill after the entry window | MEDIUM | **fixed**: no entry fill after 15:15 IST | unit |
| TR-34 | off-tick-grid limit/stop prices | LOW | **fixed**: refused | unit |

Verified before Phase C and still true: no order without an approval (DB door + order guard), idempotency (one request and one order per decision), live-trading lock (four locks, no caller of the live engine), crash recovery of fills (SIGKILL tests).

## Still open

| ID | Item | Type |
|---|---|---|
| R2 / TR-12 | STOP without a limit has no gap ceiling (loss can exceed the approved figure) | owner decision (recommend an implicit limit at the worst planned entry) |
| R3 | single-level "above X" plans: MARKET tolerance beyond X | owner decision (default none) |
| R8 / TR-25 | option fills priced at bid/ask mid (understates cost by half the spread) | owner decision (recommend far side) |
| RK-12 | regime inputs null in every cycle (flat x0.5; volatility/risk-off/event blocks cannot fire) | blocked on D9 / D18 data |
| RK-06 | daily loss counts realised loss only | owner decision |
| RK-07 | weekly loss limit and hash-chained breakers live only in the legacy path | engineering (not started) |
| RK-10 | correlation matrix has no production caller | engineering |
| TR-23 | option invalidation needs an underlying-exchange mapping | engineering |
| TR-26 | paper fills always labelled FIXTURE in the worker | engineering (small) |
| TR-28 | execution enabled without management should be refused at worker start | engineering (small) |
| AI-21 / R5 | auto-release at strength 85 uses an uncalibrated score | owner decision; hard gate beyond paper |
| — | the money path (review → release → approve → paper order → exit) has never run on the real stack with real data | needs R10 + fresh data + deploy |

## Gate assessment

| Gate | Repository | Live |
|---|---|---|
| Unverified trading risk controls | **PASS for the defects above** (tests on real PostgreSQL); open policy items listed | FAIL until deployed; no risk policy configured |
| Unsafe order execution | PASS (TR-08, TR-16, TR-17 fixed) | FAIL until deployed |
| Order/position reconciliation | fills/positions repaired after crashes (tests); provider-side reconciliation N/A for paper | not exercised (0 orders) |
| Uncontrolled live trading | PASS | PASS |

**Behaviour changes on deploy:** ranged plans get smaller sizes; decisions sized at the old midpoint are invalidated by revalidation (0 exist live); entries do not fill under the kill switch or after 15:15 IST; MARKET entries refuse prices beyond the plan.
