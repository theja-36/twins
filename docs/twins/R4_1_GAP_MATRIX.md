# R4.1 gap matrix

**Audit date:** 2026-11-15. **Baseline:** branch `feat/master-build`, HEAD `ef028ec`, 634 uncommitted status entries, 65 migrations (0000–0064).

The audit read the R4 documents, the Integration Hub frontend, the credential vault, every provider manifest and adapter, the API and BFF routes, the verification runner, migrations 0050 and 0064, the role scripts and the existing tests.

**Main finding.** The credential lifecycle already existed end to end (Stage 10.1–10.2 and R4). R4.1 did **not** rebuild it. Seven genuine gaps were found; five were implemented, two need a decision from the owner.

Status words:
- **IMPLEMENTED**: present before R4.1, covered by existing tests.
- **PARTIAL**: present, but a stated R4.1 requirement was not met.
- **MISSING**: not present.
- **VERIFIED**: IMPLEMENTED and re-proven by the R4.1 test runs (`R4_1_TEST_RESULTS.md`).

"After R4.1" is the state at the end of this stage.

## 1. Onboarding and the credential lifecycle

| Requirement | Before R4.1 | Evidence (before) | After R4.1 |
|---|---|---|---|
| Open the hub, select a provider, see its fields | IMPLEMENTED | `IntegrationHubScreen.tsx` catalogue + wizard | VERIFIED |
| See permissions, cost and limits before connecting | PARTIAL: shown only in the separate readiness table | `ProviderReadiness.tsx` | VERIFIED: shown in the connection panel |
| Enter credentials securely (password fields, write-only) | IMPLEMENTED | hub test "PASSWORD field… CLEARED" | VERIFIED |
| Submit to an authenticated backend; validate per provider | IMPLEMENTED | `validateSecret`, BFF strict bodies, CSRF | VERIFIED |
| Encrypt and persist | IMPLEMENTED | envelope cipher (AES-256-GCM, AAD) | VERIFIED |
| Explicit connection test | IMPLEMENTED | `service.test` | VERIFIED |
| Truthful result and capabilities | IMPLEMENTED | separate authenticated / receivingData | VERIFIED |
| Enable only after a passing test | IMPLEMENTED | `canEnable` | VERIFIED |
| Rotation, revocation, disconnect, reconnect | IMPLEMENTED | `integrationControlPlane.test.ts` (15 tests, real PostgreSQL) | VERIFIED |
| **Obtain a daily broker token without a terminal (Kite, Upstox)** | **MISSING**: Kite's token came only from `scripts/ops/kite-login.ts`; Upstox's from outside TWINS | manifests said "issued by the browser login" and offered only a paste field | **IMPLEMENTED (R4.1)**: provider sign-in from the hub |
| OAuth where officially supported | MISSING | `OAuthCapable` was declared in the contract but implemented by no adapter | IMPLEMENTED for Kite (login + token exchange) and Upstox (OAuth 2.0 code) |
| Multi-field credentials | IMPLEMENTED | manifest fields | VERIFIED |
| **Expiry handling** | **PARTIAL**: EXPIRED only after a failed test | `onTestResult` | **IMPLEMENTED (R4.1)**: expiry recorded with its basis; EXPIRED when it passes |
| Refresh tokens | NOT APPLICABLE | Kite: "only available to certain approved platforms"; Upstox `extended_token` is a separate programme; Dhan: none documented | not built; stated in the lifecycle report |

## 2. Credential vault

| Requirement | Before R4.1 | After R4.1 |
|---|---|---|
| Encryption at rest, key outside the database, key rotation | IMPLEMENTED | VERIFIED |
| Fail closed without a key ring | IMPLEMENTED | VERIFIED |
| Owner isolation (FORCE RLS on the bound user; AAD binds user, instance, version, provider) | IMPLEMENTED | VERIFIED |
| No plaintext persistence; no secret in logs, events, audit, responses | IMPLEMENTED | VERIFIED, extended to the sign-in path |
| Nothing in browser storage or URLs | IMPLEMENTED | VERIFIED; the one-time provider code arrives in the address by the provider's design and is removed at once |
| Masked in the UI | IMPLEMENTED (never shown) | VERIFIED |
| **Metadata: which fields are stored, last four where safe, expiry, last validation** | **PARTIAL**: version and last test only | **IMPLEMENTED (R4.1)** |
| Never returned after saving | IMPLEMENTED | VERIFIED |
| Audit of changes without values | IMPLEMENTED (audit row written first) | VERIFIED |
| Cross-user and administrator access refused | IMPLEMENTED | VERIFIED |
| SSRF and destination limits | IMPLEMENTED (fixed hosts, `redirect: "error"`, `safeUrl`) | VERIFIED; the sign-in address is built only from fixed provider hosts |
| Provider errors cannot leak credentials | IMPLEMENTED (fixed codes) | VERIFIED |

