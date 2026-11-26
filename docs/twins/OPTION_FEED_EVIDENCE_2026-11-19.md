# First real option-data read: evidence report (19 November 2026)

Read-only check of what the owner's first real press of **Refresh option data** left on the persistent instance. Nothing on the instance, its database or any provider was changed or called for this report. The files were read with the engines' own parsers; only counts, times and hashes are recorded here.

## 1. The press

| Field | Value |
|---|---|
| Who | the feed owner (TRADER), from the hub, on their own Kite connection |
| When | audit `started` 15:02:11 IST (09:32:11 UTC), `finished` 15:02:14 IST: about three seconds |
| Requests to Kite | 3 (instrument list, two index quotes, one batch of 252 instruments) |
| Outcome | `WRITTEN`, four documents |
| History event | `OPTION_DATA_REFRESHED` (INGESTION) on the Kite connection, with the four document hashes |
| Audit rows | `INTEGRATION_OPTION_REFRESH` `started`, then `finished` (`status WRITTEN, written 4, requests 3`) |

The `started` row was written before Kite was contacted. An earlier answer in the chat ("Option data updated") arrived before any press existed on the instance; this report is based only on the instance's own records.

## 2. The four files

All four are mode `0600`, accepted by the engines' own strict parser, and their SHA-256 equals the hash recorded on the connection's history.

| File | Size | Document time (UTC) | SHA-256 (first 12) |
|---|---|---|---|
| instrument reference | 1 067 799 bytes | 09:32:12.352 (the moment the list was read) | `15a65cf23edd` |
| quotes | 49 568 bytes | 09:31:54 (oldest quote in it) | `2ccde0992a66` |
| option quotes | 63 695 bytes | 09:31:54 (oldest quote in it) | `11086cb4fa6f` |
| option chain | 8 026 bytes | 09:32:12 | `cce30424be5d` |

## 3. What Kite's real instrument list contained

This was the main real-data risk: the parser had only seen a synthetic list and refuses a list it cannot trust. It accepted the real one.

| Underlying | Options | Option expiries | Futures | Lot size |
|---|---|---|---|---|
| NIFTY | 2 106 | 18 (nearest 23 November, then 1 December) | 3 | 65 |
| BANKNIFTY | 1 285 | 6 (nearest 23 November, then 29 December) | 3 | 30 |
| SENSEX | 3 708 | 19 | 3 | 20 and 25 (two values across expiries) |

7 108 contracts in all, every one written to the reference. The nearest NIFTY and BANKNIFTY expiry is **Monday 23 November**, not a Tuesday, which fits an exchange holiday on Tuesday 24 November: a detail a synthetic list would not carry. The synthetic test list used a lot size of 75 for NIFTY; the real one is 65, and nothing in the product depends on the synthetic figure.

**Not recorded:** how many rows of the list were refused as malformed. The count was shown in the browser's answer but not kept on the history. Fixed in the repository (the history now records rows in scope and rows refused); it takes effect at the next restart.

## 4. Quotes

| Check | Finding |
|---|---|
| Strike window | followed the index: NIFTY 24 700 to 26 200 (31 strikes), BANKNIFTY 61 400 to 64 400 (31 strikes), each for two expiries |
| Requested and written | quotes 252 of 252; option quotes 248 of 248; chains 4 of 4 |
| Freshness | every option quote's exchange time lay between 09:31:54 and 09:32:13 UTC, at most 20 seconds before the read; none was left out as stale or untimed |
| Fields present | premium, bid, ask and open interest on all 248; the index level attached to all 248 |
| Implied volatility and greeks | absent on every quote and every chain row, as designed: Kite sends none and nothing is computed |
| Chains | 22 rows each (11 strikes each side of the money, calls and puts), open interest on every row |
| Consistency | all 248 quoted contracts are listed in the reference written by the same press |

## 5. What this verifies, and what it does not

**Verified with real data:** the option-data read through the owner's own Kite connection, end to end: gate, audit before the read, three requests, Kite's real instrument naming and columns, quote mapping, the four documents and their hashes.

**Not verified:**

- **The agents reading these files.** The research agents are off on the instance (decision D14), so no agent has consumed real option data yet.
- **Thinly traded strikes.** Every strike in today's window was quoted within 20 seconds. A wider window, a quieter session or a far expiry may behave differently.
- **A second source.** No price was compared against another provider.
- **Market-closed behaviour on real data.** Tested with fixtures only.

**Still outstanding from the earlier restart:** no market-feed refresh and no scan has been pressed since the scan-evidence code went live, so that evidence is still unproven on real data.
