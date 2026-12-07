# End-to-end agent test: one signal through every stage (5 Dec 2026)

Owner request (5 Dec 2026): "Test properly: when a signal comes in, do all the agents work or not? Create dummy data yourself and test the agents fully, end to end."

Financial risk policy impact: no score weight, cap, agent verdict rule, size, gate or threshold changed. Two data-plumbing fixes (E2E-01, E2E-02) change WHICH evidence reaches those unchanged rules: research now receives a Telegram message's revision state and its channel's measured track record, the strength receives the channel playbook's recorded performance, and the worker labels a paper price by the source its snapshot declares. As a result a signal from a channel with a measured good record can now be released automatically at 75, and paper trades priced on the owner's real feed count as real P&L.

## The answer

- **Yes, every research agent works when a signal comes in.** All 13 production research agents ran on the signal and all 13 completed when every data source was supplied ({SUPPORTIVE: 12, CAUTION: 1}). With only the sources the server has today, 8 completed and 5 reported "no source" with their own reason (advisory until sourced, D18); none passed silently.
- **The whole chain runs**: capture, outbox, parser, candidate, research, stop-loss check, risk and sizing, the release gate, distribution, the trader's inbox, auto-execution, paper orders, targets and stop, outcomes, daily P&L and learning, plus the independent path from learned rules. The kill switch stops it at every step, and LIVE never engages.
- **A real signal is now released automatically when its channel has earned it (E2E-01, fixed).** The channel of S1 has a measured track record ({LOSS_SL: 20, WIN_T2: 30} archived calls, trust tier A, an owner-activated playbook). Research now receives that record and the message's revision state, so S1 scored **77.4** (74.2 without the playbook's strategy component) and was released with no administrator. The identical call from a channel with no history (S1u) scored **73** and was held back, as was S2 with the server's real sources (**65**).
- **A channel's imported history now becomes its track record automatically (TR-01, fixed).** Through the production path only (archive import API, evaluation, the owner's playbook route), a channel with 70 archived calls got trust tier A from 70 evaluable calls right after the evaluation (before: UNKNOWN (SOURCE_NOT_REGISTERED)). Once the platform owner used its measured playbook, its next live call scored **77.1** (74.2 without the playbook) and was released with no administrator. A channel with only 8 calls stayed "UNKNOWN", its playbook was refused, and its identical call scored **73** and was held.
- **Paper trades on the owner's real feed now count as real P&L (E2E-02, fixed).** Fills: {A_S1: [LIVE], B_S1: [LIVE], B_S3: [FIXTURE, LIVE]}. An exit observed on a synthetic snapshot stays test data.
- No research agent calls an AI model. They are fixed rules, so no fake model was needed. The test checked that no AI run was recorded.

## How it was run

