# TWINS complete gap register (Phase B audits + Phase C fixes)

*2 December 2026. Worktree `p5-step37`, branch `feat/p5-step37-emergency-policy`. Committed locally: `9282a53` (step 45). Phase C is committed locally as `ba89917` (not pushed). Live :3180 runs `3a7ebea` (step 44, 103 migrations, 0000-0102). Nothing from step 45 or Phase C is deployed.*

## 1. Method, status definitions and the Live column

**Sources.** Every gap row of the seven Phase B audits in `docs/twins/audit/` (AUDIT_TRADING_RISK, AUDIT_MARKET_DATA, AUDIT_INTELLIGENCE_AI, AUDIT_BACKEND_DATABASE, AUDIT_SECURITY, AUDIT_FRONTEND, AUDIT_INFRA_RECOVERY_CI: 345 rows). The six Phase C reports (`PHASEC_TRADING_RISK.md`, `PHASEC_SECURITY.md`, `PHASEC_INFRA_RECOVERY.md`, `PHASEC_MARKET_DATA.md`, `PHASEC_INTELLIGENCE.md`, `PHASEC_FRONTEND.md`) and `USER_DECISION_REGISTER.md`. The coordinator's integration results after Phase C are the test evidence for every Phase C claim:

| Check (after Phase C, 2 Dec) | Result |
|---|---|
| Typecheck and lint (root and frontend) | clean |
| Unit (root) | 5945, all pass (after fixing 3 Telegram-capture test pins) |
| Frontend unit | 939/939 |
| Python capture | 135/135 |
| Integration, FRESH PostgreSQL 16 + Redis 7, 107 migrations (0000-0106) | 2113 passed, 0 failed, 58 skipped (34 Docker module-runner: image absent; crash and rehearsal gated) |
| Crash-recovery suite (SIGKILL) | 20 passed, 1 skipped (after fixing the execution crash child, which lacked a runtime safety state, so the new fail-closed entry hold correctly held its order) |
| Outage survival (Redis, then PostgreSQL stopped under the real API and worker) | 1/1 |
| Playwright e2e (stub backend, 1371 tests) | 1334 passed on the first run; the 37 failures (approval tick-boxes below 24 px, and 1 test reading folded text) were fixed and the affected specs re-run green (943 + 29) |

**Deduplication.** A gap that two or three audits list is one row, with all IDs in the Gap ID cell (35 merges, so 345 audit rows become **310 register rows**). The row sits in one domain. Its "before" status is the more conservative of the audits' statuses; its severity is the highest.

**Status values** (exactly these):

| Status | Meaning here |
|---|---|
| VERIFIED | A named passing test proves the behaviour: a real-PostgreSQL integration test, or a unit test where the behaviour is pure; or a named document for a documentation gap. VERIFIED says nothing about deployment: read the Live column |
| IMPLEMENTED_NOT_VERIFIED | Built; only unit tests for a behaviour that needs a real stack, or never run (launcher commands, launchd, production compose, TLS, restore rehearsal, browser specs) |
| PARTIALLY_IMPLEMENTED | Part of the expected behaviour exists |
| NOT_IMPLEMENTED | Nothing (or nothing usable) exists |
| BLOCKED_EXTERNAL | Needs a third party: credential, licence, provider, reviewer |
| BLOCKED_USER_DECISION | Needs the owner's decision, data or action (see `USER_DECISION_REGISTER.md`) |
| BLOCKED_INFRASTRUCTURE | Needs a host or infrastructure the project does not have |
| DEFERRED_WITH_REASON | Deliberately postponed, reason stated |

No status was raised without a named test or document. Rows Phase C did not touch keep the audit's status, even where the 2 Dec full run now also passes their tests (see §6.2).

**Live column:**
- **LIVE**: the mechanism is in the build running on :3180 (`3a7ebea`), possibly switched off (said so).
- **NOT_DEPLOYED**: the implementation, or the fix that closes the gap, exists only in step 45 (`9282a53`) or in uncommitted Phase C work.
- **N/A**: nothing to deploy (not built, an external or owner item, tests, CI, documents, host).

**Priority:** P0 = CRITICAL and not live-closed, or blocks the first paper trade; P1 = HIGH; P2 = MEDIUM; P3 = LOW; "—" = VERIFIED and LIVE (or VERIFIED with nothing to deploy).

**Assigned agent:** Phase B auditors B-TR (trading and risk), B-MD (market data), B-AI (intelligence and AI), B-BE (backend and database), B-SE (security), B-FE (frontend), B-IN (infra, recovery, CI). Phase C agents C-TR, C-MD, C-AI, C-SE, C-FE, C-IN (C-IN also took the BE Category A list).

**Abbreviations:** V, INV, P, NI, BE, BUD, BI, DEF = the eight statuses in table order above. "unit+PG (C)" = unit and real-PostgreSQL tests written in Phase C and passing in the 2 Dec runs. "rec." = a recorded earlier run, not re-run by the auditor. Decision codes (U1, R2, D4, A2, I3 …) are rows of `USER_DECISION_REGISTER.md`.

## 2. Summary per domain (before Phase C → after Phase C)

Cells are "before → after". Open = any status other than VERIFIED (DEFERRED included).

| Domain | Rows | V | INV | P | NI | BE | BUD | BI | DEF | Open CRITICAL | Open HIGH |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Trading and execution | 38 | 16 → 25 | 4 → 3 | 10 → 5 | 3 → 0 | 0 → 0 | 4 → 4 | 0 → 0 | 1 → 1 | 1 → 0 | 7 → 4 |
| Risk and capital | 24 | 6 → 7 | 3 → 3 | 8 → 7 | 3 → 2 | 0 → 0 | 4 → 5 | 0 → 0 | 0 → 0 | 3 → 3 | 5 → 5 |
| Market data and instruments | 40 | 8 → 18 | 6 → 1 | 9 → 7 | 4 → 1 | 4 → 4 | 8 → 8 | 0 → 0 | 1 → 1 | 1 → 1 | 7 → 5 |
| Backend and database | 31 | 16 → 20 | 5 → 6 | 7 → 3 | 1 → 0 | 0 → 0 | 1 → 1 | 0 → 0 | 1 → 1 | 0 → 0 | 0 → 0 |
| Security and access control | 33 | 7 → 16 | 11 → 7 | 3 → 1 | 6 → 3 | 1 → 1 | 2 → 2 | 1 → 1 | 2 → 2 | 0 → 0 | 0 → 0 |
| AI, research and learning (Telegram, news) | 57 | 24 → 27 | 3 → 2 | 5 → 3 | 1 → 0 | 6 → 6 | 12 → 13 | 0 → 0 | 6 → 6 | 0 → 0 | 3 → 3 |
| Frontend and user workflows | 39 | 17 → 19 | 13 → 15 | 5 → 2 | 2 → 1 | 1 → 1 | 1 → 1 | 0 → 0 | 0 → 0 | 0 → 0 | 3 → 3 |
| Infrastructure and availability | 18 | 0 → 2 | 1 → 4 | 5 → 3 | 11 → 7 | 0 → 0 | 1 → 2 | 0 → 0 | 0 → 0 | 5 → 5 | 7 → 6 |
| Backup and recovery | 14 | 3 → 4 | 0 → 2 | 5 → 5 | 5 → 2 | 0 → 0 | 1 → 1 | 0 → 0 | 0 → 0 | 4 → 4 | 3 → 3 |
| Testing, CI/CD and operations | 16 | 1 → 2 | 5 → 4 | 2 → 3 | 4 → 3 | 0 → 0 | 2 → 2 | 1 → 1 | 1 → 1 | 0 → 0 | 3 → 2 |

## 3. Grand totals

| Status | Before Phase C | After Phase C |
|---|---|---|
| VERIFIED | 98 | 140 |
| IMPLEMENTED_NOT_VERIFIED | 51 | 47 |
| PARTIALLY_IMPLEMENTED | 59 | 39 |
| NOT_IMPLEMENTED | 40 | 19 |
| BLOCKED_EXTERNAL | 12 | 12 |
| BLOCKED_USER_DECISION | 36 | 39 |
| BLOCKED_INFRASTRUCTURE | 2 | 2 |
| DEFERRED_WITH_REASON | 12 | 12 |
| **Total rows** | **310** | **310** |

- **Open CRITICAL: 14 before, 13 after.** After: RK-01, RK-02/MD-18, RK-21, MD-03, IN-01, IN-02, IN-03/AR-03/SE-19, IN-07, IN-08/BE-20, BR-01/BE-26, BR-02/BE-27/SE-20, BR-06, BR-07. (Closed: TR-08, in the repository only.)
- **Open HIGH: 38 before, 31 after.** After: TR-02, TR-05, TR-12, TR-39; RK-06, RK-12, RK-20, TR-22/RK-22, RK-23/MD-26; MD-04, MD-05, MD-07, MD-20, MD-37; TG-10, TG-20, AI-09; FE-22, FE-29, FE-33/CI-05; IN-04, IN-06/BE-33, IN-10, IN-11, IN-15/SE-21/AR-06, IN-16; BR-04, BR-08, BR-14; CI-01/AR-07, CI-04/FE-13.
- **VERIFIED in the repository but NOT live (CRITICAL/HIGH): 7.** TR-08 (CRITICAL), TR-09, TR-13, TR-16, MD-08 (off by default), MD-19, IN-05/BE-22. On :3180 these are still open until the owner approves the deploy (U3).
- Of the 42 new VERIFIED rows, 36 are NOT_DEPLOYED; none of them changes the live system yet.

## 4. Full register

### 4.1 Trading and execution (38)

