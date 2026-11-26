# R4 Integration Hub (R4-J)

R4 improves the existing hub; it does not create a separate application. Screen: `frontend/src/components/integrations/IntegrationHubScreen.tsx`, with the new sections in `ProviderReadiness.tsx`.

## 1. What the hub shows per provider

| Requirement | Where | Source of truth |
|---|---|---|
| Provider name, capabilities, disabled capabilities and reason | Provider readiness table + per-provider details (capability, state, why) | `readiness.ts` (documented capability) |
| Authentication status, connection status | "Your status", "Authentication" columns; each connection's dimensions in Manage | the user's connection rows |
| Data reception status, last successful data retrieval, freshness | "Data" column: "data proven in the last 15 minutes / earlier / never" with the time | TEST_PASSED events with `receivingData: true` |
| Last successful test | column | `integration_test_runs` (ok) |
| Provenance | connection list and Manage | derived lifecycle (LIVE only when data flows with OK quality from a real provider) |
| Missing credentials | "Missing" column | an active connection without an ACTIVE credential |
| Subscription requirements | details | readiness |
| Error details | last error code + the existing failure guide | the latest failed test |
| Usage and cost where supported | details (pricing, paid calls); AI workspace (existing) | readiness; AI governance |
| Provider-reported evidence | details ("Reported by the provider": plan, data plan, account active, quote timestamp kind) | TEST_PASSED event (`ev_*` enum fields only) |
| Verification level | first column | readiness (`HISTORICAL_EVIDENCE_ONLY` labelled "Past evidence only (not current)") |
| Official documentation and date read | details | readiness |

## 2. Controls (all call real backend operations)

| Control | Route |
|---|---|
| Configure | `POST /integrations/instances/:id/config` |
| Connect (create) | `POST /integrations/instances` |
| Store / rotate credential (write-only) | `POST /integrations/instances/:id/credentials` |
| Test connection | `POST /integrations/instances/:id/test` |
| Enable / disable | `POST /integrations/instances/:id/{enable,disable}` |
| Revoke credential / disconnect / reconnect | existing routes (confirmed in a dialog) |
| Inspect history | `GET /integrations/instances/:id/history` |
| **Provider readiness (R4)** | `GET /integrations/readiness` |
| **Run a market-data verification (R4)** | `POST /integrations/market-data/checks` `{instrument, instanceIds}` (CSRF-protected BFF write, strict body) |
| **Verification history (R4)** | `GET /integrations/market-data/checks` |

The test-result message now distinguishes three cases:
- "data flow was not measured" (`receivingData: null`);
- "authenticated, but no data was delivered" (`false`);
- a plain pass (`true`).

## 3. Rules that hold

- **No fake success.** Every value comes from the backend; the browser infers nothing. A connection that never proved data says "never".
- **Credentials never reach the browser.** The relay schemas have no field that could carry one (strict zod; undeclared fields stripped). Readiness lists credential NAMES only. The e2e test searches every hub response for the capture run's credential values.
- **Admin approvals stay separate.** The routes are private (`integrations:*` permissions); an administrator receives 404. Licence approvals stay in the administrator's news-approval flow.
- **Same provider twice** is refused in the browser before any request and again on the server (VALIDATION `same_provider`).

## 4. States and widths

- DataRegion states: loading, empty, error, denied. Verdict badges carry `data-verdict`.
- Verified at 1440, 1280, 1024, 820, 390 and 320 px in dark and light themes: no horizontal page scroll and no axe violations (WCAG 2.0/2.1/2.2 AA) in the two new sections, the open provider details and a verification result (`frontend/e2e/r4IntegrationHub.spec.ts`).