- Test: `tests/integration/e2e/pipelineAgents.test.ts` (13 cases, all passed). Run time 9 s, started 2026-12-05T16:49:56.307Z.
- Database: a throwaway `postgres:16-alpine` (tmpfs) with all migrations applied, and a throwaway `redis:7-alpine`. Settings: `NODE_ENV=test TWINS_CI=1 LIVE_TRADING=false TRADING_MODE=paper`.
- Command: `npx vitest run --config vitest.integration.config.ts tests/integration/e2e`. This document was generated from the run's JSON artefact by `npx tsx tests/integration/e2e/formatReport.ts <artefact>`.
- Test clock: 2031-01-06T04:30:00.000Z (Monday, 10:00 IST), the synthetic calendar every pipeline test uses. Candidates left over from earlier runs on the same database: 0 retired before the run.
- **Real:** every function, route, store, database trigger and constraint, wired as the worker (`runPipelineStages`) and the API wire them.
- **Synthetic:** the message texts, all market data (bars, quotes, option chain, calendars, macro, news, index constituents, pattern statistics), the channel's archived history and its premium bars, the instrument terms and fees, and the premium path. The paper prices are the worker's own price source over `reload:` snapshot files that declare `kite-rest` (the owner's feed), except for S3's stop, observed on a snapshot declaring a synthetic source.
- **Supplied:** for signals S3, S4 and S5 only, the research package is the standard 13-agent fixture package (75.00 before the strategy component) used by every pipeline test. These signals exist to test the release, the traders and the kill switch.
- **No network:** no Telegram, Kite, AI provider or broker was reached. The broker transport was a recording fake, and it recorded 0 requests.

## The signals

| Signal | Text | Research | Purpose |
|---|---|---|---|
| S1 | BUY NIFTY 24500 CE 30 JAN 2031 ABOVE 120 SL 90 TGT 150 180 | real, every source supplied; channel with a measured record | the signal followed through every stage; released automatically |
| S1u | the same call from a second channel with no history | real, every source supplied | the honest "unknown channel" state; held back |
| S2 | the same at strike 24600 (S1's channel) | real, the server's sources only | the honest "no source" state; held back |
| S3 | the same at strike 24700 | supplied | the automatic release; the stop path |
| S4, S5 | strikes 24800, 24900 | supplied | the kill switch |
| S8 | (none: independent) | real, every source supplied | the learned-rule path |
| S10, S10t | the S1 call from two channels whose history was imported through the archive API (70 and 8 calls) | real, every source supplied | the track record and the owner's measured playbook (TR-01); released / held |

Traders: **W** (an administrator's policy allows BANKNIFTY only), **A** (approves in the inbox), **B** (auto-execution rule on PAPER, minimum strength 70). Each trader has 10,00,000 capital and risks 1% per trade.

## Stage by stage

| # | Stage | Result | Key numbers from this run |
|---|---|---|---|
| 1 | Intake: capture POST, durable outbox, worker | PASS | HTTP 200, accepted 1, redelivery duplicates 1, outbox rows 1 (COMPLETED, 1 attempt), messages stored 1, method api_live. Parsed: NIFTY 24500 CE 2031-01-30, entry above 120, stop 90, targets 150/180. claim kind "claim", approval possible: false (an option claim is UNVERIFIED and can never be approved directly) |
| 2 | Telegram candidacy | PASS | examined 1, created 1; TELEGRAM candidate, NEW, UNVERIFIED; entry 120, stop 90, targets [150, 180]; valid for 88 min; no message text on the candidate |
| 2b | The channel's measured track record | PASS | 50 archived calls labelled {LOSS_SL: 20, WIN_T2: 30} by the outcome evaluator; trust tier A (scorecard as of 2030-12-15T00:00:00.000Z); playbook {version: 1, state: ACTIVE, activatedBy: platform owner, outOfSample: {resolved: 50, avgR: 0.8, winRate: 0.6, drift: INSUFFICIENT_DATA}} |
| 3 | Research, every source supplied | PASS | 13 of 13 agents ran, 13 completed; {SUPPORTIVE: 12, CAUTION: 1}; assessment RESEARCH_SUPPORTIVE; AI runs 0 |
| 3b | Research, the server's sources only | PASS | 13 ran, 8 completed, 5 UNAVAILABLE with their own reasons; assessment RESEARCH_SUPPORTIVE |
| 3c | Research, the same call from a channel with no history | PASS | 13 of 13 completed; assessment RESEARCH_SUPPORTIVE; Signal Integrity [SOURCE_INTELLIGENCE_UNAVAILABLE, STOP_VERY_WIDE]; Challenger [SOURCE_INTELLIGENCE_NOT_VALID] |
| 4 | Stop-loss, risk, sizing, strength | PASS | S1 strength 77.4 (STRONG, completeness 1, caps []; 74.2 without the strategy component); S1u strength 73 (caps []); S2 strength 65 (caps [STALE_OR_UNUSABLE_EVIDENCE]). "Strength 77.4/100 (not a win probability; not yet calibrated on real outcomes)" |
| 5a | Release gate, real research | PASS | rule PLATFORM_DEFAULT score >= 75; auto-released 1 (S1: {rule_source: PLATFORM_DEFAULT, strength: 77.40, min_strength: 75}), held back 2; S1u: "held back (score 73 < 75)"; S2: "held back (score 65 < 75)"; distributed 2; S1 to traders: {W: WITHHELD:underlying_not_allowed, A: DISTRIBUTED:default_all, B: DISTRIBUTED:default_all} |
| 5 | Release and distribution | PASS | S1: real research, measured channel -> auto-released (PLATFORM_DEFAULT, no review) -> distributed. S3: SUPPLIED research, strength 78.2 -> auto-released (PLATFORM_DEFAULT, no review). S1u: real research, unknown channel: held back, distributed to nobody. S2: held back, distributed to nobody. S1 to traders: {W: WITHHELD:underlying_not_allowed, A: DISTRIBUTED:default_all, B: DISTRIBUTED:default_all}. Risk assessments: 4 for A and B, 0 for W |
| 6 | Inbox, auto-execution, paper orders, management | PASS | decisions 4, approval requests 4, inbox items 4; size 2 lots / 150 (multiplier 0.5), loss at stop 4578.18; A approved S1 in the inbox: 200 APPROVED; auto-execution {approved: 2, executed: 2, belowStrength: 0, refused: 0}; fills [A/S1 150 @ 120.0600 (LIVE), B/S3 150 @ 120.0600 (LIVE), B/S1 150 @ 120.0600 (LIVE)]; premium 151: {exits: 2, closed: 0}, premium 181: {exits: 2, closed: 2}, S3 premium 85: {exits: 1, closed: 1}. Final: {A_S1: CLOSED, B_S1: CLOSED, B_S3: CLOSED} |
| 7 | Outcomes, daily P&L, learning | PASS | [A TARGET_HIT net 6780.70, B TARGET_HIT net 6780.70, B STOP_HIT net -5327.03]; fill price sources {A_S1: [LIVE], B_S1: [LIVE], B_S3: [FIXTURE, LIVE]}; 3 rows, all TELEGRAM, this channel, finality [FINAL]. Daily row A: {day: 2031-01-06, netPnl: 6780.70, trades: 1, fixtureNetPnl: none, fixtureTrades: 0, partial: 0, missing: 0, corrected: 0}. Daily row B: {day: 2031-01-06, netPnl: 6780.70, trades: 1, fixtureNetPnl: -5327.03, fixtureTrades: 1, partial: 0, missing: 0, corrected: 0}. Learning: 2 traders, 3 final outcomes ingested, 49 insights, calibration {status: CALIBRATING, holdout: 1}; trader B CALIBRATING on 2 records |
| 8 | Independent candidate from learned rules | PASS | archive 342 messages in 7 pages, live rows written 0; 215 calls evaluated; 47 rules, 22 VALIDATED; activation: platform owner 200; administrator 403; scan {status: COMPLETED, created: 1, learnedRuleSetVersion: 1, rulesUsed: 22}; candidate {source: INDEPENDENT, rankScore: 80, learnedRules: [direction=BULLISH, direction=BULLISH&entryStyle=breakout, direction=BULLISH&entryStyle=breakout&rewardRisk=1_2, direction=BULLISH&entryStyle=breakout&timeOfDay=OPENING, direction=BULLISH&rewardRisk=1_2]}; research {assessment: RESEARCH_NEUTRAL, completed: 12, of: 13}; strength 58.3 (caps [STALE_OR_UNUSABLE_EVIDENCE]); gate: held (HELD_BELOW_THRESHOLD) -> administrator 'Release anyway'; distribution {W: WITHHELD:underlying_not_allowed, A: DISTRIBUTED:default_all, B: DISTRIBUTED:default_all} |
| 9 | Kill switch and LIVE | PASS | intake while on: 503 intake_paused; release while on: HELD_SAFETY; auto-execution while on: {approved: 0, executed: 0, refused: 1, step: APPROVAL}; paper orders added while on: 0; research while on: SAFETY_REFUSED; after the switch went off: {autoReleased: 1}. LIVE request: REFUSED; activation {effective: PAPER, unmet: [MASTER_SWITCH, TRADER_SELECTED, BROKER_VERIFIED, SESSION_VALID, LIMITS_CONFIGURED]}; live auto-execute: SKIPPED not_live; live loop {traders: 0, failed: 0}; broker requests 0; live orders 0 |
| 10 | A channel's imported history becomes its track record (TR-01) | PASS | imported {measured: {calls: 70, pages: 2}, thin: {calls: 8, pages: 1}}, live rows written 0; trust before: UNKNOWN (SOURCE_NOT_REGISTERED); track record {tier: A, evaluable: 70, labelled: 70, liveIdentifierLinked: true, trigger: after the evaluation, automatically}; thin {tier: UNKNOWN, evaluable: 8}; point in time: a signal before the scorecard's as-of: NO_SCORECARD_AT_SIGNAL_TIME; after it: tier A; same-day rebuild: no new scorecard run; playbook {admin: 403, thinChannel: 409 evaluation_sample_too_small, staleVersion: 409 stale_version, owner: 201 version 1 (out of sample: 49 resolved calls after 21 profile calls, avgR 0.7255), replay: 200 replayed, no new version}; research {measured: {si: [STOP_VERY_WIDE], ch: [], completed: 13}, thin: {si: [SOURCE_INTELLIGENCE_UNAVAILABLE, STOP_VERY_WIDE], ch: [SOURCE_INTELLIGENCE_NOT_VALID], completed: 13}}; strength {measured: 77.1, measuredWithoutPlaybook: 74.2, thin: 73}; gate {measured: {rule_source: PLATFORM_DEFAULT, strength: 77.10, min_strength: 75}, thin: held back (score 73 < 75)}; distribution {W: WITHHELD:underlying_not_allowed, A: DISTRIBUTED:default_all, B: DISTRIBUTED:default_all} |

## Every research agent, signal S1 (every source supplied)

| Agent | Ran | Status | Verdict | Evidence items | Findings, or the reason it could not run |
|---|---|---|---|---|---|
| historical-pattern-v1 | yes | COMPLETED | SUPPORTIVE | 2 | EXPECTANCY_SUPPORTIVE, PAYOFF_RATIO, WIN_RATE_SUPPORTIVE |
| independent-challenger-v1 | yes | COMPLETED | SUPPORTIVE | 13 | none |
| index-constituent-impact-v1 | yes | COMPLETED | SUPPORTIVE | 3 | SECTOR_CONCENTRATION, WEIGHTED_IMPACT_SUPPORTIVE |
| instrument-verification-v1 | yes | COMPLETED | SUPPORTIVE | 2 | none |
| liquidity-v1 | yes | COMPLETED | SUPPORTIVE | 2 | SPREAD_TIGHT, VOLUME_ADEQUATE |
| macro-global-v1 | yes | COMPLETED | SUPPORTIVE | 2 | BREADTH_NO_CONFLICT, TREND_ALIGNED |
| market-calendar-v1 | yes | COMPLETED | SUPPORTIVE | 3 | none |
| market-context-v1 | yes | COMPLETED | SUPPORTIVE | 2 | EVENT_RISK_UNKNOWN, REGIME_ALIGNED, REGIME_FLAG_1H_RESAMPLED_FROM_15M, REGIME_FLAG_EVENT_RISK_UNKNOWN, REGIME_FLAG_IV_UNAVAILABLE, REGIME_FLAG_UNUSABLE_TIMEFRAMES_5M |
| news-sentiment-v1 | yes | COMPLETED | SUPPORTIVE | 5 | AGGREGATE_SENTIMENT_SUPPORTIVE, SUPPORTIVE_NEWS |
| options-risk-v1 | yes | COMPLETED | SUPPORTIVE | 2 | CHAIN_STRUCTURE, EXPIRY_DISTANT, OPTION_MODEL_NOT_CONFIGURED, STOP_IMPLIED_UNDERLYING_MOVE |
| price-action-v1 | yes | COMPLETED | SUPPORTIVE | 2 | CONSECUTIVE_CANDLES_ALIGNED, ENTRY_NEAR_RECENT_EXTREME |
| signal-integrity-v1 | yes | COMPLETED | CAUTION | 3 | STOP_VERY_WIDE |
| technical-structure-v1 | yes | COMPLETED | SUPPORTIVE | 2 | BREAKOUT_ALIGNED, MA_ALIGNED, MOMENTUM_ALIGNED, REGIME_TRENDING, STRUCTURE_ALIGNED, SUPPORT_NEARBY |

## Every research agent, signal S1u (the same call from a channel with no history)

| Agent | Ran | Status | Verdict | Evidence items | Findings, or the reason it could not run |
|---|---|---|---|---|---|
| historical-pattern-v1 | yes | COMPLETED | SUPPORTIVE | 2 | EXPECTANCY_SUPPORTIVE, PAYOFF_RATIO, WIN_RATE_SUPPORTIVE |
| independent-challenger-v1 | yes | COMPLETED | CAUTION | 13 | SOURCE_INTELLIGENCE_NOT_VALID |
| index-constituent-impact-v1 | yes | COMPLETED | SUPPORTIVE | 3 | SECTOR_CONCENTRATION, WEIGHTED_IMPACT_SUPPORTIVE |
| instrument-verification-v1 | yes | COMPLETED | SUPPORTIVE | 2 | none |
| liquidity-v1 | yes | COMPLETED | SUPPORTIVE | 2 | SPREAD_TIGHT, VOLUME_ADEQUATE |
| macro-global-v1 | yes | COMPLETED | SUPPORTIVE | 2 | BREADTH_NO_CONFLICT, TREND_ALIGNED |
| market-calendar-v1 | yes | COMPLETED | SUPPORTIVE | 3 | none |
| market-context-v1 | yes | COMPLETED | SUPPORTIVE | 2 | EVENT_RISK_UNKNOWN, REGIME_ALIGNED, REGIME_FLAG_1H_RESAMPLED_FROM_15M, REGIME_FLAG_EVENT_RISK_UNKNOWN, REGIME_FLAG_IV_UNAVAILABLE, REGIME_FLAG_UNUSABLE_TIMEFRAMES_5M |
| news-sentiment-v1 | yes | COMPLETED | SUPPORTIVE | 5 | AGGREGATE_SENTIMENT_SUPPORTIVE, SUPPORTIVE_NEWS |
| options-risk-v1 | yes | COMPLETED | SUPPORTIVE | 2 | CHAIN_STRUCTURE, EXPIRY_DISTANT, OPTION_MODEL_NOT_CONFIGURED, STOP_IMPLIED_UNDERLYING_MOVE |
| price-action-v1 | yes | COMPLETED | SUPPORTIVE | 2 | CONSECUTIVE_CANDLES_ALIGNED, ENTRY_NEAR_RECENT_EXTREME |
| signal-integrity-v1 | yes | COMPLETED | CAUTION | 2 | SOURCE_INTELLIGENCE_UNAVAILABLE, STOP_VERY_WIDE |
| technical-structure-v1 | yes | COMPLETED | SUPPORTIVE | 2 | BREAKOUT_ALIGNED, MA_ALIGNED, MOMENTUM_ALIGNED, REGIME_TRENDING, STRUCTURE_ALIGNED, SUPPORT_NEARBY |

## Every research agent, signal S2 (only the sources the server has today)

| Agent | Ran | Status | Verdict | Evidence items | Findings, or the reason it could not run |
|---|---|---|---|---|---|
| historical-pattern-v1 | yes | UNAVAILABLE | UNAVAILABLE | 0 | PATTERN_PROVIDER_NOT_CONFIGURED |
| independent-challenger-v1 | yes | COMPLETED | SUPPORTIVE | 8 | none |
| index-constituent-impact-v1 | yes | UNAVAILABLE | UNAVAILABLE | 0 | CONSTITUENT_PROVIDER_NOT_CONFIGURED |
| instrument-verification-v1 | yes | COMPLETED | SUPPORTIVE | 2 | none |
| liquidity-v1 | yes | COMPLETED | SUPPORTIVE | 2 | SPREAD_TIGHT, VOLUME_ADEQUATE |
| macro-global-v1 | yes | UNAVAILABLE | UNAVAILABLE | 0 | MACRO_PROVIDER_NOT_CONFIGURED |
| market-calendar-v1 | yes | UNAVAILABLE | UNAVAILABLE | 0 | HOLIDAY_CALENDAR_NOT_CONFIGURED |
| market-context-v1 | yes | COMPLETED | SUPPORTIVE | 2 | EVENT_RISK_UNKNOWN, REGIME_ALIGNED, REGIME_FLAG_1H_RESAMPLED_FROM_15M, REGIME_FLAG_EVENT_RISK_UNKNOWN, REGIME_FLAG_IV_UNAVAILABLE, REGIME_FLAG_UNUSABLE_TIMEFRAMES_5M |
| news-sentiment-v1 | yes | UNAVAILABLE | UNAVAILABLE | 0 | NEWS_PROVIDER_NOT_CONFIGURED |
| options-risk-v1 | yes | COMPLETED | SUPPORTIVE | 2 | CHAIN_STRUCTURE, EXPIRY_DISTANT, OPTION_MODEL_NOT_CONFIGURED, STOP_IMPLIED_UNDERLYING_MOVE |
| price-action-v1 | yes | COMPLETED | SUPPORTIVE | 2 | CONSECUTIVE_CANDLES_ALIGNED, ENTRY_NEAR_RECENT_EXTREME |
| signal-integrity-v1 | yes | COMPLETED | CAUTION | 3 | STOP_VERY_WIDE |
| technical-structure-v1 | yes | COMPLETED | SUPPORTIVE | 2 | BREAKOUT_ALIGNED, MA_ALIGNED, MOMENTUM_ALIGNED, REGIME_TRENDING, STRUCTURE_ALIGNED, SUPPORT_NEARBY |

## Every research agent, independent candidate S8 (learned rule, every source supplied)

| Agent | Ran | Status | Verdict | Evidence items | Findings, or the reason it could not run |
|---|---|---|---|---|---|
| historical-pattern-v1 | yes | COMPLETED | SUPPORTIVE | 2 | EXPECTANCY_SUPPORTIVE, PAYOFF_RATIO, WIN_RATE_SUPPORTIVE |
| independent-challenger-v1 | yes | COMPLETED | CAUTION | 12 | SOURCE_INTELLIGENCE_MISSING |
| index-constituent-impact-v1 | yes | COMPLETED | NEUTRAL | 1 | NOT_AN_INDEX_SIGNAL |
| instrument-verification-v1 | yes | COMPLETED | SUPPORTIVE | 2 | none |
| liquidity-v1 | yes | COMPLETED | SUPPORTIVE | 2 | SPREAD_TIGHT, VOLUME_ADEQUATE |
| macro-global-v1 | yes | COMPLETED | SUPPORTIVE | 2 | BREADTH_NO_CONFLICT, TREND_ALIGNED |
| market-calendar-v1 | yes | COMPLETED | SUPPORTIVE | 3 | none |
| market-context-v1 | yes | UNAVAILABLE | UNAVAILABLE | 0 | NO_REGIME |
| news-sentiment-v1 | yes | COMPLETED | SUPPORTIVE | 5 | AGGREGATE_SENTIMENT_SUPPORTIVE, SUPPORTIVE_NEWS |
| options-risk-v1 | yes | COMPLETED | NEUTRAL | 1 | NOT_AN_OPTION |
| price-action-v1 | yes | COMPLETED | CAUTION | 2 | EXTENDED_RUN_ALIGNED, VOLATILITY_EXPANSION, ENTRY_NEAR_RECENT_EXTREME |
| signal-integrity-v1 | yes | COMPLETED | CAUTION | 2 | REVISION_STATE_UNKNOWN, SOURCE_INTELLIGENCE_NOT_RECORDED, STOP_VERY_TIGHT |
| technical-structure-v1 | yes | COMPLETED | CAUTION | 2 | MOMENTUM_STRETCHED, BREAKOUT_ALIGNED, MA_ALIGNED, REGIME_TRENDING, STRUCTURE_INSUFFICIENT, TREND_ALIGNED |

## Why S1 scored 77.4 and S1u 73: the strength components

| Component | Weight | S1 status | S1 value | S1 contribution | S1u status | S1u value | S1u contribution |
|---|---|---|---|---|---|---|---|
| TECHNICAL_STRUCTURE | 14 | SCORED | 1 | 4.9 | SCORED | 1 | 4.9 |
| PRICE_ACTION | 12 | SCORED | 1 | 4.2 | SCORED | 1 | 4.2 |
| MARKET_CONTEXT | 14 | SCORED | 1 | 4.9 | SCORED | 1 | 4.9 |
| HISTORICAL_PATTERN | 14 | SCORED | 1 | 14 | SCORED | 1 | 14 |
| NEWS_SENTIMENT | 8 | SCORED | 1 | 4.57 | SCORED | 1 | 4.57 |
| CALENDAR_MACRO | 6 | SCORED | 1 | 3.43 | SCORED | 1 | 3.43 |
| LIQUIDITY | 10 | SCORED | 1 | 10 | SCORED | 1 | 10 |
| SIGNAL_INTEGRITY | 8 | SCORED | 0.3 | 2.4 | SCORED | 0.3 | 2.4 |
| CHALLENGER | 6 | SCORED | 0 | 0 | SCORED | -0.4 | -2.4 |
| STRATEGY_PERFORMANCE | 8 | SCORED | 0.8 | 6.4 | MISSING | none | 0 |

The score is 50 plus half of the sum of contributions (out of 100 weight). Positive contributions within one evidence family are capped, so the price agents together add at most 14, and the challenger can only subtract.

## Findings

| ID | Severity | Finding | Status | Evidence from this run |
|---|---|---|---|---|
| E2E-01 | P1 | Auto-release at score >= 75 could not be reached by real research for a Telegram signal: research never received the message's revision state or the channel's track record, and the strength never received the strategy component | FIXED (data plumbing only; no weight, cap, verdict rule or threshold changed): packages/agents/src/research/telegramContext.ts (revision state + source-intelligence-v1 into research), packages/opportunity/src/cycle.ts, packages/planning/src/strategyEvidence.ts (the channel's ACTIVE playbook), worker and API wiring | {before: {strengthS1: 73, signalIntegrityFindings: [REVISION_STATE_UNKNOWN, SOURCE_INTELLIGENCE_NOT_RECORDED, STOP_VERY_WIDE], challengerFindings: [SOURCE_INTELLIGENCE_MISSING], strategyComponent: MISSING, run: 2026-12-05T15:49:54Z}, measuredChannel: {strength: 77.4, uncapped: 77.4, withoutStrategyComponent: 74.2, caps: [], signalIntegrityComponent: 0.3, challengerComponent: 0, strategyComponent: 0.8, signalIntegrityFindings: [STOP_VERY_WIDE], challengerFindings: [], gate: AUTO_RELEASED}, unknownChannel: {strength: 73, challengerComponent: -0.4, strategyComponent: MISSING, signalIntegrityFindings: [SOURCE_INTELLIGENCE_UNAVAILABLE, STOP_VERY_WIDE], challengerFindings: [SOURCE_INTELLIGENCE_NOT_VALID], gate: HELD_BELOW_THRESHOLD}} |
| E2E-02 | P2 (known gap TR-26) | The worker labelled every paper price FIXTURE (auto-execution and the management loop), so trades filled or exited on the owner's real feed were FIXTURE outcomes: the real daily net P&L stayed empty and calibration excluded them | FIXED: services/worker/src/index.ts paperPriceProviderFor labels each price by the snapshot's declared source (@twins/execution snapshotPriceProvider; the API registry's real price sources are the same list) + unit test tests/unit/execution/snapshotPriceProvider.test.ts | {before: {dailyRowA: netPnl none, fixtureTrades 1, dailyRowB: netPnl none, fixtureTrades 2}, fillSources: {A_S1: [LIVE], B_S1: [LIVE], B_S3: [FIXTURE, LIVE]}, dailyRowA: {day: 2031-01-06, netPnl: 6780.70, trades: 1, fixtureNetPnl: none, fixtureTrades: 0, partial: 0, missing: 0, corrected: 0}, dailyRowB: {day: 2031-01-06, netPnl: 6780.70, trades: 1, fixtureNetPnl: -5327.03, fixtureTrades: 1, partial: 0, missing: 0, corrected: 0}} |
| E2E-03 | P3 | signal-integrity-v1 told every Telegram candidate it was 'not linked to a stored message' (false: the candidate names its message; only the revision state was missing from the research input) | FIXED: packages/agents/src/agents/signalIntegrity.ts (summary text only; same code, severity and verdict) + unit test tests/unit/agents/signalIntegrity.test.ts. Since the E2E-01 fix the revision state is supplied, so the finding no longer appears for a stored message | {signalIntegrityFindingsS1: [STOP_VERY_WIDE]} |
| E2E-04 | INFO (owner decision on record, G-16/G-23) | Every decision is sized at 50% because the worker's evaluation and decision cycles pass regime: null and quotes: null | AS DESIGNED until the owner decides; not changed | {sizeMultiplier: 0.5, lots: 2, restrictions: [MARKET_DATA_UNAVAILABLE, LIQUIDITY_UNKNOWN, SIZE_RESTRICTED, SIZE_REDUCED]} |
| E2E-05 | P3 | market-context-v1 is UNAVAILABLE (NO_REGIME) for every equity candidate: the worker's regime provider maps only NIFTY, BANKNIFTY and SENSEX, so an equity candidate is capped at strength 65 (STALE_OR_UNUSABLE_EVIDENCE) | OPEN (no effect on the VPS today: its scanner universe is NIFTY,BANKNIFTY) | {underlying: L2A450C8, marketContext: UNAVAILABLE NO_REGIME} |
| TR-01 | P1 | An imported and evaluated channel history never became that channel's track record: the signal-history evaluation (0115) did not feed the scorecard / trust tier research reads (keyed by the LIVE channel identifier), and no service performed the owner's channel-playbook activation, so a live channel stayed 'unknown' and could not reach 75 on real research | FIXED: packages/quant/src/channelTrackRecord.ts (outcome labels on the stored series -> explicit live-identifier link -> point-in-time scorecard and trust tier -> pattern library; the measured playbook through the existing owner activation), apps/api/src/signalHistoryApi.ts (run after every evaluation; GET track-records, POST track-records/rebuild, POST track-records/playbook, owner only, expectedVersion + idempotency key, audited), admin Signal history page | {before: {trust: {tier: UNKNOWN, reason: SOURCE_NOT_REGISTERED}, note: imported and evaluated history, live identifier unknown to research; the thin-history channel below shows the same outcome: strength under 75, held}, after: {trust: {tier: A, evaluable: 70, scorecardAsOf: 2026-12-05T00:00:00.000Z}, playbook: {version: 1, resolvedOutOfSample: 49, avgR: 0.7255}, strength: 77.1, withoutPlaybook: 74.2, gate: AUTO_RELEASED, distribution: {W: WITHHELD:underlying_not_allowed, A: DISTRIBUTED:default_all, B: DISTRIBUTED:default_all}}, thinChannel: {tier: UNKNOWN, evaluable: 8, playbook: refused: evaluation_sample_too_small, strength: 73, gate: HELD_BELOW_THRESHOLD}} |

### E2E-01 in plain words

The owner's rule (5 Dec 2026) sends a signal to traders without an administrator when its score is 75 or more. Before this fix the best a real Telegram signal could score was 73, because three inputs never reached the scoring: research got no revision state for the message and no source intelligence for the channel (so Signal Integrity and the Independent Challenger were always CAUTION), and the worker passed `strategy: null`. The rules, weights, caps and the 75 threshold were right; the data plumbing was missing.

Now, for every Telegram candidate, the research stage reads:
1. **The message's revision state** from the stored message and its other versions (the same classification a stored risk decision uses). A superseded version now blocks, and edited levels are flagged.
2. **The channel's source intelligence** (`source-intelligence-v1`, point in time as of the message): its scorecard trust tier and the pattern library's confidence. A channel with no measured history gets the explicit "unavailable" result, and the agents still treat it as CAUTION.
3. **The strategy component**: the channel's ACTIVE, owner-activated playbook and the performance its out-of-sample evaluation recorded. With no playbook (or more than one), it stays missing.

In this run the measured channel's call scored 77.4 and was released automatically. The identical call from a channel with no history scored 73 and waits in the administrator's queue, where "Release anyway" still works (stage 8). A channel needs a scorecard from its evaluated history, and a playbook the platform owner has activated, before its signals can pass 75 on real research.

### TR-01 in plain words

E2E-01 let research read a channel's measured track record, but nothing in production built one: the signal-history import and evaluation wrote their own tables, while research reads the scorecard and trust tier of the channel's LIVE identifier. So a real channel stayed "unknown" however much history was imported, and no service performed the owner's playbook activation.

Now:
1. **After every evaluation** (and from the "Rebuild track record" action), each archived channel's calls are labelled by the existing outcome evaluator on the stored price bars, the archive is linked on the record to the live identifier of the same Telegram chat id, and the existing scorecard, trust tier and pattern library are rebuilt as of the start of the day. A live signal only sees calls resolved before it (point in time). Fewer than 30 evaluable calls stay "insufficient evidence", which research treats as a caution.
2. **"Use this channel's measured playbook"** (platform owner only, on the Signal history page): the channel's style is described on its oldest 30% of evaluated calls and evaluated out of sample on the rest, net of costs. It goes through the existing owner activation, which needs at least 30 resolved calls and no drift. The owner confirms the playbook version they saw, and an idempotency key makes a repeated click harmless. Nothing is activated automatically.

In this run the measured channel's next call scored 77.1 and was released automatically. The thin channel's identical call scored 73 and was held.

## What cannot run without an owner connection

| Item | Needs | What the test shows |
|---|---|---|
| Owner-feed agents: instrument verification, technical structure, price action, liquidity, options risk, market context | the feed owner's Kite read-only sign-in each trading morning (the snapshot files) | all complete on a synthetic snapshot of the same shape |
| Five "advisory until sourced" agents: market calendar, macro, news sentiment, index constituents, historical pattern | a data source per agent (calendar, macro, news and sentiment, constituents, pattern library); no exporter exists yet | with no source, UNAVAILABLE with the reason codes in table 3b; with a synthetic source, they complete |
| Live Telegram signals | the owner's Telegram account signed in to the capture client, and the signal channel posting | the capture POST, outbox and worker path runs on a synthetic message |
| Signal-history import | the owner's Telegram sign-in; option premium bars from a licensed file (Kite has no expired-option history) | the import, evaluation, learning and activation ran on a synthetic two-year history |
| Source intelligence and playbook for a channel | a scorecard built from the channel's evaluated history, and a playbook the platform owner activates | built from the evaluated history automatically and the playbook activated by the owner through the production routes (stage 10); a channel without them, or with too little history, stays at CAUTION and is held (S1u, S10t) |
| LIVE orders | the server master switch, plus the trader's LIVE selection, a verified broker session and limits | the master switch is off: activation PAPER, no broker request |
| The ten LLM "TWINS agents" and the integration experts | an approved OpenRouter route per task, and budget | not in the trading path; not exercised; no AI run was recorded |
