# TWINS Integration Hub: transformation report

Date: 2026-11-17. Branch `feat/master-build`, HEAD `ef028ec`. Nothing was committed, pushed or deployed. No migration was run, no persistent service was restarted, and no external provider was contacted. The [audit](TWINS_INTEGRATION_HUB_AUDIT.md) holds the findings and the provider capability matrix.

## Outcome

The Integration Hub is now a marketplace of provider cards with a seven-step guided wizard per provider, a status system that separates "the sign-in works" from "real data has arrived", and an instant expert that explains any connection in plain words. It is built entirely on the existing control plane: the same 18 routes, the same vault, the same audit trail.

**Backend changes: none.** The audit found nothing missing that the experience needed, so nothing was added.

**What is proven and what is not.** Every flow below is proven against the end-to-end stub backend and offline fakes. No real provider has been contacted, so no real connection has been made or verified. That needs your credentials and your explicit go-ahead.

## The new hub

### Marketplace (the first view)

- **Eight categories** from the brief: Broker & Market Data, Telegram & Signal Sources, News & Research, AI Providers, Economic Data, Data Collection Services, Notifications, Historical Data Providers. A ninth, Sandbox, appears only where a deployment offers the simulated provider.
- **A card per provider**: a monogram and name, what it does, what TWINS uses it for, the plan it needs, your connection's status with its meaning, the last data verification, and one action (Connect, Configure or Reconnect).
- **Search**, a **category filter** with counts and a **status filter** (All, Connected, Needs attention, Not connected). Three key figures lead: your connections, verified, need attention.
- **Platform feeds** that only the operator can set up are hidden until asked for, carry no Connect button, and show the operator's steps.
- **Notifications and Historical Data Providers have nothing to connect.** The hub says so and links to where that need is met.
- No table and no sideways scroll in this view.

Provider monograms stand in for logos: official logos are trademarks and none is bundled.

### Guided wizard

| Step | What it does | Backed by |
|---|---|---|
| 1 Introduction | What the provider is, what TWINS uses it for, what it can never do | Manifest and guide text |
| 2 Requirements | What you need, the plan, how you sign in, licence note, when an administrator must act; documented cost and limits | Manifest and the readiness record |
| 3 Connect | Name the connection, then the provider's own sign-in (Kite, Upstox) or a write-only credential field | `POST instances`, `credentials`, `login/start`, `login/complete` |
| 4 Configure | The provider's own settings (Kite plan, FRED series, Telegram chats, Apify budget) and what the provider can and cannot do | `POST config`, readiness capabilities |
| 5 Test | The real provider-specific connection test, its result in words, a recovery guide on failure | `POST test` |
| 6 Verify | Real data: an index quote check for Kite; the test's own data for FRED and feeds; a real delivery for Telegram. Providers that cannot be verified say why | `POST market-data/checks`, last-data time, Telegram intake health |
| 7 Activate | Switch on or off, where TWINS uses the integration, revoke, disconnect, reconnect, history | `enable`, `disable`, `credentials/revoke`, `disconnect`, `reconnect`, `history` |

- Every step's state (done, next, later, not available) comes from the server. The wizard opens on the first unfinished step and moves on when the server confirms an action.
- Settings are split by need: what sign-in requires is asked in Connect, the rest in Configure. No data-category switches were invented; Configure offers exactly the settings each provider's manifest declares.
- Errors show a title, the server's reason in plain words, and whether a retry will help.
- "What is stored and proven" (field names, at most four trailing characters, expiry and its basis, last validation, last data) and the six raw lifecycle facts stay available under every step.

### Status system

| Status | Shown when the server says |
|---|---|
| Not connected | No connection exists |
| Setup required | The connection exists; configuration or credential is unfinished |
| Authentication pending | A credential is stored but no test has passed with it |
| Connected | A test passed. Used where data cannot be verified, and for the simulated provider |
| Verification required | A test passed; no real data is on record for the credential stored now |
| Verified | Real data was recorded at or after the moment the current credential was stored (or, for Telegram, the intake reports deliveries) |
| Data not flowing | The sign-in works, but the last data check or the test received no fresh data, or data is arriving late |
| Authentication expired | The server marked the credential expired or revoked, or its known expiry time has passed |
| Connection failed | The last test failed |
| Disconnected | You disconnected it |

