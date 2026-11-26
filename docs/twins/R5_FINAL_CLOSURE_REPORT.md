# R5 final closure report

**Date:** 2026-11-16 (scope-completion pass; replaces the report of the same name written at the end of the first R5 pass). **Branch:** `feat/master-build`, HEAD `ef028ec` (unchanged). **Nothing was committed, pushed, merged or deployed.**

This report covers all of R5: the first pass (engine, validation, research lifecycle, Quant Lab) and the completion pass (Telegram intelligence, data ingestion, validation-to-opportunity, learning, options foundation, seven screens). The six earlier `R5_*` reports that described these as missing carry a note pointing here.

## A. Overall status

**The R5 scope is IMPLEMENTED and TESTED, and REAL-STACK VERIFIED on PostgreSQL, Redis and a production browser build. Nothing is REAL-DATA VERIFIED,** because the repository holds no real market data, no real channel export and no licensed options history. Every number any test produced comes from synthetic content labelled FIXTURE, and the screens label it the same way.

The four evidence levels used below:

| Level | Meaning here |
|---|---|
| IMPLEMENTED | the code exists and is wired end to end (database, service, API, relay, screen) |
| TESTED | automated tests assert its behaviour; arithmetic is checked against independently calculated answers |
| REAL-STACK VERIFIED | exercised on real PostgreSQL 16 under the real runtime roles, with the real worker code, and through the production frontend build in a browser |
| REAL-DATA VERIFIED | exercised on real market data, a real channel history or real paper outcomes in number |

## B. Capability matrix

| # | Capability | Implemented | Tested | Real stack | Real data | What remains |
|---|---|---|---|---|---|---|
| 1 | Signal-history import (Telegram Desktop export, structured file), owner's rights statement, immutable source text with hash | yes | yes | yes | **no** | a real export from an authorised channel |
| 1 | Reconstruction: originals, updates (entry, stop, target, partial booking, exit, cancellation), result claims, duplicates, late edits, per-record confidence | yes | yes | yes | **no** | accuracy is **not measured**: needs a hand-labelled sample |
| 1 | Replay on the backtest engine's primitives; eleven outcome classes; evidence per signal; channel, style and period analytics | yes | yes, to the paisa | yes | **no** | market data covering the signals |
| 2 | CSV and JSON import through one set of checks; provenance, checksum, duplicate / gap / session / price checks | yes | yes | yes | **no** | a licensed dataset |
| 2 | Provider import interface for Kite, Upstox, Dhan | interface, mappers and route | yes, with test doubles | yes (no call made) | **no** | **BLOCKED**: no external call is authorised; Dhan has no historical adapter |
| 2 | Instrument master with dated terms; master check on import; dated fee schedules | yes | yes | yes | **no** | official lot, tick and charge history |
| 2 | Platform datasets: active ADMIN only, licence metadata mandatory | yes | yes | yes | **no** | a licence to share data with all users |
| 3 | Validation gate in the decision cycle; exact strategy version and report recorded on each decision; expiry; loss of standing | yes | yes | yes, through the real pipeline | **no** | a strategy that has earned a PASS on real data |
| 3 | Configurable gates with versioned policy; gate-sensitivity analysis | yes | yes | yes | **no** | your choice of gates (section H) |
| 4 | Attribution of paper outcomes to the exact strategy version; rolling performance; degradation tests; drift; regime attribution | yes | yes, against independent statistics | yes, with real paper-execution code | **no** | real paper outcomes in number |
| 4 | Suspension and research proposals; human review; version comparison; rollback | yes | yes | yes | n/a | — |
| 5 | Options: contracts in the dated master, historical observations with Greeks basis, coverage view | storage, intake, checks, view | yes | yes | **no** | **BLOCKED**: licensed historical options data |
| 5 | Options-specific calculations (IV surfaces, Greeks, options strategy backtests) | **not built** | — | — | — | deliberately not built: no historical inputs exist to calculate from |
| 6 | Seven screens and the administrator's platform-data screen | yes | yes | production build | fixture content only | — |

## C. What was built in the completion pass

### 1. Telegram historical intelligence

