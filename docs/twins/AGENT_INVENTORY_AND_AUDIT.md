# TWINS agent inventory and audit (25 November 2026)

*Part of the full-platform audit ([FULL_PLATFORM_AUDIT.md](FULL_PLATFORM_AUDIT.md)). Sources: the registry (`packages/agents/src/agents/index.ts`, `PRODUCTION_AGENT_IDS`), the AI agents (`apps/api/src/ai/agents.ts`), the worker (`services/worker/src/index.ts`), tests, and read-only queries of the persistent database (`agent_definitions` 13, `agent_orchestrator_runs` 12, `agent_runs` 156, `agent_findings` 84, `ai_task_runs` 0). No agent was added: the review in section 4 found no proposed agent that needs a separate implementation today.*

## 1. Summary

| Kind | Count | Implementation | Runtime on :3180 |
|---|---|---|---|
| Deterministic research agents | 13 | rule-based, versioned contracts, dependency-ordered orchestrator | engine ON; 12 real orchestrator runs on 21 Nov 22:05 UTC (one per real Telegram claim) |
| AI agents (OpenRouter, advisory only) | 10 | LLM via the single gateway (D49), budgeted (D50) | **never run** (`ai_task_runs` 0): AI routes OFF |
| Deterministic engines that play an "agent" role (scanner, parser, validators, risk, decision, paper, learning, quant, entity annotation, crawl, security monitor) | 14 | rule-based / statistical | see section 3 |
| Pure helpers with no runtime caller | 2 | `debate.ts` (agent debate record), exporter stubs | **never called** (tested only) |

**Safety-critical logic is deterministic everywhere**: no AI output can reach instrument validation, sizing, capital limits, risk, approval or orders (`apps/api/src/ai/agents.ts` header; the approval function 0027 refuses a blocked/incomplete/adverse research assessment in the database; dependency map: no research agent depends on OpenRouter).

## 2. Deterministic research agents (the 13 production agents)

Common to all: **input** = the candidate input built by `candidateToAgentInputs` (instrument, side, levels, source, stop-loss rule result) plus the agent's provider; **output** = a versioned report (execution status COMPLETED / UNAVAILABLE / SKIPPED / FAILED, verdict SUPPORTIVE / NEUTRAL / CAUTION / ADVERSE / BLOCKING / UNAVAILABLE, findings with codes, evidence references, input snapshot hash); **trigger** = the worker's agent engine for each new candidate or Telegram claim (`TWINS_AGENT_ENGINE_ENABLED`, set by the launcher from the audited database control); **execution** = worker process; **persistence** = hash-chained `agent_orchestrator_runs`, `agent_runs`, `agent_findings`, `agent_evidence_references`, `agent_orchestrator_syntheses` (audit chain verified); **failure** = a missing provider or error makes the agent UNAVAILABLE / FAILED, **never a pass**; advisory-until-sourced (D18) keeps an unsourced agent from blocking until it has a source; **downstream** = synthesis → research package → candidate lifecycle, decision engine and the database approval function.