Rules that hold: a simulated provider is never Verified; a provider TWINS cannot verify (Upstox, Dhan, Apify, the AI providers) is Connected at best; data recorded before a credential was replaced proves nothing about the new one.

### Integration Expert

- **Instant diagnosis (new).** For any connection it answers six questions from recorded facts: why it failed, which step is incomplete, whether authentication succeeded, whether real data is arriving, what to do next, and whether an administrator must act. No model is called, nothing is sent anywhere and nothing is changed. It is in the wizard ("Explain this connection") and on the Expert tab.
- **AI specialists (unchanged).** Still advisory and read-only, still refused until an administrator routes a model.

### Tabs

Integrations, News sources, AI workspace, Expert, Modules and Technical details share the page and are addressable (`/integrations#expert`). The technical tables (provider readiness, two-provider comparison) moved to Technical details.

## Trader and administrator

Unchanged and re-tested. A trader manages only their own connections. An administrator has no Integration Hub: no navigation entry, a "Not available to administrators" page on every tab, and 404 from every hub route. Provider availability, licence and source approval, AI models and routing, budgets and integration health stay on the administrator's own screens. No administrator control was added to the trader hub.

## Security

No security code changed. What the redesign preserves, and where it is tested:

| Requirement | State | Evidence |
|---|---|---|
| Encrypted storage, never revealed | Unchanged | 7 cipher unit tests; end-to-end checks that no secret is in the page, a URL, a response or browser storage |
| Nothing in URLs, logs or browser storage | Unchanged. The wizard holds a secret in memory only until it is sent | `integrations.spec`, `r41Onboarding.spec` |
| Sign-in state and callback validation | Unchanged: state bound to the connection, single use, 10 minutes; the code leaves the address at once | `r41Onboarding.spec` (replay, refusal, paste route) |
| User-level isolation | Unchanged | New: another user's connection answers 404 to reads, history and every action |
| Server-side authorisation | Unchanged | Administrator 404 on every route and tab |
| Audit of lifecycle changes | Unchanged (backend) | Backend tests, not re-run: see Limits |
| Disconnect and revocation | Unchanged. **The dialog now says what it does not do**: TWINS destroys its copy but does not cancel the token at the provider | `integrations.spec` |
| No secrets in chat | The Requirements step tells the person never to paste a key into a chat or an AI assistant | Component test |

## Test results

| Check | Before | After |
|---|---|---|
| Typecheck, lint | clean | clean |
| Frontend unit tests | 540 passed, 62 files | 574 passed, 63 files |
| Backend hub unit tests (unchanged code) | 116 passed | 116 passed |
| End-to-end, full suite, production build | 926 passed | 998 passed, 0 failed (27.8 min, final build) |

New tests:

- **33 unit tests** for the status rules, guides, wizard steps and instant expert, including every status, credential rotation, the unverifiable providers, Telegram and the simulated provider.
- **1 unit test** for search and filters. The hub screen's nine existing component tests were rewritten for the new flow and keep what they asserted.
- **12 end-to-end tests**: statuses on cards, the Verify step, tabs, isolation between users and roles, and every wizard step at 1440, 1024, 820 and 320px in both themes with no sideways scroll and no axe violation.
- **60 more accessibility-sweep cases**: the five new tabs at six widths in both themes.

Eight existing specs were updated because the flow changed on purpose (a wizard instead of a dialog and a panel). Each keeps what it asserted; none was relaxed. The stub backend now applies the real configuration rule (a configuration can be valid but incomplete).

### Provider-specific results

All against fakes; see the matrix in the audit for what each test can prove.

| Provider | Covered |
|---|---|
| Kite | Full wizard: create, store app secret, sign in, return, choose plan, test, verify, enable; paste route; refused code; replayed sign-in; disconnect and reconnect; Verified only after data is recorded |
| Upstox | Connected, never Verified; Verify step explains why and offers no check |
| Telegram | Expired token fails honestly; a working token is "Verification required", not Verified; webhook register, check and remove |
| FRED | Store, configure series, test, Verified, enable, search, track, collect |
| OpenRouter (AI) | Wrong key fails; right key is Connected, never Verified; catalogue refresh |
| RSS, Apify | News sources tab: existing source tests |
| Dhan, OpenAI, Anthropic | Status rules in unit tests; adapters in the backend unit tests. No end-to-end journey |
| Test provider | Full lifecycle including failure, expert explanation, revoke, disconnect, reconnect, history |

