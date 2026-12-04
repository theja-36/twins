# Trading area (TRADER) — `TradingArea({ user, path })`, `PATHS = ["/paper", "/portfolio"]`

Tabs: **Orders & fills** (`/paper`, classic `src/components/control/PaperTradingScreen.tsx` + `ManagePositionPanel.tsx`) and **Portfolio** (`/portfolio`, classic `PortfolioScreen.tsx`).
Tab from `path`; a change calls `router.replace(path)` and keeps `?account=` (the account switcher's parameter). Tabs are filtered with `canView(user.role, findScreen(p))`; an ADMIN gets `PermissionState` and no request is made.
PAPER is labelled in the header, in a callout on each tab and in every dialog. No broker control exists.

## Capability map

| Classic capability | Status | Notes |
|---|---|---|
| Positions list, latest first, `?status=` filter (`#p-status`), cursor paging "Show older positions", legacy "limit of 200 reached" warning, "All … are loaded", account narrowing note | EQUIVALENT | Same hooks (`usePaperPositionPages`), same texts. |
| Orders list with `?status=` filter (`#o-status`), paging, legacy warning | EQUIVALENT | `usePaperOrderPages`. Order type, trigger, limit / "then market" / "none (market)" kept (step 45). |
| Metric strip (open / closed positions, working / filled orders in the loaded rows) | EQUIVALENT | `Metric` with source "loaded rows"; "Not available" until loaded. |
| Position columns: side, instrument, opened/closed, decision link, status + exit reason, quantity of initial, entry, stop (from initial), targets, hold-until (CS-03), management policy (EX-06), realised / unrealised with mark source | EQUIVALENT | `data-testid` `pos-hold-until`, `pos-management` kept. |
| Fills of an order (on request) | EQUIVALENT | Now a `Drawer` titled "Fills"; table caption "Fills"; one request per open. |
| Position events (kind and time only, on request) | EQUIVALENT | `Drawer` "Position events". |
| Manage position: exit all, exit part (decimal check, whole lots validated by server), tighten stop, orders of the decision, show fills/events, closed → no action | EQUIVALENT | `ManagePosition.tsx`. Same mutations (`useExitPosition`, `useMoveStop`), same idempotency handling (fresh key per attempt via `newIdempotencyKey`, reused on retry; in-flight guard → one request per double click), same `DEC` regex, same dialog titles, button names, success and refusal texts (`tradeError`). Inline panel (`data-testid="manage-panel"`, `manage-done`). |
| Cancel an open ENTRY order with a 5–300 character reason | EQUIVALENT | `useCancelOrder`, body `{ reason: trimmed }`, confirm disabled below 5 characters, `cancel-done` status. |
| "Not available here" (targets not editable, exit orders not cancellable, orders/positions linked only through the decision) | EQUIVALENT | Panel text kept. |
| Portfolio metrics (open positions, allocated notional, realised, unrealised with marked count/sources/oldest mark, available capital), unmarked note (`pf-unmarked`) | EQUIVALENT | `usePortfolio`; "not provided" never zero. |
| Holdings (open positions of the account, mark or "no fresh price", unrealised) | EQUIVALENT | `usePaperPositions({ status: "OPEN" })`. |
| Account facts (total / available / unallocated, profile version, NA note, backend notes) | EQUIVALENT | KeyValue. |
| Allocation meters (allocated of total, available of total) | PARTIAL | Shown as text "X of Y" from the same two server strings; no bar (charts only from server data; the bar was a ratio drawn in the browser). |
| Classic page decoration (art, eyebrow, `section[aria-labelledby=pf-h]` ids) | NOT CARRIED | Terminal layout; e2e selectors that use these ids need updating by the integrator. |
| "No trading account: the operator creates it" | CHANGED (truth) | A trader can open their own paper account on Capital & risk (`useOpenPaperAccount`); the empty state links there. |

## Hooks
`useSelectedAccount`, `usePaperPositionPages`, `usePaperOrderPages`, `useOrderFills`, `usePositionEvents`, `usePaperPositions`, `usePortfolio` (controlHooks); `useExitPosition`, `useMoveStop`, `useCancelOrder`, `tradeError` (tradeHooks); `newIdempotencyKey` (approvalHooks).

## Writes (all PAPER, all confirm-gated)
| Write | Route | Body |
|---|---|---|
| Exit all | `POST /api/session/execution/positions/:id/exit` | `{ idempotencyKey }` |
| Exit part | same | `{ idempotencyKey, quantity: "<decimal string>" }` |
| Tighten stop | `POST /api/session/execution/positions/:id/stop` | `{ stopLoss: "<decimal string>" }` |
| Cancel entry order | `POST /api/session/execution/orders/:id/cancel` | `{ reason: "<5-300 chars, trimmed>" }` |

## Tests
`TradingArea.test.tsx` (jsdom, fetch double returning `e2e/fixtures/paper.sample.json` through the strict relay schemas): tab from path + `router.replace`, ADMIN gets nothing and no request, empty, error + Try again, portfolio "not provided", and each write's URL and body equal to `ManagePositionPanel.test.tsx` / `trade-management.spec.ts` (exit all = only `idempotencyKey`; exit part = string quantity, validation, single send on double click, key reused on retry; stop = `{ stopLoss }`; cancel = trimmed reason, ≥5 characters), closed position has no exit.
