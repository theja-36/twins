# Step 45: provider reconciliation (GR-01 / DI-16, 2 December 2026)

Rows GR-01 and DI-16 said: "Reconciliation between providers: NOT_IMPLEMENTED; two providers' quotes compared; divergence flagged."

**Status: verified on fixtures only; a real check needs a second connected provider, the owner's Upstox credential.** Nothing is committed or deployed. `:3180` is unchanged.

This step adds three things:

1. A pure module that compares two providers' observations of the same instrument and answers MATCH, DIVERGENT or NOT_COMPARABLE.
2. A data-quality check that runs the module over observations TWINS already stores, shown in the existing data-quality read.
3. An ops alert when a stored pair is DIVERGENT.

No provider is called anywhere in this step. No table was added.

## 1. What already existed (and what the register missed)

The register's search (`reconcileProvider|crossProvider|compareProviders|failover`) found nothing, but two related pieces were already in the code. They are unchanged.

| Piece | Where | What it does | Why it did not close GR-01 |
|---|---|---|---|
| R4-E `reconcileObservations` | `packages/shared/src/marketdata/reconcile.ts` | Compares two live quotes that a user fetches on demand from the Integration Hub (AGREE / CONFLICT / NOT_COMPARABLE, 50 bps, 5 s). Stored per user in `market_data_checks`. | It needs a live call to both providers, runs only when a person presses the button, has no versioned policy, is not in the data-quality read, and raises no alert. |
| Phase 5 `cross_source_conflict` dimension | `packages/dataquality/src/rules/market.ts` | When one stored bar is assessed, flags another source's bar at the same time whose close differs by more than 0.5 %. | It judges one row for the signal engine. It has no freshness rule, no missing-side rule, and no report or alert. |

The new module uses the same numbers where they already existed (50 bps, 5 s between quotes), so the three do not disagree with each other.

## 2. The rules (`provider-reconciliation-v1`)

File: `packages/dataquality/src/reconciliation.ts`. Function: `reconcileProviders(a, b, { now, calendar, tickSize })`. It is pure: the clock and the exchange calendar are inputs. It never throws on what a provider sent.

| Verdict | Meaning |
|---|---|
| MATCH | Every compared price is within the tolerance. |
| DIVERGENT | At least one compared price is beyond the tolerance. **Neither provider is taken as the truth.** Both sides are reported. |
| NOT_COMPARABLE | The two observations cannot honestly be compared. Every reason is listed. |

All rules are checked, and every failure is listed. One failure is enough for NOT_COMPARABLE.

| Rule | Reason code |
|---|---|
| Both sides are present. A missing side is never a match. | `a:missing`, `b:missing` |
| Two different providers. | `same_provider` |
| The same instrument, the same kind, and for bars the same interval. | `instrument_differs`, `kind_differs`, `interval_differs` |
| Test data is never reconciled. | `a:fixture_never_reconciled`, `a:simulated_never_reconciled` |
| Two stated provenance classes must be equal (a delayed feed is not compared with a real-time one). An unstated class is reported as UNSTATED and never assumed LIVE. | `provenance_differs:LIVE/DELAYED` |
| Each side has a readable data time. | `a:no_data_time` |
| **Each side is FRESH by `freshness-policy-v1`**, judged on the data's own time. A stale side is never a match, even when the two prices are equal. | `a:freshness_stale`, `a:freshness_unknown`, `a:freshness_invalid` |
| The freshness policy has a rule for this kind of data. | `no_freshness_rule` |
| A bar is complete (its start plus its interval is not in the future). | `a:bar_not_complete`, `a:no_interval` |
| **Time alignment:** the two data times are close enough. | `data_times_too_far_apart` |
| The compared price is present and is a valid positive decimal on both sides. A missing value is never zero. | `a:no_last`, `a:no_close`, `a:invalid_close` |

**Which freshness rule judges which data** (the existing policy in `packages/shared/src/ops/freshness.ts`, session-aware):

| Kind | Freshness rule | In session | Out of session |
|---|---|---|---|
| Last price | LAST_PRICE | at most 2 minutes old | taken at or after the last close, less 2 minutes |
| Option quote | OPTION_QUOTES | at most 2 minutes old | same |
| 15-minute bar | PRICE_BARS_15M | bar start at most 30 minutes old | started at or after the last close, less 30 minutes |
| Any other bar interval (daily, 1-minute, 5-minute) | none | NOT_COMPARABLE: `no_freshness_rule` | same |

`freshness-policy-v1` has no rule for daily bars, and this step does not invent one. See decision 2 below.

**What is compared:** for a quote, the last price. For a bar, the close, plus the open, high and low when both sides have them.

## 3. The tolerance policy

