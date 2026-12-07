# R4.1 final closure report

**Stage:** frontend-first integration onboarding, secure credential management, provider connection lifecycle and data activation.
**Date:** 2026-11-15. **Branch:** `feat/master-build`, HEAD `ef028ec` (unchanged). **Nothing was committed, pushed, merged or deployed.**

## 1. Verdict

**R4.1 meets its completion standard:** the full frontend-to-backend credential lifecycle is demonstrated securely with test credentials and deterministic provider fakes, on real PostgreSQL and in a real browser.

**Real external verification is pending for every provider.** No provider was contacted, so no provider is authenticated, connected or receiving data in fact.

An authorised user can now connect, configure, test, monitor, reconnect and disconnect every hub provider from the Integration Hub, with no terminal command and no environment variable. One thing a deployment operator must still do once, outside the hub: provide the encryption key ring (`TWINS_SECRET_KEYS`, `TWINS_SECRET_ACTIVE_KEY`). Without it the hub refuses to store any credential.

## 2. Evidence by level

| Level | State |
|---|---|
| **Implemented** | Provider sign-in from the hub (Kite, Upstox); credential expiry with its basis; credential metadata; reason and evidence on every lifecycle event; Upstox index instruments gated; setup steps, credential facts, permissions and cost, VALIDATING state in the connection panel |
| **Unit tested** | 4 642 / 4 642 root; 499 / 499 frontend |
| **Integration tested** | 1 673 passed, 0 failed, 3 skipped on a brand-new database |
| **Real PostgreSQL verified** | Migration 0065 (fresh install and upgrade); the whole lifecycle as a real runtime role under real session binding; owner isolation; no plaintext in any row |
| **Browser verified** | 548 / 548 on the production build; Kite onboarding end to end; 6 widths × 2 themes, no accessibility violations |
| **Real provider authenticated** | **None** |
| **Real provider data received** | **None** |
| **Data persisted** | Only synthetic values from fakes, in test databases |
| **Data consumed by the TWINS intelligence engines** | **None from the hub** (by design: owner decision 2) |
| **Not verified / blocked** | Every real provider interaction (§6); Upstox sign-in in a browser; Upstox index keys; Kite quote time zone; Anthropic header form |

## 3. What was found already working (not rebuilt)

Catalogue and wizard; write-only credential fields; the encrypted vault with key rotation and fail-closed behaviour; owner-only row-level security; test, enable, disable, rotate, revoke, disconnect and reconnect; the six-dimension lifecycle; Telegram, FRED, news and AI panels; R4's readiness table and market-data verification. See `R4_1_GAP_MATRIX.md`.

## 4. What R4.1 changed

**Seven gaps found; five implemented; two need your decision (§7).**

