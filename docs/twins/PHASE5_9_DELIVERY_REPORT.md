# TWINS Phases 5–9: consolidated delivery report (28 November 2026, 08:50 UTC)

This is the one consolidated report the owner asked for on 28 November 2026 ("run the complete Phase 5–9 regression and produce one consolidated delivery report"). It replaces the earlier version of this file.

| | |
|---|---|
| Living tracker | `PHASE5_9_EXECUTION_TRACKER.md` |
| Per-item evidence | `COMPLETION_MATRIX.md` §0r (rows 9.1–9.24) |
| Every legacy requirement ID | `REQUIREMENTS_REVERIFICATION_GR16.md` |
| One document per step | `PHASE9_STEP*.md` |

**State:**
- **Committed locally, nothing pushed, merged or deployed.** The chain is 32 commits from `f3e3b69` to `the documentation commit` (§11).
- The live Phase 4 system at `http://localhost:3180` and its 90-migration database are **unchanged**.
- The scheduler, option snapshots, Telegram follow-ups and counterfactuals are OFF. Live trading is disabled. Kite is read-only.

**Not claimed:**
- Full completion, or production readiness.
- 22 legacy requirements are PARTIAL and 8 are BLOCKED on you or an outside party (§4, §5). One is MISSING (EX-12, which waits on your policy).
- Three internal items were not built in this programme (§4.2).

## 1. Phase by phase

| Phase | Status | What remains |
|---|---|---|
| **5 Stabilisation & acceptance** | **Implemented and tested** | External only: <ul><li>an alert destination (O3);</li><li>an off-host backup target (O4) and a retention policy;</li><li>hosted CI (needs a push);</li><li>an independent security review (XC-09);</li><li>provider terms (XC-07).</li></ul> |
| **6 Intelligence & data engine** | **Implemented and tested**, with documented blockers | <ul><li>Done this session: TG-08 (every reply linked to its claim); the TG-10 workflow; the RA-07 engine.</li><li>Blocked: TG-10 (your sample and labeller); RA-07 (your calendar and daily history); Kite entitlements (O5); D18 sources; licensed expired-option history; model routes OFF.</li></ul> |
| **7 Independent opportunity engine** | **Implemented and tested** | You to confirm: V-2 (the first target) and the 0.8 correlation threshold (GR-03). |
| **8 Decision to paper trade** | **Implemented and tested** | <ul><li>Done this session: CS-03 (a holding deadline on every position).</li><li>EX-12: your policy; NOT built.</li><li>Policy items: SZ-01, PL-02, PB-01.</li><li>O10: the default of the admin gate.</li></ul> |
| **9 Learning, backtesting & performance** | **Implemented and tested** | <ul><li>Done this session: OL-07 (the exit term); the OL-02 What if screen.</li><li>OL-06 needs the adaptive policy (EX-06).</li><li>RE-05 and SZ-14 need real outcomes.</li><li>D9.</li></ul> |

## 2. What this session added (on top of the 23 committed steps)

| Step | Commit | Delivered | Migration |
|---|---|---|---|
| 29 | `66b3ac4` | **OL-07: the exit effect as its own term.** Each exit order records the level it was meant for. Each trade splits exactly into plan, entry fills, exit fills and costs. | **0095** |
| — | `4d77bf4` | Fix: the order contract names `intendedPrice` (found by the step 31 run). | — |
| 30 | `033d424` | **What if** (`/what-if`): the trader's HYPOTHETICAL results of decisions not taken, on their own route, relay and screen. | — |
| 31 | `0689167` | **RA-07: event scenarios measured from history**, refusing synthetic bars, beside the standard stress. | — |
| — | `db531bc` | Fix: the 0058 upgrade test knows 0095's column (found by the step 32 run). | — |
| 32 | `faac9f9` | **TG-10: the human-labelled accuracy check.** Blind labelling of a reproducible stratified sample, and the evaluation against the rules (Message labels screen). | **0096** |
| 33 | `3d925f4` | **TG-08:** every channel reply linked once to its claim. | **0097** |
| 34 | `132ecfd` | **CS-03:** a holding deadline on every position. | — |
| docs | this commit | This report and the trackers. | — |

