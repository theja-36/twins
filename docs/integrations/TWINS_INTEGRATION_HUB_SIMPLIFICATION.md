# TWINS Integration Hub: user-experience simplification

Date: 2026-11-17. Branch `feat/master-build`, HEAD `ef028ec`. Frontend only. Nothing was committed, pushed or deployed. No migration was run, no persistent service was restarted, no credential or Keychain item was touched, and no external provider was contacted.

This follows the [transformation report](TWINS_INTEGRATION_HUB_REPORT.md) of the same day. That work made the hub functional; this work makes it simple. The [audit](TWINS_INTEGRATION_HUB_AUDIT.md) and its provider capability matrix are unchanged, because no provider capability changed.

## Outcome

The hub now follows three rules: simple by default, details only when needed, one action at a time.

- **Default view:** the heading "Connect your services", one sentence, a search box, category filters and provider cards. The statistics row, the status filters, the category headings with their descriptions and the platform-feed notice are gone from this view.
- **Cards:** five things each: a brand mark, the name, one sentence, the status and one button.
- **Navigation:** two primary views, Integrations and Connection activity. Everything technical is one level down under Advanced.
- **Wizard:** one step on screen, with one primary action, Back and Close. Only the steps that apply to a provider are listed.
- **Statuses:** six plain labels. The precise status and its technical reason open on request.
- **Help:** short and contextual. The Integration Expert's first answer is "what happened" and "what to do next".

No backend file, route, permission or API contract changed. Every one of the 18 integration routes is used exactly as before.

**What is proven and what is not.** Everything below is proven against the end-to-end stub backend. No real provider has been contacted, so no real connection has been made or verified. The persistent instance at `localhost:3300` was updated to this build on your authorisation at 14:55 UTC; its signed-in view has not been seen by anyone but you.

## Before and after

| | Before | After |
|---|---|---|
| Page heading | "Integration hub", three sentences | "Connect your services", one sentence |
| Top of the default view | Six equal tabs, three statistics, search, four status filters, ten category chips with counts, a platform-feed notice | Two tabs and a quiet "Advanced", search, one row of category filters |
| A card | Mark, name, description, "TWINS uses it for", "Plan needed", last verification, status with its meaning, up to three buttons | Mark, name, one sentence, status, one button |
| Categories | Nine headed sections, each with a description, empty ones included | A filter row listing only categories that have something to connect |
| Wizard steps | Seven for every provider, two of them reading only | Four to six, only those that apply |
| A wizard step | Status line with server state and provenance, seven step tiles, the step, then credential facts and technical state always on screen | Simple status, a slim step row, the step and its one action; the rest behind four closed disclosures |
| Connection name | Typed by the person | Offered; the person may change it |
| Statuses | Ten | Six, with the ten kept in the details |
| Connection history | A table at the bottom of the last wizard step | Its own view, in plain sentences, across all connections |

## The default view

A card's sentence says what the provider is for and nothing else. The status badge uses one of the six labels below. The button is the one thing to do next:

| Card status | Button |
|---|---|
| Not connected | Connect |
| Not connected (you disconnected it) | Reconnect |
| Connecting, Verification needed | Continue |
| Connected, Verified | Manage |
| Needs attention | Fix |

Your own connections are listed first. The practice provider carries a SIMULATED tag on its card so synthetic data is never mistaken for real data.

Brand marks are tinted monograms. Official logos are trademarks and none is bundled.

## Statuses

The six labels group the ten precise statuses. Grouping never upgrades a status: only the precise status Verified is shown as Verified, and that still requires the server's own record of real data received with the credential stored now.

| Label | Precise statuses it covers | Short reason shown beside it |
|---|---|---|
| Not connected | Not connected; Disconnected | "Not set up yet." / "You disconnected this." |
| Connecting | Setup required; Authentication pending; a test in progress | "Setup is not finished." / "Saved, but not tested yet." |
| Connected | Connected | "Your sign-in works." |
| Verification needed | Verification required | "Your sign-in works. Data has not been checked yet." |
| Verified | Verified | "Real data has been received." |
| Needs attention | Data not flowing; Authentication expired; Connection failed | The reason, in one sentence |