| Gap ID | Domain | Feature or requirement | Current implementation | Expected behaviour | Evidence | Severity | Priority | Dependencies | Assigned agent | Status | Live | Test status | Remaining blocker | Readiness impact |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| TR-01 | Trading | Signal to candidate | `signals`, `opportunity` packages | Real signals become candidates with levels | GR-16 rows; 3 live candidates, all EXPIRED | MEDIUM | P2 | MD-03 | B-TR | IMPLEMENTED_NOT_VERIFIED | LIVE | integration rec. | Fresh data; real channel | No live candidate ever verified |
| TR-02 | Trading | Candidate to QUALIFIED decision with size | `planning/evaluate.ts`, decision engine | Each account evaluated; size, stop, window | `stage07.test.ts`, `workflow3and4.test.ts` | HIGH | P0 | RK-01, RK-02 | B-TR | BLOCKED_USER_DECISION | LIVE | PG pass (full run) | 0 risk policies, sizing terms, fees (R10) | No decision possible on live |
| TR-03 | Trading | Admin review before distribution; auto-release rule | 0091, 0100, `reviewStore.ts` | No distribution without review or saved rule | `adminApprovalGate.test.ts`, `autoRelease.test.ts` | MEDIUM | P2 | O10 | B-TR | IMPLEMENTED_NOT_VERIFIED | LIVE | PG pass | No real candidate reviewed | Gate unproven on live |
| TR-04 | Trading | No order without a valid approval | API checks + DB door + DB order guard | Order impossible without approval | `stage07.test.ts`, `boundaries.test.ts` | CRITICAL | — | — | B-TR | VERIFIED | LIVE | PG + unit pass | none | Holds |
| TR-05 | Trading | Trader auto-execution rule (0100) | `autoExecute.ts`; one trader's rule v6 enabled live | Opt-in; same checks | `autoExecution.test.ts` | HIGH | P1 | U2, R4, R5, AI-21 | B-TR; C-TR | IMPLEMENTED_NOT_VERIFIED | LIVE | PG pass | Uncalibrated threshold; disable until deploy (U2) | Armed on live with the old unbounded MARKET path |
| TR-06 | Trading | Idempotency, duplicate prevention | Unique keys, advisory lock, CAS, DB guards | One request/order/position per decision | `stage07Concurrency.test.ts` | HIGH | — | — | B-TR | VERIFIED | LIVE | PG pass | none | Holds |
| TR-07 | Trading | MARKET fill mechanics | `fillPriceFor`, `fillOrder` | Fresh price plus adverse slippage | `stage07.test.ts`, `stopEntryEngine.test.ts` | MEDIUM | — | — | B-TR | VERIFIED | LIVE | PG + unit pass | none | Holds |
| TR-08 | Trading | MARKET entry bounded by the plan | Phase C `marketEntryWithinPlan` at request and at every fill | Refuse or hold outside the range or at/beyond the stop | `stopEntryEngine.test.ts` "Phase C (TR-08)", `phaseCRiskBounds.test.ts`, `phaseCGuards.test.ts` | CRITICAL | P0 | U3 | B-TR; C-TR | VERIFIED | NOT_DEPLOYED | unit+PG (C) pass | Deploy (U3); tolerance R3 | Live still unbounded |
| TR-09 | Trading | Size and stated max loss at the worst permitted entry | Phase C `worstPermittedEntry` in evaluation and card | Approved loss holds for every permitted fill | `phaseCRiskBounds.test.ts`; PG stored sizing entry 102 | HIGH | P1 | U3 | B-TR; C-TR | VERIFIED | NOT_DEPLOYED | unit+PG (C) pass | Deploy | Live sizes at midpoint |
| TR-10 | Trading | LIMIT entry | `limitWithinPlan`; DB fill guard | Rests, expires, cancellable | `phase2Workflow.test.ts`, `stopEntryEngine.test.ts` | MEDIUM | — | — | B-TR | VERIFIED | LIVE | PG + unit pass | none | Holds |
| TR-11 | Trading | STOP / STOP_LIMIT entries (0103, NULL-safe CHECK) | Step 45 engine + 0103 triggers | Trigger, gap, limit, remainder, expiry | `migrationUpgrade0103.test.ts` 5/5; `phaseCGuards.test.ts` STOP case; 3 unit files | MEDIUM | P2 | U3 | B-TR; C-TR | VERIFIED | NOT_DEPLOYED | unit+PG pass; e2e: pending (`stopEntry.spec.ts`) | Deploy | No stop entries on live |
| TR-12 | Trading | STOP without limit: no gap ceiling | Gap fill at gap price; card warns (C) | Loss within approved figure | `stopEntryRules.test.ts` asserts over-limit fill | HIGH | P1 | R2 | B-TR; C-TR | BLOCKED_USER_DECISION | NOT_DEPLOYED | unit pass | R2 (recommend implicit limit at worst entry) | Stop entries can exceed card |
| TR-13 | Trading | Kill switch and halts hold every resting entry | Phase C `entryHolds` on every ENTRY | No entry fill under kill switch, intake off or halts | `stopEntryEngine.test.ts` (pinned test flipped); `phaseCGuards.test.ts` | HIGH | P1 | U3 | B-TR; C-TR | VERIFIED | NOT_DEPLOYED | unit+PG (C) pass | Deploy | Live kill switch lets LIMIT/MARKET fill |
| TR-14 | Trading | Partial fills in whole lots | `fillOrder` fillFraction | Remainder fills later | `stage07Concurrency.test.ts` | LOW | — | — | B-TR | VERIFIED | LIVE | PG pass | none | Holds |
| TR-15 | Trading | Entry expiry and cancel on invalidation | `advanceOpenOrders`; DB guard | Entry never outlives approval | `invalidation.test.ts`, `candidateEnded.test.ts` | MEDIUM | — | — | B-TR | VERIFIED | LIVE | PG pass | none | Holds |
| TR-16 | Trading | Exit orders never lost to TTL | Phase C: TTL on entries only; `:retry-n` key after a terminal unfilled exit | Exit retried until filled | unit; PG (+32/+200 min, `:retry-1`) in `phaseCGuards.test.ts` | HIGH | P1 | U3 | B-TR; C-TR | VERIFIED | NOT_DEPLOYED | unit+PG (C) pass | Deploy | Live exit can expire for good |
| TR-17 | Trading | Monitor exits capacity-checked | Phase C `exclusiveExit` in monitor | Exit fills never exceed entry fills | PG case in `phaseCGuards.test.ts` | MEDIUM | P2 | U3 | B-TR; C-TR | VERIFIED | NOT_DEPLOYED | unit+PG (C) pass | Deploy; no multi-process race test | Live race possible |
| TR-18 | Trading | Stop exit at the gapped price | `evaluatePosition` STOP_HIT | Gap booked honestly | `stage07.test.ts` B-12 | MEDIUM | — | — | B-TR | VERIFIED | LIVE | PG pass | Loss > plan by design (RK-25) | Honest P&L |
| TR-19 | Trading | Targets ladder, breakeven, trailing | `position.ts`; stop-only-tightens trigger | Validated stop moves | `position.test.ts`, `stage07.test.ts` | MEDIUM | — | — | B-TR | VERIFIED | LIVE | unit + PG pass | none | Holds |
| TR-20 | Trading | Time, session-close, expiry exits | `evaluatePosition`, `holdingDeadline` | 15:15 square-off; expiry 15:00 | `position.test.ts`, `deterministicClock.test.ts` | MEDIUM | — | — | B-TR | VERIFIED | LIVE | unit + PG pass | Holidays (RK-23) | Holds |
| TR-21 | Trading | Management policy 0099 | `management.ts`, checkpoint reviews | Only permitted actions | `management.test.ts`, `managementPolicy.test.ts` | MEDIUM | P2 | D-011 | B-TR | BLOCKED_USER_DECISION | LIVE | unit + PG pass | Policy content (0 live) | No managed positions |
| TR-23 | Trading | Thesis invalidation watch (EX-06) | `monitor.ts`; options skipped | Breach alerts for options too | step 36 integration test | MEDIUM | P2 | underlying quote map | B-TR; C-TR (not done) | PARTIALLY_IMPLEMENTED | LIVE | PG pass (equity) | Option-to-underlying mapping | Options unwatched |
| TR-24 / MD-30 | Trading | Stale or missing price never acts | `freshPrice` (60 s) | Nothing fills or exits on stale data | `feedOutage.test.ts` | CRITICAL | — | — | B-TR; B-MD | VERIFIED | LIVE | PG pass | Unmonitored stop (RK-20) | Fails closed |
| TR-25 | Trading | Option fill price model | Mid of bid/ask + 5 bps | Fill at the touch | code reading | MEDIUM | P2 | R8 (D23, D11) | B-TR | PARTIALLY_IMPLEMENTED | LIVE | n/a | R8 decision | Paper P&L optimistic |
| TR-26 | Trading | Fill price provenance | Worker labels every price FIXTURE | Fill states live vs fixture | code reading | LOW | P3 | worker owner | B-TR; C-TR (out of area) | PARTIALLY_IMPLEMENTED | LIVE | n/a | Worker change not made | Labels misleading |
| TR-27 | Trading | Entry window at fill time | Phase C `entryWindowClosed` in `advanceOpenOrders` | No entry fill after 15:15 IST | unit (15:16 refused, 15:14 fills) | LOW | P3 | U3 | B-TR; C-TR | VERIFIED | NOT_DEPLOYED | unit pass (pure) | Deploy | Live late fills possible |
| TR-28 | Trading | Execution enabled without trade management | Launcher sets both; no code guard | Worker refuses the combination | code reading | MEDIUM | P2 | worker start-up | B-TR; C-TR (out of area) | PARTIALLY_IMPLEMENTED | LIVE | n/a | Worker guard not built | Misconfig risk |
| TR-29 | Trading | Position vs fills reconciliation | `reconcilePosition`, view 0041 | Mismatch alerted and repaired | `fillRecovery.test.ts`, `stage07Concurrency.test.ts` | MEDIUM | — | — | B-TR | VERIFIED | LIVE | unit + PG pass | none | Holds |
| TR-30 | Trading | Crash recovery after a committed fill | `healCommittedFills` | Heals idempotently | `fillRecovery.test.ts`, `crashHold.test.ts`; crash suite 20+1 skip | MEDIUM | — | — | B-TR | VERIFIED | LIVE | unit + crash pass | none | Holds |
| TR-31 | Trading | Broker order reconciliation (live) | Mock broker only | Ledger vs broker book | `liveExecution.test.ts` | LOW | P3 | D24 | B-TR | DEFERRED_WITH_REASON | N/A | unit pass (mock) | Live trading deferred | None for paper |
| TR-32 / SE-05 | Trading | Live-trading lock | `liveGuard.ts`, Kite allow-list, locked transport, adapter gate | No configuration sends a real order | `liveExecution.test.ts`, `kiteOrderAdapter.test.ts`, `legacyBoundary.test.ts` | CRITICAL | — | — | B-TR; B-SE | VERIFIED | LIVE | unit pass | none | Holds |
| TR-33 / RK-24 | Trading | One execution and approval stack | Legacy `packages/paper`, `risk_decisions`, breakers coexist | One authoritative path | 63 legacy risk decisions live | LOW | P3 | — | B-TR; C-TR (not started) | PARTIALLY_IMPLEMENTED | LIVE | n/a | Retire or label | Confusion risk |
| TR-34 | Trading | Tick grid for limit and stop prices | Phase C `priceOnTickGrid`; fails closed on missing tick | Off-grid price refused | unit (100.52 / 101.03 / 101.33 refused) | LOW | P3 | U3, RK-02 | B-TR; C-TR | VERIFIED | NOT_DEPLOYED | unit pass (pure) | Deploy | — |
| TR-35 / AI-15 | Trading | PB-01 probability definition | `probabilityEvent.ts`; probability null | One event; no estimate until calibrated | `probabilityEvent.test.ts`; integration rec. | LOW | — | RE-05 | B-TR; B-AI | VERIFIED | LIVE | unit pass | Calibration needs outcomes | Honest |
| TR-36 | Trading | PL-02 TWINS plan per case | `twinsPlan.ts`; "chase: never" now enforced by TR-08 | Plan statements enforced | `twinsPlan.test.ts`; `phaseCGuards.test.ts` | MEDIUM | P2 | U3 | B-TR; C-TR | VERIFIED | NOT_DEPLOYED | unit+PG pass | Deploy | Live plan states an unenforced rule |
| TR-37 | Trading | Execution-time revalidation | `revalidateDecision` | Approval never overrides a failed check | `stage07.test.ts`, `autoExecution.test.ts` | HIGH | — | — | B-TR | VERIFIED | LIVE | PG pass | Price read added by TR-08 (not live) | Holds |
| TR-38 | Trading | Exits never blocked by kill switch | Monitor has no safety gate on exits | Reducing risk always allowed | `boundaries.test.ts`; Phase C exit-under-halt unit | HIGH | — | — | B-TR | VERIFIED | LIVE | unit pass | none | Holds |
| TR-39 | Trading | First real paper trade end to end | Whole chain | One real candidate to a closed trade | live: 0 decisions, orders, positions | HIGH | P0 | RK-01, RK-02, MD-03, A5 | B-TR | BLOCKED_USER_DECISION | N/A | n/a | Policy, terms, fees, Kite sign-in | Nothing proven on real data |

### 4.2 Risk and capital (24)

| Gap ID | Domain | Feature or requirement | Current implementation | Expected behaviour | Evidence | Severity | Priority | Dependencies | Assigned agent | Status | Live | Test status | Remaining blocker | Readiness impact |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| RK-01 | Risk | Per-trader risk policy | `user_risk_policies`; fails closed | Every account has a policy | live: 0 rows | CRITICAL | P0 | R10, A5 | B-TR | BLOCKED_USER_DECISION | LIVE | n/a | Each trader saves a policy (B4) | Nothing can be evaluated |
| RK-02 / MD-18 | Risk | Official sizing terms and NFO fee schedule loaded | `quant_sizing_terms`, `quant_fee_schedules`; FIXTURE fees refused | Official lot, tick, freeze, fees | live: 0 / 0 | CRITICAL | P0 | R10 (B3, EX-02) | B-TR; B-MD | BLOCKED_USER_DECISION | LIVE | n/a | Owner enters NSE circular data | Nothing can be sized |
| RK-03 | Risk | Sizing from money at risk | `sizing.ts`; now at worst entry (TR-09) | Stop-out loss incl. costs within budget | `sizing.test.ts`, `positionSizing.test.ts` (unit, PG) | HIGH | — | — | B-TR | VERIFIED | LIVE | unit + PG pass | none (worst-entry change NOT_DEPLOYED) | Holds |
| RK-04 | Risk | Uncommitted funds (SZ-02) | `evaluate.ts` unallocated | Held funds not reused | `fundsCommitted.test.ts` | MEDIUM | — | — | B-TR | VERIFIED | LIVE | PG pass | none | Holds |
| RK-05 | Risk | Concurrent positions, open risk, exposure caps | `planning/risk.ts` | Blocks when exceeded | `risk.test.ts` (unit) | MEDIUM | P2 | — | B-TR | IMPLEMENTED_NOT_VERIFIED | LIVE | unit pass | Open risk at current stop, no gap/costs; no PG test per block | Caps approximate |
| RK-06 | Risk | Daily loss limit and halt | Realised loss only; halt written by eval cycle | Entries stop at the daily limit | `haltFailClosed.test.ts`, `risk.test.ts` | HIGH | P1 | R6 | B-TR | PARTIALLY_IMPLEMENTED | LIVE | unit pass | R6 (include unrealised) | Losing day not stopped early |
| RK-07 | Risk | Weekly loss limit on the active path | Only in legacy breakers | Weekly limit in `preflightRisk` | code search | MEDIUM | P2 | R6 value | B-TR | NOT_IMPLEMENTED | N/A | n/a | Weekly value decision | No weekly stop |
| RK-08 | Risk | Drawdown governor | `drawdown/governor.ts` on realised curve | Reduce 3/5 %, halt 8 % | `realisedEquityCurve.test.ts`, `risk.test.ts` | MEDIUM | P2 | outcomes | B-TR | IMPLEMENTED_NOT_VERIFIED | LIVE | unit pass | 0 closed trades | Untested on real equity |
| RK-09 | Risk | Kill switch for new requests and approvals | `evaluateSafety("intake")`, fail closed | No new entry while on | `autoExecution.test.ts`, `stage07.test.ts` | CRITICAL | — | — | B-TR | VERIFIED | LIVE | PG pass | Resting entries: TR-13 (not live) | Holds for new requests |
| RK-10 | Risk | Correlation exposure | Static INDEX group; matrix has no caller | Measured portfolio correlation | `step9Engine.test.ts` (candidates) | MEDIUM | P2 | OE-09, bars | B-TR | PARTIALLY_IMPLEMENTED | LIVE | unit pass | Threshold decision; bars | Stacking unmeasured |
| RK-11 | Risk | Instrument and sector concentration | Exposure governor unused; no sector map | Per-symbol and sector caps | grep | LOW | P3 | DI-21 | B-TR | NOT_IMPLEMENTED | N/A | n/a | Wire or retire | — |
| RK-12 | Risk | Volatility and regime inputs | Every cycle passes `regime: null` | Volatility/event blocks act | `risk.test.ts` (fixtures) | HIGH | P1 | R7 (C4, GR-17, EX-09) | B-TR; C-TR (excluded) | PARTIALLY_IMPLEMENTED | LIVE | unit pass | R7 | Event/volatility blocks dead |
| RK-13 | Risk | Options-specific risk | Long only, premium stop, expiry rules; Greeks/IV unused | Premium, expiry, Greeks, IV in risk | `sizing.test.ts`, `position.test.ts` | MEDIUM | P2 | D9, MD-19 | B-TR | PARTIALLY_IMPLEMENTED | LIVE | unit pass | D9 rate; premium feed; contract master deploy | Greeks absent |
| RK-14 | Risk | Admin ceilings applied at evaluation | Phase C `applyTraderCeilings` in `computeEvaluation` | Tightening applies at once | unit; PG (1-lot ceiling refuses approval) | MEDIUM | P2 | U3 | B-TR; C-TR | VERIFIED | NOT_DEPLOYED | unit+PG (C) pass | Deploy | Live ignores later tightening |
| RK-15 | Risk | Platform ceilings | `checkPolicyChange` | Tighten only | `userSettings.test.ts` | MEDIUM | — | — | B-TR | VERIFIED | LIVE | unit pass | none | Holds |
| RK-16 | Risk | Mandatory stop-loss | `packages/stop-loss`; DB guard | No decision/order without a valid stop | `stage07.test.ts`, `stopLoss.test.ts` | CRITICAL | — | — | B-TR | VERIFIED | LIVE | PG pass | none | Holds |
| RK-17 | Risk | Immutable risk records | Append-only, hash-chained | Tamper-evident | register RK-10; `auditChain.test.ts` | MEDIUM | — | — | B-TR | VERIFIED | LIVE | PG pass | none | Holds |
| RK-18 | Risk | Stress and scenarios | `stress.ts`, `/risk/stress` | Stress with assumptions | `userApi.test.ts`, `riskStress.spec.ts` | LOW | P3 | real portfolio | B-TR | IMPLEMENTED_NOT_VERIFIED | LIVE | unit; e2e: pending | Real portfolio | — |
| RK-19 | Risk | Liquidity and spread | `assessLiquidity`; quotes null | Refuse thin/wide markets | `risk.test.ts` | MEDIUM | P2 | D11, quote source | B-TR | PARTIALLY_IMPLEMENTED | LIVE | unit pass | Spread limit decision | Flat x0.5 |
| RK-20 | Risk | Protection while unmonitored | Skips position on stale price; in-app alert | Defined action when protection lost | `feedOutage.test.ts` ("nothing acts") | HIGH | P1 | owner choice, I2 | B-TR | PARTIALLY_IMPLEMENTED | LIVE | PG pass | Owner rule; external alert | Stop not enforced during outage |
| RK-21 | Risk | Approved max loss holds for every permitted fill | TR-08, TR-09, TR-16 closed (repo); STOP gap open | Loss at stop never exceeds card | `phaseCRiskBounds.test.ts`, `phaseCGuards.test.ts` | CRITICAL | P0 | TR-12 (R2), U3 | B-TR; C-TR | BLOCKED_USER_DECISION | NOT_DEPLOYED | unit+PG (C) pass | R2 for STOP without limit; deploy | Live bound still false |
| TR-22 / RK-22 | Risk | Emergency policy 0098 (kill-switch effect on positions) | `emergency.ts`; none approved | Owner's action per mode | `emergency.test.ts`, `emergencyPolicy.test.ts` | HIGH | P1 | D-021 | B-TR | BLOCKED_USER_DECISION | LIVE | unit + PG pass | Policy content (0 live) | Kill switch leaves positions running |
| RK-23 / MD-26 | Risk | NSE holiday list configured | `TWINS_KITE_HOLIDAYS`; Phase C launcher `market-settings` pass-through | Every holiday known | launcher grep; `calendar.configured` false live | HIGH | P1 | D3 (D18, EX-07) | B-TR; B-MD; C-MD | BLOCKED_USER_DECISION | LIVE | `bash -n` only (launcher) | Owner supplies dates | False stale alerts on holidays |
| RK-25 | Risk | Loss beyond plan while open | RISK_BREACH alert at 1.5x | Defined action | `position.test.ts` | LOW | P3 | owner | B-TR | PARTIALLY_IMPLEMENTED | LIVE | unit pass | Whether to exit | — |

### 4.3 Market data and instruments (40)

