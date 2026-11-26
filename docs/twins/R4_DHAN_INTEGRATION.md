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
