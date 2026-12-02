# Audit: market data and instrument quality (prefix MD-, weight 10%)

Read-only audit, 2 December 2026, worktree `p5-step37` at HEAD `9282a53` (step 45). Live facts come from read-only SELECTs on `twins-pg-local` (counts and timestamps only) and `ls -la` of the launcher's feed directory, taken 2 Dec about 20:45 UTC. The live instance runs `3a7ebea` (103 migrations); step 45 (0103-0105) is **not** deployed.

Unit tests run in this audit: `npx vitest run tests/unit/dataquality tests/unit/marketdata tests/unit/options tests/unit/signals/options tests/unit/providers tests/unit/kite` gave **41 files, 540 tests, all passed** (2 Dec). No integration test was run in this audit; integration results below are quoted from the step documents that recorded them, and say so.

## 1. Domain summary

**What exists in code.**

- **Kite (Zerodha), read-only.** `packages/kite/src/*` (REST client, session handshake, rate limiter, instruments CSV parser, 15-minute candles, quotes with exchange timestamps, option chain with OI, WebSocket ticker, market-hours module, feed service and feed loop, no-order allow-list) and the hub adapter `apps/api/src/integrations/adapters/kite.ts`. Real data was returned once, on **19 Nov 2026** (quotes, 329 15-minute bars per index, the option chain, 7 108 instrument-reference rows).
- **Upstox, read-only.** `apps/api/src/integrations/adapters/upstox.ts`: hub connection test, an on-demand quote, and historical candles for the Integration Hub check. **It writes nothing to `market_observations`.** No Upstox connection exists on the live database.
- **Dhan.** `apps/api/src/integrations/adapters/dhan.ts` checks the token and the data-plan flag only. Dhan publishes no usable exchange timestamp, so its data is never treated as fresh. `packages/providers/src/dhanOptionChain.ts` is a pure converter written against a response shape the file itself calls "ASSUMED", and nothing calls it.
- **Yahoo Finance.** The worker registers `YahooFinanceAdapter` for daily bars (`services/worker/src/index.ts:131`). The signal market refresh is OFF unless `TWINS_SIGNAL_MARKET_REFRESH=yahoo` (`services/worker/src/marketRefresh.ts`), and the launcher sets `TWINS_SCHEDULER_PROVIDER_JOBS=off`. Live `provider_health` has 2 `yahoo-finance` rows, both `down`, from 25 Nov.
- **Storage.**
  - `market_observations` (ingestion: `packages/ingestion/src/market.ts`; signal context: `packages/signals/src/context/market.ts`).
  - Owner-feed JSON files in `~/.twins-local/local/feed/`, which the worker and API read with `reload:`. These files are the only real market data the live system uses.
  - `market_option_snapshots` (0094).
  - `market_data_checks` (R4-E on-demand checks).
  - `quant_sizing_terms` (0070), `quant_instruments` and `quant_fee_schedules` (0067).
  - Step 45's `options_contract_master*` (0104, repository only).
- **Analytics.** BSM pricing and an IV solver (`packages/shared/src/options/pricing.ts`). HV, OI buildup, IV rank, liquidity and Greeks aggregation (`analytics.ts`). Term structure. The freshness policy `freshness-policy-v1` (`packages/shared/src/ops/freshness.ts`), the exchange calendar (`calendar.ts`), the data-quality framework (`packages/dataquality`) and step 45's `provider-reconciliation-v1`.

**What is real vs fixture on the live system (2 Dec):**

| Fact | Live value |
|---|---|
| `market_observations` | **0 rows** |
| `instruments` | 1 row: `ONLY` / NSE / equity, tick size null, created 21 Nov 22:05 UTC (a junk row) |
| `market_option_snapshots` | **0 rows** (the table exists, the cycle is off) |
| `quant_sizing_terms` / `quant_instruments` / `quant_fee_schedules` | **0 / 0 / 0** |
| `quant_datasets` / `historical_datasets` / `quality_assessments` | 0 / 0 / 0 |
| `options_contract_master` | the table does not exist (0104 not deployed) |
| Owner-feed files | all six dated **19 Nov 2026** (quotes, option quotes and chain 09:32; OHLC and last price 06:41; instrument reference 09:32). The `feed-owner` file is dated 28 Nov 21:03 |
| Kite connections | `02465d52` EXPIRED (expired 20 Nov 00:30 UTC; last data 19 Nov 09:32 UTC); `ba0c06a5` signed in 20 Nov 17:42 UTC (expired 21 Nov); **`d7cb7484` (the feed owner since 28 Nov) signed in 28 Nov 17:02 UTC = 22:32 IST, after the close; its token expired 29 Nov 00:30 UTC; `last_data_at` null** |
| `market_data_checks` | 18 rows, all `STALE` QUOTE (13 by `ba0c06a5` up to 20 Nov; 5 by `d7cb7484` on 28 Nov 17:02 UTC). Correct for a closed market |
| `ops.data.feed_stale` | **6 OPEN alerts**, one per feed file, first seen 28 Nov 16:54 UTC, 2 909 occurrences each, last seen 2 Dec 20:43 UTC |
| Upstox / Dhan connections | none |
| Opportunity candidates | 3, all TELEGRAM, `EXPIRED` / `UNVERIFIED` (no market data verified them) |

