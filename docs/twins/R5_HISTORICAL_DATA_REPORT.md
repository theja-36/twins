# R5 historical data report

> **Superseded in part (2026-11-16).** The R5 scope-completion pass built what this report lists as missing. The current status, evidence and remaining blockers are in `R5_FINAL_CLOSURE_REPORT.md`; where the two differ, that report is correct. The description of what existed before R5 is unchanged.

**Real datasets in the repository: none.** The intake, storage, quality checks and provenance described here are implemented and tested with synthetic bars labelled FIXTURE.

## 1. What a dataset is

One immutable version of historical bars: `datasetKey` + `version`, with provider, provenance, licence note, retrieval time, a SHA-256 of its content, and a descriptor per series (instrument, timeframe, bar count, first and last bar, price adjustment as stated by the supplier, warnings).

- **PRIVATE:** one user's. Imported from the Quant Lab.
- **PLATFORM:** shared and read-only. No runtime role can write one; an owner-run load is needed (no tool for it is shipped yet).

The same key and version with different content is refused: a version never changes. Backtests name the dataset version, so a result can be reproduced from a known dataset.

## 2. Format (`twins-quant-bars-v1`)

JSON: `format`, `datasetKey`, `version`, `provider`, `provenance`, `licenceNote`, optional `retrievedAt`, and `series[]` of `instrument` (for example `NSE:NIFTY 50`), `intervalSeconds`, optional `adjustment`, and `bars[]` of `t` (ISO time with offset), `o`, `h`, `l`, `c`, optional `v`, `oi`.

Timeframes: 1, 3, 5, 10, 15, 30 minutes, 1 hour, 1 day. Exchanges: NSE, BSE, NFO, BFO.

## 3. Quality rules

**Nothing is repaired.**

| Refused (the whole file) | Reported as a warning (quality WARNINGS) |
|---|---|
| a time without a UTC offset | missing intraday bars inside a session day |
| bars not strictly ascending, including any duplicate time | weekdays with no bars between the first and last bar |
| a non-decimal, non-positive or over-precise price | a close more than 20% from the previous close |
| high below low; open or close outside the range | |
| negative volume or open interest | |
| an intraday bar outside 09:15–15:30 IST or off the timeframe grid | |
| a weekend bar | |
| an unsupported exchange or timeframe | |

A dataset with warnings can be backtested, but it **cannot validate a strategy**.

Limits of these checks:
- **Holidays.** No exchange holiday calendar is applied, so a holiday shows as "weekday without bars". The check reports; it does not decide.
- **Provider conflicts** between two datasets are not compared here. R4's reconciliation covers live quotes only.
- **Revision tracking** is by version: a corrected file is a new version; the old one stays.

## 4. Storage

Prices are stored as PostgreSQL `numeric` and read back as decimal text: no float is involved. The bar time is the exchange bar start. Retrieval time and creation time are stored on the dataset.

Verified on real PostgreSQL: 3 000 bars stored, and sampled bars (first, second, middle, last) read back equal to the values supplied.

## 5. Provenance on screen

Every dataset shows its provenance. FIXTURE and SIMULATED are shown as "NOT MARKET DATA", and a report from such a dataset carries a banner saying its figures are not the performance of any strategy in a real market.

## 6. Not built

| Item | State |
|---|---|
| Options data model (chains, bid/ask, IV, Greeks, OI change) | **not built.** R4 defined how a Greek must be labelled (provider-reported or model-derived with its inputs); no historical options store exists |
| Futures and equity bars | storable as bars; no contract-expiry or corporate-action handling beyond the supplier's statement |
| Instrument master history, lot-size and tick-size history | not built; lot and tick size are entered per run with their source |
| Exchange holiday calendar in intake | not applied |
| Import from a provider connection (Kite or Upstox historical candles) | **not built.** It would be an external call and would store licensed data; it needs authorisation and a licence check |
| Platform dataset loader | not built |

## 7. Datasets needed for real verification

1. Intraday and daily index bars (NIFTY 50, NIFTY BANK) for at least two to three years, from a licensed source, with the licence terms.
2. The fee schedules for that period, each with its official reference and effective dates.
3. Lot sizes and tick sizes for the period.
