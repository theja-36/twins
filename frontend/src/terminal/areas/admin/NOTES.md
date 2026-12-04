# ADMIN · Command Centre (terminal) — notes

Export: `CommandCentre({ user, path })` in `CommandCentre.tsx`; `PATHS = ["/admin/operations", "/admin/system", "/admin/observability", "/admin/alerts", "/alerts"]`
(`/alerts` only for an ADMIN; `screens.tsx` maps a TRADER's `/alerts` to Account & Risk). The `PATHS` export is informational: `screens.tsx` keeps its own `COMMAND` list (not in
`AREA_PATHS`), so `screens.test.ts` is unaffected.

Tab from path: `/admin/operations` and `/admin/system` → **Overview**; `/admin/observability` → **Workers & queues**; `/admin/alerts` → **Alerts** (Platform events);
an ADMIN's `/alerts` → **Alerts** (Operational alerts). A later `path` change re-selects the tab.

Tabs: Overview · Alerts · Services · Workers & queues · Scheduler · Integrations · Telegram capture · AI & Apify spend · Canary & backups · Operational audit.
Files: `OverviewTab.tsx`, `AlertsTab.tsx`, `ServicesTab.tsx`, `WorkersTab.tsx`, `SchedulerTab.tsx`, `IntegrationsTab.tsx` (Integrations + Telegram capture), `SpendTab.tsx`,
`RecoveryTab.tsx`, `AuditTab.tsx`, `parts.tsx` (state badge, display formatters, a panel with freshness + refresh), `commandcentre.css` (`cc-` classes under `.ds`; no inline `style`),
`CommandCentre.test.tsx`.

**Financial risk policy impact: NO CHANGE.** No endpoint, no new hook, no direct `fetch`, no request body. The page is read-only: it never changes a safety control, a queue, a
schedule or a budget. The Operations Centre's only write (reconciling an uncertain AI / Apify reservation) is carried by AI Agents → Spend & monitoring
(`src/terminal/areas/agents/SpendTab.tsx`, same `useReconcile` body, asserted there with `ReconcileBody.parse`); this area links to it and does not duplicate it.
The only state this page writes is the platform-events "read" marker in this browser (`twins-alerts-seen:admin:<user id>` via `@/lib/seenMarker`), exactly the classic
`AdminAlertsScreen`/`AlertList` behaviour and key, so the classic and terminal screens share it.

## Hooks
`useOpsOverview`, `useOpsApi`, `useOpsDatabase`, `useOpsRedis`, `useOpsWorkers`, `useOpsScheduler`, `useOpsProviders`, `useOpsCapture`, `useOpsBudgets`, `useOpsReservations`,
`useOpsAlerts`, `useOpsCanary`, `useOpsBackups`, `useOpsAudit` (`@/api/opsHooks`); `useAdminSystem`, `useAdminObservability`, `useAdminNotifications(100)` (`@/api/adminHooks`);
`useAccountRequests` (`@/api/hooks`); `useAdminNewsApprovals` (`@/api/newsHooks`). Each tab mounts (and so fetches) only while open. "Refresh all" invalidates the `ops`,
`admin-system`, `admin-observability`, `admin-notifications`, `admin-account-requests` and `admin-news-approvals` keys; every panel also has its own refresh button.

## Capabilities

