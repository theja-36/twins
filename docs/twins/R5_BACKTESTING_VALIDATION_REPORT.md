# R5 backtesting and validation report

**Engine `quant-backtest-v1`. Everything below is implemented and tested. No real market data has been run through it: every tested figure comes from synthetic bars labelled FIXTURE, so nothing here is strategy performance.**

## 1. Execution model

| Rule | Behaviour |
|---|---|
| Signal and fill | A rule is evaluated on bar *i* with bars up to *i* only. Its order fills at the **open of bar *i* + 1**, never on the signal bar |
| Market-style fills (entry, stop, time, session and end-of-data exits) | Pay slippage plus half the quoted spread, against the trader, then round to the tick against the trader |
| Target | A resting limit: fills at its level (or at a better open after a gap); pays neither slippage nor spread |
| Gap | A bar that opens beyond the stop fills at that open, not at the stop |
| Stop and target inside one bar | Order unknowable: the trade is marked **AMBIGUOUS** and the stop is taken. Ambiguous trades are counted and reported, and net profit is also shown without them |
| Positions | One per instrument. A signal while a position is open is ignored and counted |
| Size | Whole lots: fixed lots, or a percentage of capital risked to the stop with a notional cap. A trade that cannot reach one lot is skipped and counted |
| Sessions | Optional intraday square-off at the day's last bar; no entry across sessions when it is on |
| Time exit | Optional, after N bars |

**Not modelled, and printed in every report:** partial fills and partial exits; market impact and order-book depth; the order of touches inside one bar; margin and overnight financing; compounding.

## 2. Charges

- Charges come from **dated fee schedules** supplied with the run: brokerage, exchange transaction charge, SEBI charge, stamp duty, STT, GST. Each figure rounds up to the paisa.
- The schedule in effect at each trade's **entry time** is used, so a tested period that spans a rate change uses both schedules.
- If no schedule covers a trade's entry, **the run fails** (`FEES_NOT_IN_EFFECT`) and stores nothing. A fee is never guessed.
- No rate is hard-coded anywhere in the engine. The schedule states its source (official, operator record, fixture) and the report shows it.

## 3. Statistics (`quant-metrics-v1`)

All after costs unless stated. Each definition is in `packages/quant/src/metrics.ts`.

Trades, wins, losses, breakeven, win rate with its Wilson 95% interval, gross profit and loss, gross P&L, total charges, net profit, average win and loss, expectancy, mean R, t-statistic of the mean, profit factor, maximum and average drawdown, recovery factor, return on capital, Sharpe and Sortino from daily returns over every trading day, average risk, longest winning and losing runs, average holding, time in the market, turnover, worst trade, mean of the worst 5%, ambiguous trades, net profit without ambiguous trades.

Breakdowns by market regime, instrument, entry hour and side; per walk-forward fold; and a buy-and-hold benchmark (stated as gross of costs).

**What cannot be measured is null, never zero or infinity:** no profit factor without a losing trade; no Sharpe with fewer than 20 trading days.

## 4. Bias protections

| Bias | Protection | Test |
|---|---|---|
| Look-ahead | A rule reads bars through a view that throws on any index beyond the signal bar; fills are on the next bar | a peeking rule throws; changing future bars never changes a closed trade, for every rule family |
| Data leakage in selection | Parameters are chosen on the training (or validation) segment only | changing only test-window bars leaves the chosen parameters and in-sample trades identical |
| Shuffling | Segments are contiguous index ranges; there is no shuffle option | a "SHUFFLE" split is refused |
| Leakage across a boundary | A trade still open at a segment's last bar is closed there; no trade opens in the first `embargoBars` of a segment | walk-forward trades lie inside their test window after the embargo |
| Overfitting, multiple testing | Every parameter set tried counts as a trial; the significance threshold rises with the trial count (Bonferroni) | 2.4 passes one trial and fails twenty |
| Selection bias in reporting | Parameter sensitivity on test data is reported as a diagnostic and never used to choose | by construction |
| Timestamp alignment | Bars carry the exchange bar-start time; intake refuses times without an offset, off-grid bars and bars outside the session | intake tests |
| Corporate actions | Prices are stored as supplied; the supplier states raw or adjusted; large jumps are flagged | intake tests |
| Survivorship | **Not addressed by the engine.** It is a property of the dataset's universe. The report states the universe; a dataset of only today's index members would carry the bias | — |

