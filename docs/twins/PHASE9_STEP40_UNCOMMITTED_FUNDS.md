# Phase 9, step 40: funds already committed to open positions are not available again (SZ-02, 28 November 2026)

Row SZ-02 said: "Capital, available funds and existing exposure; margin is not modelled."

Re-reading the sizing code found two real gaps.
- **Double-counted funds.** The capital bound on lots used the account's whole available capital, even when its open paper positions already held most of it. Two positions could each be sized as if the other did not exist.
- **Short equity.** A short equity had no funds bound at all.

Branch `feat/p5-step37-emergency-policy`, on top of step 39 (dca69e6).

**Status:** repository only. No migration. `:3180` is unchanged.

## 1. What changed

| Where | Change |
|---|---|
| `packages/planning/src/evaluate.ts` | The evaluation reads the account's open paper positions (the real `paperPortfolioProvider`, as before). It now passes `unallocated` to sizing: the available capital less their entry notional. |
| `packages/planning/src/sizing.ts` | **The capital bound uses the uncommitted funds.** <ul><li>It never exceeds the available capital, and a negative amount counts as 0.</li><li>It is recorded in `limitsApplied` as `funds_uncommitted=...`.</li><li>When less than one lot fits, the result is ONE_LOT_EXCEEDS_CAPITAL ("one lot costs more than the uncommitted funds").</li><li>The risk budget is unchanged: only the funds bound narrows.</li></ul> **Margin:** <ul><li>A bought instrument, and now a SHORT equity, must fit in the funds at its full notional. This is an upper bound of any margin, so a margin below the full notional is never assumed.</li><li>A sold derivative is still refused (MARGIN_MODEL_UNAVAILABLE). An exchange margin model (SPAN/VAR) needs a source: the Kite margin API (O5) or the exchange files (O6).</li></ul> |

## 2. Proof

| Suite | Result |
|---|---|
| `tests/unit/planning/capitalSemantics.test.ts` | **9/9** (4 new), hand-worked: <ul><li>Available 1,000,000 with 10,000 uncommitted gives **4 lots of 25 at 100 = 10,000**, with the same risk budget.</li><li>0, negative or 2,000 uncommitted is NOT_SIZED with the funds reason.</li><li>Uncommitted funds never exceed available capital.</li><li>A short equity is funds-bound; a sold option is still refused.</li></ul> |
| `tests/integration/trading/fundsCommitted.test.ts` (real PostgreSQL, the real paper portfolio) | **1/1.** One account with 300,000 of capital and a 2% budget: <ul><li>The first position holds most of the 300,000.</li><li>The second decision's sizing records `funds_uncommitted` equal to **300,000 less the first position's entry notional** (to the paisa).</li><li>Its quantity is smaller, and its exposure fits in what was left.</li></ul> |
| Planning, risk and trading unit suites | 585/585. |

`tests/integration/support/tradingPipeline.ts` gained one option: `pipeline(user, { portfolio })`. Every earlier caller keeps the empty memory portfolio, exactly as before.
