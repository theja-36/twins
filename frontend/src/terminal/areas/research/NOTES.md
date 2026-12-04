# Research area (terminal): notes

Financial risk policy impact: **NO CHANGE**. No new endpoint, no direct fetch, no new or changed request body; no risk, execution, paper or live behaviour is touched.

Export: `ResearchArea({ user, path })`, `PATHS = ["/research", "/quant", "/quant/validation", "/quant/opportunities", "/quant/learning", "/quant/alerts", "/insights"]` (plus helpers `tabsFor(role)`, `tabFor(role, path)`).

## Permissions (as the registry actually resolves them)
Every tab is filtered with `canView(user.role, findScreen(tabPath))`. With the current `@twins/api-contracts` role table this gives:

| Tab | Path | ADMIN | TRADER |
|---|---|---|---|
| Research packages | /research | yes (audience ADMIN, research:read) | no |
| Quant lab, Strategy validation, Opportunity validation, Learning, Degradation alerts | /quant… | yes (quant:read, D25) | **no** (TRADER holds no quant:*) |
| Insights | /insights | **no** (analytics:read is private) | yes |

So the brief's "the /quant routes and /insights are open to both roles" does not hold today: a TRADER sees only Insights, an ADMIN never sees Insights. The landing rule (TRADER → Quant lab, ADMIN → Research packages) is implemented and falls back to the first visible tab when the landing tab is not permitted (a TRADER therefore lands on Insights). If the role table changes, the tabs follow automatically.

Integrator: `/insights` is also listed under the trader **Performance** area in the spec; register it to one area per role in `screens.tsx`.

## Capabilities replaced

### Research packages (`src/components/research/ResearchExplorer.tsx`, `AgentRegistry.tsx`)
| Capability | Status |
|---|---|
| Server-side source / state / page filters kept in the URL (`?source=&state=&page=`), quick views, Clear filters | EQUIVALENT (`router.replace("/research?…")`) |
| Text search over loaded rows only, with the "loaded rows only" note | EQUIVALENT |
| Candidate table: instrument, origin, lifecycle state, research attempts, data source, found time, link to `/research/{id}` | EQUIVALENT (FIXTURE shown as "Test data") |
| Preview panel (overview, entry/target/stop levels, research status) | EQUIVALENT as a Drawer opened from the row; levels shown as recorded text instead of the classic `TradeLevels` graphic |
| Previous / Next paging | EQUIVALENT |
| Licensed-feed 403 note (`feedDeniedNote`) | EQUIVALENT |
| Agent registry (agents, roles, extra specialists, read-only note) with its own error + retry | EQUIVALENT |

### Quant lab (`src/components/quant/QuantLabScreen.tsx`)
| Capability | Status |
|---|---|
| At-a-glance figures, research pipeline steps, bar / open-run limits | EQUIVALENT (Metrics with source; steps as a list with text badges) |
| Research at a glance (usage, real-data datasets, engine versions, validation needs) | EQUIVALENT |
| Strategy list + Record a hypothesis (`useCreateStrategy`, same body, same ≥10-char rule) | EQUIVALENT |
| Strategy detail: versions, Add a version (family params, universe, timeframe, regime rule, max 5 exclusions; `useAddVersion`, same body), reports, history | EQUIVALENT (Drawer) |
| Move the strategy (`useTransitionStrategy`, same allowed moves table, reason ≥5) | EQUIVALENT + a ConfirmDialog before sending (body unchanged) |
| Dataset table (provenance, owner, coverage, quality, warnings, universe, source, hash) + JSON import (`useImportDataset`) | EQUIVALENT |
| Backtesting studio (queue form, run report, RunChart candlestick chart, trade table, JSON/CSV exports, cancel) | **PARTIAL**: the classic `BacktestStudio` component is embedded in a Panel ("Classic view"). It is a large editor with a TradingView chart; rebuilding it safely is out of scope for this pass. Same hooks, same server data. |
| Opportunity engine setup evidence | EQUIVALENT |
| QuantNav links to /quant/signals, /quant/knowledge, /quant/data, /quant/options | EQUIVALENT as "Related quant tools" (those pages belong to the Intelligence / Integrations areas), each shown only when `canView` allows |

