# TWINS provider setup checklist (25 November 2026)

*Part of the full-platform audit ([FULL_PLATFORM_AUDIT.md](FULL_PLATFORM_AUDIT.md)). For every provider that waits on a credential, a permission or an owner action: exactly what is needed, how to set it up, and a safe test. **Never paste a token, password or key into a chat.** Credentials are typed into the Integration Hub (stored encrypted with the vault key in the macOS Keychain) or into the Keychain directly; the launcher never prints them. Every step that starts or restarts a service on :3180 or writes to its database needs the owner's explicit yes first.*

## 0. Record every real provider test like this

The directive requires these fields; a mock result is never recorded here.

| Field | Example of what to write |
|---|---|
| Test timestamp (UTC) | 2026-11-26 04:05:12 |
| Provider / connection | Kite, feed owner's connection |
| Authentication result | AUTHENTICATED (GET /user/profile 200) |
| Data received | quotes for NSE:NIFTY 50, NSE:NIFTY BANK |
| Number of records | 2 quotes; 1 option chain with N strikes |
| Data freshness | exchange timestamp 2026-11-26 04:05:10 UTC (2 s old) |
| Validation result | VALID / STALE / UNVERIFIED / CONFLICT, from the hub's Market data verification |

## 1. Owner actions with no new credential (highest value first)

