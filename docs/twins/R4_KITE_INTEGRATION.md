# R4 Kite Connect integration (R4-C)

**Status: IMPLEMENTED · CREDENTIAL_BLOCKED.** The only real evidence is the read-only run of **2026-10-31** (closed market, all values stale; `KITE_LIVE_CONNECTIVITY_RUN.md`). That is past evidence and is **not** presented as current verification anywhere: readiness level `HISTORICAL_EVIDENCE_ONLY`.

## 1. What exists (unchanged in R4 unless stated)

| Area | Implementation | Verified against the docs (2026-11-15) |
|---|---|---|
| API key / secret | Secret held only in the login tool's environment; the API secret is used once in the SHA-256 checksum | `checksum = SHA-256(api_key + request_token + api_secret)` ✓ |
| Access-token lifecycle | Daily token; `kite-login` tool (url, exchange, verify, status, clear); 0600 token file; a rejected token is removed | Expiry 06:00 next day ✓; `DELETE /session/token` exists (not used by TWINS) |
| Session authentication | `verifySession()` = `GET /user/profile`, the only way a token becomes "verified" | ✓ (profile returns no tokens) |
| Read-only guarantee | `allowlist.ts`: market-data GETs, account GETs and the one `POST /session/token`; every write verb on every order, GTT and position path is refused; the client has no write method | ✓ |
| Instrument master | CSV parser; in-scope NIFTY / BANKNIFTY / SENSEX indices, futures, options; real dump reconciled 2026-10-31 (110 311 rows) | ✓ |
| Exchange / instrument identity | `exchange:tradingsymbol` keys; a returned `instrument_token` must equal the catalogue's; unexpected keys reported | ✓ |
| Quote retrieval | `/quote` ≤ 500 per request, `/quote/ltp`, `/quote/ohlc` ≤ 1000 | ✓ |
| Timestamps | `timestamp` (IST, no marker) → UTC instant; the placeholder `0000-00-00 00:00:00` and impossible dates refused; candle `+0530` offsets kept as given; never the local clock | ✓ `timestamp` = exchange time of the packet |
| LTP / day OHLC | No upstream timestamp: refused as a dated price (`lastPriceFromLtp` returns `no_upstream_timestamp`) | ✓ no timestamp on those endpoints |
| Historical candles | `getCandles` / `mapCandles`; per-interval span limits; continuous/oi flags | ✓ |
| WebSocket | `KiteTicker`: binary decoding, reconnection with back-off, subscription modes; decoding verified for `index_full` and `full` layouts only | WebSocket pages not re-read; unchanged |
| Rate limits | Limiter classes quote / historical / default | ✓ quote 1/s, historical 3/s, other 10/s |
| Plan restriction | `personal` (default, fail closed) vs `connect`; market data refused locally on Personal | ✓ |
| Provider errors | 403/TokenException → SESSION_INVALID (never retried); 429; 5xx; malformed envelopes | ✓ |
| Stale quotes | `ageMs` on every mapped quote; quote book refuses beyond `maxAgeMs`; hub test fresh = ≤ 15 min | ✓ |

## 2. R4 additions

- **Canonical observation (`observe`).**
  - One `GET /quote` for an allow-listed index (`NSE:NIFTY 50`, `NSE:NIFTY BANK`, `BSE:SENSEX`), Connect plan only; refused before any request otherwise.
  - The result is a canonical QUOTE observation (`R4_MARKET_DATA_QUALITY.md`): `last` as an exact decimal, `exchangeTimestamp` from `timestamp`, `providerTimestamp` null (Kite documents only the exchange time), `ingestedAt` from the server clock and labelled so, provenance LIVE, quality derived.
  - The day OHLC is deliberately not carried into the observation, because Kite's `ohlc.close` is the previous session's close.
  - An absent instrument is INSTRUMENT_MISMATCH; a placeholder timestamp is INVALID_TIMESTAMP.
- **Test evidence.** The connection test now records `plan` and `quoteTimestamp` (EXCHANGE / ABSENT / UNPARSABLE) as enum evidence on the TEST_PASSED event.

## 3. What a real verification would establish, and how

| Check (`scripts/ops/provider-verify.ts`) | Endpoint | Proves | Does not prove |
|---|---|---|---|
| `kite.profile+quote` | `GET /user/profile`, `GET /quote?i=NSE:NIFTY 50` | the token is accepted today; on a market day during the session, fresh exchange-timestamped data | WebSocket behaviour; depth; options |
| `kite.observation` | `GET /quote?i=NSE:NIFTY 50` | a canonical observation built from a genuine response | anything about other instruments |

**Credential readiness checklist (Kite)**

1. A Kite Connect app on the **Connect** plan (market data, WebSocket and historical need it).
2. `TWINS_KITE_API_KEY` and `TWINS_KITE_API_SECRET` in a 0600 file outside the repository.
3. The day's login: `kite-login url`, log in in the browser, then `kite-login exchange` (the request token is read hidden from standard input, never as an argument).
4. Export `TWINS_VERIFY_KITE_ACCESS_TOKEN` and `TWINS_KITE_PLAN=connect` in your own shell, then run the check with `--authorise-read-only <check>`.
5. Run during the NSE session (09:15–15:30 IST, trading days) for a VALID result; outside it the result is correctly STALE.

## 4. Known limitations

- No WebSocket work in R4. The 8-byte LTP, 28-byte index-quote and 44-byte quote layouts remain unverified.
- The Kite feed process (`kite-ticker run`) stays READY BUT OFF: nothing starts it.
- Market data is licensed to the Connect subscriber. Redistribution is not permitted unless the owner's agreement allows it, so TWINS shows it only to its owner.
