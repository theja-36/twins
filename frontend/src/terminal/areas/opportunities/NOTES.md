# ADMIN · Opportunities (terminal) — notes

Financial risk policy impact: **NO CHANGE**. No new endpoint, no direct `fetch`, no changed request body. Every read and write goes through the existing hooks below.

Entry: `OpportunitiesArea({ user, path })`, `PATHS = ["/opportunities"]` in `OpportunitiesArea.tsx`. A path matching `OPPORTUNITY_DETAIL` (`/opportunities/<uuid>`) also opens the area with that candidate's drawer if the integrator maps it (the classic `/opportunities/[id]` route is not touched).

Files: `OpportunitiesArea.tsx` (header, tabs, candidates), `CandidateDrawer.tsx` (detail + evidence balance), `ScanTab.tsx`, `IdeaTab.tsx`, `ReviewTab.tsx`, `AutoReleaseTab.tsx`, `OptionsTab.tsx`, `shared.tsx`, `opportunities.css` (`.ds .opp-*` only), `Opportunities.test.tsx`.

Tabs: Candidates · Scan now · Admin ideas · Review queue (count = pending) · Auto-release rule · Options context.

## Hooks used
Reads: `useCandidates`, `useCandidate`, `useScans`, `useResearchPackage`, `useDecisions` (trader only, in the drawer) from `@/api/hooks`; `useReviewQueue` (`adminReviewHooks`); `useAutoRelease` (`autoRulesHooks`); `useOptionChain`, `useOptionsAnalytics` (`providerHooks`).
Writes: `useScanNow` (`scanHooks`), `useSubmitAdminIdea` (`adminIdeaHooks`), `useReviewCandidate` (`adminReviewHooks`), `useApproveAutoRelease` (`autoRulesHooks`).

## Writes (bodies identical to classic; asserted in the test)
| Write | Route (via hook) | Body | Confirmation |
|---|---|---|---|
| Scan now | POST /opportunities/scans | `{}` | none (classic had none); button disabled while pending |
| Admin idea | POST /admin/opportunities/ideas | the classic body, built by the same code (`ideaBody`) with the same checks | none (classic had none); browser checks + server refusal in words (`ideaProblemText` imported from classic) |
| Review: approve | POST /admin/opportunities/:id/review | `{ decision: "APPROVED" }` | **added** ConfirmDialog ("A review is final." + the classic safety sentence); classic sent on one click |
| Review: reject | same | `{ decision: "REJECTED", reason }` (trimmed, ≥ 5 chars) | the classic reason step and wording ("Why should it reach no trader?", "Reject for every trader") |
| Auto-release rule | POST /admin/auto-release | `{ enabled, minStrength, note, expectedVersion }` | the classic confirmation checkbox, same wording; same 1-100 / ≥10-char validation; same 409 message |

