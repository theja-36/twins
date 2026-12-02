# Gate review: execution and risk behaviour changes, live 3a7ebea vs deploy candidate ee359f7

Independent, read-only review, 2 Dec 2026. Scope: every behaviour difference in the execution / risk path between the LIVE commit `3a7ebea` and HEAD `ee359f7`
(= `3a7ebea` + `9282a53` step 45 + `ba89917` Phase C + docs). Method: `git diff 3a7ebea HEAD` over packages/execution, paper, planning, decision, risk, quant, opportunity,
services/worker, apps/api/src, plus the database stores and migrations those paths call; every changed function read in full at HEAD; unit tests run locally (no database,
no Docker). Nothing was edited except this file.

The owner's rule: no financial risk policy or execution behaviour may change without the owner's explicit approval (sizing, price bounds, stop gap-fill, kill switch, exits,
limits, fees / slippage / lot / tick assumptions, approval rules, entry windows). Under that rule, **every item 1 to 14 below is a policy change** and needs a line-by-line yes or no.

Plan used in the worked examples (the same plan the tests use): BUY, entry range 100 to 102, stop loss 98, target 110, lot 25, risk budget 1 % of 1,000,000 = 10,000,
slippage 5 bps entry and exit (the defaults: `DEFAULT_SLIPPAGE_BPS` in packages/planning/src/evaluate.ts:29 and `DEFAULT_EXECUTION_CONFIG` in packages/execution/src/config.ts:3),
fees ignored. Entry fill at 102 = 102 x 1.0005 = 102.051; stop fill = 98 x 0.9995 = 97.951.

## Summary

| | |
|---|---|
| Behaviour changes in the execution / risk path | **17** (14 trading-risk policy changes, 3 non-policy changes that still touch the path) |
| Introduced by step 45 (9282a53) | 6 (items 10-14 and the first, STOP-only form of item 3) |
| Introduced by Phase C (ba89917) | 11 (items 1-9, 15, 16; item 17 partly step 45, partly Phase C) |
| Affect trades already approved or open on live after deploy | items 1, 2, 3, 4, 5, 6, 7, 8 (see each) |
| Unit tests run | 45 files / **745 tests passed** (tests/unit/trading, risk, planning, execution, paper, outcomes/safety); the dedicated files: 5 files / **97 passed** |
| Not run (needs PostgreSQL) | tests/integration/trading/phaseCGuards.test.ts (7 cases: TR-08/09, TR-11, TR-13, TR-16 x2, TR-17, RK-14) and migrationUpgrade0103.test.ts |
| Defects / edge cases found | 11 (none makes a live order possible; D1 and D3 matter most, see "Defects") |
| Live-broker routing possible from paper execution | **No** (unchanged since 3a7ebea; see "Live routing") |

Dedicated test files and results (run 2 Dec 2026, `npx vitest run`):

| File | Tests | Result |
|---|---|---|
| tests/unit/planning/phaseCRiskBounds.test.ts | 12 | pass |
| tests/unit/execution/stopEntryRules.test.ts | 22 | pass |
| tests/unit/execution/stopEntryEngine.test.ts | 43 | pass (real execution code over a mocked store; revalidation stubbed) |
| tests/unit/paper/stopEntry.test.ts | 16 | pass |
| tests/unit/api/executeStopEntry.test.ts | 4 | pass |
| Regression: all of tests/unit/{trading,risk,planning,execution,paper} + outcomes/safety | 745 in 45 files | pass |

---

## 1. TR-08: MARKET entry price bound (Phase C)

- **Where**: packages/execution/src/execute.ts:93-100 (`marketEntryWithinPlan`), request check :184-189 (`market_price_within_plan`), fill check in `fillOrder` :258-263.
- **Old (3a7ebea)**: a MARKET entry filled at ANY fresh observed price, plus slippage. Nothing compared it with the plan.
- **New**: a NEW market request is refused (nothing created, decision not invalidated) when the fresh observed price is above the worst permitted entry (BUY; below it for
  SELL) or at/through the stop. Without a usable price the order is created and rests; every fill attempt (also a partly filled remainder, also an order created on live before
  deploy) then waits while the observed price is outside the plan. A better price than the range is not refused. A plan with no entry level or no stop is refused outright.
- **Example**: observed 102.5. Live: fills at 102.5 x 1.0005 = 102.551; with live (midpoint) sizing of 129 lots / 3,225 units the loss at the stop is 3,225 x 4.60 = 14,835 against
  an approved 9,995.89 (+48 %). HEAD: refused (`market_price_beyond_planned_entry`). Observed 101: fills at 101.0505 in both.
- **Policy change**: YES (price bound).
- **Existing trades on live**: YES. An already approved decision executed after deploy is refused if the price is beyond the plan; a MARKET entry resting on live (no price at
  request) will not fill beyond the plan.