### Operations Centre (classic `src/components/ops/OperationsCentreScreen.tsx`)
| Classic capability | Status | Where / note |
|---|---|---|
| Overview tiles with state; overall = worst; "UNKNOWN is not fine" note; tile opens its section | EQUIVALENT | Overview → Platform status table; a row opens its tab |
| Host-disk tile (free space cut, not rounded; unreadable = UNKNOWN) | EQUIVALENT | Same `hostDiskText`; `data-testid="host-disk"` |
| API: uptime, requests, 5xx, p50/p95/p99, 401/403/429, limiter degraded, routes table, note, empty when no request | EQUIVALENT | Services → API |
| Database: pools (role, state, connections, acquire/query p95, slow, failures, own sessions/lock waits), deadlocks, rollbacks, threshold | EQUIVALENT | Services → Database |
| Redis: clients (configured, state, ping, events), memory, max memory, eviction, limiter | EQUIVALENT | Services → Redis |
| Processes: health + reasons, last beat, DB role, jobs per queue, loops, worst event-loop block | EQUIVALENT | Workers & queues; jobs/loops/event-loop/version/notes moved to a row drawer |
| Earlier instances (D-1) folded, outside the health | EQUIVALENT | Same `<details data-testid="ops-previous-instances">` |
| Queues judged by consumer progress (waiting, active, failed, oldest waiting, consumers, reasons) | EQUIVALENT | Workers & queues |
| Scheduler heartbeat; no heartbeat = UNKNOWN banner; unreadable = UNAVAILABLE; schedules with policy, last run, next expected, missed | EQUIVALENT | Scheduler |
| Job history (last 100 runs, outcome, catch-up, duration, code, instance) | EQUIVALENT | Scheduler → Job history |
| Providers: integrations by auth / connectivity / ingestion; unavailable banner; timeouts and errors this month | EQUIVALENT | Integrations (+ link to /integrations for configuration) |
| Telegram capture coverage: policy sentence, channels, delay, runs of ids not stored, method blind spots, types per channel, review list, notes, message-labels link, empty | EQUIVALENT | Telegram capture (own tab); same test ids |
| AI & Apify usage figures, uncertain summary, class definitions | EQUIVALENT | AI & Apify spend |
| Uncertain reservations list (owner = 12-hex pseudonym) | EQUIVALENT | AI & Apify spend (read-only) |
| Reconcile an uncertain reservation (evidence, reason, typed RECONCILE, idempotency key) | EQUIVALENT (relocated) | AI Agents → Spend & monitoring; linked, not duplicated |
| Reconciliation ledger | EQUIVALENT (relocated) | AI Agents → Spend & monitoring; linked |
| Alerts table, rules (cooldown, resolution), external delivery state + explanation | EQUIVALENT | Alerts → Operational alerts (open / all filter, drawer with the rule) |
| End-to-end canary: result, finished, age, duration, isolated DB, latency budget, failure, stages, recent runs, caveats, stale rule | EQUIVALENT | Canary & backups |
| Backup evidence (local, integrity, encryption, off-host, restore rehearsal cross-host, audit chain), note, status dir | EQUIVALENT | Canary & backups |
| Operations audit events with actor pseudonym and metadata | EQUIVALENT | Operational audit (+ event-type filter, link to /admin/audit) |
| Per-section Refresh + loaded-at | EQUIVALENT | Panel refresh icon + `Freshness` |
| 403 / 503 explained, never rendered as data | EQUIVALENT | `Async` → permission / error with retry |
| Tablist keys Home / End | PARTIAL | The shared ds `Tabs` supports ←/→ only (shared component, integrator's file) |
| Failed refresh keeps the last data under a STALE banner | PARTIAL | The shared ds `Async` shows the error (with retry) instead of the cached data; `Freshness` still shows the age. Integrator's file |

### Platform overview (classic `src/components/admin/AdminSystemScreen.tsx`)
| Classic capability | Status | Where / note |
|---|---|---|
| "Needs your attention": account requests waiting, source/Actor approvals waiting, open alerts (critical count), dead letters; unreadable source says so | EQUIVALENT | Overview → Needs your attention (`Metric` with source; "Could not be read" / "Loading") |
| API status badge, service, uptime | EQUIVALENT | Overview → Safety posture and dependencies |
| Safety posture: trading (paper only), intake, kill switch; unreadable runtime = fail-closed banner | EQUIVALENT | Same panel |
| Dependencies: database / Redis check text (Up (n ms) / Down (code) / Not checked) | EQUIVALENT | Same panel |
| Telegram intake outbox counts; dead letter → operator tool hint | EQUIVALENT | Same panel |
| Outbox split bar (visual) | NOT CARRIED | The four counts are shown as numbers; the bar was decorative and is a classic-only component |
| Last successful backup / audit verification + "not reported" meaning | EQUIVALENT | Overview → Backups and restore proof |
| Administration shortcuts (registry title + purpose) | EQUIVALENT | Overview → Administration; `/admin/operations` and `/admin/alerts` are this page, so the list shows Traders, Distribution, AI Agents, Audit, Data sources, Integrations |
| Hard-coded "Not available" list (worker/scheduler health, queue depth, audit trail, data-source health "unavailable") | FIXED | Inventory defect (AdminSystemScreen.tsx:121): all four exist and are now tabs or links here; only the true sentence (safety controls change through the owner tool) remains |

### Workers & Queues (classic `src/components/admin/AdminObservabilityScreen.tsx`)
| Classic capability | Status | Where / note |
|---|---|---|
| Queues readable / without a worker / with failed jobs | EQUIVALENT | Workers & queues → Queue system `Metrics` |
| Per queue: role, workers connected, active, waiting, delayed, failed, completed, newest job, newest failure | EQUIVALENT | Same table |
| Partially unreadable (named) / wholly unreachable | EQUIVALENT | Callouts |
| Queue review panel and "waiting jobs and no worker" warning | EQUIVALENT | Figures are table columns; the warning is a callout per affected queue |
| "Not available" (per-job payloads; retry/remove/pause are operator tools) | EQUIVALENT | Note under the table |

### Alerts & Notifications (classic `src/components/admin/AdminAlertsScreen.tsx` + `AlertList`)
| Classic capability | Status | Where / note |
|---|---|---|
| Platform events newest first; severity filter with counts; search; detail; link where the admin has a screen | EQUIVALENT | Alerts → Platform events (drawer; `safety_control` → /admin/system, `intake` → /admin/observability) |
| Unread count; "Mark all as read" kept in this browser | EQUIVALENT | Same key `twins-alerts-seen:admin:<id>`; tested; sends no request |
| Sources: all read / which could not be read (partial) | EQUIVALENT | Callout / "Every audited source was read." |
| Relay note; "read state per browser" | EQUIVALENT | Shown above the list |
| Static "Not available" list ("delivered Telegram alert history not stored", "no live push") | NOT CARRIED | The inventory marks this static list as stale; only the true read-state sentence is kept |
| Overlap between Ops Centre alerts, Platform overview alerts and this screen (inventory) | FIXED | One Alerts tab, two labelled sources that are never merged |

### Alerts (`/alerts`) for an ADMIN (classic `src/components/alerts/AlertsScreen.tsx`)
| Classic capability | Status | Where / note |
|---|---|---|
| Alerts derived from the user's own decisions, controls, paper orders and positions; server read marker | NOT CARRIED (for ADMIN) | Those routes are PRIVATE trader data, which an administrator does not hold, so the classic screen had nothing to show an ADMIN. An ADMIN's `/alerts` opens the platform alerts here; a TRADER's `/alerts` is Account & Risk → Alerts (unchanged). |

Counts: 45 rows — 38 EQUIVALENT (2 of them relocated to AI Agents and linked), 2 FIXED (inventory defects), 2 PARTIAL (both caused by the shared ds `Tabs` / `Async`), 3 NOT CARRIED (decorative bar, a stale static list, trader-private alerts an ADMIN never had).

## Writes
| Write | Request | Status |
|---|---|---|
| Reconcile uncertain reservation | `POST /api/session/admin/operations/reservations/reconcile` | Not sent from this area (AI Agents carries it, identical body) |
| Platform events "Mark all as read" | none (localStorage, classic key) | EQUIVALENT |

## Tests
`CommandCentre.test.tsx` (jsdom; `fetch` stubbed; operations responses are the REAL captured outputs in `e2e/fixtures/ops.sample.json` parsed by `OPS_RELAY_SCHEMAS`, as in
`ops.test.tsx`; admin reads are synthetic and parsed by `ADMIN_RELAY_SCHEMAS`, `TRADER_RELAY_SCHEMAS["admin.accountRequests.list"]`, `NEWS_RELAY_SCHEMAS["admin.newsApprovals.list"]`):
paths → tabs; attention counts, platform status, posture, the removed contradiction; host-disk; 403, 500 with retry, fail-closed runtime; every section from real output (services,
workers + drawer + earlier instances + degraded reasons + queue board, scheduler + no heartbeat, integrations, capture incl. empty, spend incl. empty and no reconcile control,
canary incl. NEVER_RUN, backups, audit filter); operational alerts filter + drawer; platform events filter, search, mark-as-read key and no request; unreadable source + empty.