- **Ownership.** A history is imported by its owner with a required statement of their right to use it. It is stored once, private to that user, and never used for anyone else. The browser's own server (the relay) keeps only message ids, times, reply links and text: sender names, sender ids, media and entity fields in a Telegram export are dropped before the request leaves it. This is asserted in the browser test.
- **Reconstruction** (`signal-reconstruction-v1`, `packages/quant/src/signals.ts`). The existing deterministic parser reads the trade fields; no AI is involved. Added: which message is an original, which later messages update it, which repeat it. A follow-up is linked by the reply chain, or when it can only refer to one open signal; otherwise it stays unlinked and is shown as needing review. A level a message does not state stays missing.
- **Edits.** An export holds only the final text. An original edited more than two minutes after posting may show levels changed with hindsight: it is flagged and the replay refuses to score it.
- **Replay** (`signal-replay-v1`, `packages/quant/src/replay.ts`). Runs through the existing run queue, worker, statistics and validation. A signal is scored only on bars that open at or after its own message. Entries follow their stated kind (market, limit, stop, range); the position is split equally across the stated targets; linked updates take effect from the first bar after their own message.
- **What cannot be known is said.** A stop and a target inside one bar is AMBIGUOUS with the stop taken. A signal that cannot be scored honestly is UNVERIFIABLE with one of fourteen reasons, and is counted, never dropped.
- **Claims are not results.** A channel's own "target hit" is stored as a claim, compared with the replay, and reported as agreeing or disagreeing. It never decides an outcome.
- **Not built:** a review screen to resolve "needs review" messages by hand (they are shown and excluded); option signals whose levels are on the underlying rather than the premium are UNVERIFIABLE.

### 2. Historical market data ingestion

- **CSV** goes through the same checks as the canonical file and produces the identical content hash for identical bars. A local time needs the importer's stated timezone; day-first and month-first dates are refused as ambiguous.
- **Provider import.** One interface (`HistoricalCandleSource`) wraps the Kite and Upstox candle adapters; Dhan reports NOT_SUPPORTED. **No source is wired in this deployment**, so the route answers DISABLED and no request leaves the platform. Tests use doubles.
- **Instrument master.** Dated lot size, tick size and segment per instrument; for derivatives the underlying, expiry, strike and option type. Each imported series records whether the master covers it. Bars after a contract's expiry, or prices off its tick grid, refuse the file.
- **Fee schedules.** Dated, validated by the existing fee rule, overlapping periods refused. A replay takes lot size, tick size and charges only from what is saved; the form cannot be submitted without them.
- **Platform data.** Stored with no owner, readable by every user, insertable only while the signed-in user is an active ADMIN. The rule is a database policy, so it holds even if a route were wrong. A licence note of at least 20 characters and the retrieval time are mandatory; simulated data is refused.
- **Not built:** an exchange holiday calendar (a weekday without bars is reported as a possible gap, as before); the CSV kind in the administrator's upload form (the route accepts it).

### 3. Strategy validation and the opportunity engine

- **The gate.** For each (user, independent candidate) the decision cycle looks up the user's strategy for the setup rule that produced the candidate. ELIGIBLE needs a VALIDATED or APPROVED_FOR_PAPER strategy whose current definition holds a PASS report no older than the validity period (180 days by default).
- **Every other case is research-only.** No strategy, RESEARCH, CANDIDATE, VALIDATION_PENDING (which includes insufficient evidence), REJECTED, SUSPENDED, RETIRED and expired validation all give the decision outcome EVALUATION_ONLY, which cannot be approved.
- **What is recorded.** The finding is stored before the decision is made, and the decision carries the exact strategy version id, validation report id and policy version in its provenance, evidence references and versions.
- **Standing can be lost.** When a strategy is suspended, re-versioned or its validation expires, its pending and approved-but-unopened decisions are invalidated on the next cycle. An opened trade keeps the evidence it was opened on and is managed by its own stop and targets.
- **Nothing was relaxed.** The gate can only make an outcome more conservative. The research challenger, the deterministic capital and risk engine, the mandatory stop-loss rule and human approval are unchanged, and a test shows eligibility does not rescue a candidate any of them refuses.
- **Gates are configurable and versioned.** Each gate has an environment variable within bounds; a gate cannot be switched off. A changed policy carries a different version, stored on every report.
- **Sensitivity.** For any completed run the screen shows the verdict under a stricter and a looser value of each gate, and marks a verdict as marginal when one step changes it.
- **Not built:** a gate for Telegram-origin candidates. They are recorded as "not applicable" (see section H).

