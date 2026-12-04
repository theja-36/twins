# Integrations area (terminal), notes

Export: `IntegrationsArea({ user, path })` and `PATHS` from `Integrations.tsx`.
Paths: `/integrations`, `/providers`, `/admin/data-sources`, `/admin/news-approvals`, `/admin/experts`, `/admin/marketplace`, `/admin/datasets`, `/quant/options`, `/quant/data`.

## Roles and tabs
- Each tab is shown only when `canView(user.role, findScreen(path))` allows its former route.
- The tab is chosen from `path`. A path the role may not view falls back to the first visible tab.
- A tab change calls `router.replace(<former path>)`.
- With the current registry and roles:
  - an ADMIN sees all 9 tabs;
  - a TRADER sees **Hub only**. `/providers` has `audience: ADMIN`, the `/admin/*` routes are admin-only, and a TRADER holds no `quant:*` permission, so Options coverage and Historical data are hidden too.
- In the trader's hub:
  - the platform owner's Telegram signals bot is hidden;
  - the administrator tools under Advanced (news, web, Telegram, monitoring, AI, modules, Kite policy) are not offered;
  - an old `#link` to one of them shows "This is an administrator tool" and requests nothing.
  - "My Zerodha account" (read-only, `BrokerAccountPanel`) appears in the wizard of the trader's own Kite connection, as in the classic hub.
- The trader's Telegram **link** belongs to `/capital-risk` (Account & Risk area), not to this area (see `telegramLink.spec.ts`).

## Capability map (classic → terminal)
| Classic capability | Status | Notes |
|---|---|---|
| Hub: summary figures (connections, working, need attention, connectable, credential storage) | EQUIVALENT | Same computation from `cardRows` + `simpleStatus`; shown as `Metric` with a source. |
| Hub: five-item cards, search, category filters, empty and no-match states, your connections first | EQUIVALENT | Same `cardRows`/`guideFor`/`cardAction`. `data-testid`, `data-status` and `data-simple` are kept. |
| Hub: status honesty (six simple statuses, never a static "Verified") | EQUIVALENT | `hubStatus` → `simpleStatus` on server facts plus `useHubEvidence` (readiness, Telegram intake health, source lifecycle). The badge has text and its reason as a tooltip. A test proves a stored but untested credential shows "Connecting". |
| Hub: secret store missing warning, orphan connections note | EQUIVALENT | |
| Hub: provider sign-in return (`useLoginCallback`), auto-open of the returned connection | EQUIVALENT | Same hook. The outcome is shown in a `Callout`. |
| Hub: connection wizard (create, config, write-only credentials, provider sign-in, test, verify, turn on/off, disconnect/revoke, siblings, provider tools: Kite broker account/feed/option data, Telegram webhook, AI models, FRED) | PARTIAL | The classic `ConnectionWizard` is embedded in a `Drawer` with exactly the classic props, so it uses the same hooks, bodies, validation and confirmations. Secrets are still password fields, sent once, never echoed. It keeps its classic look. |
| Hub: Connection activity | PARTIAL | Classic `ConnectionActivity` embedded. It reads per-instance history via `useQueries`, which has no equivalent single hook. |
| Hub: Advanced tools (News sources incl. RSS/website source lifecycle, Web intelligence, Telegram channels, Source monitoring, AI workspace, Open-source modules, Technical details, Kite platform policy, Integration Expert centre) | PARTIAL | Each classic component is embedded in a `Panel`. Old `#news`, `#activity`, `#advanced`, `#feeds` and other links still open the right section. |
| Hub: Instant diagnosis (ExpertBrief) | PARTIAL | Native connection picker; the classic `ExpertBrief` renders the answer. |
| Hub: Platform feeds list and "How it is set up" | EQUIVALENT | Native list plus a Drawer (operator steps, licence, docs, link to Providers). It has no form. |
| Providers: label counts/filter, search, refresh, table (label, connection, credential presence, source time, latest quote, age, verification) | EQUIVALENT | Same `useDataProviders`. Values are never shown, only credential presence. |
| Providers: detail (overview, supplies and limits, connection process, latest quote, quote fields, feeds, last exporter pass, notes) | EQUIVALENT | Native `Drawer`. |
| Data sources: figures, four source cards, latest ingestion, newest scans | EQUIVALENT | Same `useAdminDataSources`. A FIXTURE scan is labelled "Contains test data". |
| Data sources: feed freshness, quality, lineage, reconciliation (`FeedQualityPanel`) | PARTIAL | Classic panel embedded (`step45Data.spec.ts` test ids kept). |
| Data sources: RSS/website source lifecycle | EQUIVALENT (by location) | As in the classic product, it lives in Hub → Advanced → News sources. The Data sources tab says so. |
| News approvals (licence, paid actor, website terms evidence, governance, history) | PARTIAL | Classic `AdminNewsApprovalsScreen` embedded unchanged: terms-evidence form, confirmation dialogs and wording. |
| Experts: filters, search, note, enable/disable, usage, tool allow-list, specialist detail, diagnosis route | EQUIVALENT | Same `useAdminExperts`/`useExpertSetting`, same body `{ agentId, enabled, note? }`, same success and error text. The detail opens in a `Drawer`. |
| Marketplace: runtime banner, filters, search, note, approve/reject/revoke, decisions, usage, runner and job queue | EQUIVALENT (+ confirmation) | Same `useAdminMarketplace`/`useDecideModule`, same body `{ moduleId, version, decision, note? }`, same enable rules. Each decision now goes through a `ConfirmDialog` (spec rule 4). The classic screen had none. The request body is unchanged. |
| Datasets (sizing terms, catalogue, file ingest, sizing/fee forms, contract master) | PARTIAL | Classic `AdminPlatformDataScreen` embedded (file uploads and immutable-row forms). |
| Options coverage (coverage, blocked fields, import) | PARTIAL | Classic `OptionsCoverageScreen` embedded. |
| Historical data centre (CSV/JSON/provider imports, terms, fees) | PARTIAL | Classic `DataCentreScreen` embedded. |

