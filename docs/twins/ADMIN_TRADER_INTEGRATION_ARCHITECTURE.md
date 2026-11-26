# Admin and trader integration architecture: correction report

**Date:** 26 November 2026, about 01:00 to 01:45 UTC.
**Directive:** "TWINS — Admin & Trader Integration Architecture Correction".
**Status: DEPLOYED to `localhost:3180` on 26 November 2026 at 08:50:04 UTC**, on the owner's instruction "Deploy only the necessary API and frontend services". The deployment readiness review, the backup and the verification are in section 11.
- Only the API and the web app were restarted.
- There is no migration, and no data changed.
- Nothing is committed or pushed.
- No Kite, Telegram or Apify call was made with anyone's credentials.

## 1. Summary

| Area | Before | After (repository) |
|---|---|---|
| **Kite** | A trader could connect their own Kite app and sign in. The account-read code (`brokerAccount` module) existed, but **no route or screen** used it. The hub showed admins and traders the same tool list. | **My Zerodha account**: the trader presses a button and reads their own profile reference, funds and margins, holdings and positions, read-only. It works only on their own connection with their own token. Another trader and an administrator get `NOT_FOUND`, and Kite is never called for them. An expired token is refused before any request. The administrator gets a separate **Kite platform policy** view, which shows the policy only: no credential and no trader's data. |
| **Telegram** | Admin-managed SIGNAL and NEWS channel registry with a fixed purpose. Capture status was shown. Reconnecting was never explained in place. | Same architecture: one platform TDLib session, no duplicates. The screen now says **how to reconnect** when the capture client is stale, failed or signed out. It also says that one platform account reads for everyone and that traders do not connect Telegram. |
| **Apify** | Connect once. Request approval for an Actor typed by hand (`username~name`), with a frozen input and hard caps. An administrator decides, then collection runs. | **Actor discovery** sits in front of that flow. A Store search and an Actor's details are **GET only**. Each result shows the publisher, use counts, Apify's own pricing events, the sites it names checked against TWINS's permission register, a verdict that is never "approved", and its approval status. **Use in a request** only fills in the existing approval form. Nothing runs, nothing is approved, and nothing is reserved. |
| **Navigation** | One shared Integration Hub. Its Advanced list offered the administrator's tools to traders, and the server then answered 404. | The hub knows the role. A trader sees only their own tools. An old `#news`, `#telegram`, `#ai` or `#kite-policy` link says "administrator tool" and requests nothing. The administrator also sees a note explaining the separation. |
| **Database** | 86 migrations. | **No change**: no migration, no new table, no new column. |

## 2. Gap analysis (what was checked, and the verdict)

### 2.1 Kite: can one administrator-configured Kite app serve every trader?

**No.** A Kite Connect app belongs to one Zerodha client:
- Answers on Zerodha's developer forum state that Kite Connect is provided for a single user.
- Signing in with another client ID on the same app is refused: "The user is not enabled on the app".
- The official Kite Connect v3 pages that were checked say nothing about multi-client platforms. A platform must ask Zerodha directly.

A design in which the administrator registers one app and every trader signs in through it would fail at Zerodha's sign-in for every trader but one. TWINS therefore keeps the existing model:

| Concern | Owner | Where |
|---|---|---|
| Kite app (API key, API secret) | **each trader**, in their own Kite developer console | the trader's own `integration_instances` row (config) plus `integration_credentials` (sealed envelope) |
| Daily access token | **each trader**, from their own sign-in on Zerodha's page | the same row. It is sealed with the trader's own AAD and expires at 06:00 IST, applied by the expiry sweep on load. |
| Reading the account | **the trader only** | `GET /integrations/instances/:id/broker-account`, under owner-only RLS (`user_id = twins_bound_user_id()`) |
| Platform policy: read-only, redirect address, expiry, rate limit, diagnostics, audit | **administrator** | the Kite platform policy view (static, from the catalogue manifest) plus Data Sources and the Audit Trail |
| Platform market data (option and quote feed) | **administrator**, as the feed owner, on their own Kite connection | unchanged (D3/D13/D15 owner feed) |

