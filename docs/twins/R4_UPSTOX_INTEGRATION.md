# R4 Upstox integration (R4-D)

**Status: IMPLEMENTED in R4 (read-only) · CREDENTIAL_BLOCKED · index instrument keys UNVERIFIED.** File: `apps/api/src/integrations/adapters/upstox.ts`.

## 1. Why it is implemented

The official API documents what TWINS needs for read-only market data:
- authentication;
- profile;
- full market quote with identity (`instrument_token`);
- historical candles (v3);
- an instrument master.

Every element below is taken from the pages listed in `R4_OFFICIAL_DOCUMENTATION_REGISTER.md`. Where they contradict themselves, only the unambiguous form is accepted.

## 2. Contract implemented

| Element | Implementation | Basis |
|---|---|---|
| Authentication | Bearer access token stored through the hub's write-only, encrypted credential endpoint (AAD-bound to user, instance, version, provider). TWINS does NOT run the OAuth exchange (it needs the client secret and a redirect URI); the owner logs in outside TWINS or uses the dashboard's documented manual token. | Auth / get-token pages |
| Token lifecycle | Help text states expiry at 03:30 IST the next day; a 401 is CREDENTIAL_EXPIRED and the integration is switched off until re-tested (existing lifecycle) | get-token page |
| Profile | `GET /v2/user/profile`; ONLY `is_active` is read; `is_active: false` → PERMISSION_DENIED; UDAPI100058 → PERMISSION_DENIED. E-mail, name, user id and broker are discarded unread (tested). | get-profile |
| Quote | `GET /v2/market-quote/quotes?instrument_key=…`; the entry is located by `instrument_token` = the request key, because the response map key (`SEGMENT:SYMBOL`) differs and is not trusted; two entries for one key are refused | full-market-quote |
| Exchange time | `last_trade_time` as a 13-digit epoch-ms string (or the same as a JSON integer) ONLY | Described as ms; example is 13 digits |
| Provider time | `timestamp` as ISO-8601 with an explicit offset, or 13 digits; anything else is INVALID | Described as ms but the example is ISO `+05:30`: ambiguous |
| Historical candles | `GET /v3/historical-candle/{key}/{unit}/{interval}/{to}/{from}`; unit/interval checked against the documented ranges; candle `[ts, o, h, l, c, v, oi]`; ONLY ISO-with-offset timestamps; series validation (duplicates, order, gaps) | v3 historical page (type number vs ISO sample: ambiguous) |
| Instrument master | `parseUpstoxInstruments` over decompressed records: key format, segment prefix, type, exchange token, lot size (derivatives), expiry (raw integer, unit undocumented), strike (options), underlying; duplicate keys refused on both rows | instruments page |
| Errors | 401 CREDENTIAL_EXPIRED; 403 PERMISSION_DENIED; 429 / 5xx retried once with Retry-After (reads only); UDAPI1087 / 100011 / 1021 → NOT_SUPPORTED | pages above |
| Rate limits | One request per test, two per test-plus-quote, one per verification; far below 50/s | rate-limiting page |
| Response size | 4 MB cap while streaming | R4 bounded reader |
| No order path | Fixed host, GET only, `redirect: "error"`; the source contains no order, GTT or payout path | — |

## 3. The connection test

1. `GET /v2/user/profile` → authenticated (or a fixed failure code).
2. One full quote for `NSE:NIFTY 50` (key `NSE_INDEX|Nifty 50`, **unverified**):
   - `receivingData: true` only when `last_trade_time` parses and is within 15 minutes;
   - `false` when it is older;
   - `null` when only a provider time, no time, an unparsable time or another instrument came back.
3. Evidence recorded: `accountActive`, `quoteTimestamp` (EXCHANGE / PROVIDER_ONLY / ABSENT / UNPARSABLE).

## 4. Open items, kept explicit

| Item | Why open | How it closes |
|---|---|---|
| Index instrument keys (`NSE_INDEX|Nifty 50`, `NSE_INDEX|Nifty Bank`, `BSE_INDEX|SENSEX`) | Only the key FORMAT is documented. A wrong key fails closed: the API's invalid-key error becomes NOT_SUPPORTED, and another instrument's response is INSTRUMENT_MISMATCH. | Read the real instrument master (public, but an external download: Gate B) and correct `packages/shared/src/marketdata/instruments.ts` |
| `timestamp` semantics | Documentation contradicts itself | Real responses, or a clarification from Upstox |
| WebSocket (protobuf v3) | Not needed for verification; a binary feed with its own proto | A later stage |
| Subscription and pricing | Not stated on the pages read | Owner confirms with Upstox |
| Extended token | "primarily for read-only access"; expiry not stated | Not used |

## 5. Real verification

Checks `upstox.profile+quote` and `upstox.observation` in `scripts/ops/provider-verify.ts`.

**Credential checklist.**
1. An Upstox account and a Developer App.
2. The day's access token (login flow or dashboard).
3. Export `TWINS_VERIFY_UPSTOX_ACCESS_TOKEN`.
4. Run with `--authorise-read-only upstox.profile+quote`.

A `NOT_SUPPORTED` quote means the index key must be corrected from the instrument master. It does not mean the account lacks access.
