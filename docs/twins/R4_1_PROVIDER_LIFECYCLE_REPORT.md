# R4.1 provider lifecycle report

**Status of every provider below: IMPLEMENTED and tested against deterministic fakes. No provider was contacted, so none is authenticated, connected or receiving data in fact.** Real verification is pending (see `R4_1_FINAL_CLOSURE_REPORT.md`).

## 1. The lifecycle

Six dimensions are stored separately for each connection: configuration, authentication, connectivity, ingestion, data quality and administrative. The status a person reads is derived from them and never stored.

| R4.1 status | In TWINS | Meaning |
|---|---|---|
| NOT_CONFIGURED | `NOT_CONFIGURED` | Required configuration is missing |
| CONFIGURED | `CONFIGURED` | Configured; no credential yet |
| VALIDATING | shown in the browser while a test runs | Not stored: a test is one bounded call (10 s at most), and a stored transient state could be left stuck by a crash. Nothing is assumed until the provider answers |
| (credential stored, unproven) | `AUTHENTICATION_PENDING` | A credential or a sign-in token is stored but no test has proven it |
| AUTHENTICATED | `AUTHENTICATED` | The provider accepted the credential |
| CONNECTED | `CONNECTED` | Authenticated and reachable; no data proven |
| RECEIVING_DATA | `RECEIVING_DATA` | Fresh data with an exchange timestamp was received |
| DELAYED | `DELAYED` | Data is arriving late |
| DEGRADED | `DEGRADED` | Connected, quality degraded |
| FAILED | `FAILED` | The last test failed |
| EXPIRED | `EXPIRED` | The provider said so, or the known expiry has passed |
| DISABLED | `DISABLED` | Proven, but switched off |
| (extra) | `DISCONNECTED` | Credentials revoked by the owner; history kept |

Authentication, connectivity and data receipt are never collapsed: a passing login with no fresh data is CONNECTED, and data provenance is LIVE only when data is being received with OK quality on an enabled, real connection.

### Every transition has a reason, a time and an evidence reference (new in R4.1)

Each row of the append-only event history carries `reason` and `evidence` in its detail, plus the time, the dimension, and the states before and after.

| Event | Reason | Evidence reference |
|---|---|---|
| CREATED, CONFIG_CHANGED, ENABLED, DISABLED, DISCONNECTED, RECONNECTED, AUTH_REVOKED | the user action | `audit:<event type>`: the audit row written before the change |
| CREDENTIAL_ADDED / ROTATED, AUTH_PENDING | credential stored, not yet proven | `secretref:integration/<id>/v<n>` (a reference, not a secret) |
| LOGIN_STARTED, LOGIN_ATTEMPTED, LOGIN_FAILED | sign-in progress | the audit row; the state's hash |
| LOGIN_COMPLETED | the provider issued a token, not yet proven | the new credential version's reference |
| TEST_PASSED / TEST_FAILED, AUTH_CHANGED | the provider's answer, as a fixed code | `testrun:<id>`: the test-run row |
| AUTH_EXPIRED | validity window passed | `expiry:<basis>` and the time |
| MARKET_DATA_CHECKED | fresh observation received, or not | `marketcheck:<id>` |

### Expiry (new in R4.1)

| Basis | Source | Providers |
|---|---|---|
| PROVIDER_REPORTED | the provider's own statement during a test | Dhan (`tokenValidity`, read as IST) |
| DOCUMENTED_DAILY_CUTOFF | the provider's documented daily expiry; the first one after the latest proof | Kite 06:00 IST, Upstox 03:30 IST |
| none | nothing is claimed | every other provider |

When the time passes, the next read marks authentication EXPIRED, switches the connection off and records one `AUTH_EXPIRED` event (actor `system:expiry`). No provider is called. Signing in again, or any passing test, restores it.

## 2. Providers

Documentation was read on 2026-11-15 (`R4_OFFICIAL_DOCUMENTATION_REGISTER.md`; Kite user/session and Upstox authorize/get-token pages were re-read for R4.1).

### Market data