This was already enforced at four levels:
1. **Database:** owner-only RLS on `integration_instances` and `integration_credentials`. `scope` is constrained to `'USER'`. No administrator bypass exists.
2. **Service:** every load goes through `IntegrationService.load` under the bound session.
3. **API:** D25. A trader may create only their own broker connection, and the catalogue shows a trader only broker providers.
4. **User interface:** the hub lists only the caller's own connections.

The new account read uses the same path. It added no shared token and no administrator read path.

### 2.2 Telegram: is the TDLib session per trader?

**No, and it should not be.** The current setup:
- One TDLib capture client runs on the platform owner's own Telegram account, through the launcher-managed container and the local egress proxy.
- The channel registry (`telegram_channels`, migration 0083, ADR-030) is administrator-managed. Each channel's purpose is SIGNAL **or** NEWS, fixed for life by a database rule.
- The browser never signs in to Telegram. The account owner runs `telegram-capture login` and `telegram-capture start` in their own terminal.
- Per-trader TDLib sessions would mean one Telegram login per trader on the platform. That is a duplicate-session design this directive asks to avoid. It would also mean holding traders' Telegram sessions. Not recommended, not built.
- Private channels are read only when the authorised account is a member. A refused check becomes `ACCESS_DENIED`, and nothing is collected.

**UX gaps found and closed:** the screen said what a stale, failed or signed-out client meant, but not how to reconnect. It now says how. It also states that the account is the platform's and that traders do not connect Telegram here.

**UX already present** (verified in `TelegramChannels.tsx` and its tests):
- capture authorisation status, with the last contact time, the number of channels watched, the flood-wait deadline and the last error code;
- separate Signal and News tabs, with "Add a signal channel" and "Add a news channel";
- verification by the capture client ("Check access again");
- the last message time and the last check time;
- errors, pause, history import and removal with a required reason.

### 2.3 Apify: connect once, discover, approve, then run

Already present before this work:
- one Apify connection per administrator;
- an approval request carrying a frozen input, an output map and hard caps (max items, max USD per run, timeout);
- an administrator's decision;
- collection that refuses an unapproved Actor with `ACTOR_NOT_APPROVED`;
- the run started once (never retried) with Apify's own `maxTotalChargeUsd`;
- platform and monthly budget reservations;
- output into the evidence ledger (`news_evidence`) with provenance.

**Gap:** no discovery. An administrator had to know an Actor's `username~name`, and nothing showed its pricing, publisher, input schema or the sites it scrapes.

**Built:** a GET-only discovery layer, described in section 4.3.

### 2.4 Navigation

**Gap:** the shared hub offered every Advanced tool to a trader, and the server answered 404 for the administrator's ones.

**Fixed** by passing the role to the hub. No new route was added: route counts are pinned in many tests, and the existing administrator screens already exist.

| Directive item | Where it is |
|---|---|
| **Admin:** provider configuration | Integration Hub, Integrations tab: platform providers (D25: only an administrator can create them) |
| **Admin:** Kite app configuration | Integration Hub, Advanced, **Kite platform policy** (new). The administrator's own feed connection is on the Integrations tab. |
| **Admin:** Telegram shared sources | Integration Hub, Advanced, Telegram channels |
| **Admin:** Apify account and Actor discovery | Integration Hub, Advanced, News sources, the Apify connection, **Discover actors** (new) |
| **Admin:** integration health | Integration Hub, Advanced, Source monitoring; plus `/admin/data-sources` |
| **Admin:** permissions and audit logs | `/admin/users`, `/admin/audit`, `/admin/news-approvals` |
| **Trader:** My Zerodha account | Integration Hub, the trader's own Kite connection, **My Zerodha account (read-only)** (new) |
| **Trader:** my Telegram connections | **not offered.** The platform has one Telegram account (section 2.2). What its channels yield reaches a trader only through distribution (D27). |
| **Trader:** my portfolio, holdings and positions | broker reads in My Zerodha account (new); TWINS's paper portfolio stays at `/portfolio` and is separate |
| **Trader:** my market intelligence | the existing trader screens (`/signals`, distributed candidates) |

## 3. Architecture, before and after

