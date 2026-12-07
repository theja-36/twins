# R3 Operations Centre (R3-G)

**Where:** the existing frontend; no separate app. Screen 28, `/admin/operations`, administrators only (`frontend/src/nav/registry.ts`, `frontend/src/components/ops/OperationsCentreScreen.tsx`).

## 1. Sections

The thirteen sections are tabs: an accessible tablist with arrow keys, Home / End, and one tab stop. Each section is fetched only while open and has its own Refresh button; nothing polls.

| # | Section | Content | API |
|---|---|---|---|
| 1 | Overview | nine tiles (API, DB, Redis, workers, queues, scheduler, uncertain spend, alerts, backups) with their states; overall = the worst | `/admin/operations/overview` |
| 2 | API | uptime, requests, 5xx rate, p50 / p95 / p99, 401 / 403, 429, limiter degradations, requests by route template | `…/api` |
| 3 | Database | per pool (runtime / auth / platform): state, connections, acquire and query p95, slow queries, failures by kind / SQLSTATE class, own sessions and lock waits; deadlocks | `…/database` |
| 4 | Redis | per client: state, ping, connection events; memory or UNAVAILABLE; limiter | `…/redis` |
| 5 | Queues & workers | processes from their own heartbeat (verdict, reasons, beat age, database role, job and loop progress, worst event-loop block); queues judged by consumer progress | `…/workers` |
| 6 | Scheduler | heartbeat, time zone, holidays configured; per schedule: state, policy, last run, next expected, missed (unrecorded / open) | `…/scheduler` |
| 7 | Providers | integration states counted per provider (authentication, connectivity, ingestion kept separate); timeouts and errors this month | `…/providers` |
| 8 | AI & Apify usage | committed, actual, estimated (never shown as actual), uncertain, reserved; uncertain and reconciled spend by category; the cost classes explained | `…/budgets` |
| 9 | Uncertain reservations | the worklist (pseudonymous owners) and the **Reconcile…** dialog | `…/reservations`, `POST …/reservations/reconcile` |
| 10 | Alerts | alerts with severity, state, occurrences and external delivery state; the rule catalogue | `…/alerts` |
| 11 | Job history | scheduled runs, newest first: outcome, catch-up marker, duration, code, instance | `…/scheduler` |
| 12 | Recovery & reconciliation | backup and DR evidence; the reconciliation ledger | `…/backups`, `…/reconciliations` |
| 13 | Audit | operations audit events (alerts and reconciliations; codes only) | `…/audit` |

## 2. States

Every region resolves through the existing `deriveState` and `DataRegion`: LOADING, EMPTY, ERROR, DENIED, UNAVAILABLE, STALE, PARTIAL, READY. An explicit `OpsStateBadge` adds the health classes.

| Required state | How it appears | Test |
|---|---|---|
| loading | skeleton (`role=status`) | unit |
| empty | "No … yet" with a specific hint (e.g. "Nothing is uncertain") | unit |
| healthy | HEALTHY badge | unit |
| degraded | DEGRADED badge and the reasons (e.g. `LOOP_STALLED:management`) | unit |
| failed | FAILED badge | unit |
| unknown | UNKNOWN badge; e.g. "No scheduler heartbeat has been recorded … UNKNOWN, not healthy" | unit |
| unavailable | UNAVAILABLE badge or the DataRegion message "could not be read right now; nothing is assumed healthy" | unit (503) |
| permission denied | "Not available to you — Only an administrator may view the Operations Centre" (403); a trader is never offered the screen | unit + e2e |
| stale | STALE banner with the last data kept after a failed refresh | unit |

## 3. Design system and layout

- **Design system:** existing primitives only (`PageHead`, `Section`, `DataTable` with `hideOnMobile`, `Banner`, `Dialog` on the native `<dialog>`, `Button`), existing badge tones and tokens.
- **New CSS (16 lines, tokens only):** tabs, tiles, key/value facts, form fields. The tab strip scrolls within itself on narrow screens; the page never scrolls sideways.
- **Lint compliance:** no `Math.*` (the frontend lint forbids arithmetic helpers) and no non-null assertions; display formatting uses `toFixed` only.

## 4. Responsive and accessibility (Playwright, `frontend/e2e/operations.spec.ts`)

**Widths and themes:** 1440, 1280, 1024, 820, 390 and 320 px, in the dark and light themes. Each run:
- loads the overview, Queues & workers, Uncertain reservations and the open reconcile dialog;
- asserts **no horizontal page scroll**;
- runs axe (wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa, including colour contrast) with **zero violations**.

**Result:** 12 / 12 runs pass.

The first run reported contrast violations. They were measured mid fade-in animation: they disappeared with reduced motion and the app's theme setter, exactly as the existing responsive suite runs. No colour was changed.

## 5. BFF

- **Relay schemas:** 13 strict response schemas (`frontend/src/bff/schemas.ops.ts`); undeclared fields are stripped. Each one is proved against the **REAL** API output by `tests/integration/api-contracts/r3OpsShapes.test.ts`, 14 / 14.
- **Fixtures:** the same real output, captured, is the fixture for unit tests and the stub backend (`frontend/e2e/fixtures/ops.sample.json`; test-only variants are marked).
- **Write:** one write, `admin.operations.reconcile`, in `WRITE_ROUTE_IDS`, with a strict body schema and a response schema. CSRF and same-origin checks are those of every write.
- **Catalogue:** 14 entries (13 reads, 1 write). `catalogueParity` now includes `registerOpsRoutes` in the live table. `/metrics` is listed as a never-from-browser platform route.

## 6. The older "Workers & Queues" screen

It stays: BullMQ counts and connected workers. Its text claimed "the platform keeps no heartbeat"; that is no longer true, so it was corrected to point to the Operations Centre for progress-based health. The backend docstring in `adminObservability.ts` was corrected the same way.