| Gap ID | Domain | Feature or requirement | Current implementation | Expected behaviour | Evidence | Severity | Priority | Dependencies | Assigned agent | Status | Live | Test status | Remaining blocker | Readiness impact |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| MD-01 | Market | Kite read-only adapter | `packages/kite/src/*`, hub adapter | Read-only, exchange-time freshness | `tests/unit/kite/*`; real data 19 Nov | HIGH | — | MD-03 | B-MD | VERIFIED | LIVE | unit pass | none (currency MD-03) | Code ready |
| MD-02 | Market | No order path in market-data code | allow-list, broker-account guard | Writes impossible | `allowlist.test.ts`, `brokerAccount.test.ts` | CRITICAL | — | — | B-MD | VERIFIED | LIVE | unit pass | none | Holds |
| MD-03 | Market | Fresh real market data in hours (DI-02, EX-01) | Press-based owner feed; files from 19 Nov | Quotes < 2 min every session | live: token expired 29 Nov; 6 OPEN `feed_stale` | CRITICAL | P0 | Kite subscription, daily sign-in | B-MD | BLOCKED_EXTERNAL | N/A | n/a | Owner signs in daily in hours | No real data since 19 Nov |
| MD-04 | Market | Continuous refresh in hours | `feedLoop.ts`, `ticker.ts` (off) | Feed stays fresh all session | `feedLoop`, `ticker` unit | HIGH | P1 | D6 (D23) | B-MD | BLOCKED_USER_DECISION | LIVE | unit pass | D6 | Fresh ~2 min per press only |
| MD-05 | Market | Ticker wired to the persistent instance (off) | Phase C persistent mode: hub token, `$FEED_DIR` mirror, `TICKER_OFF` | One token source, one output dir, launcher entry | `kiteTickerPersistent.test.ts` 10/10 | HIGH | P1 | D6 | B-MD; C-MD | PARTIALLY_IMPLEMENTED | NOT_DEPLOYED | unit pass | No launcher entry; real hub token path unexercised; no 15-min bars | Ticker hand-run only |
| MD-06 | Market | Real bars persisted with history | Phase C `OwnerFeedBarsProvider` (off) | Bars kept, dated, queryable | `storedIngestionProviders.test.ts`; `secondProvider.test.ts` | MEDIUM | P2 | D4 (licence) | B-MD; C-MD | VERIFIED | NOT_DEPLOYED | unit+PG (C) pass | D4; deploy | 0 observations live |
| MD-07 | Market | Upstox adapter (second provider) | Hub adapter; stub-HTTP tests | Daily-token real quotes and candles | `r4MarketDataChecks.test.ts` (stub) | HIGH | P1 | D7 credential | B-MD | BLOCKED_EXTERNAL | LIVE | PG pass (stub HTTP) | Upstox app, key, daily sign-in | Single provider |
| MD-08 | Market | Second-provider ingestion (off) | Phase C `UpstoxMarketDataProvider`, worker `marketIngestion.ts` | Upstox bars in `market_observations` | `storedIngestionProviders.test.ts`; `secondProvider.test.ts` 4/4 | HIGH | P1 | MD-07, key verification | B-MD; C-MD | VERIFIED | NOT_DEPLOYED | unit+PG (C) pass (stub HTTP) | Keys unverified; credential; deploy | No redundancy yet |
| MD-09 | Market | Context with several stored sources | Phase C `market-source-preference-v1` | 2nd source never switches context off | `secondProvider.test.ts`, `inputSelection.test.ts` | MEDIUM | P2 | D5 | B-MD; C-MD | VERIFIED | NOT_DEPLOYED | PG pass | Deploy | — |
| MD-10 | Market | Dhan adapter and chain converter | Profile check; assumed-shape converter | Dated chain with IV/Greeks | `dhanOptionChain.test.ts` | LOW | P3 | Dhan credential, terms | B-MD | PARTIALLY_IMPLEMENTED | LIVE | unit pass | Credential, shape, terms | — |
| MD-11 | Market | Yahoo daily bars | Gated off | Off unless terms approved | live: 2 health rows `down` | LOW | P3 | terms | B-MD | DEFERRED_WITH_REASON | LIVE | n/a | Licensing | — |
| MD-12 | Market | Bar ingestion pipeline | `ingestion/market.ts`, quality tag | Stored once with quality | `ingestion/market.test.ts` 6/6 | MEDIUM | — | — | B-MD; C-MD | VERIFIED | LIVE | PG pass (C run) | none | No live feed into it |
| MD-13 | Market | Reconciliation rules v1 | `dataquality/reconciliation.ts` | MATCH / DIVERGENT / NOT_COMPARABLE | `providerReconciliation.test.ts` 20/20; `secondProvider.test.ts` MATCH | MEDIUM | P2 | U3 | B-MD; C-MD | VERIFIED | NOT_DEPLOYED | unit+PG pass | Deploy; real pair | — |
| MD-14 | Market | Stored reconciliation + divergence alert | `storedReconciliation.ts`, alert rule | Scheduled divergence check | `storedReconciliation.test.ts` (2 Dec full run) | MEDIUM | P2 | U3, MD-07 | B-MD; C-MD | VERIFIED | NOT_DEPLOYED | PG pass | Deploy; real pair | NOT_AVAILABLE on live data |
| MD-15 | Market | On-demand provider check (R4-E) | `marketdata/reconcile.ts` | Compare live quotes | `r4MarketDataChecks.test.ts`; 18 STALE live | MEDIUM | P2 | MD-07 | B-MD | PARTIALLY_IMPLEMENTED | LIVE | PG pass | Never run with two providers in session | — |
| MD-16 | Market | One reconciliation policy | Three rule sets | One versioned tolerance | code read | LOW | P3 | D1 | B-MD | PARTIALLY_IMPLEMENTED | LIVE | n/a | D1 (adopt v1) | — |
| MD-17 | Market | Sizing terms by effective date | 0070, `databaseSpecs.ts` | Term in force for the IST day | `sizingTerms.test.ts` | HIGH | — | — | B-MD | VERIFIED | LIVE | PG pass | none (data RK-02) | Mechanism holds |
| MD-19 | Market | Options contract master (0104) | Step 45 master, store, panel | Append-only dated master | `contractMaster.test.ts` 6/6; unit | HIGH | P1 | U3 | B-MD; C-MD | VERIFIED | NOT_DEPLOYED | unit+PG pass; e2e: pending (`step45Data.spec.ts`) | Deploy; no upgrade test for 0104 (BE-06) | Table absent live |
| MD-20 | Market | Worker contract master for Telegram option claims | Env vars unset; stored master unwired | Claims checked against listed contracts | live: master null; 3 candidates UNVERIFIED | HIGH | P1 | owner source choice, MD-19 | B-MD | BLOCKED_USER_DECISION | LIVE | n/a | Source choice (not in decision register) | Claims stay unverified |
| MD-21 | Market | Automatic instrument-master refresh | none by design | Daily refresh, staleness alert | `STEP45_INSTRUMENT_MASTER.md` | MEDIUM | P2 | owner yes | B-MD | BLOCKED_USER_DECISION | N/A | n/a | Approve "refresh from Kite" | Master ages silently |
| MD-22 | Market | Year-less expiry resolution (C3) | Flag off, not called | Resolve only with one match | `instrumentMaster.test.ts` | LOW | P3 | C3 | B-MD | BLOCKED_USER_DECISION | NOT_DEPLOYED | unit pass | C3 decision | — |
| MD-23 | Market | Usable tick sizes | Provider tick kept as text; instrument tick null | Known tick per contract | live: tick null | MEDIUM | P2 | RK-02 | B-MD | PARTIALLY_IMPLEMENTED | LIVE | n/a | Official tick data | TR-34 fails closed without it |
| MD-24 | Market | Expiry calendar rules | none | Expiries validated against exchange schedule | code search | MEDIUM | P2 | official circulars | B-MD | NOT_IMPLEMENTED | N/A | n/a | Owner: rule table needed? | — |
| MD-25 | Market | Exchange calendar and session | `calendar.ts`, `marketHours.ts` | Session-aware freshness | `marketHours.test.ts` | MEDIUM | — | — | B-MD | VERIFIED | LIVE | unit pass | none | Holds |
| MD-27 | Market | Special sessions (fail-closed) | Phase C `TWINS_EXCHANGE_SPECIAL_SESSIONS` + complete-years rule | Special session is a session; never FRESH by default | `specialSessions.test.ts` 12/12, `marketHours.test.ts` | MEDIUM | P2 | D3 dates | B-MD; C-MD | VERIFIED | NOT_DEPLOYED | unit pass (pure) | Dates; weekend `feed_stale` noise after deploy | — |
| MD-28 | Market | Freshness policy v1 | `ops/freshness.ts` | Per-source verdicts | unit; `canaryFeedAlerts.test.ts` | HIGH | — | — | B-MD | VERIFIED | LIVE | unit + PG pass | none | Holds |
| MD-29 | Market | Daily-bar freshness rule | Phase C proposed `daily-bar-freshness-v0-proposed`, not wired | One session-aware rule | `dailyBarFreshness.test.ts` 4/4 | MEDIUM | P2 | D2 | B-MD; C-MD | BLOCKED_USER_DECISION | NOT_DEPLOYED | unit pass | D2 | Daily bars never comparable |
| MD-31 | Market | Feed-stale ops alert live | `ops.data.feed_stale` | Alert while stale | live: 6 OPEN | HIGH | — | — | B-MD | VERIFIED | LIVE | live fact | Resolution never seen live | Holds |
| MD-32 | Market | Option snapshot history (0094) | Worker cycle (off) | One snapshot per data time | `optionSnapshots.test.ts` 5/5 | MEDIUM | P2 | owner yes, MD-03 | B-MD | BLOCKED_USER_DECISION | LIVE | PG pass | Switch on | No OI/IV history |
| MD-33 | Market | OI buildup, IV rank, liquidity | `options/analytics.ts` | From stored snapshots | unit; integration (61 IVs) | MEDIUM | P2 | MD-32 | B-MD | IMPLEMENTED_NOT_VERIFIED | LIVE | unit + PG pass | History; Kite chain has no IV | — |
| MD-34 | Market | BSM pricing, IV, Greeks | `options/pricing.ts`; rate null | Model IV/Greeks with stated rate | `optionsPricing.test.ts` | MEDIUM | P2 | D9 (R7) | B-MD | BLOCKED_USER_DECISION | LIVE | unit pass | Risk-free rate | No model Greeks |
| MD-35 | Market | Historical volatility | `historicalVolatility` | HV with method, window | `optionsAnalytics.test.ts` | LOW | — | — | B-MD | VERIFIED | LIVE | unit pass | Fresh bars | — |
| MD-36 | Market | Dataset import and missing bars | `quant/dataset.ts`, `barsDataset.ts` | Gaps counted, never repaired | `barsDataset.test.ts`; GR16 MD-04 | MEDIUM | — | — | B-MD | VERIFIED | LIVE | unit pass | none | Mechanism holds |
| MD-37 | Market | Licensed historical data | none | Licensed dataset for backtests | live: 0 datasets | HIGH | P1 | EX-03 | B-MD | BLOCKED_EXTERNAL | N/A | n/a | Buy/licence data | No validated strategy |
| MD-38 | Market | Expired-option history | Import door only | Expired-contract coverage | GR16 MD-05 | MEDIUM | P2 | licence | B-MD | BLOCKED_EXTERNAL | N/A | n/a | Licensed source | — |
| MD-39 | Market | Corporate actions (GR-14) | none | Adjustments where relevant | register DI-08 | LOW | P3 | D13 | B-MD | BLOCKED_USER_DECISION | N/A | n/a | Scope | — |
| MD-40 | Market | Data-quality framework | `dataquality/rules/*` | Each observation assessed | `dataquality/market.test.ts` 6/6 | MEDIUM | — | — | B-MD; C-MD | VERIFIED | LIVE | PG pass (C run) | Real observations | — |
| MD-41 | Market | `/admin/data-quality` read | Feed-file fields live; stored field step 45 | Both reconciliations shown | `FeedQualityPanel.stored.test.tsx`; `step45Data.spec.ts` | LOW | P3 | U3 | B-MD; C-FE | PARTIALLY_IMPLEMENTED | NOT_DEPLOYED | unit pass; e2e: pending | Deploy | — |
| MD-42 | Market | Instrument table hygiene | Junk `ONLY` row traced to parser v3; v4 refuses filler words | Only real instruments | C-MD trace; `parserV4FillerWords.test.ts` | LOW | P3 | ingestion owner | B-MD; C-MD | PARTIALLY_IMPLEMENTED | LIVE | unit pass | Resolver refusal not added; row left | — |
| MD-43 | Market | Owner instructions current | Docs rewritten for feed owner `d7cb7484` | Steps match live config | `FINAL_OWNER_ACTIONS.md` B1/B2; `FINAL_KITE_INTEGRATION_REPORT.md` §3 | LOW | — | — | B-MD; C-MD | VERIFIED | N/A | doc | none | — |

### 4.4 Backend and database (31)