| Agent | Purpose | Data dependency (provider setting) | Configured on :3180 | Real runs (21 Nov) | Tests | Verdict |
|---|---|---|---|---|---|---|
| signal-integrity-v1 | the claim itself: levels, stop-loss rule, internal consistency | the candidate + the mandatory stop-loss result | yes (no provider) | 12 COMPLETED, **12 BLOCKING** (findings: STOP_LOSS_VALIDATION_FAILED 12, SIGNAL_STALE 12, SOURCE_INTELLIGENCE_UNAVAILABLE 12, EXPIRY_MISSING 11, REWARD_BELOW_RISK 9, STOP_VERY_WIDE 9, STOP_LOSS_MISSING 3, ENTRY_MISSING 1, TARGETS_MISSING 1) | unit (3 files), integration | **REAL_DATA_VERIFIED** |
| instrument-verification-v1 | the instrument exists and the contract is tradeable | instrument reference (Kite file) | yes (`reload:` owner-feed reference, 19 Nov) | 12 COMPLETED, **12 BLOCKING** (EXPIRY_MISSING 11: the option claims named no expiry; UNDERLYING_UNKNOWN 1) | unit, integration | **REAL_DATA_VERIFIED** |
| market-calendar-v1 | holidays, expiry, economic events | holiday + economic calendar files | **no source** | 12 UNAVAILABLE | unit, integration | CODE_COMPLETE + TESTED; **no real data** (advisory until sourced) |
| macro-global-v1 | macro context | macro file (FRED exporter stub) | **no source** | 12 UNAVAILABLE | unit, integration | TESTED; **no real data** |
| news-sentiment-v1 | recent news and sentiment for the instrument | news file (ledger export, OFF) + sentiment file | **no source** | 12 UNAVAILABLE | unit, integration | TESTED; **no real data** (ledger export OFF) |
| index-constituent-impact-v1 | index constituents' moves and news | constituent + market-data files | **no source** | 11 UNAVAILABLE (CONSTITUENT_PROVIDER_NOT_CONFIGURED), 1 COMPLETED NEUTRAL (NOT_AN_INDEX_SIGNAL: not applicable) | unit, integration | TESTED; real input absent |
| technical-structure-v1 | trend/levels from bars | OHLC + last price (Kite files) | yes | 12 UNAVAILABLE (OHLC_SNAPSHOT_TOO_OLD: the bars were from 19 Nov) | unit, integration | TESTED; real data **stale** |
| price-action-v1 | recent bar behaviour | OHLC + last price (Kite) | yes | 12 UNAVAILABLE (OHLC_SNAPSHOT_TOO_OLD) | unit, integration | TESTED; stale |
| liquidity-v1 | spread, depth, volume | quotes + last price (Kite) | yes | 12 UNAVAILABLE (CONTRACT_INCOMPLETE 11: no expiry in the claim; QUOTE_NOT_AVAILABLE 1) | unit (14 files reference it), integration | TESTED; never completed on real data |
| options-risk-v1 | premium, IV, greeks, OI context | option quotes + chain + OHLC (Kite) | yes | 11 UNAVAILABLE (CONTRACT_INCOMPLETE), 1 COMPLETED NEUTRAL (NOT_AN_OPTION: the one equity claim, not applicable) | unit, integration | TESTED; **never assessed a real option** |
| historical-pattern-v1 | how similar setups resolved | published pattern/outcome model (D32) | **no source** (no published model) | 12 UNAVAILABLE (PATTERN_PROVIDER_NOT_CONFIGURED) | unit, integration | TESTED; needs a real channel replay published |
| market-context-v1 | market regime | regime provider | **not wired** (G-16: the worker passes no regime provider) | 12 UNAVAILABLE | unit (1 file) | **PARTIAL**: always UNAVAILABLE at runtime; soft dependency only |
| independent-challenger-v1 | argues against the others' conclusion | the other agents' results | yes | **12 SKIPPED** (DEPENDENCY_NOT_COMPLETED) | unit, integration | TESTED; has never completed on real data (D19 open) |

**Real activity on :3180:** 156 agent runs = 12 orchestrator runs × 13 agents, all at 2026-11-21 22:05 UTC, one per real Telegram claim. No run since: no new claim (capture stopped), no scanner candidate.

## 3. Other engines with an agent-like role

| Engine | Code | Trigger | Persistence | Runtime on :3180 | Tests | Notes |
|---|---|---|---|---|---|---|
| Opportunity scanner (independent discovery) | `packages/opportunity` | `opportunity_queue` (scheduler slot or Scan now) | `opportunity_scans`, `opportunity_candidates` | 1 real scan, 0 candidates (19 Nov) | unit, integration | rule-based setups; no LLM |
| Telegram signal parser | `packages/signals` (`telegram-regex-v3`) | signal queue | `signals`, `options_claims` | 1 signal, 11 option claims | unit, integration, Python capture tests | deterministic; AI extraction is only shown beside it |
| Signal validation (decision intelligence: thesis, counter-thesis, source reliability) | `packages/decision-intelligence` | worker, per signal | `signal_validations` | 1 row | unit (5 files), integration | |
| Stop-loss validator | `packages/stop-loss` | per claim / candidate | `stop_loss_validations` | 12 rows | unit, integration | mandatory, deterministic |
| Risk engine (sizing, limits, breakers, drawdown) | `packages/risk`, `packages/planning` | per claim / decision | `risk_decisions`, … | 24 PENDING decisions | unit, integration | deterministic; owns capital limits |
| Decision engine + approval | `packages/decision` + DB doors | decision cycle; human approval | `user_decisions`, `decision_approvals` | 0 | unit, integration, browser | AI can never approve |
| Paper execution + management | `packages/execution`, `packages/paper` | worker management loop | `paper_*` | 0 | unit, integration | separate from any broker |
| Outcome learning cycle (attribution, calibration, insights) | `packages/outcomes` | worker timer | `learning_job_runs`, `trade_outcomes`, `learning_insights` | 1 445 cycles, nothing ingested | unit, integration | |
| Strategy learning cycle (degradation findings, proposals) | `packages/quant` | worker timer | `strategy_drift_events`, proposals | runs, 0 findings | unit, integration | proposals only; a person decides |
| Backtest cycle | `packages/quant` | worker timer, OFF unless `TWINS_QUANT_BACKTESTS_ENABLED` | `backtests` | off | unit, integration | |
| Telegram candidate cycle | worker | timer | candidates | 167 cycles since 19:53 UTC, 0 examined | unit, integration | |
| Entity annotation and event clustering | `packages/entities` | after each news evidence row | `entity_relationships`, `news_events` | 7 events; **0 entity mentions**; event type empty | unit, integration | see the pipeline audit |
| Web crawl worker | `services/worker/src/webCrawl.ts` | `web_crawl_queue` | crawl tables | **off** | unit, integration | |
| Security monitor (integrity baseline, audit anchors) | worker | timer | `audit_events` | 3 anchors since 19:53 UTC | unit, integration | |
| Approval bot (Telegram) | `services/approval-bot` | — | approval-bot tables | **not started by the launcher** | unit, integration | |