In short, every market-data mechanism is built and most are unit-tested; several have recorded PostgreSQL integration runs. On the live system there has been **no market data at all since 19 Nov**. No second provider has ever been ingested, no instrument terms have been entered, no holiday list is configured, and there is no licensed history. The system fails closed on all of this: nothing acts on stale data.

## 2. Gap table

| Gap ID | Feature/requirement | Current implementation (file paths) | Expected behaviour | Evidence | Severity | Status | Category | Remaining blocker |
|---|---|---|---|---|---|---|---|---|
| MD-01 | Kite read-only adapter (session handshake, quotes with exchange timestamps, 15-min candles, option chain + OI, instruments CSV, rate limits) | `packages/kite/src/{client,session,marketData,historical,instruments,optionSnapshot,rateLimit,timestamps}.ts`; `apps/api/src/integrations/adapters/kite.ts` | Correct, read-only reads with exchange-time freshness | `tests/unit/kite/*` (22 files, all passed 2 Dec); real data on 19 Nov (`FINAL_KITE_INTEGRATION_REPORT.md` §1) | HIGH | VERIFIED | A | none for the code; currency is MD-03 |
| MD-02 | No order/GTT/portfolio path in market-data code | `packages/kite/src/allowlist.ts`; `apps/api/src/integrations/brokerAccount.ts` (the only portfolio reads, unexposed) | Writes are impossible from market-data code | `tests/unit/kite/allowlist.test.ts` (9 passed), `tests/unit/integrations/brokerAccount.test.ts` (repository-wide guard) | CRITICAL | VERIFIED | A | — |
| MD-03 | Fresh real market data in market hours (DI-02, EX-01) | Owner feed: hub button press → `apps/api/src/integrations/ownerOptionFeed.ts` → files in `~/.twins-local/local/feed` | Quotes < 2 min old in session, every session | Live: all feed files 19 Nov; feed-owner token expired 29 Nov 00:30 UTC; 6 OPEN `feed_stale` alerts | CRITICAL | BLOCKED_EXTERNAL | C | owner's daily Kite sign-in as `d7cb7484` during market hours, then the refresh presses; active Kite Connect subscription (see section 7) |
| MD-04 | Continuous refresh during market hours (not press-based) | `packages/kite/src/feedLoop.ts`, `ticker.ts`; `scripts/ops/kite-ticker.ts` ("READY BUT OFF") | A loop refreshes the feed within the freshness thresholds all session | `tests/unit/kite/{feedLoop,ticker,kiteTicker}.test.ts` passed; nothing starts the ticker; the launcher does not reference it | HIGH | BLOCKED_USER_DECISION | B | owner decision D23 (continuous feed, interval; `TWINS_KITE_EXPORT_INTERVAL_SECONDS` default 60 is marked UNAPPROVED) |
| MD-05 | The continuous feed process is wired to the persistent instance | `scripts/ops/kite-ticker.ts` reads a 0600 token file from `kite-login` and publishes to `TWINS_AGENT_SNAPSHOT_DIR`; the persistent instance reads the hub's encrypted token and `$FEED_DIR` | One token source (the feed owner's hub connection) and one output directory | Code read: two token paths and two output locations; `tools/local-persistent/twins-local.sh` has no ticker entry | HIGH | NOT_IMPLEMENTED | A | engineering (wiring off by default); running it is still MD-04 |
| MD-06 | Real market data persisted with history in the database | Owner feed writes overwrite JSON files; `market_observations` is fed only by `ingestMarketBars` (Yahoo, gated) | The bars and quotes a decision used are kept, dated and queryable | Live: `market_observations` 0 rows; each refresh replaces the files | MEDIUM | PARTIALLY_IMPLEMENTED | A | persist the owner feed's 15-min bars into `market_observations` under a named source (also needs MD-11) |
| MD-07 | Upstox adapter (second provider) | `apps/api/src/integrations/adapters/upstox.ts` (quote, v3 candles, strict time parsing) | Daily-token connection; real quotes and candles | Stub-HTTP tests (`tests/integration/integrations/r4MarketDataChecks.test.ts`, R4 report); never called against Upstox; no live connection | HIGH | BLOCKED_EXTERNAL | C | the owner's Upstox app, API key and secret, and a daily sign-in (token lapses 03:30 IST) |
| MD-08 | Second-provider ingestion path | none: the step 45 report §8 confirms the Upstox adapter never writes `market_observations`; the worker registers only Yahoo for ingestion | A second provider's 15-min bars land in `market_observations` | Code read (`services/worker/src/index.ts:131`, `ingestionDispatch.ts`) | HIGH | NOT_IMPLEMENTED | A | engineering: a `MarketDataProvider` for Upstox candles plus an instrument-key map for NIFTY/BANKNIFTY, off by default; useful only after MD-07 |
| MD-09 | Signal context with more than one stored source | `packages/signals/src/context/market.ts` `selectMarketContext` returns null with "several eligible market sources … none was guessed" | A second provider must not silently disable signal market context | Code read, lines 83-91 | MEDIUM | PARTIALLY_IMPLEMENTED | A | a pinned primary source per caller (fails closed today, but ingesting a 2nd provider would turn off every unpinned context) |
| MD-10 | Dhan adapter and option-chain converter | `apps/api/src/integrations/adapters/dhan.ts` (profile/data-plan only); `packages/providers/src/dhanOptionChain.ts` (assumed shape, unwired) | Usable dated option chain with IV/Greeks | `tests/unit/providers/dhanOptionChain.test.ts` (6 passed, fixtures); Dhan quotes have no defined exchange time, so they are never fresh | LOW | PARTIALLY_IMPLEMENTED | C | Dhan credential, confirmed response shape, owner approval of terms (D3) |
| MD-11 | Yahoo Finance daily bars | `YahooFinanceAdapter` (worker); `services/worker/src/marketRefresh.ts` (OFF unless exactly `yahoo`) | Off unless the owner approves its terms | Live: 2 `yahoo-finance` health rows `down` (25 Nov); 0 observations | LOW | DEFERRED_WITH_REASON | B | terms/licensing; gated off on purpose |
| MD-12 | Market-bar ingestion pipeline (validation, dedupe, conflict count, quality tag) | `packages/ingestion/src/market.ts`, `dataQuality.ts`; `services/worker/src/ingestionDispatch.ts` | Bars stored once with quality status | `tests/integration/ingestion/market.test.ts` exists (no recorded run seen in this audit); live 0 rows | MEDIUM | IMPLEMENTED_NOT_VERIFIED | A | run the integration test; no live provider feeds it |
| MD-13 | Provider reconciliation rules (`provider-reconciliation-v1`) | `packages/dataquality/src/reconciliation.ts` | MATCH / DIVERGENT / NOT_COMPARABLE with stale, missing and fixture sides never matching | `tests/unit/dataquality/providerReconciliation.test.ts` (20, passed 2 Dec); fixtures only | MEDIUM | IMPLEMENTED_NOT_VERIFIED | A | real two-provider data; deploy |
| MD-14 | Stored reconciliation over `market_observations` + `ops.data.provider_divergence` alert | `packages/dataquality/src/storedReconciliation.ts`; `packages/shared/src/ops/alertRules.ts`; `services/scheduler/src/opsAlerts.ts` | Scheduled check reports divergence and alerts | Unit 17 passed; `tests/integration/dataquality/storedReconciliation.test.ts` **written, never run** (`STEP45_PROVIDER_RECONCILIATION.md` §7); not deployed; on live it would say NOT_AVAILABLE (0 observations, 1 provider) | MEDIUM | IMPLEMENTED_NOT_VERIFIED | A | run the PostgreSQL test; MD-08 + MD-07 for any real pair |
| MD-15 | R4-E on-demand provider check (`reconcileObservations`) | `packages/shared/src/marketdata/reconcile.ts`; table `market_data_checks` | A person's check compares live quotes and records a verdict | `tests/integration/integrations/r4MarketDataChecks.test.ts`; live: 18 checks, all STALE single-provider (closed market) | MEDIUM | PARTIALLY_IMPLEMENTED | C | never run with two providers or in session |
| MD-16 | One reconciliation policy | three rule sets: R4-E (50 bps / 5 s, unversioned), Phase 5 `cross_source_conflict` (0.5 %, `packages/dataquality/src/rules/market.ts`), v1 | One versioned tolerance | Code read; step 45 report §9.5 | LOW | PARTIALLY_IMPLEMENTED | B | owner: adopt v1 everywhere |
| MD-17 | Instrument identity and sizing terms by effective date (lot, tick, freeze qty) | `quant_sizing_terms` (0070); `packages/planning/src/databaseSpecs.ts`; `packages/database/src/stores/quantIntelStore.ts` | Sizing resolves the term in force for the IST day | `tests/integration/quant/sizingTerms.test.ts` (GR16 MD-02 VERIFIED) | HIGH | VERIFIED | A | — (mechanism) |
| MD-18 | Real lot/tick/freeze terms and NFO fee schedule loaded | Platform datasets → Add sizing terms | Official terms present for NIFTY and BANKNIFTY options | Live: `quant_sizing_terms` 0, `quant_fee_schedules` 0; sizing refuses (blocker B3) | CRITICAL | BLOCKED_USER_DECISION | B | owner enters terms from the NSE circulars (`POSITION_SIZING.md` §10) |
| MD-19 | Options contract master with history (0104) | `packages/signals/src/options/instrumentMaster*.ts`; `packages/database/src/stores/contractMasterStore.ts`; `0104_options_contract_master.sql`; `ContractMasterPanel.tsx` | Append-only dated master, dry-run then apply | Unit 18 + 5 + 6 passed (I re-ran: pass); **SQL of 0104 never executed**; `tests/integration/signals/contractMaster.test.ts` not run; not deployed; table absent live | HIGH | IMPLEMENTED_NOT_VERIFIED | A | run the PostgreSQL test and the typecheck; deploy needs owner `up` |
| MD-20 | Worker contract master for Telegram option claims | `services/worker/src/index.ts:251-261`: `TWINS_OPTIONS_MANUAL_REFERENCE` / `TWINS_OPTIONS_PROVIDER_SNAPSHOT`; neither is set by the launcher; `createStoredContractMaster` exists but is unwired | Claims checked against a listed contract | Live: `configuredOptionsMaster` = null; all 3 candidates `UNVERIFIED` | HIGH | BLOCKED_USER_DECISION | B | owner: supply an instruments file and choose snapshot vs stored master (step 45 §9.5) |
| MD-21 | Automatic instrument-master refresh | none by design (no Kite instruments read was added) | Master refreshed each trading day with alert on staleness | `STEP45_INSTRUMENT_MASTER.md` §1, §9.3 ("nothing alerts on it") | MEDIUM | BLOCKED_USER_DECISION | B | owner: approve a "refresh from Kite" read under the existing connection |
| MD-22 | Year-less expiry resolution (C3) | `resolveYearlessExpiry` behind `TWINS_OPTIONS_YEARLESS_EXPIRY_FROM_MASTER` (off, not called) | Resolve only when exactly one listed contract matches | Unit tests in `instrumentMaster.test.ts` | LOW | BLOCKED_USER_DECISION | B | owner decision C3 |
| MD-23 | Tick sizes usable | Provider tick kept as text, never converted (`instrumentMaster.ts`); `instruments.tick_size` null; the feed's instrument reference keeps no tick or token | Known tick per contract (reconciliation tick floor, price rounding) | Live: 1 instrument, tick null; 0 sizing terms | MEDIUM | PARTIALLY_IMPLEMENTED | B | official tick from MD-18; the unit convention of the provider tick |
| MD-24 | Expiry calendar (weekly/monthly expiry weekday, holiday shift) | Expiries come only from provider lists or parsed claims; no exchange expiry rule | Expiries validated against the exchange's current schedule | Code search: no expiry-rule module | MEDIUM | NOT_IMPLEMENTED | B | official expiry-day circulars; owner decides whether a rule table is needed beyond the provider list |
| MD-25 | Exchange calendar and session rules (09:15-15:30 IST, weekends, holidays) | `packages/shared/src/ops/calendar.ts`; `packages/kite/src/marketHours.ts` | Session-aware freshness and scheduling | `tests/unit/kite/marketHours.test.ts` (6 passed); GR16 TG-09 VERIFIED | MEDIUM | VERIFIED | A | — (mechanism) |
| MD-26 | NSE holiday list configured | `TWINS_KITE_HOLIDAYS` (env); the launcher does not set it | Every NSE trading holiday known | `grep` of `tools/local-persistent/twins-local.sh`: absent; on live `calendar.configured` = false. A holiday is treated as a session, so freshness reads STALE (fails closed) and missed-run/stale alerts fire falsely | HIGH | BLOCKED_USER_DECISION | B | owner supplies the 2026 and 2027 NSE holiday circular dates (D18); engineering then sets the launcher value (needs `up`) |
| MD-27 | Special sessions (Muhurat, special Saturday sessions) | none: `nseSession` treats a weekend as closed | A special session is a session | Code read `packages/shared/src/ops/freshness.ts:36-45`: in a special Saturday session, Friday-close data is judged FRESH by the out-of-session rule (fail-open for freshness verdicts, display and reconciliation; paper fills still use the age-only `freshPrice`) | MEDIUM | NOT_IMPLEMENTED | A | add a configured special-sessions list (dates from the owner) |
| MD-28 | Freshness policy `freshness-policy-v1` (per-source thresholds) | `packages/shared/src/ops/freshness.ts` (option quotes 120 s, chain 300 s, 15-min bars 1 800 s, last price 120 s, instrument ref 36 h) | Session-aware per-source verdicts | Unit tests; `tests/integration/ops/canaryFeedAlerts.test.ts` (recorded, `PHASE9_STEP41`); live: 6 `feed_stale` alerts correctly OPEN | HIGH | VERIFIED | A | — |
| MD-29 | Daily-bar freshness rule | none in v1; ingestion tags stale at 24 h (`services/worker/src/index.ts:918`); the data-quality freshness dimension defaults to 7 days (`packages/dataquality/src/rules/market.ts:13`) | One session-aware daily-bar rule | Code read; step 45 report §9.2 (daily bars NOT_COMPARABLE) | MEDIUM | BLOCKED_USER_DECISION | B | owner: a v2 freshness rule for daily bars |
| MD-30 | Stale/missing data fails closed in the paper path | `packages/execution/src/prices.ts` (`freshPrice`, age-only, STALE/NO_PRICE/FUTURE/MALFORMED) | Nothing fills or exits on stale data; monitoring alerts | `tests/integration/trading/feedOutage.test.ts` 1/1 (recorded, `PHASE9_STEP41_FEED_OUTAGE.md`) | CRITICAL | VERIFIED | A | — |
| MD-31 | Feed-stale ops alert live | rule `ops.data.feed_stale`; scheduler `ops_alert_evaluation` | Alert while stale, resolve when fresh | Live: 6 OPEN since 28 Nov 16:54 UTC (the scheduler is on) | HIGH | VERIFIED | A | — (resolution never yet observed live) |
| MD-32 | Option quote snapshot history (0094) | `services/worker/src/optionSnapshots.ts`; `packages/shared/src/options/snapshots.ts`; `TWINS_OPTION_SNAPSHOT_FILE` set by the launcher | One append-only snapshot per data time | `tests/integration/ops/optionSnapshots.test.ts` 5/5 (recorded, `PHASE9_STEP17`); live 0 rows, cycle off | MEDIUM | BLOCKED_USER_DECISION | B | owner yes to switch the cycle on; plus MD-03 |
| MD-33 | OI buildup, IV rank, chain liquidity | `packages/shared/src/options/analytics.ts`; `apps/api/src/feedAnalytics.ts` | Computed from stored snapshots | Unit tests; the integration test above (61 IVs → rank AVAILABLE); live: no history | MEDIUM | IMPLEMENTED_NOT_VERIFIED | C | snapshot history (MD-32) on fresh data; Kite chain rows carry no IV (G-31) |
| MD-34 | BSM pricing, IV solver, Greeks | `packages/shared/src/options/pricing.ts` (`valueOption`, `impliedVolatility`); `aggregateGreeks` | Model IV/Greeks with a stated rate and carry | `tests/unit/shared/optionsPricing.test.ts`; `feedAnalytics.ts` returns `riskFreeRate: null` "owner decision D9" | MEDIUM | BLOCKED_USER_DECISION | B | owner D9: the risk-free rate source and carry convention |
| MD-35 | Historical volatility (close-to-close, Parkinson) | `historicalVolatility` in `analytics.ts` | HV with method and window | `tests/unit/shared/optionsAnalytics.test.ts`; computed once on the 19 Nov files (`PHASE6_DATA_ENGINE.md` §2) | LOW | VERIFIED | A | fresh bars for current values (MD-03) |
| MD-36 | Historical dataset import, coverage and missing-bar counting | `packages/quant/src/dataset.ts`, `intake.ts`; `packages/kite/src/barsDataset.ts`; Platform datasets screen | Datasets imported with coverage, gaps counted, never repaired | GR16 MD-04 VERIFIED (mechanism); `tests/unit/kite/barsDataset.test.ts` passed | MEDIUM | VERIFIED | A | — (mechanism) |
| MD-37 | Licensed historical market data | none; Kite candles via the feed only; provider import off | A licensed dataset for backtests | Live: `quant_datasets` 0, `historical_datasets` 0 (G-7, DI-04) | HIGH | BLOCKED_EXTERNAL | C | owner buys or licenses a dataset |
| MD-38 | Expired-option history, intrabar bid/ask | `packages/quant/src/intake.ts` (import door) | Expired-contract coverage for research | GR16 MD-05 PARTIAL | MEDIUM | BLOCKED_EXTERNAL | C | licensed expired-options source |
| MD-39 | Corporate actions (GR-14, DI-08) | none (only a news label) | Adjustment events per dataset where relevant | Register DI-08 NOT_IMPLEMENTED | LOW | BLOCKED_USER_DECISION | B | owner: in scope or not (index options largely unaffected) |
| MD-40 | Data-quality framework (10 dimensions) | `packages/dataquality/src/rules/*`, `persist.ts`; table `quality_assessments` | Each stored observation assessed | `tests/integration/dataquality/market.test.ts` exists (no run seen); live 0 assessments | MEDIUM | IMPLEMENTED_NOT_VERIFIED | A | real observations (MD-06/MD-08) |
| MD-41 | `/admin/data-quality` read | `apps/api` data-quality route; `frontend/.../FeedQualityPanel` | Feed-file reconciliation and stored reconciliation shown | Live: the feed-file fields; the step 45 `reconciliation.stored` field is not deployed; `FeedQualityPanel.stored.test.tsx` 3/3 (recorded) | LOW | PARTIALLY_IMPLEMENTED | A | deploy step 45 (owner `up`) |
| MD-42 | Instrument table hygiene | `packages/ingestion/src/instruments.ts` `resolveInstrument` | Only real instruments | Live: 1 row `ONLY` (NSE equity), created 21 Nov 22:05 UTC, with no observations: probably a word mis-read as a ticker | LOW | PARTIALLY_IMPLEMENTED | A | trace its origin; refuse unknown symbols at resolve time |
| MD-43 | Owner instructions current | `docs/twins/FINAL_OWNER_ACTIONS.md` B1/B2 and `FINAL_KITE_INTEGRATION_REPORT.md` §3 step 0 say the feed owner is trader `02465d52` and needs an Access Code | Steps match the live configuration | The feed owner moved to `d7cb7484` on 28 Nov (`DEPLOY_P42_P43_2026-11-28.md` line 7); B1 no longer blocks the feed | LOW | PARTIALLY_IMPLEMENTED | A | fix the two documents |