- **Tests**: phaseCRiskBounds.test.ts "TR-08" (3); stopEntryEngine.test.ts "Phase C (TR-08)" (5 cases, incl. remainder and resting); phaseCGuards.test.ts (PG, not run).
- **Edge cases**: the claim "an observed price at the worst entry fills at exactly the price the loss was sized for" holds only if the execution entry slippage
  (`TWINS_PAPER_SLIPPAGE_ENTRY_BPS`) equals the evaluation slippage (always the 5 bps default: the evaluation deps are never given the execution config). See D4. Auto-execution:
  see D2.
- **Revert**: delete the `else if (cand && spec && !entryPlaced)` branch (execute.ts:184-189, 6 lines) and the `if (order.purpose === "ENTRY" && order.orderType === "MARKET")`
  block in `fillOrder` (:258-263, 6 lines). No flag exists.

## 2. TR-09 / RK-21: sizing at the worst permitted entry instead of the midpoint (Phase C)

- **Where**: packages/planning/src/evaluate.ts:81 (`entry = worstPermittedEntry(...)`), packages/planning/src/sizing.ts:18-22, evidence tag :84 (`sizing_entry:worst-permitted-v1`);
  approval card packages/decision/src/approval.ts:18-26 (item 15).
- **Old**: the evaluation used the MIDPOINT of the entry range as the entry for sizing, the stop-distance check, the notional check and the reward-to-risk gate.
- **New**: it uses the WORST permitted entry (BUY the higher level, SELL the lower). This one input changes three things: (a) fewer lots, (b) a LOWER reward-to-risk, so more
  candidates are BLOCKED by `REWARD_TO_RISK_TOO_LOW` (risk.ts:169-171), (c) more `ONE_LOT_EXCEEDS_RISK_BUDGET` refusals. Single-level plans are unchanged.
- **Example** (no fees, no slippage, from the test): midpoint 101: 3 per unit, 133 lots / 3,325 units, stated loss 9,975; a permitted fill at 102 then loses 13,300 (+33 %).
  Worst 102: 4 per unit, 100 lots / 2,500 units, loss 10,000. Reward-to-risk to target 110: midpoint 9 / 3 = 3.0, worst 8 / 4 = 2.0; with a policy minimum of 2.5 the trade is
  ALLOWED on live and BLOCKED at HEAD.
- **Policy change**: YES (sizing, and the reward-to-risk gate as a side effect).
- **Existing trades on live**: YES, for decisions still PENDING or APPROVED-but-not-executed at deploy whose plan is a range. Revalidation (packages/decision/src/revalidate.ts,
  `size_within_current_limits`: fresh lots must be >= approved lots) fails, and both the approval service (approval.ts:45) and the execution request (execute.ts:203) then
  INVALIDATE the decision. Filled positions are unaffected (their rules are stored).
- **Tests**: phaseCRiskBounds.test.ts "TR-09 / RK-21" (4); phaseCGuards.test.ts (PG, not run).
- **Revert**: evaluate.ts:81 back to the midpoint expression (1 line) and the card lines in approval.ts:18-25 (3 lines). Reverting re-opens the gap that items 1 and 11 close
  (a permitted fill at the top of the range loses more than the card says).

## 3. TR-13: kill switch, intake control and trader halts hold every resting entry; unreadable state holds (step 45, widened by Phase C)

- **Where**: packages/execution/src/execute.ts:224-234 (`entryHolds`), called in packages/execution/src/monitor.ts:246.
- **Old (3a7ebea)**: nothing. A resting entry (LIMIT, or MARKET without a price) filled on any later worker pass even while the kill switch was on or the trader was halted.
  Step 45 (9282a53) added the hold for STOP / STOP_LIMIT only; Phase C extends it to every entry.
- **New**: before each fill attempt of a resting ENTRY: platform kill switch or intake control on (`evaluateSafety("intake", ...)`), or the trader's own `DAILY_LOSS_HALT` /
  `DRAWDOWN_HALT`, or either state unreadable, means HOLD (no fill, no cancel; the order still expires). Exits are never held.
- **Example**: LIMIT 100.5 resting; kill switch set 11:00; price 100.2 at 11:05. Live: fills at 100.2501. HEAD: waits; fills at the next price after release, or expires at its TTL.
- **Policy change**: YES (kill switch scope).
- **Existing trades on live**: YES, for entries resting at deploy.
- **Tests**: stopEntryEngine.test.ts "a resting stop entry is held..." (6) and "Phase C (TR-13)" (4, incl. "an EXIT order is never held"); phaseCGuards.test.ts TR-13 (PG, not run).
- **Edge cases**: narrower than the request-time check (D5): MARKET / SOURCE / STRATEGY-scope controls, and USER controls of other kinds, block a new request but do not hold a
  resting entry. Operational: switching intake OFF (e.g. to pause capture) now also freezes paper entry fills (D11).