```
BEFORE                                                   AFTER (repository)
Trader ──► /integrations (all tools listed)              Trader ──► /integrations (own tools only)
   └─ own Kite connection: sign in, test                    └─ own Kite connection: sign in, test,
                                                               My Zerodha account ──► GET …/broker-account
                                                                   └─ IntegrationService.brokerAccount (RLS: own row only)
                                                                      └─ Kite GET /user/profile, /user/margins,
                                                                         /portfolio/holdings, /portfolio/positions
Admin  ──► /integrations                                 Admin  ──► /integrations (+ role note)
   ├─ Telegram channels (SIGNAL | NEWS)                     ├─ Telegram channels (+ how to reconnect)
   ├─ News sources ─ Apify: type username~name ─►           ├─ News sources ─ Apify: Discover actors
   │    approval request ─► admin decides ─► collect        │    GET …/actor-store (Store search)
   │                                                        │    GET …/actor-store/detail (Actor + input schema)
   │                                                        │    "Use in a request" ─► the SAME approval request ─►
   │                                                        │    admin decides ─► collect (unchanged)
   └─ own Kite (feed owner)                                 ├─ Kite platform policy (static; no credential)
                                                            └─ own Kite (feed owner, unchanged)
```

## 4. What changed, by area

### 4.1 Kite: My Zerodha account

- **Adapter** (`apps/api/src/integrations/adapters/kite.ts`): it now has the `AccountCapable` capability (`contract.ts`). Its `account(ctx)` makes four GETs: profile and margins from `packages/kite` `getAccountSnapshot`, holdings and positions from `brokerAccount.ts` `readKitePortfolio`.
  - The Kite package guard is unchanged: no `/portfolio`, `/orders`, `/gtt` or `/margins` string in `packages/kite`.
  - The portfolio paths live only in `brokerAccount.ts`, under its own repository-wide guard.
  - A profile `SESSION_INVALID` maps to `CREDENTIAL_EXPIRED`.
- **Service** (`IntegrationService.brokerAccount`):
  1. checks the rate limit and loads the caller's own instance under RLS;
  2. refuses `credential_expired` **before any request** when the token is expired or past its cutoff;
  3. requires an enabled, authenticated connection;
  4. opens the secret, makes the read with a 30 s timeout, then wipes the secret;
  5. audits `INTEGRATION_ACCOUNT_READ` with `{providerId}` only.
- **Route:** `GET /integrations/instances/:id/broker-account` (`integrations:read`, `cache-control: no-store`). Catalogue entry `integrations.brokerAccount` (PRIVATE).
- **Relay:** a strict zod schema. Profile fields are limited to a 12-hex account reference, the user type, broker, exchanges, products, order types and demat consent. Name, e-mail and user ID are never forwarded, and a raw ID in place of the hash is refused (502).
- **Screen:** `BrokerAccountPanel` on the trader's own Kite connection.
  - Kite is read only when the person presses "Read my account".
  - It shows read-only tables. A refused part is explained in words, and an expired token says "sign in to Kite again".
  - It has no trading control and does not feed paper trading.
- **Administrator view:** `KitePlatformPolicy` (Advanced, Kite platform policy). It shows:
  - the per-trader model and the read-only mode;
  - the redirect address each trader registers;
  - the 06:00 IST daily expiry;
  - the per-person rate limit (12 a minute, the service default);
  - links to Data Sources and the Audit Trail.

  It has no input and no button, and it shows no trader's data.

### 4.2 Telegram

- `TelegramChannels.tsx`: adds reconnect guidance for STALE, ERROR and LOGGED_OUT, plus the shared-account note. Nothing new can be pressed: reconnecting stays a terminal step for the account owner.
- No backend change.

### 4.3 Apify Actor discovery

- **Client** (`adapters/apify.ts`):
  - `storeSearch(q)` makes **one GET** to `/v2/store`. The search pattern is checked first, and there are at most 20 results.
  - `actorDetail(id)` makes **two GETs**: `/v2/acts/{id}` and `/v2/acts/{id}/builds/default`.
  - Both are parsed field by field and bounded: id, name, username, title, description, categories, an `apify.com` URL only, verified flag, users, runs, rating, pricing model and charge events (the FREE tier when tiered), default run options, and an input schema of at most 60 fields.
  - Anything undeclared is dropped.
  - No run, POST, `/runs`, `/run-sync` or `/call` path exists in discovery.
