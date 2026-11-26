# TWINS paper trading end-to-end report (26 November 2026)

*Deliverable 8. Paper execution is TWINS's own deterministic simulation (`packages/execution`, `packages/paper`, `packages/planning`, `packages/decision`); it is separate from any broker: the paper engine never constructs a broker adapter, and live trading is disabled on the instance (`liveTradingEnabled:false`). **No fake trade was created to make the pipeline look complete.***

## 1. Stage by stage

| Stage | Implementation | Fixture tests (real PostgreSQL) | On :3180 |
|---|---|---|---|
| Candidate creation | scanner / Telegram candidate cycle / contract choice (D22) | `opportunity/engine`, `telegram/*`, `opportunity/contractChoice` | 0 candidates (no fresh data since 19 Nov; Telegram claims all refused) |
| Strategy evaluation | validation gate (D1: annotate for paper) | `quant/*`, decision cycle | — |
| Risk decision | sizing with charges, stop-loss rule, limits, breakers, drawdown, portfolio limits | `planning/*`, `risk/*`, `stopLoss/*` | 36 PENDING risk decisions on Telegram claims |
| Approval | database approval function (refuses blocked / incomplete / adverse research); server revalidation; no AI approval | `trading/stage07`, browser specs | 0 |
| Paper order generation | `requestPaperExecution` (idempotent execution request) | `paper/paperCycle`, `trading/stage07Concurrency` | 0 |
| Fill simulation | fill only on a price **under 60 s old** (`maxPriceAgeSeconds` 60); `fillFraction` | same | 0 (D23: the feed refreshes on a press) |
| Brokerage and transaction costs | fee schedules (brokerage, STT, exchange, GST, stamp, SEBI) from the database (`databaseSpecs.ts`) | `planning/*` | **fee schedules: 0 rows**: sizing refuses |
| Slippage | adverse slippage on simulated fills: entry 5 bps, exit 5 bps by default (`TWINS_PAPER_SLIPPAGE_ENTRY_BPS` / `_EXIT_BPS`, 0–500) | `execution/*` | configured defaults |
| Position tracking | `paper_positions`, `paper_position_events` (append-only), DB fill reconciliation (`paper_position_fill_check`) | `paper/*` | 0 |
| P&L | realised and unrealised on marked positions (server-side) | `paper/*`, portfolio | 0 |
| Exit logic | ladder exits (0.5 / 0.25 / 0.25), break-even after target 1, trailing stop, stop exits, expiry | `trading/stage07`, `risk/expiryBreakers` | 0 |
| Outcome recording | one `trade_outcomes` row per position (unique), append-only | `paper/paperCycle` | 0 |
| Performance attribution | `outcome_attributions` (source, strategy version, channel) | `outcomes/*`, `demonstration/masterWorkflow` | 0 |

**Whole chain on fixtures:** `tests/integration/demonstration/masterWorkflow.test.ts` (signal → learning and scan → learning) and the ten-trader test (ten complete paper trades, scan → research package (SUPPLIED fixture) → evaluation → decision → approval → paper fill → partial exit → stop → close) pass in this mission's integration run. The research package there is a declared fixture; nothing claims it is real.

## 2. Determinism, audit and separation

- Deterministic: prices come from the feed files or a declared FIXTURE provider; no randomness in fills; idempotency keys on approval and execution requests.
- Auditable: approvals, fills, position events and outcomes are append-only (refused UPDATE for everyone, proved again in this mission's isolation test controls); risk decisions are hash-chained.
- Separate from the broker: the paper engine refuses every real-broker adapter; the deferred live engine is locked three ways; `orders` / `positions` (live) are 0 on :3180.

## 3. Status

**TESTED end to end on fixtures; NOT VERIFIED on real data.** What stands between :3180 and the first real paper trade, in order: fresh Kite data (sign-in), instrument terms and the fee schedule, a candidate that passes research and risk, the owner's approval, and a fresh price at fill time (D23).