NOT CARRIED: nothing. Every classic capability is reachable, natively or through the embedded classic component.

## Hooks used
- `integrationHooks`: `useIntegrationCatalogue`, `useIntegrationInstances`. Also, through the classic pieces: `useProviderReadiness`, `useLoginComplete`, and the wizard's `useCreateIntegration`, `useIntegrationAction`, `useRunMarketDataCheck`, `useLoginStart`.
- `useHubEvidence` (classic hook in `components/integrations`, imported unchanged; it reads Telegram status and news sources through the existing client).
- `providerHooks.useDataProviders`; `adminHooks.useAdminDataSources` (+ `useAdminDataQuality` in `FeedQualityPanel`).
- `expertHooks.useAdminExperts`, `useExpertSetting`, `expertError`.
- `marketplaceHooks.useAdminMarketplace`, `useDecideModule`, `marketError`.
- Embedded screens keep their own hooks: `newsHooks`, `webHooks`, `quantIntelHooks`, `quantHooks`.

No direct `fetch`, no new endpoint, no changed request body.

## Writes in native code
- `POST /api/session/admin/experts/settings`: `{ agentId, enabled, note? }`.
- `POST /api/session/admin/marketplace/decisions`: `{ moduleId, version, decision, note? }`, after confirmation.

Every other write is performed by the embedded classic component. No broker order control exists anywhere in the area. Kite and the other brokers stay read-only. Nothing touches risk, execution, paper or live.

## Styling
- `integrations.css`: `int-` classes scoped under `.ds`. No inline `style`.
- Embedded classic components render with the classic stylesheet (`.badge`, `.grid`, `.field`…). The integrator must keep that stylesheet loaded in terminal mode, as it already is for unmapped classic screens.
- Embedded classic screens (news approvals, datasets, options, data centre) bring their own `h1` page heading under the area's `h1`. This is a known interim accessibility wart (two `h1`s).

## Tests
`Integrations.test.tsx` (jsdom, fetch double, `QueryClientProvider`), 11 tests:
- PATHS;
- admin vs trader tabs;
- trader hides the signals bot;
- trader Advanced tools and an old `#news` link requesting nothing;
- tab from path plus `router.replace`;
- trader on an admin path falls back to Hub;
- empty states (providers, hub);
- error (500 with retry) and 403;
- Connect → wizard → create with the exact body and no secret;
- honest status (stored but untested is "Connecting");
- expert enable body.

Verification:
- `npx vitest run src/terminal/areas/integrations`: 11/11 pass.
- `tsc`: no errors in the area.
- `eslint`: clean.

For the integrator: the classic e2e specs target classic-mode headings (for example "Connect your services"). In terminal mode the area heading is "Integrations".