### 4. Learning and degradation

- **Attribution is exact.** Outcome → the decision it came from → the opportunity link that decision recorded → the strategy version. An outcome whose decision recorded no eligible link is attributed to nothing.
- **A sample, not single trades.** Below 20 attributed outcomes the answer is INSUFFICIENT_DATA and nothing is proposed. A test runs nineteen trades, sixteen of them losses, and shows no finding, no proposal and no state change.
- **Degradation tests** against the validated out-of-sample baseline: win rate outside its confidence interval, mean R below the validated mean, mean R below zero, an implausible losing run, and a CUSUM drift alarm.
- **Causes need evidence.** A loss is labelled "entered worse than planned", "exited beyond the stop" or "a regime that was already negative in validation" only when the recorded prices or regime support it. Otherwise the cause is "uncertain".
- **Proposals, not actions.** The cycle writes findings and proposals. A suspension happens only when a person accepts the proposal with a reason, through the ordinary lifecycle. An accepted improvement proposal creates nothing: the new version is the person's to write and validate.
- **Rollback** adds a new version with exactly an earlier definition. Evidence follows the definition, so a PASS report still within the validity period makes the strategy VALIDATED again, never approved.
- **Not built:** automatic parameter search from learning findings (deliberately: it would change an approved strategy without validation).

### 5. Options foundation

- Option contracts are rows of the dated instrument master. Historical observations (bid, ask, last, volume, open interest and its change, implied volatility, Greeks, underlying price) are stored per contract and time.
- **A current chain is never history.** The file must declare itself a historical archive; a file whose rows are all one moment, taken when it was retrieved, is refused.
- **Greeks need a basis.** PROVIDER_REPORTED, or MODEL_DERIVED with the model named. A database constraint refuses Greeks without one.
- The screen shows coverage in counts and states that real-data validation is BLOCKED. No options result is calculated or shown.

### 6. Screens

| Screen | Address |
|---|---|
| Telegram Intelligence | `/quant/signals` |
| Historical Data Centre | `/quant/data` |
| Strategy Validation | `/quant/validation` |
| Opportunity Validation | `/quant/opportunities` |
| Learning & Performance | `/quant/learning` |
| Degradation Alerts | `/quant/alerts` |
| Options Data Coverage | `/quant/options` |
| Platform Datasets (administrators) | `/admin/datasets` |

All read real backend routes through the relay's strict schemas. The schemas are tested against output captured from the real service. Fixture and simulated content is labelled "NOT MARKET DATA" wherever it appears.

## D. The six tenancy-sweep exceptions and the changed `userBinding` assertion

You asked that these be verified, not trusted. Each is now checked in `tests/integration/quant/r5ReviewedExceptions.test.ts` (definition pinned, behaviour probed as trader A against trader B, unbound, as the worker role, and as the database owner) and in `tests/integration/database/userBinding.test.ts`.

| # | Exception | Verdict | Evidence |
|---|---|---|---|
| 1 | `quant_datasets_read` | **Sound.** | A reads own and platform rows, never B's; an unbound session reads nothing, not even platform rows; no UPDATE or DELETE policy exists |
| 2 | `quant_datasets_insert_private` | **Sound for ownership; one gap found and fixed.** | A cannot create B's, an ownerless or a platform dataset under either role. Gap: see "sealing" below |
| 3 | `quant_bars_read` | **Sound.** | bars follow their dataset's owner key in counts, joins and aggregates |
| 4 | `quant_bars_insert_private` | **Sound for ownership; same gap, fixed.** | A cannot write B-owned or platform-owned bars, nor A-owned bars under another dataset (the composite key refuses) |
| 5 | `quant_backtest_configs_owner_only` | **Sound.** | B's configuration cannot name A's private dataset whichever owner key it claims; own and platform datasets are allowed |
| 6 | key `quant_backtest_configs → quant_datasets` | **Sound only because of row-level security; strengthened.** | see below |

**Two findings, both fixed in migration 0067:**