A provider TWINS cannot verify (Upstox, DhanHQ, Apify, the AI providers) and the practice provider have no Verify step and stop at Connected. "View data details" says why.

## The wizard

| Step | Shown when | The one action |
|---|---|---|
| Start | Always | Get started |
| Connect | Always | Create connection, then Save securely or Sign in with the provider |
| Settings | The provider has settings beyond what sign-in needs | Save settings |
| Test | Always | Test connection |
| Verify | TWINS can prove real data for the provider | Run data check |
| Turn on | Always | Turn on |

The Connect step asks for one thing at a time: a setting sign-in depends on, then the key or app secret, then the provider's own sign-in. The provider sign-in is not offered until what it needs is saved. After each successful action the wizard moves to the step the server says is next.

When a connection is set up and on, the steps disappear and the screen says so, with a Done button. Further actions are under "More options".

## Progressive disclosure: where everything went

Nothing was removed. Each item is one click away, closed by default.

| Question | Control | What it holds |
|---|---|---|
| What does this integration do? | Learn more | What the provider is, what TWINS uses it for, the plan, how sign-in works, the licence note, the full requirement list, the provider's documentation |
| Why does TWINS need this permission? | Explain permissions | What TWINS may and may not do, authentication, rate limits, cost, paid operations, capabilities |
| Why did the connection fail? | Show troubleshooting | What happened, what to do next, whether an administrator must act; "Show all answers" opens the six full answers |
| What data is being received? | View data details | The precise status and its meaning, the server state and provenance, the verification record, where TWINS uses the connection, stored fields and expiry, the last test with its error code, capabilities, the six technical dimensions |
| What else can I do? | More options | Test again, change the credential or sign in again, change settings, check data, turn off, add another connection, revoke the credential, disconnect |
| Provider tools | Webhook and deliveries / Models / Series and data | The Telegram, AI provider and FRED panels, unchanged |
| How do I set up the provider's app? | How to set up your app | The provider's steps and the redirect address |

## Navigation

| View | Address | Contents |
|---|---|---|
| Integrations | `/integrations` | Cards and the wizard |
| Connection activity | `#activity` | What happened to your connections, newest first, in plain sentences; "Technical record" opens the full event table |
| Advanced | `#advanced` | A list of the seven tools below (Web intelligence added 20 Nov 2026) |
| News sources | `#news` | Unchanged |
| Web intelligence | `#web` | Self-hosted Crawlee crawler: website list with one status each, then per source the setup steps, rules (preview, versions, approval), crawls and holds. See `docs/twins/WEB_INTELLIGENCE_CRAWLEE_2026-11-20.md` |
| AI workspace | `#ai` | Unchanged |
| Integration Expert | `#expert` | The instant diagnosis with all six answers, and the AI specialists, unchanged |
| Open-source modules | `#modules` | Unchanged |
| Technical details | `#details` | Provider readiness and market-data verification, unchanged |
| Platform feeds | `#feeds` | Operator-managed feeds and their set-up steps; where notifications and historical data are handled |

Existing links to `#news`, `#ai`, `#expert`, `#modules` and `#details` keep working. While a wizard is open the hub's tabs step aside.

## What was preserved

| Area | State |
|---|---|
| Backend routes | All 18 used unchanged; no backend file edited |
| Provider adapters, capabilities, verification rules | Unchanged |
| OAuth and Kite sign-in, state and callback handling | Unchanged; the one-time code still leaves the address at once |
| Credential vault | Unchanged; fields stay write-only password fields, sent once, then cleared |
| Ownership and permissions | Unchanged; another user's connection and an administrator still receive 404 |
| Audit trail | Unchanged; the activity view only reads the existing history route |
| Evidence-based status | Unchanged rule; the six labels only group the ten |
| Integration Expert | Unchanged capabilities; shorter first answer |
| Admin and trader separation | Unchanged; every hub address shows "Not available to administrators" to an administrator |
| Trading logic, risk controls, capital allocation, approvals, live-trading lock | Not touched |

## Two defects found and fixed during this work

Both existed only in this unfinished work and were never in a build served at `localhost:3300`.