The earlier programme (steps 1–28, committed on 28 Nov at your "Yes, commit locally"):
- Phase 5 stabilisation.
- Paper realism, options analytics, and feed freshness and lineage.
- The independent opportunity engine, three origins (0090), and the administrator's approval (0091).
- The end-to-end canary.
- Backtest run lineage (0092), and regime rules in backtest and live (0093).
- One paper clock, option snapshot history (0094), and ended-candidate decisions.
- Channel follow-ups, latency budgets, and outcome effects.
- Capture coverage and gaps, and policy comparison.
- Two real defects found and fixed: a performance defect and a UI race.
- Live message types, and counterfactuals.

Each step's document is `PHASE9_STEP*.md`. The tracker lists them all.

## 3. Test evidence: the complete Phase 5–9 regression

Run on the final commit `132ecfd` (all 34 steps), on a **fresh throwaway database** with all 98 migrations, plus the opt-in crash suites and the full browser suite.

| Suite | Result |
|---|---|
| Migrations | **98** applied on a fresh database (the live database has 90) |
| Root type-check | **0 errors** |
| Root lint | **0 errors**. 1 943 warnings, 32 more than step 28. All are new files' non-null assertions and the like: 29 in test files, and 3 in `packages/quant/src/labelling.ts` on a list already checked to be non-empty. |
| Root unit | **5 593 / 5 593** (402 files) |
| Integration (real PostgreSQL) | **2 020 passed, 0 failed**, 57 skipped (190 files passed, 8 skipped) |
| Skipped: crash recovery (opt-in), run separately | **21 / 21** (the crash-test Redis started, then stopped again) |
| Skipped: Docker module runner (34 tests) | **NOT RUN**: the pinned runtime image is not on this machine, and downloading it needs your OK |
| Skipped: rehearsal guard (3) | rehearsal environment only |
| Frontend type-check, lint, build | **pass** |
| Frontend unit | **869 / 869** |
| Browser (full suite: 6 widths, both themes, axe, no horizontal scroll) | **1 277 / 1 277, 0 failed, 0 flaky** (37.6 min) |
| Secret scan | 3 193 tracked files (539 changed and 172 new since `f3e3b69`), **no findings** |
| Dependency manifests changed since `f3e3b69` | **0** |

**Targeted runs on real PostgreSQL, step by step (beside the full run):**
- **Step 29:** workflow 7 7/7, with the 15 stop trades matching the hand figures; the exit-level test 3/3.
- **Step 30:** the What if API 2/2.
- **Step 31:** event inputs 2/2; stress shapes 40/40.
- **Step 32:** labelling 2/2.
- **Step 33:** follow-ups 11/11.
- **Step 34:** shapes 40/40.

**Failures on the way:** each was root-caused and fixed in its own commit, and none was retried away:
- `4d77bf4`: the step 29 contract key list.
- `db531bc`: the step 29 upgrade hash.
- Two test-design defects fixed before their commit: a random test window that could collide, and a weak refusal check made discriminating.

## 4. Requirement status (149 legacy IDs, `REQUIREMENTS_REVERIFICATION_GR16.md`)

| Status | October 2026 | Step 28 | **Now (step 34)** |
|---|---|---|---|
| VERIFIED | 10 | 114 | **117** |
| PARTIAL | 66 | 27 | **22** |
| BLOCKED | 1 | 6 | **8** |
| MISSING | 69 | 1 | **1** (EX-12) |
| SUPERSEDED | — | 1 | 1 |

### 4.1 The 22 PARTIAL rows, and why each is still partial

