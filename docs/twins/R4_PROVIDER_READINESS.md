# R4 provider readiness

**Scope.** All 11 providers in the R4 brief, from the code as it is now and the official documentation read on 2026-11-15 (`R4_OFFICIAL_DOCUMENTATION_REGISTER.md`). The same content is served as data (`apps/api/src/integrations/readiness.ts`, `GET /integrations/readiness`) and shown in the Integration Hub, where it is merged with each user's own recorded facts.

**Credential state on this machine (checked by variable name only; no value was read or printed).**
- No provider credential exists: no matching environment variable, no local env file holding one, and `~/.twins-kite/` is empty.
- **Every provider is CREDENTIAL_BLOCKED for real verification.** No external provider call was made in R4.

## 1. Status vocabulary

| Status | Meaning |
|---|---|
| IMPLEMENTED | An adapter exists and passes offline contract tests |
| CONFIGURED | A connection with complete configuration exists (per user) |
| AUTHENTICATED | A connection test proved the credential (per user) |
| CONNECTED | A test reached the provider successfully |
| DATA RECEIVED | A test or check proved data flowing, judged from the provider's own exchange timestamp |
| REAL DATA VERIFIED | A genuine provider response was received and recorded in THIS repository's records |
| CREDENTIAL_BLOCKED | No credential is available; the real check cannot run |
| PAID_CALL_BLOCKED | The check would cost money; it needs separate explicit approval |
| NOT IMPLEMENTED | No adapter for that capability |

A connection test is not data ingestion, authentication is not market-data access, and a mock test is not real verification.

## 2. Provider by provider

| Field | Kite | Dhan | Upstox | Apify |
|---|---|---|---|---|
| Adapter | `packages/kite` (client, instruments, quotes, historical, ticker, feed) + hub adapter | hub adapter (profile) + option-chain file importer | **NEW (R4)** hub adapter: profile, quote, v3 candles, instrument master parsing | hub adapter + budget-safe client |
| Official API | kite.trade/docs/connect/v3 | dhanhq.co/docs/v2 | upstox.com/developer/api-documentation | docs.apify.com/api/v2 |
| Authentication | Browser login → request token → `POST /session/token` → daily access token | Web-console token (24 h) or API key/secret consent | OAuth 2.0 code (outside TWINS) or dashboard token → Bearer | API token (Bearer) |
| Credentials | api_key, access_token (+ plan) | client_id, access_token | access_token | api_token |
| Subscription | Connect plan (paid) for market data, WebSocket and historical | Data API plan (`dataPlan` in the profile) | Not stated: UNKNOWN | Apify account; runs billed |
| Connection test | `GET /user/profile`; on Connect, one `/quote` judged by exchange time | `GET /v2/profile`: validity (IST), client-id match, data plan | `GET /v2/user/profile` (`is_active` only) + one quote judged by `last_trade_time` | `GET /v2/users/me` (no run) |
| Data capabilities | Full quote, instruments, candles, WebSocket ticks (two layouts verified 2026-10-31) | Option chain via file import (provider Greeks/IV labelled) | Full quote, v3 candles, instrument master; WebSocket NOT IMPLEMENTED | Actor metadata, run status, dataset items; run = paid |
| Rate limits | quote 1/s, historical 3/s, other 10/s | quote 1/s; data 5/s, 100 000/day | 50/s, 500/min, 2000/30 min (standard) | 250 000/min; 60/s per resource |
| Pricing | Connect INR 500/month (vendor page 2026-10-31; not re-verified) | UNKNOWN | UNKNOWN | Provider-reported per run (`usageTotalUsd`) |
| Provenance | LIVE when fresh; STALE/UNVERIFIED otherwise; HISTORICAL candles | UNVERIFIED (no exchange time) | LIVE when fresh by `last_trade_time` | Publisher content via actor |
| Health | Hub test, feed runtime status, R3 heartbeats | Hub test | Hub test, R4 verification | Hub test, R3 reconciliation |
| Budget | Subscription (no per-call cost) | none tracked | none tracked | Worst-case reservation per run |
| **Status** | IMPLEMENTED · **CREDENTIAL_BLOCKED** · historical evidence only (2026-10-31, closed market) | IMPLEMENTED · **CREDENTIAL_BLOCKED** | IMPLEMENTED (R4) · **CREDENTIAL_BLOCKED** · index keys unverified | IMPLEMENTED · **CREDENTIAL_BLOCKED** · runs **PAID_CALL_BLOCKED** |

