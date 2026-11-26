# TWINS Integration Hub: implementation audit

Audit date: 2026-11-17. Branch `feat/master-build`, HEAD `ef028ec`, working tree uncommitted. Made from the code, before any change. The companion [report](TWINS_INTEGRATION_HUB_REPORT.md) describes what was then built.

## Summary

The backend was far ahead of the screen. Every provider named in the brief already had a real adapter, an encrypted credential vault, an audited lifecycle and owner-only access. What was missing was an experience a trader could follow: the hub was one long page of nine technical tables with a three-field dialog for "Connect".

**No real provider has ever been contacted from the hub.** Every adapter is proven only against offline fakes written from the providers' documentation. That is the single most important fact for anyone reading a status in the hub, and the redesign keeps it visible.

## What exists, by area

| Area | State before this work | Where |
|---|---|---|
| Provider contract and catalogue | Implemented. A manifest per provider (fields, auth method, sign-in metadata, token expiry) and an adapter that tests a connection | `apps/api/src/integrations/contract.ts`, `catalogue.ts`, `adapters/*` |
| Lifecycle | Implemented. Six stored dimensions (configuration, authentication, connectivity, ingestion, quality, administrative); the summary is derived, never stored | `integrations/lifecycle.ts` |
| Service and routes | Implemented. 18 routes: catalogue, instances, history, readiness, market-data checks, create, configure, credentials, revoke, test, sign-in start and complete, enable, disable, disconnect, reconnect | `integrations/service.ts`, `integrationsApi.ts` |
| Credential vault | Implemented. Envelope encryption with a key ring and per-credential authenticated data (user, connection, version, provider); write-only; versions are appended, rotated and revoked; fails closed without a key ring | `integrations/secretCipher.ts`, migrations 0050, 0057, 0060, 0065 |
| Credential metadata | Implemented. Stored field names, at most the last four characters where the manifest allows, expiry with its basis | `integrations/credentialMeta.ts` |
| Provider sign-in | Implemented for Kite (request token) and Upstox (OAuth 2.0 code). Random state bound to the connection, single use, 10 minutes, only its hash stored; the code is exchanged on the server | `service.ts` `loginStart` / `loginComplete`, `adapters/kite.ts`, `adapters/upstox.ts` |
| Connection test | Implemented per provider, read-only, under a timeout, rate limited. `authenticated` and `receivingData` are separate facts | each adapter's `test` |
| Market-data verification | Implemented for Kite; implemented but switched off for Upstox until its index instrument keys are confirmed; not possible for Dhan | `service.ts` `checkMarketData`, `integrations/marketData.ts` |
| Provider readiness | Implemented. A documented record per provider merged with the user's own facts | `integrations/readiness.ts` |
| Telegram, FRED panels | Implemented. Webhook register, status and remove; FRED search, series, collect | `providerPanelsApi.ts`, `telegram/`, `fred/` |
| News sources and Apify | Implemented, with administrator licence and actor approval, frozen inputs, cost caps and budgets | `news/sourceService.ts` |
| AI providers and routing | Implemented. Model catalogue refresh, administrator approval and pricing, task routing, budget reservation | `ai/`, admin screen AI Governance |
| Integration Expert | Implemented as AI specialists with a fixed read-only tool list. Refused until an administrator routes a model; every diagnosis is a paid model call | `experts/` |
| Authorisation | Implemented. `integrations:read`, `integrations:configure`, `integrations:credentials` are private permissions. An administrator holds none and receives 404 | `integrationsApi.ts`, `@twins/types` |
| Row-level security and audit | Implemented. Owner-only tables; a hash-chained audit row is written before each sensitive change | migrations 0050 to 0065, `service.ts` `audit` |
| Frontend | Implemented but dense: catalogue table, connections table, readiness table, verification, news, AI, experts, modules, then a management panel, all on one page | `frontend/src/components/integrations/` |
| Tests | 116 backend unit tests for the hub; database integration tests; 8 end-to-end specs and 8 component test files | `tests/unit/integrations`, `tests/integration`, `frontend/e2e` |

## What was partial, missing or misleading

