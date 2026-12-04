# Intelligence area (ADMIN) — build notes

Financial risk policy impact: **NO CHANGE**. Every read and write uses the classic screens' own hooks with identical request bodies; nothing here touches risk, execution, paper or live behaviour. No new endpoint, no direct `fetch`, no inline `style`.

## Files
| File | Role |
|---|---|
| `Intelligence.tsx` | `IntelligenceArea({ user, path })`, `PATHS`; tab from path, `router.replace(tab path)` on switch, tabs filtered with `canView(user.role, findScreen(path))` |
| `MarketTab.tsx` | replaces `desk/MarketScreen.tsx` + `OptionChainPanel.tsx` + `OptionsAnalyticsPanel.tsx` |
| `ChannelsTab.tsx` | replaces `desk/TelegramChannelsScreen.tsx` |
| `SignalsTab.tsx` | replaces `quant/TelegramIntelligenceScreen.tsx` |
| `KnowledgeTab.tsx` | replaces `quant/KnowledgeScreen.tsx` |
| `LabelsTab.tsx` | replaces `admin/MessageLabelsScreen.tsx` |
| `shared.tsx` | badges for codes/provenance, write-error text (`quantError`), `pct`/`fixed` display helpers |
| `intelligence.css` | `intelligence-*` classes scoped under `.ds` (forms, steps, quote, option-chain bars as 5 % buckets) |
| `Intelligence.test.tsx` | vitest (jsdom), fetch double parsed by the strict relay schemas |

Tabs: Market `/market` · Telegram channels `/channels` · Signal intelligence `/quant/signals` · Historical signals `/quant/knowledge` · Message labels `/admin/message-labels`.

**Role note for the integrator:** in `packages/api-contracts/src/roles.ts` a TRADER holds no `quant:*` permission (D25), so `canView` gives a TRADER none of these five tabs (the area then shows "Not available to your role" and loads nothing). `/quant/signals` and `/quant/knowledge` are therefore not trader-reachable today, contrary to the brief; no change was made to permissions.

## Capability equivalence
### Market (classic MarketScreen, OptionChainPanel, OptionsAnalyticsPanel)
| Capability | Status | Notes |
|---|---|---|
| Figures at a glance (channels, stale/silent/no-data, latest scan, candidates loaded, reliability unavailable) | EQUIVALENT | `Metric` with source; reliability is "Not available" with its reason |
| "No live market data" statement | EQUIVALENT | Callout |
| Market regime by instrument (source, snapshot, rule, evidence, bars, last price + age; NO_SNAPSHOT / UNREADABLE texts) | EQUIVALENT | |
| Option chain: underlying/expiry selector, source + stale marker, analytics (underlying, PCR, max pain, walls, ATM IV, expected move), strike table with ATM / wall / max-pain tags, notes | EQUIVALENT | missing values say why |
| Option chain open-interest share bars | PARTIAL | drawn from a CSS bucket (share floored to 5 %) because inline CSS variables are dropped by the CSP; the bars are decorative (aria-hidden) as in classic; the OI numbers are exact |
| IV term structure by underlying/expiry (shape, front-minus-back, missing-IV reasons, rows with IV) | EQUIVALENT | |
| Options & volatility analytics (HV tables, chain liquidity/OI buildup/IV rank/Greeks, Greeks reason, snapshot history, methods and lineage) | EQUIVALENT | |
| Candidates by origin counts + "latest 50, not all-time" note + link to Opportunities | EQUIVALENT | |
| Candidates-by-origin split bar | PARTIAL | the bar visual is not drawn; the same three counts are shown as numbers |
| Not-available list with reasons | EQUIVALENT | |
| Channel health board + table, stale/partial notes, reliability note, link to /channels | EQUIVALENT | board cards merged into the sortable table |
| Per-channel claims split bar | PARTIAL | shown as "parsed / ambiguous / unsupported" counts |
| Opportunity scans table + "most recent scan did not complete" | EQUIVALENT | FIXTURE scans labelled "Contains test data" |

### Telegram channels (classic TelegramChannelsScreen)
| Capability | Status | Notes |
|---|---|---|
| Pipeline figures (claims, parsed, candidates, outcomes, oldest pending) | EQUIVALENT | |
| Health filter with counts + search | EQUIVALENT | |
| Channels table, open one channel | EQUIVALENT | row opens a detail `Drawer` (keyboard Enter) instead of an Open button |
| Channel overview facts, funnel figures and breakdown, "reliability not available" | EQUIVALENT | |
| Claims by kind (all / claim / ambiguous / unsupported), open a claim with capture facts | EQUIVALENT | |
| Compare a parsed claim with history on request (state, aggregate, closest cases, limitations) | EQUIVALENT | loaded only on request, as classic |
| Telegram candidates on request | EQUIVALENT | |
| Imported-history score tables on request + note | EQUIVALENT | |