**Counts per status (43 rows):**

| Status | Count | IDs |
|---|---|---|
| VERIFIED | 9 | MD-01, 02, 17, 25, 28, 30, 31, 35, 36 |
| IMPLEMENTED_NOT_VERIFIED | 6 | MD-12, 13, 14, 19, 33, 40 |
| PARTIALLY_IMPLEMENTED | 9 | MD-06, 09, 10, 15, 16, 23, 41, 42, 43 |
| NOT_IMPLEMENTED | 4 | MD-05, 08, 24, 27 |
| BLOCKED_EXTERNAL | 4 | MD-03, 07, 37, 38 |
| BLOCKED_USER_DECISION | 10 | MD-04, 18, 20, 21, 22, 26, 29, 32, 34, 39 |
| BLOCKED_INFRASTRUCTURE | 0 | — |
| DEFERRED_WITH_REASON | 1 | MD-11 |
| **Total** | **43** | |

## 3. Domain score: **38 / 100**

Credit: verified 9 × 1.0; implemented but not verified 6 × 0.5; partially implemented 9 × 0.35; blocked or deferred rows whose mechanism exists get 0.25 (MD-03, 04, 07, 11, 18, 20, 22, 26, 29, 32, 34 = 11 × 0.25); not implemented, or blocked with no mechanism (MD-05, 08, 21, 24, 27, 37, 38, 39 = 8 × 0). That gives (9 + 3 + 3.15 + 2.75) / 43 ≈ 42 %. I then take 4 points off because the domain's single most important production property, fresh real data in market hours, has been absent for 13 days, and because no real market datum has ever been written to the database.

