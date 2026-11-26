# Stage 09.6: Alerts & Notifications and administrator observability

Implemented and locally tested. Not committed, not hosted-CI verified, not staged. All views are read-only (GET only, session token only); the Approval Center stays read-only and nothing here can write.

| Screen | Route | Backend route (new unless noted) | Basis |
|---|---|---|---|
| Alerts (trader) | `/alerts` | existing `/approvals`, `/risk/controls`, `/execution/orders`, `/execution/positions` | **derived in the browser** from the trader's own records; no per-user notification route exists |
| Alerts & Notifications (admin) | `/admin/alerts` | `GET /admin/notifications` (wraps the existing platform feed `collectNotifications`) | audited system events; not the Telegram alert history |
| Workers & Queues | `/admin/observability` | `GET /admin/observability` | BullMQ counts, **connected workers** per queue, newest job times |
| Audit Trail | `/admin/audit?limit=` | `GET /admin/audit` | newest `audit_events` rows without payloads (type, entity, actor, chain index, 12-char hash prefix) |
| Data Sources | `/admin/data-sources` | `GET /admin/data-sources` | newest Telegram message, intake outbox backlog, newest opportunity scans; server-computed ages |

All four admin routes require an ADMIN session (403 for a trader, 401 without a session) and validate `limit` (whole number 1 to 200). Each reader is bounded and reports an unreadable section as unavailable, never as zero.

## Honest gaps (documented, not faked)
- No per-user notification inbox and no server-side read/unread state: trader alerts are derived; read state is one timestamp per user kept in this browser (`twins-alerts-seen:<userId>`), never a token or content.
- No worker or scheduler heartbeat: worker health is "workers connected to the queue"; scheduler health is "newest job on the queues it feeds"; the screens say so.
- No search or filter on the audit route, no payloads, and no chain verification in the browser (operator audit tool).
- No health route for market-data providers; no freshness thresholds, so no source is labelled fresh or stale.
- Delivered Telegram alert history is not stored in the database.
- `approval`, `paper_trade` and `circuit_breaker` platform events have no destination screen for an administrator (private screens), so they carry no link.

## Verification (this milestone)
Backend: `adminObservability.test.ts` (9 tests, real PostgreSQL and real Redis including a real BullMQ worker connecting and disconnecting, an unreachable Redis, payload exclusion, authorization and limit validation). Frontend: relay tests, `AlertList` tests (unread, mark-all-read, per-user marker, filter, no-storage fallback, axe), registry/allow-list updates; E2E `alerts-observability.spec.ts` and the accessibility matrix (axe, overflow, both themes, four viewports down to 320 px) for every new screen. Screenshots: `docs/frontend/stage09-6/`.