The constant is `RECONCILIATION_POLICY` in `packages/dataquality/src/reconciliation.ts`. Its version is **`provider-reconciliation-v1`**. Every result, report and alert names this version. A change to any number is a new version, not an edit.

| Setting | Value | Where the number comes from |
|---|---|---|
| `toleranceBps` | 50 basis points of the smaller price | The tolerance of the R4-E reconciliation and of the quote router since Stage 10.3 |
| `toleranceTicks` | 1 tick, applied only when the instrument's tick size is known | New in this step (see below) |
| `maxSkewSeconds` for quotes | 5 seconds | The R4-E reconciliation's skew |
| `maxSkewSeconds` for bars | 0 seconds: the same bar | A bar is compared only with the same bar |
| Staleness | `freshness-policy-v1` | Existing policy, reused |

**A price pair is beyond the tolerance only when the difference is larger than both limits.** The tick floor exists because basis points alone are too strict for cheap options. At a premium of 2.00, 50 bps is 0.01, which is smaller than the 0.05 tick. One tick of rounding is not a disagreement.

When the tick size is unknown, the basis-point rule decides alone, and the result says so (`tickSize: null`, `exceedsTicks: null`).

All arithmetic is exact (scaled integers from `packages/shared/src/marketdata/decimal.ts`). No floating-point error can create or hide a divergence.

## 4. Worked examples

All times are synthetic. "Now" is Friday 27 November 2026, 10:30 IST, in session.

| # | Provider A | Provider B | Tick | Verdict | Why |
|---|---|---|---|---|---|
| 1 | last 24150.25, 2 s old | last 24151, 1 s old | unknown | MATCH | Difference 0.75 = 0.31 bps. Both fresh, 1 s apart. |
| 2 | last 24150 | last 24300 | unknown | DIVERGENT | Difference 150 = 62 bps. Both are reported; neither is chosen. |
| 3 | last 10000 | last 10050 | unknown | MATCH | Exactly 50 bps: within. 10050.01 would be DIVERGENT. |
| 4 | option 2.00 | option 2.05 | 0.05 | MATCH | 250 bps, but only one tick. |
| 5 | option 2.00 | option 2.10 | 0.05 | DIVERGENT | Beyond 50 bps and beyond one tick. |
| 6 | option 2.00 | option 2.05 | unknown | DIVERGENT | No tick size, so basis points decide alone. |
| 7 | last 24000 | last 24001 | 0.05 | MATCH | More than a tick, but only 0.4 bps. A divergence must be beyond both. |
| 8 | last 24150, 121 s old | last 24150, fresh | any | NOT_COMPARABLE | `a:freshness_stale`. The prices are equal and it is still not a match. |
| 9 | last 24150 | (none) | any | NOT_COMPARABLE | `b:missing`. Side A is still reported. |
| 10 | last 24150, 7 s old | last 24300, 1 s old | any | NOT_COMPARABLE | `data_times_too_far_apart` (6 s). Prices from different moments are not a disagreement. |
| 11 | 15-min bar 10:00, close 24150 | same bar, close 24151 | 0.05 | MATCH | Seen at 10:20: the same complete bar, 20 minutes old, all four prices within tolerance. |
| 12 | 15-min bar 10:00, high 24160 | same bar, high 24400 | 0.05 | DIVERGENT | `high_beyond_tolerance`. |
| 13 | 15-min bar 10:00 | 15-min bar 09:45 | any | NOT_COMPARABLE | `data_times_too_far_apart`: different bars. |
| 14 | daily bar | daily bar, same values | any | NOT_COMPARABLE | `no_freshness_rule`. |
| 15 | Saturday: quote from Friday 15:29:58 | quote from Friday 15:29:59 | unknown | MATCH | Out of session, freshness is the last close, not the age. |

## 5. The data-quality check over stored observations

File: `packages/dataquality/src/storedReconciliation.ts`.

- **What it reads:** `market_observations`, the platform table that already keeps one row per instrument, source, timeframe and bar time. Two bounded SELECTs over the last 5 days. Nothing is written.
- **When it compares:** only where two sources have stored rows for the same instrument and the same timeframe.
- **Which pair:** the newest complete bar that both providers hold. If they hold no bar in common, each provider's newest complete bar is reported and the verdict is NOT_COMPARABLE.
- **Provenance in the result:** each side carries its provider, the store (`market_observations`), a row reference (`market_observations:<id>`), the bar's own time and the time TWINS received it. The table records no provenance class, so the class is reported as UNSTATED.
- **Tick size:** from `instruments.tick_size` when it is set.

