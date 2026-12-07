# Phase 9, step 41: a price-feed outage and its reconnect, proved end to end (MD-06, 28 November 2026)

Row MD-06 said: "Per-source freshness by NSE session and stale alerts are built; the alerts fire only once the scheduler runs (A-4)."

The acceptance (REQUIREMENTS_TRACEABILITY.md): "Simulated feed outage/reconnect leaves state `stale` and blocks proposals until fresh."

The behaviour was already in the code. Only the scheduler-driven ops alerts wait on A-4. What was missing was one test that walks an outage and a reconnect through the real paper path.

**Status:** test and documentation only. No product code changed. `:3180` is unchanged.

| Suite | Result |
|---|---|
| `tests/integration/trading/feedOutage.test.ts` (real PostgreSQL, the real paper pipeline) | **1/1.** <ul><li>**Outage:** the only price is older than `maxPriceAgeSeconds` (60 s by default).</li><li>**The approved entry waits.** The order stays open with 0 filled, no position exists, and `advanceOpenOrders` fills nothing.</li><li>**Reconnect:** with a fresh price, the order fills and the position opens.</li><li>**Second outage, with a stale price below the stop:** the monitor records PRICE_UNAVAILABLE (STALE), alerts MONITORING_UNAVAILABLE ("the position is NOT being monitored") and exits **nothing**.</li><li>**Reconnect:** a fresh price below the stop exits it (STOP_HIT).</li></ul> |

The ops-level freshness alert (`ops.data.feed_stale`, opened when stale and resolved when fresh) is proved in `tests/integration/ops/canaryFeedAlerts.test.ts`. It fires on the live system only once the scheduler runs (A-4, the owner's switch).