- **One click could do two things.** Clicking "Get started" could also submit the next step's form in the same click, creating a connection under the offered name before the person saw the form. The cause was a reused button element becoming a submit button mid-click. Each primary button now has its own identity, and a unit test asserts that the clicked button is replaced and nothing is sent.
- **The Connect step could ask for too much.** For a provider with its own sign-in page, it demanded the settings that only that page needs (for Upstox, the client id and redirect URL) before offering the credential form. That blocked pasting a token, which needs neither and worked before. The step now asks first only for settings the provider marks as required, and never once the server counts the credential as ready. Three unit tests cover it.

## Validation

| Check | Before this work | Result |
|---|---|---|
| Typecheck, lint | clean | clean on the final source |
| Hub unit tests | 97 | 111 passed on the final source |
| All frontend unit tests | 574 | 588 passed on the final source (exit code 0) |
| End-to-end suite, build before the last fix | 998 | 1034 passed, 0 failed (32.5 min) |
| End-to-end suite, final build | | 1033 passed, 1 failed (33.9 min, exit code 1) |
| The failed spec file re-run on the same build | | 4 passed, 0 failed (19.9 s, exit code 0) |

**The one failure in the full run.** `security.spec.ts:11` (no CSP violation on sign-in, the shell, the account page, the design gallery and the Stage 09.3A screens) failed with `ENOSPC: no space left on device` while Playwright closed the browser context and wrote its artifacts. No assertion failed and the test does not open the hub. The disk had run out: a full run accumulates several GiB of temporary trace artifacts and releases them when it ends (measured on a second, identical run: 4.2 GiB after 19 minutes, 0 after it finished). With space free again, the whole spec file was re-run against the same build (`n8KPE-4WQML3h99_60aUg`): 4 passed, 0 failed. So every one of the 1034 tests has passed on the final build, in two runs rather than one.

What the end-to-end suite covers for the hub:

- **Trader and administrator access.** Another user's connection answers 404 to reads, history and every action, and is absent from that user's cards and activity. An administrator gets 404 on every hub route and "Not available to administrators" at every hub address.
- **Provider flows.** The practice provider's full lifecycle; Kite through its own sign-in, the pasted redirect address, a refused code and single use; Telegram, FRED and OpenRouter through their panels; Upstox's unverifiable state.
- **Wizard navigation.** Every step, Back, Close, the automatic move to the server's next step, and one primary action on every step.
- **Failure and recovery.** A wrong key, an expired token, a refused sign-in, missing credential storage, turning on before a test, revoke, disconnect and reconnect.
- **Responsive and accessible.** Cards, every wizard step, every disclosure opened, activity and Advanced at 1440, 1024, 820 and 320px in both themes, with no sideways page scroll and no axe violation.
- **Secrets.** No secret in the page, a URL, a response or browser storage.

## Screenshots

Before: [hub-screens/](hub-screens/). After: [hub-screens-simple/](hub-screens-simple/). They show the stub backend's synthetic data. Full-page captures show the fixed top bar part-way down some of them.

| View | Before | After |
|---|---|---|
| Default view | [hub-marketplace.jpg](hub-screens/hub-marketplace.jpg) | [hub-marketplace.jpg](hub-screens-simple/hub-marketplace.jpg) |
| Default view, phone width, dark | [hub-marketplace-320-dark.jpg](hub-screens/hub-marketplace-320-dark.jpg) | [hub-marketplace-320-dark.jpg](hub-screens-simple/hub-marketplace-320-dark.jpg) |
| With connections | [hub-cards-connected.jpg](hub-screens/hub-cards-connected.jpg) | [hub-cards-connected.jpg](hub-screens-simple/hub-cards-connected.jpg) |
| Connect step | [hub-step-connect.jpg](hub-screens/hub-step-connect.jpg) | [hub-step-connect-1440.jpg](hub-screens-simple/hub-step-connect-1440.jpg) |
| Verified | [hub-wizard-verified.jpg](hub-screens/hub-wizard-verified.jpg) | [hub-wizard-verified.jpg](hub-screens-simple/hub-wizard-verified.jpg) |
| Failed test | [hub-wizard-test-failed.jpg](hub-screens/hub-wizard-test-failed.jpg) | [hub-wizard-test-failed.jpg](hub-screens-simple/hub-wizard-test-failed.jpg) |
| Wizard on a phone | [hub-phone-wizard.jpg](hub-screens/hub-phone-wizard.jpg) | [hub-phone-wizard.jpg](hub-screens-simple/hub-phone-wizard.jpg) |
| History | [hub-wizard-history.jpg](hub-screens/hub-wizard-history.jpg) | [hub-activity.jpg](hub-screens-simple/hub-activity.jpg) |