**Justification.** The read-only adapters, the freshness policy, fail-closed pricing, the stale-feed alerting and the effective-dated sizing mechanism are well built and evidenced. For production, though, the domain is mostly empty:

- 0 observations
- 0 sizing terms
- 0 snapshots
- no holiday calendar
- no second provider and no path to ingest one
- no licensed history
- a contract master whose SQL has never run
- a continuous feed that is neither approved nor wired to the persistent instance

**Missing requirements:** DI-02/EX-01 (fresh data), B3 (instrument terms), DI-16 with a real pair (second-provider ingestion), D18 (holiday list), D9 (risk-free rate), D23 (continuous feed), DI-04/G-7 (licensed history), MD-03 auto master feed, DI-08 (corporate actions, scope undecided).

**Confidence: Medium-High.** The live facts were read directly. Integration-test claims rest on recorded runs in the step documents; I ran none.

## 4. Category A work list (no owner policy choice, no external credential), by value

1. **Run the never-run PostgreSQL tests** `tests/integration/signals/contractMaster.test.ts` and `tests/integration/dataquality/storedReconciliation.test.ts` on the test database, then `tsc -b`. Fix whatever 0104 fails on, and move the pinned head counts and `r2TenancySweep` exceptions listed in `STEP45_INSTRUMENT_MASTER.md` §8. (S-M; MD-14, MD-19)
2. **Wire the continuous Kite feed to the persistent instance, OFF by default** (MD-05). The ticker should take the feed owner's hub token (not a separate `kite-login` token file), publish to `$FEED_DIR` with the same all-or-nothing generation, and get a launcher entry that is disabled until D23. Add a unit test for the token source and output path. (M)
3. **Second-provider ingestion path, OFF by default** (MD-08): an Upstox `MarketDataProvider` (v3 15-minute candles → `market_observations`, source `upstox`) with the instrument-key map for the NIFTY 50 and Nifty Bank indices, dispatched by the existing ingestion job, plus an integration test with a stubbed HTTP layer. At the same time, **pin the source in `selectMarketContext` callers** (MD-09) so a second source cannot silently switch context off. (M-L)
4. **Persist owner-feed 15-minute bars into `market_observations`** under a named source after each successful refresh (MD-06). This gives history and gives stored reconciliation one side. (M)
5. **Special-session support in the calendar** (MD-27): a `TWINS_EXCHANGE_SPECIAL_SESSIONS` list parsed like holidays, honoured by `nseSession`/`marketHours`, with tests. Empty by default. (S)
6. **Run `tests/integration/ingestion/market.test.ts` and `tests/integration/dataquality/market.test.ts`** and record the results (MD-12, MD-40). (S)
7. **Instrument hygiene** (MD-42): find which path created `ONLY`, and make `resolveInstrument` refuse symbols absent from the instrument reference. (S)
8. **Documentation fix** (MD-43): bring `FINAL_OWNER_ACTIONS.md` B1/B2 and `FINAL_KITE_INTEGRATION_REPORT.md` §3 step 0 in line with feed owner `d7cb7484`. (S)

