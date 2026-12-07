# First real-data scan: evidence report (19 November 2026)

Read-only investigation. Nothing on the persistent instance, its database or any provider was changed or called. The scan was reproduced offline on a copy of the snapshot it read.

## 1. The scan record

| Field | Value |
|---|---|
| Scan id | `94d6555b-ccbd-4bdd-bfae-9e0438dd7e28` |
| Slot | `manual-2026-11-19T06:43Z` (requested by hand, 12:13 IST) |
| Status | COMPLETED at 06:43:20.975 UTC, 2 instruments scanned, 0 candidates |
| Data source label | LIVE |
| Detector / engine | `opportunity-setups-v1` / `opportunity-scan-v1` |
| Configuration hash | `5905ed67…76296` (minimum reward:risk 1.5, minimum rank 40, bars no older than 30 minutes) |
| NIFTY | `REWARD_RISK_BELOW_MIN`, detail `BREAKOUT_LONG:BARRIER_TOO_CLOSE:1.39` |
| BANKNIFTY | `NO_SETUP` |

The scan row stores only those two reason strings. Entry, stop, target and the blocking level are **not stored**; the figures below come from re-running the same scanner code on the snapshot. The re-run gave the same configuration hash and the identical result, so the figures are the ones the scan used.

## 2. NIFTY: the setup that was found and why it was rejected

| Item | Value | How it is derived |
|---|---|---|
| Setup | Breakout, long | the 11:45–12:00 IST bar closed at 25 369.35, above the highest high of the 20 bars before it (25 342.00, the 11:30 bar) |
| Entry | 25 369.35 | close of the signal bar |
| Stop-loss | 25 292.21 | entry − 77.14, where 77.14 = 1.5 × ATR(14) of 51.42 (larger than the 0.3 % floor of 76.11) |
| Targets | 25 446.49 / 25 523.62 / 25 600.76 | 1, 2 and 3 times the risk |
| Reference target | 25 523.62 | the second target (2.00 times the risk by construction) |
| Rank | 50 (minimum 40: passed) | 30 for a valid setup + 20 because the one-hour trend agrees (bullish) |
| Blocking level | 25 476.95 | swing high of the 14:00 IST bar on 17 November (highs around it: 25 426.55, 25 462.90, **25 476.95**, 25 467.00, 25 466.90) |
| Reward actually open | 107.60 points | 25 476.95 − 25 369.35 |
| Reward-to-risk | **1.39** | 107.60 ÷ 77.14 = 1.3949 |
| Threshold | 1.50 | `TWINS_OPPORTUNITY_MIN_REWARD_RISK` default, unchanged |

**Why it failed.** The reward-to-risk screen does not trust a target that is a multiple of the risk by construction. It looks for the nearest opposing swing level between the entry and the reference target inside the last 60 bars. A swing high at 25 476.95 sits before the 2R target, so the room actually open is 1.39 times the risk, below the minimum of 1.5. The rejection is the rule working as written, not a calculation error: I recomputed every figure by hand from the bars.

Volume could not confirm the breakout (reason `VOLUME_UNKNOWN`): Kite returns no volume for an index, and the snapshot records it as absent rather than zero.

## 3. BANKNIFTY: why no setup

Last bar close 62 537.60; ATR(14) 145.01; 20-bar average 62 196.26; 50-bar average 62 195.41; RSI(14) 66.34.

| Rule | Result | Deciding condition |
|---|---|---|
| Breakout long | no | close 62 537.60 is below the prior 20-bar high 62 626.45 (10:15 IST bar) |
| Breakdown short | no | close is far above the prior 20-bar low 61 781.85 |
| Pullback long | no | uptrend and close above the 20-bar average, but none of the three prior bars touched that average (lows 62 368.05 / 62 373.25 / 62 433.20) |
| Reversal (either side) | no | no rejection or engulfing pattern on the last bar |
| Momentum long | no | trend, price and RSI conditions held, but the five-bar change of 115.65 is less than one ATR (145.01) |
| Momentum short | no | trend is up |

## 4. Input candles and provenance

| Check | Finding |
|---|---|
| Snapshot | `owner-feed.ohlc.json`, format `twins-ohlc-v1`, source label `kite-owner-feed`, `as_of` 06:41:57.448 UTC (12:11:57 IST), SHA-256 `3a817b0d…e7594`; unchanged since it was written, 83 seconds before the scan |
| Series | NIFTY, BANKNIFTY and SENSEX, 329 fifteen-minute bars each, identical timestamps, 30 October 12:15 to 19 November 11:45 IST; the scan used the latest 250 (from 4 November 13:15) |
| Last bar | 11:45–12:00 IST. The 12:00 bar was still forming at the refresh and was dropped, as designed. The last bar had been closed for 13 minutes at scan time (limit 30) |
| Integrity | no duplicate or out-of-order times, no bar with a high below its low or a close outside its range, every timestamp carries `+05:30` |
| Session shape | 25 bars per full day (09:15–15:15 starts); a 5-bar session on **Sunday 8 November** (14:20–15:20) and no bars on **Tuesday 10 November**. That is the Diwali special session and the following holiday, which a synthetic fixture would not contain |
| Volume | absent on all bars (an index has none) |

## 5. Real Kite data or fixtures?

**Real provider data, as far as the instance's own records can show.**

- The snapshot's source label is written only by the owner-feed refresh, which reads through the signed-in Kite connection. The worker on this instance is configured with that one file as its price-bar source; no fixture source is configured.
- The scan is labelled LIVE and reproduces exactly from that file.
- The trading calendar inside the data (point 4) matches the real market calendar.

**What I cannot verify:**

- **No independent record of the Kite requests exists.** The refresh wrote no audit event, no connection event and no log line. The only evidence of it is the snapshot itself. This is a gap in the product (see below).
- I did not compare the prices against a second source; that would need another provider call.

## 6. No candidate, recommendation, approval or order

Row counts on the persistent database after the scan: `opportunity_candidates` 0, `opportunity_candidate_events` 0, `research_packages` 0, `research_agent_runs` 0, `decisions` 0, `user_decisions` 0, `decision_approvals` 0, `risk_decisions` 0, `risk_approvals` 0, `risk_approval_cards` 0, `orders` 0, `paper_orders` 0, `paper_fills` 0, `paper_positions` 0, `paper_trades` 0, `trade_outcomes` 0. Research agents are off (`agent_engine_state` false). Live trading is off (`liveTradingEnabled: false`, trading mode paper).

## 7. Defects and gaps this exposed (none in the calculation)

1. **A rejected setup's evidence is not stored.** Only `BREAKOUT_LONG:BARRIER_TOO_CLOSE:1.39` is kept. The next feed refresh replaces the snapshot, after which this rejection can no longer be reproduced.
2. **A scan with no candidate does not record which snapshot it read** (provider, `as_of`, content hash). Provenance exists only on candidates.
3. **The feed refresh and the scan request are not audited.** Both are user actions; the refresh uses a stored credential.
4. **Kite's connection record did not register the data read** (`last data` still shows the 10:34 connection test).

All four are fixed in the repository (workstream WS-10 of the master roadmap) and tested. **The running instance still has the earlier code**: it records the new evidence only after it is restarted, which needs the owner's approval. No scanner rule, threshold or risk setting was changed.