| # | Finding | Kind |
|---|---|---|
| 1 | The primary view was technical tables. A trader could not tell what a provider is for, what it needs, or what to do next | Experience |
| 2 | "Connect" opened a dialog asking for a name and a label, with no introduction, requirements or explanation. The remaining steps were a flat panel of forms and buttons | Experience |
| 3 | The lifecycle summary was shown raw (`DISABLED`, `CONFIGURED`). "Disabled" in particular read as broken when it means "works, switched off" | Experience |
| 4 | Nothing on screen separated "the sign-in works" from "real data has arrived" in a way a person would notice, although the backend records both | Honesty |
| 5 | The Integration Expert could not answer anything without an administrator-routed model and a paid call | Missing |
| 6 | A user's own broker connection feeds nothing but the hub's own checks. The market, opportunity and decision screens read the operator's platform feed. Nothing told the user this | Honesty |
| 7 | Disconnect destroys TWINS's copy of a credential but does not cancel the token at the provider. The dialog did not say so | Honesty |
| 8 | A valid market-data check updates the connection's last-data time on the server, but the page did not re-read the connection afterwards | Defect |
| 9 | Platform feeds that only the operator can set up sat in the same table as connectable providers | Experience |
| 10 | No category structure, no search | Experience |
| 11 | Notifications and historical data have no provider a trader can connect | Missing by design: see the matrix |

Nothing was found broken in the backend, and nothing there is mocked in production code. The simulated "test provider" exists only when a deployment opts in.

## Provider capability matrix

Classes from the brief: **A** fully implemented and genuinely testable; **B** partially implemented; **C** UI-only or mocked; **D** requires external credentials or a subscription; **E** requires more backend work. "Real evidence" is what this repository's records hold from the real provider.

| Provider | Connect from the hub | Sign-in | Connection test proves | Data verification | Feeds TWINS today | Real evidence | Class |
|---|---|---|---|---|---|---|---|
| Zerodha Kite Connect | Yes | Zerodha's own page, exchanged on the server; or paste today's token | Profile; on the Connect plan one index quote judged by its exchange time | Yes: one read-only index quote, fresh only by exchange timestamp | The hub's own checks only | One read-only run on 2026-10-31 outside the hub. None through the hub | A, D |
| Upstox | Yes | OAuth 2.0, exchanged on the server; or paste a token | Profile, account active | **Off**: index instrument keys are not confirmed against Upstox's instrument list | The hub's own checks only | None | B, D, E |
| DhanHQ | Yes | Paste a console token (Dhan's consent flow is not implemented) | Profile: token validity, client id, data-plan status | **Not possible**: no documented exchange timestamp | The hub's own checks only | None | B, D, E |
| Telegram bot | Yes | Bot token | `getMe`: the bot exists | Yes: a real delivery from an approved chat to the webhook | Telegram intake (signal evidence) | None | A, D |
| RSS / Atom feed | Yes (no credential) | None | One feed fetch with a dated item | Yes: the test itself | News evidence, after an administrator approves the licence | None (a fetch is an external call) | A |
| Apify | Yes | API token | Token only | **Not offered**: the only proof is a paid actor run | Administrator-approved actor runs | None | B, D |
| FRED | Yes | API key | One observation of the first tracked series | Yes: the test itself | Macro evidence records | None | A, D |
| OpenAI | Yes | API key | Model list only | **Not offered**: the only proof is a paid completion | AI workspace, administrator-approved models | None | B, D |
| Anthropic | Yes | API key | Model list only. The header and version sent are to be confirmed at the first authorised test | Not offered, as above | AI workspace | None | B, D |
| OpenRouter | Yes | API key | Key check | Not offered, as above | AI workspace | None | B, D |
| Notifications | No | Deployment secret | Nothing from the hub | None | Operational alerts | Not configured here | E |
| Historical data | No dedicated provider | n/a | n/a | n/a | Licensed datasets are imported in the Historical Data Centre | n/a | E |
| Platform feeds (Kite market data, instruments and option chain, Dhan option-chain import, GDELT news and tone, NSE holidays, index constituents) | No: operator only | Deployment | Status on Data Providers | n/a | The market screens | See Data Providers | Operator-managed |
| Test provider | Only where a deployment opts in | Made-up key | Simulated | Never: simulated data is never verified | Nothing | Simulated by design | C |

## Files that needed changes

Frontend only. The redesign reuses every existing route unchanged.

- Rewritten: `frontend/src/components/integrations/IntegrationHubScreen.tsx`.
- New: `hubModel.ts`, `IntegrationCards.tsx`, `ConnectionWizard.tsx`, `ExpertBrief.tsx`, `useHubEvidence.ts`, `badges.tsx` in the same folder.
- Small edits: `ProviderReadiness.tsx`, `SourceManager.tsx`, `frontend/src/api/integrationHooks.ts`, `frontend/src/styles/desk.css`.
- Tests: the hub's component tests, eight end-to-end specs, the end-to-end stub backend.

No backend file, migration, permission or API contract needed to change, so none was changed.
