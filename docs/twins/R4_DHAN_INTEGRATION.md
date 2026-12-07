# R4 DhanHQ integration (R4-D)

**Status: IMPLEMENTED · CREDENTIAL_BLOCKED.** No real Dhan response exists in this repository's records.

## 1. The fail-closed rule is preserved

Re-read on 2026-11-15:
- only `/marketfeed/quote` carries `last_trade_time`;
- its format is not defined (the example is `01/01/1980 00:00:00`);
- its description reads "Last traded quantity", a documentation error.

So freshness cannot be established from documentation. The adapter keeps `receivingData: null` and Dhan quotes never count as fresh in routing or reconciliation. Changing that needs both a documented format and real responses that confirm it.

## 2. Verified elements

| Item | Implementation | Documentation |
|---|---|---|
| Client identity | `client-id` header; the profile's `dhanClientId` must equal the configured id, else PERMISSION_DENIED (another account's token is never accepted) | `dhanClientId` "User specific identification" ✓ |
| Token validity | `GET /v2/profile`; 401 → CREDENTIAL_EXPIRED | "can be used to check validity of access token" ✓ |
| Token expiry | **R4 fix:** `tokenValidity` parsed strictly as `DD/MM/YYYY HH:MM[:SS]` in IST; impossible dates refused; unknown format → evidence `tokenExpiry: UNKNOWN` (not a failure) | Example `30/03/2025 15:37`, no zone stated; other Dhan expiry times are documented "as per IST" |
| Data plan | **R4:** `dataPlan` reported as evidence (ACTIVE / INACTIVE / UNKNOWN) | "Data API subscription status" (`Active`/`Deactive`) ✓ |
| Quote endpoints | not called by the hub | POST, ≤ 1000 instruments, 1 request/s |
| Historical data | not implemented in TWINS | Epoch timestamp unit not stated: not implemented on purpose |
| Instrument master | not implemented | The security-ID column is not named on the page |
| Option chain | Owner-run file import (`scripts/options-import-dhan.ts`); provider-reported IV and Greeks kept and labelled as Dhan's | — |
| Static IP | not required (TWINS never calls order APIs) | "only required while using Order Placement APIs" ✓ |

## 3. The defect fixed

**Before.** `Date.parse(tokenValidity.replace(/DD\/MM\/YYYY/, "YYYY-MM-DD"))` parsed a zone-less "YYYY-MM-DD HH:MM", which JavaScript reads as the server's **local** time. On a UTC server a token reported as valid until 10:29 IST was treated as valid until 10:29 UTC, 5.5 hours too long.

**After.** `parseDhanValidity` reads the documented example form in IST, the earliest plausible instant, so a token is never trusted for longer than it can be valid.

Tested in `tests/unit/integrations/r4Adapters.test.ts`:
- a token valid until 10:29 IST is EXPIRED at 05:00 UTC;
- 31/02 is refused;
- an unknown format is reported as UNKNOWN.

## 4. Real verification

Check `dhan.profile` (`GET /v2/profile`, non-trading API, 20/s): authentication, the client-id match and data-plan evidence. It does **not** prove data flow, by design.

**Credential checklist.**
1. A Dhan account; the Data API plan for market data.
2. An access token from the Dhan web console (24 h validity).
3. Export `TWINS_VERIFY_DHAN_CLIENT_ID` and `TWINS_VERIFY_DHAN_ACCESS_TOKEN` in your own shell.
4. Run with `--authorise-read-only dhan.profile`.

## 5. Dhan as the owner's market-data source (migration 0116, 7 December 2026)

**Status: IMPLEMENTED · NOT DEPLOYED · NO REAL DHAN RESPONSE SEEN.** Owner request: the administrator connects any one of three read-only sources (Kite, Upstox, Dhan) on Connections. Dhan is the hub provider `dhan-data` (`apps/api/src/integrations/adapters/dhanData.ts`); the trader-broker provider `dhan` above is unchanged. Financial risk policy: no change.

Dhan's documentation moved: `dhanhq.co/docs/v2/` redirects to `docs.dhanhq.co/api/v2/`. Everything below was read on 2026-12-07 from its own export, `docs.dhanhq.co/docs-export.md`.

