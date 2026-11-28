# GR-16: the legacy requirement IDs re-verified, one by one (27 November 2026; updated 28 November 2026 after step 41)

**What this is.** `REQUIREMENTS_TRACEABILITY.md` holds the detailed requirement IDs with statuses from 24–31 October 2026: 130 at the time, 149 today (later stages added rows, and SZ-14 is used twice). This pass re-checks every one against the code as it stands, and names its evidence.

**Evidence base:**
- the repository at the chain tip (`.claude/worktrees/p5-step37`: Phase 5 plus steps 6–41, committed locally, nothing pushed), not the running :3180, which serves the step 36 build (c847ee8, 98 migrations) since the 28 November deploy;
- every cited file, and every cited phrase inside it, was checked to exist by the generator of this page (`327` citations, 0 missing);
- a status of VERIFIED means the behaviour exists in code and an automated test asserts it. Most tests run on real PostgreSQL. They use synthetic fixtures, not real market data.

**Statuses:**
- **VERIFIED:** built and asserted by a test.
- **PARTIAL:** built, with a named gap.
- **MISSING:** not built.
- **BLOCKED:** built or ready, but it waits on something only the owner or an outside party can supply.
- **SUPERSEDED:** replaced by a later design.

## Summary

| Status | October 2026 | 28 November 2026 (step 41) |
|---|---|---|
| VERIFIED | 10 | 125 |
| PARTIAL | 66 | 15 |
| MISSING | 69 | 0 |
| BLOCKED | 1 | 8 |
| SUPERSEDED | 0 | 1 |
| UNVERIFIED | 3 | 0 |
| **Total IDs** | 149 | 149 |

**What is left.** The PARTIAL, MISSING and BLOCKED rows below are the remaining requirement gaps. Each names its gap. Those that need the owner are marked; the rest are internal work, listed in `REQUIREMENTS_GAP_REGISTER.md`.

## Governance

| ID | Requirement | October | Now | Evidence | Gap or note |
|---|---|---|---|---|---|
| GV-01 | Seven authorities are kept structurally separate: sources claim; research proposes; statistics estimate; deterministic policy enforces; the human approves a spe… | PARTIAL | **VERIFIED** | `packages/agents/src/regime/market.ts`<br>`packages/decision/src/revalidate.ts`<br>`packages/quant/src/intelligence.ts`<br>`tests/integration/acceptance/workflow3and4.test.ts`<br>`tests/integration/acceptance/workflow7.test.ts` | Research and learning propose, the risk engine and the stop-loss rule decide deterministically, a person approves, execution acts only on an approved decision; proven end to end in the acceptance tests |
| GV-02 | Missing evidence is never replaced with fabricated facts, probabilities, target levels or assumed fills | PARTIAL | **VERIFIED** | `tests/unit/api/feedAnalytics.test.ts`<br>`tests/unit/quant/regimeRules.test.ts`<br>`tests/integration/quant/sizingTerms.test.ts`<br>`tests/integration/agents/productionAgents.test.ts` | Checked path by path (agents report UNAVAILABLE, analytics UNAVAILABLE with the reason, sizing refuses without terms, regimes NOT_AVAILABLE or UNKNOWN); there is no single global proof, so every new path must keep the rule |

## Telegram intake

