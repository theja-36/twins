# Detail pages (terminal): /research/[id] and /strategies/[id]

Financial risk policy impact: **NO CHANGE**. No new endpoint, no direct fetch, no new or changed request body, no added or removed confirmation; no risk, execution, paper or live behaviour is touched.

## Wiring
`src/app/(shell)/research/[id]/page.tsx` and `src/app/(shell)/strategies/[id]/page.tsx` keep every server check exactly (UUID check → `notFound`, session → `/login?expired=1`, `findScreen`, then `canViewDetail` for research and `canView` for playbooks → `BlockedPanel`). Only after those checks, when `parseUiMode(cookie twins_ui) === "terminal"`, they render `ResearchDetail` / `PlaybookDetail` from this folder; otherwise the classic component, unchanged. `canChooseContract` is computed in the page exactly as before (`role === "ADMIN"`, D25).

## Files
`ResearchDetail.tsx`, `PlaybookDetail.tsx`, `links.ts` (role-gated back-links, FE-05), `detail2.css` (`d2-*` classes scoped under `.tw-ds`; no inline styles), `Detail2.test.tsx`.
Pure helpers reused from classic modules (no classic visual component is rendered): `instrumentLabel`, `label`, `SOURCE_LABEL` (`@/components/desk/parts`), `upperWords`, `NOT_COMPUTED` (`@/components/insights/shared`), `AGENT_NAME` (`@/components/research/ResearchSummary`), `choiceProblemText` (`@/components/research/ChooseContract`, so refusal wording stays single-sourced), `whyAgentDidNotRun`, `feedDeniedNote`, `formatIst`, `formatDecimal`.

## Hooks
Reads: `useCandidate`, `useContractChoices` (`@/api/hooks`), `useResearchWorkspace` (`@/api/researchHooks`), `usePlaybook` (`@/api/strategyHooks`).
Write: `useChooseContract` (`@/api/hooks`) only, same body `{ expiry, strike, optionType, entry, stopLoss, targets }` to `POST /api/session/opportunities/candidates/{id}/contract`, same client-side checks, same refusal texts. The classic panel has no confirmation dialog and none is added (the request is unchanged and the server re-checks everything).

