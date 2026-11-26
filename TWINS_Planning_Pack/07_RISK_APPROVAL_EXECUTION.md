# Deterministic risk, bounded approval and execution
## Permission invariant
An entry is permitted only when mode permits live submission AND contract valid AND required evidence fresh AND strategy eligibility satisfied AND deterministic account risk allows AND valid matching human approval exists AND no unresolved submission/position discrepancy exists.
AI recommendation and Telegram button press cannot override any false term.

## Policy checks
Per-trade planned risk, account/day loss including realized/unrealized treatment, consecutive-loss policy, maximum trades/positions, correlated underlying exposure, available funds/margin, lot/tick validity, spread/depth, session/event restrictions, signal/approval age, duplicate identity, account/instrument allowlist and unresolved orders. Reserve pending-order risk atomically so two approved signals cannot spend the same budget. Include manual/external broker positions through reconciliation.

All monetary/rate/age limits require explicit owner configuration and policy versioning. No production limits are supplied as personalized trading advice. Invalid/missing policy disables entries.

## Long-option sizing baseline
For long single-leg options only:
planned risk per unit = worst permitted entry premium − SL premium + conservative cost/slippage allowance.
whole lots = floor(available trade-risk budget / (lot size × planned risk per unit)).
Then reduce further for cash/premium, exposure, depth and broker restrictions. Zero lots means NO_TRADE. A stop is not a guaranteed loss cap: gaps, illiquidity and protection failure may exceed planned risk; test stress loss including premium-at-risk. Naked short options/multi-leg margin are out of scope.

## Immutable approval envelope
Bind approval ID, approver Telegram user/chat ID, account, mode, signal/version/content hash, canonical contract, BUY side, quantity ceiling, entry lower/upper bounds, order type/limit, SL/exit policy, risk budget, policy/version, expiry and nonce to an immutable server-side record. Telegram callback contains an opaque single-use reference, not trusted mutable prices/quantity.

Authenticate callback source plus actor; enforce chat/user allowlists. Transactionally consume only once. Reject replay, old versions, forwarded-button misuse and wrong account. A modified signal or changed bound requires a new approval. WAIT is not permission and cannot later execute automatically.

## Final submission sequence
1. Lock/serialize relevant account risk; fetch fresh broker positions/funds/order state and quote.
2. Recheck all envelope bounds, contract validity, permissions and kill switch.
3. Atomically reserve risk, consume approval and persist unique order intent/outbox.
4. Gateway claims intent and rechecks time-sensitive expiry/kill/price immediately before network submission.
5. Submit broker-supported permitted order type within approved bounds. Do not assume MARKET/IOC availability; confirm exchange and broker restrictions (S08).
6. Persist broker response/events. An acknowledgement is not a fill.
7. On timeout, mark UNKNOWN, retain relevant reservation and reconcile orderbook/tradebook by supported identifiers. Do not blindly retry a non-idempotent broker submit.
8. Manage confirmed fills/protection; release unused reservations only when reconciled.

## Order and position lifecycle
NOT_SUBMITTED → SUBMITTING → ACKNOWLEDGED → PARTIALLY_FILLED → FILLED.
Branches: UNKNOWN → reconciliation; CANCEL_PENDING → CANCELLED or additional fills; broker REJECTED/EXPIRED. Cancellation acknowledgement is not evidence that nothing filled. Deduplicate events and cumulative fills; handle out-of-order updates without reducing confirmed fills.

Protect partial filled quantity promptly using broker-supported mechanisms; do not presume native OCO/bracket support. Concurrent SL/target fills must not create reverse positions. Define stop-placement failure: pause entries, alert immediately, attempt approved emergency management under written policy; escalate to owner broker app if automation cannot act.

## Kill switch / recovery
Entry pause blocks new entry submissions and cancels pending entries where supported and policy permits. Exit/protection service remains active. Flattening is a distinct, explicitly authorized action with execution risk. After crash/restart, reconcile before resuming; never trust only local positions.

## Required evidence
Concurrent approvals, duplicate callbacks, expiry during queue delay, quote changes, partial fills, broker timeout with accepted order, lost response, cancel-fill race, SL rejection and restart recovery tests. No live switch changes in an ordinary coding sprint.
