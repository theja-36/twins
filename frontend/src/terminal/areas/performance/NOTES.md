# Performance area (TRADER) — `PerformanceArea({ user, path, includeInsights? })`, `PATHS = ["/performance", "/what-if", "/learn"]`, `InsightsTab`

Tabs: **Results** (`/performance`, classic `PerformanceScreen`), **What if** (`/what-if`, classic `WhatIfScreen`), **Learn** (`/learn`, classic `LearnScreen`).
**Insights** (`/insights`, classic `InsightsScreen`) appears as a tab only when the integrator renders this area with `path="/insights"` or `includeInsights`; `InsightsTab` is also exported on its own so the integrator can mount it in the research area instead.
Tab from `path`; a change calls `router.replace(path)` (keeps `?account=`); every tab filtered with `canView(user.role, findScreen(p))`. The area is read-only: it has no write.

## Capability map

| Classic capability | Status | Notes |
|---|---|---|
| Results: one analytics section at a time (Overview, Outcomes, Strategies, Decisions) chosen by `?section=`, unknown value falls back to Overview, one request per section | EQUIVALENT (frame) / PARTIAL (bodies) | Native `Tabs` replace `?section=` (`router.replace(..., { scroll: false })`). The section BODIES are the classic `src/components/insights/*Section` components embedded in a `Panel` (documented interim): they own the strict analytics envelopes, snapshot/provenance bar, FIXTURE labels, "Not computed" metrics with n / interval / definition, the STALE / PARTIAL / EMPTY / ERROR (with reference + Try again) states, and the classic result chart (`ResultBars`, server data only). Re-implementing eleven metric renderers was not safe in this pass. |
| "About these results" (paper only, not live, per user, not linked to decisions), PAPER and LIVE PERFORMANCE UNAVAILABLE badges | EQUIVALENT | `data-testid="perf-about"`. |
| Links to Insights / Paper / What if | EQUIVALENT | Text links; Insights only via the integrator's routing. |
| What if: HYPOTHETICAL badge (`hypothetical-badge`), how-to-read, summary (checked, average R `whatif-mean`, first target `whatif-targets`, too-few-to-read `whatif-sample`), table with plain-words status and reason, decision state, would-be entry/exit, gross R, checked time; own route only | EQUIVALENT | Native. Hypothetical is labelled in the page badge, the HYPOTHETICAL badge, the callout, the panel titles and the Gross R column header. Server `notes` are now shown (classic did not). |
| What if empty / private 404 ("Not available to you", no figure) | EQUIVALENT | Local `Region`. |
| Learn: module filter with counts, search, lesson list, lesson panel (In short / Key points / In TWINS), previous / next, `#lesson-<id>` deep link | EQUIVALENT | Content copied VERBATIM to `lessons.ts` (the classic module does not export it; verified identical with `diff`). Keep in step until the classic screen is retired. |
| Learn: lesson link to `/market` ("Market Intelligence (administrators)") | FIXED | A lesson link is rendered only when `canView(user.role, findScreen(href))`; a trader is never linked to an admin page. |
| Insights (11 sections, Advisory / PAPER / LIVE ANALYTICS UNAVAILABLE, paper-only note) | EQUIVALENT (frame) / PARTIAL (bodies) | `InsightsTab`; same embedding as Results. Section tab ids are prefixed (`ins-…`, `perf-…`) so they never collide with the area's own tabs. |
| Classic e2e selectors `navigation "Performance sections"` / `"Analytics sections"` with links | CHANGED | Now `tablist` with the same names; e2e need updating by the integrator. |

## Hooks
`useCounterfactuals`; the embedded classic sections use `useOverview`, `useStrategies`, `useChannelsAnalytics`, `useIndependent`, `useAgents`, `useDecisionQuality`, `useDrift`, `useDataQuality`, `useCalibration`, `useOutcomes`, `useInsights` (analyticsHooks).

## Writes
None.

## Tests
`PerformanceArea.test.tsx` (jsdom, fetch double with `analytics.sample.json` and `counterfactuals.sample.json` through the strict relay schemas): tabs from path + `replace`, Insights only on `/insights` (11 sections, one read), Results = exactly one `/analytics/overview` read and `?section=` replace, unknown section falls back, What if labels + exact figures + only its own route, empty, 404 → "Not available to you", analytics error → Try again, Learn filter/search/lesson and no admin link, and no POST anywhere.
