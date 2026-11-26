# Stage 09.9: paper trade management

PAPER ONLY. Trader-initiated exits, stop tightening and entry-order cancellation, composed from the existing execution engine's primitives (`packages/execution/src/manual.ts`). No second engine, no broker, no live trading.

## Reused (unchanged)
`createPaperOrder` + `advanceOrderStatus` (order lifecycle, advisory-locked idempotent insert), `fillOrder` (fresh-price gate, slippage, fees from the explicit schedule, partial fills in whole lots), `syncPosition` (position, realised P&L and costs derived from fills; closes with its outcome in one transaction), `moveStopLoss` (the database refuses a looser stop), `validateStopLoss` (the shared mandatory rule), `addPositionEvent`/`addMonitoringEvent`, `ingestOutcomes`, and the database guards (order needs an APPROVED decision, an exit needs an open position, opposite side and no more than the open quantity). Added to the store: `getPaperOrderByKey` and an opt-in `exclusiveExit` guard on `createPaperOrder`.

## API (all `orders:write`, owner-scoped, PAPER, simulated)
| Route | Body | Result |
|---|---|---|
| `POST /execution/positions/:id/exit` | `idempotencyKey`, optional `quantity` (decimal string; omitted = full) | 200 `{status FILLED/PARTIALLY_FILLED/ORDER_OPEN, quantity, filledQuantity, duplicate, positionStatus, remainingQuantity, price{value,source}}`; 422 invalid quantity (not positive, above open, not whole lots); 409 `CONFLICT` position closed / another exit pending; 409 `STALE_DATA` no fresh price (no order is created) |
| `POST /execution/positions/:id/stop` | `stopLoss` (decimal string) | 200 `{stopLoss, previousStopLoss, changed}`; same stop = no-op; 422 `RISK_BLOCKED` looser or invalid protective stop; 409 `STALE_DATA`; 409 closed |
| `POST /execution/orders/:id/cancel` | `reason` (5-300) | 200 `{status, filledQuantity, changed, positionKept}`; only an open ENTRY order; a partial fill keeps its position; 409 filled/expired; 422 exit orders |

Also corrected: `GET /admin/users` now returns `total` and `truncated` (it silently capped at the oldest 500 users).

## Safety properties (tested on PostgreSQL)
Idempotency: a retry with the same key returns the stored order (`duplicate:true`). Concurrency: exits are serialised per position under an advisory lock and sized against the FILLS minus pending exit orders, so two different requests can never sell the same quantity (a race found by the tests and fixed). A closed position cannot be exited again. Missing or stale price refuses; nothing is invented. Another user gets 404; the body cannot name price, side, mode or user. Fills and orders are append-only. Realised P&L (from fills, to the cent) and unrealised P&L (read-time mark, labelled with its source) are separate everywhere.

## Not offered (no safe backend contract)
Editing target prices (the exit ladder is engine configuration; there is no store operation and no validation rule for it). Cancelling exit orders (reducing risk is never blocked, and an unfillable exit would also stall the monitor's idempotent exit key). Limit orders and order amendment. A browser-triggered monitor cycle.