## 3. Lifecycle

| Requirement | Before R4.1 | After R4.1 |
|---|---|---|
| Separate authentication, connectivity, data receipt | IMPLEMENTED (six stored dimensions, derived summary) | VERIFIED |
| States NOT_CONFIGURED … DISABLED | IMPLEMENTED as 12 summaries (adds AUTHENTICATION_PENDING and DISCONNECTED) | VERIFIED |
| VALIDATING | MISSING as a shown state | IMPLEMENTED in the browser while a test runs; not stored (see the lifecycle report) |
| **Every transition has a reason, a time and an evidence reference** | **PARTIAL**: time, kind, from/to; no reason, no reference | **IMPLEMENTED (R4.1)**: `reason` and `evidence` on every event |
| A public catalogue is never authentication | IMPLEMENTED (R4 OpenRouter fix) | VERIFIED |
| Last successful validation and last data receipt per connection | PARTIAL: derived per provider in readiness only | IMPLEMENTED on each connection |

## 4. Providers

| Provider | Adapter and manifest | Hub onboarding before | After R4.1 |
|---|---|---|---|
| Kite | IMPLEMENTED | PARTIAL (token needed the terminal) | IMPLEMENTED: sign-in from the hub; documented 06:00 IST expiry |
| Dhan | IMPLEMENTED | IMPLEMENTED (console token) | VERIFIED; the provider's `tokenValidity` is now the recorded expiry |
| Upstox | IMPLEMENTED (R4) | PARTIAL (token from outside) | IMPLEMENTED: OAuth sign-in; 03:30 IST expiry; **index instruments gated** until the keys are confirmed |
| Telegram | IMPLEMENTED | IMPLEMENTED (token, webhook, approved chats, last receipt) | VERIFIED |
| News / RSS | IMPLEMENTED | IMPLEMENTED (source manager, licence approval) | VERIFIED |
| FRED | IMPLEMENTED | IMPLEMENTED (key, series, collect, runs) | VERIFIED |
| OpenAI, Anthropic, OpenRouter | IMPLEMENTED | IMPLEMENTED (key, model list, budgets) | VERIFIED |
| Apify | IMPLEMENTED | IMPLEMENTED (token; runs gated) | VERIFIED |
| Notifications | IMPLEMENTED (deployment level, R3) | **NOT IN THE HUB** | unchanged: **decision 1** below |

## 5. Market-data activation

| Requirement | Before R4.1 | After R4.1 |
|---|---|---|
| Exact decimals; three separate timestamps; quote and candle checks; conservative freshness; provenance | IMPLEMENTED (R4) | VERIFIED |
| No automatic winner on conflict; missing never zero | IMPLEMENTED (R4) | VERIFIED |
| Dhan quote freshness stays off | IMPLEMENTED | VERIFIED |
| **Upstox index instruments off until keys are confirmed** | **PARTIAL**: R4 allowed the attempt and failed closed on a wrong key | **IMPLEMENTED (R4.1)**: refused before any external call |
| Kite timestamp uncertainty visible | IMPLEMENTED (readiness notes) | VERIFIED |
| Verified observations persisted | IMPLEMENTED: `market_data_checks` (owner-only, append-only) | VERIFIED |
| **Observations consumed by the intelligence engines** | **MISSING, deliberately** (R4) | unchanged: **decision 2** below |

## 6. Decisions needed from the owner (not built)

1. **Notifications in the hub.** Operational alert destinations are platform secrets used by the worker and scheduler, not by one user. Putting them in the hub needs a platform-scoped vault and an administrator-only permission: a new privilege design. R4.1 did not create one.
2. **Feeding a user's broker data to the engines.** The engines read one shared, deployment-level Kite feed. Feeding them from a user's own connection changes tenancy (one user's licensed data would serve every user) and Kite's terms restrict redistribution. This needs a separate design and approval; R4.1 keeps hub observations in the owner's own verification records.
