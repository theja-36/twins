# Phase 6, steps 7 and 8: options analytics, and data freshness, quality, health and lineage (27 November 2026)

*Plan §7 steps 7 and 8 of the [Phase 4 acceptance audit](PHASE4_ACCEPTANCE_AUDIT.md). Repository work only, in the worktree `.claude/worktrees/p5-step6` on branch `feat/p5-step6-paper-realism`, after step 6 ([PHASE5_STEP6_PAPER_REALISM.md](PHASE5_STEP6_PAPER_REALISM.md)).*
- *Nothing is committed, deployed or restarted.*
- *No migration was added.*
- *No call was made to Kite, Yahoo or any other provider.*
- *The real 19 Nov 2026 feed files were only READ, in place, by a one-off check; they were never copied into the repository. Tests use synthetic feeds shaped like them.*

## 1. What was built

| Item | Status | What | Where | Evidence |
|---|---|---|---|---|
| Historical volatility (close-to-close, Parkinson) and the short/long ratio | **TESTED** | Annualised from the feed's 15-minute bars: 25 bars per 6h15m NSE session × 252 sessions. Invalid bars are dropped, never repaired. Too few bars is UNAVAILABLE, with the count. | `packages/shared/src/options/analytics.ts` | Unit, hand-checked formulas (12/12 in the analytics suite) |
| OI buildup and unwinding | **TESTED**; on the live feed **UNAVAILABLE** | The four readings, plus "no clear signal" under the thresholds, from two observations of the same contract in time order. The feed holds ONE snapshot, so every contract reads "needs two observations of the same contract". | same | Unit |
| IV rank and IV percentile | **TESTED**; on the live feed **UNAVAILABLE** | Only with at least 60 past observations within 365 days. The IV's source is named (PROVIDER or MODEL_DERIVED), and a flat history has no rank. Kite's chain carries no IV, so the live answer is "no current implied volatility from the provider". | same | Unit |
| Spread and liquidity | **TESTED**; **AVAILABLE** on the live feed | Spread as a percent of the mid, graded A ≤1%, B ≤3%, C ≤8%, D above. Crossed and one-sided quotes are excluded and counted. A chain gets its median spread and grade counts. | same | Unit; real feed: §2 |
| Greeks aggregation | **TESTED**; on the live feed **UNAVAILABLE** | Net delta, gamma, theta and vega of signed positions, over rows that have all four Greeks; PARTIAL with counts. Without provider Greeks and without a risk-free rate the answer is UNAVAILABLE: "Greeks are model-derived and wait on a risk-free rate (decision D9)". The existing `bsm-generalised-v1` model is not run without D9: the decision covers both the rate and the carry convention. | same | Unit |
| `GET /quant/options-analytics` + Market section [08] | **TESTED** | Administrators only (quant:read, market-feed licence gate). Every value is `calculated: true`, with its method, inputs and reason. It carries the freshness of the bars and quotes, and the lineage (file, provider, data time, SHA-256) of the files it read. | `apps/api/src/feedAnalytics.ts`, `marketRegime.ts`, `frontend/src/components/desk/OptionsAnalyticsPanel.tsx` | View tests on a synthetic feed (8/8; the output passes the strict relay schema); component; browser `feedAnalytics` |
| Freshness policy (GR-15) | **TESTED** | `freshness-policy-v1`, per source kind. Market data follows the NSE session: by age in session; out of session, fresh only when taken at or after the last close. Holidays come from the configured calendar. Data with a future time is INVALID. | `packages/shared/src/ops/freshness.ts` | Unit 6/6, including the live case: the 19 Nov snapshot judged on 27 Nov is STALE |
| Data quality of the feed files | **TESTED** | For each file: the bar check (the ingestion package's) plus the open/close-inside-range check; time order and duplicates; two-sided, crossed and negative quotes; duplicate strikes and missing OI in chains; positive prices; lot sizes. Failures are COUNTED, never repaired. Score bands: GOOD ≥99%, FLAGGED ≥90%, otherwise BAD; MISSING and UNREADABLE are their own states. | `apps/api/src/feedAnalytics.ts` | View tests with seeded defects (each counted by its check) |
| Lineage | **TESTED** | Each file's provider label, format, the data's own time, size, write time and SHA-256. Every analytics response carries the lineage of the files it was calculated from. | same | View test: the SHA-256 equals the file's |
| Source reconciliation | **BLOCKED EXTERNAL DEPENDENCY** | Every feed file comes from one provider (Kite). Comparing needs a second provider's data for the same instruments (owner action O7). The report says so and names the sources in use. | same | View test |
| `GET /admin/data-quality` + Data Sources section [5] | **TESTED** | Administrators only. The Data Sources "Not available" note now says what is still missing: alerts on stale feeds. | `authApi.ts`, `frontend/src/components/admin/FeedQualityPanel.tsx` | Component; browser |
| B-13 completed: the shadow's volatility input | **TESTED** | The reduce-only shadow now gets the short/long volatility ratio of the decision's own underlying, ONLY when the feed's bars are fresh; otherwise null with the reason. It is still shadow-only: it never sets a size. | `services/worker/src/volatilityInput.ts` | Unit 2/2 |

Pinned contract counts: admin routes 88→89, private 166→167, relayed +2.

## 2. On the real feed of 19 Nov 2026 (read-only check on 27 Nov)

| Underlying | HV close-to-close | HV Parkinson | Short/long ratio |
|---|---|---|---|
| NSE:NIFTY | 10.23% | 9.46% | 0.87 |
| NSE:BANKNIFTY | 12.04% | 11.78% | 0.66 |
| BSE:SENSEX | 10.19% | 9.24% | 0.73 |

| Chain | Contracts | Median spread | Grades A/B/C/D |
|---|---|---|---|
| NIFTY 23 Nov | 62 | 0.29% | 60/2/0/0 |
| NIFTY 1 Dec | 62 | 0.33% | 61/1/0/0 |
| BANKNIFTY 23 Nov | 62 | 0.39% | 52/7/2/1 |
| BANKNIFTY 29 Dec | 62 | 0.68% | 46/16/0/0 |

OI buildup, IV rank and Greeks are UNAVAILABLE, with the reasons above.

**Feed quality:**
- **Freshness:** every file is **STALE**: the Kite token expired on 20 Nov (audit R-3).
- **Quality:** 100% for five files. The underlying-quotes file is 99.74%, with 2 of 252 quotes one-sided.
- **Reconciliation:** blocked; the sources in use are `kite-owner-feed`, `kite-rest` and `kite-instruments-dump`, all Kite.

## 3. Not done here, and why

- **Alerts on stale feeds:** the freshness verdict exists, but alert rules run only in the scheduler (D-4, owner decision A-4), and the evaluator has no feed input yet. This is the next small step once the provider-free scheduler is approved.
- **History for OI buildup and IV rank:** needs snapshots kept over time. `quant_option_snapshots` exists (0 rows live). Storing a snapshot per session is a scheduled job, so it needs the scheduler (A-4) and fresh data (U-3).
- **Model IV and Greeks:** need D9, the risk-free rate and the carry convention for index options.

## 4. Regression (worktree, steps 6 + 7 + 8 together)

| Check | Result |
|---|---|
| Backend type check / lint | 0 errors / 0 errors |
| Backend unit | **5 410 passed / 1 failed**: the secret-scan gate (D-3, owner decision A-1) |
| Frontend type check / lint / unit | 0 / 0 / **824 passed** |
| Frontend production build | OK |
| Browser suite, spare ports 3170/4070, stub API (37 spec files, 33.4 min) | **1 245 passed / 5 failed**. All 5 were the new `feedAnalytics` spec on Data Sources: the stub's administrator block lists its paths one by one, and `/admin/data-quality` was missing (a stub omission; the real API registers the route, as the contract harness proves). After adding it, `feedAnalytics` passes **7/7** on the same build. |
| Integration, full suite on a FRESH throwaway database (90 migrations) | **1 944 passed / 0 failed / 57 skipped** (the guarded crash and rehearsal suites) |