| Gap | Change |
|---|---|
| A daily broker token needed a terminal | "Sign in with Kite / Upstox" in the hub. The token is exchanged and stored on the server; it never reaches the browser |
| Expiry unknown until a test failed | Expiry recorded with its basis (provider-reported, or the provider's documented daily cutoff). A connection past it becomes EXPIRED and is switched off |
| No credential metadata | Stored fields, last four characters where safe, stored time, expiry, last validation, last data receipt |
| Transitions without reason or evidence | Every event carries both |
| Upstox index keys could be tried unconfirmed | Refused before any request until confirmed |

**Defects found and fixed during the stage:**
1. A NOLOGIN door role's table-wide grant would have extended to the new credential-hint column. Migration 0065 narrows it to its previous columns.
2. The one-time sign-in code stayed in the first page's embedded data after leaving the address. The callback now ends with a clean page load.
3. A pre-existing test failed whenever the test database had been up for more than 24 hours. Its assertion now uses the purge's real rule.

### Files

16 new, 37 changed (compared byte for byte with a snapshot taken before R4.1; list in the scratchpad `r41/r41-files.txt`).

| New | |
|---|---|
| Migration | `packages/database/drizzle/0065_integration_credential_metadata.sql` |
| Backend | `apps/api/src/integrations/credentialMeta.ts` |
| Frontend | `frontend/src/components/integrations/ConnectionSetup.tsx` |
| Tests | `tests/unit/integrations/r41Onboarding.test.ts`, `tests/integration/integrations/r41CredentialLifecycle.test.ts`, `frontend/src/components/integrations/ConnectionSetup.test.tsx`, `frontend/src/bff/r41.relay.test.ts`, `frontend/e2e/r41Onboarding.spec.ts` |
| Documents | `docs/twins/R4_1_*.md` (8) |

| Changed | What |
|---|---|
| `apps/api/src/integrations/contract.ts` | Hint and expiry metadata on manifests; `LoginCapable`; provider-reported expiry on test results; "at least one secret" rule |
| `apps/api/src/integrations/service.ts` | Sign-in start and complete; expiry sweep; metadata; reasons and evidence; instrument gate |
| `apps/api/src/integrations/adapters/kite.ts`, `upstox.ts` | Sign-in address and token exchange; Kite's API key as configuration; Upstox index quotes off by default |
| `adapters/dhan.ts` | Reports the provider's token validity as expiry |
| `adapters/fred.ts`, `apify.ts`, `aiProviders.ts`, `telegramBot.ts` | Hint marker on the key field only |
| `apps/api/src/integrations/readiness.ts` | Text for the new sign-in and the Upstox gate |
| `apps/api/src/integrationsApi.ts`, `packages/api-contracts/src/catalogue.ts` | Two routes: sign-in start and complete |
| `packages/database/src/stores/integrationStore.ts`, `drizzle/meta/_journal.json` | New columns; test-run id; atomic sign-in state; journal entry 65 |
| `frontend/src/bff/schemas.integrations.ts`, `allowlist.ts` | Relay schemas and the write allow-list |
| `frontend/src/api/integrationHooks.ts`, `IntegrationHubScreen.tsx`, `ProviderReadiness.tsx` | Hooks, the panel, the gate in the verification form |
| `frontend/e2e/stubBackend.mjs`, `fixtures/r4.sample.json` | Sign-in in the stub; the fixture re-captured from the real service |
| `scripts/ops/provider-verify.ts` | The authorised Upstox checks still try the unconfirmed key (that is how it gets confirmed) |
| 15 test and support files | Setup and pins (`R4_1_TEST_RESULTS.md` §4) |

**Not changed:** dependencies; application environment variables; database roles; the two role scripts (byte-identical); compose, staging and environment files; protected paths; `/Users/sara/twins-frontend`; any trading, sizing, risk, approval or execution code. PAPER only; `liveTradingEnabled` stays false; no order path exists or was added.

**Behaviour changes to know about:**
- **Kite's API key is now configuration.** A new Kite connection asks for it in the configuration form. Existing connections keep working.
- **Upstox connection tests no longer measure data flow**, and Upstox cannot be chosen in market-data verification, until its index keys are confirmed.
- **A Kite or Upstox connection switches itself off at the provider's daily cutoff** (06:00 and 03:30 IST) until someone signs in again. This is the provider's rule, now shown instead of discovered by a failed call.
- R4 documents describe the hub before these changes; the R4.1 documents take precedence where they differ.

## 5. Deployment requirements (nothing applied)

1. Apply migration 0065 before the R4.1 API.
2. Keep the key ring configured.
3. For provider sign-in, each user registers `<hub address>/integrations` as the redirect address in their own Kite or Upstox app.
4. The sign-in exchanges use the same hosts as the data calls (`api.kite.trade`, `api.upstox.com`). Whether the staging egress allow-list permits them from the API process was not checked; the egress scripts were not read or changed.

## 6. Pending external verification (needs your explicit authorisation)

Each is one free, read-only or authentication-only action. None was made.

| Provider | What a real run would prove | How |
|---|---|---|
| Kite | The sign-in exchange, profile, a fresh index quote, the quote time zone | From the hub with your own app, during NSE hours |
| Upstox | The OAuth exchange and profile | From the hub with your own app |
| Upstox index keys | The three keys against Upstox's instrument master | One read of the public instrument file, then mark the keys confirmed in `packages/shared/src/marketdata/instruments.ts` |
| Dhan | Profile and token validity format | From the hub |
| Telegram | `getMe`; delivery needs an approved test chat and an HTTPS webhook | From the hub |
| FRED | One observation | From the hub |
| OpenAI, Anthropic, OpenRouter | Key acceptance (no completion) | From the hub |
| Apify | Token acceptance (no run) | From the hub |
| News / RSS | One feed fetch | From the hub |

Paid AI completions and Apify actor runs stay disabled until separately approved.

## 7. Decisions for you

1. **Notifications in the hub.** Operational alert destinations are platform secrets used by the worker and scheduler. Managing them in the hub needs a platform-scoped vault and an administrator-only permission. Not built without your approval.
2. **Feeding a user's broker data to the engines.** The engines read one shared deployment-level feed. Using a user's own connection changes tenancy and touches Kite's redistribution terms. It needs its own design and approval; hub observations stay in the owner's verification records.
3. **Last four characters as a hint.** Kept for long tokens only, in owner-only rows. If you would rather store nothing, it is one manifest flag per field.

## 8. Remaining risks

- No real provider has exercised the sign-in; the exchanges follow the documentation read on 2026-11-15.
- Expiry by documented cutoff can switch off a token that is still valid (Kite's wording is ambiguous between midnight and 06:00). A passing test restores it; it can never extend trust.
- The one-time code is briefly in the address and the first document, as the providers deliver it.
- Disconnect revokes locally and does not invalidate the token at the provider; it ends at the daily cutoff.
- The full suites ran slower than in R4 (integration 948 s against 411 s; Playwright 19 min against 12 min). The cause was not investigated.

## 9. Housekeeping

- Containers: the pre-R4.1 set is untouched. Two more `github-mcp-server` containers appeared during the stage; they are not TWINS containers and I did not start or touch them.
- No test process, stub or server is left running.
- Working tree: 650 status entries (634 before R4.1 + 16 new files).
- R5 was not started.
