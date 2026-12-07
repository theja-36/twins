# Phase 9, step 21: where a paper result came from (OL-07, 27 November 2026)

Found by the GR-16 re-verification. Row OL-07 said: "entry and exit quality are attributed per trade; selection and execution effects are not separated".

Branch `feat/p5-step21-outcome-effects`, worktree `.claude/worktrees/p5-step21`, on top of step 20.

**Status:**
- Repository only. No migration, and no change to any decision, sizing, approval or policy default.
- Nothing deployed, nothing committed.

## 1. What it does

Each closed paper trade's net result is split into parts that add up exactly. Every part is in units of the planned risk: one unit is the distance from the planned entry to the planned stop, times the quantity.

| Part | Meaning |
|---|---|
| `planR` | What the plan earned: from the planned entry to the actual exit. |
| `entryR` | What the entry fill added or cost against the planned entry. |
| `costsR` | Charges and fees (gross P&L minus net P&L). |
| `netR` | The trade's net P&L. Always equal to `planR + entryR − costsR`. |

| Layer | Change |
|---|---|
| `packages/quant/src/learning.ts` | <ul><li>`effectsOf` computes the split for one trade.</li><li>It returns null when any input is missing (P&L, a price, the planned stop, the quantity, or a zero risk). Nothing is estimated.</li><li>`summariseEffects` takes the means over the measurable trades.</li><li>**Selection** is the chosen trades' mean `planR` minus the validated mean R. It is reported only when the strategy version has a validated baseline with a mean R.</li></ul> |
| Store (`quantAttributedOutcomes`) and `intelligence.ts` | Pass the trade's quantity through. |
| Learning screen (`/quant/learning`, strategy detail) | <ul><li>A "Where the paper result came from" row: "net −1.26 R = the plan −1.18 R + the entry fills −0.03 R − costs 0.06 R".</li><li>Selection is shown only when it exists, with the sample size and "not a verdict on its own".</li><li>Nothing is shown when no trade is measurable.</li></ul> |

## 2. Proof

| Suite | Result |
|---|---|
| `tests/unit/quant/outcomeEffects.test.ts` | 4/4, with hand-computed cases: <ul><li>a long trade stopped out: −1.5 = −1.25 − 0.1 − 0.15;</li><li>a short trade at target: 1.85 = 2 − 0.05 − 0.1;</li><li>missing inputs give null;</li><li>the summary means 0.175 / 0.375 / −0.075 / 0.125, and selection 0.075 against the baseline.</li></ul> |
| `tests/integration/acceptance/workflow7.test.ts` (real PostgreSQL; the real paper pipeline) | 7/7. For each of the 20 attributed trades the split adds up to its net R (within 1e-5), and the strategy's mean net R is below zero. |
| Quant and acceptance integration on the step 21 tree | 96/96 |
| Frontend | <ul><li>`quantIntel.test.tsx`: 20/20. The new case checks the row against the captured service figures, and that the row is absent with no measurable trade.</li><li>`src/components/quant` and `src/bff`: 42 files / 326 tests.</li><li>Type-check and lint: clean.</li></ul> |

The browser fixture `r5b.learning.sample.json` was re-captured from the real pipeline (`R5_CAPTURE=1`, `r5EndToEnd.test.ts`). The only addition is `effects`; the status, signals, causes and results are unchanged.

## 3. Still open (OL-07 stays PARTIAL)

- **The exit effect is not a separate term.** It stays inside `planR`. Slippage beyond a stop is still shown per trade (exit quality, as a share of risk).
- Once a position has been partly booked or its stop has moved, there is no single planned exit price to measure against. Choosing one would be a policy rule, not a fact.