- **Site register** (`apps/api/src/news/actorReview.ts`): checks an Actor's name, title and description against TWINS's own source permission register.

  | Site | Status |
  |---|---|
  | Moneycontrol, RBI, PIB | PROHIBITED |
  | Reuters, Bloomberg, FT, WSJ | LICENSED_CONTENT |
  | SEBI | PERMITTED_WITH_CONDITION |
  | NSE, BSE, Screener.in, Investing.com, ForexFactory, Yahoo Finance, MCA/Tofler, Google News | NOT_REVIEWED |

  The verdict is `BLOCKED_BY_SOURCE_TERMS`, `NEEDS_TERMS_REVIEW` or `NEEDS_REVIEW`, **never an approval**.
- **Service:** `discoverActors` (audits `NEWS_ACTOR_DISCOVERY` with `{search, results}`) and `actorDetail` (audits `NEWS_ACTOR_INSPECTED` with `{actorId}`). Each result also shows whether this connection already has an approval request for the Actor.
- **Routes:** `GET /news/connections/:id/actor-store?q=` and `GET /news/connections/:id/actor-store/detail?actor=`, permission `integrations:configure`. Both are under `/news/`, so they are administrator-only (D25).
- **Screen:** `ActorDiscovery`, mounted above the existing approval-request form.
  - "Use in a request" copies `username~name` into that form.
  - An Actor whose site is PROHIBITED or licensed cannot be chosen.
  - An Actor already requested shows its status instead of the button.

**Real discovery facts** come from Apify's public Store listing, read on 26 November 2026. That read used no token, ran nothing and cost nothing. Prices change, so they are not repeated here.
- 45 Actors matched the Indian-market searches. **All of them are pay-per-event.**
- Only two target NSE corporate filings: `nexgendata/nse-bse-announcements` and `data_daemon/nse-corporate-announcements`. Both are **NOT_REVIEWED**, because TWINS has not reviewed nseindia.com's terms.
- Screener.in, Investing.com and ForexFactory Actors are NOT_REVIEWED.
- Moneycontrol Actors are PROHIBITED (from the 21 November terms review).
- **No Actor is recommended for approval until a person reviews both the Actor's terms and the target site's terms.**

### 4.4 Files touched by this mission (all uncommitted)

**Backend:**
- `apps/api/src/integrations/contract.ts` (`AccountCapable`)
- `apps/api/src/integrations/adapters/kite.ts` (`account`)
- `apps/api/src/integrations/service.ts` (`brokerAccount`)
- `apps/api/src/integrationsApi.ts` (route; the `get` helper passes `reply`)
- `apps/api/src/integrations/adapters/apify.ts` (`storeSearch`, `actorDetail`, parsers)
- `apps/api/src/news/actorReview.ts` (new)
- `apps/api/src/news/sourceService.ts` (`discoverActors`, `actorDetail`)
- `apps/api/src/newsSourcesApi.ts` (two routes)
- `packages/api-contracts/src/catalogue.ts` (three entries)

**Frontend:**
- `frontend/src/bff/schemas.integrations.ts`, `frontend/src/bff/schemas.news.ts` (relay schemas)
- `frontend/src/api/integrationHooks.ts`, `integrationTypes.ts`, `newsHooks.ts`, `newsTypes.ts`
- `frontend/src/components/integrations/BrokerAccountPanel.tsx` (new)
- `frontend/src/components/integrations/ActorDiscovery.tsx` (new)
- `frontend/src/components/integrations/KitePlatformPolicy.tsx` (new)
- `frontend/src/components/integrations/IntegrationHubScreen.tsx`, `SourceManager.tsx`, `TelegramChannels.tsx`
- `frontend/src/app/(shell)/[[...slug]]/page.tsx` (passes the role)