- **Revert**: monitor.ts:246, restrict the condition to `order.orderType === "STOP" || order.orderType === "STOP_LIMIT"` (step-45 form, 1 line) or delete the line (3a7ebea form).

## 4. TR-16 (a): exit orders no longer expire (Phase C)

- **Where**: packages/execution/src/monitor.ts:237 (`order.purpose === "ENTRY" &&` added to the time-to-live check).
- **Old**: every order, exits included, EXPIRED 30 minutes (`orderTtlMinutes`) after creation if it had not filled (usually: no fresh price).
- **New**: only ENTRY orders expire. An exit (monitor exits AND a trader's manual exit) rests until a fresh price fills it, however long that takes.
- **Example**: stop 98 hit at 10:00 (price 97.9), exit created, feed stale. Live: EXPIRED at 10:30. HEAD: rests; price returns at 95 at 12:00, fills at 94.9525 and closes the position.
- **Policy change**: YES (exits).
- **Existing trades on live**: YES, for exits resting at deploy (they will no longer expire).
- **Tests**: stopEntryEngine.test.ts "Phase C (TR-16)" (1); phaseCGuards.test.ts TR-16 (PG, not run).
- **Revert**: remove the `order.purpose === "ENTRY" &&` condition at monitor.ts:237 (1 line). Reverting brings back the live defect of item 5.

## 5. TR-16 (b): an exit that ended unfilled is raised again (Phase C)

- **Where**: packages/execution/src/monitor.ts:20-21, :109-113.
- **Old**: the exit idempotency key (`exit:<position>:<reason>:<rung>:<qty>`) resolved for ever to the first order with that key. Once that order had EXPIRED, every later pass
  got the same EXPIRED order back, `fillOrder` answered "order is EXPIRED", and the required exit (stop, target, time) was **never raised again**: the position stayed open
  with no exit. This is a live defect.
- **New**: if the order under the key is EXPIRED, CANCELLED or REJECTED, the next key `...:retry-<n>` (n up to 50) is used, so the exit is placed again.
- **Example**: the 10:30 EXPIRED stop exit above. Live: the position stays OPEN below its stop indefinitely. HEAD: on the first monitor pass after deploy with a fresh price and the
  stop still breached, a new market exit is created and filled at that price.
- **Policy change**: YES (exits).
- **Existing trades on live**: YES, and this is the one most likely to produce visible activity on deploy day: any OPEN position on live whose exit EXPIRED will be exited at the
  first fresh price, possibly far through its stop. Check before deploy (read-only):
  `select o.position_id, o.exit_reason, o.status, o.created_at from paper_orders o join paper_positions p on p.id = o.position_id where o.purpose = 'EXIT' and o.status in ('EXPIRED','CANCELLED','REJECTED') and p.status = 'OPEN';`
- **Tests**: phaseCGuards.test.ts "an exit key already held by an EXPIRED order ... is raised again" (PG, not run). No unit test covers the retry loop.
- **Edge**: D6 (after 50 ended attempts the loop stops checking and the exit is stuck again; practically unreachable now that exits do not expire).
- **Revert**: replace :111-113 with `const key = base` (3 lines). Not recommended.

## 6. TR-17: monitor exits pass the exclusive exit-capacity check (Phase C)

- **Where**: packages/execution/src/monitor.ts:115-124 (`exclusiveExit: true`, `ExitCapacityError` caught, `EXIT_WAITING_FOR_PENDING_EXIT` alert); the check itself is
  unchanged in packages/database/src/stores/executionStore.ts:50-58 (it was already used by manual exits).
- **Old**: a monitor exit was created without the capacity check, so it could be created while another exit (manual, or an earlier rung) was still pending for the same
  quantity. The 0038 order guard only checks the order against the open position, not against pending exits (whether a second fill would then be refused by the fill guard was not verified here).
- **New**: per-position serialisation; if this exit's quantity exceeds (entry fills - exit fills - pending exits), it is not created; a WARNING alert is raised and the monitor tries
  again on a later pass for what is still open. The idempotent lookup runs before the capacity check, so a resting exit is never refused against itself.
- **Example**: 100 units open, a manual exit of 100 pending (no price), stop hit. Live: a second 100-unit stop exit is created. HEAD: no second order, alert; the manual exit fills
  first, the position closes, nothing more is sold.
- **Policy change**: YES (exit sequencing).
- **Existing trades on live**: YES, for positions with a pending exit at deploy.
- **Tests**: phaseCGuards.test.ts TR-17 (PG, not run). No unit test.
- **Edge**: with `fillFraction < 1` (partial fills; default 1) a stop exit can wait several passes behind a partly filled target exit.
- **Revert**: remove `exclusiveExit: true` and the try/catch at monitor.ts:118-124 (about 7 lines).

## 7. RK-14: administrator ceilings applied at every evaluation (Phase C)

- **Where**: packages/planning/src/evaluate.ts:63-67, packages/planning/src/userSettings.ts:36-44 (`applyTraderCeilings`).
- **Old**: the ceilings an administrator sets for a trader (`trader_policies`: max risk %, max daily loss, max lots) were enforced only when the TRADER saved a policy
  (`checkPolicyChange`). A ceiling set or tightened later had no effect until the trader saved again.
- **New**: every evaluation (planning, approval revalidation, execution revalidation) uses min(trader's value, ceiling) for riskPercent, maxDailyLoss, maxLots. Never loosens.
  An unreadable ceiling throws (fail closed).
- **Example**: trader policy 1 %, ceiling 0.5 %: budget 5,000 instead of 10,000, so 50 lots instead of 100 at 4 per unit; a 40-lot ceiling gives 40.
- **Policy change**: YES (limits).
- **Existing trades on live**: YES, only where a ceiling is below the trader's own value: pending / approved decisions sized above the ceiling are invalidated at revalidation (as
  in item 2). Check: compare `trader_policies` with each trader's effective risk policy before deploy.
- **Tests**: phaseCRiskBounds.test.ts "RK-14" (3); phaseCGuards.test.ts RK-14 (PG, not run).
- **Edge**: a transient read error of `trader_policies` at execution makes `risk_evaluation` fail, which INVALIDATES the decision (execute.ts:203). Pre-existing pattern for any
  evaluation read error, but this adds one more read to it.
- **Revert**: evaluate.ts:66-67 to `const pol = own` and drop the evidence tag (3 lines).

## 8. TR-27: entry window enforced at fill time, 15:15 IST (Phase C)

- **Where**: packages/planning/src/risk.ts:57-63 (`entryWindowClosed`), packages/execution/src/monitor.ts:245. Defaults: session 09:15-15:30 IST, closing buffer 15 minutes
  (`DEFAULT_RISK_EXTRAS`, risk.ts:28); weekends closed; exchange holidays NOT known.
- **Old**: the window was checked only at the request (pre-flight). A resting entry accepted at 15:10 could fill at 15:20 or 15:29 (and then be closed at once by the 15:15 session
  exit, `sessionCloseExitMinutes`, booking only costs).
- **New**: a resting entry does not fill outside 09:15 to 15:15 IST on weekdays; it waits and still expires.
- **Example**: LIMIT 100.5 placed 15:05, price 100.4 at 15:20. Live: fills at 100.4502. HEAD: waits, expires at 15:35.
- **Policy change**: YES (entry window).
- **Existing trades on live**: YES, entries resting at deploy.
- **Tests**: phaseCRiskBounds.test.ts "entryWindowClosed" (1); stopEntryEngine.test.ts "a resting LIMIT entry does not fill after 15:15 IST" (1).
- **Edge**: D10 (holidays, special sessions unknown here; harmless because no price arrives).
- **Revert**: delete monitor.ts:245 (1 line).

## 9. TR-34: limit and stop prices must be on the instrument's tick grid (Phase C)

- **Where**: packages/execution/src/execute.ts:79-81 (`priceOnTickGrid`), request check :190-195.
- **Old**: any positive decimal (up to 8 places) inside the plan was accepted as a limit.
- **New**: a named limit or stop trigger must be an exact multiple of `spec.tickSize`; otherwise refused at the request (`price_off_tick_grid`), never rounded. Fills (observed price
  plus slippage) are not tick-checked. A missing or invalid tick fails closed.
- **Example**: tick 0.05, limit 100.52. Live: accepted. HEAD: refused; 100.50 or 100.55 accepted.
- **Policy change**: YES (tick assumption).
- **Existing trades on live**: NO for orders already placed (not re-checked); YES for a new limit request on an approved decision.
- **Tests**: phaseCRiskBounds.test.ts "priceOnTickGrid" (1); stopEntryEngine.test.ts TR-34 (1).
- **Edge**: `Dec` is a scaled bigint, so `%` is exact (verified in packages/planning/src/decimal.ts:5). Auto-execution names no price, so it is unaffected.
- **Revert**: delete execute.ts:190-195 (6 lines).

## 10. Step 45: STOP entry without a limit (new order type) — the gap-fill policy (TR-12, owner decision still open)

See the dedicated section below. Where: execute.ts:60-73, :114-124, :171-182, :209, :265-266, :278; apps/api/src/userApi.ts:248-251; migration 0103.
Policy change: YES (stop gap-fill). Existing trades: NO (the order type does not exist on live). Revert: refuse `stopPrice` without `limitPrice` (1 line in `stopEntryWithinPlan`,
or 2 lines in userApi.ts to refuse `stopPrice` altogether). Migration 0103 stays (forward-only, additive, harmless when unused).

## 11. Step 45: STOP_LIMIT entry semantics

- **Where**: execute.ts:70-72 (limit between trigger and worst entry), :73-74 (`stop_limit_leaves_no_room_for_slippage`), :114-124 (`fillPriceFor`); DB re-check in migration 0103
  (`twins_paper_fill_stop_entry_guard`: BUY fill >= trigger and <= limit).
- **New**: BUY: trigger <= limit <= worst entry, and trigger x (1 + slippage) must not exceed the limit (else refused). Each fill attempt needs BOTH observed >= trigger AND fill
  <= limit. There is **no trigger memory**: a price that gapped through the trigger above the limit, then fell back below the trigger, does NOT fill (an exchange stop-limit, once
  triggered, would become a resting limit and fill). This is conservative, and a deliberate choice (tested), but it is a semantic choice the owner should know.
- **Example**: trigger 101, limit 101.5, slippage 5 bps (101 x 1.0005 = 101.0505 <= 101.5: accepted). Gap to 102: no fill. Back to 100.8: no fill (below trigger). 101.2: fills
  at 101.2506. Maximum loss at the stop with 2,425 units: (101.5 - 97.951) x 2,425 = 8,606 <= the approved 9,942.50.
- **Policy change**: YES. Existing trades: NO. Tests: stopEntryEngine.test.ts (stop-limit cases, 3), stopEntryRules.test.ts.
- **Revert**: as item 10.

## 12. Step 45: the trigger must lie inside the plan

- **Where**: execute.ts:66-69. BUY: stop loss < trigger <= worst (highest) entry; SELL mirror. Same band as a limit (`limitWithinPlan`, unchanged).
- So a stop entry can only WAIT for a planned price; it can never be placed to chase above the plan. Refusal: `stop_price_outside_plan`.
- Policy: YES. Existing: NO. Tests: stopEntryRules.test.ts, stopEntryEngine.test.ts "refuses a trigger or a limit outside the approved plan". Revert: with item 10.

## 13. Step 45: "trigger already reached" is refused at the request

- **Where**: execute.ts:102-104, :176-181. When a fresh price is on hand and is already at or through the trigger (exact touch counts), the request is refused
  (`stop_trigger_not_yet_reached`); nothing is created and the decision is not invalidated, so the trader may re-ask. With no usable price the order rests. A repeat whose order
  already exists is not re-checked (it may legitimately have triggered).
- **Example**: BUY trigger 101, price 101.3 at the request: refused; a market or limit entry is the honest order.
- Policy: YES. Existing: NO. Tests: stopEntryEngine.test.ts (3 request cases, 1 idempotency case). Revert: with item 10.

## 14. Step 45: "price predates order" — only a price observed after the order was placed can trigger it

- **Where**: execute.ts:113, :265-266. A fresh price (within the 60 s age limit) whose `asOf` is earlier than the order's `createdAt` does not trigger a stop entry.
- **Edge**: D9 (`createdAt` is the DATABASE clock in production, `asOf` is the provider's clock; skew only delays a trigger, never advances it).
- Policy: YES. Existing: NO. Tests: stopEntryEngine.test.ts "a price observed BEFORE the order was placed cannot trigger it". Revert: with item 10.

## 15. Approval card wording (Phase C; display only)

- **Where**: packages/decision/src/approval.ts:18-26. Old: "entry <midpoint>". New: "entry 100 to 102 (sized at the worst permitted entry 102)" and, after the maximum loss,
  "(computed at the worst permitted entry 102 plus slippage; a stop entry without a limit can gap beyond it)". The warning appears on every card with an entry, because the
  order type is not known when the card is built.
- Policy: NO (it states the policy of item 2). Existing: cards already sent keep their old text. Test: phaseCRiskBounds.test.ts (1); tests/unit/risk/approvalCard.test.ts (11) pass.

## 16. Who may change the platform-wide policies (Phase C security review; governance)

- **Where**: apps/api/src/autoReleaseApi.ts, emergencyPolicyApi.ts, managementPolicyApi.ts (`owner()` gate), packages/database/src/stores/{autoRules,emergencyPolicy,managementPolicy}Store.ts
  (`withUser` binding), migration 0106 (database refuses a version unless bound to the platform owner). Contract-master APPLY also SUPER_ADMIN-only (apps/api/src/quantApi.ts).
- Old: any administrator could publish a new auto-release, emergency-position or management policy version. New: only SUPER_ADMIN. Reading is unchanged.
- Policy: not a trading parameter, but it changes the approval rule for policies: owner to confirm. Existing trades: NO (bound versions do not change).

## 17. Trader Telegram bot pool and link binding (step 45 0105 + Phase C 0106)

- **Where**: apps/api/src/index.ts (`traderBotDb`, `TWINS_TRADER_BOT_DATABASE_URL`), apps/api/src/traderBot.ts (`runWithTelegramLink`), packages/config/src/index.ts (`parseAppEnv`).
- The bot's "Approve" button approves and then requests a MARKET paper execution. At HEAD, outside `APP_ENV=development` the bot runs only with its own database pool; without it
  the bot stays OFF (logged `trader_bot.not_started`). Separately, an unset `APP_ENV` with `NODE_ENV` not development/test now stops the API and worker at start-up.
- Policy: NO. But it can switch off an execution entry point (Telegram approve-and-execute) or stop the start on deploy. Check the live launcher's `APP_ENV` / `NODE_ENV` and,
  if not development, `TWINS_TRADER_BOT_DATABASE_URL`, before `up`.

Changes reviewed and found to have NO effect on execution or risk: kite special sessions (feed connection only, empty by default), scheduled RSS collection and market ingestion
(both OFF by default; stored bars are not the fill price source), readiness route, Redis error listeners, outage guard, contract-master store (a report; sizing never reads it),
packages/paper STOP support (no caller creates one; LIMIT path unchanged).

---

## STOP gap-fill policy as implemented (TR-12)

This behaviour does not exist on live (3a7ebea has no stop entries). It is reachable at HEAD only through the API (`POST /decisions/:id/execute` with `stopPrice`); the web UI,
the Telegram bot and auto-execution never send a stop price.

**STOP (trigger only)**

1. Triggers when a fresh OBSERVED price, observed after the order was placed, is at or through the trigger (BUY >= trigger; SELL <= trigger).
2. Fills at **observed price x (1 + entry slippage)** for a BUY (x (1 - slippage) for a SELL). Never at the trigger. After a gap, at the gap price.
3. **No ceiling.** The market bound of item 1 is applied to `orderType === "MARKET"` only (execute.ts:259), so a STOP is not bounded by the worst permitted entry. There is also
   no first-target guard: the pure paper engine (packages/paper/src/manager.ts:86) refuses a stop fill at or beyond target 1, the execution engine does not (D1).
4. The database guard (0103) only checks that the fill is not on the wrong side of the trigger; it sets no upper bound.

**STOP_LIMIT (trigger and limit)**: fills only at the limit or better, and the limit must lie at or inside the worst permitted entry, so the approved loss holds (item 11).

**What the user is told**: the approval card line (item 15): "maximum loss at the stop X (computed at the worst permitted entry W plus slippage; a stop entry without a limit can
gap beyond it)". The execution response's check detail says only "stop trigger T lies within the approved plan". No figure for the possible loss is shown anywhere, and there is
no UI that places a stop entry.

**Worked example** (plan above, slippage 5 bps): sized at 102: 97 lots / 2,425 units, approved maximum loss at the stop (102.051 - 97.951) x 2,425 = **9,942.50**.
STOP trigger 101. Price opens at 106 (a gap through 101 and through the 102 top of the plan):

| | Fill | Loss at the stop (stop fill 97.951) | vs approved |
|---|---|---|---|
| STOP_LIMIT 101 / 101.5 | no fill (rests) | 0 | - |
| STOP (no limit), gap to 106 | 106.053 | (106.053 - 97.951) x 2,425 = **19,647.35** | 1.98 x |
| STOP (no limit), option premium gap to 130 | 130.065 | (130.065 - 97.951) x 2,425 = **77,876.45** | 7.8 x |
| What item 1 would allow a MARKET entry | at most 102.051 | 9,942.50 | 1.0 x |

**Plainly**: yes. The current implementation embodies a policy choice (a STOP without a limit fills at the gap price, with no ceiling, and its loss can exceed the approved
maximum) that the owner has not approved. The repository itself records it as TR-12 "BLOCKED_USER_DECISION" (docs/twins/COMPLETE_GAP_REGISTER.md:101,
docs/twins/PHASEC_TRADING_RISK.md:27) and the sizing comment (sizing.ts:15-16) says it is "not covered". Deploying HEAD as is makes this behaviour available through the API.
Options for the owner: (a) refuse STOP without a limit (1 line; STOP_LIMIT stays); (b) treat a STOP as a STOP_LIMIT with an implicit limit at the worst permitted entry
(the readiness report's recommendation; a few lines); (c) accept gap fills as implemented and record the decision.

---

## Live routing: paper execution cannot reach a broker in HEAD

- packages/config/src/liveGuard.ts: unchanged since 3a7ebea. `LIVE_TRADING` must be unset or exactly "false", `TRADING_MODE` unset / paper / shadow, with no override; every
  process calls `enforceLiveTradingGuard` first (exit 81).
- packages/kite/src/allowlist.ts and client.ts: unchanged (only marketHours.ts changed, feed timing). Account paths are GET-only; no order, GTT or portfolio write path exists.
- packages/execution/src/live/: unchanged. `liveAdapterGate` (engine.ts:49-51) allows only a `MOCK` adapter; any real broker kind is refused
  (`real_broker_execution_not_authorised`).
- The paper path (execute.ts, monitor.ts, autoExecute.ts) imports nothing from live/ or kite; a non-PAPER mode is refused and recorded REJECTED (execute.ts:131-136); the
  database `paper_orders_mode_check` allows only 'PAPER', and 0103 adds no live table.

## Trader paper auto-execution (min strength 85, max 5/day, PAPER) and each change

Auto-execution (packages/execution/src/autoExecute.ts) approves through the normal approval service, counts the approval against the daily cap, then calls
`requestPaperExecution` with **no limit and no stop: always a MARKET entry**. It only looks at PENDING decisions. The Telegram bot's approve button behaves the same way.

| Change | Effect on auto-execution |
|---|---|
| 1 TR-08 | Applies. A price beyond the plan refuses the execution AFTER the approval was recorded and the daily slot consumed; the decision stays APPROVED with no order and auto-execution never retries it (it only scans PENDING). See D2. |
| 2 TR-09 | Applies: smaller sizes, more refusals on reward-to-risk, so fewer qualified decisions reach the strength-85 rule. |
| 3 TR-13 | Applies to a MARKET entry that rested for want of a price. |
| 4-6 TR-16/17 | Apply to the exits of auto-executed positions like any other. |
| 7 RK-14 | Applies (sizes clamped). |
| 8 TR-27 | A MARKET entry resting since before 15:15 does not fill after it. New requests after 15:15 were already refused by the pre-flight on live. |
| 9 TR-34, 10-14 step 45 | Not applicable: auto-execution names no limit or stop price. |

---

## Defects and edge cases (each verified by reading; refutation attempted)

| ID | Severity | Finding | Refutation tried |
|---|---|---|---|
| D1 | HIGH (policy) | STOP without a limit: no ceiling and no first-target guard in the execution engine; the loss can exceed the approved figure (2x in the example). The pure paper engine refuses fills at or beyond target 1; the execution engine does not, so the two STOP implementations disagree. | The 0103 trigger only checks the trigger side; the market bound is MARKET-only (execute.ts:259). Not refuted. |
| D2 | MEDIUM | Auto-execution / Telegram: the approval and the daily slot are spent before the TR-08 refusal; the decision is left APPROVED with no order, and auto-execution does not retry. Safe (nothing fills beyond the plan) but it silently eats one of the 5 daily slots and leaves the trader to execute by hand. | `used++` precedes `requestPaperExecution` (autoExecute.ts:37-38); only PENDING decisions are scanned (:27). Not refuted. |
| D3 | MEDIUM (transition) | Items 2 and 7 invalidate in-flight decisions sized on live (range plans, or tighter ceilings) at their next approval or execution, because `size_within_current_limits` needs fresh lots >= approved lots. | revalidate.ts and approval.ts:45 / execute.ts:203 both invalidate. Not refuted; limited to decisions inside their validity window at deploy. |
| D4 | LOW (config) | The TR-08/TR-09 equality "fill at the worst entry = sized entry fill" needs execution entry slippage = evaluation slippage. The evaluation always uses the 5 bps default; the execution reads `TWINS_PAPER_SLIPPAGE_ENTRY_BPS`. If live sets it above 5, a fill at the worst entry exceeds the sized loss. Pre-existing coupling. | No code path passes execution slippage into `EvaluationDeps`. Check the live env. |
| D5 | LOW | `entryHolds` is narrower than the request-time controls: only the platform switch / intake and USER DAILY_LOSS_HALT / DRAWDOWN_HALT hold a resting entry; MARKET, SOURCE, STRATEGY-scope controls and other USER control kinds block a new request (risk.ts:64-94) but not a resting fill. Still strictly safer than live. | Read `controlApplies` and `entryHolds`. Not refuted. |
| D6 | LOW | TR-16 retry loop stops at 50 ended attempts; the 50th retry key is then reused unchecked, so a 51st ended exit would be stuck again (silently). | Exits no longer expire, so only CANCELLED / REJECTED exits count; practically unreachable. |
| D7 | LOW (semantic) | STOP_LIMIT has no trigger memory (item 11): differs from exchange stop-limit behaviour; conservative. | Tested deliberately ("once triggered it does not become a plain limit"). A choice, not a bug. |
| D8 | LOW | A repeat execution request naming a different order type (first MARKET, then a `stopPrice`) runs the stop checks but returns the existing MARKET order (key `entry:<decision>`) without saying the stop was ignored; if the stop is outside the plan it answers REFUSED although an order exists. | createPaperOrder returns the existing row by key (executionStore.ts:48-49). Pre-existing pattern for LIMIT vs MARKET. |
| D9 | LOW | "Price predates order" compares the provider's `asOf` with the database's `now()`; clock skew can only delay a trigger. | Safe direction. |
| D10 | LOW | TR-27 does not know exchange holidays or configured special sessions (RK-23). | No price arrives on a holiday, so nothing fills; a special session is refused by the pre-flight anyway. |
| D11 | OPERATIONAL | TR-13 also holds resting entries while INTAKE is switched off (the same `evaluateSafety("intake")` the request uses). Pausing intake therefore freezes paper fills. | Matches the request-time behaviour; worth knowing. |

No defect found makes a live order possible, makes an exit blocked by a hold, or loosens a limit.

---

## Owner approval table

"Safer" means it can only reduce exposure or loss compared with live 3a7ebea. Revert size is the smallest change that restores the 3a7ebea behaviour for that line alone.

| # | Change | Policy change? | Safer or riskier than live? | Recommendation | Revert size if rejected |
|---|---|---|---|---|---|
| 1 | TR-08 MARKET entry bounded by the plan (request and every fill) | Yes (price bound) | Safer | Approve (note D2 for auto-execution) | 2 blocks, ~12 lines, execute.ts |
| 2 | TR-09 size (and reward-to-risk) at the worst permitted entry, not the midpoint | Yes (sizing) | Safer (smaller sizes, more blocks) | Approve; owner to accept the stricter reward-to-risk and the D3 invalidations on deploy day | 1 line evaluate.ts:81 (+3 card lines) |
| 3 | TR-13 kill switch / intake / halts hold every resting entry; unreadable state holds | Yes (kill switch) | Safer | Approve | 1 line monitor.ts:246 |
| 4 | TR-16a exit orders never expire | Yes (exits) | Safer | Approve | 1 condition monitor.ts:237 |
| 5 | TR-16b an expired / cancelled / rejected exit is raised again | Yes (exits) | Safer (fixes a live defect; may exit stuck positions on deploy day) | Approve; run the pre-deploy query in item 5 | 3 lines monitor.ts:111-113 |
| 6 | TR-17 monitor exits pass the exclusive capacity check | Yes (exits) | Safer | Approve | ~7 lines monitor.ts:118-124 |
| 7 | RK-14 administrator ceilings clamp every evaluation | Yes (limits) | Safer | Approve; check ceilings vs trader policies before deploy | 3 lines evaluate.ts:66-67 |
| 8 | TR-27 no entry fills after 15:15 IST (or outside the session) | Yes (entry window) | Safer | Approve | 1 line monitor.ts:245 |
| 9 | TR-34 limit / stop prices must be on the tick grid | Yes (tick) | Neutral to safer (refusal only, never rounds) | Approve | 6 lines execute.ts:190-195 |
| 10 | Step 45 STOP entry without a limit: fills at the gap price, no ceiling (TR-12) | Yes (stop gap-fill) | **Riskier**: loss can exceed the approved maximum (D1) | **Needs owner choice**; until decided, reject (refuse STOP without a limit) | 1 line in stopEntryWithinPlan, or 2 lines userApi.ts to refuse `stopPrice` entirely |
| 11 | Step 45 STOP_LIMIT (limit inside plan, slippage room, no trigger memory) | Yes | New; within the approved loss | Approve, or needs owner choice on trigger memory (D7) | with 10 (refuse `stopPrice`) |
| 12 | Step 45 trigger must lie inside the plan | Yes | New; restricts | Approve (if 10/11 kept) | with 10 |
| 13 | Step 45 trigger already reached at the request is refused | Yes | New; restricts | Approve (if 10/11 kept) | with 10 |
| 14 | Step 45 a price observed before the order cannot trigger it | Yes | New; restricts | Approve (if 10/11 kept) | with 10 |
| 15 | Approval card states the range, the worst entry and the stop-gap warning | No (display) | Neutral (more accurate) | Approve | 3 lines approval.ts |
| 16 | Only SUPER_ADMIN may publish auto-release / emergency / management policies (+0106) | Governance, not a trading parameter | Safer | Owner to confirm (a second administrator loses this power) | 3 route gates + 3 store `withUser` + migration 0106 (forward-only) |
| 17 | Trader bot needs its own pool outside development; APP_ENV required at start | No | Neutral (availability) | Check live env before `up` | config only |

**Count**: 17 behaviour changes; 14 are trading-risk policy changes (1-14); 1 governance change (16); 2 non-policy (15, 17). Riskier than live: only item 10 (STOP without
a limit). The one item that is a decision the owner has explicitly not yet made: TR-12 (item 10).
