# Step 45: stop-entry orders for the paper simulation (2 December 2026)

**Gap closed in the repository:** GR-09 / PX-02 ("stop-entry orders: none; simulation").

**Status:** repository only. Nothing here is committed, pushed or deployed, and migration 0103 has not been applied to any database by this work. `:3180` still runs the build from before this step. Paper only: nothing in this step touches a live table, a broker or the live-execution lock (`paper_orders` can only hold mode `PAPER`; a live mode is refused by the same gate as before, whatever the order type).

**Not verified by this work:** the type check, the linter, every integration test (including the new migration test, which was written but not run) and every browser test. See section 8.

## 1. What a stop entry is

A stop entry is an entry order that waits for the price to move **through** a trigger before it may fill.

| Order type | Trader gives | After the trigger is reached |
|---|---|---|
| `STOP` | a trigger (`stopPrice`) | fills like a market order: at the **observed** price with the entry slippage |
| `STOP_LIMIT` | a trigger and a limit (`stopPrice`, `limitPrice`) | fills only at the limit or better; a gap beyond the limit does not fill, and the order rests |

"Reached" means: an observed price **at or above** the trigger for a BUY, **at or below** it for a SELL. An exact touch counts.

Both types are allowed on an ENTRY only. Stop exits are unchanged: the monitor raises them as MARKET orders, as before.

The request is the existing one with one more optional field:

```
POST /decisions/:id/execute   { idempotencyKey, limitPrice?, stopPrice? }
```

`stopPrice` alone asks for a `STOP` entry. `stopPrice` with `limitPrice` asks for a `STOP_LIMIT` entry. Both are exact decimal strings. No other field is accepted, so nothing in the body can name a mode, a side, a quantity or a user.

## 2. The fill rule

One pure function decides every fill attempt for every order type: `fillPriceFor` in `packages/execution/src/execute.ts`. It takes the order and one fresh observed price.

1. **The fill price is always the observed price with adverse slippage.** BUY: observed x (1 + slippage), rounded up at 8 decimals. SELL: observed x (1 - slippage), rounded down. It is never a level the order names, so a stop entry never fills at its trigger unless the market is observed exactly there.
2. **A stop entry waits** while the observed price itself is on the wrong side of the trigger.
3. **A limit is a ceiling (BUY) or a floor (SELL) on the fill price.** A `STOP_LIMIT` order that has been triggered still waits while the fill would be worse than its limit.
4. **Every fill needs the trigger.** A partial fill does not "arm" the rest of the order: the remainder also waits for a price at or through the trigger. In the same way a `STOP_LIMIT` order does not turn into a plain limit order once it has been triggered.

Three more conditions apply before a fill is written (`fillOrder`):

- **Fresh price only.** The price comes from the configured price source and must be no older than `TWINS_EXEC_MAX_PRICE_AGE_SECONDS` (default 60). This is the rule every fill already had. A missing, stale, malformed or future-dated price fills nothing.
- **Observed while the order existed.** For a stop entry the price must have been observed at or after the order was created. A price from before the order (still inside the age limit) says nothing about a move since, so the order waits for a newer one. This rule is new and applies to stop entries only.
- **No fill while new entries are not allowed.** The worker holds a resting entry while the platform kill switch is active, intake is off, the trader has an active `DAILY_LOSS_HALT` or `DRAWDOWN_HALT`, or either state cannot be read. Nothing is cancelled; the order still expires; the next pass asks again. Step 45 applied this hold to stop entries only (decision 4 in section 9); **Phase C (TR-13, 2 Dec 2026) applies it to every resting entry**: `MARKET`, `LIMIT`, `STOP`, `STOP_LIMIT` and the remainder of a partly filled entry (see `docs/twins/PHASEC_TRADING_RISK.md`). The rule is `entryHolds` in `execute.ts` (`stopEntryHolds` remains as another name for it), with the other entry checks; exits are never held, and the monitor module still contains no kill-switch check, so the boundary test that keeps exits free of the kill switch (`tests/unit/trading/boundaries.test.ts`) is unchanged and passes.

### Worked example

Plan: BUY ACME, planned entry 100 to 102, stop loss 98, 100 shares, entry slippage 5 bps (0.0005). The trader asks for a stop entry with trigger **101** while the price is 100.50.

| Observed price | `STOP` (trigger 101) | `STOP_LIMIT` (trigger 101, limit 101.50) |
|---|---|---|
| 100.50 (at the request) | accepted, rests | accepted, rests |
| 100.99 | no fill: trigger not reached | no fill: trigger not reached |
| 101.00 (exact touch) | fills at 101 x 1.0005 = **101.0505** | fills at **101.0505** (at or below 101.50) |
| 101.40 | fills at 101.4 x 1.0005 = **101.4507** | fills at **101.4507** |
| 101.45 | fills at 101.45 x 1.0005 = **101.500725** | no fill: 101.500725 is above the limit 101.50 |
| 104.00 (a gap) | fills at 104 x 1.0005 = **104.0520**, not at 101 | no fill: 104.052 is above the limit; the order rests |

