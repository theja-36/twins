# TWINS Phases 5–9: execution tracker

The durable tracker the owner's "Complete Phase 5–9 execution mandate" (27 November 2026) asks for. Update it after every meaningful milestone, so work can resume after an interruption.

| | |
|---|---|
| Detail per item | `COMPLETION_MATRIX.md` §0r |
| Every legacy requirement ID, re-checked one by one | `REQUIREMENTS_REVERIFICATION_GR16.md` (on the chain tip) |
| Gaps | `REQUIREMENTS_GAP_REGISTER.md` |

**Last updated:** 28 November 2026, 02:15 UTC. The final report is `PHASE5_9_DELIVERY_REPORT.md`.

## 0. Where things stand

| | |
|---|---|
| **Current task** | Steps 27–28 are verified by a full regression (`s10/reg28`). Next: OL-07 (the exit term). |
| **Exact next action** | <ul><li>Read `s10/reg28/*.txt`; root-cause and fix any failure in a NEW worktree on top.</li><li>Next internal work: <ul><li>a trader screen for counterfactuals (OL-02 reader);</li><li>OL-07, the exit term: record each exit order's intended level (stop in force, target, or observed price), which needs a repository migration (0095); the learning split then gains an exit term;</li><li>RA-07: event scenarios from stored data, if shock sizes can be measured rather than chosen.</li></ul></li></ul> |
| **Live system** | `http://localhost:3180` = the Phase 4 build on the 90-migration database. **Unchanged**: no deploy, migration, scheduler, snapshot or follow-up cycle, push or merge. |
| **Code** | <ul><li>Uncommitted, on top of `f3e3b69`, in one chain of worktrees and branches (§4).</li><li>Each step has a full backup patch in the shared notes folder (`phase9-stepNN-full-wip.patch`).</li><li>Commits wait for the owner's typed yes in the implementing session.</li></ul> |
| **Safety** | <ul><li>Paper trading only. Live trading is disabled. Kite is read-only.</li><li>No provider call, paid Actor, crawl or ledger export.</li><li>Option snapshots and Telegram follow-ups are OFF by default. EX-12 is not built.</li></ul> |

## 1. Phase by phase

The legacy-ID counts are from `REQUIREMENTS_REVERIFICATION_GR16.md`, regenerated on the step 22 tree.

