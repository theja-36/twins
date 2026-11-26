# TWINS integration completion matrix (25 November 2026)

*Part of the full-platform audit ([FULL_PLATFORM_AUDIT.md](FULL_PLATFORM_AUDIT.md)). Every cell is backed by a read-only query of the persistent database (`twins_local` on :3180, 22:30–22:45 UTC), the launcher's status, the live logs or the code. "Stored dimension" values are the six independent lifecycle dimensions TWINS keeps per connection (`apps/api/src/integrations/lifecycle.ts`); the summary a person sees is derived from them and never stored. No provider was called in this audit.*

## 1. The six separate questions, per provider

The directive asks to separate **Configured, Authenticated, Connected, Receiving data, Processing data, Producing verified output**. "—" = no connection exists on :3180.

| Provider | Purpose | Configured | Authenticated | Connected | Receiving data | Processing data | Verified output | Status |
|---|---|---|---|---|---|---|---|---|
| **Zerodha Kite Connect** (feed owner, trader `02465d52`) | index bars, quotes, option chain for the scanner, research agents and paper pricing | yes | **EXPIRED** (token valid until 20 Nov 00:30 UTC) | was, 19 Nov 05:04 UTC | **was**: last data 19 Nov 09:32 UTC (feed files 06:41 / 09:32 UTC) | yes, 19 Nov: 1 scan, research replay | scan "no setup" (real); 13 hub quote checks all STALE (closed market, last 20 Nov 17:43 UTC) | **REAL_DATA_VERIFIED (19 Nov) → BLOCKED_BY_CREDENTIAL** (daily sign-in) |
| Kite (administrator `ba0c06a5`) | the same, second connection | yes | stored AUTHENTICATED; credential expiry 21 Nov 00:30 UTC has passed (flipped to EXPIRED by the server the next time that user's connections are read) | stored CONNECTED (20 Nov 17:42 UTC) | never | no | no | **CONNECTED (stale) → expired** |
| **Telegram TDLib capture** (owner's account) | SIGNAL and NEWS channels | yes (Keychain) | READY (capture client report) | yes, 3 channels verified 21 Nov 20:52–21:02 UTC | **yes**: 31 history (16–20 Nov) + 7 live (22 Nov) messages | yes: parser, claims, stop-loss, risk, research; NEWS → ledger | research and risk outputs, all correctly blocked (see the pipeline audit) | **REAL_DATA_VERIFIED; running again since 25 Nov 23:42 UTC** (owner's yes; it caught up 15 missed live messages) |
| Telegram Bot API (`telegram-intake`, trader) | webhook intake | yes | AUTHENTICATED (getMe 18 Nov 22:51 UTC) | CONNECTED | never (no public webhook) | no | no | **CONNECTED, no data** (TDLib is the path in use) |
| News / RSS feeds (8 owner connections) | publisher feeds into the evidence ledger | 7 of 8 | 4 AUTHENTICATED (no auth needed: "readable") | 4 CONNECTED, 2 FAILED (NETWORK, BAD_RESPONSE), 1 disconnected | 2 rows store `RECEIVING`/`OK` from tests on 21 Nov 20:27 and 20:37 UTC, **before migration 0084 (22:48 UTC) made "a test is never data received"**; `news_collection_runs` = 0 and no feed evidence row exists | no | no | **CONNECTED, all switched off (admin DISABLED); no feed data has ever reached the ledger on :3180** |
| Web intelligence (Crawlee, `web-crawler`) | approved websites | yes (Moneycontrol, 21 Nov) | PENDING | FAILED: `PERMISSION_DENIED` (robots.txt HTTP 403) | no (`web_crawl_jobs` 0) | no | no | **BLOCKED_BY_PERMISSION** (Moneycontrol terms prohibit automated collection) and **DISABLED_BY_SAFETY** (crawling OFF) |
| Apify | approved actors for news/research pages | **no** (`NOT_CONFIGURED`, no token) | — | — | — | — | — | **BLOCKED_BY_CREDENTIAL**; paid runs need separate approval |
| OpenRouter (owner `d7cb7484`) | the single AI gateway (D49) | yes | AUTHENTICATED (20 Nov 21:12 UTC) | CONNECTED | n/a (no completion) | `ai_task_runs` 0 | none | **CONNECTED; AI routes DISABLED_BY_SAFETY** ($10 hard stop, owner's approval for paid calls) |
| OpenRouter (`ba0c06a5`) | older administrator connection | yes | AUTHENTICATED | CONNECTED | — | — | — | **CONNECTED, superseded** (removal needs the owner's explicit yes) |
| Anthropic (legacy row, trader) | retired by D49 | yes | NONE | UNKNOWN | — | — | — | **retired** (no adapter is registered) |
| Upstox | second market-data provider for cross-checks | — | — | — | — | — | — | **CODE_COMPLETE + TESTED (offline); BLOCKED_BY_CREDENTIAL** |
| Dhan | option-chain import file | — | — | — | — | — | — | **TESTED (offline); BLOCKED_BY_CREDENTIAL** |
| FRED | macro series for the macro agent | — | — | — | — | — | — | **TESTED (offline); BLOCKED_BY_CREDENTIAL** |
| WhatsApp Cloud API | chat exports / webhooks | — | — | — | — | — | — | **BLOCKED_BY_PROVIDER** (Meta account, number, public webhook) |
| SMTP (mail delivery) | e-mails (codes, notices) | **no** (local outbox in use) | — | — | — | — | — | **BLOCKED_BY_CREDENTIAL** (provider + verified domain) |
| External alert relay / webhook | operational alerts outside TWINS | **no** | — | — | — | — | — | **CONFIGURATION_REQUIRED** (in-app alerts work) |
| Yahoo Finance | market bars (scheduler's daily job; **and** the worker's equity-signal path) | n/a | n/a | **called twice** (21 Nov 22:05, 25 Nov 23:42 UTC) for a mis-parsed symbol `ONLY.NS`, HTTP 404 | no | no | no | **CORRECTED 26 Nov**: the scheduler is off, but the equity-signal path called Yahoo without approval. Fixed (`TWINS_SIGNAL_MARKET_REFRESH`, default off); **live since 26 Nov 00:38:47 UTC** |
| GDELT, Google News, Reuters (news catalogue) | discovery / aggregator entries | — | — | — | — | — | — | **CODE_COMPLETE, not connected** (GDELT: UNVERIFIED aggregator; Google News is never treated as a publisher feed) |
| NSE, BSE official feeds (catalogue `rss-nse`, `rss-bse`) | exchange notices | — | — | — | — | — | — | **BLOCKED_BY_PERMISSION** (terms and robots not reviewed: treated as not approved) |
| PIB, SEBI, RBI | official government / regulator releases | PIB tested on a test DB only | — | — | — | — | — | **BLOCKED_BY_PERMISSION**: PIB robots.txt refuses TWINS's crawler (403); SEBI needs the owner's e-mailed permission; RBI refuses (HTTP 418) and its disclaimer prohibits caching |

## 2. The operational control plane (Section 2), field by field

| Field the directive requires | Where it is in TWINS | State |
|---|---|---|
| Provider identity, purpose, authentication type | provider manifest (`apps/api/src/integrations/adapters/*.ts`), readiness register (`readiness.ts`) | TESTED, deployed |
| Credential status | `integration_credentials` (versions, ACTIVE/ROTATED/REVOKED), vault key id; never the value | TESTED, deployed; 7 versions on :3180 |
| Connection status | six stored dimensions + derived summary | TESTED, deployed |
| Last successful connection / last data receipt / freshness | `last_test_at`, `last_test_ok`, `last_data_at`; readiness view "data proven in the last 15 minutes / earlier / never" | TESTED, deployed |
| Health status | `provider_health` (39 rows), hub summary, derived source lifecycle (0084) | TESTED, deployed |
| Rate limit status | per-provider limits documented in readiness; Kite client limiter (quote 1/s, historical 3/s, other 10/s); 429 handling with Retry-After | TESTED (code); **no live rate-limit counter is shown per provider** (PARTIAL) |
| Quota consumption | OpenRouter: internal budget (D50) with per-agent spend; Apify: per-run cost cap and monthly budget; others: none | PARTIAL (only paid providers track spend) |
| Error history | `integration_events` (142), `integration_test_runs` (46), last error code | TESTED, deployed |
| Retry status | Kite reads: bounded retries on safe GETs; Apify reads retry, paid runs never; crawl jobs: backoff + DEAD_LETTER; intake outbox: 8 attempts | TESTED |
| Circuit breaker state | risk circuit breakers (trading); provider-level breaker = web source HOLD on structure change / failure; **no generic provider circuit breaker in the hub** | PARTIAL |
| Permission and licensing status | licence approvals (`news_source_approvals`), website terms evidence with SHA-256 (0081), source access status (0084) | TESTED, deployed |
| Data provenance | LIVE / DELAYED / SIMULATED / UNAVAILABLE derivation; evidence class OFFICIAL / CORROBORATED / UNVERIFIED | TESTED, deployed |
| Enable / disable | admin dimension; enable requires authenticated AND connected (`canEnable`) | TESTED, deployed |
| Safe connection test | read-only test per provider (Kite `/user/profile` + one quote; Apify `/users/me`, never a run) | TESTED |
| Disconnect and credential rotation | disconnect, revoke, rotate with versioned credentials; vault key rotation (`rotate-key`) | TESTED, deployed |
| Audit trail | hash-chained `audit_events` + per-connection events | VERIFIED (chain on test DB 32/32; live chain verified at earlier deploys) |
| **Dependency visibility** (agents, screens, pipelines per provider) | **NEW in this mission**: `dependents` on every provider in `readiness.ts`, rendered in the hub's Provider readiness details ("What depends on …") | **TESTED and DEPLOYED to :3180 25 Nov 23:45 UTC** (owner's yes; no migration): unit 3, component 1, hub browser 18/18 |

## 3. Dependency map (new)

From the code's wiring (launcher environment, worker provider resolution, AI agents' evidence sources). Test `tests/unit/integrations/r4ReadinessAndVerify.test.ts` fails if an agent, AI agent or screen named here does not exist, or if the Kite map drifts from the launcher.

| Provider | Research agents | AI agents (advisory) | Pipelines | Live only when |
|---|---|---|---|---|
| Kite | instrument-verification, technical-structure, price-action, liquidity, options-risk, historical-pattern | options-explanation | owner feed refresh; option data refresh; scanner; contract choice (D22); paper fills, marks, exits; market-data verification | the daily sign-in and a refresh press |
| News / RSS, Apify | news-sentiment, index-constituent-impact | news-classification, news-summary, sentiment | ledger, entity annotation, ledger export (OFF) | an approved, enabled source and ledger-export in agent mode |
| Telegram Bot API | signal-integrity | telegram-extraction, signal-classification | webhook intake, parser, Telegram candidate cycle | token, approved chat, public webhook |
| FRED | macro-global | — | macro collection | key + macro file configured |
| OpenRouter | **none** | all ten | AI gateway, model registry | owner's connection, approved models, AI routes on |
| Upstox, Dhan, notifications | none | none | cross-check / import / alerts | credentials / settings |

Not covered by any provider today: **market-calendar** (holiday and economic calendars), **market-context** (no regime provider wired, G-16), **independent-challenger** (reads the other agents).

## 4. Findings

1. **Stale stored dimensions are possible but not shown wrongly.** Expiry is applied lazily when a user's connections are read (`service.ts` line 67), so the administrator's Kite row still stores AUTHENTICATED after its expiry. The hub shows EXPIRED to that user at the next read. Not a defect in what is displayed; it does mean database-only reports must apply the expiry themselves (this matrix does).
2. **Two feed rows store `ingestion=RECEIVING` with no data in the ledger.** They predate migration 0084's rule. The derived source lifecycle is what the hub shows; I did not sign in as the owner to confirm what it displays for these two rows (owner check: Integration Hub → Data sources). Fix if needed: a one-time reset of those two dimensions (a write to the persistent DB: needs approval).
3. **No provider-level circuit breaker or live rate-limit/quota counter** beyond paid providers (roadmap G-14).
4. **Kite is the single point of failure for market data**: six agents, the scanner and every paper fill depend on it (dependency map). Upstox exists as a second provider but needs credentials and confirmed index keys (roadmap G-6).
5. **Telegram reconnect every ~15 s: cause found and fixed.** **LIVE since 25 Nov 2026 23:54:44 UTC** (owner: "Yes, restart it"; `docker restart twins-tg-egress-local` only; the capture client, API, worker and database were not touched): the proxy came back ready (9 ranges, network alias intact); TDLib reconnected once (23:54:45, the restart itself) and then held one connection with no reconnect for the 2+ minutes observed (the old code cycled every ~15.6 s); capture READY, 3 channels, no error, 54 outbox jobs completed, no delivery retries. The local egress proxy (`infrastructure/local/telegram_egress_proxy.py`) opened each upstream with `socket.create_connection(..., timeout=15)`. Python leaves that timeout on the socket for its whole life, so whenever Telegram was quiet for 15 s the relay's `recv` timed out, the error was swallowed and both sides were closed; TDLib reconnected within a second, every ~15.6 s (13 times between 23:50 and 23:53 UTC). The intended idle timeout (`IDLE_TIMEOUT`, 600 s) applied only to the client side. Reproduced against the unfixed code (client saw end-of-stream after exactly 15.0 s of upstream silence). Fix: the connect timeout (`CONNECT_TIMEOUT`, 15 s) now applies only to connecting; each connected upstream (SOCKS and the API relay) is switched to the 600 s idle timeout. Tests: 2 new proxy tests (a quiet connection outlives the connect timeout; the idle timeout still ends a dead one); a negative control without the fix fails; the 17 s reproduction now delivers the data; proxy 7/7, Telegram unit 101/101, capture tools + safety 260/260, Python capture 125/125. The live egress container bind-mounts this file, so it takes effect at that container's next restart (needs the owner's yes). Staging uses an iptables allowlist, not this proxy, so it is unaffected. Messages were not lost: the client reported READY throughout and TDLib catches up on reconnect.