1. **The foreign key (exception 6) held only under row-level security.** The key named a dataset by id alone; the only thing stopping a cross-user reference was the policy's sub-select. The configuration now carries the dataset's owner key, a composite key proves it, and a CHECK allows only the configuration's own user or PLATFORM. The test repeats the attack as the database owner (a superuser that bypasses row-level security) and the key alone refuses every form of it.
2. **Rows could be added after the fact (exceptions 2 and 4).** The insert policies check ownership only, so an owner could add bars to a dataset after its content hash was stored, or trades to a finished run. Nothing could be changed or removed, but the hash would have described less than the table held. Six triggers now refuse it for every role including the owner: bars, option observations and signals are accepted only in the transaction that creates their parent; trades, statistics and signal outcomes only while their run is RUNNING.

**Purge behaviour (the `userBinding` assertion).**

- The original assertion counted identity rows "older than one day". On a server up for more than a day that also counts the current run's own legitimate rows, so the test failed on the age of the container, not on a defect. Measured at the time of review: the server had been up over a day; the old wording counted 1 row; rows from another server run numbered 0.
- The replacement asserts the purge's own rule (a row from another server run, or the specific stale row). That is correct but, like the original, it used one row that was stale by both rules at once, so neither wording could tell the rules apart.
- A new test isolates each rule: a finished transaction of this server run is removed by the transaction rule alone; a row with a future transaction id from another server run is removed by the boot-time rule alone; a transaction that is still open keeps its identity throughout.
- It also records the observed locking behaviour: rows being purged by a still-open binder are skipped, not waited on, by a concurrent binder, and are removed by the next bind if the first rolls back.
- **Research rows have no purge.** No runtime role holds DELETE or TRUNCATE on any of the 19 quant tables, the owner's DELETE is refused by the guard, and every key to `users` is ON DELETE RESTRICT. This is by design (results are evidence) and means there is still no retention or erasure path for research data.

**A related finding from the same work:** the test database's owner role is a superuser that bypasses row-level security. Tests that use the owner connection therefore do not exercise the policies. One such test showed a query reading another user's instrument terms. Every store query on a shared table now names its owner explicitly as well as relying on the policy, so a connection that bypasses row-level security still cannot read across users through the store.

## E. Test evidence

| Suite | Result |
|---|---|
| Root typecheck (`tsc -b`) and frontend typecheck | clean |
| Root lint; frontend lint | 0 errors, 1 300 warnings (the count before R5); frontend clean |
| Root unit | **4 733 / 4 733** (306 files) |
| Frontend unit | **522 / 522** (60 files) |
| Integration: PostgreSQL, Redis, Docker, on a database rebuilt from zero with 68 migrations | **1 733 passed, 0 failed, 3 skipped** (140 files, 728 s) |
| Playwright, production build | **577 / 577** (15.3 min) |

These are the final runs, each made alone on the finished tree. Before R5's completion pass the same suites stood at 4 678, 499, 1 688 and 563.

**Two runs failed first. Both were investigated to a root cause; neither was fixed by loosening a test.**

| Run | Failure | Root cause | Fix |
|---|---|---|---|
| Integration, first full run (1 731 passed, 2 failed) | `systemControls.test.ts`: a job held by the kill switch was read as "active" where the test expected "waiting"; the next test failed only because the first had stopped before clearing the switch | A race in the test itself, older than R5 and unrelated to it. While intake is paused the worker takes the job, reads the safety state, refuses it and hands it back every 300 ms; the job is genuinely "active" for the few milliseconds of each read. The test read the state once. Measured on an idle machine: 1 reading in about 68 lands on "active". The file passed 5 of 5 alone | The test now reads the state throughout the two seconds and requires that it is never completed, failed or missing, and is seen handed back. The other assertions (no attempt consumed, no failure reason, nothing written, the outbox row untouched) are unchanged. This is a stricter observation of the same claim |
| Playwright, first full run (575 passed, 2 failed) | (a) after accepting a suspension proposal, the confirmation text was not found; (b) the administrator's navigation list did not match | (a) **A real defect in the new screen.** The confirmation ("the strategy is now suspended") was removed as soon as the list refreshed and showed the recorded decision, so a person could miss what their decision had done. It passed in the earlier single-file run only because the refresh happened to be slower. (b) a pin: the list now includes Platform Datasets | (a) the screen keeps the outcome beside the recorded decision; the component test now refreshes the list with the decision recorded and requires both. (b) the pin was updated |