The gap row is why `STOP_LIMIT` exists. **Correction (Phase C, TR-09, 2 Dec 2026):** when step 45 was written, the size and the "maximum loss at the stop" were computed at the **midpoint** of the range (101), not at 102, so the approved loss was (101 - 98) x 100 = 300 before costs and slippage, and a `LIMIT`, `STOP_LIMIT` or `STOP` fill anywhere above 101 already lost more than approved (at 102: (102 - 98) x 100 = 400, a third more). Since Phase C the size and the stated maximum loss are computed at the **worst permitted entry** of the range (102 for a BUY, the lowest entry for a SELL), with the entry slippage on top (102 x 1.0005 = 102.051), so the approved loss at the stop is (102.051 - 98 x 0.9995) x 100 = 410.00 before costs, and it holds for every fill a `MARKET` (bounded at the worst entry, TR-08), `LIMIT` or `STOP_LIMIT` entry (whose limit cannot be above the planned entry) can make. A `STOP` order without a limit can still fill through a gap: filled at 104.052 it risks (104.052 - 98 x 0.9995) x 100 = 610.10 before costs (605.20 measured to the stop level itself), above the approved figure. That remains owner decision 1 (TR-12): `STOP_LIMIT` only, or an implicit limit at the worst planned entry.

SELL is the mirror. With stop loss 104 and trigger 101: an observed 101.01 does not fill, an observed 101.00 fills at 101 x 0.9995 = **100.9495**, and a gap down to 100.20 fills at 100.2 x 0.9995 = **100.1499**.

## 3. What the request checks

A stop entry takes the same path as every other entry: ownership, permission, the approval record, a fresh re-validation (current risk, the mandatory stop-loss rule, the validity window, the kill switch), the execution gate, the instrument specification, and the management policy. Two checks are added and recorded with the request.

| Check | Rule | Refusal code |
|---|---|---|
| `stop_entry_within_plan` | BUY: the trigger is above the stop loss and at or below the plan's highest entry. SELL: below the stop loss and at or above the plan's lowest entry. This is the same band a limit entry obeys. | `stop_price_outside_plan`, `stop_price_invalid`, `stop_entry_needs_planned_entry_and_stop` |
| (the same check, for `STOP_LIMIT`) | The limit lies between the trigger and that same planned entry. It must also leave room for slippage: a fill at the trigger costs trigger x (1 + slippage), and a limit below that could never fill, so it is refused instead of left to expire. | `stop_limit_price_outside_plan`, `limit_price_invalid`, `stop_limit_leaves_no_room_for_slippage` |
| `stop_trigger_not_yet_reached` | If a fresh price is on hand and it is already at or through the trigger, the request is refused. With no usable price the comparison cannot be made, and the order rests. | (the check name) |

A refusal creates nothing and invalidates nothing, so the trader can ask again with another trigger.

The comparison with the current price is made for a **new** order only. A repeat of a request whose order already exists resumes that order, as before. It is not refused because the price has since reached the trigger; that is when the order is meant to fill.

## 4. Life of the order

| Event | What happens | Changed by this step? |
|---|---|---|
| Idempotency | One execution request and one entry order per decision. A repeat returns the same request and order. The **stored** order decides how it fills: a repeat without a trigger does not turn a stop entry into a market order. | No |
| Expiry | The order expires when its time-to-live passes (`TWINS_PAPER_ORDER_TTL_MINUTES`, default 30) or when the decision's validity window ends, whichever is first. Expiry is checked before a fill attempt, so there is no last-moment fill. | No |
| Invalidation | An entry whose decision was invalidated is cancelled. | No |
| Cancel | The owner can cancel a resting stop entry from Paper Trading, as for a limit entry. | No |
| Audit | Each fill of a stop entry writes one monitoring note `STOP_ENTRY_TRIGGERED` (kind `ALERT`) with the trigger, the limit, the price that was observed and when, its source, the fill price and the quantity. The fill row itself keeps only the fill price. | New |

After an entry order has expired or been cancelled, the decision cannot be entered again: a decision has one entry order. This was already true for limit entries. The dialog now says so instead of reporting a missing price.

## 5. Database (migration 0103)

`packages/database/drizzle/0103_stop_entry_orders.sql`, written before this work was resumed and reviewed here without change. It is additive.