**Tests:**
- New: `tests/unit/integrations/apifyDiscovery.test.ts`, `tests/integration/integrations/brokerAccountIsolation.test.ts`
- Extended: `tests/integration/auth/newsSourceManager.test.ts` (+4), `tests/support/contractHarness.ts`, `tests/unit/api-contracts/catalogueParity.test.ts`
- Frontend: `frontend/src/bff/actorDiscovery.relay.test.ts`, `brokerAccount.relay.test.ts`, `allowlist.test.ts`, `news.relay.test.ts`, `ActorDiscovery.test.tsx`, `BrokerAccountPanel.test.tsx`, `IntegrationHubScreen.test.tsx`, `TelegramChannels.test.tsx`
- e2e: `frontend/e2e/hubExperience.spec.ts`

**Documents:**
- this report
- `COMPLETION_MATRIX.md` (§0l)
- `MISSING_CAPABILITIES_ROADMAP.md` (G-24 to G-26)

## 5. Admin vs trader permission matrix

| Action | Admin | Trader | Enforced by |
|---|---|---|---|
| Create a platform provider connection (news, Apify, Telegram, AI, FRED) | yes (their own row) | **no** (403) | API (D25 `traderMay`); catalogue filtered |
| Create a broker (Kite) connection | yes, their own | yes, **their own** | API plus RLS |
| See another person's connection, token, test, history or account | **no** (404) | **no** (404) | DB RLS (owner-only); `twins_bound_user_id()` |
| Read their own Zerodha account (read-only) | own connection only | own connection only | service plus RLS; audited |
| Place, modify or cancel a broker order | **no** | **no** | no such code; package and repository guards |
| Kite platform policy view | yes | not offered | user interface (static content, no data) |
| Telegram channels: add, verify, pause, import, remove | yes | **no** (404) | API (ADR-030 prefix `/integrations/telegram/`) |
| Telegram capture sign-in | the account owner, in their terminal | no | not reachable from a browser |
| Apify Actor discovery (search, details) | yes, own connection | **no** (404) | API (`/news/` prefix, D25) plus RLS |
| Apify approval request | yes, own connection | **no** | API |
| Approve or reject an Actor or licence | administrator only | **no** | API plus database guard (trader-bound approval refused) |
| Run an Actor | only an approved Actor, with its frozen input and caps, within budget | **no** | service (`ACTOR_NOT_APPROVED`, budgets) |
| Audit Trail | yes (`system:read`) | no screen (see G-19: the table has no RLS) | API |

## 6. Database changes

**None.** No migration, no new table or column, no data change. Every new path reuses:
- `integration_instances`, `integration_credentials` and `integration_events` (with RLS);
- `news_source_approvals`;
- `audit_events` (three new event names; the type is free text and needs no migration).

The persistent database was not written to.

## 7. The twelve acceptance tests

All tests use offline fakes for Kite and Apify and synthetic credentials. **They prove TWINS's behaviour, not real provider connectivity.** No real Kite, Apify or Telegram account was used.