| Gap ID | Domain | Feature or requirement | Current implementation | Expected behaviour | Evidence | Severity | Priority | Dependencies | Assigned agent | Status | Live | Test status | Remaining blocker | Readiness impact |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| AR-01 | Backend | Acyclic workspace graph | 40 workspaces | No cycles | DFS 2 Dec; `tsc -b` clean | LOW | — | — | B-BE | VERIFIED | N/A | typecheck clean | none | — |
| AR-02 | Backend | Declared internal dependencies | Phase C added `@twins/entities`, `@twins/types`; lockfile regenerated | Every import declared | `package.json` files; typecheck clean | LOW | — | — | B-BE; C-IN | VERIFIED | NOT_DEPLOYED | typecheck pass | none | — |
| AR-04 | Backend | One pinned commit runs the backend | `build-backend` BUILD_INFO | Restarts never ship the working tree | live `3a7ebea` pinned | MEDIUM | — | — | B-BE | VERIFIED | LIVE | live fact | none | Holds |
| AR-05 / BE-03 | Backend | Role-separated pools; start-up privilege checks | `enforceRuntimeRoleSeparation`, `enforceApiRoleBoundaries` | Over-privileged role exits 82 | `runtimeRole.test.ts`, `r2TenancySweep.test.ts`; verify-db 59/59 | HIGH | — | — | B-BE | VERIFIED | LIVE | PG pass | none | Holds |
| AR-08 | Backend | Worker single-instance guard | In-process lock; per-entity advisory locks | Stages never run twice with two workers | `concurrency.test.ts` (per-entity) | MEDIUM | P2 | — | B-BE | PARTIALLY_IMPLEMENTED | LIVE | PG pass | DB lease not built | Two workers unsafe |
| AR-09 | Backend | Observability architecture | Heartbeats, progress, metrics, alert rules | Health = progress | `r3OpsDatabase`, `r3OpsApi`, `r3Scheduler` | MEDIUM | — | IN-08 | B-BE | VERIFIED | LIVE | PG pass | Delivery (IN-08) | Holds in-app |
| AR-10 | Backend | Legacy surfaces retired | `apps/web`, approval bot, legacy loop present | One engine, one approval path | code present | LOW | P3 | owner | B-BE | DEFERRED_WITH_REASON | LIVE | n/a | Retirement decision (not in decision register) | — |
| AR-11 | Backend | Schema tooling consistency | Snapshots stop at 0049 | TS schema vs SQL drift caught | per-migration unit tests | LOW | P3 | — | B-BE | PARTIALLY_IMPLEMENTED | N/A | unit pass | Diff test not built | — |
| AR-12 | Backend | Migration can never be skipped silently | Phase C `migrateGuard.ts` before and after migrating | Unsafe journal refused | `migrateGuard.test.ts` 8/8; fresh 107-entry run through guard | MEDIUM | P2 | U3 | B-BE; C-IN | VERIFIED | NOT_DEPLOYED | unit + real migrate pass | Deploy | — |
| BE-01 | Backend | API error boundary | `setErrorHandler`, `describeErrorSafely` | No leak on 5xx | `hostileApi.test.ts`, `securityRegression.test.ts` | MEDIUM | — | — | B-BE | VERIFIED | LIVE | unit + PG pass | none | Holds |
| BE-02 | Backend | Authentication on every route | Session/bearer guards | Authenticated or explicitly public | `hostileApi.test.ts`, `catalogueParity.test.ts` | HIGH | — | — | B-BE | VERIFIED | LIVE | unit + PG pass | none | Holds |
| BE-05 | Backend | Fresh migration chain | `migrate.ts`, `migrateRetry.ts` | All apply on an empty DB | 2 Dec full run on fresh PG, 107 migrations | HIGH | — | — | B-BE | VERIFIED | NOT_DEPLOYED | PG pass | Live at 0102 (103) | — |
| BE-06 | Backend | Upgrade tests for data migrations | 13 upgrade files incl. 0103 | Each data migration upgraded with rows | 0103 5/5; none for 0104-0106; no rehearsal | MEDIUM | P2 | U3 | B-BE; C-IN (not done) | PARTIALLY_IMPLEMENTED | N/A | 0103 pass | 0104/0105/0106 tests; restored-dump rehearsal | Deploy risk |
| BE-08 | Backend | Migration deadlock retry | `migrateRetry.ts` | Retry 40P01 only | `migrateDeadlockRetry.test.ts` | LOW | — | — | B-BE | VERIFIED | LIVE | PG pass | none | — |
| BE-11 | Backend | Transactions, binding, idempotency | `withUser.ts`, locks, keys | One bound transaction; no duplicates | `userBinding.test.ts`, `concurrency.test.ts` | HIGH | — | — | B-BE | VERIFIED | LIVE | PG pass | none | Holds |
| BE-12 / TG-12 | Backend | Durable intake outbox | 0012/0013, outbox worker | Exactly once, recoverable | `durableIntake.test.ts`; live 146/146 COMPLETED | HIGH | — | — | B-BE; B-AI | VERIFIED | LIVE | PG pass | none | Holds |
| BE-13 | Backend | BullMQ lock/stall policy | `QUEUE_POLICIES` | Locks kept; crashed job recovered once | `r3BullmqLocks.test.ts` in crash suite (2 Dec: 20 pass, 1 skip) | MEDIUM | — | — | B-BE | VERIFIED | LIVE | crash suite pass | none | Holds |
| BE-15 | Backend | Redis job retention, memory bound | Phase C `queue-retention-v1`; maxmemory noeviction on new/tuned Redis | Jobs pruned, memory bounded | `queueRetention.test.ts` 4/4 (source checks) | LOW | P3 | U3 | B-BE; C-IN | IMPLEMENTED_NOT_VERIFIED | NOT_DEPLOYED | unit pass | `redis_tune` never run; pruning not observed | — |
| BE-16 / BR-11 | Backend | No intake lost when Redis restarts | AOF, outbox reconciler, step 45 listeners | Queue rebuilt from PG | `outageSurvival.test.ts` 1/1 (accepted messages completed once); `failureHandling.test.ts` | MEDIUM | P2 | U3 | B-BE; B-IN; C-IN | VERIFIED | NOT_DEPLOYED | real-process pass | Deploy (step 45 listeners) | — |
| BE-17 | Backend | Rate limiting with degraded mode | `rateLimit/*` | Redis failure reported | `rateLimitRedis.test.ts` | MEDIUM | — | — | B-BE | VERIFIED | LIVE | PG/Redis pass | none | — |
| BE-18 | Backend | Scheduler durable slots | `services/scheduler` | One run per slot | `r3Scheduler.test.ts`, `schedulerProviderFree.test.ts` | HIGH | — | — | B-BE | VERIFIED | LIVE | PG pass | none | Holds |
| BE-19 | Backend | Ops alerts watch every queue | Phase C `OPS_ALERT_QUEUES` adds `web_crawl_queue` | Every queue watched | `queueRetention.test.ts`; `r3Scheduler.test.ts` | LOW | P3 | U3 | B-BE; C-IN | VERIFIED | NOT_DEPLOYED | unit + PG pass | Deploy | — |
| BE-21 | Backend | Heartbeats and progress health | `startHeartbeat` | Stuck component visible | `r3OpsDatabase.test.ts`, `replacedInstances.test.ts` | MEDIUM | — | — | B-BE | VERIFIED | LIVE | PG pass | none | Holds |
| BE-24 | Backend | Audit hash chain and verifier | 34 chains, DDL watch | Tamper/gap detected | `auditChain.test.ts` 256/256 | CRITICAL | — | — | B-BE | VERIFIED | LIVE | PG pass | none | Holds |
| BE-25 | Backend | Periodic live chain verification | Phase C launcher `audit-verify`, daily timer template, 2 alert rules | Daily verification on live | `auditVerifyAlerts.test.ts` unit 4/4 + PG 1/1 | MEDIUM | P2 | I5 | B-BE; C-IN | IMPLEMENTED_NOT_VERIFIED | NOT_DEPLOYED | unit + PG pass (alerts) | Command never executed; DDL watch on live unknown; timer not installed | No live verification since 21 Nov |
| BE-29 | Backend | Retention for messages and personal data (GR-13) | none | Schedule + tested purge | register GR-13 | MEDIUM | P2 | D14 | B-BE | BLOCKED_USER_DECISION | N/A | n/a | Retention policy | Unbounded growth |
| BE-30 | Backend | Ops retention prune | `pruneOps`, daily job | Old rows pruned | unit only | LOW | P3 | — | B-BE | IMPLEMENTED_NOT_VERIFIED | LIVE | unit pass | No PG test | — |
| BE-34 | Backend | Graceful shutdown | API hook; worker closes pools | In-flight work finishes | `shutdown.test.ts` | LOW | P3 | — | B-BE | IMPLEMENTED_NOT_VERIFIED | LIVE | unit pass | Worker does not await loops | — |
| BE-35 | Backend | Mail delivery reliability | `mail/delivery.ts` | No lost/duplicated mail | `delivery.test.ts` | LOW | P3 | SMTP | B-BE | IMPLEMENTED_NOT_VERIFIED | LIVE | unit pass | SMTP relay (FE-21) | — |
| BE-36 | Backend | Per-role timeouts | Role scripts | Runaway queries cut | role scripts read | LOW | P3 | — | B-BE | IMPLEMENTED_NOT_VERIFIED | LIVE | n/a | Assert in verify-db | — |
| BE-38 / TG-03 | Backend | Capture to ingest; raw preservation with provenance | Capture service, internal ingest, hash chain | Stored once with provenance | `captureEndToEnd.test.ts`; live 126 messages | HIGH | — | — | B-BE; B-AI | VERIFIED | LIVE | PG pass | none | Holds |

### 4.5 Security and access control (33)

| Gap ID | Domain | Feature or requirement | Current implementation | Expected behaviour | Evidence | Severity | Priority | Dependencies | Assigned agent | Status | Live | Test status | Remaining blocker | Readiness impact |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| SE-01 | Security | Password hashing, throttling | scrypt; BFF throttle | Slow hash, bounded tries | `passwordHardening.test.ts`, `r2LoginBoundary.test.ts` | LOW | — | — | B-SE | VERIFIED | LIVE | unit + PG pass | none | Holds |
| SE-02 | Security | Database-bound identity (F5) | 0049 doors | Bind only from a live token | `r2TenancySweep.test.ts` | LOW | — | — | B-SE | VERIFIED | LIVE | PG pass | none | Holds |
| SE-03 / BE-09 | Security | RLS on every owner table | Forced RLS, canonical policies | Trader A never reads B | `r2TenancySweep` 25/25, `tenTraderIsolation`, `auditTenancy`, `r2LegacyIsolation` | CRITICAL | — | — | B-SE; B-BE | VERIFIED | LIVE | PG pass | 0105/0106 refinements not live | Holds |
| SE-04 | Security | BFF allow-list, origin, CSRF, cookies | `frontend/src/bff/*` | No generic proxy | 7 BFF test files | LOW | — | — | B-SE | VERIFIED | LIVE | unit pass | none | Holds |
| SE-06 | Security | No committed secrets | `secret-scan.mjs` | Clean scan | 3315 files, 0 findings | LOW | — | U1 | B-SE | VERIFIED | N/A | scan pass | none | Repo is public (U1) |
| SE-07 | Security | F1 platform policies owner-only (API) | Step 45 SUPER_ADMIN checks | Plain admin 403 | `autoRulesApi`, `emergencyPolicy`, `managementPolicy` integration | MEDIUM | P2 | U3 | B-SE | IMPLEMENTED_NOT_VERIFIED | NOT_DEPLOYED | PG pass (full run) | Deploy | Live: any admin edits platform policies |
| SE-08 | Security | F1 in the database | Phase C 0106 `twins_platform_policy_guard` | DB refuses non-owner version | `phaseCSecurityGuards.test.ts`; policy suites 7/7, 6/6, 3/3, 3/3 | MEDIUM | P2 | U3 | B-SE; C-SE | VERIFIED | NOT_DEPLOYED | PG (C) pass | Deploy | — |
| SE-09 / BE-04 | Security | APP_ENV fail-closed | Phase C: unset APP_ENV = development only if NODE_ENV dev/test | Role checks never skipped by accident | `config.test.ts` 10/10 | MEDIUM | P2 | U3 | B-SE; B-BE; C-SE | VERIFIED | NOT_DEPLOYED | unit pass (pure) | Deploy | — |
| SE-10 | Security | F3 admin user list and audit scoped (API) | Step 45 `adminReads.ts`, `adminObservability.ts` | Admin sees own traders only | `api-contracts/adminReads.test.ts`, `adminObservability.test.ts` | MEDIUM | P2 | U3 | B-SE | IMPLEMENTED_NOT_VERIFIED | NOT_DEPLOYED | PG pass (full run) | Deploy | Live leaks e-mails and audit between admins |
| SE-11 / BE-10 | Security | F3 database policies; admin tenancy (0105) | 0105 policies with `twins_manages_trader` | Per-admin reads | `auditTenancy.test.ts` 9/9 | MEDIUM | P2 | U3 | B-SE; B-BE | IMPLEMENTED_NOT_VERIFIED | NOT_DEPLOYED | PG pass | Deploy; performance unmeasured | Live leak |
| SE-13 | Security | Bot doors not callable by the API role | Phase C `twins_trader_bot` role, `trader-bot-role.sql`, 0106 revokes, 4th pool | Only the bot binds through a link | `traderBotRuntimeRole.test.ts` 7/7, `phaseCSecurityGuards.test.ts`, `r2TenancySweep` 25/25 | MEDIUM | P2 | U3, A4 | B-SE; C-SE | VERIFIED | NOT_DEPLOYED | PG (C) pass, real roles | Deploy; launcher `up` not executed; staging/prod compose lack the pool | Must ship with 0105 |
| SE-14 | Security | Bot credential door | `twins_trader_bot_credential()` now on bot role only | Only the bot's ciphertext | `traderBotRuntimeRole.test.ts`, `phaseCSecurityGuards.test.ts` | LOW | P3 | U3 | B-SE; C-SE | VERIFIED | NOT_DEPLOYED | PG (C) pass | Deploy | — |
| SE-15 | Security | F9 audit attribution | 0105 `audit_events_insert` | Append only as yourself | `auditTenancy.test.ts:77-82` | LOW | P3 | U3 | B-SE | IMPLEMENTED_NOT_VERIFIED | NOT_DEPLOYED | PG pass | Deploy; RLS not FORCED; `entity_id` unconstrained | — |
| SE-16 | Security | Unbound API transactions read every audit row | 0087/0105 branch 1 | API reads only through a bound admin | `auditReadSurface.test.ts` (static) | LOW | P3 | — | B-SE; C-SE (not done) | PARTIALLY_IMPLEMENTED | LIVE | unit pass | Governed object rebaseline | — |
| SE-17 | Security | F10 STARTTLS injection | `smtp.ts` rebind | Pre-TLS data refused | `mail.test.ts` | LOW | P3 | U3 | B-SE | VERIFIED | NOT_DEPLOYED | unit pass | Deploy | — |
| SE-18 | Security | API loopback default | `HOST ?? 127.0.0.1` | No LAN exposure | Phase C `apiLoopbackDefault.test.ts` 2/2 | LOW | P3 | U3 | B-SE; C-SE | VERIFIED | NOT_DEPLOYED | unit pass | Deploy (launcher already sets HOST) | — |
| SE-22 | Security | F8 lockout lets anyone lock the owner out | Hard per-account lock | Delay, per-client buckets | code read | LOW | P3 | owner policy | B-SE | NOT_IMPLEMENTED | N/A | n/a | Lockout decision (not in decision register) | Matters once exposed |
| SE-23 | Security | F11 news feed DNS rebinding | Resolve then fetch | Pinned egress client | code read | LOW | P3 | — | B-SE; C-SE (out of area) | NOT_IMPLEMENTED | N/A | n/a | Use `EgressHttpClient` | Matters when NW-02 on |
| SE-24 | Security | F12 canary password off the command line | Phase C `--env-file <(printf …)` | Not in `ps` | `bash -n` only | LOW | P3 | — | B-SE; C-SE | IMPLEMENTED_NOT_VERIFIED | NOT_DEPLOYED | syntax only | Launcher not executed | — |
| SE-26 | Security | F15 dependency advisories | 8 moderate (minimatch via Crawlee) | 0 known advisories | npm audit | LOW | P3 | — | B-SE; C-SE (out of area) | NOT_IMPLEMENTED | N/A | n/a | Root `overrides` not added | Unreachable today |
| SE-28 | Security | F17 Kite token at rest | Vault envelope, Keychain ring | Extraction needs the ring | STEP45 review #17 | INFO | P3 | — | B-SE | DEFERRED_WITH_REASON | LIVE | n/a | Inherent | — |
| SE-29 | Security | Platform tables writable by the API role | Phase C 0106 `twins_platform_table_guard` on 5 tables | Admin/system-only writes in the DB | `phaseCSecurityGuards.test.ts`; 25 regression suites | LOW | P3 | U3, A3 | B-SE; C-SE | VERIFIED | NOT_DEPLOYED | PG (C) pass | Deploy; data-plane tables follow-up (§6) | — |
| SE-30 | Security | `users` / `user_sessions` without RLS | Column grants | Login behind a door | R2 T-05 | LOW | P3 | D-R2-4 | B-SE | BLOCKED_USER_DECISION | LIVE | n/a | D-R2-4 (not in decision register) | — |
| SE-31 | Security | Contract master import bounded and owner-gated | Step 45 import; Phase C apply owner-only | Bounded, strict, owner-gated | `contractMasterOwnerGate.test.ts` 2/2; `contractMaster.test.ts` 6/6 | LOW | P3 | U3, A2 | B-SE; C-SE | VERIFIED | NOT_DEPLOYED | unit + PG pass | Deploy; stub lacks 403 | — |
| SE-32 | Security | Stop-entry request validation | `stopEntryWithinPlan`, 0103 trigger | Strict, within plan | `executeStopEntry.test.ts`, `stopEntryRules.test.ts`, 0103 test | LOW | P3 | U3 | B-SE | VERIFIED | NOT_DEPLOYED | unit + PG pass | Deploy | — |
| SE-33 | Security | Telegram capture service (Python) | Internal network, safelog, 0700 session | Internal-only egress, no secret in logs | Python suite 135/135 | LOW | — | — | B-SE; C-AI | VERIFIED | LIVE | Python pass | C changes need image rebuild | Holds |
| SE-34 | Security | Approval bot | HMAC callbacks, one approver | Signed callbacks only | code read | LOW | P3 | AR-10 | B-SE | IMPLEMENTED_NOT_VERIFIED | N/A | not run | Tests not run; bot not running | — |
| SE-35 | Security | Playwright crawl mode egress | `webintel/browser.ts` | All traffic via pinned egress | code read | LOW | P3 | NW-06 | B-SE | IMPLEMENTED_NOT_VERIFIED | LIVE | not run | Crawling off | — |
| SE-37 | Security | BFF body read without Content-Length | Phase C `readBodyBounded` streaming cap | Stream with byte cap | `bodyLimit.test.ts` 5/5 | LOW | P3 | U3 | B-SE; C-FE | VERIFIED | NOT_DEPLOYED | unit pass | Deploy; not run under Node server | — |
| SE-38 | Security | Independent third-party review (XC-09) | Two automated passes | External review | — | MEDIUM | P2 | reviewer | B-SE | BLOCKED_EXTERNAL | N/A | n/a | Engage reviewer (not in decision register) | Production gate |
| SE-39 / BE-37 | Security | Step 45 (0103-0105) + Phase C (0106) live | Not deployed | Rehearsed on restored dump, deployed | `DEPLOY_P44_2026-11-29.md`; commit 9282a53 | MEDIUM | P1 | U3, BE-06, BR-06 | B-SE; B-BE | BLOCKED_USER_DECISION | N/A | n/a | Owner `up`; rehearsal first | Every NOT_DEPLOYED fix waits on it |
| SE-40 | Security | Live cookie mode `dev` | Loopback only | Host mode with https when exposed | launcher | LOW | P3 | IN-15 | B-SE | DEFERRED_WITH_REASON | LIVE | n/a | Loopback by design | HIGH if exposed |
| SE-41 | Security | Host posture (FileVault, firewall, Keychain) | Owner's Mac | Encrypted, firewalled | not checkable | MEDIUM | P2 | owner | B-SE | BLOCKED_INFRASTRUCTURE | N/A | n/a | Owner confirms | Unknown |