| Report state | Meaning |
|---|---|
| NOT_AVAILABLE | The check did not run. Reasons: "no provider's observations are stored", **"NOT_AVAILABLE: only one provider is connected"**, "no instrument has stored observations from two providers", or "the stored observations could not be read". Never a pass. |
| DIVERGENT | At least one pair is beyond the tolerance. Divergent pairs are listed first. |
| NOT_COMPARABLE | No pair diverges, but at least one could not be compared. The report does not read MATCH. |
| MATCH | Every pair was compared and every pair is within the tolerance. |

**Where it is shown.** `GET /admin/data-quality` (administrators) gains one field, `reconciliation.stored`. No route was added. The four existing fields of `reconciliation` still describe the feed files and are unchanged, so an older client keeps working. On the Data Sources screen, the feed quality panel shows one extra line under the existing reconciliation line, and up to ten pairs with both providers, their prices and their data times.

**No migration, and why.** The result is computed on each read from rows that already exist. Storing it would add a table, row-level security and a writer for a value that is cheap to recompute and that changes with every new bar. The alert history (below) is already persisted in `ops_alerts`. Migration number 0104 was not used.

## 6. The ops alert

Rule `ops.data.provider_divergence` in `packages/shared/src/ops/alertRules.ts`, in the style of `ops.data.feed_stale`:

| Field | Value |
|---|---|
| Severity | WARNING, delivered externally when a sender is configured |
| Raised when | A stored pair is DIVERGENT |
| Not raised when | MATCH, NOT_COMPARABLE, one provider, nothing stored |
| Subject | `<instrument>/<kind>/<provider A>/<provider B>`, one open alert per pair |
| Details | instrument, kind, both providers, the field with the largest difference, the difference in bps, the tolerance, the data time. Numbers and identifiers only. |
| Cooldown | 60 minutes |
| Resolves when | The newest pair both providers hold no longer diverges |
| If the read fails | The input is listed as unavailable (`provider_reconciliation`) and nothing is resolved on it |

The scheduler's `ops_alert_evaluation` job reads the stored observations through an injected reader (`providerReconciliation` in `services/scheduler/src/opsAlerts.ts`). It is a database read; it works in provider-free mode.

A stale or missing second feed does not raise this alert. That is the job of `ops.data.feed_stale`.

## 7. Tests

| Suite | Result |
|---|---|
| `tests/unit/dataquality/providerReconciliation.test.ts` (pure module) | **20/20** |
| `tests/unit/dataquality/storedReconciliation.test.ts` (pair choice, report, the read with a stand-in database, alert rule, the relay schema on real output) | **17/17** |
| `frontend/src/components/admin/FeedQualityPanel.stored.test.tsx` (the panel) | **3/3** |
| Neighbours re-run: `tests/unit/api/feedAnalytics.test.ts`, `tests/unit/ops/canaryFeedAlerts.test.ts`, `tests/unit/observability/r3Health.test.ts`, `tests/unit/scheduler/providerFree.test.ts`, `frontend/src/components/desk/OptionsAnalyticsPanel.test.tsx` | all pass |
| `tests/integration/dataquality/storedReconciliation.test.ts` (real PostgreSQL, the real system role: the SQL, the alert opening and resolving) | **written, NOT RUN** |

## 8. What is not verified

- **No real second provider.** Every observation in the tests is synthetic. The live database was not read in this step. The worker registers one market-data adapter for ingestion (`yahoo-finance`, daily bars), so with today's code the live read can find at most one provider and will say NOT_AVAILABLE.
- **No code path stores a second provider's bars today.** The Upstox adapter serves the Integration Hub's on-demand check only; it does not write to `market_observations`. Connecting the Upstox credential is necessary but not sufficient: an ingestion path for a second provider's 15-minute bars is also needed before this check has a pair to compare.
- **The SQL has not run against PostgreSQL.** The integration test is written but was not run in this step.
- **TypeScript build, the full unit suite, the frontend build and e2e were not run** in this step.
- **The Kite owner feed is not in this check.** It lives in files, not in `market_observations`.

## 9. Decisions for the owner

1. **The tolerance: 50 bps with a floor of 1 tick.** 50 bps is the number TWINS already used twice. It is loose for an index (about 120 points on NIFTY) and may be tight for a fast option premium within the 5-second window. Real two-provider data should decide the v2 numbers.
2. **Daily bars.** `freshness-policy-v1` has no rule for them, so two providers' daily bars read NOT_COMPARABLE. Reconciling them needs a daily-bar freshness rule (a change to the freshness policy).
3. **The 5-second alignment for quotes.** It suits quotes that carry an exchange timestamp. It will almost never align two snapshot files written a minute apart.
4. **Severity.** A divergence is a WARNING. Whether it should also hold proposals for that instrument is a risk decision; nothing here blocks anything.
5. **One reconciliation or three.** The R4-E on-demand check and the Phase 5 per-row dimension keep their own, unversioned numbers. They could be moved onto this policy later.
