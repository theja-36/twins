# R4 historical and options data (R4-F)

**Backtesting stays unavailable.** It needs D-R2-3's schema and ownership design to be resolved separately. R4 enables nothing that runs a backtest.

## 1. What each provider plan genuinely supports

| Capability | Kite (Connect plan) | Upstox | Dhan | Basis |
|---|---|---|---|---|
| Intraday candles | Yes: minute…60minute; span limits per interval in code | Yes (v3): minutes 1–300 from Jan 2022, 1 month per request for 1–15 min | Documented (1/5/15/25/60, 90 days per request); epoch unit undocumented → **not implemented** | official pages 2026-11-15 |
| Daily candles | Yes | Yes (from Jan 2000, 1 decade per request) | Documented; not implemented (same reason) | — |
| Historical options | Candles per instrument token with `oi=1`; expired contracts need `continuous` and only apply to futures | Per instrument key; expired-instrument APIs not read in R4 | — | — |
| Option-chain snapshot | Built by TWINS from quotes (`buildChain`): premiums, OI, volume; **no IV and no Greeks** (Kite's quote has none) | WebSocket `option_greeks` mode delivers delta/theta/gamma/vega/rho (iv only in samples): **NOT IMPLEMENTED** | Option-chain endpoint (owner file import) with provider IV and Greeks | — |
| Open interest | `oi` in full quotes for F&O; candle OI with `oi=1` | `oi` in quotes; candle element 6 | `oi` in quote and chain | — |
| Volume | Yes (not for indices) | Yes | Yes | — |
| Implied volatility | **None** | Feed only (not implemented) | Provider-reported (chain) | — |
| Greeks | **None** | Feed only (not implemented) | Provider-reported (chain) | — |
| Expiry / strike metadata | Instruments CSV (verified against the real dump 2026-10-31) | Instrument master (`expiry` unit undocumented: kept raw) | Scrip master (column names partly undocumented) | — |

A similarly named endpoint was never taken as proof of supply. Every "Yes" above is either code verified against the page or, for Kite, the 2026-10-31 real run.

## 2. Greeks in TWINS: provider-reported only, never computed

**Audit result.** No TWINS code computes Greeks or IV:
- Kite option quotes carry `iv/delta/gamma/theta/vega: null` ("never derived here", `twinsProviders.ts`);
- Dhan's are copied from the provider's chain;
- the planning simulator uses Greeks only when supplied, otherwise it reports `NOT_MODELLED`;
- the options-risk mapping marks missing Greeks as `GREEKS_NOT_SUPPLIED`.

**Labelling enforced by the canonical contract (R4).** An OPTION_SNAPSHOT observation carries a Greeks block with an explicit basis:

| Basis | Rule |
|---|---|
| PROVIDER_REPORTED | As supplied by the provider |
| NONE | No Greeks |
| MODEL_DERIVED | Requires a complete model block: model name, version, calculation time, the input values, assumptions, and the list of missing inputs. A model block with ANY missing input is GREEKS_MODEL_INCOMPLETE, so Greeks from incomplete or stale inputs can never be VALID. |
| (unlabelled) | Greeks without a basis are GREEKS_UNLABELLED → INVALID |

## 3. Option contract identity

Validated for every OPTION_SNAPSHOT (each case tested):
- underlying;
- expiry (YYYY-MM-DD, and not before today in IST: EXPIRED_CONTRACT);
- strike (positive exact decimal);
- option type (CE/PE only);
- lot size (positive integer);
- instrument token;
- exchange segment.

The snapshot timestamp follows the observation's exchange-time rules.

## 4. Remaining gaps

- No Upstox option-Greeks feed (protobuf WebSocket) in R4.
- Kite option chains have no IV or Greeks. Risk scenarios that need them report NOT_MODELLED instead of estimating.
- Historical option data is limited by each provider's retention of expired instruments, and was not examined beyond the pages above.