### 4.6 AI, research and learning, including Telegram and news (57)

| Gap ID | Domain | Feature or requirement | Current implementation | Expected behaviour | Evidence | Severity | Priority | Dependencies | Assigned agent | Status | Live | Test status | Remaining blocker | Readiness impact |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| TG-01 | AI | Read-only capture, TDLib allowlist | `twins_capture/tdlib.py` | Only read requests | Python suite; live READY | LOW | — | — | B-AI | VERIFIED | LIVE | Python pass | none | Holds |
| TG-02 | AI | History backfill depth and rate | Bounded window | Owner depth with rate limits | GR-16 TG-02 | MEDIUM | P2 | D-038 | B-AI | BLOCKED_USER_DECISION | LIVE | n/a | Depth/rate decision | — |
| TG-02b | AI | Failed backfill names a cause | Phase C fixed codes in `control.py`; API `backfill.error` | Specific code, retryable | `test_control.py` (135/135); `dataPlatform.test.ts` 11/11 | MEDIUM | P2 | capture rebuild | B-AI; C-AI | PARTIALLY_IMPLEMENTED | NOT_DEPLOYED | Python + unit pass | UI does not show it; `last_error_code` generic; 27 Nov cause undiagnosed | — |
| TG-04 | AI | Edits stored as revisions | `telegramRevisions.ts` | Nothing overwritten | `revisions.test.ts` | LOW | — | — | B-AI | VERIFIED | LIVE | PG pass | none | Holds |
| TG-05 | AI | Deletions recorded | `captureEvents.ts` | Every deletion recorded | live 28 observed | LOW | P3 | Telegram limit | B-AI | BLOCKED_EXTERNAL | LIVE | n/a | Platform limit | — |
| TG-06 | AI | Replies and forwards linked | `mapping.py` | Structure kept | `replyTo.test.ts` | LOW | — | — | B-AI | VERIFIED | LIVE | unit pass | none | — |
| TG-07 | AI | Duplicate capture handling | Idempotency keys | Stored once | `ingestion/telegram.test.ts` | LOW | — | — | B-AI | VERIFIED | LIVE | PG pass | none | — |
| TG-08 | AI | Follow-ups linked to the claim | 0097 | Replies linked once | `followUps.test.ts` | LOW | — | AI-18 | B-AI | VERIFIED | LIVE | PG pass | Cycle off | — |
| TG-09 | AI | Timestamps and timezones | timestamptz; calendar | Times kept separately | GR-16 | LOW | — | — | B-AI | VERIFIED | LIVE | unit pass | none | — |
| TG-10 | AI | Human-labelled parser accuracy pilot | Blind labelling, 0096 | 97 labelled; kappa | `messageLabels.test.ts`; live 0 labels | HIGH | P1 | D12 | B-AI | BLOCKED_USER_DECISION | LIVE | PG pass | Owner draws and labels 97 | Parser accuracy unknown |
| TG-11 / SE-36 | AI | Untrusted text never an instruction | `sanitize.ts`, gateway fence, no tools | Text never becomes instruction | `gateway.test.ts`, `hostileUntrustedInput.test.ts` | LOW | — | — | B-AI; B-SE | VERIFIED | LIVE | unit pass | ASCII-only fence strip | Holds |
| TG-14 | AI | Capture gap and delay detection | `captureCoverage.ts` | WARNING alerts | `captureCoverage.test.ts` | LOW | — | IN-08 | B-AI | VERIFIED | LIVE | PG pass | Alert destination | — |
| TG-16 | AI | Channel registry | 0083 | Only verified channels | `dataPlatform.test.ts` | LOW | — | — | B-AI | VERIFIED | LIVE | PG pass | none | — |
| TG-17 | AI | Channel trust class | All UNVERIFIED | Assessed trust | live | MEDIUM | P2 | outcomes | B-AI | DEFERRED_WITH_REASON | LIVE | n/a | Needs outcomes | — |
| TG-18 | AI | Capture egress via proxy only | Phase C `egress_check_for`: direct Telegram probe must fail | TDLib cannot bypass proxy | `test_service.py` +4 (135/135) | LOW | P3 | capture rebuild | B-AI; C-AI | IMPLEMENTED_NOT_VERIFIED | NOT_DEPLOYED | Python pass (no container) | Container-level run | — |
| TG-19 / SE-12 | AI | Trader bot under its runtime role | Step 45 doors; Phase C bot role | Bot binds only the linked trader | `traderBotRuntimeRole.test.ts` 7/7 | MEDIUM | P2 | U3, A4, SE-13 | B-AI; B-SE; C-SE | BLOCKED_USER_DECISION | NOT_DEPLOYED | PG pass | Deploy; full Approve-to-paper path under bot role not run | Bot fails closed live |
| TG-20 | AI | Parser extraction (CL-03) | v4 parser; Phase C read-only re-parse report | High recall; ambiguity refused | `reparseReport.test.ts` unit 7/7 + PG 2/2 | HIGH | P1 | TG-10 | B-AI; C-AI | PARTIALLY_IMPLEMENTED | NOT_DEPLOYED | unit + PG pass | Report not run on live; accuracy needs TG-10 | 16 of 19 claims from v3 |
| TG-21 | AI | Message typing (CL-01) | `messageTypes.ts` | Uncertain = UNCLASSIFIED | `messageTypes.test.ts` | MEDIUM | — | TG-10 | B-AI | VERIFIED | LIVE | unit pass | Real accuracy (TG-10) | — |
| TG-22 | AI | Claim is never an order | decision engine | Claim cannot place anything | GR-16 | LOW | — | — | B-AI | VERIFIED | LIVE | PG pass | none | Holds |
| TG-23 | AI | Claim-to-candidate policy | `telegramCandidate.ts` | Deterministic per claim | 5 unit files | LOW | — | — | B-AI | VERIFIED | LIVE | unit pass | none | — |
| NW-01 | AI | RSS/Atom source lifecycle | `sourceService.ts`, licence gate | Polite, licensed collection | `ingestion/news.test.ts`, `sourceLifecycle.test.ts` | MEDIUM | — | NW-02 | B-AI | VERIFIED | LIVE | PG pass | 0 runs live | — |
| NW-02 | AI | Scheduled RSS collection (off) | Phase C `feedSchedule.ts` (`nw02-feed-schedule-v1`) | Due feeds collected with back-off | `feedSchedule.test.ts` unit 12/12 + PG 5/5 | MEDIUM | P2 | D8, U3 | B-AI; C-AI | VERIFIED | NOT_DEPLOYED | unit + PG (C) pass | D8 switch; never ran in a live API process | — |
| NW-03 | AI | Official sources PIB / RBI / SEBI | Catalogue blocks them | Collected under permission | catalogue | MEDIUM | P2 | publishers | B-AI | BLOCKED_EXTERNAL | LIVE | n/a | Written permission | No official evidence |
| NW-04 | AI | Moneycontrol STOP | Catalogue NOT_PERMITTED | Never collected | `termsApproval.test.ts` | LOW | — | — | B-AI | VERIFIED | LIVE | unit pass | none | Holds |
| NW-05 | AI | Web crawler governance | `webintel/*`, 0079-0081 | Approved rules only | webintel unit + 4 PG files | LOW | — | — | B-AI | VERIFIED | LIVE | PG pass | none | — |
| NW-06 | AI | Live website crawling | Switch off | Approved sources crawled | live off; connection FAILED | LOW | P3 | D11 | B-AI | BLOCKED_USER_DECISION | LIVE | n/a | Owner approves source and switch | — |
| NW-07 | AI | Evidence ledger immutability | 0082 triggers | Content never changed | `phase31GapClosure.test.ts` | LOW | — | — | B-AI | VERIFIED | LIVE | PG pass | none | Holds |
| NW-08 | AI | Telegram NEWS route to ledger | `telegramNews.ts` | Deduplicated evidence | unit; live 75 rows | LOW | — | — | B-AI | VERIFIED | LIVE | unit pass | none | Real data flowing |
| NW-09 | AI | News duplicate detection | dedupe hash | Stored once | `news.test.ts`; live 75/75 | LOW | — | — | B-AI | VERIFIED | LIVE | PG pass | Near-duplicates | — |
| NW-10 | AI | Entity resolution to instruments | Alias table; 0 instrument entities | News mapped to instruments | `resolution.test.ts`; live 0 of 75 | MEDIUM | P2 | MD-19 deploy | B-AI; C-AI (not done) | PARTIALLY_IMPLEMENTED | LIVE | PG pass | Seed from contract master | No news-to-instrument link |
| NW-11 | AI | Event classification, Indian vocabulary | Phase C `event-keywords-v2-india` + tags + coverage script | Events typed or null | `indiaEventKeywords.test.ts` 7/7; `events.test.ts` 8/8 | MEDIUM | P2 | D10 | B-AI; C-AI | VERIFIED | NOT_DEPLOYED | unit + PG pass | Live coverage unmeasured; re-typing D10 | 72 of 75 live events untyped |
| NW-12 | AI | Source trust by provenance | `ledgerNews.ts` | Weight by provenance | unit | LOW | — | — | B-AI | VERIFIED | LIVE | unit pass | none | — |
| NW-13 | AI | Source scorecards | `historical/*` | Scored from outcomes | `scorecards.test.ts` | MEDIUM | P2 | outcomes, EX-03 | B-AI | DEFERRED_WITH_REASON | LIVE | PG pass | No outcomes | — |
| NW-14 | AI | Article version history | Website: `CHANGED_AFTER_EVIDENCE` observation linked; RSS: changed item counted duplicate | Changed article kept as linked version | `webIntelPipeline.test.ts` "incremental crawling"; `news/feedSchedule.test.ts` | LOW | P3 | D9 | B-AI; C-AI | BLOCKED_USER_DECISION | LIVE | PG pass | D9: version or keep "never overwrite, never version" | — |
| NW-15 | AI | Ledger to News/Sentiment agent | Export off | Agent reads evidence | live: agent UNAVAILABLE 21/21 | MEDIUM | P2 | D11 | B-AI | BLOCKED_USER_DECISION | LIVE | n/a | Switch on `ledger-export` | News agent idle |
| NW-16 | AI | Historical replay | `quant/replay.ts` | Chronological replay with costs | `r5Intelligence.test.ts` | MEDIUM | — | EX-03 | B-AI | VERIFIED | LIVE | PG pass | No real history replayed | — |
| AI-01 | AI | OpenRouter gateway (D49) | `apps/api/src/ai/*`, 0077 | Only approved models | `d49Router.test.ts`, `aiGovernance.test.ts` | LOW | — | — | B-AI | VERIFIED | LIVE | unit + PG pass | none | Holds |
| AI-02 | AI | $10 monthly hard stop (D50) | DB reservation | No request past the limit | `d50InternalBudget.test.ts`, `platformBudget.test.ts` | LOW | — | — | B-AI | VERIFIED | LIVE | unit + PG pass | none | Holds |
| AI-03 | AI | Per-agent AI budgets | All null | Each agent capped | live | LOW | P3 | D11 | B-AI | BLOCKED_USER_DECISION | LIVE | n/a | Caps before routes | — |
| AI-04 | AI | Model-assisted capabilities | 15 routes, all off | Advisory outputs | live 0 runs | MEDIUM | P2 | D11 | B-AI | BLOCKED_USER_DECISION | LIVE | n/a | Route decision | No AI in use |
| AI-05 | AI | Model output safety (MA-01) | `parseStructured`, advisory | Invalid output refused | `gateway.test.ts` (fake provider) | MEDIUM | P2 | AI-04 | B-AI | IMPLEMENTED_NOT_VERIFIED | LIVE | unit pass | One real-model canary | Never exercised live |
| AI-06 | AI | One budget authority | Phase C: package gateway fixture-only; fence test | No caller bypasses D50 | `gatewayFence.test.ts` 7/7 | LOW | P3 | U3 | B-AI; C-AI | VERIFIED | NOT_DEPLOYED | unit pass (static) | Deploy | — |
| AI-07 | AI | Leftover second OpenRouter connection | `ba0c06a5` row enabled | One connection | live | LOW | P3 | A5 | B-AI | BLOCKED_USER_DECISION | LIVE | n/a | Owner yes to remove | — |
| AI-08 | AI | Research agent engine | registry, orchestrator, observability | Isolated, timed runs | `agentEngine.test.ts`, `agentObservability.test.ts` | LOW | — | — | B-AI | VERIFIED | LIVE | PG pass | none | Holds |
| AI-09 | AI | Research agents producing evidence live | 13 agents; 206 UNAVAILABLE | Findings per candidate | live `agent_runs` | HIGH | P1 | MD-03, NW-15 | B-AI | BLOCKED_EXTERNAL | LIVE | n/a | Fresh market data | Research incomplete |
| AI-10 | AI | Macro agent | `macroGlobal.ts` | FRED context | `calendarMacroAgents.test.ts` | MEDIUM | P2 | EX-07 | B-AI | BLOCKED_EXTERNAL | LIVE | PG pass | FRED key | — |
| AI-11 | AI | Constituents agent | `indexConstituent.ts` | Index-weight impact | `newsConstituentAgents.test.ts` | MEDIUM | P2 | EX-07 | B-AI | BLOCKED_EXTERNAL | LIVE | PG pass | Licensed source | — |
| AI-12 | AI | Regime agent | `regime/*` | Regime from fresh OHLC | unit | MEDIUM | P2 | MD-03 | B-AI | BLOCKED_EXTERNAL | LIVE | unit pass | Market data | — |
| AI-13 | AI | Strength separate from probability | `confidence/score.ts` | Labelled UNCALIBRATED | GR-16 | LOW | — | — | B-AI | VERIFIED | LIVE | unit pass | none | Honest |
| AI-14 | AI | Calibration (RE-05) | `calibration.ts` | Probability after out-of-sample evidence | 1 run, n=0 | MEDIUM | P2 | outcomes | B-AI | DEFERRED_WITH_REASON | LIVE | unit pass | Real outcomes | — |
| AI-16 | AI | Learning engine | `packages/outcomes` | Learns from real outcomes | `stage08*.test.ts` | MEDIUM | P2 | TR-39 | B-AI | DEFERRED_WITH_REASON | LIVE | PG pass | No paper trade yet | Nothing learned |
| AI-17 | AI | Counterfactual reviews | counterfactual-plan-v1 | Owner-scoped what-ifs | `counterfactual.test.ts` | LOW | P3 | D11 | B-AI | BLOCKED_USER_DECISION | LIVE | unit pass | Switch | — |
| AI-18 | AI | Telegram follow-up cycle | `telegramFollowUps.ts` (off) | Cancel withdraws candidate | `followUps.test.ts` | MEDIUM | P2 | D11 | B-AI | BLOCKED_USER_DECISION | LIVE | PG pass | Switch | Source CANCEL ignored |
| AI-19 | AI | Drift monitoring | drift-monitor-v1 | Warns on degradation | unit | LOW | P3 | outcomes | B-AI | DEFERRED_WITH_REASON | LIVE | unit pass | Outcomes | — |
| AI-20 | AI | Signal DNA / knowledge models | `signalKnowledge.ts` | Hypotheses from real history | `signalKnowledge.test.ts` | LOW | P3 | EX-03 | B-AI | DEFERRED_WITH_REASON | LIVE | PG pass | Real history | — |
| AI-21 | AI | Auto-release/auto-execution on uncalibrated strength | 0100, threshold 85 | Threshold rests on evidence | UI states uncalibrated | MEDIUM | P2 | R5, U2 | B-AI | BLOCKED_USER_DECISION | LIVE | n/a | R5 | Paper only |
| AI-22 | AI | Model research synthesis | Routes off | Advisory text | `synthesisTransparency.test.ts` | LOW | P3 | AI-04 | B-AI | BLOCKED_USER_DECISION | LIVE | unit pass | AI-04 | — |