| Object | What it does |
|---|---|
| `paper_orders.stop_price` | Nullable numeric column, no default. NULL on every existing row; no row is rewritten. |
| `paper_orders_type_check` (replaced by a wider one) | Admits exactly four shapes: MARKET (no limit, no stop price), LIMIT (limit above zero, no stop price), STOP (ENTRY, stop price above zero, no limit), STOP_LIMIT (ENTRY, both above zero, BUY limit at or above the trigger, SELL limit at or below it). |
| `paper_orders_stop_price_fixed` | Trigger: the stop price is set once and can never change, on any order. |
| `paper_fills_stop_entry_guard` | Trigger: refuses a fill of a stop entry whose price is on the wrong side of the trigger, and a `STOP_LIMIT` fill worse than its limit. It fires on every fill, after the older fill guard. |

The database rule is weaker than the application rule, on purpose. The application requires the **observed** price to be at or through the trigger. The database sees only the **fill** price (observed plus slippage), so it enforces the consequence: a BUY fill can never be below the trigger, a SELL fill never above it.

The store writes the `stop_price` column only when an order has a stop price, so market, limit and exit orders are written exactly as before.

## 6. Screens

- **Decision, "Request paper order" dialog** (`ExecutionPanel.tsx`): a third entry choice, "Stop", with a trigger and an optional limit. The dialog checks that the prices are well formed and above zero, and that a limit is on the correct side of the trigger for the side shown in the preview. The server checks everything again.
- **Result line**: a waiting order is no longer reported as "no fresh price". The server's reason selects the wording: trigger not reached, limit not reached, triggered but beyond the limit, price seen before the order was placed, or the entry order has already ended.
- **Refusal**: the two stop checks are explained in plain words beside the failed-check names.
- **Paper Trading, orders table** (`PaperTradingScreen.tsx`): the Type column shows the trigger, then the limit or "then market". The Cancel button was already there for any open entry order.

## 7. The older paper cycle (`packages/paper`)

The pure trade manager (`manager.ts`) also has a stop entry now: `entryType: "STOP"` makes `entryPrice` a trigger. It fills at the observed price with adverse slippage, only on a price observed at or after the trade was created, and never at or beyond the first target (see decision 5 in section 9). It expires, is cancelled on a stop-loss breach and is cancelled at the session end exactly as a limit entry is.

**Nothing creates one yet.** `tradeFromDecision` in `service.ts` always makes a limit entry, because a risk decision carries no entry type.

## 8. Tests

All expected fill prices are worked out by hand in a comment beside the assertion.

| File | Tests | Covers | Run? |
|---|---|---|---|
| `tests/unit/execution/stopEntryRules.test.ts` | 22 | `fillPriceFor`, `stopEntryWithinPlan`, `stopTriggerAlreadyReached`: trigger not reached, exact touch, gap, rounding direction, `STOP_LIMIT` on both sides, SELL mirror, market and limit unchanged, a stop order with no trigger fails closed | yes, pass |
| `tests/unit/execution/stopEntryEngine.test.ts` | 30 | the real `requestPaperExecution`, `fillOrder`, `advanceOpenOrders` and `cancelOpenEntryOrder` over an in-memory store that enforces both fill guards and the widened CHECK: resting, touch, gap, partial-fill remainder, SELL, `STOP_LIMIT`, request refusals, no price, price seen before the order, stale price, live mode refused, idempotency, expiry, invalidation, cancel, the hold under the kill switch and halts, market and limit unchanged | yes, pass |
| `tests/unit/paper/stopEntry.test.ts` | 16 | the pure manager: creation, touch, gap, SELL, no fill beyond target 1, price before creation, expiry, stop-loss breach, session end | yes, pass |
| `tests/unit/api/executeStopEntry.test.ts` | 4 | the route: `stopPrice` passed through unchanged, malformed values and extra fields refused, refusal relayed as check names only | yes, pass |
| `frontend/src/components/decisions/ExecutionPanel.test.tsx` | 13 (7 new) | the dialog: what is sent, validation, waiting wording, refusal wording | yes, pass |
| `frontend/src/bff/schemas.stopEntry.test.ts` | 4 | the strict execute body and the orders relay with `stopPrice` | yes, pass |
| `frontend/src/components/control/PaperTradingScreen.stopEntry.test.tsx` | 1 | a resting stop entry in the orders table | yes, pass |
| `tests/integration/database/migrationUpgrade0103.test.ts` | 5 | upgrade 0102 to 0103 on a populated scratch database: rows byte-identical, the CHECK, both triggers, the runtime role under row-level security, the chain to the head | **NOT RUN** |

A mutation check was made by hand on the engine tests: with the trigger comparison, the "observed before the order" rule and the request-time comparison removed from `execute.ts`, 24 tests failed. The file was then restored.