| What | Confirmed from the official pages | Used as |
|---|---|---|
| Access token | Generated on web.dhan.co (Profile, Trading & Data APIs); "valid for 24 hours" | Pasted once with the Client ID; stored sealed |
| Renewal | `GET /v2/RenewToken`, headers `access-token` and `dhanClientId`; "renews a currently active token generated from Dhan Web" for "another 24 hours"; an expired token cannot be renewed; the answer has `accessToken` and `expiryTime` | The schedule renews once less than 12 hours are left; the new token is proven with the profile call before it replaces the old one |
| Profile | `GET /v2/profile`, header `access-token`, "to check validity of access token and account setup" | The one call of the connection test and of the proof |
| Price bars | `POST /v2/charts/intraday` (intervals 1, 5, 15, 25, 60; at most 90 days a request; timestamps are epoch seconds; segment `IDX_I` listed) | 15-minute index bars; completed bars only |
| Option data | `POST /v2/optionchain/expirylist` and `POST /v2/optionchain` (headers `client-id`, `access-token`) | Index quote, option quotes and chain |
| Rate limits | Option chain 1 request per 3 seconds and 10 unique scrips per 8 seconds; Data APIs 5 per second, 100,000 a day | At least 3.1 seconds between option-chain requests, 250 ms between data requests |
| Plan | "Data APIs need an active Data API subscription on your account" | A refusal for that reason is reported as the Data API plan |
| Index IDs | NIFTY: "13 and IDX_I for NIFTY" (Expiry List and Option Chain pages). BANKNIFTY 25 and SENSEX 51: Dhan's own index list, `GET https://api.dhan.co/v2/instrument/IDX_I`, read by the owner's session on 2026-12-07 (rows `NSE,I,25,…,INDEX,25,BANKNIFTY,BANKNIFTY,Nifty Bank` and `BSE,I,51,…,INDEX,51,SENSEX,SENSEX,Sensex`) | All three are marked confirmed. Bars are read for NIFTY, BANKNIFTY and SENSEX; option data for NIFTY and BANKNIFTY (the feed's two underlyings) |
| Segment | Annexure: `IDX_I` is the index segment. SENSEX's row is `EXCH_ID BSE`, `SEGMENT I` | Every index, SENSEX included, is asked with `exchangeSegment` / `UnderlyingSeg` `IDX_I` and `instrument` `INDEX` |

**Not confirmed, and what follows from it.**
- **The profile's answer.** The current page shows none. `dhanClientId`, `tokenValidity` and `dataPlan` (shown on the page read on 2026-11-15) are used only when present; without `tokenValidity` the documented 24 hours is recorded from the moment the token was stored or renewed.
- **Whether renewal ends the old token at once.** Not stated. So nothing is stored until the new token is proven; a malformed answer or a refused new token leaves the old version active.
- **Whether `toDate` is inclusive, and whether the forming bar is returned.** Not stated. The request follows the documented sample (the last day asked is the day after the newest wanted) and every bar that has not ended is dropped.
- **Times in the option chain.** It publishes none. Nothing from it is stamped with TWINS's clock: each read first takes the index's one-minute bars, and the end of the newest completed bar is the time written. If that bar is older than the quote age limit, nothing is written for the underlying.
- **Lot sizes: the known gap.** The option chain publishes none, so **no instrument reference is written from Dhan** (a reference without lot sizes would block every option signal: `MISSING_LOT_SIZE`). The one last written by Kite or Upstox stays and ages by its own date (stale after 7 days, expired after 30); contracts listed after that refresh are not in it. Dhan does publish lot sizes elsewhere: its segment instrument list, `GET /v2/instrument/{exchangeSegment}` (for example `NSE_FNO`), has a `LOT_SIZE` column. Reading it is **not built**: it is outside the five allow-listed requests. The Dhan card says so in one line ("With Dhan chosen, option lot sizes still come from the last Kite or Upstox refresh."), and the "Use Dhan for market data?" confirmation repeats it.
- **Implied volatility and greeks.** Published by Dhan, written as null (as on the Kite and Upstox paths) until their units are confirmed.

**What Dhan can never be asked.** Only five requests exist in `DHAN_DATA_ALLOWED` (profile, RenewToken, intraday charts, expiry list, option chain), on `api.dhan.co`, with exactly the documented body keys and the index segment. Orders, positions, funds, trades, e-DIS, kill switch, IP settings and Dhan's sign-in calls are refused before anything is sent. TWINS never asks for or stores a Dhan password, PIN or TOTP and never signs in.

**Requests per refresh.** Price bars: one intraday request per index (three). Option data: per underlying, the index's one-minute bars, the expiry list and one chain per expiry: eight requests for NIFTY and BANKNIFTY, six of them option-chain requests spaced at least 3.1 seconds apart (about 16 seconds in all, two unique scrips, inside both documented limits).

**Setting it up (administrator, Connections).**
1. On web.dhan.co: Profile, Trading & Data APIs, generate an access token. The Data API plan must be active.
2. On TWINS Connections, Dhan card: "Paste Dhan token", enter the Client ID and the token. TWINS stores it, checks it with the profile call and switches the connection on.
3. Under Market data source choose Dhan. From then on the schedule refreshes from Dhan and renews the token at any hour of any day.
4. If the card says "Paste a new token" (the token expired, or Dhan refused it), repeat steps 1 and 2. One alert a day says so.
