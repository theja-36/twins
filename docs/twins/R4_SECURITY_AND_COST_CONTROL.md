# R4 security and cost control

**Scope:** every R4 change, checked against the R1–R3 controls.
- No database role was created.
- No pool was merged.
- No grant was broadened: the one new table inherits the generic append-only rule; no role script changed.

## 1. Controls verified

| Control | R4 status | Evidence |
|---|---|---|
| Credential encryption | Unchanged envelope cipher (AAD = user, instance, version, provider). Upstox tokens use the same path | real-PG test stores Kite, Upstox and Dhan credentials and finds none of them in any row |
| Secret redaction | Adapters never return, log or put a credential in an error. Verification evidence is enum-only (`cleanEvidence` drops anything else, including an e-mail) | `r4Adapters.test.ts`, `r4MarketDataChecks.test.ts` |
| Personal data | Upstox profile: only `is_active` read; Apify `/users/me`: only `username` (in memory) | tests assert the profile e-mail, name and id never appear |
| Provider ownership | Checks use only the caller's own connections; rows owner-only (FORCE RLS); another user's connection → NOT_FOUND before any call | real PostgreSQL |
| Admin approval | Unchanged (licence approvals; AI model approval; marketplace) | existing suites in the regression |
| API permissions | New routes: `integrations:read` (readiness, checks list), `integrations:configure` (run a check). ADMIN holds neither, so gets 404 | catalogue parity, admin-restriction and hostile-API suites |
| RLS | `market_data_checks`: ENABLE + FORCE, one owner-only policy; the R2 tenancy sweep (every FORCE-RLS table) passed with it in the full run | migration and upgrade tests |
| SSRF / host allow-lists | Every provider host is FIXED in its adapter (Upstox `https://api.upstox.com`); no URL from input; `redirect: "error"` | source and tests |
| Egress controls | Unchanged (staging egress scripts not modified) | — |
| Rate limits | Hub tests and checks share the per-user test window; one external read per connection per check | service |
| Request timeouts | Checks run under the test timeout (10 s) with an abort signal; the timer is cleared | service |
| **Response-size limits** | **R4 fix:** caps enforced WHILE streaming (`readBoundedText`), not after full buffering; a declared oversize Content-Length is refused before reading | an endless body stops at the cap after 123 chunks in 0.6 ms |
| Idempotency | Credential writes keep their idempotency key; checks are append-only records (a repeat is a new reading, by design) | — |
| Webhook authentication | Unchanged constant-time secret | — |
| Provider error handling | Fixed error codes only; provider codes (UDAPI…) are matched against a pattern, never echoed raw | `upstox.ts` |
| Budget reservation | Unchanged; no R4 path spends money | — |

## 2. Database role changes

**None.**

`market_data_checks` gets its runtime grants from the existing generic rule in `app-role.sql`: a table with a `*_no_update_delete` trigger gets SELECT, INSERT. The real-PG tests verify:
- runtime: SELECT, INSERT; no UPDATE, DELETE or TRUNCATE;
- auth and platform roles: nothing;
- system role: no UPDATE or DELETE;
- the owner role is also refused UPDATE (append-only trigger).

`twins_app`, `twins_system`, `twins_auth`, `twins_platform` and `twins_ops_door` gain nothing else.

## 3. Where credentials could appear, and why they do not

| Place | Guarantee |
|---|---|
| API responses | Relay schemas have no credential field; readiness lists credential NAMES; check rows hold observations and codes only |
| Browser storage | The hub forgets a secret as soon as it is sent; nothing is stored |
| Logs, metrics | Adapters log nothing; R3 metrics use route templates and redact credential-shaped labels |
| Audit payloads | `MARKET_DATA_CHECK` metadata = instrument, providers, verdict |
| Screenshots | The e2e suite takes none of credential fields; values are never rendered |
| Error messages | Fixed codes; provider messages are not echoed |
| Verification evidence files | Only the outcome; the runner zeroes the secret after the call; tests assert the key is absent from the file and from stdout |

## 4. Cost control

| Path | Cost | Gate |
|---|---|---|
| Hub connection tests (all providers) | none (profile / model list / key / `users/me` / one quote / one observation) | per-user rate limit |
| Hub market-data verification | none per call (Kite subscription; Upstox: not stated) | per-user rate limit; one read per connection |
| AI completions | paid | AI governance + reservation + separate explicit approval; not reachable from tests or the verification tool |
| Apify runs | paid | approved actor + caps + reservation + idempotency + separate explicit approval; never retried; not reachable from tests or the verification tool |

## 5. Local secret procedure (for Gate B), and the readiness checklist

1. Keep credentials in a file **outside the repository**, mode 0600 (for example `~/.twins-verify.env`). Never paste one into a chat, a ticket, a command line or a screenshot.
2. In your own shell: `set -a; . ~/.twins-verify.env; set +a`.
3. See the plan, with no network: `npx tsx scripts/ops/provider-verify.ts plan`.
4. Authorise ONE read: `npx tsx scripts/ops/provider-verify.ts run <check> --authorise-read-only <check> --out ~/r4-evidence/<check>.json`.
5. Remove the variables when done (`unset …`) and rotate any credential that was exposed.
6. In a deployment, credentials go through the hub's write-only credential endpoint (encrypted with the key ring) or the deployment's secret store; never into images, compose files or the repository.

| Provider | Variables the runner reads (names only) |
|---|---|
| Kite | `TWINS_KITE_API_KEY`, `TWINS_VERIFY_KITE_ACCESS_TOKEN`, `TWINS_KITE_PLAN` |
| Upstox | `TWINS_VERIFY_UPSTOX_ACCESS_TOKEN` |
| Dhan | `TWINS_VERIFY_DHAN_CLIENT_ID`, `TWINS_VERIFY_DHAN_ACCESS_TOKEN` |
| FRED | `TWINS_VERIFY_FRED_API_KEY` (+ optional `TWINS_VERIFY_FRED_SERIES`) |
| Telegram | `TWINS_VERIFY_TELEGRAM_BOT_TOKEN` |
| Apify | `TWINS_VERIFY_APIFY_TOKEN` |
| OpenAI / Anthropic / OpenRouter | `TWINS_VERIFY_OPENAI_API_KEY`, `TWINS_VERIFY_ANTHROPIC_API_KEY`, `TWINS_VERIFY_OPENROUTER_API_KEY` |

## 6. Residual risks

1. **Upstox index keys are unverified.** A wrong key fails closed (NOT_SUPPORTED or INSTRUMENT_MISMATCH), but a verification cannot pass until the keys are confirmed from the instrument master.
2. **Kite's `timestamp` zone is an interpretation.** The docs say "exchange timestamp" but state no zone; IST is the existing, documented reading (examples match the NSE session). It was confirmed only by the stale 2026-10-31 run.
3. **Anthropic headers.** The adapter's `x-api-key` and `2023-06-01` differ from the current example. The first authorised read will show whether this needs a change; a failure there is a fixed code, never a leak.
4. **The relay's credential bound rose from 512 to 2048** characters to match the manifests. The backend still enforces each field's own pattern and length.