### Strategy validation / Opportunity validation (`src/components/quant/ValidationScreens.tsx`)
| Capability | Status |
|---|---|
| Strategy list with state filter (with counts), search, passing-report column | EQUIVALENT (state filter as a labelled select) |
| Gates in force (policy version, thresholds, "what a pass does not mean") | EQUIVALENT |
| Detail: latest verdict, criteria, gate sensitivity (`useRunSensitivity`), versions with evidence | EQUIVALENT (Drawer) |
| Rollback (`useRollbackStrategy`, same body, reason ≥5, result message) | EQUIVALENT + ConfirmDialog |
| Opportunity gate mode in words + "what eligible means" | EQUIVALENT |
| Findings table with finding filter (counts) + search, regime reading, strategies as the gate sees them | EQUIVALENT |

### Learning / Degradation alerts (`src/components/quant/LearningScreens.tsx`)
| Capability | Status |
|---|---|
| Learning list with All / With a finding / No finding filter + search, figures, learning policy | EQUIVALENT |
| Strategy learning detail: assessment / insufficient data, fired tests, overall vs rolling, baseline, outcome effects (plan / entry / exit / costs, exit measurability, selection), by regime, per-trade causes, version comparison | EQUIVALENT (Drawer) |
| "Decide on Degradation alerts" link | EQUIVALENT as a tab switch (only when the alerts tab is visible) |
| Proposals with All / Waiting / Decided filter, summary, suggested regime rule, fired signals | EQUIVALENT |
| Accept / Dismiss with required reason (`useReviewFinding`, same body), result message kept after refresh, decided record | EQUIVALENT; accepting a **suspension** now asks for confirmation first (body unchanged) |
| Degradation findings table | EQUIVALENT |

### Insights (`src/components/insights/InsightsScreen.tsx`)
| Capability | Status |
|---|---|
| Eleven sections, one at a time, selected by `?section=` (one analytics request per open) | EQUIVALENT (ds Tabs; `router.replace("/insights?section=…")`) |
| Advisory / PAPER / live-analytics-unavailable labels and the PAPER-only note | EQUIVALENT |
| Section bodies (performance overview groups, dimensions, channels, independent, agents, decisions, drift, data quality, calibration, outcomes with the ResultBars chart, insights with kind filter) | **PARTIAL**: the classic section components are embedded in a Panel ("Classic view") inside `SectionMount`; each still reads its own hook. A ds rebuild of the shared `SectionFrame` states and metric cards is a follow-up. |

## NOT CARRIED
- The classic decorative page art and the "Research workspace" eyebrow: presentation only.
- Classic `QuantNav` row of links between quant pages: replaced by the area tabs (and the Related tools panel for tools in other areas).

## Admin-only links in a trader's view
A trader sees only Insights; the area renders no link to /research, /quant, /admin or /opportunities for a trader (asserted in the test). The Research packages tab (which links to `/research/{id}` and is the only place with candidate links) is ADMIN-only. The classic "← All opportunities / research" defect lives on the detail pages (`/research/{id}`), which this area does not replace.

## Hooks
Reads: `useCandidates` (`@/api/hooks`), `useAgentRegistry` (`researchHooks`), `useQuantOverview`, `useQuantDatasets`, `useQuantStrategies`, `useQuantStrategy` (`quantHooks`), `useOpportunityLinks`, `useRunSensitivity`, `useLearning`, `useStrategyLearning` (`quantIntelHooks`); embedded classic: `BacktestStudio` (quantHooks runs/trades/chart) and the insights sections (`analyticsHooks`).

## Writes (all existing, unchanged bodies)
`useCreateStrategy`, `useAddVersion`, `useTransitionStrategy`, `useImportDataset`, `useRollbackStrategy`, `useReviewFinding`; plus those inside the embedded `BacktestStudio` (`useQueueRun`, `useCancelRun`). Each control is disabled while pending and shows the server's reason (`quantError`) on failure.

## Files
`ResearchArea.tsx` (shell, PATHS, tab rules), `PackagesTab.tsx`, `QuantLabTab.tsx`, `ValidationTabs.tsx`, `LearningTabs.tsx`, `InsightsTab.tsx`, `parts.tsx` (badges, error note), `research.css` (area classes `rs-*`, scoped under `.ds`; no inline styles).

## Tests
`Research.test.tsx` (vitest, jsdom, hook modules mocked; 13 tests): PATHS; ADMIN vs TRADER tab sets; no admin/quant link in a trader's view; tab from each path and fallback for a forbidden path; Insights `?section=`; empty (learning, candidates); error with retry; 403 permission state; tab switch → `router.replace`; candidate row → drawer → workspace link; Record hypothesis sends exactly the classic body.
Verification: `npx tsc --noEmit -p .` (no errors in the area), `npx eslint src/terminal/areas/research` clean, `npx vitest run src/terminal/areas/research` 13/13 passed.