| # | Test | Result | Evidence |
|---|---|---|---|
| 1 | The admin configures Kite policy without access to traders' accounts | **pass** | `brokerAccountIsolation` "trader B and an administrator cannot read trader A's account: NOT_FOUND, and Kite is never called". `IntegrationHubScreen.test` "an ADMINISTRATOR's Kite platform policy…": no input or button, no trader data. |
| 2 | Trader A connects their own account | **pass** | `brokerAccountIsolation` set-up: each person creates, stores the token for, tests and enables their own connection. Test 1: four GETs, all with A's key and token. |
| 3 | B cannot access A's data | **pass** | `brokerAccountIsolation` tests 2 and 3 (NOT_FOUND, zero Kite calls; each list shows only its owner's connection); `tenTraderIsolation` (15 tests, earlier) |
| 4 | Expired tokens are handled | **pass** | `brokerAccountIsolation` tests 4 and 5: Kite rejects → `CREDENTIAL_EXPIRED` after one request; past 06:00 IST → refused **before** any request. Panel test: "daily token has expired". |
| 5 | Telegram signal and news are categorised separately | **pass (existing)** | `tests/integration/telegram/dataPlatform.test.ts` "a chat is a signal OR a news channel, never both"; "the database holds the rules: purpose and creation fixed" |
| 6 | Unauthorised channels are blocked | **pass (existing)** | `dataPlatform` "a refused verification is ACCESS_DENIED"; "approves the allowlist OR an ACTIVE registry channel … fails closed"; `captureEndToEnd` "an unregistered chat never leaves the client" |
| 7 | Messages reach the correct pipeline | **pass (existing)** | `dataPlatform` "a SIGNAL channel's message reaches the existing signal parser"; "a NEWS channel's message becomes news evidence … never a claim"; `captureEndToEnd` test 2 |
| 8 | Apify discovery executes nothing | **pass** | `apifyDiscovery.test` (GET only; never `/runs` or POST); `newsSourceManager` discovery tests (one `GET /v2/store`, two GETs for details, no new run or budget reservation, audited) |
| 9 | Unapproved Actors cannot enter ingestion | **pass** | `newsSourceManager` "a discovered Actor cannot be collected until an administrator approves it": BLOCKED `ACTOR_NOT_APPROVED`, including while PENDING; no POST. Also the existing "nothing runs without an approved actor". |
| 10 | Paid runs need approval | **pass (existing plus new)** | the existing Apify suite: approval, frozen input, hard caps, no paid retry, budgets, platform ceiling race. The discovery panel has no run control (component test). |
| 11 | Credentials are protected | **pass** | `brokerAccountIsolation`: no token or personal field in the answer; audit metadata `{providerId}` only. `brokerAccount.relay.test` and `actorDiscovery.relay.test`: stray tokens are stripped and out-of-contract answers refused. `newsSourceManager`: the Apify token is absent from every response and table. **Caveat G-19:** `audit_events` has no RLS, so audit metadata (never secrets) is readable by any runtime session. |
| 12 | Paper-trading safety stays intact | **pass** | No paper, risk or order code changed. The full root and integration suites pass (paper, risk, kill-switch and live-trading guards). The account read feeds nothing into paper trading. |

## 8. Test evidence (26 November 2026)

| Suite | Result |
|---|---|
| Root unit (`NODE_ENV=test npx vitest run`) | **366 files, 5348 / 5348** (includes the new `apifyDiscovery.test.ts`, 13 tests) |
| Frontend unit (`cd frontend && npx vitest run`) | **96 files, 806 / 806** |
| Integration on a NEW fresh throwaway tmpfs PostgreSQL 16 (`TWINS_CI=1`, 86 migrations) | **168 files, 1915 passed / 0 failed / 57 skipped**; audit chains 32/32 PASS (section 8.1) |
| Typecheck (`npm run typecheck`, `tsc -b`) | clean |
| Lint (changed files) | 0 errors (warnings: non-null assertions in tests, the existing style) |
| Hub Playwright (spare ports 3170/4070, 13 specs plus responsive-a11y) | **90 + 433 passed, 0 failing** after one spec update (section 8.1) |

Pinned counts that were updated for the three new routes:
- `catalogueParity` (private 153 → 156);
- the relay allow-list (156 → 159);
- the `news.relay` schema list;
- the contract harness, which gained stubs for the three new service methods.

The broker-account route moved onto the file's standard `get` helper, so the permission-parity test can read its permission. The helper now also passes `reply`.

### 8.1 Long runs

**Hub Playwright**: spare ports 3170/4070, stub backend, production build of this repository (`next build` and `prepare:standalone` in the repository only; the persistent :3180 app runs from its own copy and was not touched), the installed Chrome (`PW_CHANNEL=chrome`), and a temporary config copy that was removed afterwards. 13 specs: experts, r4IntegrationHub, marketplace, aiGovernance, hubExperience, integrations, webIntel, providerPanels, sourceLifecycle, r41Onboarding, telegramChannels, sources and traderJourney.
1. **First run: 90 passed, 1 failed.** The failure was `hubExperience`. It still expected the trader MDV2 to open `#modules`, an administrator tool.
2. That expectation was updated to the "administrator tool" notice.
3. **Rerun of `hubExperience` and `responsive-a11y`: 433 passed, 0 failed.**

The bundled Playwright browser is not installed on this Mac. Installing it means a download, which was not done.

**Integration: first full run, on the reused throwaway database**
- Result: **1914 passed, 1 failed, 57 skipped**.
- The failure was `newsSourceManager` "an NSE feed is … collected": `inserted` was 0 where 1 was expected.
- Cause: the test's fixed feed item was already stored by my single-file run of the same file at 01:20:37 UTC. The unique index `news_evidence_source_dedupe_unique (news_source_id, dedupe_hash)` correctly refused the repeat. One row with that URL, created 01:20:37, was confirmed.
- So this is a reuse artifact of the test database, not a regression.

