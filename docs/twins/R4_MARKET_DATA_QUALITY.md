# R4 market-data normalisation and quality (R4-E)

**Implementation:** `packages/shared/src/marketdata/` (pure, no I/O):
- `decimal.ts`
- `observation.ts`
- `series.ts`
- `reconcile.ts`
- `instruments.ts`

**Tests:** `tests/unit/marketdata/r4CanonicalContract.test.ts` (18).

## 1. Pipeline audit: what existed

| Path | Values | Timestamps | Quality | Gap |
|---|---|---|---|---|
| Yahoo bars → `ingestMarketBars` → `market_observations` | JS numbers, written with `toString()` into `numeric` columns | `observedAt` from the provider; `received_at` from the clock | `checkMarketBarQuality` (finite, non-negative, high ≥ low); conflicts on the same key flagged and audited | Floats on the way in; no open/close-within-range check |
| Kite → `mapFullQuote` → quote book → snapshot export → agents | JS numbers | upstream `timestamp` only; `fetchedAt` kept separately | `quoteProblem` validator; future skew; `ageMs` | Floats; no shared contract with other providers |
| Hub `marketData.ts` (`normaliseQuote`, `routeQuote`) | decimal strings | exchange time vs ingestion time | conflict beyond 0.5 % surfaced; stale never served | **Used only by its tests** |
| Dhan option chain → file | numbers | provider `as_of` | per-leg checks; IV and Greeks labelled as Dhan's | — |

R4 adds one canonical contract that every provider observation can be expressed in. It is used by the hub's market-data verification, the Kite and Upstox `observe` capability, the Upstox candle series and the verification runner. The existing paths are unchanged, so no engine's inputs change (`R4_DATA_FLOW_VERIFICATION.md`).

## 2. The canonical observation

| Field | Rule |
|---|---|
| `provider`, `providerInstrumentId` | The adapter's id and the provider's own key, exactly as sent and echoed |
| `canonicalInstrumentId`, `exchange`, `segment`, `symbol` | TWINS's `EXCHANGE:SYMBOL`; must equal what was asked for, else INSTRUMENT_MISMATCH / EXCHANGE_MISMATCH |
| `type` | QUOTE, CANDLE or OPTION_SNAPSHOT |
| `values` | `last, open, high, low, close, volume, openInterest, bid, ask` as **exact decimal strings**; `null` = not supplied (never 0) |
| `currency` | INR unless the provider states otherwise; any other stated currency is UNEXPECTED_CURRENCY (INVALID) |
| `exchangeTimestamp` | ONLY what the provider documents as exchange time |
| `providerTimestamp` | A provider-side time with other or undocumented semantics |
| `ingestedAt` | TWINS's clock, and never substituted for either of the above |
| `provenance` | Stated by the adapter: LIVE / DELAYED / HISTORICAL / FIXTURE / SIMULATED; missing → UNKNOWN_PROVENANCE (INVALID) |
| `quality` | Derived: VALID, STALE (too old), UNVERIFIED (no exchange time, so freshness cannot be proven), INVALID |
| `issues` | Fixed codes with the field concerned |
| `responseRef` | A safe reference (a request id), never a body or credential; null when the provider gives none |
| `option` | Contract identity and a Greeks block with an explicit basis (`R4_HISTORICAL_AND_OPTIONS_DATA.md`) |

**Exact decimals.**
- Text has at most 8 fraction digits, no exponent and no whitespace.
- JSON numbers use their shortest round-trip form; anything not exactly representable is refused, never rounded (for example `0.1 + 0.2`).
- Comparison and basis-point differences use scaled BigInt; `exceedsToleranceBps` is exact.

## 3. Validation coverage (each case has a test)

| Case | Code | Quality |
|---|---|---|
| Missing field / null value | MISSING_FIELD (value stays null) | INVALID |
| Invalid decimal string (e.g. `24,350.15`, `1e5`) | INVALID_DECIMAL | INVALID |
| Negative price / zero price | NEGATIVE_PRICE / ZERO_PRICE (zero volume is valid) | INVALID |
| Invalid OHLC (high < low; open or close outside the range) | INVALID_OHLC | INVALID |
| Duplicate candles (identical) | DUPLICATE_CANDLE (repeat dropped, counted) | series issue |
| Conflicting duplicates (same time, different values) | CONFLICTING_DUPLICATE (BOTH excluded) | series issue |
| Out-of-order candles | OUT_OF_ORDER (sorted, values unchanged, reported) | series issue |
| Missing intervals | MISSING_INTERVAL with exact count and gap ranges (from the exchange calendar and the 09:15–15:30 IST session) | series issue |
| Candle off the session grid | UNALIGNED_CANDLE | series issue |
| Future timestamp (> 120 s skew) | FUTURE_TIMESTAMP | INVALID |
| Unparsable timestamp | INVALID_TIMESTAMP | INVALID |
| Stale data | STALE (value kept for reporting) | STALE |
| No exchange timestamp | NO_EXCHANGE_TIMESTAMP | UNVERIFIED |
| Instrument mismatch / exchange mismatch | INSTRUMENT_MISMATCH / EXCHANGE_MISMATCH | INVALID |
| Unexpected currency | UNEXPECTED_CURRENCY | INVALID |
| Partial provider response | `batchCompleteness` lists missing and unexpected keys; never filled | reported |
| Conflicting provider quotes | reconciliation CONFLICT | check verdict |

**Gaps and holidays.** Expected slots come only from the exchange calendar TWINS already has (weekends plus `TWINS_KITE_HOLIDAYS`, the same configuration as the Kite market-hours module and the R3 scheduler). With no holidays configured, a holiday shows up as a gap, the report says `calendarComplete: false`, and the issue text says why. A gap is never silently excused.

## 4. Provider reconciliation

`reconcileObservations(a, b)` compares two observations only when they are genuinely comparable:
- same canonical instrument, type and currency;
- both VALID;
- the same provenance class (a delayed feed is never compared with a real-time one);
- neither FIXTURE nor SIMULATED;
- two different providers;
- exchange timestamps within **5 s** of each other;
- a value present on both sides.

| Verdict | Meaning |
|---|---|
| AGREE | Difference ≤ tolerance (default **50 bps**, the quote router's tolerance since Stage 10.3) |
| CONFLICT | Difference > tolerance: both observations are kept and **neither is chosen**; recorded as a quality event |
| NOT_COMPARABLE | Any precondition failed; the reasons are listed (e.g. `provenance_differs:LIVE/DELAYED`, `timestamps_too_far_apart`, `b:unverified`) |

## 5. Where quality events are recorded

**Migration 0064, `market_data_checks`:**
- one row per verification a user runs from the Integration Hub;
- holds the instrument, providers, verdict, the canonical observations, the issues and the tolerance and difference;
- owner-only RLS (FORCE) and append-only (`twins_integration_guard`);
- no credential, response body, account id, e-mail or name.

Each check also writes:
- a `MARKET_DATA_CHECKED` event on each connection's history;
- a hash-chained `MARKET_DATA_CHECK` audit row.

## 6. Measured overhead (local, `scratchpad/r4/perf.mts`)

| Operation | Cost |
|---|---|
| Build and validate one quote observation | 1.46 µs |
| Reconcile two observations | 0.68 µs |
| Validate a full 1-minute session (375 candles, gaps and grid) | 0.53 ms |