## 5. Owner decisions

| # | Decision | Options | Recommendation | Consequence |
|---|---|---|---|---|
| 1 | **D23 continuous feed** | (a) press-based refresh only; (b) feed loop/ticker in market hours at 60 s; (c) at 15-30 s | (b) after Category A item 2 | (a) cannot meet the 2-minute quote rule except right after a press; (b) keeps quotes within policy; cost is API load within Kite limits |
| 2 | **B3 instrument terms and fees** | enter OFFICIAL terms with the circular reference; or OPERATOR_FILE (sizing RESTRICTED) | OFFICIAL from the NSE circulars | without it no paper trade can be sized |
| 3 | **D18 NSE holiday list** | supply the 2026-2027 circular dates; or leave unconfigured | supply | unconfigured: holidays read as sessions → false stale/missed-run alerts (fail closed, noisy) |
| 4 | **Contract master source for the worker** | snapshot file; stored master (0104); none | stored master after item 1 of section 4 and a real dump | none = every Telegram option claim stays UNVERIFIED |
| 5 | **"Refresh from Kite" instruments read** | add the read under the existing connection; manual file upload only | add it, daily, with a staleness alert | manual-only means the master ages silently |
| 6 | **D9 risk-free rate** | a fixed configured rate (for example the 91-day T-bill yield, set by hand); a fed source (FRED/RBI); none | a fixed versioned rate, reviewed monthly | none = no model IV or Greeks; Kite's chain has no IV |
| 7 | **Daily-bar freshness rule (v2)** | add (for example: the bar of the last completed session); leave out | add | without it daily bars can never be reconciled, and two thresholds (24 h, 7 days) disagree |
| 8 | **Second provider** | Upstox (adapter built); Dhan (no exchange time); none | Upstox | without it there is a single point of failure and no reconciliation |
| 9 | **Option-snapshot cycle on** | on / off | on, once the feed is fresh | no OI-buildup or IV-rank history otherwise |
| 10 | **Reconciliation tolerance and severity** | keep 50 bps / 1 tick, WARNING; tighten; hold proposals on DIVERGENT | keep v1 and revisit with real data | — |
| 11 | **Corporate actions (GR-14)** | out of scope for index options; in scope | out of scope for NIFTY/BANKNIFTY index options, revisit for stock options | — |
| 12 | **Licensed history** | buy a vendor dataset; use Kite historical (licence terms); none | a licensed vendor for backtests | no validated strategy without it |