## Capabilities
| Classic capability | Status | Notes |
|---|---|---|
| **OpportunitiesScreen** candidate list, both origins labelled | EQUIVALENT | DataTable, row opens drawer; added column sort (client-side, of loaded rows) |
| Server-side origin and state filters, quick views | EQUIVALENT | same `useCandidates` parameters (`source`, `state`, `limit=25`, `offset`) |
| Server-side paging (Previous / Next) | EQUIVALENT | |
| Filters kept in the URL (`?source=&state=&page=`) | PARTIAL | kept in component state, not the URL; no screen links to these query strings |
| "Find in this page" text filter (loaded rows only, says so) | EQUIVALENT | same hint and no-match wording |
| Clear filters | EQUIVALENT | |
| Metric strip (on page / ready / researching / Telegram / fixture) | EQUIVALENT | `Metric` with source; counts of loaded rows, as classic |
| Latest scan facts in the header, FIXTURE banner | EQUIVALENT | "Contains test data" callout |
| Empty / error / denied (no licensed feed) states | EQUIVALENT | `FeedAsync` = `Async` + classic `feedDeniedNote` wording |
| Freshness ("Updated …") | EQUIVALENT | `Freshness` from `dataUpdatedAt` |
| **OpportunityDetail** (separate page) | EQUIVALENT as drawer | proposal-only note, FIXTURE note, overview, trade levels, research verdict (status, assessment, version, halt reason, stored, note), provenance, market-context pointer, lifecycle (with reasons), decisions (trader) / private-to-traders note (admin), links to research workspace, full page, Approval Center (trader) |
| TradeLevels visual (entry/stop/targets chart) | PARTIAL | levels shown as key-value text; the classic chart is a `@/ui` visual |
| Superseded-by link | EQUIVALENT | opens the newer candidate in the drawer |
| 404 "No opportunity with this id exists, or you cannot see it." | EQUIVALENT | |
| **EvidenceBalancePanel** (supporting, contradicting, neutral, missing, levels kept, correlated) | EQUIVALENT | same parsing, same wording; says so when absent instead of rendering nothing |
| Recorded evidence / options-liquidity evidence split | EQUIVALENT | same regex split, items as key-value |
| **ScanNowPanel** button, result, error wording | EQUIVALENT | `scanNowError` imported from classic |
| Latest scan read-back (by hand / scheduled, count, failure reason) | EQUIVALENT | |
| Why instruments were passed over (skip reasons + recorded figures) | EQUIVALENT | `evidenceLines` from `@/lib/scanEvidence` |
| **AdminIdeaForm** all fields, checks, success (duplicate, structure not checked), refusal reasons, "Submit another idea" | EQUIVALENT | "Open it" opens the drawer instead of navigating |
| **AdminReviewQueue** pending list (origin, side, fixture, levels, expiry), approve, reject with reason, notice kept after the row leaves, refusal reasons, gate mode, recent reviews | EQUIVALENT | approve adds a ConfirmDialog (see above) |
| Review queue hidden for 403/404 | PARTIAL | the tab shows a permission / not-available state instead of rendering nothing |
| **AutoReleaseRule** status, notes, rule in force, form, saved notice, recent releases | EQUIVALENT | strict reproduction (paper auto-release); labelled "Paper trading only" |
| Auto-release hidden for 403/404 | PARTIAL | permission / not-available state instead of nothing |
| **OptionChainPanel** expiry picker, source/snapshot/stale, analytics metrics, chain by strike with ATM/walls/max-pain marks, notes | EQUIVALENT (rebuilt) | lives on classic Market intelligence; added here as "Options context" |
| Open-interest share bars | PARTIAL | the bars needed an inline width (CSP); the server's share % is shown as text |
| **OptionsAnalyticsPanel** HV table, chain liquidity/OI/IV rank/Greeks, freshness, history, methods and lineage | EQUIVALENT (rebuilt) | |
| **WorkflowStrip** (12-stage pipeline links) | NOT CARRIED | not composed by OpportunitiesScreen (it is on the classic Overview); static links with no area data |

Totals: 28 capabilities — 22 EQUIVALENT, 5 PARTIAL, 1 NOT CARRIED.

## Classic imports (pure helpers only)
`@/components/desk/parts` (labels, `instrumentLabel`, `entryText`, `num`, `targetsText`, `kindOf`), `scanNowError` from `ScanNowPanel.tsx` and `ideaProblemText` from `AdminIdeaForm.tsx` (imported so refusal wording cannot drift), `@/lib/scanEvidence`, `@/lib/marketFeed`, `@/lib/format`, `OPPORTUNITY_DETAIL` from `@/nav/registry`. No classic visual component is rendered.

## Verification (4 Dec 2026)
- `npx tsc --noEmit -p . | grep terminal/areas/opportunities`: no output.
- `npx eslint src/terminal/areas/opportunities`: clean. No `style=` in the folder.
- `npx vitest run src/terminal/areas/opportunities`: 1 file, 10 tests passed (list + server filter params, text filter, empty, error + feed-denied, detail drawer, detail path, review approve with confirmation body, review reject body, auto-release body, admin idea body + scan-now empty body).
- Not done: browser preview at 1440/768/375 and axe (integrator duty).