| Field | News / RSS | Telegram | FRED | Notifications |
|---|---|---|---|---|
| Adapter | news pipeline + hub feed adapter | capture + webhook intake + hub bot adapter | hub adapter + panel collection | `packages/alerting` (relay, webhook, Telegram sender) |
| Official API | RSS 2.0 / Atom (publisher feeds) | core.telegram.org/bots/api | fred.stlouisfed.org/docs/api/fred | destination-specific |
| Authentication | none | bot token | API key (32 lowercase alphanumerics) | deployment secret |
| Credentials | none | bot_token, chat_ids | api_key | `TWINS_ALERT_RELAY_URL` + `TWINS_ALERT_RELAY_TOKEN`, or `TWINS_ALERT_WEBHOOK_URL` + `TWINS_ALERT_WEBHOOK_SECRET` |
| Subscription | none (publisher terms) | free | free key | depends |
| Connection test | one bounded feed fetch; an item with a valid publication time | `getMe` (authentication only) | one observation (limit 1) | none from the hub |
| Data capabilities | headlines, links, excerpts, publisher time | messages from approved chats; edits as revisions | series search, metadata, observations, vintages | in-app alerts; external delivery with confirmation |
| Rate limits | per-source minimum frequency | not fixed in the docs | per-minute; 429 | destination |
| Pricing | free to fetch | free | free | destination |
| Provenance | PUBLISHER; AI summaries AI-DERIVED | UNTRUSTED evidence | OFFICIAL series by observation date | operational |
| Health | source health | capture-gap and restart-loop alerts, heartbeats | frequency-aware freshness | R3 delivery state |
| Budget | none | none | none | none |
| **Status** | IMPLEMENTED · real fetch **NOT VERIFIED** (external call not authorised) | IMPLEMENTED · **CREDENTIAL_BLOCKED** · delivery needs an authorised test chat | IMPLEMENTED · **CREDENTIAL_BLOCKED** | IMPLEMENTED · **NOT VERIFIED** (no destination configured) |

| Field | OpenAI | Anthropic | OpenRouter |
|---|---|---|---|
| Adapter | hub adapter + AI governance | hub adapter + AI governance | hub adapter + AI governance |
| Authentication | Bearer key | `x-api-key` (+ version header) | Bearer key |
| Connection test | `GET /v1/models` | `GET /v1/models` | **`GET /api/v1/key` (R4 fix)** |
| Data capabilities | model list (no context or price exposed) | model list with limits, lifecycle, capabilities | model list with prices; per-response cost |
| Pricing | not reported per request: ESTIMATED only | ESTIMATED only | ACTUAL per response (`usage.cost`) |
| Provenance | AI-DERIVED | AI-DERIVED | AI-DERIVED |
| Budget | worst-case reservation | worst-case reservation | worst-case reservation |
| **Status** | IMPLEMENTED · **CREDENTIAL_BLOCKED** · completions **PAID_CALL_BLOCKED** | same | same |

## 3. Defects found by the audit (fixed in R4)

1. **OpenRouter connection test proved nothing.** It listed models, and OpenRouter documents `/api/v1/models` as a public catalogue (authentication optional), so a wrong key could pass. It now calls `GET /api/v1/key`, which requires the key. Pinned by `tests/unit/integrations/r4Adapters.test.ts` and the corrected `aiProviders.test.ts`.
2. **Dhan token expiry depended on the server's time zone.** `tokenValidity` ("DD/MM/YYYY HH:MM", no zone) was rewritten to "YYYY-MM-DD HH:MM" and passed to `Date.parse`, which reads it as LOCAL time. On a UTC server, a token that had expired could be treated as valid for up to 5.5 hours. It is now parsed strictly as IST, the earliest plausible instant.
3. **Response-size caps applied only after full buffering** in the hub adapters (Dhan/RSS helper, FRED, Apify, AI, Telegram). A shared streaming reader now enforces the cap while reading.
4. **The browser relay refused credentials over 512 characters** while the Dhan manifest allows 2048. The bound is now 2048 (still whitespace-free). The backend enforces each field's own `maxLength`.

## 4. What it takes to move each provider to REAL DATA VERIFIED

Run `npx tsx scripts/ops/provider-verify.ts plan` (no network) to see every check with its endpoint, cost, rate limit and licensing note. Then, for one check at a time, with the credential exported in your own shell (never pasted into a chat):

```
npx tsx scripts/ops/provider-verify.ts run kite.observation --authorise-read-only kite.observation --out ~/r4-evidence/kite-observation.json
```

The evidence file (mode 0600, never overwritten) is labelled `REAL_PROVIDER_RESPONSE` only when the provider answered. See `R4_SECURITY_AND_COST_CONTROL.md` §5 for the full checklist.