## 6. Hard-gate findings

- **Data currency (gate FAIL).** There has been no real market data since 19 Nov 2026 09:32 UTC. A production gate requiring "quotes < 60 s during market hours, recorded with source and time" (EX-01) fails today. The system **fails closed**: STALE verdicts, `freshPrice` refusals proven by `feedOutage.test.ts`, 6 open `feed_stale` alerts, and 0 paper orders. So this is an availability failure, not a safety hole.
- **Instrument integrity (gate FAIL).** Live sizing terms are 0, so no order can be sized. The contract master migration 0104 has never executed against PostgreSQL. The worker has no contract master, so option claims cannot be verified.
- **Calendar (gate FAIL for production).** No holiday list is configured, and special sessions are not modelled. In a special weekend session, freshness verdicts would read last-close data as FRESH (MD-27). This is a narrow fail-open in display, alerts and reconciliation. Paper fills are protected by the age-only check.
- **Single provider / no reconciliation (gate FAIL for redundancy).** There is no second-provider ingestion path. The step 45 reconciliation can only ever say NOT_AVAILABLE on the live data.
- **No security hole found in this domain.** The market-data code has no write/order path (allow-list plus a repository-wide guard, both tested). Tokens are stored encrypted. Yahoo is gated off. Dhan data is never treated as fresh.