## 5. Splits

- **Holdout:** train, optional validation, test, in time order.
- **Walk-forward:** rolling or anchored training window, consecutive test windows that never overlap.
- **None:** in-sample only; such a run can never validate a strategy.

## 6. Validation policy (`quant-validation-v1`)

| Verdict | When |
|---|---|
| INSUFFICIENT_EVIDENCE | data not real, no out-of-sample result, or fewer than 100 out-of-sample trades |
| PASS | every mandatory criterion met |
| FAIL | otherwise |

Mandatory criteria: real data; dataset quality OK; an out-of-sample result; at least 100 out-of-sample trades; positive expectancy after costs; profit factor ≥ 1.2; t-statistic above the trial-adjusted critical value; maximum drawdown ≤ 25%; out-of-sample mean R at least half of a positive in-sample mean R; walk-forward with at least 3 folds, 60% of them profitable; at most 10% ambiguous trades and still profitable without them; charges applied.

Advisory: profit not concentrated in one regime; fee schedule from an official source.

**In-sample profit is not a criterion. A high win rate is not a criterion.** The thresholds are constants in code; changing them is a new policy version.

## 7. Strategy lifecycle

RESEARCH → CANDIDATE → VALIDATION_PENDING → VALIDATED → APPROVED_FOR_PAPER, with REJECTED, SUSPENDED and RETIRED.

- VALIDATED is set **only** by the system from a PASS report on the current version. A person cannot assert it.
- APPROVED_FOR_PAPER needs that report **and** a person's explicit, reasoned action.
- A new version always returns the strategy to RESEARCH: evidence belongs to the exact version that produced it.

## 8. Reproducibility

A run records the strategy version and its hash, the full specification and its hash, the dataset version and its content hash, the engine, rule and regime versions, and a SHA-256 checksum of all trades and statistics.

Measured on real PostgreSQL: two runs of the same inputs gave the **same checksum and row-identical trades**; changing slippage by 7 basis points gave a different checksum. The engine uses no randomness; the seed field is recorded for future use.

## 9. Quantitative correctness evidence

`tests/unit/quant/r5QuantCore.test.ts`: every expected number was calculated independently (by hand or with Python's Decimal, statistics and NormalDist) and written as a literal.

| Area | Checked |
|---|---|
| P&L and charges | a long to target: gross 1 000.00, charges 66.82 (each component), net 933.18, R 1.86636 |
| Slippage, spread, tick | entry 100.10, stop exit 94.90, net −585.01 |
| Gap risk | stop at 95, open 93: fill 93.00, loss 700 against a planned 500 |
| Intrabar ambiguity | marked ambiguous, stop taken, also on the entry bar |
| Position size | 40 lots from a 1% risk budget; 20 with a notional cap; skipped below one lot |
| Fee schedule change | the schedule in effect at entry is used; total 70.94 after an STT change |
| Statistics | five trades: win rate, profit factor 2.333333, drawdown 100 (8%), t 0.749269, Wilson interval |
| Sharpe, Sortino | 3.444629 and 6.204837 on a 22-day series |
| Normal quantile | 1.644854; critical values for 1, 20 and 200 trials |

## 10. Limits of this evidence

- The arithmetic and the rules are proven. **No strategy is.**
- No real dataset has been imported, so there is no out-of-sample result, no sample size and no validated strategy to report.
- Fee schedules must be supplied; none is shipped, because historical rates need a cited source.
- Options contracts are not supported by the engine (no premium series, expiry or lot-size history).