After only: every step at 1440 and 320px, all details opened, Advanced, platform feeds.

## Readiness for `localhost:3300`

Ready to be built and served, on the evidence above, under these conditions:

1. **Your explicit go-ahead** for `build-frontend` and `up`. `up` restarts the instance's services.
2. **Disk space.** The data volume is 95% full (about 12 GiB free at the time of writing). `build-frontend` writes roughly 0.5 GiB twice, which fits. Do not run a full regression at the same time: it needs several GiB of temporary space, and a full disk is a risk to the running database.
3. **The same safeguards as the last update:** prove no migration is pending before `up`, and compare a before and after fingerprint of the database, accounts, sessions, Keychain and containers.

What is established: no backend file, route, BFF schema, API client, page route or dependency changed since the build now served there; the 68 migration files on disk are the same 68 recorded as applied; no uncommitted file is missing; the final build passes typecheck, lint, all 588 unit tests and all 1034 end-to-end tests.

What is not established: how the hub looks at `localhost:3300` while signed in. That needs one of your real accounts.

## Limits

- **`localhost:3300` serves this build since 2026-11-17 14:55 UTC** (built 14:54:40 UTC, all 57 static files byte-identical to the tested build). No migration was applied; the only database change was the process heartbeat rows.
- **Not seen against the real backend while signed in.** The suite uses a stub backend. Signing in at `localhost:3300` needs one of your real accounts, which this work never uses.
- **Statuses are still derived in the browser** from fields the server returns, as before.
- **"Connected" does not mean "on".** A connection that passed its test but is switched off reads Connected with a Manage button; opening it shows "Turn it on".
- **No real provider was contacted.** Wording for real providers' failures comes from the existing failure guide and has not been seen against a live refusal.
- **Chromium only**, as for the rest of the end-to-end suite.

## Files changed

Source, all under `frontend/src`:

- Rewritten: `components/integrations/IntegrationHubScreen.tsx`, `ConnectionWizard.tsx`, `IntegrationCards.tsx`, `ExpertBrief.tsx`, `badges.tsx`.
- New: `components/integrations/ConnectionActivity.tsx`.
- Edited: `components/integrations/hubModel.ts` (six labels, short copy, applicable steps, activity sentences, offered names), `ConnectionSetup.tsx` (sign-in panel, set-up help, permissions), `styles/desk.css` (the hub block).

Tests:

- Unit: `IntegrationHubScreen.test.tsx` (rewritten), `hubModel.test.ts`, `ConnectionSetup.test.tsx`.
- End-to-end: `e2e/hub.ts`, `hubExperience.spec.ts`, `integrations.spec.ts` (rewritten); `r41Onboarding.spec.ts`, `providerPanels.spec.ts`, `aiGovernance.spec.ts`, `experts.spec.ts`, `responsive-a11y.spec.ts` (adapted).

Documents: this file and `docs/integrations/hub-screens-simple/`.

Not changed: anything under `apps`, `packages`, `services`, `scripts`, `tools`, `infrastructure`, `tests`, and the end-to-end stub backend.

## Commands

```
cd frontend
npm run typecheck
npm run lint
npx vitest run
npm run build && npm run prepare:standalone
npx playwright test
```

The end-to-end suite is the project's own harness. It starts a throwaway server from the build with a stub backend on `127.0.0.1:3100` (the port is fixed in `frontend/playwright.config.ts` and in three existing assertions) and stops it when the run ends. It is not the demo instance and uses none of its API or data. The demo's frontend dev server was stopped before the first build, because it shares the build directory, and was left stopped. Nothing was run against `localhost:3300`.
