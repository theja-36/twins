# Market data and broker integration plan
## Broker selection
Proposed default: Zerodha-targeted adapter first, consistent with prior project direction; keep Dhan as the alternate pending account/access verification. This is a planning choice, not a verified best-broker ranking. Do not build three broker write paths simultaneously.

Kite documentation supports order APIs, portfolio operations and streaming market data; credentials belong on a backend (S03). Dhan documents order management, order/trade books and lookup by correlation ID; writes require static IP whitelisting (S04). Groww publishes an official API documentation entry point, but exact current pricing/entitlements were not established by the retrieved page (S05).

## Procurement and capability matrix
| Input | Required for | Acceptance before enabling dependency |
|---|---|---|
| instrument master | all executable option signals | correct exchange/segment, expiry, strike, CE/PE, lot/tick sizes and update process |
| option bid/ask and depth | live/shadow executable-price assessment | entitlement, contract coverage, reconnect behavior, exchange/receive timestamps |
| underlying intraday bars | trend and regime features | 1m source or supported aggregation, completed-bar cutoff, missing-bar flags |
| historical expired options | defensible historical option probability research | exact contracts, granularity, timestamps, survivorship coverage, legal usage rights |
| OI / option chain | optional options features | field definitions, refresh latency, missing fields and segment coverage |
| IV / Greeks | optional model features | source or documented calculation inputs, convention, rates/dividend assumptions and as_of |
| global indices/futures, FX, crude, yields | contextual features | independent licences, market sessions, time alignment, delay labels |
| news / economic calendar | event risk | source time vs ingestion time, corrections, access and retention rights |

Do not assume one ₹500-class broker subscription supplies historical expired options, all Greeks, global futures and news. Verify each cell with actual account credentials and test fixtures before purchase reliance. No lot size/expiry weekday hardcoding from GitHub examples.

## Data quality policy
For each required feed define max_age, maximum quote skew, maximum ingestion lag, minimum available depth, crossed-book handling, trading session and reconnect recovery. Values require shadow measurement and owner-approved policy; never invent production thresholds. Stale optional global context can be omitted with a warning; stale mandatory executable-price evidence blocks entries.

Yahoo adapter remains research/context-only unless suitability and rights are established. Daily bars are not sufficient for intraday option entry/SL sequencing. An unavailable feed must produce missing evidence, not synthetic confirmation.

## Implementation steps
1. Confirm broker account, API plan, F&O segment permissions and user eligibility.
2. Implement auth/session lifecycle using official documented flow; alert before expiry, never automate around 2FA controls.
3. Import instrument master; test hypothetical example expiry against actual master, not calendar intuition.
4. Build read-only quotes/history/positions/orderbook integration and entitlement report.
5. Record shadow market data; measure VPS-to-broker latency and reconnect gaps.
6. Build broker adapter contract tests for submit/modify/cancel/read and supported order types.
7. Enable write capability only after risk/approval/lifecycle tests, broker rule confirmation and separate live authorization.

## Source access constraint
Establish whether the signal channel allows bot access, authorized forwarding or another permitted integration. A Bot API adapter does not prove arbitrary private channels can be read. Do not bypass channel permissions. Treat edit capture as capability-tested; arbitrary message deletion visibility must not be promised.