New tests in the completion pass:

| File | Tests | What it proves |
|---|---|---|
| `tests/unit/quant/r5SignalReplay.test.ts` | 22 | reconstruction and replay; every price, charge and P&L equals a figure calculated independently |
| `tests/unit/quant/r5Intelligence.test.ts` | 33 | CSV, provider mapping, master check, fees, options intake, eligibility, the decision engine with the gate, configurable gates, sensitivity, learning statistics |
| `tests/integration/quant/r5Intelligence.test.ts` | 20 | migration 0067, roles, isolation, replay stored equals the pure engine (same checksum), data centre, platform data, options, the gate under the worker role |
| `tests/integration/quant/r5EndToEnd.test.ts` | 12 | the chain below, through the real pipeline code |
| `tests/integration/quant/r5ReviewedExceptions.test.ts` | 12 | section D |
| `tests/integration/database/userBinding.test.ts` | +1 | the purge, rule by rule |
| `frontend/src/bff/schemas.quantIntel.test.ts` | 8 | relay schemas against captured real output; request bodies rebuilt strictly |
| `frontend/src/components/quant/quantIntel.test.tsx` | 15 | what each screen tells the person, including empty, blocked and refused states, and that a decision's outcome stays visible |
| `frontend/e2e/r5Intelligence.spec.ts` | 14 | the flows in a browser; isolation; 4 widths × 2 themes with accessibility checks on all seven screens |

**End-to-end chains verified on the real stack with deterministic fixtures:**

1. Export file → reconstruction → queued replay → worker → trades, outcomes and statistics stored in one transaction → validation report → the stored checksum equals the pure engine's for the same inputs.
2. Opportunity scan → candidate → research package → risk evaluation → decision cycle with the gate → approval by a person → paper execution → stop or target → recorded outcome → attribution to the strategy version → learning report → degradation finding and suspension proposal → the person accepts → the strategy is suspended → later candidates are research-only → rollback restores a validated definition.

One step in chain 2 is a fixture rather than earned: a PASS validation report is inserted by the test, because no real data exists and the validator, correctly, only ever answers INSUFFICIENT_EVIDENCE on fixtures. The test first proves that honest path, then inserts the report and lets the system lifecycle edge move the strategy.

**Changes to existing tests** (each is a pin that moved with the new routes, screens, migration or policies, one of the reviewed items in section D, or the kill-switch race above): migration count 67 → 68 in seven places; route counts and body values in the contract tests; the relay and navigation pins in the frontend; the tenancy sweep's reviewed-exception list (11 new entries, the renamed key, three more tables with shared rows); the R5 integration test's policy count, trigger list and stored-descriptor expectation, and its platform-dataset seeding (now one transaction, because datasets are sealed); the safety allow-list of files that read decisions (one read-only join added); the administrator navigation list in `roles.spec.ts`; the state sampling in `systemControls.test.ts`. No assertion was weakened.

**Durations.** The integration suite took 854 s on its first run and 728 s on its second; earlier full runs of the smaller suite took between 547 s and 1 292 s on the same machine. The spread follows what else the machine is doing, and every slow file is slow in proportion. No specific regression was found. The new end-to-end file adds about 40 s (it runs some 45 full pipelines and 21 paper trades). The engine benchmark from the first pass was not re-measured.

## F. Migration 0067, verified

Applied from zero together with the 67 earlier migrations on a new database for every full run (68 recorded). Checked by the tests named in section E:

| Property | Evidence |
|---|---|
| Nine new tables; 19 `quant_` tables in all, every one with FORCE row-level security | catalogue query in the integration tests |
| Append-only: UPDATE and DELETE refused for every role, the database owner included | guard trigger on each table; attempts by the owner and by both runtime roles |
| Runtime roles hold SELECT and INSERT only; no DELETE or TRUNCATE; door roles hold nothing | `has_table_privilege` for each table and role |
| No new role, no new grant, no role-script change | role scripts byte-identical to the pre-pass snapshot |
| Owner-only policies on the six private tables; read-own-or-platform, insert-own and insert-platform-only-as-active-ADMIN on the reference tables | stored policy text pinned; behaviour probed |
| Six sealing triggers | an owner cannot add bars, signals, trades or statistics after the fact, under either runtime role or as the database owner |
| Composite dataset-owner key on configurations, with its CHECK | cross-user reference refused by the key alone, with row-level security bypassed |
| Constraints: an ELIGIBLE link must name its version and report; Greeks need a basis; a quote cannot be crossed | direct inserts refused |
| Upgrade path | the upgrade tests bring databases seeded at 0063 and 0064 to the head with 68 migrations recorded; the 0057, 0058 and 0059 tests recognise a database that is behind the 68 |

