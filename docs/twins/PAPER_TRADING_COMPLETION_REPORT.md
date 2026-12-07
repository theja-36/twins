# Paper trading completion report (26 November 2026)

*Deliverable 6, owner directive of 26 Nov 2026, section 8. The stage-by-stage evidence from 26 Nov is in [FINAL_PAPER_TRADING_E2E_REPORT.md](FINAL_PAPER_TRADING_E2E_REPORT.md) and [PAPER_TRADING.md](PAPER_TRADING.md); this report adds the directive's checklist and the simulation assumptions. **No paper code changed in this mission.** The engine is TWINS's own deterministic simulation. **A simulated fill is never a broker fill**: it is labelled `simulated: true`, `mode: "PAPER"`, and stored with the price source it used.*

## 1. Checklist

| Requirement | Status | Where |
|---|---|---|
| Entry orders | TESTED | `requestPaperExecution` (idempotent request, re-checks approval and risk) |
| Market order simulation | TESTED | the fill price is the fresh price ± slippage |
| Limit order simulation | PARTIAL | the fill logic respects a limit price (no fill beyond it), but **no request path creates a limit entry** today |
| Fill logic | TESTED | a fill only on a price **under 60 s old** (`maxPriceAgeSeconds`); an option fills on its own premium, never on the underlying's |
| Partial fills | TESTED | `fillFraction` < 1 fills whole lots per pass, the rest stays open |
| Slippage | TESTED | adverse, entry 5 bp and exit 5 bp by default (`TWINS_PAPER_SLIPPAGE_ENTRY_BPS` / `_EXIT_BPS`, 0–500) |
| Brokerage and transaction costs | CONFIGURATION_REQUIRED | brokerage, STT, exchange, GST, stamp duty and SEBI fee from dated fee schedules in the database; **0 rows on :3180**, so sizing refuses |
| Positions, average entry price | TESTED | `paper_positions`; average from fills; exact decimal strings |
| Realised and unrealised P&L | TESTED | server-side; unrealised only when a fresh mark exists |
| Stop-loss | TESTED | mandatory stop rule; a stop exit when breached |
| Targets, partial profit booking | TESTED | ladder 0.5 / 0.25 / 0.25 of the position |
| Trailing stop-loss | TESTED | trailing after the first target; break-even after target 1 |
| Final exit | TESTED | the last rung, the stop, or a manual exit (full or partial quantity) |
| Order rejection | TESTED | a refused request is `RISK_BLOCKED` with reasons; a disabled engine is `EXECUTION_DISABLED`; nothing is created |
| Expiry and square-off | TESTED | expiry exits for options; time exits |
| Reconciliation | TESTED | the database fill check (`paper_position_fill_check`); healing of a committed fill whose position was not updated (a worker died in between) |
| Trade audit | TESTED | orders, fills, position events and outcomes are append-only; approvals are door-written |

## 2. Simulation assumptions (stated so nobody mistakes them for market facts)

1. **The price** is the latest price from a registered source, under 60 s old. A FIXTURE source is labelled FIXTURE.
2. **Slippage** is a fixed, adverse basis-point amount on every fill. Real slippage depends on size, depth and volatility; this does not model market impact.
3. **Liquidity** is assumed infinite at the slipped price. Partial fills come from `fillFraction`, not from the order book.
4. **Latency** is zero beyond the price-age limit.
5. **Charges** come from the fee schedules in force on the fill date. Without them, nothing is sized.
6. **Gaps:** a stop is filled at the next observed price after the breach, which may be worse than the stop. Nothing is filled "at the stop" by assumption.
7. **Corporate actions and contract rollover** are not simulated. Index options expire and are exited.

## 3. On the persistent instance

There are 0 paper orders, fills and positions. Three things block a paper fill, all owner actions:
1. a fresh price: the Kite token is daily, and the feed refreshes on a press (D23);
2. instrument terms and fee schedules, from the official documents;
3. a QUALIFIED decision, which needs a candidate (see the opportunity engine spec).

**No trade was invented** to make the chain look complete.

## 4. Whole-chain proof on fixtures

- `tests/integration/demonstration/masterWorkflow.test.ts`: signal → learning, and scan → learning.
- The ten-trader isolation test: ten complete paper trades from scan to close, each trader with their own capital and policy.
- `tests/integration/auth/paperExecutionApi.test.ts`: approval alone creates no order; one request, one order, one fill, one position; refusals; concurrency; exit; outcome.

These ran in this mission's integration run ([END_TO_END_ACCEPTANCE_TEST_REPORT.md](END_TO_END_ACCEPTANCE_TEST_REPORT.md)).
