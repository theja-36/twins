# TRADER · Overview (terminal) — notes

Export: `TraderOverview({ user, path })` in `TraderOverview.tsx`; serves `/` for a TRADER (`screens.tsx`; an ADMIN's `/` is redirected to `/admin/system` by the registry landing).
Replaces the classic Home: `src/components/desk/OverviewScreen.tsx` with `HomeTabs.tsx` and `WorkflowStrip.tsx`. Files: `TraderOverview.tsx`, `trader.css` (`tr-` classes under `.ds`;
no inline `style`), `TraderOverview.test.tsx`.

**Financial risk policy impact: NO CHANGE.** Read-only page: no write, no endpoint, no direct `fetch`. Nothing financial is summed or derived in the browser; every figure is a server
value formatted with `@/lib/format` (`formatMoney`, `formatPrice`, `formatQty`, `formatIst`, `signOf` for the gain/loss tone). Paper only, labelled in the header.

## Hooks
`useSelectedAccount` + `usePortfolio(accountId)` (`@/api/controlHooks`), `useApprovals`, `useDecisions(6)`, `useOpenPositions(5)`, `useSignals(100)`, `useCandidate(id)` (`@/api/hooks`),
`useOutcomes({ limit: 25 })` (`@/api/analyticsHooks`) — the classic Home's exact set and arguments.

## Capabilities
| Classic capability | Status | Where / note |
|---|---|---|
| Title, user, PAPER badge, FIXTURE badge when signals contain test data | EQUIVALENT | Page header ("Contains test data") |
| Refresh (portfolio, approvals, decisions, positions, signals, analytics) | EQUIVALENT | Header; also refreshes the candidate |
| Primary action: "Review decisions (n)" or "See signals" | EQUIVALENT | Header |
| HomeTabs row (Overview / Approvals / Activity / Alerts) | EQUIVALENT | "Home sections" links: /approvals (with count), /decisions, /alerts |
| First step when there is no paper account | EQUIVALENT | Links to /capital-risk, where the terminal opens a paper account (classic linked /settings) |
| Five key figures, each linking to its screen | EQUIVALENT | `Metrics` with source; links in each sub (/capital-risk, /performance, /portfolio, /approvals, /signals) |
| "Pending approvals" sub: next headline or instrument · valid until | EQUIVALENT | "Waiting for you" sub (`next-sub`); full date instead of time only |
| Next decision card: underlying, side + option type, exchange, cash/options, expiry, verdict, valid until, headline, Expired / Pending, "Review and decide" → `/decisions/:id`, pager | EQUIVALENT | Waiting for your decision → `home-next-decision`; previous / next buttons with "n of m" |
| Trade levels visual (entry / stop / targets on one scale) | PARTIAL | Shown as Entry, Stop and Targets values; the scale drawing is a classic-only component (`@/ui/trading`) |
| Headline from the decision explanation | EQUIVALENT (honest) | Read only when present; the approvals relay does not declare `explanation`, so the card says "Not provided with the queue" (classic showed "—") |
| "All n in the Approval Center" when more than four wait | EQUIVALENT | Same condition, links /approvals |
| Open positions table (instrument, qty, entry, stop, unrealised; no fresh price = —) | EQUIVALENT | |
| Latest signals (instrument, origin, status, entry) | EQUIVALENT | |
| Capital: total, allocated, available, unallocated; allocated-of-total meter | EQUIVALENT | KeyValue + a native `<meter>` scaled by the two server values (no inline style) |
| P&L: closed-trade results from `useOutcomes` (netPnl and closedAt present), FIXTURE label, "All" → /performance?section=outcomes | EQUIVALENT | "Results of closed trades" as a table (closed, instrument, side, exit, net P&L, final/partial) instead of bars; same server rows and filter |
| Recent activity, each linking to its decision; "Full history" → /decisions | EQUIVALENT | |
| How a trade moves (12 stages, counts only when reported) | EQUIVALENT + FIXED | Classic linked the Signals / Evidence / Claims stages to /opportunities and /market, which a TRADER may not open; stages now link only where `canView(TRADER)` (Signals → /signals) and otherwise show plain text |
| `?account=` selects the paper account | EQUIVALENT | Same `useSelectedAccount`; the selected account's name is shown in Capital when there are several (classic had no selector UI either) |
| Loading / empty / error per region | EQUIVALENT | `Async` per panel (403 → permission state) |
| Inventory note: "Waiting" (approvals) vs signals awaiting a decision are two numbers | KEPT, LABELLED | Each figure names its source ("Approval queue (GET /approvals)", "Signals sent to you") |

Counts: 20 rows — 17 EQUIVALENT (one also FIXED: trader links to admin-only pages), 1 PARTIAL (trade-levels drawing), 1 honest-EQUIVALENT (headline not in the relay), 1 KEPT-LABELLED (two waiting counts from two sources). Nothing NOT CARRIED.

## Writes
None (the classic Home has none).

## Tests
`TraderOverview.test.tsx` (jsdom; `fetch` stubbed; bodies parsed by the BFF's relay schemas: `accounts.list`, `portfolio.get` (captured paper fixture), `approvals.list`,
`decisions.list`, `positions.list` (captured position), `TraderSignalsRelay`, `opportunities.candidate`, `analytics.outcomes` (captured analytics fixture)): key figures and next-decision
card with pager and link; closed-trade table with FIXTURE label and link; no account / empty states; `?account=` selection; error with retry and 403; every rendered link is a page
a TRADER may open (registry `canView` / `canViewDetail`), admin-only stages unlinked; no request other than GETs.