| Waits on | Rows |
|---|---|
| Your policy or decision | <ul><li>SZ-01 (validated quality tiers);</li><li>PL-02 (a separate TWINS plan for channel signals);</li><li>EX-06, RE-06 and OL-06 (adaptive management);</li><li>MD-06 (the scheduler, A-4);</li><li>TG-02 (backfill depth and rate);</li><li>CL-03 and MA-01 (model routes OFF).</li></ul> |
| Sources or data you choose | <ul><li>RA-03, RE-02, RE-13 (D18);</li><li>MD-03 (an instrument-master feed);</li><li>MD-05 (licensed expired-option history);</li><li>RE-05, SZ-14 and PB-01 (real outcomes to calibrate);</li><li>SZ-02 (margin needs exchange margin data).</li></ul> |
| Outside the repository | <ul><li>XC-03 (O4, retention);</li><li>XC-04 (O3);</li><li>XC-08 (hosted CI).</li></ul> |
| A platform limit | TG-05: only the deletions Telegram reports while connected are observable. |

### 4.2 Internal work not done in this programme (stated, not hidden)

- **EX-06, in part: watching each open position's recorded invalidation level, alert only.** It needs a per-position candidate read and de-duplication in the monitor. The requirement stays PARTIAL in any case, because adaptive management is your policy.
- **PB-01: writing the probability event's definition on each decision.** The probability itself needs real outcomes to estimate.
- **PL-02: a separate TWINS plan for a channel signal.** This needs a product rule for how TWINS writes its own levels, which is your choice.

## 5. Genuine blockers that need your decision

