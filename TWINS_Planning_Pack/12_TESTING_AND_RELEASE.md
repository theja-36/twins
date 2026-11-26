# Testing strategy and release gates
## Test matrix
| Layer | Mandatory scenarios | Observable pass condition |
|---|---|---|
| parser/contracts | formats, missing year, CE/PE, Unicode, edited signals, expiry/lot change | exact master match or explicit unresolved; never guessed |
| API | missing/wrong secret, malformed/oversized body, wrong owner, rate limit | rejected without queue/order side effects |
| data | stale/future times, crossed spread, missing bars, reconnect gap | deterministic missing/stale flags and required-input entry block |
| decisions | empty factors, NaN, all evidence missing, wrong direction | no unsupported APPROVE_CANDIDATE; explicit reason |
| risk | daily limit, pending reservations, external positions, zero lots | parallel jobs cannot overspend configured limits |
| approvals | replay, wrong actor/chat/account, expired nonce, signal edit | no unauthorized/duplicate consumption |
| execution | accepted order then timeout, partial fill, late fill on cancel, SL reject | UNKNOWN reconciled; no blind duplicate or accidental reverse position |
| resilience | Redis loss, DB outage, worker kill, feed outage, broker session expiry | durable recovery; entries fail closed; protective response documented |
| research | same-bar target/SL, leakage, cost shock, incomplete contracts | ambiguity disclosed; no optimistic fill defaults |
| AI | injected source instructions, fake evidence IDs, malformed JSON, cost overrun | no write permission; schema reject and bounded fallback |
| deployment | clean build, migrations, restart, backup restore, clock drift | reproducible recovery and auditable results |

## Tooling plan
Use existing Vitest for TypeScript unit/integration work. Add isolated real PostgreSQL/Redis service tests, Fastify request injection, broker contract fixtures, and browser E2E after UI exists. Python research gets separate reproducible tests and cross-language indicator parity fixtures. These are planned tests, not passed tests.

## Load and safety targets
Before each release define measured expected burst, sustained rate and pool/queue budgets from observed intake. Test beyond the agreed operating envelope and check bounded DB pools/memory and durable backlog recovery. No arbitrary “99.9%” promise without measurement and operations design.

## Gate evidence bundle
Commit SHA; environment and dependency versions; actual commands/exit codes; unit/integration/E2E counts; skipped cases with reason; migration status; latency/data-age distributions; incident drill results; outstanding defects; rollback image/config; reviewer/owner signoff.

## Shadow observation
Observe representative market sessions/regimes and failure drills; a proposed minimum such as 20 sessions is a planning floor, not proof of profitability or probability calibration. Extend for missing events/sample coverage. Shadow fills must remain labeled simulated.

## Live release blocker checklist
- [ ] No critical/high unresolved safety defect.
- [ ] Source access, broker account/segment eligibility and current compliance confirmed.
- [ ] Data entitlement and contract coverage demonstrated.
- [ ] Risk and approval race tests pass.
- [ ] Broker order types and protection policy verified for exact segment.
- [ ] Restore drill and restart reconciliation pass.
- [ ] Owner approved explicit live policy, incident procedure and capital limits.
- [ ] Separate live authorization recorded; coding agent cannot self-authorize.

A strategy can be unprofitable despite perfect engineering; engineering tests do not validate an edge. A calibrated probability is not a guarantee for any individual trade.