**Integration: second full run, on a NEW fresh tmpfs database** (86 of 86 migrations, 01:50 to 01:58 UTC)
- Result: **1915 passed, 0 failed, 57 skipped** (168 files passed, 8 skipped).
- **Audit chains on that database: 32 of 32 PASS**; protection triggers ok.
- The throwaway containers were removed afterwards.

## 9. Owner actions (nothing here is done for you)

1. **Deploy: DONE at 08:50:04 UTC** (section 11). **What is left is a 2-minute signed-in check by you and your trader**, which cannot be done without your own sign-ins:
   - **As the administrator:** Integration Hub → Advanced. You should see "Kite platform policy" with the redirect address `http://127.0.0.1:8765/callback`, and the Apify connection should show "Discover actors".
   - **As the trader:** Advanced should show only Integration Expert, Technical details and Platform feeds. The trader's own Kite connection should show "My Zerodha account (read-only)".
2. **Zerodha:** if you want one Kite app for several clients, only Zerodha can say yes, by e-mail to Kite Connect support. Until then, every trader registers their own app.
3. **Your trader:** they still have no Access Code (earlier owner action). After signing in, they create their own Kite app, store its key and secret, and sign in with Kite.
4. **Apify:** before approving any Actor, review its terms and its target site's terms. NSE's terms are not reviewed. Moneycontrol is prohibited. Do not run paid Actors without your explicit approval: none has run.
5. **G-19** (audit trail without RLS): the migration design is in `MISSING_CAPABILITIES_ROADMAP.md` and needs your yes.

## 10. Completion tracker

| Item | State |
|---|---|
| Kite: per-trader account read, isolation, expiry | **done (repository)** |
| Kite: administrator platform policy view | **done (repository)** |
| Kite: administrator aggregate health across traders (counts only) | **not built: G-24.** It needs a counts-only SECURITY DEFINER function (a migration, so your yes). Today the administrator sees only their own feed's health. |
| Telegram: separation, verification, routing | **done (existing)**, tests cited |
| Telegram: reconnect guidance, shared-account statement | **done (repository)** |
| Telegram: per-trader sessions | **not built, by design** (G-25: one platform account) |
| Apify: discovery (search, details, site register, verdict, approval status) | **done (repository)** |
| Apify: terms review of candidate Actors and sites | **owner action** (G-26) |
| Navigation: role-aware hub | **done (repository)** |
| Permission matrix | section 5 |
| DB changes | none |
| Deployed | **yes, 26 Nov 2026 08:50:04 UTC** (API and web only; no migration; backup `twins-local-20261126T084831Z.dump`) |
| Committed or pushed | **no** |

## 11. Deployment, 26 November 2026, 08:48 to 08:52 UTC

**Instruction:** the owner's deployment-readiness directive. It said "Deploy only the necessary API and frontend services", to be done only if no security, data-integrity or migration issue appeared.

### 11.1 Readiness review (before anything was touched)

| Check | Result |
|---|---|
| What would ship | Every file changed since the last deploy (00:38:47 UTC) was listed: 43 files. All belong to this mission (code, tests, documents) or are documents written after that deploy. **No other session's change was included.** |
| Defect found and fixed before the deploy | The new Kite platform policy built the redirect address from the page's origin (`…/provider-return`). This installation runs its own sign-in callback receiver, so the correct address is `http://127.0.0.1:8765/callback`, which the API reports as `login.returnUrl`. **Fixed:** the view now uses the server's address (the same rule as the existing sign-in help). Without a Kite connection it points to where each trader sees the exact address. A test was added (hub 19/19; frontend 807/807; lint clean). |
| Worker restart needed? | **No.** The worker imports none of the changed code (no `apps/api` and no `@twins/api-contracts` import). |
| Migrations | `pending-migrations`: **86 of 86 applied, none pending, none different from the repository**. No data change is required. |
| Services before | PostgreSQL and Redis healthy (up since 23 Nov). API on :4100, web on :3180, worker running (since 00:38:52), **scheduler not running (by design)**, ledger export off. Telegram capture running, READY, 3 channels, 0 restarts; egress proxy running. |
| Logs since the 00:38 deploy | API: info only. Worker: 0 errors, 5 warnings: start-up notices plus the by-design "agent halted" and "claim not ingested" for a 06:55 UTC message. |
| Paper and live trading | API health: `tradingMode: paper`, `liveTradingEnabled: false`. The launcher fixes `LIVE_TRADING=false TRADING_MODE=paper`. Live data: 0 paper orders, 0 decisions. |
| Kite read-only | The three new routes are all **GET**. The Kite client's allow-list permits GET reads and the one token exchange only, and refuses every write verb. No order, modify, cancel or GTT-write path exists in the changed files. Guard tests 36/36 (allow-list 9, account 10, broker account 4, Apify discovery 13). |
| Apify read-only; no paid run | Discovery is GET only. Live: 1 Apify connection, **0 collection runs ever, 0 budget reservations, 0 Actor approvals**. |