## 4. Findings the directive asks for

| Question | Finding |
|---|---|
| Duplicate agents | **None that decide the same thing.** Pairs that overlap on purpose: AI `telegram-extraction` vs the deterministic parser (shown side by side, never merged); AI `challenger` vs `independent-challenger-v1` (the AI only explains); AI `sentiment` vs `news-sentiment-v1` (the AI one is advisory and has never run); AI `options-explanation` vs `options-risk-v1`. Keep both sides of each pair: one decides, one explains. |
| Placeholder outputs | `market-context-v1` is always UNAVAILABLE at runtime (no regime provider wired, G-16) although `apps/api/src/marketRegime.ts` computes a regime from the feed snapshot for the screens. The exporter stubs (`packages/agents/src/exporters/stubs.ts`) are declared structure-only and answer NOT_CONFIGURED. |
| Never called | `packages/agents/src/debate.ts` (deterministic debate record, P1 #13): exported and unit-tested, no runtime or screen caller. `@twins/dataquality`, `@twins/confidence`, `@twins/analytics` are libraries used by other packages (signals, planning, outcomes), not standalone agents. |
| No real data | market-calendar, macro-global, news-sentiment, index-constituent-impact, historical-pattern (no source); technical-structure and price-action (OHLC_SNAPSHOT_TOO_OLD: Kite bars from 19 Nov); liquidity and options-risk never completed on a real option because every real option claim lacked an expiry (CONTRACT_INCOMPLETE). |
| No tests | none: every registered agent has unit and integration tests (`tests/unit/agents` 40 files, `tests/integration/agents` 10 files). |
| Overlapping responsibilities | technical-structure and price-action both read the same bars; they score different things (levels vs recent behaviour) and are cheap. Keep. |
| Missing agents | none needed as new classes. What is missing is **sources** (calendar, macro, news file, constituents, regime, published history), not agents. |
| Merge | none recommended. |
| Retire | `debate.ts` either gets a caller (the research screen's "Technical details") or is retired; the legacy `anthropic` connection row is already retired by D49. |

## 5. Section 9: the required capability review

For every proposed agent: does equivalent functionality exist, is it sufficient, is a separate agent needed. **No new agent was created**: in every case the capability already exists, or the gap is a data source or an owner decision.

| Proposed agent | Equivalent today | Sufficient? | Separate agent needed? | What is actually missing |
|---|---|---|---|---|
| Data Quality | `@twins/dataquality` rules (used by the signal engine), market-data checks (STALE/INVALID/UNVERIFIED), source lifecycle (0084) | yes for structure; no live quality score per provider | no | per-provider quality counters (G-14) |
| Source Reliability | `decision-intelligence/sourceReliability.ts`, channel scorecards, evidence classes OFFICIAL/CORROBORATED/UNVERIFIED | yes | no | real outcomes to score channels |
| Instrument Validation | `instrument-verification-v1` + contract choice rules | yes | no | a fresh instrument reference (daily Kite) |
| Data Provenance | provenance derivation (LIVE/DELAYED/SIMULATED/UNAVAILABLE), per-fetch provenance (web), t.me references | yes | no | — |
| Market Data Reconciliation | hub two-provider verification (AGREE/CONFLICT) | yes, manual | no | a second provider's credentials (Upstox) |
| Technical Analysis | technical-structure-v1, price-action-v1 | yes | no | fresh bars |
| Options Analytics, OI Intelligence, IV and Greeks, Volatility and Skew | options-risk-v1 (premium, OI context); IV/greeks model **inert** pending D9 (a rate) | partly | no | D9 decision; option chain refresh |
| Liquidity Intelligence | liquidity-v1 | yes | no | D11 (spread limit: 95 of 248 real quotes wider than 50 bp) |
| Market Regime | `marketRegime.ts` (screens), market-context-v1 (agent, unwired) | **no** | no | wire the regime provider into the worker (G-3) |
| Macro and Economic Events | macro-global-v1, market-calendar-v1 | code yes | no | FRED key + calendar source (G-4) |
| News Intelligence | ledger, entity annotation, event clustering, news-sentiment-v1, AI news agents | **partly** | no | event classification, importance scoring and entity coverage for Telegram news (G-2) |
| Sentiment and Narrative | news-sentiment-v1 (provider-supplied sentiment only, never inferred) | by design | no | a licensed sentiment source, or AI sentiment with owner approval |
| Independent Opportunity Discovery | opportunity scanner | yes | no | market hours + fresh data |
| Opportunity Ranking | scanner `rankScore` + rejection reasons | yes | no | — |
| Strategy Research, Strategy Validation, Backtesting and Walk-forward | `packages/quant` (lab, validation with chronological train/validation/out-of-sample, replay) | yes | no | real historical data and a validated strategy (D1) |
| Signal Quality | signal-integrity-v1 + options claims assessment | yes | no | — |
| Correlation Analysis | portfolio limits `maxCorrelatedRiskPct`, `correlatedIndexAgreement` in regime | partly | no | correlation matrix from real bars (G-11) |
| Risk Governance, Capital Allocation, Exposure Monitoring | `packages/risk`, `packages/planning`, circuit breakers, drawdown | yes (deterministic) | **no: must stay deterministic** | terms and fees on the instance |
| Portfolio Monitoring, Paper Execution Simulation, Trade Reconciliation | paper manager, position monitoring, DB fill reconciliation (`paper_position_fill_check`) | yes | no | real paper trades |
| Outcome Attribution, Pattern Discovery, Model Calibration | `packages/outcomes` (attribution, calibration), D32 historical patterns | yes | no | real closed trades; a channel replay |
| Drift Detection, Strategy Degradation | `outcomes/drift.ts`, quant degradation findings | yes | no | real outcomes |
| Learning Proposal, Human Review and Release | quant proposals (person decides), `learning_versions` PROPOSED → ACTIVE with append-only events (rollback is a recorded fact) | yes | no | — |
| System Health | heartbeats, Operations Centre, integrity baseline, audit anchors | yes in-app | no | external alert destination (G-13) |

For the three gaps that do need work (regime, news intelligence, macro/calendar sources), the eight questions are answered in [MISSING_CAPABILITIES_ROADMAP.md](MISSING_CAPABILITIES_ROADMAP.md) (inputs, outputs, consumer, test, failure behaviour).

## 6. Update, 26 November 2026 (final completion mission)

| Agent / engine | Change | State |
|---|---|---|
| `market-context-v1` | **no longer unwired**: the worker now builds a regime provider over the same OHLC snapshot the market agents read (`packages/agents/src/regime/ohlcRegimeProvider.ts`; 15 m bars plus complete-hour 1 h bars resampled from them, flagged `1h_resampled_from_15m`). Evidence only; the evaluation, decision and management cycles still pass `regime: null` (owner decision) | TESTED (5 unit); repository only until a worker restart. With today's six-day-old bars it will report `REGIME_UNUSABLE` (stale), honestly |
| Telegram signal parser | `telegram-regex-v4`: filler words after BUY/SELL are never instruments (the real "Buy only above …" became the equity `ONLY`) | TESTED; repository only |
| Equity-signal market refresh | was an **unapproved Yahoo Finance call** (2 real calls, both 404); now OFF unless `TWINS_SIGNAL_MARKET_REFRESH=yahoo` | TESTED; repository only |
| News annotation | writes `news_events.relevance_score` (`newsRelevance.ts`, documented scale: promotional / link-only 0 … typed and linked 0.9) | TESTED (5 unit + 1 integration); repository only |
| Opportunity scanner | real-data replay: 48 candidates over 30 Oct – 19 Nov (see `FINAL_OPPORTUNITY_ENGINE_REPORT.md`); observation: one signal bar can yield two drafts with different setup labels | REAL data, offline replay |
| Status check (directive Phase 5) | misleading statuses: none found; "always blocked": signal-integrity and instrument-verification blocked every real claim, **for true reasons** (no expiry, stale, stop-loss basis); "never invoked": `debate.ts` (unchanged); duplicates: none | — |

No agent was added: every capability the directive lists maps to an existing agent or engine; what was missing was wiring (regime), a correct parser rule and data.