## 7. Fresh real market data during market hours: step by step

| # | Step | Who | Notes |
|---|---|---|---|
| 1 | Confirm the Kite Connect app's subscription is active (paid "Connect" tier with market data and historical candles; `plan: connect` is configured) and that the redirect URL `http://127.0.0.1:8765/callback` is saved in the Kite developer console | **Owner** (external) | Real data worked on 19 Nov with this plan; whether the subscription is still paid up is not visible to TWINS. Current price per Zerodha's site (not verified here) |
| 2 | Each trading day after 06:00 IST (the token expires at 06:00 IST daily, and Kite offers individual apps no refresh token): sign in to `http://localhost:3180` as the **feed owner `d7cb7484`** (the owner's own admin account since 28 Nov, so **no trader Access Code is needed any more**). Then Integration Hub → Zerodha Kite → **Sign in with Zerodha** (password and TOTP are typed on Zerodha's page) → **Test connection** (expect AUTHENTICATED) | **Owner**, daily | The 28 Nov sign-in happened at 22:32 IST, after the close, so it produced no fresh files |
| 3 | During 09:15-15:30 IST: **Refresh my market feed**, **Refresh option data**, then **Market data verification** for NSE:NIFTY 50 (expect VALID) and **Scan now** | **Owner**, per refresh | Press-based refresh keeps quotes fresh for about 2 minutes only (freshness-policy-v1) |
| 4 | Decide D23 (continuous refresh) | **Owner decision** | Needed for data to stay fresh all session |
| 5 | Wire the ticker/feed loop to the persistent instance (hub token, `$FEED_DIR`, launcher entry off by default) | **Engineering** (Category A item 2) | Today `kite-ticker` uses a separate token file and output directory |
| 6 | Switch it on and deploy | **Owner approval** (`up`) + engineering | — |
| 7 | Supply the NSE holiday dates (D18); engineering sets `TWINS_KITE_HOLIDAYS` in the launcher | **Owner** data + **engineering** config + `up` approval | Otherwise holidays raise false stale alerts |
| 8 | Switch on the option-snapshot cycle | **Owner** yes | Builds OI-buildup and IV-rank history |
| 9 | Enter the B3 instrument terms and fee schedule | **Owner** | Needed to size anything on the fresh data |
| 10 | (Redundancy) Create an Upstox developer app, set its redirect URL to the hub's, store the API key and secret in the Integration Hub, and **Sign in with Upstox** daily (the token lapses at 03:30 IST) | **Owner** (external credential, daily) | The adapter is built but has never been called against Upstox |
| 11 | Build the Upstox ingestion path into `market_observations` and pin sources in signal context | **Engineering** (Category A item 3) | Without it the Upstox credential feeds only the on-demand hub check |
| 12 | Run the step 45 PostgreSQL tests, then deploy 0103-0105 (stored reconciliation, contract master) | **Engineering** + **owner** `up` | Then `/admin/data-quality` can show a real two-provider comparison |

Owner-only actions: 1, 2, 3, 4, 8, 9, 10, and the approvals in 6, 7 and 12. Engineering: 5, 11, 12, and the configuration in 7. The minimum for *some* fresh data on a given day is steps 1-3 alone. For data that stays fresh *all session*, steps 4-6 are also needed.
