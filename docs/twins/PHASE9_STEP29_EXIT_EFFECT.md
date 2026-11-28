# Phase 9, step 29: the exit effect as its own term (OL-07, 28 November 2026)

The owner asked on 28 November 2026: "Implement OL-07 with a separate exit-effect term, including migration 0095 on isolated test databases only. Validate the additive outcome identity with hand-calculated tests."

Step 21 left OL-07 PARTIAL. The exit stayed inside the plan's figure, because nothing recorded which level an exit was meant to achieve. This step records that level when the exit is raised.

Branch `feat/p5-step29-exit-effect`, worktree `.claude/worktrees/p5-step29`, on top of the committed step 28 chain (`feat/p5-trackers`, e48c9ea).

**Status:**
- Repository only. Migration 0095 was applied only to throwaway test databases.
- The live database is unchanged at 90 migrations, and `:3180` is unchanged.
- Nothing about a decision, a size, an approval, a fill or a policy default changes. The engine fills exactly where it did before.

## 1. What an exit is "meant" to achieve

The level is the one the system's own rule acted on when it raised the exit. It is recorded at that moment, never reconstructed afterwards.

| Exit reason | Level recorded on the exit order (`paper_orders.intended_price`) |
|---|---|
| `STOP_HIT` | The stop in force at that moment, after any breakeven or trailing move the plan made. |
| `TARGET_HIT` | The target that was reached. |
| `TIME_EXIT`, `EXPIRY_EXIT` | The observed price the exit was raised on. The plan names no level. |
| `MANUAL_EXIT` (a trader's exit) | The observed price the exit was raised on. |
| An entry order, or an exit raised before 0095 | None (NULL). |

## 2. The split

Every part is in units of the planned risk: one unit is the distance from the planned entry to the planned stop, times the quantity.

**netR = planR + entryR + exitR − costsR**, exactly.

| Part | Meaning |
|---|---|
| `planR` | From the planned entry to the levels the exits were meant for: what the plan itself earned, including its own stop moves. |
| `entryR` | The entry fill against the planned entry. Positive means a better fill than planned. |
| `exitR` (new) | The exit fills against the levels they were meant for. Negative means the stop filled through, the target was booked short of its level, or slippage. |
| `costsR` | Charges: gross P&L minus net P&L. |

`exitR` is measured only when every exit fill of the position has a recorded level and the fills cover the whole quantity.
- Otherwise `exitR` is null and the exit stays inside `planR`. That is exactly the step 21 split; nothing is estimated.
- `planR + exitR` always equals the step 21 `planR`. The split moves the exit out of the plan's figure and changes nothing else.

**Selection** is the chosen trades' mean `planR` minus the validated mean R. It is now free of exit slippage.

**The summary** (`summariseEffects`):
- `meanExitR` is a mean over the same trades as the other means. A trade without recorded levels adds 0, because its exit is still inside its `planR`. So the means add up exactly, as one trade's parts do.
- `exitMeasured` says how many trades the exit term was measured on.

| Layer | Change |
|---|---|
| `packages/database/drizzle/0095_exit_intended_price.sql` | <ul><li>One nullable column, `paper_orders.intended_price numeric`.</li><li>CHECK: NULL, or an EXIT with a positive price.</li><li>Trigger `paper_orders_intended_price_fixed`: the level cannot change after it is set, even while the order is still open.</li><li>Additive: no row is rewritten.</li></ul> |
| `packages/execution/src/position.ts` | The pure position rule names the `level` it exits at: the stop or the target. |
| `packages/execution/src/monitor.ts`, `manual.ts` | Each exit order records its level. |
| `packages/database/src/stores/executionStore.ts` | `createPaperOrder` accepts `intendedPrice`. An entry is always stored with NULL. |
| `packages/database/src/stores/quantIntelStore.ts` | `quantAttributedOutcomes` returns the quantity-weighted level of the position's exit fills, or NULL. |
| `packages/quant/src/learning.ts` | `effectsOf` adds `exitR`. `summariseEffects` adds `meanExitR` and `exitMeasured`. |
| Relay schema, learning screen | <ul><li>"net −1.26 R = the plan −0.59 R + the entry fills −0.03 R + the exit fills −0.59 R − costs 0.06 R" (the captured real-pipeline figures).</li><li>An "Exit fills" line says on how many trades the exit term was measured, or why it is not measurable.</li></ul> |

## 3. Proof

**Hand-calculated** (`tests/unit/quant/outcomeEffects.test.ts`, 9/9):

| Case | Figures |
|---|---|
| A long trade: half booked at 103.9 against the target 104, half stopped at 100.6 through a trailed stop of 101 | Planned entry 100, stop 98, 10 units, filled at 100.2. Average exit 102.25, meant 102.5, costs 2.5. **0.9 = 1.25 − 0.1 − 0.125 − 0.125** |
| A short trade whose stop gapped | Planned entry 200, stop 204, 5 units, filled at 199.8. Out at 204.6, meant 204, costs 2. **−1.3 = −1 − 0.05 − 0.15 − 0.1** (`planR` is exactly the planned risk) |
| The same long trade without levels | `planR` 1.125 = 1.25 − 0.125. A level of 0 is never used. |
| The summary of the two trades | −0.2 = 0.125 − 0.075 − 0.1375 − 0.1125. Selection against 0.3: −0.175. |
| A mix with one older trade | The means still add up, with `exitMeasured` 2 of 3. |
| The step 21 cases | Unchanged, now with `exitR: null`. |

**Real PostgreSQL, the real paper pipeline:**

| Suite | Result |
|---|---|
| `tests/integration/trading/exitIntendedPrice.test.ts` (new) | 3/3: <ul><li>The target exit records 104 and fills at 104.2 × 0.9995 = 104.1479.</li><li>The stop exit records the stop in force after the trailing move (above 98) and fills at 99 × 0.9995 = 98.9505.</li><li>A manual exit at 101 records 101 and fills at 100.9495.</li><li>The entry records none.</li><li>The level cannot change on a FILLED order or a PROPOSED one, while the PROPOSED order's status still moves.</li><li>No entry ever carries a level.</li></ul> |
| `tests/integration/acceptance/workflow7.test.ts` | 7/7: <ul><li>All 20 attributed paper trades split exactly into four parts (within 1e-5), with `exitR` measured on all 20.</li><li>Exactly 15 trades, the stop trades, match the hand figures: entry filled at 100.05, the stop 98 hit at 97 and sold at 96.9515, so **planR −1, entryR −0.025, exitR −0.52425**.</li></ul> |
| The 22 integration files that touch paper orders, attribution or monitoring | 240/240 on a fresh database with all 96 migrations |
| Root unit | 400 files, 5,572/5,572 |
| Frontend `src/components/quant` and `src/bff` | 42 files, 328/328 |

The browser fixture `r5b.learning.sample.json` was re-captured from the real pipeline (`R5_CAPTURE=1`, `r5EndToEnd.test.ts`).
- New fields: `exitR` on each trade, and `meanExitR` and `exitMeasured` on the summary.
- The totals are unchanged: net −1.263969, entry −0.025, costs 0.059547.
- The step 21 plan figure −1.179422 is now the plan −0.589375 plus the exit fills −0.590048.
- The 20 trades all close at the fixed test clock, so their order on a new run is decided by random ids. The order-dependent figures (longest losing run, which row is which) differ from the old capture; the totals do not.

## 4. Migration and deployment

- 0095 is additive and forward-only: one column, one function, one trigger. It takes a brief ACCESS EXCLUSIVE lock on `paper_orders`, with no rewrite.
- The repository now has 96 migrations (0000–0095). The live database has 90.
- Applying 0091–0095 to the live database needs the owner's explicit yes and a verified backup first.
- Trades closed before 0095 keep `exitR` null for ever, and the screen says why. No level is back-filled.

## 5. What is not claimed

How the plan's own stop moves (breakeven, trailing) compare with holding the original stop is still part of `planR`. Separating that would need the price path the trade would have taken without the move. That is a counterfactual, not a recorded fact.

The replay comparison of exit policies (step 23, `comparePolicies`) answers that question on replayed signals. It is not mixed into a real trade's outcome.
