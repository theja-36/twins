# Detail pages (terminal): `/decisions/[id]` and `/opportunities/[id]` — notes

Financial risk policy impact: **NO CHANGE**. No new endpoint, no new hook, no direct `fetch`, no changed request body. Paper only, labelled on both pages.

## Wiring
`src/app/(shell)/decisions/[id]/page.tsx` and `src/app/(shell)/opportunities/[id]/page.tsx` keep every existing server check exactly as it was (UUID check → 404, session → `/login?expired=1`,
`findScreen` → 404, `canViewDetail` → `BlockedPanel`). Only after those checks, when `parseUiMode(cookie twins_ui) === "terminal"`, they render the terminal component; otherwise the
classic component, unchanged. Nothing of the classic pages was edited.

## Files
| File | Purpose |
|---|---|
| `DecisionDetail.tsx` | `DecisionDetail({ id, role })`: header, trade, progress, explanation, record tabs, the decision rail |
| `DecisionExecution.tsx` | The paper-order request (terminal version of the classic `ExecutionPanel`) |
| `DecisionRecords.tsx` | Progress (FE-07), TWINS plan, comparables, linked paper activity, provenance (read-only) |
| `OpportunityDetail.tsx` | `OpportunityDetail({ id, role })`: header, role-gated links (FE-05), the Opportunities drawer content as a page |
| `detail.css` | `dt-` classes under `.tw-ds`; no inline `style` |
| `DecisionDetail.test.tsx`, `OpportunityDetail.test.tsx` | jsdom, stubbed fetch; every GET body parsed by the strict relay schema |