### Signal intelligence (classic TelegramIntelligenceScreen)
| Capability | Status | Notes |
|---|---|---|
| Histories list with provenance labels, research-only reminder | EQUIVALENT | |
| Usage (histories, messages, limits, reconstruction/replay versions) | EQUIVALENT | as metrics |
| Usage meters (bar visual) | PARTIAL | numbers and limits shown; the meter bars are not drawn |
| Import: Telegram / structured / WhatsApp (converted in the browser, names removed), date order + zone, size/JSON checks, name, source, provenance, default market, right-to-use ≥ 10 chars | EQUIVALENT | request body copied field for field; a `ConfirmDialog` now precedes the import (stored once, never edited) |
| History workspace: where it stands, reconstruction figures, source facts, hash | EQUIVALENT | full-width panel with inner tabs (too wide for a 560 px drawer) |
| Messages with five filters and counts, 200 cap note | EQUIVALENT | |
| Review queue: link to a signal / not a signal with reason ≥ 10, change an earlier review, server refusal shown | EQUIVALENT | no confirm (a review is a superseding row, as classic) |
| Replay: dataset, instruments, one timeframe, terms and fees only from the data centre (missing ones block), costs and exits | EQUIVALENT | spec built identically; `ConfirmDialog` before queueing |
| Replays list and run result (summary, performance groups, policy comparison incl. adaptive, validation criteria, sensitivity, each signal's outcome, fixture banner) | EQUIVALENT | polling unchanged (hooks) |
| Quant section links (QuantNav) | NOT CARRIED | the terminal sidebar / Research area replaces section links |

### Historical signals (classic KnowledgeScreen)
| Capability | Status | Notes |
|---|---|---|
| What the research agents cite now (published model, figures, publication reason, review) or "none published" | EQUIVALENT | |
| Models list | EQUIVALENT | row opens the model panel |
| Model review: coverage figures, how learned (split, period, sources, algorithm, hash) | EQUIVALENT | |
| Publish / withdraw with reason ≥ 5; non-REAL models refused with the classic wording | EQUIVALENT | classic wording kept; `ConfirmDialog` added |
| Performance by channel x strategy x regime, channel fingerprints, setups (first 300), data gaps | EQUIVALENT | folded sections became inner tabs |
| Build a model (1–10 histories, name; "nothing new stored" when identical) | EQUIVALENT | `ConfirmDialog` added |
| Publication history | EQUIVALENT | |
| Quant section links (QuantNav) | NOT CARRIED | as above |

### Message labels (classic MessageLabelsScreen)
| Capability | Status | Notes |
|---|---|---|
| How this works (notes, rules version, evidence minimum, what the owner decides) | EQUIVALENT | |
| TG-10 pilot: prepare (exact pilot body) or "pilot is drawn" | EQUIVALENT | `ConfirmDialog` added |
| Draw a sample (size, days, seed) with the no_messages / population_changed / other refusal texts | EQUIVALENT | `ConfirmDialog` added; same body |
| Samples table (drawn, seed, PILOT badge, window, labelled by you, labellers) with Label / Second labeller / Evaluate | EQUIVALENT | |
| Blind labelling (8 plain-language choices, optional note, progress, agreement-set only, "every message labelled") | EQUIVALENT | no confirm (routine, many per session) |
| Evaluation (agreement + interval, typed accuracy, abstention, labels, inter-labeller kappa, small-sample note, preliminary pilot, per type) | EQUIVALENT | |

**Counts:** 45 capabilities — 39 EQUIVALENT, 4 PARTIAL (visual bars only; every number is still shown), 2 NOT CARRIED (QuantNav links, replaced by terminal navigation). No classic sub-component is embedded.

## Hooks used
- `@/api/hooks`: `useChannels`, `useScans`, `useCandidates`
- `@/api/providerHooks`: `useMarketRegime`, `useOptionChain`, `useTermStructure`, `useOptionsAnalytics`
- `@/api/telegramIntelHooks`: `useTgPipeline`, `useChannelDetail`, `useChannelPerformance`, `useChannelClaims`, `useHistoricalMatches`, `useTgCandidates`, `useArchiveChannels`
- `@/api/quantIntelHooks`: `useSignalSets`, `useSignalSet`, `useSignals`, `useSignalReviews`, `useReviewSignal`, `useImportSignalSet`, `useQueueReplay`, `useDataCentre`, `useRunOutcomes`, `useRunSensitivity`, `useKnowledge`, `useKnowledgeModel`, `useBuildKnowledge`, `useKnowledgeDecision`
- `@/api/quantHooks`: `useQuantDatasets`, `useQuantRun`, `quantError` (error text)
- `@/api/messageLabelHooks`: `useMessageLabels`, `useLabelNext`, `useLabelEvaluation`, `useCreateSample`, `useRecordLabel`

## Writes available (all pre-existing, same permission, same body)
Import a signal history · review a message (link / not a signal) · queue a replay · build a knowledge model · publish / withdraw a model · draw a label sample · prepare the TG-10 pilot · record a label. None affects risk, execution, paper or live trading.

## Verification (4 Dec 2026)
- `npx tsc --noEmit -p . | grep terminal/areas/intelligence` → no output
- `npx eslint src/terminal/areas/intelligence` → clean
- `npx vitest run src/terminal/areas/intelligence` → 1 file, **10 tests passed**: tab from path (labels, knowledge), tab switch calls `router.replace("/channels")`, TRADER gets no tab and no request, empty state (no signal history), error state (500 with server message + retry; 403 permission), blind labelling posts the classic body, draw sample requires confirmation then posts the classic body, channel drawer (reliability not available, claims, on-request comparison, no writes), market panels each show their own state, signal history opens with fixture labelling, review and messages tabs.
- Not done here (integrator): registration in `src/terminal/screens.tsx`, browser check at 1440 / 768 / 375 px, axe.
