# Architecture and migration strategy
## ADR-001 — preserve the TypeScript control plane
Proposed: retain npm workspaces, TypeScript, Fastify, Drizzle/PostgreSQL, BullMQ and existing adapters reported by the audit. Do not migrate the entire project to Python/FastAPI. Add an isolated Python research worker only when numerical/research requirements justify it. Avoid two independent risk engines or dual database migration owners.

## Logical topology
```text
Telegram -> Fastify ingress -> PostgreSQL raw event + outbox
                                  |
                            BullMQ transport
                                  |
                     parser / instrument resolver
                                  |
Broker data gateway -> immutable evidence snapshot
                                  |
features / optional Python research -> analysis + optional AI explanation
                                  |
                    deterministic risk evaluator
                                  |
Telegram approval service -> final gateway checks -> broker adapter
                                  |
                    order events / reconciliation
                                  |
                     ledger / monitoring / outcomes
```

## Ownership
| Area | Proposed home | Authority |
|---|---|---|
| ingress/auth/query | apps/api | validate and persist requests |
| async orchestration | services/worker | process idempotent jobs |
| calendar/scheduling | services/scheduler | exchange-aware schedules |
| live feed adapter | adapters/market or dedicated service | timestamped licensed quotes |
| parsing | packages/signals | structured interpretation, never guessed contracts |
| features | packages/market | deterministic feature computation |
| probability research | optional services/research | versioned artifacts, no order credentials |
| intelligence | packages/decision-intelligence | evidence disposition, not execution permission |
| risk | packages/risk | final deterministic entry permission |
| approvals | proposed packages/approvals | bounded human authorization |
| execution | proposed packages/execution + adapters/broker | order lifecycle and broker reconciliation |
| reporting | packages/analytics + apps/web | owner visibility |

Verify each proposed path before creating it. Keep existing public interfaces compatible or migrate explicitly.

## Durability and concurrency
PostgreSQL is the authoritative store. Redis is transport/cache, never the only copy of approvals/orders. Persist intake plus outbox atomically before acknowledging successful acceptance; dispatcher retries enqueue. Consumers use durable uniqueness/inbox records. Assume at-least-once delivery and arbitrary worker restarts, not exactly-once queues.

Serialize account risk reservation and approval consumption using transactions/locks with fencing where needed. A distributed lock alone is insufficient to prove a financial side effect happened once. Record broker submission intent before network I/O. Unknown response transitions to reconciliation, not blind resubmit.

## Boundaries
AI and research services have no broker write credentials. n8n can send secondary notifications, not determine final risk or order submission. Browser never sees broker secrets. One service owns migrations. Private networks isolate DB/Redis; only authenticated APIs and webhook ingress are public.

## Versioning
Carry trace_id, signal_version, snapshot_id, parser_version, feature_version, strategy_version, risk_policy_version and model_version throughout. Retain old snapshots to reproduce decisions; deploy new model artifacts only by explicit promotion.