It changes one column set on a table from 0066 (the owner key on configurations, filled from each row's dataset) and adds triggers to three 0066 tables. 0066 is unreleased, so no deployed database holds rows to convert.

## G. Cross-user isolation, verified

All under the real runtime roles (built from `app-role.sql`, and `app-role.sql` + `system-role.sql`), bound by real session tokens or the worker's binding door.

| Boundary | Result |
|---|---|
| Signal histories, messages, replay outcomes | user B reads none of A's through the service or SQL; B cannot attach a row to A's history, as itself (key refuses) or naming A (policy refuses) |
| Datasets, bars, configurations, runs | as in section D; aggregates and joins cannot cross either |
| Instrument terms, fee schedules, option observations | private rows are the owner's; platform rows are readable by all and writable only by an active administrator; a deactivated administrator loses the door at once |
| Opportunity findings | A's validated strategy never makes B's candidate eligible; neither sees the other's findings |
| Learning findings and reviews | another user cannot read or decide a proposal (not found) |
| Paper-outcome attribution | an outcome whose decision recorded no eligible link is attributed to nothing; another user's outcomes never appear |
| Administrators | an administrator reads no trader's histories, strategies, runs or outcomes; the private routes answer 404 |
| Unbound sessions | read nothing at all, not even platform rows (probed on datasets and bars; the three reference tables carry the same clause in their pinned policies) |
| The browser's relay | refuses an owner field, an unknown field or a malformed upload before the backend is contacted; another user's ids answer 404 |
| The tenancy sweep | all 25 tests pass with the new tables and their 11 reviewed policies listed |

## H. Decisions that are yours

1. **The gate is ENFORCE by default.** From the moment the worker runs with this code, an independently discovered opportunity cannot qualify for approval unless a validated strategy stands behind its setup. With no real data, no strategy can be validated, so **no independent opportunity can qualify today.** That is what the brief asked for, and it is the conservative direction, but it changes what the decision cycle produces. `TWINS_QUANT_OPPORTUNITY_GATE=annotate` records the finding without restricting; `off` removes it.
2. **Telegram-origin opportunities are not gated.** A channel signal is recorded as "not applicable" and continues through research, risk and your approval exactly as before. Gating them on a validated replay of their channel is possible with what is built, but it would stop the product's main path until a channel validates on real data. Not done without your decision.
3. **The gates themselves.** 100 out-of-sample trades, profit factor 1.2, drawdown 25%, three folds, 80% of signals scoreable for a replay, 180 days validity. They are conventions chosen to make weak evidence fail, not derived optima.
4. **Who may load platform data, under which licence.** The mechanism is built; the licence is not something code can supply.
5. **Retention.** Research rows can never be deleted. If a user's data must be erasable, that needs a designed path.

## I. External dependencies

| Need | Unblocks |
|---|---|
| Licensed intraday and daily bars (index and the instruments channels signal), with licence terms | any real backtest, replay or validation |
| Official fee schedules and lot / tick history for the period | charges and sizing on real data |
| An export of an authorised Telegram channel, with the right to use it | real reconstruction and replay |
| A hand-labelled sample of that channel's signals | measuring reconstruction accuracy |
| Licensed historical options data (premium bars, open interest, implied volatility) | options research; option-signal outcomes |
| A connected Kite or Upstox account with historical-data entitlement, and your authorisation for the calls | provider import |
| Real paper outcomes in number (at least 20 per strategy version) | learning on real results |

## J. Safety confirmation

- **Paper only.** No execution code was changed. `liveTradingEnabled` stays false. No broker order path or adapter was added.
- **The decision path is stricter, never looser.** The only change to the decision engine adds a reason to withhold qualification. Sizes, risk checks, the stop-loss rule and approval are untouched.
- **AI overrides nothing.** No AI is used anywhere in R5; every calculation is deterministic.
- **No external or paid call.** No provider, AI or Apify call was made, no data was purchased, and provider import is disabled in the deployment wiring.
- **No fabricated data.** All test content is generated by the tests and labelled FIXTURE; the validator refuses to pass it; the screens label it.
- **No credential requested, read or exposed.**
- **No commit, push, merge or deployment; no staging or production contact.**
- **Untouched:** the role scripts (byte-identical to the pre-pass snapshot), compose and environment files, `.vscode/`, `TWINS_MASTER_SPEC.md`, `TWINS_Planning_Pack/`, `docs/audit-2026-11/`, and `/Users/sara/twins-frontend`.
- **No new database role and no new grant.** The new tables take the generic runtime grants (SELECT and INSERT only).

## K. Changes in the completion pass

29 new files and 51 changed, measured against a snapshot taken before the pass.

| New | Files |
|---|---|
| Migration | `packages/database/drizzle/0067_quant_intelligence.sql` |
| Engine modules | `packages/quant/src/signals.ts`, `replay.ts`, `intake.ts`, `eligibility.ts`, `learning.ts`, `intelligence.ts` |
| Store | `packages/database/src/stores/quantIntelStore.ts` |
| Frontend | seven files under `frontend/src/components/quant/`, `components/admin/AdminPlatformDataScreen.tsx`, `api/quantIntelHooks.ts`, `api/quantIntelTypes.ts`, `bff/schemas.quantIntel.ts` |
| Tests and fixtures | 2 unit, 3 integration, 2 frontend unit, 1 browser spec, three captured fixtures `frontend/e2e/fixtures/r5b.*.json` |

| Changed | What |
|---|---|
| `packages/decision/src/engine.ts`, `cycle.ts` | the optional gate input; recording; loss of standing |
| `packages/quant/src/service.ts`, `validation.ts`, `lifecycle.ts`, `run.ts`, `index.ts` | replay in the run executor; configurable policy; sensitivity; VALIDATED → SUSPENDED by a person; master check and platform import |
| `packages/database/src/stores/quantStore.ts` | platform datasets; replay outcomes in the completion transaction; evidence by definition hash; explicit owner predicates; the composite dataset key |
| `apps/api/src/quantApi.ts`, `index.ts`; `services/worker/src/index.ts` | 19 private and 2 administrator routes; the gate, the policy and the learning cycle |
| `packages/api-contracts/src/catalogue.ts` | 21 catalogue entries |
| Frontend relay, navigation, shell page, Quant Lab, stub | registration of the new routes and screens |
| 20 test and support files | the pins, reviewed items and the two fixes listed in section E |
| Six `docs/twins/R5_*.md` | a note pointing to this report |

**Deployment notes (nothing applied):**

- Apply migrations 0066 and 0067. No role-script change. The worker role needs both role scripts, as today.
- New worker settings, all optional: `TWINS_QUANT_OPPORTUNITY_GATE` (enforce | annotate | off; **enforce when unset**), `TWINS_QUANT_VALIDATION_MAX_AGE_DAYS` (180), `TWINS_QUANT_LEARNING_ENABLED` (false), `TWINS_QUANT_LEARNING_INTERVAL_MS`, and ten `TWINS_QUANT_*` gate values. The API reads the gate and policy settings too, to display them. A malformed value refuses to start.
- The backtest cycle stays off unless `TWINS_QUANT_BACKTESTS_ENABLED=true`.
- No new third-party dependency.

## L. Recommendation

**TWINS is not ready for end-to-end product validation, and the reason is now only data.** The engineering described in the R5 brief is in place and verified on the real stack. What cannot be shown is that any strategy, channel or learning rule works, because nothing real has been put through it.

In order:

1. Supply one licensed index dataset with its fee schedule and contract terms, and run the setup families through walk-forward. This is the first point at which any strategy can earn a verdict.
2. Supply one authorised channel export and a labelled sample. Measure reconstruction accuracy before trusting any replay.
3. Decide the items in section H, the gate default first.
4. Let paper outcomes accumulate before reading anything into the learning screens.

**R6 was not started.**