### 4.7 Frontend and user workflows (39)

| Gap ID | Domain | Feature or requirement | Current implementation | Expected behaviour | Evidence | Severity | Priority | Dependencies | Assigned agent | Status | Live | Test status | Remaining blocker | Readiness impact |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| FE-01 | Frontend | Every registry screen renders a real component | Registry 47 + catch-all; Phase C ends in `notFound()` | No placeholder | `registry.test.ts` | LOW | — | — | B-FE; C-FE | VERIFIED | LIVE | unit pass | none | Holds |
| FE-02 | Frontend | Role display gate | `canView`, `BlockedPanel` | Trader never sees admin | `registryAccess.test.ts`, `routeAccess.spec.ts` | LOW | — | — | B-FE | VERIFIED | LIVE | unit pass; e2e rec. 1284 | none | Holds |
| FE-03 | Frontend | D-5 playbook detail gated | `strategies/[id]` `canView` | Matches API D33 | code; `routeAccess.json` | LOW | — | — | B-FE | VERIFIED | LIVE | e2e rec. | none | — |
| FE-04 | Frontend | D-6 favicon | `src/app/favicon.ico` | No console 404 | `routeAccess.spec.ts` | LOW | — | — | B-FE | VERIFIED | LIVE | e2e rec. | none | — |
| FE-05 | Frontend | Relay allow-list equals catalogue equals API | `allowlist.ts`, catalogue | No generic proxy | `catalogueParity.test.ts`, `allowlist.test.ts` | LOW | — | — | B-FE | VERIFIED | LIVE | unit pass | none | Holds |
| FE-06 | Frontend | Write relay strict bodies, CSRF, origin | `WRITE_BODY_SCHEMAS`, `security.ts` | Foreign/unknown refused | `security.test.ts`, `writes.relay.test.ts` | LOW | — | — | B-FE | VERIFIED | LIVE | unit pass | none | Holds |
| FE-07 | Frontend | Session check, middleware, unavailable state | layout, middleware, `serverSession` | 401 to sign-in | `middleware.test.ts`, `handlers.test.ts` | LOW | — | — | B-FE | VERIFIED | LIVE | unit pass | none | Holds |
| FE-08 | Frontend | CSP with nonce | `csp.ts` | Strict CSP | `csp.test.ts`, `security.spec.ts` | LOW | — | — | B-FE | VERIFIED | LIVE | unit pass | none | Holds |
| FE-09 | Frontend | Loading/empty/error/stale states | `ui/state.tsx` | Each state in words | `responsive-a11y.spec.ts`, `control.spec.ts` | LOW | — | — | B-FE | VERIFIED | LIVE | e2e rec. | none | Holds |
| FE-10 | Frontend | React error boundary | Phase C `(shell)/error.tsx`, `error.tsx`, `global-error.tsx`, `<ErrorBoundary>` | Contained error with retry | `errorBoundary.test.tsx` 10/10 | MEDIUM | P2 | U3 | B-FE; C-FE | IMPLEMENTED_NOT_VERIFIED | NOT_DEPLOYED | unit pass; e2e: pending | Next build wiring not exercised | — |
| FE-11 | Frontend | Responsive and axe sweep on every screen | Phase C added 4 screens + axe in 6 specs | Every screen swept | `responsive-a11y.spec.ts` (+48), per-spec (+24) | MEDIUM | P2 | e2e run | B-FE; C-FE | IMPLEMENTED_NOT_VERIFIED | NOT_DEPLOYED | e2e: pending | Run | 4 screens never swept |
| FE-12 | Frontend | Step 45 UI browser-proven | Stop dialog, orders, contract master, stored reconciliation | Browser-proven | `stopEntry.spec.ts`, `step45Data.spec.ts` (C); 4 unit files | MEDIUM | P2 | e2e run, U3 | B-FE; C-FE | IMPLEMENTED_NOT_VERIFIED | NOT_DEPLOYED | unit pass; e2e: pending | Run; deploy | — |
| FE-14 | Frontend | One design system | Inline styles replaced by CSS vars (C); 4 screens on `@/ui/trading` | One system everywhere | Phase C report | LOW | P3 | browser run | B-FE; C-FE | PARTIALLY_IMPLEMENTED | NOT_DEPLOYED | unit pass; visual not checked | Move 4 screens to reference layer | — |
| FE-15 | Frontend | Design docs current | Phase C fixed `design-system.md`, `v10.css`, `allowlist.ts` headers | Docs match code | listed files | LOW | — | — | B-FE; C-FE | VERIFIED | N/A | doc | none | — |
| FE-16 | Frontend | Registry metadata accurate | Phase C removed `gap`/`arrivesIn` and placeholder | No dead fields | `src/nav` 15/15 | LOW | P3 | U3 | B-FE; C-FE | VERIFIED | NOT_DEPLOYED | unit pass | Deploy | — |
| FE-17 | Frontend | Screens walked signed in on live | Only owner admin Hub use | Admin and trader walk each screen | Phase 4 audit U-1 | MEDIUM | P2 | A5 | B-FE | BLOCKED_USER_DECISION | N/A | n/a | Owner signs in; trader Access Code | Live UI unproven |
| FE-18 | Frontend | Admin sign-in | `LoginForm.tsx` | Throttled sign-in | `onboarding.real.spec.ts` 4/4 | LOW | — | — | B-FE | VERIFIED | LIVE | real-stack rec. | none | Holds |
| FE-19 | Frontend | Approve a trader request | `TraderManagementScreen.tsx` | Approve/reject | `onboarding.real.spec.ts` | LOW | — | FE-21 | B-FE | VERIFIED | LIVE | real-stack rec. | none | — |
| FE-20 | Frontend | Issue/replace/revoke Access Code | `TraderManagementScreen.tsx` | Code shown once, hash stored | `trader-management.real.spec.ts` 6/6 | LOW | — | A5 | B-FE | VERIFIED | LIVE | real-stack rec. | Owner issues code | No trader can sign in |
| FE-21 | Frontend | Access Code delivery by e-mail | Local outbox | Trader receives e-mail | FINAL_OWNER_ACTIONS D1 | MEDIUM | P2 | SMTP | B-FE | BLOCKED_EXTERNAL | LIVE | n/a | SMTP account (not in decision register) | Manual delivery |
| FE-22 | Frontend | Risk policy and capital journey | `CapitalRiskScreen.tsx`, forms | First policy, tighten only | `CapitalRiskForms.test.tsx`, `roles.spec.ts`, real limits test | HIGH | P1 | RK-01 | B-FE | IMPLEMENTED_NOT_VERIFIED | LIVE | unit; e2e rec.; e2e: pending | Policy entry (B4) | 0 policies live |
| FE-23 | Frontend | Admin candidate review | `AdminReviewQueue.tsx` | Approve/reject with reason | `adminReview.spec.ts`, `AdminReviewQueue.test.tsx` | MEDIUM | P2 | FE-33 | B-FE | IMPLEMENTED_NOT_VERIFIED | LIVE | unit; e2e: pending | Real-stack run | — |
| FE-24 | Frontend | Auto-release rule and distribution view | `AutoReleaseRule.tsx`, `DistributionScreen.tsx` | Versioned rule; who got what | `autoRules.spec.ts` (+axe C) | MEDIUM | P2 | R5 | B-FE; C-FE | IMPLEMENTED_NOT_VERIFIED | LIVE | e2e: pending | Rule decision | — |
| FE-25 | Frontend | Watch operations | Ops and admin screens | True health | `operations.spec.ts`, `ops.test.tsx` | LOW | P3 | U3 | B-FE | IMPLEMENTED_NOT_VERIFIED | LIVE | unit; e2e: pending | Live re-check after deploy | — |
| FE-26 | Frontend | Trader sign-in | `trader-login` route | Expired/revoked refused | real-stack specs | MEDIUM | — | A5 | B-FE | VERIFIED | LIVE | real-stack rec. | Code not issued | — |
| FE-27 | Frontend | See signals | `SignalsScreen.tsx`, `ApprovalInbox.tsx` | Sized signals | stub specs | MEDIUM | P2 | FE-33 | B-FE | IMPLEMENTED_NOT_VERIFIED | LIVE | e2e: pending | Real-stack run; live data | — |
| FE-28 | Frontend | Approve/reject/withdraw decision | `DecisionActions.tsx` | Confirmed, idempotent | `approvals.spec.ts`, `DecisionActions.test.tsx` | MEDIUM | P2 | FE-33 | B-FE | IMPLEMENTED_NOT_VERIFIED | LIVE | unit; e2e: pending | FE-33 | — |
| FE-29 | Frontend | Paper order (market, limit, stop entry) | `ExecutionPanel.tsx`; new refusal codes not specially shown | Preview, confirm, fill or not filled | `approvals.spec.ts`, `phase2.spec.ts`, `stopEntry.spec.ts` | HIGH | P1 | FE-33, RK-02, MD-03 | B-FE; C-FE | IMPLEMENTED_NOT_VERIFIED | LIVE | e2e: pending | Real stack; live terms and feed | Never a paper order |
| FE-30 | Frontend | Position exit, tighten, cancel | `ManagePositionPanel.tsx` | Realised and unrealised separate | `trade-management.spec.ts`, unit | MEDIUM | P2 | FE-33 | B-FE | IMPLEMENTED_NOT_VERIFIED | LIVE | unit; e2e: pending | FE-33 | — |
| FE-31 | Frontend | Results screens | Portfolio, Performance, Insights, What if | Real figures; labels | stub specs; captured fixtures | LOW | P3 | TR-39 | B-FE | IMPLEMENTED_NOT_VERIFIED | LIVE | e2e: pending | Live data | — |
| FE-32 | Frontend | Telegram link and own auto-execution rule | `TelegramLinkCard.tsx`, `AutoExecutionCard.tsx` | One-time code; paper only | `telegramLink.spec.ts` (+axe C) | LOW | P3 | — | B-FE; C-FE | IMPLEMENTED_NOT_VERIFIED | LIVE | e2e: pending | Run | — |
| FE-33 / CI-05 | Frontend | Real-stack cross-role browser journey | Only onboarding and trader-management real specs; API canary | One journey candidate to closed position | none | HIGH | P1 | fixture price provider on verify instance | B-FE; B-IN; C-FE (not done) | NOT_IMPLEMENTED | N/A | n/a | Backend fixture provider; real-stack run | Money path never run through the UI |
| FE-34 | Frontend | Stub fidelity | Phase C `stubFidelity.test.ts` | Every stub answer parses | 152 of 179 routes parsed, 0 failures | MEDIUM | P2 | — | B-FE; C-FE | PARTIALLY_IMPLEMENTED | N/A | unit pass | 27 routes never answered 200 | — |
| FE-35 | Frontend | Admin intelligence screens | Listed components | Real reads, governed writes | per-screen stub specs | LOW | P3 | live data | B-FE | IMPLEMENTED_NOT_VERIFIED | LIVE | e2e: pending | Live data | — |
| FE-36 | Frontend | Admin policy screens | Emergency, Management, Message labels | Versioned policies, blind labels | own specs (+axe C); unit | MEDIUM | P2 | D-021, D-011 | B-FE; C-FE | IMPLEMENTED_NOT_VERIFIED | LIVE | unit; e2e: pending | Policy choice | — |
| FE-37 | Frontend | Mobile navigation, touch targets | `Shell.tsx`, `mobileNavFor` | ≥44 px targets | `responsive-a11y.spec.ts` | LOW | — | — | B-FE | VERIFIED | LIVE | e2e rec. | none | Holds |
| FE-38 | Frontend | Public onboarding pages accessible | public pages | Axe clean | `onboarding.spec.ts`; live axe 16/16 | LOW | — | — | B-FE | VERIFIED | LIVE | e2e rec. | none | Holds |
| FE-39 | Frontend | Frontend typecheck | `tsconfig.json` | 0 errors | 2 Dec typecheck clean | LOW | — | — | B-FE | VERIFIED | N/A | typecheck pass | none | — |
| FE-40 | Frontend | Learn | `LearnScreen.tsx` | Lessons | `phase2.spec.ts` | LOW | — | — | B-FE | VERIFIED | LIVE | e2e rec. | none | — |

### 4.8 Infrastructure and availability (18)