| ID | Requirement | October | Now | Evidence | Gap or note |
|---|---|---|---|---|---|
| TG-01 | Authorized, read-only access method with known capabilities | VERIFIED | **VERIFIED** | `services/telegram-capture/twins_capture/tdlib.py` | — |
| TG-02 | History coverage with pagination, checkpoints, retries, rate limits | PARTIAL | **PARTIAL** | `services/telegram-capture/twins_capture/history.py`<br>`tests/integration/telegram/dataPlatform.test.ts` | History is a bounded pilot window (50 messages or 7 days per read) plus the registry's bounded history import; a deeper backfill needs the owner's choice of depth and rate |
| TG-03 | Raw-message preservation and provenance | VERIFIED | **VERIFIED** | `packages/ingestion/src/telegram.ts`<br>`tests/integration/telegram/captureEndToEnd.test.ts` | — |
| TG-04 | Edits preserved as revisions | VERIFIED | **VERIFIED** | `packages/ingestion/src/telegramRevisions.ts`<br>`tests/integration/runtime/revisions.test.ts` | — |
| TG-05 | Deletions observable and recorded (where observable) | PARTIAL | **PARTIAL** | `packages/ingestion/src/captureEvents.ts` | Only deletions Telegram reports while the client is connected are observable (a platform limit, not a missing build) |
| TG-06 | Replies and forwards captured with linkage | MISSING | **VERIFIED** | `services/telegram-capture/twins_capture/mapping.py`<br>`apps/api/src/internalIngestValidation.ts`<br>`tests/unit/telegram/replyTo.test.ts`<br>`services/telegram-capture/tests/test_core.py` | Was MISSING. Forwards (origin only) and, since step 19, same-chat replies are captured as structure (the replied-to message's server id) |
| TG-07 | Duplicate handling | VERIFIED | **VERIFIED** | `packages/ingestion/src/captureEvents.ts`<br>`tests/integration/ingestion/telegram.test.ts` | — |
| TG-08 | Related messages (revision, cancel, exit update, target update, performance claim, commentary) are linked to the correct claim/case; unlinkable messages stay ex… | MISSING | **VERIFIED** | `packages/quant/src/signals.ts`<br>`services/worker/src/telegramFollowUps.ts`<br>`packages/database/drizzle/0097_follow_up_links.sql`<br>`packages/database/src/stores/telegramCandidateStore.ts`<br>`tests/integration/telegram/followUps.test.ts`<br>`docs/twins/PHASE9_STEP33_FOLLOW_UP_LINKS.md` | Imported histories link follow-ups to their claim (with a person's review). Live (steps 19 and 33, the cycle OFF by default): a reply that cancels, exits or changes the entry, stop or targets ends its call, and EVERY reply to a stored claim is linked to it once (relation, the levels its wording names, and what TWINS did), whatever its candidate's state; append-only (0097). A message that is not a reply is never linked by guess: it stays UNCLASSIFIED for a person (step 27). No screen shows the links yet |
| TG-09 | Timestamps and timezone handling | UNVERIFIED | **VERIFIED** | `packages/shared/src/ops/freshness.ts`<br>`packages/shared/src/ops/calendar.ts`<br>`packages/quant/src/types.ts` | Times are timestamptz; IST session dates and the exchange calendar are derived explicitly (the holiday list itself is owner-supplied) |
| TG-10 | Parser uncertainty and manual-review handling | PARTIAL | **BLOCKED** | `packages/signals/src/options/parse.ts`<br>`packages/quant/src/review.ts`<br>`apps/api/src/opsApi.ts`<br>`packages/quant/src/labelling.ts`<br>`packages/database/drizzle/0096_message_type_labels.sql`<br>`apps/api/src/messageLabelsApi.ts`<br>`tests/integration/telegram/messageLabels.test.ts`<br>`frontend/src/components/admin/MessageLabelsScreen.tsx`<br>`docs/twins/PHASE9_STEP32_MESSAGE_LABELS.md` | Ambiguous parses are recorded and refused; imported histories have a person's review queue; step 27 lists the live messages the rules cannot type. Step 32: the human-labelled accuracy workflow is built (a reproducible stratified sample, BLIND labelling by an administrator, agreement / typed accuracy / abstention / per-type / confusion / Cohen's kappa with Wilson intervals; migration 0096 append-only; proved on real PostgreSQL and in the browser). The sample was DECIDED on 28 Nov: a pilot of every stored message (97 at 08:54 UTC, seed tg10-pilot-20261128), shown but not read as evidence. DEPLOYED to :3180 on 28 Nov (0096 live; the screen is ready). The owner decided the pilot: the owner labels all 97, a second administrator the first 50. BLOCKED only on the labelling itself (a person); then a full EVALUATION sample (recommended 300 messages) once enough messages are stored |
| TG-12 | Durable intake: raw event and outbox row persisted in one transaction before acknowledging acceptance; every non-done state has a defined recovery; duplicate re… | PARTIAL | **VERIFIED** | `packages/ingestion/src/intakeOutbox.ts`<br>`tests/integration/outbox/durableIntake.test.ts` | Exactly once, with crash recovery (was PARTIAL in October) |
| TG-11 | Message content treated as untrusted data, never instructions | VERIFIED | **VERIFIED** | `packages/agents/src/sanitize.ts` | — |
| TG-13 | Source time, observed time and ingestion time recorded separately | VERIFIED | **VERIFIED** | `packages/database/src/schema/telegram.ts` | — |
| TG-14 | Delay and capture-gap detection | MISSING | **VERIFIED** | `packages/shared/src/ops/captureCoverage.ts`<br>`packages/shared/src/ops/alertRules.ts`<br>`tests/unit/ops/captureCoverage.test.ts`<br>`tests/integration/ops/captureCoverage.test.ts`<br>`docs/twins/PHASE9_STEP22_CAPTURE_COVERAGE.md` | Step 22: per-channel message-sequence gaps and live capture delay from the stored rows; injected gap and delay fixtures raise a gap record and the ops.capture.gap / ops.capture.delayed warnings (real PostgreSQL, the scheduler's system role). Nothing stored is NOTHING_STORED, never 'no messages'. The warnings fire only once the scheduler runs (A-4) |
| TG-15 | Historical coverage and its limitations recorded per source and range; unobserved deleted content never claimed as recovered | PARTIAL | **VERIFIED** | `packages/historical/src/archiveProfile.ts`<br>`packages/shared/src/ops/captureCoverage.ts`<br>`packages/database/src/stores/captureCoverageStore.ts`<br>`frontend/src/components/ops/OperationsCentreScreen.tsx` | Imported archives are profiled; step 22 adds a live report per channel and capture method: the stored range (time and ids), what each method cannot see, deletions only as observed, and silence shown as silence |

## Claim classification

| ID | Requirement | October | Now | Evidence | Gap or note |
|---|---|---|---|---|---|
| CL-01 | Each message is classified: NEW_SIGNAL / REVISION / CANCEL / EXIT_UPDATE / TARGET_UPDATE / PERFORMANCE_CLAIM / COMMENTARY | MISSING | **VERIFIED** | `packages/quant/src/messageTypes.ts`<br>`tests/unit/quant/messageTypes.test.ts`<br>`tests/integration/ops/captureCoverage.test.ts`<br>`docs/twins/PHASE9_STEP27_LIVE_MESSAGE_TYPES.md` | Step 27: every live message is typed (NEW_SIGNAL, REVISION, CANCEL, EXIT_UPDATE, TARGET_UPDATE, PERFORMANCE_CLAIM, COMMENTARY, UNCLASSIFIED) by the same follow-up wording as imported histories; labelled fixtures (at least 3 per class, engineering fixtures, not a human-labelled accuracy sample) give a diagonal confusion table; uncertain messages are UNCLASSIFIED with a reason, never NEW_SIGNAL |
| CL-03 | Extract underlying, strike, option type, expiry, direction, entry semantics, source SL and targets; flag missing/ambiguous information | PARTIAL | **PARTIAL** | `packages/signals/src/options/parse.ts`<br>`tests/unit/signals/parserV4FillerWords.test.ts` | A deterministic parser (telegram-regex-v4); free-form text outside its grammar is refused, not extracted (model extraction is off) |
| CL-04 | A parsed claim is not an executable order | VERIFIED | **VERIFIED** | `packages/decision/src/engine.ts` | — |

## Case and orchestration

| ID | Requirement | October | Now | Evidence | Gap or note |
|---|---|---|---|---|---|
| CS-01 | Unique case ID and claim version | MISSING | **VERIFIED** | `packages/opportunity/src/lifecycle.ts`<br>`packages/signals/src/telegramCandidate.ts` | The candidate is the case: a unique id, and a revision makes a new version that supersedes the old |
| CS-02 | Origin (TELEGRAM or TWINS_GENERATED), provenance and parent-case links | MISSING | **VERIFIED** | `packages/database/drizzle/0090_admin_idea_origin.sql`<br>`packages/opportunity/src/lifecycle.ts` | Origins TELEGRAM, INDEPENDENT and ADMIN_IDEA, with provenance and the supersession link |
| CS-03 | Research deadline, entry validity and holding deadline per case | MISSING | **VERIFIED** | `packages/decision/src/engine.ts`<br>`packages/execution/src/position.ts`<br>`apps/api/src/userOps.ts`<br>`tests/unit/trading/position.test.ts`<br>`tests/integration/api-contracts/paperAndControlShapes.test.ts`<br>`frontend/src/components/control/PaperTradingScreen.tsx`<br>`docs/twins/PHASE9_STEP34_HOLDING_DEADLINE.md` | Each candidate expires (research deadline), each decision has an entry-validity window, and (step 34) every position carries its HOLDING deadline from its own recorded rules: the earliest of the intraday square-off, the maximum hold and the expiry exit, with the reason (null when its rules set none); it agrees with the monitor's own time exits and is shown on the Trading screen |
| CS-04 | Orchestration: required inputs, dependencies and bounded budgets per case | MISSING | **VERIFIED** | `packages/agents/src/orchestrator.ts`<br>`tests/integration/agents/agentEngine.test.ts` | Required inputs, dependencies and bounded per-agent budgets in the orchestrator |

## Market data

| ID | Requirement | October | Now | Evidence | Gap or note |
|---|---|---|---|---|---|
| MD-01 | Broker / data-provider adapters with confirmed account entitlements | PARTIAL | **BLOCKED** | `packages/kite/src/allowlist.ts`<br>`tests/integration/integrations/r4MarketDataChecks.test.ts` | Read-only adapters with entitlement checks are built and tested; real entitlements wait on the owner's Kite Connect plan or daily sign-in (O5) |
| MD-02 | Instrument identity: exchange, expiry, strike, option type, lot size, tick size | PARTIAL | **VERIFIED** | `packages/planning/src/specs.ts`<br>`packages/planning/src/databaseSpecs.ts`<br>`tests/integration/quant/sizingTerms.test.ts` | Mechanism verified; the real lot sizes, tick sizes and freeze quantities wait on the owner's official documents (O6) |
| MD-03 | Instrument-master updates and historical-vs-current resolution | MISSING | **PARTIAL** | `packages/planning/src/specs.ts`<br>`packages/quant/src/service.ts` | Terms and fees resolve by effective date (historical vs current); there is no automatic instrument-master update feed |
| MD-04 | Actual historical coverage and missing-data handling | PARTIAL | **VERIFIED** | `packages/quant/src/dataset.ts`<br>`apps/api/src/feedAnalytics.ts` | Coverage and missing bars are counted, never repaired; real licensed history is BLOCKED (owner) |
| MD-05 | Expired-option coverage; bid/ask and intrabar data availability | MISSING | **PARTIAL** | `packages/quant/src/intake.ts`<br>`packages/database/drizzle/0094_option_quote_snapshots.sql` | Option snapshot import and (step 17) a live snapshot history; expired-option history needs a licensed source, and intrabar quotes are not available |
| MD-06 | Quote freshness, market sessions, outages, reconnect behaviour | MISSING | **VERIFIED** | `packages/shared/src/ops/freshness.ts`<br>`packages/execution/src/prices.ts`<br>`tests/integration/trading/feedOutage.test.ts`<br>`tests/integration/ops/canaryFeedAlerts.test.ts`<br>`docs/twins/PHASE9_STEP41_FEED_OUTAGE.md` | Was PARTIAL. Step 41 proves the acceptance end to end: during a feed outage the state is STALE and nothing acts on it (the approved entry waits, a stale price beyond the stop exits nothing, alerted as not monitored); on reconnect the order fills and the stop acts. Per-source freshness by NSE session and the ops.data.feed_stale alert are built; on the live system those ops alerts fire once the scheduler runs (A-4) |

## Point-in-time evidence

| ID | Requirement | October | Now | Evidence | Gap or note |
|---|---|---|---|---|---|
| EV-01 | Versioned evidence snapshot for each decision | PARTIAL | **VERIFIED** | `packages/decision/src/engine.ts`<br>`tests/integration/demonstration/masterWorkflow.test.ts` | — |
| EV-02 | News availability timestamps (when information became knowable) | PARTIAL | **VERIFIED** | `tests/integration/signals/gdeltReplayCutoff.test.ts`<br>`packages/providers/src/news.ts` | Was PARTIAL in October |
| EV-03 | Index constituents, weights and event context | MISSING | **BLOCKED** | `packages/agents/src/agents` | The index-constituent agent exists; constituents and weights need a source (D18) |

## Research components

| ID | Requirement | October | Now | Evidence | Gap or note |
|---|---|---|---|---|---|
| RA-01 | Global and macro context (Agent 3) | PARTIAL | **BLOCKED** | `tests/integration/agents/calendarMacroAgents.test.ts` | The macro agent is built and tested; its data source (FRED key) is the owner's (D18) |
| RA-02 | Domestic market regime (Agent 4) | MISSING | **VERIFIED** | `packages/agents/src/regime/ohlcRegimeProvider.ts`<br>`packages/quant/src/regimeRules.ts` | Was MISSING; the market-context agent reads the feed's regime, and strategy rules use the canonical quant-regime-v1 (step 15) |
| RA-03 | Constituents and news context (Agent 5) | PARTIAL | **PARTIAL** | `tests/integration/agents/newsConstituentAgents.test.ts` | Built; the sources are partial (D18) |
| RA-04 | Technical structure and invalidation (Agent 6) | MISSING | **VERIFIED** | `tests/integration/agents/technicalPriceActionAgents.test.ts` | Was MISSING |
| RA-05 | Options and execution feasibility (Agent 7) | PARTIAL | **VERIFIED** | `tests/integration/agents/liquidityOptionsRiskAgents.test.ts` | — |
| RA-06 | Signal DNA / source-strategy hypotheses (Agent 8, secondary) | MISSING | **VERIFIED** | `packages/quant/src/signalKnowledge.ts`<br>`tests/integration/quant/signalKnowledge.test.ts` | Was MISSING; mechanism verified, with no real channel history replayed yet |
| RA-07 | Event and stress scenarios (Agent 9, secondary) | MISSING | **BLOCKED** | `packages/risk/src/stress/eventScenarios.ts`<br>`apps/api/src/userApi.ts`<br>`tests/unit/risk/eventScenarios.test.ts`<br>`tests/integration/risk/eventHistory.test.ts`<br>`frontend/src/components/control/StressSection.tsx`<br>`docs/twins/PHASE9_STEP31_EVENT_SCENARIOS.md` | Step 31: event scenarios are MEASURED (event-scenario-v1: the worst reaction-day move of past events of one kind, at least 10 measured days, from the configured economic calendar and a platform REAL/DELAYED daily dataset; FIXTURE/SIMULATED bars refused), run on the trader's positions beside the standard stress, and shown with their source; hand-calculated and proved on real PostgreSQL. BLOCKED - OWNER DATA REQUIRED: the live system has no calendar history and 0 stored daily bars (assessed read-only 28 Nov), so no shock is shown; the owner must supply a twins-economic-calendar-v1 history and a daily NSE:NIFTY platform dataset |
| MA-01 | Model-assisted components run behind deterministic gates: untrusted-text boundary, schema-validated structured outputs with provenance, no credentials or tools,… | MISSING | **PARTIAL** | `packages/agents/src/sanitize.ts`<br>`tests/integration/auth/aiGovernance.test.ts` | Untrusted-text boundary, budget hard stop and governance exist; every model route is OFF, so the model-assisted components are not running |

## Case reconstruction

| ID | Requirement | October | Now | Evidence | Gap or note |
|---|---|---|---|---|---|
| CR-01 | Connect signals, revisions, market evidence and outcomes | PARTIAL | **VERIFIED** | `packages/quant/src/replay.ts`<br>`tests/integration/quant/r5Intelligence.test.ts` | Was PARTIAL |
| CR-02 | Distinguish reconstructed, paper and actual execution outcomes | MISSING | **VERIFIED** | `packages/quant/src/replay.ts`<br>`packages/database/src/stores/executionStore.ts` | Replay outcomes, paper outcomes and (disabled) live outcomes are stored apart |
| CR-03 | Provider claims separated from independently verified results | PARTIAL | **VERIFIED** | `packages/quant/src/signals.ts` | A channel's own performance claim is recorded as a claim, never as a result |
| CR-04 | Written conventions: entry eligibility, expiry, stop, target, costs, slippage, fills, ambiguous intrabar | MISSING | **VERIFIED** | `packages/quant/src/replay.ts`<br>`packages/quant/src/run.ts` | The conventions (entry validity, ambiguity, costs, what is not modelled) are written in the engines and stored with every run |
| CR-05 | Unresolved and unlabelable cases preserved | MISSING | **VERIFIED** | `frontend/src/bff/schemas.quantIntel.ts` | UNVERIFIABLE and AMBIGUOUS outcomes are kept |
| CR-06 | No future information in historical decisions | PARTIAL | **VERIFIED** | `packages/quant/src/indicators.ts`<br>`tests/unit/quant/r5QuantCore.test.ts` | — |

## Strategy validation

| ID | Requirement | October | Now | Evidence | Gap or note |
|---|---|---|---|---|---|
| SV-01 | Hypotheses created with source evidence and limitations | MISSING | **VERIFIED** | `packages/quant/src/service.ts` | Was MISSING |
| SV-02 | Chronological holdouts, leakage controls, overlapping-case handling, prospective validation | MISSING | **VERIFIED** | `packages/quant/src/splits.ts`<br>`tests/unit/quant/r5QuantCore.test.ts` | Walk-forward with an embargo and out-of-sample scopes; prospective validation is the paper learning cycle |
| SV-03 | Selection and repeated-testing bias controls | MISSING | **VERIFIED** | `packages/quant/src/validation.ts` | The significance test is Bonferroni-corrected for the parameter sets tried |
| SV-04 | Regime coverage, sample sufficiency, uncertainty, cost sensitivity | MISSING | **VERIFIED** | `packages/quant/src/validation.ts`<br>`packages/quant/src/intelligence.ts` | Regime breakdowns, minimum samples, confidence intervals and cost sensitivity |
| SV-05 | Versioned strategy states, explicit eligibility, no automatic promotion | MISSING | **VERIFIED** | `packages/quant/src/lifecycle.ts`<br>`tests/integration/acceptance/workflow7.test.ts` | No automatic promotion: VALIDATED is system-only, APPROVED_FOR_PAPER is a person's |
| SV-06 | Validation artifacts are versioned; expensive runs are offline; live cases look up the applicable artifact | MISSING | **VERIFIED** | `packages/quant/src/eligibility.ts`<br>`packages/database/drizzle/0092_run_code_commit.sql` | Reports and runs are versioned (with the code commit); runs execute in the worker; the live gate only looks up |
| SV-07 | Source-plan versus TWINS-policy evaluation with costs, fills, latency and ambiguous-path handling on chronological unseen data | MISSING | **VERIFIED** | `packages/quant/src/replay.ts`<br>`tests/unit/quant/policyComparison.test.ts`<br>`tests/integration/quant/r5Intelligence.test.ts`<br>`docs/twins/PHASE9_STEP23_POLICY_COMPARISON.md` | Step 23: every signal replay also scores TWINS's own paper management (position-rules-v1) on the identical cases, bars, costs, fills, sizing and horizon; ambiguous paths are counted apart per policy; what either cannot score is excluded with its reason; no winner is declared |

## Probability

| ID | Requirement | October | Now | Evidence | Gap or note |
|---|---|---|---|---|---|
| PB-01 | Probability event is precisely defined: event, deadline and policy | MISSING | **VERIFIED** | `packages/decision/src/probabilityEvent.ts`<br>`apps/api/src/userApi.ts`<br>`tests/unit/decision/probabilityEvent.test.ts`<br>`tests/integration/auth/probabilityEvent.test.ts`<br>`frontend/src/components/decisions/DecisionDetail.tsx`<br>`docs/twins/PHASE9_STEP36_INVALIDATION_AND_PROBABILITY_EVENT.md` | Step 36: every decision defines its probability event precisely (probability-event-v1: the first target before the stop, after a fill inside the entry window, by the holding deadline of the position, resolved by first touch on completed bars with a both-levels bar counted as the stop), shown on the decision page. The probability itself is NOT estimated (no calibrated outcomes yet: RE-05), and the relay refuses any probability value |
| PB-02 | Research score kept separate from probability | PARTIAL | **VERIFIED** | `packages/confidence/src/score.ts` | — |
| PB-03 | Insufficient support routes the case to RESEARCH_ONLY: record only - no order, approval card or automatic trade simulation - until a separately authorized evalu… | MISSING | **VERIFIED** | `packages/decision/src/engine.ts`<br>`tests/integration/quant/r5EndToEnd.test.ts` | Was MISSING |

## Live candidates

| ID | Requirement | October | Now | Evidence | Gap or note |
|---|---|---|---|---|---|
| LC-01 | Candidate identity, deduplication, linking, expiry, cancellation (Telegram-origin and generated) | PARTIAL | **VERIFIED** | `packages/opportunity/src/lifecycle.ts`<br>`tests/integration/opportunity/engine.test.ts` | — |
| LC-02 | Scanner uses only explicitly eligible strategy versions | MISSING | **VERIFIED** | `packages/quant/src/eligibility.ts`<br>`tests/integration/quant/r5EndToEnd.test.ts` | Was MISSING; only an eligible version lets a candidate reach approval |
| LC-03 | Provider rejection does not force an alternative; no-trade is valid | PARTIAL | **VERIFIED** | `packages/decision/src/engine.ts` | No-trade is a valid outcome; nothing searches for a substitute |
| LC-04 | Alternative search stays DISABLED until Q-002 and D-023 explicitly define and authorize its market, instrument, strategy and budget scope (activation deferred b… | MISSING | **VERIFIED** | `packages/opportunity/src/contractChoice.ts` | No alternative search exists; a different contract is only the trader's explicit choice |

## Research engine

| ID | Requirement | October | Now | Evidence | Gap or note |
|---|---|---|---|---|---|
| RE-01 | Instrument and data verification before analysis | PARTIAL | **VERIFIED** | `tests/integration/agents/productionAgents.test.ts` | Instrument verification and signal integrity agents (RE-11) |
| RE-02 | Market and news context with timestamps and provenance | PARTIAL | **PARTIAL** | `tests/integration/agents/newsConstituentAgents.test.ts` | Timestamps and provenance are kept; the market and news sources are partial (D18) |
| RE-03 | Strategy applicability and invalidation conditions | MISSING | **VERIFIED** | `packages/quant/src/eligibility.ts`<br>`packages/quant/src/regimeRules.ts` | Was MISSING; strategy applicability (the gate) and invalidation (the candidate's invalidation level, regime rules) |
| RE-04 | Costs, spread, liquidity, current tradeability | MISSING | **VERIFIED** | `packages/planning/src/costs.ts`<br>`tests/integration/agents/liquidityOptionsRiskAgents.test.ts` | Was MISSING |
| RE-05 | Probability estimation, calibration, uncertainty, abstention | PARTIAL | **PARTIAL** | `packages/confidence/src/calibration.ts` | Calibration and abstention exist; no real outcomes have been calibrated yet |
| RE-06 | Adaptive-management proposal within approved boundaries | MISSING | **VERIFIED** | `packages/execution/src/management.ts`<br>`packages/execution/src/monitor.ts`<br>`tests/integration/trading/managementPolicy.test.ts`<br>`docs/twins/PHASE9_STEP38_MANAGEMENT_POLICY.md` | Was PARTIAL. Step 38: at each checkpoint the continuation review proposes the management step the bound policy permits (a tighter stop or an exit of what remains), bounded by that policy and stored with its evidence (every check and its input); nothing outside the policy is proposed or done |
| RE-07 | Independent challenge uses a distinct review procedure and independent checks where available; a different prompt or model alone is never represented as proven … | PARTIAL | **VERIFIED** | `tests/integration/agents/historicalChallengerAgents.test.ts` | — |
| RE-08 | Final eligibility states WAIT (with specific blocker, recheck trigger and deadline) / REJECT / EXPIRED / RESEARCH_ONLY / QUALIFIED, with reason codes; a researc… | PARTIAL | **VERIFIED** | `packages/types/src/platform/decision.ts`<br>`packages/decision/src/engine.ts` | Was PARTIAL. Outcomes QUALIFIED, WAIT (its blocker in the reasons, what must change, and the validity deadline), REJECT, NO_TRADE and EVALUATION_ONLY (the research-only state); EXPIRED is a workflow state. A QUALIFIED outcome is a request for a person's approval, never an approval |
| RE-09 | No LLM confidence presented as calibrated probability; no assumed agent independence | VERIFIED | **VERIFIED** | `packages/confidence/src/score.ts` | — |
| RE-10 | A strict agent contract, registry and orchestrator exist so research agents can be added safely: failure isolation, timeouts, retries, dependency ordering, full… | PARTIAL | **VERIFIED** | `packages/agents/src/registry.ts`<br>`packages/agents/src/contract.ts`<br>`tests/integration/agents/agentEngine.test.ts` | — |
| RE-11 | Signals are checked for structural integrity and instruments / contracts are verified against a reference before deeper research, without guessing missing data | PARTIAL | **VERIFIED** | `tests/integration/agents/productionAgents.test.ts` | — |
| RE-12 | Calendar / session / scheduled-event risk and broad macro / global-market context are assessed before sizing and gating, from injected providers, without infere… | PARTIAL | **BLOCKED** | `tests/integration/agents/calendarMacroAgents.test.ts` | Built; the macro source and the NSE holiday list are the owner's (D18) |
| RE-13 | News / sentiment evidence and index-constituent impact are assessed from structured, injected providers (never raw message text), with evidence-only wording, be… | PARTIAL | **PARTIAL** | `tests/integration/agents/newsConstituentAgents.test.ts` | Built; the sources are partial (D18) |
| RE-14 | Technical structure and recent price action are assessed relative to the signal direction from injected OHLC data, with evidence-only wording, before sizing and… | PARTIAL | **VERIFIED** | `tests/integration/agents/technicalPriceActionAgents.test.ts` | — |
| RE-15 | Liquidity / execution conditions and options-specific risk are assessed from injected quote, option-quote and option-chain data, with evidence-only wording, bef… | PARTIAL | **VERIFIED** | `tests/integration/agents/liquidityOptionsRiskAgents.test.ts` | — |
| RE-16 | Historical pattern evidence supports or conflicts with the signal, and an independent challenge of the recorded evidence, are assessed with evidence-only wordin… | PARTIAL | **VERIFIED** | `tests/integration/agents/historicalChallengerAgents.test.ts` | — |
| RE-17 | The research assessment is explained in full and approval eligibility re-checks it, so a blocked, incomplete or adverse assessment can never be approved | PARTIAL | **VERIFIED** | `packages/decision/src/revalidate.ts`<br>`tests/integration/agents/researchEligibility.test.ts` | — |
| RE-18 | The agent engine is observable (bounded, redacted run records, halt reasons, provider availability, config failures) and its provider snapshot files can be list… | PARTIAL | **VERIFIED** | `packages/agents/src/observability.ts`<br>`tests/integration/agents/agentObservability.test.ts` | — |
| RE-19 | Stage 5 is closed with a review of what exists, a prioritized hardening backlog and a Stage 6 plan, before anything is activated | PARTIAL | **SUPERSEDED** | `docs/twins/COMPLETION_MATRIX.md` | A stage-closure deliverable; closed by the later module reports and the living tracker |
| CH-01 | Material unresolved objections from the independent challenge block QUALIFIED | MISSING | **VERIFIED** | `packages/agents/src/synthesis.ts`<br>`tests/integration/agents/historicalChallengerAgents.test.ts` | Was MISSING; a contradicting research package cannot qualify |

## Synthesis and plans

| ID | Requirement | October | Now | Evidence | Gap or note |
|---|---|---|---|---|---|
| SY-01 | Synthesis lists supporting, contrary, missing and correlated/duplicate evidence | PARTIAL | **VERIFIED** | `packages/agents/src/synthesis.ts` | — |
| SY-02 | Regime-strategy compatibility check | MISSING | **VERIFIED** | `packages/quant/src/regimeRules.ts`<br>`tests/unit/quant/regimeRules.test.ts`<br>`tests/integration/acceptance/workflow7.test.ts` | Was MISSING; enforced regime rules, the same in backtest and live (step 15) |
| SY-03 | Opportunity-decay / no-chase check against entry validity | MISSING | **VERIFIED** | `packages/decision/src/revalidate.ts`<br>`packages/decision/src/engine.ts` | Was MISSING; the entry-validity window and a fresh evaluation at approval and at execution |
| SY-04 | Unfamiliar-setup / abstention check | PARTIAL | **VERIFIED** | `packages/quant/src/eligibility.ts` | An unfamiliar setup (no validated strategy) stays research-only |
| PL-01 | SOURCE_PLAN preserved unchanged | VERIFIED | **VERIFIED** | `packages/signals/src/options/parse.ts` | — |
| PL-02 | Separate TWINS_PLAN: entry trigger and permitted range, initial protective stop, supported targets/review checkpoints, continuation conditions, stop-adjustment … | MISSING | **VERIFIED** | `packages/execution/src/twinsPlan.ts`<br>`apps/api/src/userOps.ts`<br>`tests/unit/trading/twinsPlan.test.ts`<br>`tests/integration/auth/twinsPlan.test.ts`<br>`frontend/src/components/decisions/DecisionDetail.tsx`<br>`docs/twins/PHASE9_STEP39_TWINS_PLAN.md` | Was PARTIAL. Step 39: every case version has a separate TWINS_PLAN (twins-plan-v1) that references the source plan and never changes it: the permitted entry range (no chasing), the validated initial stop, each target typed (PARTIAL_EXIT in whole lots, REVIEW_CHECKPOINT under a management policy, HARD_EXIT_OBJECTIVE), lot-feasible partial exits or why not, the continuation (BOUND / WOULD_BIND / ABSENT), the invalidation rule, the time exits and the emergency fallback; every field from a stored record or listed absent; on the decision page |
| PL-03 | T1-T4 are not mandatory and no 1:1 mapping to source targets is required; every TWINS_PLAN level is identified as a review checkpoint, a partial-exit level or a… | MISSING | **VERIFIED** | `packages/opportunity/src/setups.ts` | Targets are TWINS's own ladder, not mapped 1:1 to the source (the first target is owner decision V-2) |

## Sizing and risk

| ID | Requirement | October | Now | Evidence | Gap or note |
|---|---|---|---|---|---|
| SZ-01 | Approved risk budgets and validated quality tiers | MISSING | **PARTIAL** | `packages/database/src/stores/riskStore.ts` | Per-account risk budgets are approved by the trader and enforced, and the risk engine already applies size multipliers (regime, volatility, events, liquidity, drawdown). Missing: VALIDATED QUALITY TIERS that change the budget. Defining a tier (which evidence counts) and its multiplier is a policy, not built without the owner's rule |
| SZ-02 | Available capital, funds, margin, existing exposure | MISSING | **VERIFIED** | `packages/planning/src/sizing.ts`<br>`packages/planning/src/evaluate.ts`<br>`packages/execution/src/portfolio.ts`<br>`tests/unit/planning/capitalSemantics.test.ts`<br>`tests/integration/trading/fundsCommitted.test.ts`<br>`docs/twins/PHASE9_STEP40_UNCOMMITTED_FUNDS.md` | Was PARTIAL. Step 40 found and fixed a real gap: funds already committed to open paper positions were available again. Sizing now uses the capital profile, the account's open positions read at evaluation (existing exposure and their notional) and the uncommitted funds; a bought instrument or a short equity must fit at its full notional (an upper bound of any margin); a sold derivative is refused (no margin model: an exchange margin needs a source, O5/O6); an unknown portfolio blocks (zero lots) |
| SZ-03 | Per-lot planned risk and stressed-loss scenarios | MISSING | **VERIFIED** | `packages/planning/src/sizing.ts`<br>`packages/planning/src/stress.ts` | Was MISSING |
| SZ-04 | Fees, slippage, lot rounding, liquidity, broker constraints | MISSING | **VERIFIED** | `packages/planning/src/costs.ts`<br>`tests/integration/risk/positionSizing.test.ts` | Was MISSING |
| SZ-05 | Correlated positions, pending orders, capital reservations | MISSING | **VERIFIED** | `packages/risk/src/pending.ts`<br>`packages/opportunity/src/correlation.ts` | Was MISSING; pending reservations and correlated exposure |
| SZ-06 | Concurrency controls against simultaneous oversizing | MISSING | **VERIFIED** | `tests/integration/runtime/concurrency.test.ts` | Was MISSING |
| SZ-07 | Daily loss and portfolio-level limits | MISSING | **VERIFIED** | `tests/integration/risk/expiryBreakers.test.ts`<br>`tests/integration/risk/portfolioRisk.test.ts` | Was MISSING |
| SZ-08 | Zero permissible lots yields no executable proposal | MISSING | **VERIFIED** | `tests/integration/risk/positionSizing.test.ts` | Was MISSING |
| SZ-09 | Deterministic limits cannot be overridden by model reasoning | MISSING | **VERIFIED** | `packages/planning/src/risk.ts` | Was MISSING; sizing is deterministic and no agent output grants anything |
| SZ-10 | No majority vote or agent consensus overrides a deterministic risk veto | MISSING | **VERIFIED** | `packages/agents/src/regime/market.ts` | Was MISSING |
| SZ-11 | Production execution fails closed without explicitly configured budgets; test scaffolding is separate from production configuration | MISSING | **VERIFIED** | `tests/integration/quant/sizingTerms.test.ts` | Was MISSING; TWINS refuses to size without official terms |
| SZ-12 | Immutable, hash-chained risk decision linking signal/options claim, stop-loss evidence and every later stage; no order without a currently approved, un-supersed… | PARTIAL | **VERIFIED** | `tests/integration/risk/riskDecisions.test.ts` | — |
| SZ-13 | Auditable position size derived from planned maximum loss with hard per-trade cap, confidence/trust tiers and whole-lot rounding; a decision without a valid siz… | PARTIAL | **VERIFIED** | `tests/integration/risk/positionSizing.test.ts` | — |
| SZ-14 | Historical source trust and calibrated confidence feed the live risk-decision flow, and a decision without valid source intelligence can never become approval-e… | PARTIAL | **PARTIAL** | `tests/integration/risk/sourceIntelligence.test.ts`<br>`tests/integration/risk/portfolioRisk.test.ts` | Two rows share this ID. Combined exposure is capped (verified). Source trust and calibrated confidence feed the risk flow in code, but no real outcomes exist yet to calibrate them |
| SZ-15 | Stale risk decisions expire and stop consuming capacity; daily/weekly realized-loss circuit breakers block new sized decisions and approval-eligible transitions… | PARTIAL | **VERIFIED** | `tests/integration/risk/expiryBreakers.test.ts` | — |
| SZ-16 | A decision becomes approval-eligible only when market timing, instrument validity, expiry, event risk, liquidity, spread and data freshness are acceptable | PARTIAL | **VERIFIED** | `tests/integration/risk/riskApproval.test.ts` | — |
| SZ-17 | An approval-eligible risk decision is shown to the approver as a complete, honest proposal and an APPROVE / REJECT is recorded safely, immutably and never from … | PARTIAL | **VERIFIED** | `packages/agents/src/decisionCard.ts`<br>`tests/integration/auth/approvalWorkflow.test.ts` | — |
| HI-01 | Historical Telegram signals can be imported from a local export as normalized, auditable, idempotent research records without touching live trade state | PARTIAL | **VERIFIED** | `packages/historical/src/importer.ts`<br>`tests/integration/historical/import.test.ts` | Mechanism verified; no real archive has been imported on :3180 |
| HI-02 | Imported historical signals can be labelled with objective, auditable outcomes (entry, stop-loss, targets, final outcome) from pre-exported market data, determi… | PARTIAL | **VERIFIED** | `tests/integration/historical/outcomes.test.ts` | As HI-01 |
| HI-03 | Every historical signal source has an objective, auditable scorecard and a deterministic trust tier built only from evaluated outcome evidence | PARTIAL | **VERIFIED** | `tests/integration/historical/scorecards.test.ts` | As HI-01 |
| HI-04 | Repeatable, evidence-backed historical patterns exist and new signals get a deterministic, conservative, explainable confidence estimate (or UNKNOWN) | PARTIAL | **VERIFIED** | `tests/integration/historical/patterns.test.ts` | As HI-01 |

## Approval

| ID | Requirement | October | Now | Evidence | Gap or note |
|---|---|---|---|---|---|
| AP-01 | Authorized approver identity | VERIFIED | **VERIFIED** | `tests/integration/auth/approvalWorkflow.test.ts` | — |
| AP-02 | Card shows exact contract, side, quantity (lots), entry range, order constraints, risk, management policy, proposal version and expiry | PARTIAL | **VERIFIED** | `packages/agents/src/decisionCard.ts` | — |
| AP-03 | Single-use approval, replay protection, idempotency, rejection, cancellation, stale cards | PARTIAL | **VERIFIED** | `tests/integration/auth/approvalWorkflow.test.ts`<br>`tests/integration/trading/stage07.test.ts` | — |
| AP-04 | Approval binds to the exact mandate version. Material, card-invalidating changes are changes to: resolved contract/expiry and side; approved quantity; entry tri… | MISSING | **VERIFIED** | `tests/integration/trading/stage07.test.ts` | Was MISSING; a changed evidence base supersedes the pending decision, so an approval is always of one exact version |
| AP-05 | Fresh pre-flight before entry: prices, mandate validity, current risk, source changes (revision/cancel/exit/target update since approval), connectivity and dupl… | MISSING | **VERIFIED** | `packages/decision/src/revalidate.ts` | Was MISSING |
| AP-06 | Approval alone cannot bypass a failed pre-flight | MISSING | **VERIFIED** | `tests/integration/trading/stage07.test.ts` | Was MISSING |
| SC-01 | Source changes: before entry, a reliably linked cancellation or material revision invalidates the outstanding mandate (a replacement needs a fresh eligible reco… | MISSING | **VERIFIED** | `packages/decision/src/cycle.ts`<br>`services/worker/src/telegramFollowUps.ts`<br>`tests/integration/trading/candidateEnded.test.ts`<br>`tests/integration/telegram/followUps.test.ts` | Was MISSING. A revision supersedes the candidate. A REPLY that cancels or materially revises the call withdraws it (step 19; the cycle is OFF by default, switching it on is the owner's). Once a candidate ends, its PENDING decision is cancelled and an APPROVED, unopened one invalidated (step 18). A follow-up that is not a reply is not linked by guess |

## Execution

| ID | Requirement | October | Now | Evidence | Gap or note |
|---|---|---|---|---|---|
| EX-01 | Strict separation of paper and live adapters; live disabled by default | PARTIAL | **VERIFIED** | `packages/execution/src/live`<br>`tests/integration/runtime/envGuard.test.ts` | The live adapter is triple-locked (D24) and live trading is off by default |
| EX-02 | Entry state machine: armed -> submitted -> acknowledged -> partial fill / fill / reject / unknown; unknown state reconciles before any resubmission; duplicates … | PARTIAL | **VERIFIED** | `tests/integration/database/stage02.test.ts`<br>`tests/integration/trading/stage07.test.ts` | Paper orders: armed, submitted, accepted, partial, filled, rejected, expired, cancelled |
| EX-03 | Protection covers the ACTUAL filled quantity; protective order state is verified; rejection/uncertainty handled by approved policy; failure escalation | MISSING | **VERIFIED** | `tests/integration/trading/stage07Concurrency.test.ts` | Was MISSING; paper protection follows the FILLED quantity (a live broker's protective-order state is not applicable while live is disabled) |
| EX-04 | Protection-order limitations and unsupported order types documented | UNVERIFIED | **VERIFIED** | `packages/quant/src/run.ts`<br>`docs/twins/PHASE5_STEP6_PAPER_REALISM.md` | Was UNVERIFIED |
| EX-05 | Reconciliation after crashes, disconnects, restarts | MISSING | **VERIFIED** | `tests/integration/runtime/executionCrashRecovery.test.ts`<br>`tests/integration/runtime/outcomeCrashRecovery.test.ts` | Was MISSING (the crash suites are opt-in: TWINS_CRASH_TEST=1) |
| EX-06 | Adaptive management inside the approved management policy only: continuous thesis/invalidation monitoring; T1 -> fresh continuation review -> permitted stop adj… | MISSING | **VERIFIED** | `packages/execution/src/management.ts`<br>`packages/database/drizzle/0099_management_policy.sql`<br>`packages/execution/src/monitor.ts`<br>`packages/execution/src/execute.ts`<br>`tests/integration/trading/managementPolicy.test.ts`<br>`tests/unit/trading/management.test.ts`<br>`docs/twins/PHASE9_STEP38_MANAGEMENT_POLICY.md` | Was PARTIAL. Step 36 watches the thesis invalidation level; step 38: a position is BOUND to the owner's management policy in force when the trader's execution opened it (none: the fixed rules only); at each checkpoint (a target other than the last, once its rung exited) a fresh continuation review (THESIS_INTACT, TIME_LEFT) is stored once with its inputs, and only the action the bound version permits follows: a tighter stop (BREAKEVEN or LOCK_R, validated) or, on a failed review or an invalidation, EXIT_REMAINING; anything outside the closed set cannot happen. The CONTENT is the owner's (D-011): no version on :3180 |
| EX-07 | Exit fills, remaining position and open orders are verified; costs and realized P&L are reconciled | MISSING | **VERIFIED** | `tests/integration/trading/stage07.test.ts` | Was MISSING |
| EX-08 | Safe new-entry pause and emergency controls are distinct: stop new orders / cancel pending / maintain protection / flatten; pausing new entries never removes ex… | PARTIAL | **VERIFIED** | `tests/integration/runtimeState/systemControls.test.ts` | Was PARTIAL; kill switch, trading and intake controls are distinct |
| EX-09 | Execution acts only within the approved mandate. First mandate type: one resolved contract, fixed approved quantity, entry trigger/range, management-policy vers… | MISSING | **VERIFIED** | `packages/execution/src/execute.ts` | Was MISSING |
| EX-10 | Stop is never widened and risk never increased without a new approval; stop adjustments are verified | MISSING | **VERIFIED** | `tests/integration/trading/stage07.test.ts` | Was MISSING; the database refuses a looser stop |
| EX-12 | A separate, explicitly configured emergency-position policy (what happens to open positions in an emergency) is defined, approved and versioned; if it is missin… | MISSING | **VERIFIED** | `packages/execution/src/emergency.ts`<br>`packages/database/drizzle/0098_emergency_position_policy.sql`<br>`packages/execution/src/monitor.ts`<br>`apps/api/src/emergencyPolicyApi.ts`<br>`tests/integration/trading/emergencyPolicy.test.ts`<br>`tests/unit/trading/emergency.test.ts`<br>`frontend/src/components/admin/EmergencyPolicyScreen.tsx`<br>`docs/twins/PHASE9_STEP37_EMERGENCY_POLICY.md` | Was MISSING. Step 37: the emergency-position policy is an explicitly configured, versioned, owner-approved record (emergency-position-policy-v1, 0098, append-only, consecutive versions, audited, never overwritten unread): for the kill switch and a trader's daily-loss and drawdown halts, one of LEAVE_PROTECTION, TIGHTEN_TO_BREAKEVEN or CLOSE_ALL; with NO policy an emergency takes no invented action (POLICY_MISSING recorded and alerted, protection left in place, D-035); the monitor applies it once per activation and the note names the policy version. Proved on real PostgreSQL and in the browser. The CONTENT is the owner's (D-021): no policy is recorded on :3180 |
| OP-01 | Open-position execution contract: a named contract composed of the mandate-bound approved management policy, the explicitly configured emergency-position policy… | MISSING | **VERIFIED** | `packages/execution/src/position.ts` | Was MISSING; each position carries the rules of its approved decision |

## Outcome learning

| ID | Requirement | October | Now | Evidence | Gap or note |
|---|---|---|---|---|---|
| OL-01 | Store all decisions including WAIT and REJECT | PARTIAL | **VERIFIED** | `packages/decision/src/engine.ts` | Every outcome, including WAIT and NOT_QUALIFIED, is stored |
| OL-02 | Actual outcomes separate from counterfactuals | MISSING | **VERIFIED** | `packages/database/src/schema/learning.ts`<br>`packages/quant/src/counterfactual.ts`<br>`services/worker/src/counterfactuals.ts`<br>`tests/integration/trading/counterfactuals.test.ts`<br>`apps/api/src/userApi.ts`<br>`tests/integration/auth/counterfactualsApi.test.ts`<br>`frontend/src/components/performance/WhatIfScreen.tsx`<br>`frontend/e2e/whatIf.spec.ts`<br>`docs/twins/PHASE9_STEP30_WHAT_IF_SCREEN.md` | Steps 28 and 30: decisions that ended without a trade get a counterfactual (counterfactual-plan-v1, gross R on stored bars; options NO_MARKET_DATA) recorded ONLY in the owner-scoped, append-only counterfactual_reviews. Step 30: the trader reads them on a screen of their own (What if, /what-if) through a route of their own (GET /counterfactuals, kind HYPOTHETICAL, strict relay schema); each trader sees only their own, an administrator gets NOT_FOUND, and the trader's actual analytics and portfolio figures are byte-identical before and after (real PostgreSQL). The cycle stays OFF by default |
| OL-03 | Attribution to strategy, model, prompt, data and policy versions | PARTIAL | **VERIFIED** | `packages/database/src/stores/quantIntelStore.ts`<br>`tests/integration/outcomes/stage08.test.ts` | Was PARTIAL |
| OL-04 | Calibration, drift and operational-incident monitoring; reviewed strategy changes | MISSING | **VERIFIED** | `packages/outcomes/src/calibration.ts`<br>`packages/outcomes/src/drift.ts`<br>`packages/quant/src/learning.ts` | Was MISSING; mechanism verified, with no real outcomes yet |
| OL-05 | Learning cannot change live risk policy or promote a strategy | MISSING | **VERIFIED** | `packages/quant/src/learning.ts`<br>`tests/integration/acceptance/workflow7.test.ts` | Was MISSING |
| OL-06 | Compare source, fixed-TWINS and adaptive policies on the same cases | MISSING | **VERIFIED** | `packages/quant/src/replay.ts`<br>`packages/quant/src/replay.ts`<br>`packages/quant/src/service.ts`<br>`tests/unit/quant/policyComparison.test.ts`<br>`frontend/src/components/quant/TelegramIntelligenceScreen.tsx`<br>`docs/twins/PHASE9_STEP38_MANAGEMENT_POLICY.md` | Was PARTIAL. Step 38: the signal replay compares the source plan, the fixed TWINS rules and TWINS_ADAPTIVE (the fixed rules plus the approved management policy, mirrored and held equal to the monitor's review) on identical cases, bars, costs, fills, sizing and horizon; with no approved policy the adaptive side is null, never invented; no winner is declared. Real-data figures wait on a real signal history and a policy |
| OL-07 | Attribute outcome differences to selection, entry, exit and execution effects | MISSING | **VERIFIED** | `packages/quant/src/learning.ts`<br>`packages/database/drizzle/0095_exit_intended_price.sql`<br>`tests/unit/quant/outcomeEffects.test.ts`<br>`tests/integration/trading/exitIntendedPrice.test.ts`<br>`tests/integration/acceptance/workflow7.test.ts`<br>`docs/twins/PHASE9_STEP29_EXIT_EFFECT.md` | Steps 21 and 29: each trade's net R splits exactly into plan, entry fills, exit fills and costs (netR = planR + entryR + exitR - costsR); every exit order records the level it was meant for (0095, set once); selection is measured against the validated mean R. Hand-calculated and proved on the real paper pipeline. Trades closed before 0095 keep the exit inside the plan term (exitR null, never estimated). Not claimed: separating the plan's own stop moves from holding the original stop (a counterfactual path) |
| OL-08 | Promotion pipeline: learn -> test -> unseen evaluation -> paper/shadow -> independent review -> explicit promotion -> monitoring; no automatic live promotion or… | MISSING | **VERIFIED** | `tests/integration/acceptance/workflow7.test.ts`<br>`tests/integration/quant/r5EndToEnd.test.ts` | Was MISSING; learn, backtest, system validation, a person's release, monitoring, suspension and rollback |

## Operations/security

| ID | Requirement | October | Now | Evidence | Gap or note |
|---|---|---|---|---|---|
| XC-01 | Secret handling, least privilege, audit logs | PARTIAL | **VERIFIED** | `tests/integration/database/securityRegression.test.ts`<br>`tests/integration/auth/runtimeRole.test.ts` | Keychain secrets, least-privilege runtime roles, the audit chain |
| XC-02 | Queue retries, dead-letter handling, idempotency, races | PARTIAL | **VERIFIED** | `tests/integration/outbox/durableIntake.test.ts`<br>`tests/integration/runtime/failureHandling.test.ts`<br>`tests/integration/runtime/r3BullmqLocks.test.ts` | — |
| XC-03 | Schemas, retention, migrations, backups, restore evidence | PARTIAL | **PARTIAL** | `tests/integration/backup/offhostBackup.test.ts`<br>`packages/database/src/migrateRetry.ts`<br>`scripts/ops/offhost-backup.ts` | Local backups, migrations and restore checks are routine (a verified backup before every deploy). Off-host encrypted backups, the weekly verify, the monthly restore drill and the retention prune (dry-run by default) are built and tested. Missing: the off-host destination (O4) and the retention values (GR-13): both the owner's |
| XC-04 | Observability, incident response, rollback, recovery | PARTIAL | **PARTIAL** | `apps/api/src/opsApi.ts`<br>`tests/integration/ops/r3OpsApi.test.ts`<br>`scripts/ops/alert-relay.ts` | Operations health, alerts and rollback records exist, and the alert relay (webhook and Telegram destinations; undelivered CRITICAL alerts retried and counted, never dropped) is built. Missing: an external alert destination (O3, the owner's) |
| XC-05 | Model/provider failure, untrusted text, tool-access boundaries | PARTIAL | **VERIFIED** | `packages/agents/src/sanitize.ts`<br>`tests/integration/agents/productionAgents.test.ts` | — |
| XC-06 | Latency budgets, freshness limits, timeout behaviour | MISSING | **VERIFIED** | `packages/shared/src/ops/latencyBudget.ts`<br>`packages/shared/src/ops/freshness.ts`<br>`tests/unit/ops/latencyBudget.test.ts`<br>`tests/integration/ops/canary.test.ts` | Was MISSING. Freshness limits per source (GR-15), per-call timeouts, and (step 20) stated budgets for every pipeline stage, checked on each canary run, with a WARNING (ops.canary.slow) on a breach. The alert fires only once the scheduler runs (A-4) |
| XC-07 | External terms, permissions, regulatory questions reviewed | UNVERIFIED | **BLOCKED** | `docs/twins/COMPLETION_MATRIX.md` | Provider terms, permissions and regulatory questions need the owner and, where relevant, legal review |
| XC-08 | CI and reproducible builds | PARTIAL | **PARTIAL** | `tests/integration/runtime/ciGuard.test.ts`<br>`packages/quant/src/service.ts`<br>`.github/workflows/ci.yml` | Builds are pinned and every backtest run records its commit; the CI workflow (static, unit, integration, crash recovery, one gate) is in the repository. Missing: a hosted run, which needs a push (the owner's: nothing is pushed) |
| XC-09 | Independent review of security-critical code (F1) | BLOCKED | **BLOCKED** | `docs/twins/COMPLETION_MATRIX.md` | An independent review of the security-critical code (F1) needs an independent reviewer |
| XC-10 | Lineage ids on every artifact (case id, claim version, evidence snapshot id, parser/feature/strategy/risk-policy/model versions) and audit events for state chan… | PARTIAL | **VERIFIED** | `packages/decision/src/engine.ts`<br>`packages/database/drizzle/0092_run_code_commit.sql` | — |
| XC-11 | Database-backed runtime safety state: a kill switch plus trading and intake controls, read by every critical loop, fail closed, with an immutable audit of every… | PARTIAL | **VERIFIED** | `tests/integration/runtimeState/systemControls.test.ts` | — |
| XC-12 | Immutable audit trail with tamper evidence: append-only protection of the audit-critical tables, hash-chained events with an independent verifier, least-privile… | PARTIAL | **VERIFIED** | `tests/integration/auditChain/auditChain.test.ts` | — |
| XC-13 | Mandatory stop-loss: no signal, claim or future state is eligible for approval or execution without a valid, explicit, actionable stop-loss, enforced by one sha… | PARTIAL | **VERIFIED** | `tests/integration/stopLoss/stopLoss.test.ts` | — |

## Reasons for changed requirements (architecture reconciliation)

| ID | Requirement | October | Now | Evidence | Gap or note |
|---|---|---|---|---|---|

## Updates from owner decisions (2026-10-24; wording/acceptance only, statuses unchanged)

| ID | Requirement | October | Now | Evidence | Gap or note |
|---|---|---|---|---|---|