| # | Action | Exact steps | Safe test | Unblocks |
|---|---|---|---|---|
| 1 | ~~Start the Telegram capture client~~ **done 25 Nov 23:42 UTC** (owner's yes); if it stops again: | `bash tools/local-persistent/twins-local.sh telegram-capture start` (a service start: say "yes, start telegram capture" and a session can run it) | `telegram-capture status` shows `running` and a fresh "last contact"; Integration Hub → Telegram channels shows new message counts | Workflow A, Telegram news |
| 2 | **Kite daily sign-in** (token ends 06:00 IST) | In market hours (09:15–15:30 IST): Integration Hub → Kite → Sign in with Zerodha (you type your Zerodha password and TOTP on Zerodha's page; TWINS never sees them) → back on the hub, Test connection | Then Refresh my market feed, Refresh option data, Market data verification for NSE:NIFTY 50: expect VALID with an exchange timestamp under a minute old; then Scan now. Record as in §0 | research agents, scanner, paper fills |
| 3 | **Instrument terms and fee schedules** | Platform datasets (administrator): NIFTY and BANKNIFTY option lot size, tick size, freeze quantity; NFO options fee schedule, each with its official reference (`POSITION_SIZING.md` §10 lists the documents) | the next qualified decision shows lots > 0 | sizing, approval, paper trading |
| 4 | **Issue the trader's Access Code** | Trader Management → Manage → Issue Access Code; the code is shown once to you (and in the local outbox) | the trader signs in with Admin ID + Trader ID + Access Code | trader workspace |
| 5 | **Capital and first risk policy** (as the trader, if not already) | Capital & Risk → set capital and a policy | the policy version appears; a loosening is refused | sizing |
| 6 | **A channel history replay and published model** (source intelligence) | Quant → Signals: import an export of a channel you own or are authorised to use; replay; publish under Knowledge | research shows source intelligence instead of `source_intelligence_unavailable` | Telegram claims |
| 7 | Decisions D19, D23, D11, D21, D9, D20, D8 | see `MASTER_ROADMAP_2026-11-18.md` | — | challenger, fills, liquidity, chain width, greeks, sandbox, scheduled scans |

## 2. Providers waiting on a credential

| Provider | Exact credential | Where to get it | Where to enter it | Cost / licence | Safe test (read-only) | Status today |
|---|---|---|---|---|---|---|
| **Zerodha Kite Connect** | `api_key` (public), `api_secret`, plan = `connect`; the daily `access_token` comes from the sign-in | Kite developer console (developers.kite.trade): create an app; **redirect URL must be exactly `http://127.0.0.1:8765/callback`** (the launcher's loopback receiver) | Integration Hub → Kite → configure; secret typed into the hub | Connect plan for market data, WebSocket and historical candles (vendor page read 31 Oct; INR 500/month, not re-verified); the Personal plan has no market data | Hub Test connection = `GET /user/profile` + one `GET /quote` judged by its exchange timestamp. **Never** an order, GTT, position conversion or holdings authorisation: the client's allow-list refuses them and has no write method | credentials **exist** on :3180; token **expired** (BLOCKED_BY_CREDENTIAL until the daily sign-in) |
| Kite account snapshot (profile, funds) | the same connection | — | not offered in the hub yet (owner decision) | — | when wired: one `GET /user/profile` + one `GET /user/margins`; personal fields are dropped; amounts kept as received; Kite gives no timestamp (TWINS labels the local fetch time). Holdings/positions: parsers only, see roadmap G-12 | CODE_COMPLETE, unit-tested |
| Upstox | `client_id`, `redirect_uri` (= the same loopback callback), `client_secret`; daily token from the OAuth sign-in | Upstox developer apps | Integration Hub → Upstox | plan not stated on the pages read | `GET /v2/user/profile` (is_active only); index quotes stay OFF until the index instrument keys are confirmed against Upstox's instrument master | BLOCKED_BY_CREDENTIAL |
| Dhan | `client_id`, `access_token` (24 h) | Dhan web console | Integration Hub → Dhan | Data API plan for market data | `GET /v2/profile` (token validity read conservatively as IST) | BLOCKED_BY_CREDENTIAL |
| FRED | `api_key` (32 lowercase alphanumerics) | fred.stlouisfed.org account → API keys | Integration Hub → FRED | free | one observation (`limit=1`) of the first tracked series | BLOCKED_BY_CREDENTIAL |
| Apify (optional; self-hosted Crawlee was chosen instead) | API token | Apify console → Integrations | Integration Hub → Apify (a connection row exists, `NOT_CONFIGURED`) | billed per actor run | `GET /v2/users/me` only (TWINS reads `username` and nothing else; the response also carries e-mail and a proxy password, never stored). **An actor run is a paid call: separate explicit approval, a frozen input, a per-run cost cap and a timeout; never retried** | BLOCKED_BY_CREDENTIAL |
| OpenRouter (AI) | already connected by the owner (20 Nov 21:12 UTC) | — | — | prepaid credits; TWINS budget $10/month hard stop (D50) | AI gateway → models refresh (public catalogue, free); a paid completion only after you approve turning AI routes on | CONNECTED; routes DISABLED_BY_SAFETY. Owner housekeeping: the monthly key reset; removing `ba0c06a5`'s old connection needs your explicit yes |
| SMTP (mail) | host, port, user, password, from address; a verified sending domain (SPF, DKIM, DMARC, return-path) | your mail provider | macOS Keychain items read by the launcher (`EMAIL_DELIVERY.md`) | provider-dependent | the mail test against the provider after domain verification; Access Codes stay out of e-mail over SMTP unless you turn that on | BLOCKED_BY_CREDENTIAL (local outbox in use) |
| External alerts | `TWINS_ALERT_RELAY_URL` + token, or `TWINS_ALERT_WEBHOOK_URL` + secret | your relay / webhook | deployment level (Keychain), never the browser | destination-dependent | a test alert; delivery is claimed only on a 2xx from the destination | CONFIGURATION_REQUIRED |
| Telegram Bot API (optional; TDLib capture is the path in use) | bot token; a **public HTTPS webhook** (443/80/88/8443) | @BotFather | Integration Hub → Telegram intake | free | `getMe` (proves the token only); delivery needs a verified webhook delivery from an approved chat | CONNECTED (getMe), no webhook |
| WhatsApp Cloud API | Meta business account, phone number, permanent token, public webhook | Meta developer console | Integration Hub → WhatsApp | Meta pricing | connection test + signed webhook | BLOCKED_BY_PROVIDER |

## 3. Sources waiting on permission (no credential can fix these)

| Source | What is needed | Status |
|---|---|---|
| SEBI (official feed) | the owner's e-mail asking SEBI's permission (its Website Policy requires it before material is reproduced); then approve the terms in the hub with the reviewed text | BLOCKED_BY_PERMISSION |
| PIB | its robots.txt refuses TWINS's crawler (HTTP 403); TWINS never bypasses this. Needs PIB to allow the user agent, or an official API | BLOCKED_BY_PROVIDER |
| RBI | robots.txt refused (HTTP 418); its disclaimer prohibits caching and framing | BLOCKED_BY_PERMISSION |
| Moneycontrol | Terms of Use prohibit automated collection without written permission; connection off (`PERMISSION_DENIED`) | BLOCKED_BY_PERMISSION: written permission or disconnect |
| NSE, BSE feeds | terms and robots.txt review (not done); stays treated as not approved | BLOCKED_BY_PERMISSION |
| Federal Reserve RSS | available (proved on a test database, 20 items); on :3180 a feed connection must be approved and enabled by an administrator | CONFIGURATION_REQUIRED |
| Website crawling (any site) | `twins-local.sh web-crawl on --reason "…"` (owner), plus per-site terms approval with evidence and approved rules; the second-administrator policy is ON | DISABLED_BY_SAFETY |
| Ledger export to the news agent | `twins-local.sh ledger-export agent --reason "…"` (owner) | DISABLED_BY_SAFETY |

## 4. Source permission register (Section 5 of the directive)

| Domain | Terms of service | robots.txt | Authentication | Rate limits | Licensing / storage / commercial use | Approved collection method |
|---|---|---|---|---|---|---|
| pib.gov.in | Copyright Policy reviewed (hash recorded) | **refuses** TWINS (403) | none | n/a | government content; reuse with attribution | none until robots allows |
| sebi.gov.in | Website Policy: linking needs no permission (they ask to be told) | allows (only /js, /css disallowed) | none | `ttl` 60 min on the feed | reproducing material is free of charge after asking permission by e-mail, reproduced accurately, source acknowledged | RSS, every 60 min, after the permission e-mail |
| rbi.org.in | Disclaimer prohibits caching, links and framing except as stated | **refused** (418) | none | n/a | prohibited | none |
| moneycontrol.com | **prohibits** automated collection without written permission | **refused** (403, Akamai) | none | n/a | prohibited | none |
| nseindia.com, bseindia.com | not reviewed | not read | none | unknown | unknown | none (treated as not approved) |
| federalreserve.gov | US government feeds | n/a (feed) | none | not stated | public domain | RSS (test database only so far) |
| api.apify.com | Apify terms; the actor and the target site's terms apply to the data | n/a (API) | Bearer token | 60/s per resource; 429 with back-off from 500 ms | per actor and target | API, approved actors only |
| api.kite.trade | Kite Connect terms (personal use of your own account) | n/a (API) | API key + daily token | quote 1/s, historical 3/s, other 10/s | data for your own use | API, read-only |

Sources: `PHASE3_SOURCE_REGISTER_2026-11-21.md`, `MONEYCONTROL_TERMS_REVIEW_2026-11-21.md`, `readiness.ts`. TWINS never bypasses 401, 403, 418, CAPTCHA or bot protection: the crawler stops on each (`WEB_INTELLIGENCE_CRAWLEE_2026-11-20.md`).
