# Data contracts, schema evolution and API plan
All entities below are proposed extensions: inspect existing Drizzle tables, constraints and migrations first. Do not duplicate existing models.

## Core records
| Record | Minimum fields / constraints |
|---|---|
| RawSourceEvent | source_id, external_update_id, message_id, original payload/text, content_hash, provider_time, received_at; unique external update identity |
| SignalVersion | signal_id, version, raw_event_id, underlying, CE/PE, BUY/SELL, strike, stated_expiry, entry rule/range, SL, targets, valid_until, parse status, parser_version |
| InstrumentSnapshot | exchange, segment, broker_token, canonical contract ID, expiry, strike, option_type, lot_size, tick_size, effective_from, source/as_of |
| MarketSnapshot | contract ID, bid/ask/depth, last trade, exchange_time, received_at, source, quality flags, snapshot_hash |
| FeatureSnapshot | snapshot refs, timeframe, closed-bar cutoff, warmup validity, indicator version, computed_at |
| AnalysisRun | signal_version, snapshot refs, strategy/model versions, disposition, reason codes, missing inputs, score_type, optional probabilities |
| RiskEvaluation | account, mode, policy_version, balance/position snapshot, reservations, checks, reason codes, valid_until |
| Approval | approver ID/chat ID, signal_version, contract, side, quantity ceiling, range, order type, SL policy, account, mode, expiry, nonce/hash, consumed/revoked |
| OrderIntent | approval_id, client_order_key, exact request, reserved risk, submission state; unique permitted intent identity |
| BrokerOrderEvent | broker_order_id, event identity, status, cumulative filled quantity, average fill, exchange/broker/received times, raw payload |
| Fill / Position / Ledger | deduplicated trade IDs, quantity, price, costs, realized/unrealized P&L with provenance |
| Outcome / ModelArtifact | horizon, entry assumptions, T1/T2/SL times, ambiguity, sample version, validation/calibration reports |

## Time and money
UTC timestamps with explicit timezone; Asia/Kolkata session logic and owner-local display separately. Preserve event time and observation time. Never backfill unavailable historical evidence into an earlier decision. Use decimal strings/NUMERIC or audited scaled integers for prices/currency; tick and lot validation precede submission. Preserve raw values alongside normalized values.

## State separation
Analysis disposition: APPROVE_CANDIDATE / WAIT / REJECT / NO_TRADE.
Evidence status: SUFFICIENT / INSUFFICIENT / INVALID / STALE.
Risk permission: ALLOW / BLOCK.
Human authorization: PENDING / APPROVED / REJECTED / EXPIRED / REVOKED / CONSUMED.
Execution status: NOT_SUBMITTED / SUBMITTING / UNKNOWN / ACKNOWLEDGED / PARTIALLY_FILLED / FILLED / CANCEL_PENDING / CANCELLED / REJECTED / EXPIRED.

Map existing APPROVE/REJECT/INSUFFICIENT_EVIDENCE snapshots compatibly; never rewrite old history to pretend it used the new semantics. WAIT requires an explicit re-evaluation condition/time and deadline. NO_TRADE is terminal for that version/window.

## Proposed APIs
POST /webhooks/telegram — authenticated intake.
GET /signals/:id — source versions and status.
GET /signals/:id/validation — preserve existing audit API.
GET /signals/:id/evidence — timestamped evidence.
POST /approvals/:id/action — authenticated bounded action; Telegram callback maps to same service.
GET /orders, /positions, /risk/status, /provider-scorecards.
POST /controls/entries/pause and /controls/entries/resume — owner auth, audit and separate authorization.
GET /health/live and /health/ready — no secrets or sensitive configuration.

## Migration acceptance
Forward migration on disposable DB; constraint tests; upgrade existing fixture DB; backup/rollback plan for irreversible data changes; no destructive down migration in production without review. Restrict application roles from editing historical approval/audit snapshots; append amendments. Hashes are tamper evidence, not proof of immutability against a privileged DB administrator.
