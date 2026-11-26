# TWINS independent opportunity engine report (26 November 2026)

*Deliverable 6. TWINS does not depend on Telegram: the independent engine (`packages/opportunity`, `opportunity_queue`) scans the owner's market feed. This report adds an **offline historical replay of the production scanner over real Kite bars**, run in this mission (script kept at the session scratchpad, `opportunity-replay.ts`; it read the feed file only: no database, no network, nothing stored).*

## 1. The pipeline and its state

| Stage (directive order) | Implementation | Live on :3180 | Evidence |
|---|---|---|---|
| Market data | Kite owner feed: 15-minute index bars, quotes, option chain | **stale** (19 Nov; token expired) | feed files |
| Instrument universe | `buildUniverse` (NIFTY, BANKNIFTY on NSE) | configured | launcher status "scanner on (NSE: NIFTY, BANKNIFTY)" |
| Data quality validation | `ohlcProblem` (structure), `SYMBOL_MISMATCH`, `INSUFFICIENT_HISTORY`, `FROM_FUTURE`, `STALE` (bar end + 30 min) | in force | scan skip reasons |
| Market regime | **new**: `ohlcRegimeProvider` over the same feed; HIGH_VOLATILITY / RISK_OFF block a scan slot | the scanner cycle still passes `regime: null` on :3180 (owner decision); the research agent gets it after a worker restart | replay: 3 slots `REGIME_BLOCKED:HIGH_VOLATILITY` |
| Technical and options analysis | `detectSetups` (breakout, pullback, momentum, reversal, breakdown), higher-timeframe trend (resampled 1 h), then the research agents (technical, price action, options risk) | in force | replay; research runs |
| Liquidity checks | liquidity agent (quotes), D11 spread limit open | in force (stale data) | agent runs |
| Opportunity discovery | `runOpportunityScan`, rank (`rankSetup`), reward:risk against structure (`screenRewardRisk`) | 1 real scan (19 Nov 06:43 UTC): NIFTY breakout found and refused, reward:risk 1.39 < 1.5 against a swing high | `SCAN_EVIDENCE_2026-11-19.md` |
| Strategy evaluation | validation gate, D1 "annotate for paper" | in force | `user_decisions` |
| Deterministic risk checks | stop-loss rule, sizing with charges, limits, breakers | in force; **needs instrument terms and fees** | tests |
| Recommendation | decision engine (QUALIFIED / NO_TRADE) | none yet (no candidate since 19 Nov) | `user_decisions` 0 |

## 2. What every candidate carries (directive checklist)

| Required | Field(s) |
|---|---|
| Evidence | `evidence[]`: setup class, detector version, timeframe, signal-bar time, reasons; scan evidence (bars read, series hash) |
| Source timestamps | signal-bar time, series `lastBarAt`, provider `asOf`, candidate `createdAt` / `expiresAt` |
| Instrument and contract identity | underlying + exchange; an index candidate names **no contract** until the person chooses one (D22: only options the latest option-data press quoted) |
| Strategy | `setup` + detector version; strategy version via the validation gate |
| Confidence / quality metric with documented meaning | `rankScore` 0–100 (`rank.ts`: 30 for a valid setup, +20 higher-timeframe agreement, regime and setup-agreement adjustments; minimum 40) and the structural reward:risk |
| Risk evaluation | stop, three targets, invalidation; sizing and limits at evaluation |
| Rejection reasons | every skipped instrument has a reason code (and the evidence it rests on) |
| Data freshness | `STALE` refusal at bar end + 30 minutes; `dataSource` LIVE / HISTORICAL / FIXTURE |

## 3. Replay of the production scanner on real Kite bars (offline)

| Item | Value |
|---|---|
| Data | `owner-feed.ohlc.json`, written 19 Nov 06:41 UTC by the owner's Kite feed: NSE:NIFTY and NSE:BANKNIFTY, 329 fifteen-minute bars each (30 Oct – 19 Nov 2026) |
| Method | `runOpportunityScan` (production code, default configuration, universe NIFTY + BANKNIFTY) at **one minute after every bar close**, seeing only bars up to that moment (causal); regime from the new `ohlcRegimeProvider`; no calendar (none is configured) |
| Slots | 329; 271 completed (58 before enough history) |
| **Candidates** | **48** on 8 trading days (6 – 19 Nov): BANKNIFTY 31 (breakout 13, momentum 9, other 9), NIFTY 17 (breakout 8, momentum 6, other 2, reversal 1); all long |
| Rejections (instrument-slots) | no setup 314; rank below 40: 216 (e.g. pullback, momentum, breakout at 30–35); reward:risk blocked by a near swing level 36; high-volatility regime 3; insufficient history 116 |
| What it proves | the independent engine finds and refuses setups on **real** market data with recorded reasons; nothing is invented when data is missing |
| What it does not prove | that these candidates would have been profitable (no fills, costs or outcomes were simulated here; the quant lab's backtests do that and need a dataset imported first) |

Observation: some slots produce two drafts from one signal bar (e.g. `BREAKOUT` and `OTHER` with identical levels): two detector rules fire on the same bar and each keeps its own dedupe key. Worth a review (they double-count one market event).

## 4. Why no candidate exists on :3180, and what unblocks it

1. Fresh market data: the owner's Kite sign-in in market hours (the feed owner first needs its Access Code; see the Kite report), then refresh and Scan now (or the scheduled scans, D8, which stay off with the scheduler).
2. Instrument terms and fee schedules (sizing).
3. Optionally: the scanner cycle's `regime` (owner decision; the provider exists now).