### 11.2 Backup and rollback

- **Backup:** `/Users/sara/.twins-local/local/backups/twins-local-20261126T084831Z.dump`, 1 904 191 bytes, sha256 OK.
- **Restore test** (into the scratch database `twins_local_restore_check`, then dropped):
  - live = restored: 86 migrations, 3 accounts, 809 audit events, 17 connections, 7 credential versions, 131 row-security policies;
  - **7 of 7 credentials opened** with the Keychain key ring (k20261116).
- **Web rollback copy:** `/Users/sara/.twins-local/frontend.before-admintrader-20261126T084831Z` (build `CYrrbS3rmJZFd3k8LCMf4`, the 23:45 UTC dependency-map build).
- **Rolling back the API** means returning to the previous source. These files are uncommitted, so there is no git rollback for them; restarting with the earlier files restores the old behaviour, and no data depends on the new routes.

### 11.3 Deploy

| Time (UTC) | Step |
|---|---|
| 08:49:11 to 08:49:47 | `twins-local.sh build-frontend`, giving build `LzlDM9NWcFOoV2XXm_W18` |
| 08:50:03 | `restart-api` |
| 08:50:04 | `restart-frontend` |

**Not restarted:** the worker, Telegram capture, the egress proxy, Redis and PostgreSQL (their start times are unchanged).

### 11.4 Verification after the deploy

| Check | Result |
|---|---|
| API health | ok; paper; live trading false |
| `verify-db` | **58 of 58 PASS** (write probes rolled back) |
| New routes with no session (API) | `broker-account`, `actor-store` and `actor-store/detail` all **401**. A nonexistent route gives 404, which proves the new ones are registered. |
| A malformed or well-formed unknown token | **401** on the new routes, the same as `/integrations/instances` |
| Write verbs on the new paths | API **404**; web relay **405** |
| Web relay with no cookie | **401** on all three; `/integrations` page **307** to `/login` |
| Tenant isolation (live, read-only) | RLS **enabled and forced** on `integration_instances`, `integration_credentials`, `integration_events`, `news_source_approvals` and `news_collection_runs`. The connection and credential policies are owner-only (`user_id = twins_bound_user_id()`). The door policies apply only to dedicated door roles that have **no members**. No runtime login role bypasses RLS. The two Kite connections belong to one administrator and one trader (one each). |
| New screens in the live build | "My Zerodha account (read-only)", "Discover actors", "Kite platform policy (administrator)", the administrator-tool notice and the Telegram reconnect text are all present in the served bundle |
| :3180 preview | `/integrations` redirects to the sign-in page. Light theme, no console errors, "Paper trading only" shown. |
| Telegram capture | reported to the new API at 08:51:13 UTC; READY; 3 channels |
| Logs after the restart | API: info only. Worker: 0 errors or warnings. |
| Data | the fingerprint before and after is **identical** (users 3, connections 17, credential versions 7, Telegram messages 64, news evidence 17, paper orders 0, decisions 0, audit events 809) |
| Signed-in administrator and trader views on :3180 | **not done by me**: it needs your sign-in and your trader's. Their behaviour is proven by the tests in section 8, run against this same code. The 2-minute check is in section 9. |

