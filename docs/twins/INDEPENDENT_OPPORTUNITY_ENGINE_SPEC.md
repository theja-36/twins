# Independent opportunity engine specification (26 November 2026)

*Deliverable 3, owner directive of 26 Nov 2026, section 2. The engine is **independent of Telegram**: it reads the owner's market feed (Kite, read-only) and nothing else. The live evidence and the offline replay over real Kite bars are in [FINAL_OPPORTUNITY_ENGINE_REPORT.md](FINAL_OPPORTUNITY_ENGINE_REPORT.md); this document is the specification and its current coverage. Nothing in it was changed in this mission, except the research additions named in §4.*

## 1. Pipeline

| # | Stage | Rule | Code | Status |
|---|---|---|---|---|
| 1 | Approved instrument universe | NSE indices NIFTY, BANKNIFTY (launcher `TWINS_OPPORTUNITY_UNIVERSE`); only listed underlyings | `buildUniverse` (`packages/opportunity`) | TESTED; live config |
| 2 | Data-quality gate | every bar structurally valid (`ohlcProblem`); symbol matches; enough history; no bar from the future; not stale (bar end + 30 min) | `packages/opportunity/src/scan.ts` | TESTED; REAL (19 Nov) |
| 3 | Market regime | HIGH_VOLATILITY / RISK_OFF block a scan slot | `ohlcRegimeProvider` | TESTED; scanner passes `regime: null` on :3180 (owner decision C4) |
| 4 | Pattern discovery | breakout, pullback, momentum, reversal, breakdown, with a higher-timeframe trend filter (1 h resample) | `detectSetups` (`setups.ts`) | TESTED |
| 5 | Liquidity and volume | the liquidity agent on quotes; spread limit D11 (open) | research agents | TESTED; REAL quotes (19 Nov) |
| 6 | Candidate generation | one candidate per (underlying, setup, side, slot) with dedupe; a new setup supersedes older ones of the same instrument, setup and side | `insertScanCandidates` | TESTED |
| 7 | Ranking | `rankSetup` score; reward:risk against structure (`screenRewardRisk`, at least 1.5) | `rank.ts`, `screen.ts` | REAL: a breakout refused at 1.39 |
| 8 | Confidence and evidence | evidence array (setup class, detector version, timeframe, signal-bar time, reasons, series hash); confidence assessments with calibration status | candidate evidence; `packages/confidence` | TESTED |
| 9 | Strategy validation | the strategy gate: annotate (D1) or enforce; a PASS validation report must stand behind a setup's strategy version | `quant` validation | TESTED |
| 10 | Risk validation | stop-loss rule, sizing with charges, limits, breakers, drawdown, portfolio limits | `packages/planning`, `packages/risk` | TESTED; needs terms and fees |
| 11 | Rejection explanations | every skip and refusal carries a reason code (scan skip reasons, decision `reasons[]`, `whatWouldChange`) | scan, decision | REAL |
| 12 | Lifecycle and audit | `opportunity_candidate_events` (append-only), states with reasons, superseded-by links, `opportunity_scans` | 0033+ | TESTED |

## 2. Data rules (never fabricate)

- No candidate exists without a real bar series from a registered source. A FIXTURE source is labelled FIXTURE end to end and can never validate a strategy.
- An index candidate names **no contract** until the person chooses one (D22), and only an option the latest option-data press quoted can be chosen.
- Every candidate carries:
  - the source timestamps: signal-bar time, the series' last bar, the provider's `asOf`, and the candidate's created and expiry times;
  - the instrument's identity: underlying and exchange, plus the contract after the choice;
  - the strategy's identity: the setup, its detector version and the strategy version;
  - its evidence;
  - its validation status.

## 3. Strategy families requested by the directive

| Family | Status |
|---|---|
| Momentum and trend | built: momentum, breakout, pullback-in-trend, with the higher-timeframe trend |
| Breakout and volatility | breakout and breakdown are built. Volatility *regime* blocks a slot; a volatility-expansion detector is **not built** |
| Mean reversion | a reversal setup is built. A statistical mean-reversion detector (for example z-score against a moving band) is **not built** |
| Options and derivatives opportunity discovery | option candidates come from an index setup and a chosen contract (D22). Chain analytics (PCR, max pain, OI walls, ATM IV, skew, expected move, **term structure, new**) feed research, but **no detector creates a candidate from the options chain itself** |

Adding a detector is a strategy change. A new detector must:
1. pass validation on licensed history (G-7: none on file);
2. be approved by the owner (strategy lifecycle);

and only then may it create candidates. So none was added in this mission: without history it could not be validated, and an unvalidated detector creating candidates is exactly what the directive forbids.

## 4. Research inputs added in this mission

- `analyseTermStructure` (`packages/shared/src/options/termStructure.ts`) reads the at-the-money IV of several expiries and gives the shape (contango, backwardation, flat, humped) with slopes per 30 days.
  - It reads each expiry through the existing chain analysis.
  - It never interpolates.
  - It refuses to mix snapshots taken at different times.
  - It lists unusable expiries with a reason.

  It is a library function with 5 tests; **it is not yet wired into a research agent or screen**. Wiring it needs a multi-expiry chain snapshot from one press, which the option-data refresh records per expiry.

## 5. What makes the engine produce a real candidate

1. A fresh Kite sign-in in market hours, then both refresh presses (G-8).
2. A setup that passes the reward:risk screen.
3. Instrument terms and fee schedules entered for sizing (G-5).
4. A distributed trader with a paper account.

All four are owner actions; none is code.
