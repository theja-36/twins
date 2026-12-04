# TRADER · Opportunities (terminal) — `SignalsArea`

Path: `/signals`. Exports `SignalsArea({ user, path })`, `PATHS`.
Replaces the classic `src/components/signals/SignalsScreen.tsx` (and its `ApprovalInbox.tsx` panel). One tab (no area tabs); the status filter uses `Tabs` with a `TabPanel`.

Files: `SignalsArea.tsx` (area, detail drawer), `Inbox.tsx` (approval inbox panel), `Signals.test.tsx`. Approve / reject / cancel reuse `../approvals/DecideActions.tsx`; link gates and the validity countdown come from `../approvals/shared.tsx`.

## Capability map
| Classic capability | Status | Notes |
|---|---|---|
| Signals sent to the trader (`useSignals(100)`) | EQUIVALENT | Same hook and query. |
| "You receive …" policy note (`useOwnTraderPolicy`) | EQUIVALENT | Same wording and rules. |
| Status tabs with counts (All, Pending, Approved, Rejected, Archived) | EQUIVALENT | Same `inView` rule. |
| Search (underlying, setup, origin, exchange) and order (newest, oldest, expiring first) | EQUIVALENT | Same filter and stable sort. |
| One record at a time with a pager | PARTIAL | Replaced by a sortable table of all signals in the view + a detail drawer (every record still reachable; no pager). |
| Record card: status, side/option tag, exchange, segment, expiry, fixture flag, trade-levels graphic, direction, strike, entry, stop | PARTIAL | All values shown (table + drawer); the classic `TradeLevels` scale graphic is replaced by the "Levels as sent" table (no decorative chart). |
| Review: overview, levels as sent, risk & capital (from `useDecisionDetail`), evidence (from `useResearchWorkspace`), decision & warnings, "your decision" with Learn links | EQUIVALENT | Same hooks, same counts and notes; no derived score. |
| Approve / reject (and cancel when approved) on the signal | EQUIVALENT | `DecideActions`: the classic request, unchanged (see Writes). After a result the signals and inbox are re-read. |
| Links: "Review and decide" / "Open decision" → `/decisions/[id]`; "Research" → `/research/[candidateId]`; Learn lessons; "Check my settings" | EQUIVALENT | Each gated: `canViewDetail` for detail pages (their own server gate), `canView` for `/learn`, `/settings`, `/approvals`. |
| "Review decisions (n)" header action | EQUIVALENT | Shown when something is pending and `/approvals` is viewable. |
| Paper order request (market, limit, stop entry) | EQUIVALENT (by link) | Not on the classic Signals screen either: it lives on the decision detail (`ExecutionPanel`), reached by "Review and decide" / "Open decision". |
| Approval inbox (0086): waiting / all, card size/stop/targets/loss, deliveries, outcome, mark viewed once, acknowledge, approve with second confirmation, reject with reason, full decision link, server refusal text | EQUIVALENT | `Inbox.tsx`, same hooks and bodies; region named "Approval inbox"; test ids kept. |
| Loading / empty / error states | EQUIVALENT | `Async` (403 → permission state); empty points to Settings. |

## Hooks (read)
`useSignals`, `useOwnTraderPolicy` (`@/api/hooks`); `useDecisionDetail` (`@/api/strategyHooks`, per opened signal with a decision); `useResearchWorkspace` (`@/api/researchHooks`, per opened signal); `useInbox` (`@/api/inboxHooks`).

## Writes
- `useApprovalAction` via `DecideActions` — identical to the classic `DecisionActions` (keyed approve body, trimmed reason for reject/cancel, key reused on retry, in-flight guard, `refusalCopy`).
- `useInboxMark` — `POST /api/session/inbox/:id/viewed` once for a DELIVERED item shown; `…/acknowledged` on "Acknowledge" (body `{}`).
- `useInboxAct` — approve `{ fingerprint }` after an explicit "Confirm approval"; reject `{ fingerprint, reason }` (5–300, trimmed).
No new request, field or endpoint. Paper only; nothing here places a broker order or requests a paper order.

## Tests (`Signals.test.tsx`, jsdom, fetch double; signal and inbox fixtures parsed by the strict relay schemas)
List with counts, statuses, paper and test-data labels, policy note; status tab and search filters, no-match message; empty state (Settings link) and error with retry; detail drawer (levels, state, unreadable decision record said, no research, links to `/decisions/[id]`, `/research/[id]`, Learn); approve (keyed body only) and reject (trimmed reason); expired decision (badge, server EXPIRED refusal, nothing claimed); no decision → no approval; inbox: viewed once, delivery wording, approve sends only the fingerprint after confirmation, reject needs a reason, server refusal text, closed item has no action.
