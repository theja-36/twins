# Phase 9, step 28: what the decisions NOT taken would have done (OL-02; 28 November 2026)

Found by the GR-16 re-verification (row OL-02): "live paper decisions keep no counterfactual series".

The acceptance test: "Counterfactual rows cannot be selected into actual-performance views".

Branch: the same worktree as step 27 (`.claude/worktrees/p5-step27`), as a second commit.

**Status:**
- Repository only. **No migration:** `counterfactual_reviews` exists since 0033, and has been owner-scoped since 0061. Nothing wrote to it until now.
- The cycle is **OFF by default**.
- Nothing deployed, nothing committed.

## 1. What it does

| Part | Change |
|---|---|
| `packages/quant/src/counterfactual.ts` (`counterfactual-plan-v1`, pure) | The plan, on completed bars that open after the decision. <ul><li>A market entry fills at the first open. A level or zone entry fills when a bar trades into it (at the open when that is in the trader's favour, else at the level).</li><li>Exit at the stop or the first target. A gap fills at the open. On the entry bar only the stop counts. A bar holding both is AMBIGUOUS, taken at the stop.</li><li>OPEN_AT_HORIZON after `horizonBars`.</li><li>**Gross R, before costs.** Costs, slippage, sizing and partial bookings are not modelled: a counterfactual is a direction, not a P&L.</li><li>Bars that end first conclude nothing (PENDING, not recorded).</li><li>A missing stop, target, level or bars is NOT_MEASURABLE or NO_MARKET_DATA, never guessed.</li></ul> |
| Store (`decisionsWithoutTrade`, `recordCounterfactual`, `listCounterfactuals`) | All as the bound trader (`withUser`). The decisions are those that ENDED (rejected, expired, cancelled or superseded) with no paper position, whose entry window has closed, and that have no counterfactual for this version yet. They are recorded once (`where not exists`). |
| Worker (`services/worker/src/counterfactuals.ts`) | The scanner's own OHLC snapshot is the bar source. An option plan is recorded as NO_MARKET_DATA (`OPTION_PREMIUM_BARS_NOT_STORED`): it is never priced on the index instead. `TWINS_COUNTERFACTUALS_ENABLED` = `true` or `false`, strict, default off. |

**Why no performance view can select a counterfactual:**
- The rows live only in `counterfactual_reviews`.
- Every performance view reads `trade_outcomes`, `outcome_attributions` and the positions, and none of them reads this table.
- The test below shows the actual figures do not move.

## 2. Proof

| Suite | Result |
|---|---|
| `tests/unit/quant/counterfactual.test.ts` | 7/7: <ul><li>a limit fill then target 1 (+2R);</li><li>a favourable open fill and a gap through the stop;</li><li>entry-bar rules and AMBIGUOUS;</li><li>NOT_ENTERED and PENDING;</li><li>OPEN_AT_HORIZON, and no bar before the decision used;</li><li>the sell mirror and a market entry;</li><li>never guessed.</li></ul> |
| `tests/integration/trading/counterfactuals.test.ts` (real PostgreSQL, the shared trading pipeline) | 3/3: <ul><li>off by default;</li><li>a rejected decision of each of two traders is recorded (TARGET_1 +2R, STOPPED −1R), and an EXECUTED decision is never examined;</li><li>each trader lists only their own;</li><li>update and delete are refused;</li><li>a second run records nothing;</li><li>**ACCEPTANCE:** the trader's trade outcomes, attributions, equity curve and realised P&L are identical before and after;</li><li>short bars give PENDING (nothing written), and no bars give NO_MARKET_DATA.</li></ul> |

## 3. Still open

- A trader screen that shows the counterfactuals, labelled as such, beside (never inside) performance.
- Switching the cycle on at deploy is the owner's yes, like the other new cycles.

## 4. Full regression of the tip (steps 27 + 28; fresh database, `s10/reg28`)

| Check | Result |
|---|---|
| Type-check | 0 errors |
| Lint | 0 errors |
| Secret scan | 3 157 files (136 new), no findings |
| Dependency manifests | 0 changed |
| Migrations | 95 |
| Integration | **2 008 passed, 0 failed**, 57 skipped |
| Opt-in crash suites | 21/21 |
| Frontend | type-check and lint clean; unit **856/856**; build OK |
| Browser | **1 273 / 1 273** |
| Root unit | **5 566 / 5 567**; 5 567 / 5 567 after the fix below |

**The one failure was a safety gate doing its job.** `tests/unit/safety/qualifiedProducers.test.ts` keeps the reviewed list of every file that references `user_decisions`. The new store reads it, in one select as the bound trader.

The gate's own rules still hold:
- no file inserts into, updates or deletes from `user_decisions`;
- only `decisionStore` calls the audited door.

The read was reviewed and added to the list, with its reason. The gate passes 7/7.