| Phase | Delivered (repository; evidence in §0r) | Legacy IDs | Still open: internal | Still open: owner or external |
|---|---|---|---|---|
| **5 Stabilisation & acceptance** | <ul><li>Graceful shutdown and the replaced-instance view (5.1).</li><li>Secret-scan gate (5.2).</li><li>Provider-free scheduler (5.3).</li><li>Playbook gate (5.4).</li><li>Legacy decision expiry (5.5).</li><li>Seven root-caused latent defects (5.6–5.9, the migration deadlock retry, the outbox clock, and the step 22 monitor scope).</li><li>Pinned backend (5.8).</li><li>Acceptance workflows 1–9 (9.3).</li><li>One clock per paper trade (9.5).</li><li>Latency budgets (9.10).</li></ul> | XC 8 VERIFIED, 3 PARTIAL, 2 BLOCKED; GV 2 VERIFIED | none known | <ul><li>XC-03: off-host backup (O4) and a retention policy (GR-13).</li><li>XC-04: alert destination (O3).</li><li>XC-07: provider terms and legal review.</li><li>XC-08: hosted CI (needs a push).</li><li>XC-09: independent security review.</li><li>A-4: the scheduler.</li></ul> |
| **6 Intelligence & data** | <ul><li>Options analytics (6.2).</li><li>Feed freshness, quality and lineage (6.3).</li><li>Option snapshot history (9.6, OFF).</li><li>Channel reply follow-ups (9.9, OFF).</li><li>Capture coverage, delay and gaps (9.12; problems-first listing fixed in 9.13).</li></ul> | TG 11/15 VERIFIED; CL 1/3; CS 3/4; MD 2/6; EV 2/3; RA 4/7; MA 0/1; HI 4/4 | <ul><li>CL-01: live message type.</li><li>TG-10: live review queue.</li><li>RA-07: event scenarios.</li></ul> | <ul><li>TG-02: backfill depth.</li><li>TG-05: a platform limit.</li><li>CL-03 and MA-01: model routes OFF.</li><li>MD-01: Kite (O5).</li><li>MD-03, MD-05: licensed data.</li><li>EV-03, RA-01, RE-12, RE-02, RE-13: D18 sources.</li><li>MD-06: A-4.</li></ul> |
| **7 Independent opportunity engine** | <ul><li>Independent engine (7.1).</li><li>Duplicate and correlated exposure (7.2).</li><li>Three origins (7.3, 0090).</li><li>Tick alignment (7.4).</li><li>Historical validation (7.6).</li><li>Same-bar merge (7.7).</li><li>Regime rules (9.4, 0093).</li><li>Ended candidates (9.8).</li></ul> | RE 13/19 VERIFIED; LC 4/4; CH 1/1; SY 4/4; SV 7/7; SC 1/1 | none known (SV-07 closed by step 23) | <ul><li>V-2: the first target (OWNER TO CONFIRM).</li><li>GR-03: the 0.8 threshold (OWNER TO CONFIRM).</li><li>RE-06: research proposing management changes (policy).</li></ul> |
| **8 Decision to paper trade** | <ul><li>Paper realism (6.1).</li><li>The administrator's approval gate (8.1, 0091).</li><li>The end-to-end canary (8.2).</li><li>The ended-candidate decision (9.8).</li></ul> | SZ 14/17 VERIFIED; EX 9/11; AP 6/6; PL 2/3; OP 1/1; PB 2/3 | SZ-02: a margin model (buy side) | <ul><li>EX-12: an emergency policy (owner, NOT built).</li><li>SZ-01: quality tiers.</li><li>PL-02: TWINS's own plan for channel signals.</li><li>CS-03: a holding deadline.</li><li>PB-01: showing probabilities.</li><li>O10: the default of the admin gate.</li></ul> |
| **9 Learning, backtesting & performance** | <ul><li>Run lineage (9.1, 0092).</li><li>Canary and feed alerts (9.2).</li><li>Workflow 7: proposal → human review → version 2 → its own backtest (9.3).</li><li>Regime rules in backtest and live (9.4).</li><li>Outcome effects (9.11).</li><li>The source plan against TWINS's own management on the same cases (9.13).</li></ul> | OL 5/8 VERIFIED; CR 6/6 | <ul><li>OL-02: counterfactuals for live paper decisions (the table exists, owner-scoped since 0061; no writer).</li><li>OL-06: the adaptive third policy (needs EX-06).</li><li>OL-07: the exit term (needs a rule for partly booked trades).</li></ul> | <ul><li>RE-05 and SZ-14: no real outcomes to calibrate yet.</li><li>D9: the backtest default.</li></ul> |

All 149 legacy IDs at step 28: VERIFIED 114, PARTIAL 27, BLOCKED 6, MISSING 1 (EX-12), SUPERSEDED 1.

## 2. Test evidence (exact, fresh throwaway databases)

