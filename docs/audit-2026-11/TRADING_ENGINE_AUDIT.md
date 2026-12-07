# Trading engine audit (signal → research → risk → decision → execution → learning)

Scope: `packages/signals`, `agents`, `opportunity`, `stop-loss`, `planning`, `risk`, `confidence`, `decision`, `execution`, `paper`, `outcomes`, `historical`. Method: source reading of the engine headers and core functions, cross-check against unit/integration tests and the gap register. Verdicts distinguish algorithm quality (is the rule sound and safe?) from empirical validity (has it been shown to work on real data? — in every case, no).

## 1. Telegram and signal intelligence

* **Parser** (`signals/src/extract.ts`, `options/parse.ts`): deterministic regex, versioned v1→v3, no LLM; unknown text yields no signal; result reports are classified as non-signals in v3; legacy rows keep `legacy-unversioned`. Quality: sound and safe. Validity: **never measured** on a labelled real corpus. `evaluation/classifierEval.ts` already computes confusion matrix, precision/recall/F1 and Wilson intervals over an external dataset; the dataset does not exist in the repository.
* **Classification** (`classification/classify.ts`): descriptive labels (type, setup cues, horizon, risk band from stop distance); never used to approve or size. Wired behind `TWINS_CLASSIFY_ON_INTAKE=false` (G-04).
* **Intake durability**: transactional outbox with dead-letter replay; real SIGKILL recovery proven (12/12).
* **Channel health, revisions, candidacy**: revision supersession and no-look-ahead rules tested in Stage 03 suites.

Findings: TE-01 (P1) parser/classifier accuracy unknown; recommend a labelled set (≥500 messages across channels, double-annotated) stored outside the repo as designed, and a CI-gated accuracy floor. TE-02 (P2) the legacy pipeline that consumes these signals is single-tenant (ARCH-01).

## 2. Evidence ledger and historical intelligence

* Import is idempotent, resumable and append-only; identity by stable message key; edits are revisions.
* Scorecards v2 and trust tiers count only outcomes resolved by as-of; pattern training uses an embargo at least as long as the label horizon (fixed G-39/G-40); confidence refuses in-sample pattern runs.
* The leakage report lists remaining limits honestly: archive import time ignored; bar retrieval time not yet wired into the outcome evaluator; no embargo between calibration fit/holdout lifetimes.

Findings: TE-03 (P2) wire `barsKnownAt` into the outcome evaluator and add the regime as-of pin test the report calls "open". TE-04 (P1, external) run the real-archive protocol (Properties A–E) once an archive is approved.

## 3. Market data and quantitative intelligence

* **Regime** (`agents/src/regime/market.ts`): 5m/15m/1h direction, volatility regime, IV rank, event risk, index agreement, freshness; UNKNOWN on thin/stale data. Sound. No live OHLC (G-16/G-20).
* **Quote routing** (`integrations/marketData.ts`): FRESH / STALE / CONFLICT / UNAVAILABLE, 0.5 % conflict tolerance, 15 s max age, provenance mandatory (fixed in 10.9). Sound.
* **Exporters** (`packages/kite`, `packages/providers`): rate limiter spaced to documented Kite limits (quote 1/s, historical 3/s, other 10/s; forum-confirmed, official page not fetched), token stored 0600 and atomically, feed loop bounded to the session window. Two bounded live Kite runs exist from 2026-11-05 (pre-Stage-10 exporter path).

Findings: TE-05 (P1, external) no real quote in the decision path; TE-06 (P3) confirm the Kite limits against the official exceptions page before enabling the hub adapter in staging.

## 4. Research agents and independent opportunity discovery

* **Agents**: 14 deterministic agents on frozen inputs with isolation, timeouts, retries, UNAVAILABLE semantics, and an Independent Challenger that only cross-checks recorded results. **Synthesis v2**: blocking > incomplete (fail closed) > adverse veto > weighted mean with fixed verdict scores. `grantsApproval: false` is literal throughout. Quality: high; this is the best-designed part of the research layer.
* **Opportunity engine** (`opportunity/*`): universe from configuration, calendar and event gates, setups (breakout/breakdown, pullback, reversal, momentum) from MA(20/50), RSI(14), ATR(14) stop at 1.5×ATR, targets at 1/2/3 R, HTF confluence, regime penalties; rank = 30 base ± fixed points; missing evidence scores zero; `confidence: null, calibrated: false`.

Findings: TE-07 (P1) **the setup detector and rank are unbacktested** (G-21). The rank explicitly disclaims being a probability, which is correct, but product value depends on whether the setups have any edge after costs. Recommendation (research-based): evaluate on historical bars with purged, embargoed cross-validation and report deflated Sharpe ratio / probability of backtest overfitting before any parameter is tuned (López de Prado, *Advances in Financial Machine Learning*, ch. 7 and 12; Bailey & López de Prado, "The Deflated Sharpe Ratio", JPM 2014). The `historical` package already has the point-in-time plumbing to host this. TE-08 (P2) the universe is a static config list; an instrument-reference verifier exists but the list itself is not derived from liquidity or index membership.