## Capabilities — /research/[id] (classic `ResearchWorkspace`, `ResearchSummary`, `ChooseContract`)
| Capability | Status | Reason |
|---|---|---|
| Title = instrument label; "Evidence only" marker; package version / stored time / report count facts | EQUIVALENT | |
| Back-links "← All research" and "Candidate detail" | **FIXED** (FE-05) | Rendered only when `canView` (list) / `canViewDetail` (detail) allows. A TRADER no longer gets the ADMIN-audience `/research` link; they get "← Signals" (`/signals`, where a trader reaches a candidate's research) when `canView` allows, plus "Candidate detail" (`canViewDetail` on /opportunities). |
| Inactive-candidate banner (EXPIRED, SUPERSEDED, WITHDRAWN, INVALIDATED) with the "API does not say how fresh" wording | EQUIVALENT | ds `Callout` |
| D22 Choose a contract (ADMIN, independent, no strike, active): quotes read only when opened, radio list, entry/stop/targets, client checks, POST, success link, refusal reasons | EQUIVALENT | ds Panel + toggle button (`aria-expanded`) instead of `<details>`; same hooks/body/texts. The success link is shown only if the role may open `/research/{id}`, else the new id as text. |
| Trade under research: side, underlying, exchange, contract, source, state, package version/stored | EQUIVALENT | |
| Entry / stop / targets graphic (`TradeLevels`) | PARTIAL | Levels shown as recorded text (KeyValue) instead of the classic level graphic; same values, no computation. |
| Research at a glance (assessment, checks completed, supporting, against, required missing, contradictions) | EQUIVALENT | ds `Metric` with source; counts of stored reports only |
| Summary: verdict in words, why found, contract, levels, reward-to-risk note, market context, supporting / against lists, missing evidence (required marked) | EQUIVALENT | same `data-testid`s (`research-verdict`, `research-why`, `research-for`, `research-against`, `research-missing`) |
| "What this research is" checklist; "Not shown here" (options-risk, per-agent inputs, history, freshness) | EQUIVALENT | |
| Technical details (folded): package overview (status, assessment, halted, synthesis score, version, stored, asOf / "not recorded", attempts, format), source / data-source / state / GRANTS NO APPROVAL badges, provenance hashes and agent versions | EQUIVALENT | FIXTURE data source labelled "Contains test data" |
| Role coverage with the "registration, not evidence" note | EQUIVALENT | |
| Agent reports: tally by execution status, table (agent, role, verdict, status + error code + plain reason, confidence, summary, risk flags, evidence refs) | EQUIVALENT | ds `DataTable` (caption "Agent reports") |
| Phone cards duplicating the agent table | NOT CARRIED | ds `DataTable` stacks into records at 560 px, so a second card list is not needed; same fields. |
| Contradictions, missing required agents, evidence index (scrollable) | EQUIVALENT | |
| No package yet: backend note, research status, attempts | EQUIVALENT | |
| Not found (404) message | EQUIVALENT | |
| 403 (incl. licensed-feed reason via `feedDeniedNote`) | EQUIVALENT | |
| Error with Try again; failed refresh keeps last data, marked stale | EQUIVALENT | |
| Loaded-at time | EQUIVALENT | ds `Freshness` (load time of the package, not package freshness, which the API does not give) |
| One package and one candidate request; no polling (`RESEARCH_QUERY`) | EQUIVALENT | same hooks; asserted in test |

## Capabilities — /strategies/[id] (classic `PlaybookDetail`)
| Capability | Status | Reason |
|---|---|---|
| Title, kind badge, Read-only, versions / active / created facts | EQUIVALENT | |
| Back-link "← All playbooks" | FIXED (FE-05 rule applied) | Rendered only when `canView(/strategies)`; the page itself already requires that gate, so it is always present for a viewer of this page. |
| Read-only note (versions never change; cannot activate, retire or edit; live disabled) | EQUIVALENT | |
| Versions: state, sample size, confidence / "not provided", activated / "never", influences-live record flag wording, created, limitations | EQUIVALENT | each version an `article` named "Version N" |
| Per-version state history table / "No state changes are recorded" | EQUIVALENT | |
| "Content and performance not displayed" note | EQUIVALENT | |
| Playbook review panel: active badge, kind, created, versions, active version, backend note, loaded-at | EQUIVALENT | |
| Where each version stands (`StepTrack`) | EQUIVALENT | ordered list with text badges (Current / Stopped / To do), colour never the only signal |
| Drift events table / "No drift event is recorded" | EQUIVALENT | |
| 404 "No playbook has this id"; 403 permission; error with Try again | EQUIVALENT | |
| No write control of any kind | EQUIVALENT | asserted in test |

## Counts
- /research/[id]: 17 EQUIVALENT, 1 PARTIAL, 1 NOT CARRIED, 1 FIXED.
- /strategies/[id]: 10 EQUIVALENT, 1 FIXED.
- Total: 27 EQUIVALENT, 1 PARTIAL, 1 NOT CARRIED, 2 FIXED. No chart on either page (the classic pages have none).

## Tests
`Detail2.test.tsx` (jsdom; fetch stubbed, every response parsed by the strict relay schema; research package = real orchestrator output from `e2e/fixtures/research.sample.json`), 18 tests: real package render + single requests; hostile text inert; no package yet; 404; 403; 500 + Try again; inactive notice; back-link rules per role; every rendered link openable by ADMIN and by TRADER on both pages; contract choice offered only to ADMIN on an independent candidate; exact POST body and route + success link; no send without a contract or with bad numbers, then the exact body and the refusal reasons in words; playbook versions/drift/one request/no write; empty history and drift; playbook 404 / 403 / 500 + Try again.
