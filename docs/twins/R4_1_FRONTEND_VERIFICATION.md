# R4.1 frontend verification

**How it was verified:** the production build of the frontend (Next standalone) in a real browser, through the real BFF (strict relay schemas, CSRF-protected writes), against the stub backend. The stub plays both the TWINS API and the provider; nothing contacts a real provider and every value is synthetic.

## 1. What a person can now do entirely in the Integration Hub

| Action | Where | Before R4.1 |
|---|---|---|
| See the provider, its description, licence note | Catalogue | yes |
| See permissions, cost, rate limits, paid operations, capabilities | **Connection panel → "Permissions, cost and limits"** | separate table only |
| Follow setup steps with one NEXT step | **Connection panel → setup steps** | no |
| Configure | Wizard and panel | yes |
| Store a credential (password fields, write-only) | Panel | yes |
| **Sign in with the provider (Kite, Upstox)** | **Panel → "Sign in with …"** | no: terminal script |
| **Return from the provider and have the token stored** | **Automatic on `/integrations`; or paste the redirect address** | no |
| Test the connection, with a VALIDATING state | Panel | test yes; state no |
| See status, the six dimensions, data provenance | Panel | yes |
| **See stored fields, last four characters, stored time, expiry and basis** | **Panel → credential facts** | no |
| **See last validation and last data receipt** | **Panel → credential facts** | per provider only |
| Error diagnostics in plain words | Panel | yes; sign-in reasons added |
| Enable, disable | Panel | yes |
| Rotate, revoke (confirmed), disconnect (confirmed), reconnect | Panel | yes |
| Sync controls | FRED "Collect now", news "Collect", Telegram webhook, AI catalogue refresh | yes |
| Verify market data read-only | Market data verification | yes; unconfirmed instrument keys are now not offered |

## 2. The sign-in flow as tested in the browser

1. Create a Kite connection: plan and the public API key.
2. The panel says what is missing ("Save these first: credential “API secret”") and the sign-in button is disabled.
3. Store the API secret. The panel shows "API secret · ends …WXYZ"; the test button stays disabled because there is no token to test.
4. "Sign in with Zerodha Kite Connect" produces a link to Zerodha's own page. Its address holds only the public key and the state.
5. The provider's redirect to `/integrations?request_token=…&state=…` is reproduced. The hub completes the sign-in, replaces the page with a clean load, opens the connection and shows "Signed in."
6. The panel shows the expiry ("VALID UNTIL … 06:00 IST", "the earliest it can stop working") and the status stays AUTHENTICATION PENDING.
7. Test connection → passed; last validated and last data received are filled; Enable → RECEIVING DATA; all five steps DONE.

Checked at the end of that test: the API secret is in no page content, address, browser store or response; the one-time token is in no page content or store, and the only address that ever carried it is the provider's redirect to the hub page.

Also tested:
- a provider refusal stores nothing;
- a used sign-in cannot be replayed;
- a pasted redirect address completes a fresh sign-in;
- disconnect removes the stored-field list, the expiry and the sign-in section; reconnect starts clean;
- the two sign-in routes need the CSRF token, accept only their exact bodies and answer 404 to an administrator, all before the backend is reached.

## 3. Accessibility and layout

| Check | Result |
|---|---|
| Widths | 1440, 1280, 1024, 820, 390, 320 px |
| Themes | dark and light |
| Stages per combination | created; secret stored; sign-in started; signed in |
| Horizontal page scroll | none at any stage |
| axe (WCAG 2.0 A/AA, 2.1 A/AA, 2.2 AA) on the connection panel | no violations |

Other points:
- setup steps are an ordered list; the current step carries `aria-current="step"`;
- every form field has a label; one-time codes and secrets use password fields with autocomplete off;
- results are announced with `role="status"`, refusals with `role="alert"`;
- destructive actions (revoke, disconnect) ask for confirmation in a dialog;
- no raw stack trace or provider message is shown: fixed codes are mapped to plain sentences.

## 4. Tests

| File | Tests | Kind |
|---|---|---|
| `frontend/src/components/integrations/ConnectionSetup.test.tsx` | 17 | jsdom, fetch double |
| `frontend/src/bff/r41.relay.test.ts` | 5 | real relay handler, fetch double |
| `frontend/e2e/r41Onboarding.spec.ts` | 15 (3 flows + 12 width × theme) | real browser, production build, stub backend |
| Pre-existing hub tests (`IntegrationHubScreen`, `ProviderReadiness`, `integrations.spec`, `r4IntegrationHub.spec`, `providerPanels.spec`) | unchanged, all passing | as before |

## 5. Limits of this verification

- **Upstox sign-in was not driven in the browser.** The stub offers the Kite sign-in only. Upstox uses the same panel, hooks and routes; its exchange is covered by the unit and real-PostgreSQL tests.
- **The provider's own page was never opened.** The redirect back was reproduced by navigating to the address the provider would use.
- **The stub is not the real API.** The real service is exercised by the real-PostgreSQL tests; the stub follows the same rules for the browser.
- **No real provider sign-in has been performed.** The redirect address must be registered in the provider's developer console as `<hub address>/integrations`; that step can only be confirmed with a real app.