| Gap ID | Domain | Feature or requirement | Current implementation | Expected behaviour | Evidence | Severity | Priority | Dependencies | Assigned agent | Status | Live | Test status | Remaining blocker | Readiness impact |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| IN-01 | Infra | Production host | Shared, swapping MacBook Air | Dedicated host | brief facts; `docker system df` | CRITICAL | P0 | I1 | B-IN | NOT_IMPLEMENTED | N/A | n/a | Owner picks and pays for a VPS | Not production-capable |
| IN-02 | Infra | Availability ≥ 99 % | none | ≥ 99 % | ~32 h down 30 Nov-2 Dec | CRITICAL | P0 | IN-01, IN-03 | B-IN | NOT_IMPLEMENTED | N/A | n/a | Host and supervision | Repeated outages |
| IN-03 / AR-03 / SE-19 | Infra | Process supervision and restart | Phase C launchd templates, `serve`, `supervise-install` (dry run default) | Restart with backoff; start at boot | `launcherPhaseC.test.ts`; `plutil -lint` | CRITICAL | P0 | I5 | B-IN; B-BE; B-SE; C-IN | IMPLEMENTED_NOT_VERIFIED | NOT_DEPLOYED | unit (dry runs) | Owner installs (I5); launchd behaviour untested | Every crash waits for a human |
| IN-04 | Infra | Auto-start after reboot | `--at-login` option (C); policy "every `up` needs a yes" | Stack returns unattended | `RESTORE_AFTER_REBOOT_2026-11-27.md` | HIGH | P1 | OD-5, I5 | B-IN; C-IN | BLOCKED_USER_DECISION | NOT_DEPLOYED | n/a | OD-5 decision | Reboot = outage |
| IN-05 / BE-22 | Infra | Survive PG/Redis outage without dying | Step 45 outage guard; Phase C readiness | Process logs, survives, recovers | `outageSurvival.test.ts` 1/1 (real API + worker) | HIGH | P1 | U3 | B-IN; B-BE; C-IN | VERIFIED | NOT_DEPLOYED | real-process pass | Deploy; guard's survive branch not hit by the test | Live dies on rejection |
| IN-06 / BE-33 | Infra | Disk guard and alert | Launcher `disk_preflight`; `ops.host.disk_low` | Warn before stop; refuse below 5 GiB | `hostDiskAlerts.test.ts` (PG pass); unit | HIGH | P1 | U3 | B-IN; B-BE | IMPLEMENTED_NOT_VERIFIED | NOT_DEPLOYED | PG pass (alerts); launcher refusal not executed | Deploy; launcher run | Disk-full outage can recur |
| IN-07 | Infra | External dead-man alert | none | External heartbeat alerts on silence | none | CRITICAL | P0 | I2 | B-IN | NOT_IMPLEMENTED | N/A | n/a | Destination and pinger | Outages found by chance |
| IN-08 / BE-20 | Infra | Alert delivery destination (O3) | Relay and senders built; NOT_CONFIGURED | CRITICAL alerts reach a person | `alerting/telegram.test.ts` (mocked) | CRITICAL | P0 | I2 | B-IN; B-BE | BLOCKED_USER_DECISION | LIVE | PG pass (mocked API) | Owner names a destination | Alerts in-app only |
| IN-09 | Infra | Readiness endpoint | Phase C `/health/ready` (DB, Redis, migration head) | Liveness and readiness | `readiness.test.ts` 4/4; driven by outage test | MEDIUM | P2 | U3 | B-IN; C-IN | VERIFIED | NOT_DEPLOYED | unit + real-process pass | Deploy; launcher `wait_for` still uses `/health` | — |
| IN-10 | Infra | Host never sleeps | `caffeinate` by hand | Always-on host | STEP45 §7 | HIGH | P1 | IN-01 | B-IN | NOT_IMPLEMENTED | N/A | n/a | Host | Sleep = outage |
| IN-11 | Infra | Docker VM robustness | Docker Desktop | Native engine on Linux | brief facts | HIGH | P1 | IN-01 | B-IN | NOT_IMPLEMENTED | N/A | n/a | Host | — |
| IN-12 | Infra | Runtime parity | CI matrix now [22, 26]; engines ≥ 22 (C) | Production runs a CI-tested version | `workflow.test.ts` | MEDIUM | P2 | I6 | B-IN; C-IN | IMPLEMENTED_NOT_VERIFIED | NOT_DEPLOYED | unit pass; hosted CI not run | Push (CI-01); frontend engines ≥ 20 | — |
| IN-13 / BE-23 | Infra | Log rotation and hygiene | Docker log caps on new containers (C); one `.prev` per start | Size-capped logs; safe error text | Phase C report | LOW | P3 | — | B-IN; B-BE; C-IN | PARTIALLY_IMPLEMENTED | NOT_DEPLOYED | n/a | Size-based service logs; `describeErrorSafely` in market_queue | — |
| IN-14 | Infra | Memory monitoring | none | Alert on pressure | no rule | MEDIUM | P2 | — | B-IN | NOT_IMPLEMENTED | N/A | n/a | Build probe | — |
| IN-15 / SE-21 / AR-06 | Infra | Production stack: web app, TLS, key ring | Phase C `infrastructure/production/` compose, Caddy, secrets, health checks | Full stack behind TLS | `productionCompose.test.ts` 6/6; `docker compose config -q` | HIGH | P1 | I1 | B-IN; B-SE; B-BE; C-IN | IMPLEMENTED_NOT_VERIFIED | NOT_DEPLOYED | unit + config pass | Never built or run; Caddy digest unpinned; trader-bot pool not wired | No hosted path proven |
| IN-16 | Infra | Staging current and reachable | VPS at a0120d7, unreachable | Tracks HEAD | curl HTTP 000 | HIGH | P1 | IN-01 | B-IN | NOT_IMPLEMENTED | N/A | n/a | Host | — |
| IN-17 | Infra | Image build and provenance | Host-built, no scan | Registry digest and scan | `CI.md` | MEDIUM | P2 | — | B-IN; C-IN (not done) | PARTIALLY_IMPLEMENTED | N/A | n/a | Build/scan job | — |
| IN-18 / SE-27 | Infra | Container hardening and image pins | Phase C caps on Redis and egress proxy; Postgres unchanged; tags not digests | Least capabilities, digests | Redis restart checked on a throwaway | LOW | P3 | — | B-IN; B-SE; C-SE | PARTIALLY_IMPLEMENTED | NOT_DEPLOYED | throwaway Redis checked; egress never run | Digests; Postgres flags; containers recreated only | — |

### 4.9 Backup and recovery (14)

| Gap ID | Domain | Feature or requirement | Current implementation | Expected behaviour | Evidence | Severity | Priority | Dependencies | Assigned agent | Status | Live | Test status | Remaining blocker | Readiness impact |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| BR-01 / BE-26 | Backup | Scheduled local backups | Phase C `backup-scheduled`, daily timer template; readability check | Automatic daily backups | `backupLocal.test.ts` 6/6; `launcherPhaseC.test.ts` | CRITICAL | P0 | I5 | B-IN; B-BE; C-IN | IMPLEMENTED_NOT_VERIFIED | NOT_DEPLOYED | unit pass; launcher not executed | Timer install (I5) | Backups by hand only |
| BR-02 / BE-27 / SE-20 | Backup | Off-host copy of live backups | Pipeline + `offhost-backup` step ("NOT CONFIGURED (O4)") | Daily encrypted copy off the Mac | `offhostBackup.test.ts` (dir store) | CRITICAL | P0 | I3 | B-IN; B-BE; B-SE; C-IN | BLOCKED_USER_DECISION | N/A | PG pass (not off-host) | Destination and production key | One disk failure loses all |
| BR-03 | Backup | Off-host pipeline correctness | Encrypt, upload, re-hash | Proven | `tests/unit/backup/*`, `offhostBackup.test.ts`; R2 run 29 Oct | — | — | — | B-IN | VERIFIED | N/A | unit + PG pass | Synthetic only | — |
| BR-04 | Backup | Cross-host restore drill | `offhost-drill.yml`; Phase C preflight skip | Monthly proof | runs 29 Oct, 2 Nov; 2 Dec missing | HIGH | P1 | BR-02, I6 | B-IN; C-IN | PARTIALLY_IMPLEMENTED | N/A | hosted rec. | Missing run not investigated; real data | — |
| BR-05 | Backup | Same-server restore check | `restore-check`, `vault-check` | Data plus credentials | `RESTORE_AFTER_REBOOT_2026-11-27.md` | — | — | — | B-IN | VERIFIED | LIVE | live rec. | Same disk only | — |
| BR-06 | Backup | Full disaster rehearsal | Phase C `restore-rehearsal` (throwaway container, RTO file), NOT RUN; no from-scratch `dr-rehearsal` | Timed restore on a clean machine | Phase C report §4 | CRITICAL | P0 | BR-02, BR-07 | B-IN; C-IN | PARTIALLY_IMPLEMENTED | NOT_DEPLOYED | not run | Owner's yes to run; clean-host rehearsal | No RTO known |
| BR-07 | Backup | Vault key ring escrow | Keychain only | Escrowed, tested recovery | launcher `vault_init` | CRITICAL | P0 | I4 | B-IN | NOT_IMPLEMENTED | N/A | n/a | Owner chooses escrow | Mac loss = credentials unreadable |
| BR-08 | Backup | Other Keychain secrets | Keychain only | Documented regeneration | `kc_ensure_hex` | HIGH | P1 | — | B-IN | PARTIALLY_IMPLEMENTED | N/A | n/a | Document regeneration | — |
| BR-09 / BE-28 | Backup | Local backup retention | Phase C `local-backup-retention-v1`, default keep all, dry run | Bounded history | `backupLocal.test.ts` (window, floor, `--apply`) | LOW | P3 | D14 | B-IN; B-BE; C-IN | VERIFIED | NOT_DEPLOYED | unit pass | D14 values | 204 MB on a full disk |
| BR-10 | Backup | Backup freshness alert reads real backups | Phase C status file `backup.json` | Alert reflects backups | `backupLocal.test.ts` (format, 0600, last good kept) | MEDIUM | P2 | U3 | B-IN; C-IN | IMPLEMENTED_NOT_VERIFIED | NOT_DEPLOYED | unit pass; launcher not executed | Deploy and first backup | Permanent `status_unavailable` live |
| BR-12 | Backup | Code rollback with matching schema | Pinned copies; forward-only SQL | One-step rollback | `~/.twins-local` listing | MEDIUM | P2 | — | B-IN | PARTIALLY_IMPLEMENTED | LIVE | n/a | Rollback past 0103-0106 = dump restore | — |
| BR-13 | Backup | Point-in-time recovery | none | ≤ 1 h RPO | — | MEDIUM | P2 | IN-01 | B-IN | NOT_IMPLEMENTED | N/A | n/a | Host | — |
| BR-14 | Backup | Volume-loss recovery | Done by hand on 1 Dec | Scripted, rehearsed | backups dir raw tars; `RUNBOOK_OPERATIONS.md` has no volume-loss section | HIGH | P1 | — | B-IN | PARTIALLY_IMPLEMENTED | N/A | n/a | Script and runbook | — |
| BE-07 | Backup | Rollback approach (dump restore) | Pre-deploy dump + `restore-check` | Documented, rehearsed | every `DEPLOY_*.md` | MEDIUM | — | — | B-BE | VERIFIED | LIVE | live rec. | Writes after backup lost | Holds |

### 4.10 Testing, CI/CD and operations (16)

| Gap ID | Domain | Feature or requirement | Current implementation | Expected behaviour | Evidence | Severity | Priority | Dependencies | Assigned agent | Status | Live | Test status | Remaining blocker | Readiness impact |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| CI-01 / AR-07 | Testing | Hosted CI on current code | `ci.yml` jobs incl. outage step (C) | Every commit on a hosted runner | gh: last green 12 Nov; HEAD 152 ahead of `main` | HIGH | P1 | U1, I6 | B-IN; B-BE | BLOCKED_USER_DECISION | N/A | n/a | Owner authorises a push | No independent build |
| CI-02 | Testing | `ci.yml` passes on a hosted runner | Node [22, 26] (C) | Green | local equivalents green 2 Dec | MEDIUM | P2 | CI-01 | B-IN; C-IN | IMPLEMENTED_NOT_VERIFIED | N/A | local pass | Push | — |
| CI-03 | Testing | Frontend workflow | typecheck, lint, unit, build, Playwright | Green | last green 12 Nov | MEDIUM | P2 | CI-01 | B-IN | IMPLEMENTED_NOT_VERIFIED | N/A | local unit pass | Push | — |
| CI-04 / FE-13 | Testing | Playwright e2e at HEAD | 49 spec files (+2 in C), stub API | Green before each deploy | last full 1284/1284 at step 44 | HIGH | P1 | — | B-IN; B-FE | IMPLEMENTED_NOT_VERIFIED | N/A | e2e: pending | Coordinator run in progress | Deploy gate |
| CI-06 / BE-14 | Testing | Crash recovery (SIGKILL) at HEAD | 5 runtime files; execution child fixed in C (runtime safety state) | Recovery without duplicates | crash suite 2 Dec: 20 passed, 1 skipped | HIGH | — | — | B-IN; B-BE | VERIFIED | N/A | crash suite pass | No stop-entry crash case | Holds |
| CI-07 | Testing | Backup/restore tests | `offhostBackup.test.ts` | Green | full run | — | — | — | B-IN | VERIFIED | N/A | PG pass | Dir store only | — |
| CI-08 | Testing | Launcher tests | Phase C `launcherPhaseC.test.ts` (dry runs, text checks) | `up/backup/restore-check` on a verify instance | unit | MEDIUM | P2 | — | B-IN; C-IN | PARTIALLY_IMPLEMENTED | N/A | unit pass | Real launcher job | Launcher changes unproven |
| CI-09 | Testing | CI failure alert | `ci-failure-alert.yml` | Reaches a person | no webhook secret | LOW | P3 | I2 | B-IN | BLOCKED_USER_DECISION | N/A | n/a | O3 destination | — |
| CI-10 | Testing | Branch protection | Policy only; repo public | Enforced | `gh repo view` | MEDIUM | P2 | U1 | B-IN | NOT_IMPLEMENTED | N/A | n/a | Owner setting | — |
| CI-11 / SE-25 | Testing | Actions pinned by SHA | `@v4` tags | SHA pins | workflows | LOW | P3 | network | B-IN; B-SE; C-IN (not done) | NOT_IMPLEMENTED | N/A | n/a | Resolve SHAs online | — |
| CI-12 | Testing | Deployment pipeline | Manual `build-backend` + `up` | Repeatable CD with smoke and rollback | `DEPLOY_P44_2026-11-29.md` | MEDIUM | P2 | IN-01 | B-IN | PARTIALLY_IMPLEMENTED | N/A | n/a | Host | — |
| CI-13 | Testing | Coverage threshold | none | Floor in CI | `CI.md` | LOW | P3 | — | B-IN | NOT_IMPLEMENTED | N/A | n/a | — | — |
| CI-14 | Testing | Ops runbooks | Phase C `RUNBOOK_OPERATIONS.md` (start/stop, supervision, backups, rehearsal, audit, disk, outages, migrations, rollback) | Runbooks incl. disk-full and volume loss | runbook | LOW | P3 | — | B-IN; C-IN | PARTIALLY_IMPLEMENTED | N/A | doc | Volume-loss procedure missing | — |
| BE-31 | Testing | Module-runner sandbox (34 Docker tests) | `dockerDriver.ts` | Hostile modules contained | 34 skipped (image absent); 19 Nov 5/34 | MEDIUM | P2 | I8 (D20) | B-BE | BLOCKED_INFRASTRUCTURE | N/A | skipped | Image download; per-uid limit | Marketplace must stay off |
| BE-32 | Testing | Integration suite stability | 216+ files, serial | Same result every run | 2 Dec run 1: 18 failed; run 2: 0; Phase C fresh run: 2113/0 | MEDIUM | P2 | — | B-BE | IMPLEMENTED_NOT_VERIFIED | N/A | fresh-DB pass | Cause of run 1 not recorded | — |
| BE-39 | Testing | Rehearsal env guard | `envGuard.test.ts` | Runs only in rehearsal | skipped by design | LOW | P3 | — | B-BE | DEFERRED_WITH_REASON | N/A | skipped | none | — |

## 5. Historical gaps re-checked