Existing tests re-run and passing: the other files in `tests/unit/paper` (54 tests in 5 files), `tests/unit/trading/fillRecovery`, `position`, `boundaries`, `emergency`, `management`, `crashHold`, `twinsPlan` and `decision`, `tests/unit/api/userApi.test.ts` (38), the source-sweeping safety tests (`stopLossCoverage`, `runtimeStateCoverage`, `liveGuardCoverage`, `executionBoundary`, `qualifiedProducers`, `auditReadSurface`, `legacyBoundary`), and in the frontend `schemas.control.test.ts`, `paperPaging.test.tsx` and `control.test.tsx`.

### What is NOT verified

1. **Type check and lint.** `tsc -b`, the frontend `tsc --noEmit` and `eslint` were not run (machine limits). The code was written to type, but that is not proof.
2. **Migration 0103 on real PostgreSQL.** The migration test was written and not run. Nothing in this work executed the migration.
3. **The engine against a real database with a stop order.** The engine tests use an in-memory store. The conditional `stop_price` fragment in `createPaperOrder` has not been executed against PostgreSQL by this work. No integration test places a stop entry end to end.
4. **Existing integration tests.** None were run, including the limit-entry tests in `phase2Workflow.test.ts` that share the changed code.
5. **Browser.** No end-to-end test places a stop entry (`frontend/e2e/stubBackend.mjs` answers one; no spec uses it). No accessibility run was made on the new form fields.
6. **Clocks.** The "observed while the order existed" rule compares the price source's timestamp with the order's creation time, which is the database clock in production. The size of any skew between the two has not been measured. Skew can only delay a fill, not invent one.
7. **Re-validation of a repeat request while its own order rests** (for example with funds committed to that order). This path is unchanged and was not examined.

## 9. Decisions for the owner

1. **A `STOP` order has no ceiling on a gap fill.** As built, a gap through the trigger fills at the gap price, so the loss at the stop can exceed the approved figure (605.20 against 400 in the example; 610.10 against 410.00 once entry slippage is included, see section 2). A MARKET entry no longer has this property: since Phase C (TR-08) it fills only within the planned entry and beyond the stop. Alternatives: allow `STOP_LIMIT` only, or give a `STOP` order an implicit limit at the plan's worst entry.
   - **Decided 2 Dec 2026 (owner):** a `STOP` entry without a limit is **refused** at the request (`stopEntryWithinPlan` returns `stop_entry_needs_limit`; the route relays the failed check `stop_entry_within_plan`), creating no request and no order and invalidating nothing, until the owner sets a gap-fill policy. `STOP_LIMIT` stays available, and the "Request paper order" dialog now requires the limit. The database CHECK still admits `STOP` rows, and the fill rule for a `STOP` row already on record is unchanged.
2. **A trigger the price has already reached is refused.** The alternative is to fill at once, which is a market order under another name. Refusing was chosen because it cannot surprise the trader.
3. **The trigger must lie inside the approved plan** (between the stop loss and the planned entry). A breakout entry above the planned band is therefore not possible.
4. **The hold under the kill switch and the halts applies to stop entries only.** A resting limit or market entry is still advanced without asking, as before this step; a unit test records that. Extending the hold to every resting entry is a small change in `advanceOpenOrders`, but it changes behaviour that is deployed.
5. **The two engines differ on a fill beyond the first target.** The pure manager does not fill a stop entry there (it would at once book a target at a price the market did not trade at while the trade was open). The execution engine fills, as it would for a market entry.
6. **Time-to-live.** A resting stop entry expires after 30 minutes by default, like any entry, and a decision has one entry order. A trader waiting for a breakout may want longer.
7. **Tick size.** Neither the trigger nor the limit is checked against the instrument's tick size. A limit entry is not checked either; only the live engine checks the grid.
8. **Options.** For an option the trigger and the limit are premiums of the contract, like the plan's entry and stop. They are not levels of the underlying.

## 10. Pins this change moves

| Pin | Why | Edited here? |
|---|---|---|
| `tests/unit/ingestion/intakeOutbox.test.ts` (journal length 103) | 0103 is one more migration | no |
| `tests/unit/rehearsal/targetConfig.test.ts` (103 in three places) | the same | no |
| `tests/integration/database/migrationUpgrade0057`, `0058`, `0059`, `0063`, `0064` (`of 103`, length 103) | the same | no |
| `tests/integration/database/migrationUpgrade0058.test.ts`, `LATER.paper_orders` | the byte comparison of `paper_orders` must leave out the new `stop_price` column, as it does `intended_price`; without that, test 1 fails | no |
| `tests/integration/api-contracts/paperAndControlShapes.test.ts`, `ORDER_KEYS` | an order row now has a `stopPrice` key | **yes** |

Run and unchanged: `catalogueParity`, `requestRules`, `wireShapes`, `contractsBoundary`, `qualifiedProducers`, and the frontend `allowlist`. No route, navigation entry or table was added.
