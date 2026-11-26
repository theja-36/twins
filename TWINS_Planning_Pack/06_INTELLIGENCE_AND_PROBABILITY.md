# Intelligence, provider truth and probability research
## Evidence pipeline
1. Validate structure and exact option contract.
2. Assemble only evidence available by decision time; flag freshness and gaps.
3. Calculate deterministic features on completed bars with sufficient warmup.
4. Apply validated strategy/regime rules; maintain a simple baseline.
5. Optional LLM summarizes grounded factors and challenges the thesis.
6. Independent risk engine applies policy regardless of narrative strength.

## Technical / inter-market scope
Start with trend/VWAP, volatility/ATR, support-resistance/breakout and spread/liquidity. Add multi-timeframe EMA/RSI/MACD, breadth, OI, IV and global context only after coverage and incremental out-of-sample value are measured. Correlated indicators are not independent votes. Underlying direction and long option premium behavior differ because of IV, theta, spread and time-to-expiry.

Global analysis has session/timezone mismatch and can be delayed. Preserve observation age. A bullish underlying hypothesis may support CE but contradict PE; never force every valid option signal through a bullish-stock template.

## AI contract
Input: evidence IDs, numeric features, timestamps, missing-input list and allowed reasoning schema. Output: thesis, counter-thesis, assumptions, invalidation conditions, evidence citations, limitations. Validate JSON and reject invented numeric facts. Keep model/prompt/version/token/cost audit. No broker write tools or permission to change risk limits.

A second analysis using the same data/model is adversarial review, not independent statistical confirmation. Telegram/news text is untrusted content, not instructions. Timeout or invalid output must degrade to deterministic reporting or WAIT, not crash intake or bypass required checks.

## Define probability targets before modeling
For a documented entry policy and horizon H, estimate P(T1 reached before SL by H), P(T2 reached before SL by H), P(SL before T1 by H) and unresolved/no-entry probabilities. T2 generally nests within T1 when thresholds and path definitions align; do not sum overlapping probabilities as if exclusive. Define partial exits and post-T1 SL changes separately.

Record signal capture latency, executable entry assumptions, bid/ask cost, expiry, session cutoffs and event censoring. Signals with no available entry are not magically filled. If both SL and target lie in one OHLC bar, sequence is unknown: use finer data or report ambiguity and conservative sensitivity bounds. Do not label favorable order by default.

## Research workflow
- Obtain rights-cleared timestamped option history, including expired contracts; log gaps.
- Replay event-time snapshots; prevent future news/revised data leakage.
- Split chronologically; handle overlapping labels with purging/embargo where applicable.
- Train simple baseline, compare richer models, evaluate walk-forward and untouched holdout.
- Report calibration curves, Brier score/log loss, sample counts, uncertainty, net EV, drawdown and sensitivity by regime/provider/contract bucket.
- Choose sample adequacy from uncertainty and event coverage, not a universal magic number.
- Keep model estimates null until evidence supports them; label heuristic score as heuristic, never “70% confidence” probability.
- Register artifact/data/version/validation report; manually promote champion/challenger after shadow comparison.

## Expected net value
Compute from mutually exclusive complete outcome paths, including partial exits, timeout and costs; EV = sum(p_path × net_PnL_path). Include brokerage, exchange/statutory charges, taxes where applicable, slippage and rejected/unfilled orders. A two-outcome shortcut is invalid for a multi-target strategy unless explicitly simplified and disclosed.

## Provider Truth Engine
Store all observable signals and versions, observed edits, first-seen delay, contract resolution, entry availability, path outcome, costs and evidence completeness. Keep provider claimed results separate from measured results. Compare comparable setup buckets; report censoring and missing observations. Deleted messages outside API visibility are unknown, not detected fraud. Track rejected/missed signals to avoid selective winner reporting.

## Learning governance
No automatic live retraining/promotion. Dataset freeze → versioned experiment → holdout review → shadow challenger → owner approval → controlled release → rollback. Changes to risk policy require a separate safety review even if a prediction model improves.
