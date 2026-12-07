# Stage 09.8: explicit paper execution

PAPER ONLY. Approval never creates an order. A user explicitly requests a simulated order for an approved, valid decision; the existing execution engine re-checks everything, fills only from an explicitly identified price, and derives the position and P&L from the fills.

## Gap analysis (existing engine reused, nothing duplicated)
Existing and reused unchanged: `requestPaperExecution` (ownership, approval, validity, PAPER permission, risk and capital re-validation, market-session rule, kill switch, versioned spec and fee schedule), `fillOrder` (fresh-price gate, slippage, partial fills in whole lots, fees from the explicit schedule, compare-and-set order states), `syncPosition` (position derived from fills), `monitorPositions` (stops, targets, exits, reconciliation), `ingestOutcomes`, append-only fills/orders/events, RLS and the F5 identity binding.
Missing, now added: an HTTP route (the engine was reachable only by the operator CLI) with real dependencies wired; an order preview; the browser request, confirm and result UI; a read-time mark and unrealised P&L (none existed in any contract).

## API
| Route | Permission | Notes |
|---|---|---|
| `POST /decisions/:id/execute` | `orders:write` | body: `idempotencyKey` only (strict). 200 `{mode:"PAPER", simulated:true, status: ORDER_OPEN\|PARTIALLY_FILLED\|FILLED, requestId, orderId, duplicate, filledQuantity, reason?}`. Refusal: 422 `RISK_BLOCKED` with failed check names; 403 `EXECUTION_DISABLED`; 404 foreign/unknown. |
| `GET /decisions/:id/execution-preview` | `orders:read` | display only: instrument, side, quantity, MARKET, slippage, price source and its label, max price age, request state. |
| `GET /execution/positions` | `positions:read` | OPEN rows now carry `mark` and `unrealizedPnl` (read-time, from the configured source; null with no fresh price). `realizedPnl` stays separate. |

Configuration: execution is OFF unless `TWINS_EXECUTION_ENABLED=true`; the only price source is `TWINS_AGENT_LAST_PRICE_FILE`, declared FIXTURE (no live provider exists).

## State transitions
Request: none -> REQUESTED -> ELIGIBLE -> COMPLETED (entry fully filled); REJECTED/FAILED are terminal. One request per decision: a repeat (same or new key) returns the same order (`duplicate:true`).
Order: PROPOSED -> SUBMITTED -> ACCEPTED -> PARTIALLY_FILLED -> FILLED (also REJECTED/CANCELLED/EXPIRED in the engine). No fresh price leaves the order ACCEPTED, unfilled.
Position: OPEN -> CLOSED, derived from entry and exit fills; exits come from the platform's trade management, not from a user action.

## Safety properties (tested)
Approval creates no order; unapproved, rejected or withdrawn decisions are refused; execution disabled, a tightened policy, too little capital, a missing or stale price all refuse or leave the order open without inventing anything; concurrent and repeated requests converge on one order, one fill, one position; another user gets 404; the body cannot name mode, quantity, price or instrument; fills and orders cannot be rewritten.

## Not implemented (honest gaps)
No browser route to exit a position, move a stop or cancel an open order: exits run in the platform's monitor cycle (an operator step in the demo: `tests/dev/demo-monitor.ts`). No live price provider. The demo API's mark reads the price snapshot loaded at start-up.

## Demo
`TWINS_DEMO_CLOCK=<ISO in NSE session> bash tools/local-demo.sh` (opt-in, demo API process only). The demo enables paper execution, a synthetic FIXTURE price snapshot, and a 3600 s price age so a manual walkthrough does not go stale; defaults elsewhere are off / 60 s.
