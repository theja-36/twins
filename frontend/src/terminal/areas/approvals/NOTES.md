# TRADER · Decisions (terminal) — `ApprovalsArea`

Paths: `/approvals` (tab "Waiting for you"), `/decisions` (tab "History"). Exports `ApprovalsArea({ user, path })`, `PATHS`.
Tab from `path`; a tab click shows it at once and calls `router.replace` with the tab's path. Tabs are filtered with `canView` (an ADMIN gets none: both screens are private to a trading account).
The decision detail `/decisions/[id]` is a separate classic route (`src/app/(shell)/decisions/[id]/page.tsx`, gated by `canViewDetail`); it is kept and every decision links to it.

Files: `ApprovalsArea.tsx` (area), `DecideActions.tsx` (approve / reject / cancel, also used by the Opportunities area), `shared.tsx` (link gates, state badges, validity countdown), `Approvals.test.tsx`.

## Capability map

### Approval Center (`src/components/decisions/ApprovalCenterScreen.tsx`) → "Waiting for you"
| Classic capability | Status | Notes |
|---|---|---|
| PENDING queue from `useDecisionHistory({ state: "PENDING" })` | EQUIVALENT | Same hook and query key; tab count from the same read. |
| Count awaiting, next to expire, "what approval does" strip | EQUIVALENT | `Metrics` with sources. |
| Row: created (link to `/decisions/[id]`), headline, state, verdict, valid until, action, candidate link | EQUIVALENT | Valid until adds a live "time left / Validity passed" badge (display only). Candidate link shown only when `canViewDetail(/opportunities)`. |
| Approve / reject behind a confirmation, result note ("Done." / "Not done.") | EQUIVALENT | `DecideActions` (see Writes). `center-note` kept. |
| "What approving does" checklist + banner, "Where approval sits" steps | EQUIVALENT | Panels with the classic wording. |
| Link to Decision history | EQUIVALENT | Now the History tab. |
| HomeTabs (classic Home tab strip) | NOT CARRIED | Replaced by the terminal navigation (the area is one nav item). |
| Permission/denied note | EQUIVALENT | `Async` → `PermissionState` on 403. |

### Decision History (`src/components/decisions/DecisionsScreen.tsx`) → "History"
| Classic capability | Status | Notes |
|---|---|---|
| Latest decisions (max 200, newest first, no paging) via `useDecisionHistory` | EQUIVALENT | Same hook; the limit note and "limit reached" warning kept. |
| State filter as the API's `?state=` (URL, `router.replace`), Clear filters | EQUIVALENT | Same URL handling (`usePathname`/`useSearchParams`). |
| Text filter over loaded rows only | EQUIVALENT | Same fields (outcome + headline), same 40-char limit and explanation. |
| Counts by workflow state | EQUIVALENT | `Metrics`, one per state. |
| Table: created (link), state, outcome, headline, valid until, invalidated | EQUIVALENT | Row also opens a read-only summary drawer with "Open full decision". |
| Candidate link per row | PARTIAL | Moved into the row drawer ("Open candidate"), shown only when `canViewDetail(/opportunities)`. |
| Timeline by day (newest 40; supersedes link) | EQUIVALENT | Grouped by the IST day; the "supersedes" link is in the row drawer. |
| "Verdict is not approval" rail, read-only banner, outcome note, link to Insights | EQUIVALENT | Callout; Insights link only when `canView(/insights)`. |

### Decision detail (`/decisions/[id]`)
KEPT AS-IS (classic route). It holds the full explanation, size, stop check, TWINS plan, timeline, comparables, linked paper activity, and the paper-order request (market, limit and stop entry: `ExecutionPanel`). Not rebuilt here.

## Hooks (read)
`useDecisionHistory` (`@/api/strategyHooks`). No other read.

## Writes
Only `useApprovalAction` (`@/api/approvalHooks`), exactly as the classic `DecisionActions`:
- approve → `POST /api/session/decisions/:id/approve`, body `{ idempotencyKey }` (+ `reason` only if typed);
- reject → same with `{ idempotencyKey, reason }` (reason required, 5–300, trimmed);
- cancel → `POST …/cancel`, body `{ reason }` (no key);
- one key per dialog opening (`newIdempotencyKey`), reused on retry; an in-flight guard (one request on double click); buttons follow the reported state (QUALIFIED PENDING: approve+reject; other PENDING: reject; APPROVED: cancel; invalidated: none);
- refusals via `refusalCopy` (EXPIRED, NOT_PENDING, REVALIDATION_FAILED…); dialog wording is the classic wording.
Expiry: the countdown is information; when the validity has passed by the device clock the approve dialog warns, but the request is still the classic one and the server decides (as in classic). Nothing new is sent.

## Tests (`Approvals.test.tsx`, jsdom, fetch double, fixtures parsed by `DecisionListRelay`)
Tabs from paths and `router.replace`; ADMIN gets no tab; empty queue; error with retry; queue rows, verdict and links; approve (keyed body only, no order claimed); reject (reason gate, trimmed reason + key); expired decision (badge, dialog warning, server EXPIRED refusal, nothing claimed); conflict retry reuses the key; cancel (reason only, no key) and invalidated (no action); history list/links/state filter URL/text filter/drawer/timeline; empty history and empty filter.