| # | Decision | What exactly is needed |
|---|---|---|
| 1 | **EX-12** emergency open-position policy | Your policy. Nothing is built until you decide. |
| 2 | **TG-10** labeller and deploy (D-039) | <ul><li>**Sample: DECIDED on 28 Nov ('Pilot all 96 now').** Every stored message from 30 days, seed `tg10-pilot-20261128`. The read-only preview draws 97: 46 commentary, 23 unclassified, 18 new signal, 6 performance claim, 4 revision. The figures are shown, not read as evidence.</li><li>**Still yours:** the labeller (you, or a named administrator) and the taxonomy (seven types and UNSURE).</li><li>Labelling starts only after the deploy (#4): 0096 needs 0090–0095.</li></ul> |
| 3 | **RA-07** event history | <ul><li>A `twins-economic-calendar-v1` file of past events, with snake_case categories and at least 10 occurrences per kind (`TWINS_AGENT_ECONOMIC_CALENDAR=file:<path>`).</li><li>A daily NSE:NIFTY platform dataset, REAL or DELAYED, covering those dates.</li></ul> Your choice of sources. |
| 4 | **Deploy** | 0090–0097 and the new code to `:3180`, with a verified backup (§10). |
| 5 | At deploy: OFF-by-default cycles | Option snapshots, Telegram follow-ups and counterfactuals: switch on, or leave OFF. |
| 6 | **A-4** | The scheduler (alerts, canary, cycles). |
| 7 | Confirmations | O10 (the admin gate default), V-2 (the first target), GR-03 (the correlation threshold), D9, GR-17 (volatility enforcement). |
| 8 | External | O3 alert destination, O4 off-host backups, O5 Kite plan, O6 and XC-07 terms, D18 sources, XC-09 review, the Docker runner image download (34 tests not run). |

## 6. Database migration status

- **Live (`:3180`):** 90 migrations, unchanged. Checked read-only at 08:46 UTC.
- **Repository:** 98 migrations. The eight new ones were applied **only on throwaway test databases**:

| Migration | What it adds | Step |
|---|---|---|
| `0090_admin_idea_origin` | three origins | 9 |
| `0091_candidate_admin_review` | the administrator's approval | 10 |
| `0092_run_code_commit` | backtest run lineage | 12 |
| `0093_strategy_regime_rules` | regime rules | 15 |
| `0094_option_quote_snapshots` | snapshot history | 17 |
| `0095_exit_intended_price` | the exit level | 29 |
| `0096_message_type_labels` | human labels | 32 |
| `0097_follow_up_links` | reply links | 33 |

All eight are additive and forward-only. Not one rewrites a row.

## 7. Security and safety verification (08:46 UTC)

| Check | Result |
|---|---|
| Live trading | disabled: paper only; the live database holds 0 orders that are not PAPER |
| Kite | read-only: no order placed, changed or cancelled |
| Provider calls, paid Actors | none |
| Crawling, ledger export | OFF |
| Scheduler | no scheduler process running |
| Option snapshots, Telegram follow-ups, counterfactuals | OFF by default in code; not deployed |
| Live database | 90 migrations; nothing written (every check was a read-only transaction) |
| `:3180` | answers 200, the Phase 4 build unchanged |
| Runtime checkout `~/.twins-local/backend-f3e3b69` | at `f3e3b69`, 0 tracked changes |
| Main checkout | HEAD `f3e3b69` (`feat/master-build`), unchanged |
| Push or merge | none; no p5 branch exists on the remote |
| Database reset or destructive SQL | none |
| Backups | 128 present; none deleted |
| Protected containers | `twins-fpa-*` untouched; `twins-redis-crash` started for the crash suites and stopped again |
| Secrets | none requested, printed or stored; the secret scan is clean |

## 8. Admin and trader acceptance

**Acceptance workflows 1–9:** each proven by a test.

**Trader:**
- Their own decisions, paper positions (now with **Hold until**), portfolio and stress.
- **Event scenarios**: they say which inputs are missing and show no figure.
- Performance (actual).
- **What if** (hypothetical, on its own page; another trader's rows never appear; the actual figures are proven unchanged).

**Administrator:**
- Operations, intelligence, Quant and learning (the learning row now shows the exit fills).
- **Message labels** (blind labelling; a trader is refused).
- An administrator never reaches a trader's private screens; What if is NOT_FOUND to them.

**Browser:** every screen at 6 widths and in both themes, with axe accessibility checks and no horizontal scroll (§3).

## 9. Local preview (synthetic stub data, never live)

| What | Where |
|---|---|
| **Live (Phase 4, unchanged)** | `http://localhost:3180` |
| **The final commit** | Not started; :3180 stays the only preview. Run the two commands below in two terminals, open `http://127.0.0.1:3190`, and sign in with the test administrator or trader in `frontend/e2e/fixtures.ts`. Everything shown is FIXTURE data. |

```bash
cd /Users/sara/twins/.claude/worktrees/p5-step33/frontend && STUB_PORT=4090 node e2e/stubBackend.mjs
```

```bash
cd /Users/sara/twins/.claude/worktrees/p5-step33/frontend && PORT=3190 HOSTNAME=127.0.0.1 NODE_ENV=production TWINS_PUBLIC_ORIGIN=http://127.0.0.1:3190 TWINS_API_BASE_URL=http://127.0.0.1:4090 TWINS_COOKIE_MODE=dev TWINS_ALLOW_INSECURE_COOKIES=true node .next/standalone/frontend/server.js
```

## 10. Owner acceptance, then a separately authorised deployment

1. **Accept:** read this report, the tracker and the step documents; optionally, start the preview above.
2. **Deploy** (your explicit yes, from the committed tip; none of this has been run):
   1. `bash tools/local-persistent/twins-local.sh backup`, then `restore-check <file.dump>`: a verified backup.
   2. `bash tools/local-persistent/twins-local.sh build-backend`: pins the committed state, and keeps `backend.prev`.
   3. `bash tools/local-persistent/twins-local.sh pending-migrations`: expect exactly **0090–0097**.
   4. Copy the web build aside (`cp -c -R ~/.twins-local/frontend ~/.twins-local/frontend.before-<UTC time>`), then `build-frontend`, then `up`.
   5. `verify-db` and `status`; then a smoke test of `:3180` as administrator and trader.
   6. Option snapshots, Telegram follow-ups, counterfactuals and the scheduler stay OFF unless you say otherwise.
   7. **Rollback:** the backup from step 1, `backend.prev`, and the `frontend.before-<UTC time>` copy.

## 11. The commit chain (local; nothing pushed)

`f3e3b69` (base) → 23 commits of steps 1–28 (`69a5bf5` … `e48c9ea`) → `66b3ac4` (29) → `033d424` (30) → `4d77bf4` (fix) → `0689167` (31) → `db531bc` (fix) → `faac9f9` (32) → `3d925f4` (33) → `132ecfd` (34) → this commit (this report).

32 commits in all. Each step has its own branch (the tracker §4). The tip branch is `feat/p5-step33-follow-up-links`. Every commit message ends with the attribution line.
