# TWINS Phases 5–9: execution tracker

The durable tracker the owner's "Complete Phase 5–9 execution mandate" (27 November 2026) asks for. It is updated after every meaningful milestone, so work can resume after an interruption.

| | |
|---|---|
| Detail per item | `COMPLETION_MATRIX.md` §0r (rows 9.1–9.26) |
| Every legacy requirement ID, re-checked one by one | `REQUIREMENTS_REVERIFICATION_GR16.md` |
| Gaps | `REQUIREMENTS_GAP_REGISTER.md` |
| The consolidated report | `PHASE5_9_DELIVERY_REPORT.md` |

**Last updated:** 28 November 2026, 10:20 UTC.

## 0. Where things stand

| | |
|---|---|
| **Current task** | Done: steps 29–36, the complete Phase 5–9 regression on `91ad95f` (`s10/reg36`), and the consolidated report. The TG-10 pilot is prepared and waits for the deploy. |
| **Exact next action** | <ul><li>Wait for your decisions (report §5): EX-12, RA-07 data, the deploy (then the TG-10 pilot can be labelled), the OFF-by-default cycles, A-4, and the confirmations.</li><li>Internal work still open: PL-02, which needs your rule.</li></ul> |
| **Live system** | **DEPLOYED 28 Nov 10:40 UTC** (owner's "Yes, deploy"): `c847ee8` on `:3180`, 98 of 98 migrations, verify-db 59/59; the services run from the pinned `~/.twins-local/backend`. The scheduler, snapshots, follow-ups and counterfactuals stay OFF. Nothing pushed or merged. Record: `DEPLOY_P5_P9_2026-11-28.md`. |
| **Code** | **Committed locally:** 36 commits `f3e3b69..` the documentation commit, one branch per step (§4). Nothing pushed or merged. |
| **Safety** | <ul><li>Paper only. Live trading disabled. Kite read-only.</li><li>No provider call, paid Actor, crawl or ledger export.</li><li>Option snapshots, Telegram follow-ups and counterfactuals are OFF by default. EX-12 is not built.</li></ul> |

## 1. Phase by phase

The legacy-ID counts are at step 36: VERIFIED 118, PARTIAL 21, BLOCKED 8, MISSING 1 (EX-12), SUPERSEDED 1.

| Phase | Delivered (repository; evidence in §0r) | Still open: internal | Still open: owner or external |
|---|---|---|---|
| **5 Stabilisation & acceptance** | Shutdown, secret-scan gate, provider-free scheduler, playbook gate, legacy expiry, root-caused flaky tests, pinned backend | — | O3, O4 and retention, hosted CI, XC-07, XC-09 |
| **6 Intelligence & data** | <ul><li>Options analytics, feed freshness and lineage, snapshot history (OFF), channel follow-ups (OFF).</li><li>Capture coverage and gaps; live message types (CL-01).</li><li>**Every reply linked to its claim (TG-08, 0097).**</li><li>**The human-labelled accuracy workflow (TG-10, 0096).**</li><li>**Event scenarios measured from history (RA-07 engine).**</li></ul> | — | <ul><li>TG-10: your sample and labeller.</li><li>RA-07: calendar and daily history.</li><li>O5, D18, licensed expired options, model routes.</li></ul> |
| **7 Independent opportunity engine** | Independent engine, duplicate and correlated exposure, three origins (0090), tick alignment, validation, same-bar merge | — | V-2, GR-03 |
| **8 Decision to paper trade** | <ul><li>Paper realism, the administrator gate (0091), the canary, ended-candidate decisions.</li><li>**A holding deadline on every position (CS-03).**</li></ul> | — (step 36: EX-06 invalidation alerts and PB-01 done) | EX-12, SZ-01, PL-02, O10 |
| **9 Learning, backtesting & performance** | <ul><li>Run lineage (0092), alerts, workflow 7, regime rules (0093), outcome effects.</li><li>**The exit term (OL-07, 0095).**</li><li>Policy comparison, counterfactuals.</li><li>**The What if screen (OL-02).**</li></ul> | — | OL-06 (adaptive policy), RE-05 and SZ-14 (real outcomes), D9 |

## 2. Test evidence (exact, fresh throwaway databases)

| Tree | Type-check / lint | Unit | Integration | Frontend unit | Browser |
|---|---|---|---|---|---|
| Steps 1–26 | (see the step rows in `COMPLETION_MATRIX.md` §0r) | | | | |
| Steps 27–28 (`reg28`) | type-check 0; lint 0 errors | 5 567 / 5 567 | 2 008 passed, 0 failed, 57 skipped; crash 21/21 | 856/856 | 1 273 / 1 273 |
| Steps 29–34, targeted | type-check 0, lint 0 errors and the secret scan before every commit | 5 572 → 5 593 as each step was added | per step: see the report §3 | 860 → 869 | per step: 32 / 9 / 25 specs |
| Steps 1–34 (`reg34`, `132ecfd`) | type-check 0; lint 0 errors (1 943 warnings); secret scan 3 193 files clean; 0 manifests | **5 593 / 5 593** | **2 020 passed, 0 failed**, 57 skipped; crash 21/21 | **869 / 869**; build OK | **1 277 / 1 277, 0 flaky** (37.6 min) |
| **Final, steps 1–36 (`reg36`, `91ad95f`)** | type-check 0; lint 0 errors (1 944 warnings); secret scan 3 200 files clean; 0 manifests | **5 597 / 5 597** | **2 024 passed, 0 failed**, 57 skipped; crash 21/21 | **873 / 873**; build OK | **1 277 / 1 277, 0 flaky** (36.8 min) |

## 3. Blockers and external dependencies (nothing invented in their place)

| ID | What | Needed from |
|---|---|---|
| EX-12 | The emergency position policy | your decision; not built |
| TG-10 (D-039) | DECIDED and PREPARED: the pinned 97-message pilot (step 35); you label all 97; a second administrator labels the first 50; seven types plus UNSURE; preliminary. Waits only for the deploy of 0090–0097 | the deploy, then the labelling |
| RA-07 | A `twins-economic-calendar-v1` history (at least 10 per kind) and a daily NSE:NIFTY platform dataset (REAL or DELAYED) | your sources |
| — | Deploying 0090–0097 and the new code to `:3180` | your yes plus a verified backup |
| — | Switching on option snapshots, Telegram follow-ups and counterfactuals | your yes at deploy |
| A-4 | The scheduler | your yes |
| O3, O4, O5, O6 | Alert destination, off-host backup, Kite plan, provider terms | you |
| D18 | News, macro, constituent and holiday sources | you |
| XC-09 | An independent reviewer | a third party |
| — | O10, V-2, the GR-03 threshold, D9, GR-17 | you to confirm |
| — | The Docker module-runner image (34 tests not run) | your OK to download |

## 4. Branch chain (committed locally; base `f3e3b69`)

| Commit(s) | Branch | Steps |
|---|---|---|
| `69a5bf5` | `feat/p5-stabilisation` | Phase 5, steps 1–5 |
| `33ce32c` | `feat/p5-step6-paper-realism` | 6–8 |
| `797812e` | `feat/p5-step9-opportunity` | 9 |
| `d6748ab` | `feat/p5-step10-admin-gate` | 10 |
| `05ebfa1` | `feat/p5-step11-canary` | 11 |
| `109019e`, `e20125d`, `ee45914` | the step 12–14 branches | 12–14 |
| `8bfba23`, `8aa6a02` | step 15, `feat/p5-step16-test-clock` | 15–16 |
| `660d28b` … `cd500b2` | the step 17–26 branches | 17–26 |
| `777dd00`, `b69c266` | `feat/p5-step27-live-message-types` | 27–28 |
| `e48c9ea` | `feat/p5-trackers` | the step 28 trackers |
| `66b3ac4` | `feat/p5-step29-exit-effect` | 29 |
| `033d424` | `feat/p5-step30-counterfactual-screen` | 30 |
| `4d77bf4`, `0689167` | `feat/p5-step31-event-scenarios` | fix and 31 |
| `db531bc`, `faac9f9` | `feat/p5-step32-message-labels` | fix and 32 |
| `3d925f4`, `132ecfd`, `9e2cf66`, `e0868dd` | `feat/p5-step33-follow-up-links` | 33, 34, the first report, the pilot decision |
| `17dc4eb` | `feat/p5-step35-pilot-prep` | 35 |
| `91ad95f`, this commit | `feat/p5-step36-invalidation` | 36, and this documentation |