| Tree | Type-check / lint | Unit | Integration | Frontend unit | Browser |
|---|---|---|---|---|---|
| Step 17 | 0 errors | 5 518/5 518 | 1 987 passed, 0 failed, 57 skipped | 851/851 | 1 272 passed, 1 failed (the regimeRules axe fade: fixed, then 30/30) |
| Step 19 | 0 errors | — | 1 999 passed, 0 failed, 57 skipped | 851/851 | **1 273 passed, 0 failed, 0 flaky** (53.5 min) |
| Step 20 | 0 errors (1 888 warnings) | 5 534/5 534 | 1 998 passed, **1 failed** (the unscoped-monitor timeout: root-caused and fixed in step 22), 57 skipped | 851/851 | **1 273 passed, 0 failed, 0 flaky** (51.9 min) |
| Step 22 | 0 errors (1 903 warnings; the 15 new ones are all in test files) | 5 547/5 547 | 2 003 passed, **1 failed** (the capture route's 50-channel cut: root-caused and fixed in step 23, reproduced on a busy database: step 22 15/16, step 23 16/16), 57 skipped | 853/853 | stopped before its browser pass: superseded by the step 23 final run |
| Step 23 | type-check 0; lint 0 errors; secret scan clean; 0 manifests changed | **5 556 / 5 557** (1 timeout under load: root-caused in step 24) | **1 994 passed, 1 failed, one file not started** (the pattern rebuild and midnight-UTC defects: step 24) | 854/854 | **1 270 passed, 1 failed** (a real UI race: steps 25-26) |
| Step 24 | type-check 0; lint 0 errors (1 903 warnings); secret scan clean | **5 557 / 5 557** | **2 004 passed, 0 failed, 57 skipped**; the opt-in crash suites 21/21 | (= step 23) | (= step 23) |
| Step 25 | type-check 0; lint 0 errors | (= step 24) | (= step 24) | 855/855 | 1 270 passed, 1 failed (the same test: the fix had traded one race for another; step 26) |
| Step 26 | type-check 0; lint 0 errors; secret scan 3 148 files (127 new) clean; 0 manifests changed | (= step 24: the backend is identical) | (= step 24) | **856/856**; build OK | **1 273 / 1 273, 0 failed, 0 flaky**; the AI-governance spec 5 more runs, 30/30 |
| **Steps 27–28 (the tip)** | type-check 0; lint 0 errors (1 911 warnings); secret scan 3 157 files (136 new) clean; 0 manifests changed | **5 567 / 5 567** (after registering the new store's one reviewed read in the user_decisions safety gate) | **2 008 passed, 0 failed**, 57 skipped; crash suites 21/21 | **856/856**; build OK | **1 273 / 1 273** |

## 3. Blockers and external dependencies (nothing invented in their place)

| ID | What | Needed from |
|---|---|---|
| A-4 | Turn the scheduler on (alerts, canary, cycles) | owner's yes |
| O3 | An alert destination | owner |
| O4 | An off-host backup destination | owner |
| O5 | Kite Connect plan or daily sign-in | owner |
| O6 | Official provider terms | owner and legal |
| D18 | News, macro, constituent and holiday sources | owner |
| — | Licensed expired-option history | licence |
| XC-09 | An independent reviewer | a third party |
| — | Deploying 0090–0094 and the new code to :3180 | owner's yes plus a verified backup |
| — | Switching on option snapshots and Telegram follow-ups | owner's yes at deploy |
| EX-12 | The emergency position policy | owner decision; not built |
| — | O10, V-2, the GR-03 threshold, D9, GR-17 volatility enforcement | OWNER TO CONFIRM |
| — | Commits | owner's typed yes in the implementing session |

## 4. Branch chain (all uncommitted; one worktree each)

| Branch | Worktree | Content |
|---|---|---|
| S | main checkout | Phase 5 steps 1–5 |
| P | `p5-step6` | steps 6–8 |
| N | `p5-step9` | step 9 |
| T | `p5-step10` | step 10 |
| U | `p5-step11` | step 11 |
| `p5-step12`, `p5-step13`, `p5-step14` | same names | steps 12–14 |
| Y and Z | `p5-step15` | steps 15–16 |
| Q | `p5-step17` | step 17 |
| Y2 | `p5-step18` | step 18 |
| Z2 | `p5-step19` | step 19 |
| L | `p5-step20` | step 20 |
| E | `p5-step21` | step 21 |
| G | `p5-step22` | step 22 |
| H | `p5-step23` | step 23; it also carries the fix to step 22's capture route |
| R | `p5-step24` | step 24 (three regression failures root-caused; no frontend change) |
| V | `p5-step25` | step 25 (the AI save-then-refresh fix; two frontend files) |
| W | `p5-step26` | step 26 (the budget save owned by the tab; one frontend component) |
| X | `p5-step27` | steps 27 (CL-01 live message types; TG-10 list) and 28 (OL-02 counterfactuals), the chain tip |

The commit plan is `commit-plan-p5-p9.md` in the shared notes folder.
