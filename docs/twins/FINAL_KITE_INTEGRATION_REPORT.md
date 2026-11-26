# TWINS Zerodha Kite integration report (26 November 2026)

*Deliverable 3. Code facts from `packages/kite`, `apps/api/src/integrations`; live facts from read-only queries of :3180 (26 Nov 00:10 UTC); official documentation: Kite Connect v3 (`user` and `portfolio` pages read 25 Nov 2026). **No Kite request was made in this mission**: the feed owner's token has expired, and signing in is the owner's own action.*

## 1. Capability status

| Capability | Status | Evidence |
|---|---|---|
| Authentication handshake (browser sign-in → `request_token` → `POST /session/token` with SHA-256 checksum) | **REAL_DATA_VERIFIED (19 Nov)** | the owner's sign-in 19 Nov 10:34 IST; `packages/kite/src/session.ts`, `client.ts` |
| API key / secret storage | **VERIFIED** | both connections store `api_secret` and `access_token` encrypted (vault key `k20261116`); only last-four hints are kept as metadata |
| Access token storage and expiry monitoring | **VERIFIED** | expiry basis `DOCUMENTED_DAILY_CUTOFF` (06:00 IST); the server marks EXPIRED on read (`service.ts`); feed owner's token expired 20 Nov 00:30 UTC |
| Plan entitlement | **configured `connect`; REAL_DATA_VERIFIED on 19 Nov** | both connections' config `plan: connect`; real full quotes with exchange timestamps and historical candles were returned on 19 Nov |
| User profile verification | **REAL_DATA_VERIFIED (connection tests)**; summary module TESTED | the hub test is `GET /user/profile`; new `getProfileSummary` drops personal fields (`packages/kite/src/account.ts`) |
| Instrument master | **REAL_DATA_VERIFIED (19 Nov)** | 7 108 instruments in the feed's reference; CSV parser reconciled with a real dump (31 Oct). The reference keeps no strike/tick/token (see the options report) |
| Quotes / exchange timestamps | **REAL_DATA_VERIFIED (19 Nov)** | `owner-feed.quotes.json`, `option-quotes.json`; 13 hub checks (all STALE in a closed market) |
| LTP / day OHLC as a price | **DISABLED_BY_SAFETY** | no upstream timestamp: never treated as a dated price |
| Historical candles | **REAL_DATA_VERIFIED (19 Nov)** | the feed's 15-minute bars come from `GET /instruments/historical/{token}/15minute` (`feedService.ts` `fetchCandles`): 329 bars per index |
| Market WebSocket | **TESTED** (decoding of two packet layouts verified on 31 Oct; reconnection logic in `ticker.ts`) | not used by the persistent instance (the feed refreshes on a press, D23) |
| Option chain with OI | **REAL_DATA_VERIFIED (19 Nov)** | `owner-feed.option-chain.json` |
| Funds and margins | **CODE_COMPLETE + TESTED (new)** | `getMargins` in `packages/kite/src/account.ts` (`/user/margins`, `/user/margins/{segment}`); 10 tests; not exposed in the hub |
| Holdings and positions | **CODE_COMPLETE + TESTED (new, 26 Nov)** | `apps/api/src/integrations/brokerAccount.ts` (`readKitePortfolio`); 4 tests incl. a repository-wide guard; not exposed in the hub |
| Broker health | **VERIFIED** | hub dimensions, connection tests, credential expiry, feed runtime status |
| Data freshness | **VERIFIED** | exchange-timestamp verdicts VALID / STALE / UNVERIFIED; agents refuse old bars (`OHLC_SNAPSHOT_TOO_OLD`) |
| Rate limiting | **TESTED** | quote 1/s, historical 3/s, other 10/s (client limiter) |
| Reconnection (WebSocket) | **TESTED** | `ticker.ts` |
| Order placement / modification / cancellation | **DISABLED_BY_SAFETY** | the client has no write method; the allow-list refuses every write verb and every order/GTT path; the deferred live-order adapter is locked three ways |

## 2. Where broker-portfolio reads live (the guard question)

The first attempt (25 Nov) put holdings/positions fetches in `packages/kite`; its existing no-order guard (`tests/unit/kite/allowlist.test.ts`) refused it, correctly. Investigation:

| Place | Guard | Verdict |
|---|---|---|
| `packages/kite/src` (market data) | no portfolio/order/GTT/top-level-margin path string | **not here** |
| `scripts/ops/kite-login.ts` | same guard (`kiteLogin.test.ts`) | not here |
| `packages/execution/src/live` (gated live adapter) | three locks; deferred by the owner | not here (deferred work) |
| `apps/api/src/integrations` (the hub: each user's OWN provider connection) | none for read-only reads | **here**: `brokerAccount.ts` |

A new repository-wide test (`tests/unit/integrations/brokerAccount.test.ts`) allows the two portfolio paths in `brokerAccount.ts` and **fails if any other production file names one**. The guards were not changed. The reads are not exposed by any route: showing broker account data in TWINS is the owner's decision.

## 3. Manual sign-in procedure (the owner, each trading day)

Kite access tokens end at **06:00 IST** every day; TWINS never automates the Zerodha login.

0. **First, once:** the configured feed owner is the **trader** account `02465d52…`, and it has **no Access Code yet** (`access_code_expiry` and the trader list show none), so nobody can sign in as it today. Either issue its Access Code (Trader Management → Manage → Issue Access Code; shown once to you) or make another account the feed owner (`bash tools/local-persistent/twins-local.sh feed-owner <user id>`; takes effect at the next `up`, which needs your yes).
1. Open `http://localhost:3180` and sign in as the feed owner (for the trader: Admin ID + Trader ID + Access Code).
2. Integration Hub → **Zerodha Kite** → **Sign in with Zerodha**. You are sent to Zerodha's own page: type your Zerodha password and TOTP there (TWINS never sees them). Zerodha returns you to `http://127.0.0.1:8765/callback` (the loopback receiver; this exact URL must be the redirect URL saved in the Kite developer console).
3. Back in the hub, press **Test connection**: expect AUTHENTICATED and a quote judged by its exchange timestamp.
4. In market hours (09:15–15:30 IST): **Refresh my market feed** and **Refresh option data**, then **Market data verification** for NSE:NIFTY 50 (expect VALID, exchange time under a minute old), then **Scan now**.
5. Record the test in the format of `PROVIDER_SETUP_CHECKLIST.md` §0 (time, authentication, records, freshness, verdict).

Never paste the access token anywhere; it is stored encrypted by the hub.

## 4. What is blocked and by what

| Item | Blocked by |
|---|---|
| Any current Kite data | **the owner's daily sign-in** (token expired 20 Nov 00:30 UTC), as the feed owner, which first needs that trader's Access Code (or a different feed owner) |
| Contract master for Telegram option claims | a fresh instruments dump (needs the sign-in) + the importer (roadmap, options report) |
| Showing funds, holdings, positions in TWINS | the owner's decision (code ready) |
| Continuous data in market hours (WebSocket) | owner decision D23 (today the feed refreshes on a press) |