## 5. Strategy and decision engines

* **Decision engine v1**: pure; fixed outcome precedence NO_TRADE > REJECT > EVALUATION_ONLY > WAIT > QUALIFIED; the mandatory stop rule runs on the candidate's own levels and `assertStopLossAllowsEligibility` is the last statement; fixture data cannot qualify; confidence can only raise the bar; size comes only from risk-checked sizing; TTL 15 min; full provenance and "what would change". Quality: high.
* **Cycle**: expires, revalidates APPROVED decisions and invalidates on failed re-check, supersedes PENDING on evidence change.
* **Playbooks / strategy versions**: one active version per playbook (0034), integrity trigger (0043), per-version attribution.

Findings: TE-09 (P3) decision policy thresholds (min strength 50, completeness 0.6) are untested against outcomes because outcomes are fixtures; keep as configuration until real data exists.

## 6. Risk and capital protection

* **Stop rule**: versioned, instrument-aware (premium vs price basis), DB invariant 0011. **Sizing v2**: fixed-point `Dec`, risk-budget driven, adverse fills and round-trip costs inside the loss, rounds down to whole lots, multiplier ∈ (0,1] can only shrink, invariants re-checked on the final answer, NOT_SIZED on any doubt, no margin model for short derivatives. **Portfolio**: gross exposure, concentration and correlation-group limits. **Breakers**: daily 2 % / weekly 5 % with IST period boundaries; **drawdown governor**; **expiry and blackout gates**; **advisory** liquidity (square-root impact), stress scenarios, correlation matrix.
* Enforcement depth: limits are re-checked at approval time by the database door and again at execution; the runtime role cannot write orders/fills/positions directly (0029); halts go through `twins_set_user_halt` owned by a separate writer role (0047).

Findings: TE-10 (P1, external) no instrument specs or fee schedules are loaded (G-23): every real candidate is NOT_SIZED until an operator supplies versioned files. TE-11 (P2) the drawdown governor evaluates PAPER equity only; there is no LIVE equity source (by design today). TE-12 (P3) the liquidity guard's impact constant `k=10` and participation limits are assumptions, correctly labelled advisory.

## 7. Approval, paper execution and trade management

* Approval: owner-only, one-time per decision, fresh revalidation inside the database door; web and (legacy) bot surfaces.
* Execution: independent chain of checks; requests unique per decision and mode; fills applied by the database; position derived from fills (crash-safe); slippage and fees modelled; everything labelled PAPER/SIMULATED with the price source shown.
* Management: ladder exits, breakeven after target, trailing by R, session-close and expiry exits, max hold, risk-breach escalation; stop can only tighten (validated by the stop rule and refused by the database when looser — confirmed on the real stack).

Findings: TE-13 (P2) fills are modelled at reference price ± bps slippage with no spread/depth input; acceptable for paper, must not be presented as execution quality evidence (it is not). TE-14 (P2) two paper arithmetics exist (legacy floats vs fixed-point); retire or isolate the legacy one (ARCH-01).

## 8. Outcomes and learning

* Outcome written in the same transaction as the close; attribution by strategy version, channel, regime, source; funnel and decision-quality metrics; calibration requires ≥200 valid out-of-sample outcomes, excludes fixtures and look-ahead, checks band stability; drift uses the Stage 03 two-proportion z detector; insights are advisory; analytics served from immutable snapshots.
* Everything is FIXTURE-backed today, and every analytics view says NOT_VALIDATED (G-30).

Findings: TE-15 (P2) add a time embargo between the calibration fit set and the holdout (position lifetimes overlap today, as the leakage report notes). TE-16 (P3) excursions (MAE/MFE), reference price and regime-during-trade exist in the legacy outcome but are partially missing in the master-build attribution (G-31); needed before entry/exit-quality analytics mean anything.

## 9. Safety properties confirmed

| Property | Where enforced | Evidence |
|---|---|---|
| No live orders | `LIVE_TRADING` guard; no `placeOrder` implementation; execution gate | `boundaries.test.ts`; `/health` on real stack |
| Stop mandatory | engine + DB invariant | 0011, decision tests |
| Size never grows | sizing invariants; multiplier ≤ 1 | sizing tests |
| Fixture never LIVE | provenance mandatory; engine refuses fixture qualification | `marketDataAdapters.test.ts`, decision tests |
| AI cannot approve/size | risk accepts no confidence; `grantsApproval: false`; experts read-only | static no-AI-import test; expert suites |
| Stops only tighten | pure rule + DB guard | real-stack walkthrough |
| Outcome never lost | 0046 same-transaction close | G-49 tests |

## 10. Recommended quant programme (ordered)

1. Labelled Telegram corpus and parser/classifier accuracy report (TE-01).
2. Load real instrument specs and fees; one real OHLC source; run the engines in EVALUATION_ONLY on real data for a market month (TE-05, TE-10).
3. Backtest the setup detector with purged/embargoed CV, report DSR/PBO; decide keep/drop per setup class (TE-07).
4. Real-archive leakage protocol (TE-04).
5. Only then: calibration of confidence on real paper outcomes (needs ≥200 OOS).