Reused: `../approvals/DecideActions` (approve / reject / cancel), `../approvals/shared` (`mayOpen`, `mayOpenDetail`, `StateBadge`, `VerdictBadge`), `../opportunities/CandidateDrawer`
(`CandidateBody`: the drawer's content; the only change to that file is one added `export { Body as CandidateBody }` line), `../opportunities/shared` (`iso`), `../opportunities/opportunities.css`.

## Hooks
Reads: `useDecisionDetail`, `useDecisionComparables` (`strategyHooks`); `useDecisionOrders`, `usePaperPositions({ decisionId })` (`controlHooks`); `useCandidate`, `useResearchPackage`,
`useDecisions(200)` (`hooks`); `useExecutionPreview` (`executionHooks`).
Writes: `useApprovalAction` (`approvalHooks`, through `DecideActions`) and `useExecuteRequest` (`executionHooks`, through `DecisionExecution`). The opportunity page writes nothing.

## Writes (identical to classic; proven in `DecisionDetail.test.tsx` by running the CLASSIC component and the terminal one through the same steps and comparing URL and raw body, key normalised)
| Write | Route (via hook) | Body | Validation / safety, as classic |
|---|---|---|---|
| Approve | POST /decisions/:id/approve | `{ idempotencyKey }` (+ `reason` if typed) | confirmation "Approve this decision?" + classic body text; key minted per dialog opening, reused on retry; in-flight guard |
| Reject | POST /decisions/:id/reject | `{ idempotencyKey, reason }` (trimmed) | reason 5–300 chars; confirm disabled otherwise |
| Cancel approval | POST /decisions/:id/cancel | `{ reason }` (no key, `approvalBody`) | reason 5–300 chars |
| Paper order, market | POST /decisions/:id/execute | `{ idempotencyKey }` | confirmation "Request this paper order?"; preview is information only |
| Paper order, limit | same | `{ idempotencyKey, limitPrice }` | classic `PRICE` pattern |
| Paper order, stop | same | `{ idempotencyKey, limitPrice, stopPrice }` (the hook's field order) | trigger and limit both required, > 0, `PRICE` pattern; buy limit ≥ trigger, sell limit ≤ trigger; classic refusal hints (`stop_entry_needs_limit`, `stop_trigger_not_yet_reached`, `stop_entry_within_plan`) and result wording (`doneCopy`) |
Refusals use `refusalCopy` (EXPIRED, risk re-check, RISK_BLOCKED reasons); nothing claims success on a refusal. Double click → one request; retry → same key (both tested).

## Capabilities — `/decisions/[id]` (classic `src/components/decisions/DecisionDetail.tsx`, `DecisionActions.tsx`, `ExecutionPanel.tsx`)
| Classic capability | Status | Notes |
|---|---|---|
| Header: title, workflow state, outcome (verdict, "not an approval"), data source, valid until, created | EQUIVALENT | ds badges; FIXTURE shown as "Contains test data"; paper mode pill |
| Link "← Decision history" | FIXED | shown only when the role may open `/decisions` (`canView`); else `/approvals`; else none |
| Link "Candidate detail" | EQUIVALENT | gated with `canViewDetail` on `/opportunities` |
| Link "Research workspace" only when provenance links the same candidate's package | EQUIVALENT | same `linkedResearch` rule; also gated with `canViewDetail` on `/research` |
| 404 "does not exist, or it is not yours" / 403 "not available to you" / error with Try again | EQUIVALENT | stale refresh keeps the last data under a callout |
| FIXTURE banner, INVALIDATED banner | EQUIVALENT | callouts |
| The trade (identity, setup, source, valid until, from the candidate; "not available" if unreadable) | EQUIVALENT | |
| Entry / stop / targets visual (`TradeLevels` chart) | PARTIAL | levels shown as key-value text (classic chart is a `@/ui` visual), as in the Opportunities area |
| Size and risk strip (size, max loss at stop, gross exposure, stop-loss check) | EQUIVALENT | `Metric` with `source`; missing → "Not available" + reason |
| Progress ("Where this decision stands") | FIXED (FE-07) | classic ended with a fixed "simulated; outcome link not verified". Steps 4–5 now come from the decision-filtered orders and positions: entry order status, open / closed positions, realised result and exit reason, or "no paper position was opened", or "could not be read" with the error |
| Why this outcome: headline, supporting, contradictory, missing, risk restrictions, size restriction, expiry, what would change it, reassess, invalidated by, reasons and restrictions tables | EQUIVALENT | |
| Timeline tab | EQUIVALENT | sortable by time |
| Paper activity tab: linked orders, linked positions, post-trade outcome | EQUIVALENT (changed loading) | classic read these only after "Load linked paper activity" / "Show the paper outcome"; the terminal reads them with the page because the FE-07 progress needs them (the same two GETs with `decisionId`, latest 200). Classic's separate positions table and outcome table are one table here (status, instrument, quantity, stop-loss, realised, unrealised, exit, closed) |
| Comparables tab, read only when asked | EQUIVALENT | NOT_AVAILABLE reason shown; empty and error states |
| Provenance tab | EQUIVALENT | "Supersedes" link shown only when the role may open a decision; otherwise the id as text |
| Your decision: approve / reject / cancel with confirmations, refusal wording, "No action is available…" | EQUIVALENT | `DecideActions` (same hook, body, key, guard and copy). Button order: reject first, approve last; the dialog also shows the live validity |
| Paper-only note | EQUIVALENT | same text |
| Paper order panel (approved and not invalidated only): preview, price assumption, request state, "Request again (same order)", market / limit / stop entry dialog | EQUIVALENT | `DecisionExecution`, same labels so the e2e locators match |
| Modal behaviour of the dialogs | PARTIAL | ds dialog (`role="dialog"`, `aria-modal`, Escape closes, focus moves in) instead of the native `<dialog>`; no focus trap (same as the approvals area) |
| Stop-loss validation, probability event, signal strength, TWINS plan (levels table, partial exits, continuation, fallback, absent), permitted size | EQUIVALENT | same fields and wording |

Counts: EQUIVALENT 16 · PARTIAL 2 · NOT CARRIED 0 · FIXED 2.

## Capabilities — `/opportunities/[id]` (classic `src/components/desk/OpportunityDetail.tsx`, `EvidenceBalancePanel.tsx`)
| Classic capability | Status | Notes |
|---|---|---|
| Header: instrument title; exchange, side, entry, stop, targets, expires | EQUIVALENT | |
| Origin, lifecycle state and data-source badges | EQUIVALENT | in the content's first row (side, origin, state, data, freshness) |
| Back-link "← All opportunities" | FIXED (FE-05) | first list the role may open (`canView`): ADMIN → `/opportunities`, TRADER → `/signals` ("← Signals"); none rather than a dead link |
| "Research workspace" action | EQUIVALENT | gated with `canViewDetail` on `/research` |
| "Approval Center" (trader) | EQUIVALENT | page-level link, gated with `canView` |
| Per-row "Approval Center" link in the trader's decisions table | PARTIAL | the drawer content's table has no link column; the page-level link goes to the same place |
| Proposal-only note; FIXTURE note | EQUIVALENT | "Contains test data" |
| Plan at a glance: setup, rank, found, expires; instrument / exchange / instrument type / side / entry / stop / targets | EQUIVALENT | strike and expiry are in the instrument label |
| Entry / stop / targets visual (`TradeLevels` chart) | PARTIAL | text, as in the Opportunities area |
| Evidence for and against (balance, levels, correlated instruments), recorded evidence, options and liquidity evidence | EQUIVALENT | |
| Lifecycle table with reasons | EQUIVALENT | |
| Candidate overview (id, state + reason, superseded-by, found, last validated, expires, research attempts) | EQUIVALENT | superseded-by opens the newer candidate's page |
| Research (status, assessment, version, halt reason, stored, note, workspace link) | EQUIVALENT | |
| Source provenance; market context (regime pointer; `/market` link for an administrator only) | EQUIVALENT | |
| Decisions and risk: trader's own decisions matched on candidateId; private-to-traders note for an administrator | EQUIVALENT | an administrator's page requests no decision |
| 404 / 403 (incl. no-licensed-feed note) / error with Try again | EQUIVALENT | |
| "Updated …" freshness | EQUIVALENT | `Freshness` |

Counts: EQUIVALENT 14 · PARTIAL 2 · NOT CARRIED 0 · FIXED 1.

## Tests
`DecisionDetail.test.tsx` (18): render; 404 / 403 / 500; links per role; tabs (paper activity URLs carry `decisionId`, comparables only when asked); FE-07 closed / open / none / failed read;
approve / reject / cancel bodies identical to classic; refusal with key reuse; execute market / limit / stop bodies identical to classic; stop validation (buy and sell); refusal hint with key reuse; double click.
`OpportunityDetail.test.tsx` (7): render with no write; trader decisions; superseded navigation; 404 / 403 / 500; back-link per role; every trader link passes `canView` / `canViewDetail`.