| # | Item | Status now and evidence |
|---|---|---|
| 1 | Stop-entry orders and the SQL NULL fix | VERIFIED in repo, NOT_DEPLOYED (TR-11): 0103 adds nullable `stop_price` with a NULL-safe CHECK; `migrationUpgrade0103.test.ts` 5/5 (first run in Phase C) and the PG STOP case in `phaseCGuards.test.ts`. Gap ceiling still R2 (TR-12) |
| 2 | Provider quote reconciliation | VERIFIED in repo, NOT_DEPLOYED (MD-13, MD-14): `providerReconciliation.test.ts` 20/20, `storedReconciliation.test.ts`; MATCH on a two-source PG fixture (`secondProvider.test.ts`). Live: NOT_AVAILABLE (one provider, 0 observations) |
| 3 | Second-provider ingestion | VERIFIED in repo, off by default (MD-08): `secondProvider.test.ts` 4/4 with stubbed Upstox HTTP. Upstox keys unverified; no credential (MD-07 BLOCKED_EXTERNAL) |
| 4 | Instrument and contract master | VERIFIED in repo (MD-19): `contractMaster.test.ts` 6/6; apply owner-only (SE-31). Not deployed; no 0104 upgrade test (BE-06); worker source undecided (MD-20); no auto refresh (MD-21) |
| 5 | Disk guard and Docker recovery | IMPLEMENTED_NOT_VERIFIED (IN-06/BE-33): `hostDiskAlerts.test.ts` passes; launcher refusal never executed; not deployed. Docker/volume recovery: runbook §6-7 written, volume-loss procedure missing (BR-14 PARTIAL) |
| 6 | API during a Redis outage | VERIFIED in repo (IN-05/BE-22, BE-16/BR-11): `outageSurvival.test.ts` 1/1, real API and worker survive Redis then PostgreSQL stops; accepted messages completed once. Not deployed |
| 7 | Security hardening | Step 45 F1-F13 plus Phase C SE-08, SE-09, SE-13, SE-29, SE-31, SE-37 VERIFIED in repo (`phaseCSecurityGuards.test.ts`, `traderBotRuntimeRole.test.ts` 7/7, `bodyLimit.test.ts`); all NOT_DEPLOYED. Open: SE-16, SE-22, SE-23, SE-26, SE-25, image digests, SE-38 review |
| 8 | Telegram deployed-role compatibility | TG-19/SE-12 BLOCKED_USER_DECISION (deploy): bot now runs on its own `twins_trader_bot` role; `traderBotRuntimeRole.test.ts` 7/7 under real roles. Full Approve-to-paper path under the bot role not run. Live bot fails closed |
| 9 | Migrations 0103-0106 | All 107 apply on fresh PG (2 Dec full run, `migrateGuard` records 107 of 107). Upgrade test: 0103 only. No restored-dump rehearsal of 0103-0106 (BR-06 not run). Live at 0102. Owner `up` pending (U3) |
| 10 | TG-10 labelling pilot | BLOCKED_USER_DECISION (D12): workflow live since 28 Nov (0096); 0 samples drawn, 0 labels; population still exactly 97. Phase C added the read-only v4 re-parse report (TG-20) |
| 11 | EX-06 invalidation monitoring | PARTIALLY_IMPLEMENTED (TR-23): equity breaches alert; option positions skipped (needs underlying quote mapping, not done in Phase C). Note: register §8 uses EX-06 for notification channels, GR-16 for management policy; the ID is overloaded |
| 12 | PB-01 probability definition | VERIFIED, LIVE (TR-35/AI-15): `probabilityEvent.test.ts`; probability stays null until calibrated (AI-14 deferred) |
| 13 | PL-02 channel-signal plan | VERIFIED in repo (TR-36): `twinsPlan.test.ts`; its "chase: never" is now enforced by TR-08 (`phaseCGuards.test.ts`). Enforcement NOT_DEPLOYED |
| 14 | AI governance and budget | VERIFIED, LIVE (AI-01, AI-02): `d49Router.test.ts`, `d50InternalBudget.test.ts`, `platformBudget.test.ts`; 15 routes all off, 0 runs. AI-06 fence VERIFIED in repo (`gatewayFence.test.ts`). Per-agent caps and routes: D11 |
| 15 | News/RSS lifecycle | VERIFIED, LIVE (NW-01): `ingestion/news.test.ts`, `sourceLifecycle.test.ts` 5/5; 0 collection runs on live |
| 16 | Article version history | BLOCKED_USER_DECISION (NW-14, D9): website changes recorded as linked `CHANGED_AFTER_EVIDENCE` observations (`webIntelPipeline.test.ts`); RSS changed items counted duplicate (`news/feedSchedule.test.ts`). Never overwrites, never versions |
| 17 | Scheduled RSS collection | VERIFIED in repo, off (NW-02): `feedSchedule.test.ts` unit 12/12, PG 5/5. Switch D8; RBI/PIB/SEBI still refused by access reviews |
| 18 | Production hosting | IN-01 NOT_IMPLEMENTED (host decision I1). Production compose written (IN-15) IMPLEMENTED_NOT_VERIFIED: `productionCompose.test.ts` 6/6, `config -q`; never built. Plan: `PRODUCTION_DEPLOYMENT_PLAN.md` |
| 19 | Off-host backups | BLOCKED_USER_DECISION (BR-02, I3): pipeline proven on synthetic data only; Phase C `offhost-backup` step prints NOT CONFIGURED (O4) |
| 20 | Hosted CI | BLOCKED_USER_DECISION (CI-01, U1 then I6): last hosted green 12 Nov (ef028ec); HEAD never run hosted; workflow changes (Node [22, 26], outage step, drill preflight) untested on GitHub |
| 21 | The 34 Docker module-runner tests | BLOCKED_INFRASTRUCTURE (BE-31): skipped on 2 Dec (pinned image absent); 19 Nov 5/34 as shipped, 34/34 with the process limit raised. Needs I8 (download) and D20 (per-uid limit) |
| 22 | Remaining GR requirements | See §5.1 (GR-01..GR-17, EX-01..EX-09) and §5.2 (23 non-verified GR-16 rows) |
| 23 | Every user decision and external dependency | `docs/twins/USER_DECISION_REGISTER.md`: 40 entries (U1-U3, R1-R10, D1-D14, A1-A5, I1-I8). External dependencies: Kite subscription and daily sign-in (MD-03), Upstox credential (MD-07), FRED key and constituents (AI-10, AI-11), SMTP (FE-21), licensed history (MD-37, MD-38), publisher permissions (NW-03), independent reviewer (SE-38), host (IN-01). Missing from that register: see §6.3 |

### 5.1 GR-01..GR-17 and EX-01..EX-09 (`REQUIREMENTS_GAP_REGISTER.md` §8)

| ID | Status now | Evidence / row |
|---|---|---|
| GR-01 provider reconciliation | VERIFIED in repo, NOT_DEPLOYED; live needs a 2nd provider | MD-13, MD-14, MD-08 |
| GR-02 options analytics | IMPLEMENTED_NOT_VERIFIED (OI/IV rank need history); Greeks BLOCKED_USER_DECISION (D9) | MD-33, MD-34 |
| GR-03 correlated candidates | Built and live since 28 Nov; threshold 0.8 owner to confirm; portfolio correlation PARTIAL | RK-10 |
| GR-04 admin manual ideas | Built and live (0090); not separately re-audited | TR-01 |
| GR-05 admin approval gate | IMPLEMENTED_NOT_VERIFIED on live (no real review); gate default O10 | TR-03 |
| GR-06 portfolio stress | IMPLEMENTED_NOT_VERIFIED | RK-18 |
| GR-07 governors | Drawdown IMPLEMENTED_NOT_VERIFIED; exposure governor unused NOT_IMPLEMENTED | RK-08, RK-11 |
| GR-08 gap-through stop exits | VERIFIED, LIVE | TR-18 |
| GR-09 stop-entry orders | VERIFIED in repo, NOT_DEPLOYED (register still says "open") | TR-11 |
| GR-10 code version per run | Built, live since 28 Nov (0092); not re-audited | register §8 |
| GR-11 scheduled canary | Built; never run on the live launcher; scheduling needs a yes | CI-05 (in FE-33 row) |
| GR-12 chain snapshots | BLOCKED_USER_DECISION (switch) | MD-32 |
| GR-13 retention | BLOCKED_USER_DECISION (D14) | BE-29 |
| GR-14 corporate actions | BLOCKED_USER_DECISION (D13) | MD-39 |
| GR-15 freshness thresholds | VERIFIED, LIVE | MD-28, MD-31 |
| GR-16 re-verification | Done 27-28 Nov; 23 non-verified rows in §5.2 | — |
| GR-17 volatility/drawdown inputs | PARTIALLY_IMPLEMENTED; R7 | RK-12 |
| EX-01 fresh market data | BLOCKED_EXTERNAL | MD-03 |
| EX-02 sizing terms and fees | BLOCKED_USER_DECISION (R10) | RK-02/MD-18 |
| EX-03 licensed history | BLOCKED_EXTERNAL | MD-37 |
| EX-04 alert destination | BLOCKED_USER_DECISION (I2) | IN-08/BE-20 |
| EX-05 off-host destination | BLOCKED_USER_DECISION (I3) | BR-02 |
| EX-06 notification channels | BLOCKED_EXTERNAL (Telegram/WhatsApp credentials); no Phase B row | — |
| EX-07 FRED, holidays, constituents | BLOCKED_EXTERNAL / BLOCKED_USER_DECISION | AI-10, AI-11, RK-23/MD-26 |
| EX-08 trader Access Code | BLOCKED_USER_DECISION (A5) | FE-20 |
| EX-09 D9, D18, D19, regime | BLOCKED_USER_DECISION | RK-12, MD-34 |

### 5.2 The 23 non-verified GR-16 rows (`REQUIREMENTS_REVERIFICATION_GR16.md`; RE-19 SUPERSEDED excluded)

| GR-16 ID | GR-16 status | Now | Register row |
|---|---|---|---|
| TG-02 | PARTIAL | BLOCKED_USER_DECISION (D-038) | TG-02 |
| TG-05 | PARTIAL | BLOCKED_EXTERNAL (platform limit) | TG-05 |
| TG-10 | BLOCKED | BLOCKED_USER_DECISION (D12) | TG-10 |
| CL-03 | PARTIAL | PARTIALLY_IMPLEMENTED (re-parse report added) | TG-20 |
| MD-01 | BLOCKED | BLOCKED_EXTERNAL (Kite sign-in) | MD-03 |
| MD-03 (instrument-master feed) | PARTIAL | BLOCKED_USER_DECISION | MD-21 |
| MD-05 (expired options) | PARTIAL | BLOCKED_EXTERNAL | MD-38 |
| EV-03 | BLOCKED | BLOCKED_EXTERNAL | AI-11 |
| RA-01 | BLOCKED | BLOCKED_EXTERNAL (FRED) | AI-10 |
| RA-03 | PARTIAL | BLOCKED_EXTERNAL | AI-11 |
| RA-07 | BLOCKED | BLOCKED_USER_DECISION (owner data: calendar history, NIFTY dataset); no Phase B row | — |
| MA-01 | PARTIAL | IMPLEMENTED_NOT_VERIFIED | AI-05 |
| RE-02 | PARTIAL | BLOCKED_EXTERNAL | AI-09 |
| RE-05 | PARTIAL | DEFERRED_WITH_REASON (outcomes) | AI-14 |
| RE-12 | BLOCKED | BLOCKED_EXTERNAL / BLOCKED_USER_DECISION | AI-10, RK-23/MD-26 |
| RE-13 | PARTIAL | BLOCKED_EXTERNAL / BLOCKED_USER_DECISION | AI-11, NW-15 |
| SZ-01 | PARTIAL | BLOCKED_USER_DECISION (R9 tier rule); no Phase B row | — |
| SZ-14 | PARTIAL | DEFERRED_WITH_REASON (outcomes) | AI-14 |
| XC-03 | PARTIAL | BLOCKED_USER_DECISION / IMPLEMENTED_NOT_VERIFIED | BR-01, BR-02, BE-29 |
| XC-04 | PARTIAL | BLOCKED_USER_DECISION / NOT_IMPLEMENTED | IN-08, IN-07 |
| XC-07 | BLOCKED | BLOCKED_USER_DECISION (terms, legal; I7); no Phase B row | — |
| XC-08 | PARTIAL | BLOCKED_USER_DECISION | CI-01 |
| XC-09 | BLOCKED | BLOCKED_EXTERNAL | SE-38 |

## 6. New gaps found in Phase B/C that were not in any earlier register

### 6.1 New gaps (not in `REQUIREMENTS_GAP_REGISTER.md`, GR-16 or the step 45 documents)

- **Trading and risk:** TR-08 unbounded MARKET entry (CRITICAL); TR-09 midpoint sizing; TR-16 exit orders expiring for good; TR-17 monitor exit race; TR-26 FIXTURE label on every fill; TR-27 late entry fills; TR-28 execution without management; RK-06 realised-only daily loss; RK-07 weekly limit only on the legacy path (corrects the register's RK-05 citation); RK-14 admin ceilings not re-applied; RK-21 approved loss not a true bound. (TR-13 was STEP45 decision 4.)
- **Phase C follow-ups:** decision-engine stop validation still uses the midpoint (`decision/src/engine.ts`); a MARKET entry refused for price on an auto-executed decision is not retried (PC-TR-2); the frontend does not render the new refusal codes `market_price_within_plan`, `price_on_tick_grid`; no stop-entry case in the crash suite; no multi-process race test for TR-16/TR-17.
- **Market data:** MD-05 ticker not wired to the persistent instance (now partly); MD-09 a second source silently disabled context; MD-27 special sessions fail open; MD-29 two disagreeing daily-bar thresholds; MD-42 junk instrument `ONLY`; MD-43 stale owner instructions. Phase C: weekend `feed_stale` noise after deploy (fail-closed MD-27); Upstox index keys unverified; ticker never refreshes 15-minute bars; worker Upstox token from a file rather than the hub.
- **Security:** SE-13 bot doors regress F5 (introduced by 0105, fixed in Phase C); SE-08 F1 not enforced in the DB; SE-29 platform tables without guards; SE-37 unbounded BFF body read; SE-16 unbound audit read residual. Phase C: 15 data-plane tables still writable by an unbound API-role transaction (`instruments`, `signals`, `signal_evidence`, `market_observations`, `macro_observations`, `news_events`, `news_event_instruments`, `telegram_sources`, `telegram_capture_state`, `jobs`, `provider_health`, `quality_assessments`, `analyses`, `decisions`, `opportunity_scans`); the trader-bot pool is not in the staging or production compose; the e2e stub does not model the contract-master 403.
- **Backend:** AR-02 undeclared workspace dependencies; AR-08 no single-worker guard; AR-12 future-dated journal allows a silent skip; BE-15 unbounded Redis jobs; BE-19 `web_crawl_queue` unwatched; BE-25 no live chain verification since 21 Nov; BE-32 18 unexplained failures in run 1; BE-34 shutdown does not await loops; BE-36 role timeouts unasserted.
- **Infrastructure, backup, CI:** IN-04 conflict between auto-restart and "every `up` needs a yes"; IN-12 Node 26 host vs Node 20/22 CI; IN-14 no memory probe; IN-16 staging VPS unreachable; BR-04 missing 2 Dec drill run; BR-07 vault key ring not escrowed; BR-14 volume-loss recovery by hand; CI-10 public repository and no branch protection (U1). Phase C: launcher `wait_for` still uses liveness; `caddy` image digest unpinned; `frontend/package.json` engines still ≥ 20.
- **Intelligence:** TG-02b generic backfill error (27 Nov failure undiagnosed); AI-06 second gateway able to bypass D50; NW-10 0 of 75 events linked to instruments; NW-11 72 of 75 events untyped. Phase C: `backfill.error` not shown in the UI; `telegram_channels.last_error_code` still generic; RSS changed articles are not versioned.
- **Frontend:** FE-10 no error boundary; FE-11 four screens outside the a11y sweep; FE-34 stub drift unchecked (27 relayed routes still uncovered); FE-33 no real-stack money-path journey.

### 6.2 Rows the 2 Dec full run would support re-basing (left unchanged here)

The security and backend audits rated these IMPLEMENTED_NOT_VERIFIED only because step 45 was not deployed. Their named integration tests pass in the 2 Dec full run, so under the Live column they could read VERIFIED / NOT_DEPLOYED. Phase C did not work on them, so their status is unchanged pending the coordinator's call: SE-07 (`autoRulesApi`, `emergencyPolicy`, `managementPolicy`), SE-10 (`api-contracts/adminReads.test.ts`, `adminObservability.test.ts`), SE-11/BE-10 and SE-15 (`auditTenancy.test.ts`), IN-06/BE-33 (`hostDiskAlerts.test.ts`, alert half only).

### 6.3 Decisions named by the audits but missing from `USER_DECISION_REGISTER.md`

SE-22 lockout policy; SE-30 / D-R2-4 login boundary; SE-38 independent review; AR-10 retiring legacy surfaces; MD-20 contract-master source for the worker; MD-21 "refresh from Kite" instruments read; MD-22 year-less expiry (C3); MD-32 option-snapshot cycle switch; FE-21 SMTP provider; TG-02 / D-038 backfill depth; RK-07 weekly limit value; RK-20 action while unmonitored; RK-25 RISK_BREACH action; D-021 and D-011 policy content (only implied by R-rows); O10 review-gate default.