## Screenshots

In [hub-screens/](hub-screens/): the marketplace at 1440 and 320px in both themes, each of the seven steps, the instant expert, a verified connection, an unverifiable provider, a failed test, the disconnect dialog, the platform-feed dialog and the phone views. They show the stub backend's synthetic data. They are full-page captures, so the fixed top bar appears part-way down some of them.

## Limits and external requirements

- **No real provider was contacted.** Every status for a real provider is unproven until you connect one. That needs your credentials, the provider's plan, and your explicit authorisation for the external calls.
- **Your own broker connection does not feed the market screens.** It feeds the hub's checks only. Feeding the shared engines from a user's account is an open owner decision (tenancy, and Kite's redistribution terms). The Activate step says this.
- **Upstox data cannot be verified** until its index instrument keys are confirmed against Upstox's instrument list. **Dhan data cannot be verified** at all with the documented API. **Dhan's consent sign-in is not implemented**: paste a console token.
- **Apify and the AI providers have no free verification.** The only proof is a paid run or completion, which needs an administrator's approval and yours.
- **Disconnect does not cancel a token at the provider.** Broker tokens lapse daily; cancelling one sooner is done in the provider's console. Calling the providers' revoke endpoints would be new backend work.
- **Telegram needs a public HTTPS address** for this server, configured by the operator, before a webhook can be registered.
- **Notifications and historical data** have no provider to connect from the hub.
- **The status is derived in the browser** from fields the server returns. It is unit-tested, but another client would have to repeat the rule. Moving it to the server would change the API contract.
- **Official logos are not included.**
- **The backend's database integration suite was not re-run.** No backend file changed, and that suite migrates a test database, which was not authorised.
- **Chromium only**, and no screen reader was run, as before.
- **The persistent instance at `http://localhost:3300` still serves the previous build.** Updating it needs `twins-local.sh build-frontend` and `up`, which restarts its services; that was left for your permission. The demo at `http://localhost:3100` shows the new hub.

## Files changed

Backend, migrations, infrastructure, scripts: **none**.

- **New source (6):** `frontend/src/components/integrations/` `hubModel.ts`, `IntegrationCards.tsx`, `ConnectionWizard.tsx`, `ExpertBrief.tsx`, `useHubEvidence.ts`, `badges.tsx`.
- **Changed source (5):** `IntegrationHubScreen.tsx` (rewritten), `ProviderReadiness.tsx` and `SourceManager.tsx` (one import each; `CheckResult` exported), `frontend/src/api/integrationHooks.ts` (connections are re-read after a data check), `frontend/src/styles/desk.css` (hub styles).
- **New tests (3):** `hubModel.test.ts`, `frontend/e2e/hub.ts`, `frontend/e2e/hubExperience.spec.ts`.
- **Changed tests (12):** `IntegrationHubScreen.test.tsx`, `ConnectionSetup.test.tsx`, `SourceManager.test.tsx`; end-to-end `integrations`, `r41Onboarding`, `r4IntegrationHub`, `providerPanels`, `experts`, `aiGovernance`, `marketplace`, `sources`, `responsive-a11y`; and `stubBackend.mjs`.
- **Documents:** this report, the audit, `hub-screens/`.

## Commands executed

```
git status / git rev-parse           # state recorded first; nothing staged, stashed or reset
pkill -f "next dev -p 3100"          # demo dev server paused: it shares the build directory
cd frontend
npx tsc --noEmit -p . ; npx eslint .
npx vitest run
npm run build && npm run prepare:standalone      # repository build only; the persistent copy was not touched
npx playwright test                              # against the stub backend
cd .. && npx vitest run tests/unit/integrations  # backend hub unit tests, no database
(cd frontend && TWINS_API_BASE_URL=http://127.0.0.1:4000 TWINS_COOKIE_MODE=dev npx next dev -p 3100 -H 127.0.0.1)   # demo dev server restarted
```

Not executed: any migration, any command against the persistent database or its services, the demo setup script, any call to a provider.