| | Kite | Dhan | Upstox |
|---|---|---|---|
| Configuration | plan; API key (public) | client id | label; for sign-in: API key (client id), redirect address |
| Secrets | API secret; access token | access token | API secret; access token |
| Authentication | **Sign-in from the hub**: Zerodha login → `request_token` → `POST /session/token` with a SHA-256 checksum. Or paste today's token | Paste a token from Dhan's web console | **Sign-in from the hub**: OAuth 2.0 authorization code → `POST /v2/login/authorization/token`. Or paste a dashboard token |
| Connection test | `GET /user/profile`; on the Connect plan one index quote judged by its exchange timestamp | `GET /v2/profile` | `GET /v2/user/profile` only |
| Permissions used | read-only; the client has no order method | read-only | read-only; one authentication POST |
| Paid capability | none per call (subscription) | none | none |
| Rate limits | quote 1/s, historical 3/s, other 10/s | quote 1/s, data 5/s | 50/s, 500/min, 2000/30 min |
| Cost warning | Connect plan needed for data | Data API plan needed | not stated by Upstox |
| Token expiry | 06:00 IST daily (documented) | provider-reported | 03:30 IST daily (documented) |
| Refresh token | "only available to certain approved platforms": not used | none documented | `extended_token` is a separate programme: not read |
| Error mapping | fixed codes from the Kite client's own error classes | 401 → expired; another account's token → refused | UDAPI codes matched, never echoed |
| Data provenance | LIVE when fresh by exchange time | UNVERIFIED: no documented exchange time | LIVE when fresh by `last_trade_time` |
| Data from the hub | index quote verification | **off**: quote freshness cannot be proven | **off for indices** until the keys are confirmed |
| Health | hub test; expiry; verification | hub test; expiry | hub test; expiry |

**Kept visible, as instructed:**
- Dhan quote freshness stays disabled: the quote timestamp's format is still undefined in Dhan's documentation.
- Upstox index instruments are refused before any request until their keys are confirmed against Upstox's instrument master. The connection test proves authentication only.
- Kite's quote timestamp is read as IST from the documentation's examples; the documentation states no zone.

### Messaging, news, economic data, AI, collection, notifications (unchanged in R4.1; audited)

| Provider | Credential | Authentication test | Paid? | Notes |
|---|---|---|---|---|
| Telegram | bot token | `getMe` | no | Webhook secret generated and sealed on the server; approved chats only; last receipt and intake health shown; bot authentication is never called delivery |
| News / RSS | none | one bounded feed fetch | no | Administrator licence approval before enable; collection runs with their provenance per source; with no run the screen says so and nothing is shown as active |
| FRED | API key | one observation | no | Series tracking, collection runs, frequency-aware freshness |
| OpenAI | API key | `GET /v1/models` | completions are paid: disabled without separate approval | Model list shown separately from authentication |
| Anthropic | API key | `GET /v1/models` | same | Header form to confirm at the first authorised test |
| OpenRouter | API key | `GET /api/v1/key` (the public model list is never treated as authentication) | same | Per-request cost reported by the provider |
| Apify | API token | `GET /users/me` | actor runs are paid: disabled without separate approval | Approved actor, cost cap, reservation, never retried |
| Notifications | deployment secrets | none from the hub | — | Not in the hub: owner decision 1 in the gap matrix |

AI output stays advisory: no AI path can approve, size, place or change a risk decision.

## 3. Connection testing rules (all providers)

- Uses the stored credential on the server; the browser sends an empty body.
- One minimum documented authentication request; a provider with a sign-in and no token yet is refused before any request.
- Per-user rate limit; 10-second timeout with an abort signal; response size capped while reading.
- Never an order, never an Apify run, never an AI completion.
- Returns a fixed, redacted structure: ok, error code, latency, authenticated, receiving data, enum-only evidence.
- Records the time, the test-run row and, when the provider accepted the credential, the last-validated time and the expiry.

Free authentication tests and paid capability tests are separate: the paid ones are not reachable from the hub or the verification runner.
