# TWINS options contract and market-data readiness (26 November 2026)

*Deliverable 7. Live facts: read-only reads of the persistent instance's database and feed files (26 Nov 00:20 UTC). Nothing was fetched from a provider. "Provider data" below means the owner's own Kite data of 19 Nov.*

## 1. Blocker by blocker

| Item | Where it comes from | State on :3180 | Status | What resolves it |
|---|---|---|---|---|
| Contract master (for Telegram option claims) | `TWINS_OPTIONS_PROVIDER_SNAPSHOT` or `TWINS_OPTIONS_MANUAL_REFERENCE` (worker), exact match on underlying, strike, type, expiry date | **neither is set** → `contract.master_unconfigured` on all 16 real claims | **CONFIGURATION_REQUIRED + BLOCKED_BY_CREDENTIAL** | a full Kite instruments dump (needs the sign-in) converted into a provider snapshot by the **new importer** (`npm run options:import-kite -- --csv <dump>`, 26 Nov; tested), then `TWINS_OPTIONS_PROVIDER_SNAPSHOT=<file>` for the worker (a launcher setting + restart: owner's yes). The feed's own instrument reference cannot serve: it keeps **no strike, tick size or token** (7 108 rows with underlying, expiry, type, lot size, market, active) |
| Expiry year | the message | 9 real claims "day month" without a year, 7 without an expiry | **REAL_DATA_VERIFIED refusal** | never guessed; an explicit owner policy could allow resolution against the master when exactly one listed contract matches (not implemented) |
| Strike | message + master | parsed from text; unverifiable without the master | BLOCKED (master) | as above |
| Underlying | message (NIFTY, BANKNIFTY, SENSEX supported) | parsed; unsupported underlyings refused as `options_unsupported` | **TESTED + REAL** | — |
| Lot size | instrument reference (Kite) / sizing terms | in the 19 Nov reference; **sizing terms table empty (0 rows)** | **CONFIGURATION_REQUIRED** | the owner enters NIFTY/BANKNIFTY option terms from the official documents (Platform datasets; `POSITION_SIZING.md` §10) |
| Tick size | sizing terms / full dump | absent | CONFIGURATION_REQUIRED | as above |
| Instrument token | full Kite dump | absent from the reference | BLOCKED (sign-in) | the dump |
| Option premium | option quotes (Kite) | 248 real quotes of 19 Nov (bid, ask, premium, volume, OI) | **REAL_DATA_VERIFIED (19 Nov), stale** | a fresh option-data refresh in market hours |
| Open interest | option quotes / chain | in the 19 Nov files; chain for 4 expiries (NIFTY 23 Nov, 1 Dec; BANKNIFTY 23 Nov; …) | REAL_DATA_VERIFIED (19 Nov), stale | refresh |
| IV and greeks | option quotes carry `iv`, `delta`, `gamma`, `theta`, `vega` fields; TWINS's own model is **inert** pending D9 (a risk-free rate) | provider-reported fields only | **PARTIAL**: provider values labelled as the provider's; TWINS's model waits for D9 | D9 |
| Liquidity | quotes (spread, depth); D11 limit 50 bp | 95 of 248 real quotes were wider than 50 bp (19 Nov) | REAL_DATA_VERIFIED, decision open | D11 |
| Transaction costs | fee schedules (brokerage, STT, exchange, GST, stamp, SEBI) used by sizing | **fee schedules table empty (0 rows)** | **CONFIGURATION_REQUIRED** | the owner enters the NFO options fee schedule from the official documents |

## 2. What was implemented here

- **Kite instruments dump → contract master importer** (`packages/signals/src/options/kiteImport.ts`, `scripts/options-import-kite.ts`, `npm run options:import-kite`): Kite's documented dump columns only; supported index options (NFO-OPT / BFO-OPT, NIFTY / BANKNIFTY / SENSEX); whole strikes, ISO expiry dates, positive lot sizes; tick size verbatim; `instrument_token` kept as the contract id; malformed rows rejected with reasons; local file only (never downloads, never calls Kite); writes a git-ignored snapshot and enables nothing. The worker's existing snapshot validator now accepts `kite` as well as `dhan` and refuses a file that mixes providers. Tests: `tests/unit/signals/options/kiteImport.test.ts` (5: kept/skipped/rejected counts, header refusal, exact verification and near misses through the worker's master, mixed-provider refusal, the script end to end); the live-trading guard coverage includes the new script.
- Nothing that guesses a contract. The audit's question "can the feed's reference be the master?" was answered by reading it: **no** (no strikes).
- The regime provider (research) and the parser fix reduce noise in the claims pipeline; neither changes contract verification.

## 3. Exact dependency chain to verify one real option claim

1. Owner: the feed owner's Access Code, then the Kite sign-in in market hours.
2. **Remaining build step (G-20, small):** the feed's option-data refresh already downloads the instruments dump but keeps only the reduced reference; it should also write the provider snapshot (with this importer) beside it, owner-only. Until then the owner would need the raw CSV some other way. Then: approve setting `TWINS_OPTIONS_PROVIDER_SNAPSHOT` for the worker and a worker restart (the master is read at start).
3. Owner: sizing terms and the fee schedule.
4. The channel: a claim with a full expiry (day, month, year) and a stop-loss with a clear basis, or the owner's per-source default basis.
