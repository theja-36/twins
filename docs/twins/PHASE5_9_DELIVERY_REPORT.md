# TWINS Phases 5–9: delivery report (28 November 2026, 02:15 UTC)

The final report the owner's "Complete Phase 5–9 execution mandate" asks for.

| | |
|---|---|
| The living tracker | `PHASE5_9_EXECUTION_TRACKER.md` |
| Per-item evidence | `COMPLETION_MATRIX.md` §0r |
| Every legacy requirement ID | `REQUIREMENTS_REVERIFICATION_GR16.md` (in the final tip) |

**Nothing here is deployed or committed.** The live Phase 4 system at `http://localhost:3180` and its 90-migration database are unchanged.

## 1. Phase by phase

| Phase | Status | What remains |
|---|---|---|
| **5 Stabilisation & acceptance** | **Implemented and tested** (repository) | External only: <ul><li>an alert destination (O3);</li><li>an off-host backup target (O4) and a retention policy;</li><li>hosted CI (needs a push);</li><li>an independent security review (XC-09);</li><li>provider terms (XC-07).</li></ul> |
| **6 Intelligence & data engine** | **Implemented and tested**, with documented blockers | <ul><li>Internal: CL-01 live message types; TG-10 live review queue; RA-07 event scenarios.</li><li>Blocked: Kite entitlements (O5); D18 news, macro, constituent and holiday sources; licensed expired-option history; model routes OFF.</li></ul> |
| **7 Independent opportunity engine** | **Implemented and tested** | Owner to confirm: <ul><li>V-2 (the first target);</li><li>the 0.8 correlation threshold (GR-03).</li></ul> |
| **8 Decision to paper trade** | **Implemented and tested** | <ul><li>EX-12 emergency policy: owner decision, NOT built.</li><li>Policy items: SZ-01, PL-02, CS-03, PB-01.</li><li>O10: the default of the admin gate.</li></ul> |
| **9 Learning, backtesting & performance** | **Implemented and tested** | <ul><li>Internal: OL-02 live counterfactuals; OL-06 the adaptive third policy (needs EX-06); OL-07 the exit term.</li><li>RE-05 and SZ-14 need real outcomes.</li><li>D9.</li></ul> |

**Not claimed:** full production readiness. The external dependencies and owner decisions in §4 and §5 are open, and nothing has been deployed.

**Legacy requirement IDs (149), at the final tip:**

| Status | Count | October |
|---|---|---|
| VERIFIED | 112 | 10 |
| PARTIAL | 29 | 66 |
| BLOCKED | 6 | 1 |
| MISSING | 1 (EX-12) | 69 |
| SUPERSEDED | 1 | — |

## 2. What was built this programme

Uncommitted; one branch per step; base `f3e3b69`.

| Step | Delivered | Migration |
|---|---|---|
| Phase 5, steps 1–5 | <ul><li>graceful shutdown, replaced-instance view;</li><li>secret-scan gate;</li><li>provider-free scheduler;</li><li>playbook gate;</li><li>legacy decision expiry;</li><li>pinned backend (R-1);</li><li>cycle scoping;</li><li>flaky-test root causes.</li></ul> | — |
| 6–8 | Paper realism (gap-through stops, equity curve, drawdown governor, stress); options analytics; feed freshness, quality and lineage | — |
| 9 | Independent opportunity engine (families, multi-timeframe, evidence balance, justified levels), duplicate and correlated exposure, tick alignment | — |
| 9 (continued) | Three origins, including the administrator's own idea | 0090 |
| 10 | The administrator's approval before distribution | 0091 |
| 11 | End-to-end canary; same-bar proposal merge | — |
| 12 | The code commit of every backtest run | 0092 |
| 13 | Canary and stale-feed alerts | — |
| 14 | Acceptance workflows 1–9, each proven by a test | — |
| 15 | Enforceable regime rules, one regime definition for backtest and live | 0093 |
| 16 | One clock per paper trade (deterministic test time) | — |
| 17 | Option-quote snapshot history (**OFF by default**) | 0094 |
| 18 | A pending decision is cancelled when its candidate ends | — |
| 19 | Channel replies that end a call (**OFF by default**) | — |
| 20 | Stated latency budgets on every canary run | — |
| 21 | Where a paper result came from (plan, entry fills, costs, selection) | — |
| 22 | Telegram capture coverage, delay and gap detection | — |
| 23 | The source's plan against TWINS's own management on the same cases; a fix to step 22's listing | — |
| 24 | The pattern rebuilds batched (a real performance defect: 19.8 s to 2.2 s); a midnight-UTC test defect; an alert test's stated time budget | — |
| 25 + 26 | An AI budget edit or its confirmation could be lost to a late refresh (a real UI race, found by the browser suite) | — |

## 3. Test evidence

Fresh throwaway databases; the final tip is `p5-step26`.

| Suite | Result |
|---|---|
| Migrations | 95 applied on a fresh database (the live database has 90) |
| Root type-check | 0 errors |
| Root lint | 0 errors (1 903 warnings; the 15 new since step 20 are all in test files) |
| Root unit | **5 557 / 5 557** |
| Integration | **2 004 passed, 0 failed**, 57 skipped (`reg24`; the backend is identical to step 26) |
| Skipped: crash recovery (opt-in), run separately | **21 / 21** |
| Skipped: Docker module runner (34) | NOT RUN: the pinned runtime image is not on this machine; pulling it needs your OK |
| Skipped: rehearsal guard (3) | rehearsal environment only |
| Frontend type-check, lint, build | pass |
| Frontend unit | **856 / 856** |
| Browser (full suite: 6 widths, both themes, axe) | **1 273 / 1 273, 0 failed, 0 flaky** (36.2 min) |
| The previously failing AI-governance spec, 5 more runs | 30 / 30 |
| Secret scan | 3 148 files (127 new), no findings |
| Dependency manifests changed since `f3e3b69` | 0 |

**Earlier tips:**
- Step 19: browser 1 273 / 0 failed; integration 1 999 / 0 failed.
- Step 20: browser 1 273 / 0 failed; integration 1 998 / 1 failed (a test-scaling defect, fixed in step 22).

Every failure found on the way was root-caused, and none was hidden or retried away:
- 2 real product defects: the step 24 performance defect, and the step 25–26 UI race.
- 1 real listing defect (step 23).
- 4 test defects: the unscoped monitor, the midnight UTC dates, the alert test's budget, and the axe fade.

## 4. Blockers and external dependencies

| | Needed from |
|---|---|
| A-4: the scheduler (alerts, canary, cycles) | owner's yes |
| O3: an alert destination | owner |
| O4: an off-host backup destination | owner |
| O5: Kite Connect plan or daily sign-in | owner |
| O6, XC-07: provider terms and regulatory review | owner and legal |
| D18: news, macro, constituent and NSE holiday sources | owner |
| Licensed expired-option history | licence |
| XC-09: an independent security review | a third party |
| The Docker module-runner tests: the pinned runtime image | owner's OK to download |

## 5. Decisions that are yours

| # | Decision |
|---|---|
| 1 | **Commits:** type "yes" in this session to commit the chain as `commit-plan-p5-p9.md` sets out (local commits only; nothing pushed). |
| 2 | **Deploy** 0090–0094 and the new code to :3180, with a verified backup. |
| 3 | At deploy: switch on **option snapshots** and **Telegram follow-ups**, or leave them OFF. |
| 4 | **EX-12:** the emergency position policy (not built until you decide). |
| 5 | **O10**: the default of the administrator gate. **V-2**: the first target. **GR-03**: the correlation threshold. **D9**. **GR-17**: volatility enforcement. |
| 6 | **A-4:** turn the scheduler on. |

## 6. Database migration status

- **Live (:3180):** 90 migrations, unchanged, read-only check at 02:10 UTC.
- **Repository (the final tip):** 95. The five new ones (applied on throwaway test databases only) are:
  - `0090_admin_idea_origin`;
  - `0091_candidate_admin_review`;
  - `0092_run_code_commit`;
  - `0093_strategy_regime_rules`;
  - `0094_option_quote_snapshots`.

## 7. Security and safety verification

All checked at 02:10 UTC on 28 November 2026.

| Check | Result |
|---|---|
| Live trading | disabled |
| Paper trading | paper only |
| Kite | read-only |
| Real broker orders | none placed, changed or cancelled |
| Provider calls, paid Actors | none |
| Crawling, ledger export | OFF |
| Option snapshots, Telegram follow-ups | OFF by default in code; not deployed |
| Scheduler | no scheduler process running |
| Runtime checkout `~/.twins-local/backend-f3e3b69` | at `f3e3b69`, no tracked changes |
| Main checkout | HEAD `f3e3b69`; no commits on any of the 18 step branches |
| Push or merge | none |
| Database reset or destructive SQL on the live database | none |
| Backups | none deleted |
| Protected test containers | untouched; the crash-test Redis was started for the crash suites and stopped again |
| Secrets | none requested, printed or stored |
| Credentials in reports | the test credentials live in `frontend/e2e/fixtures.ts` and are not repeated in any report |

## 8. Admin and Trader acceptance

- **Acceptance workflows 1–9** (`ACCEPTANCE_WORKFLOWS.md`): every one PROVEN by a test, from Telegram or market data through to the learning engine and a controlled release.
- **Workflow 9:** two traders with separate accounts, positions, decisions and performance; no leakage across tenants (`r2TenancySweep`).
- **Permissions:**
  - every route against every role (`routeAccess`);
  - administrator-only Operations routes (a trader gets 403);
  - owner-only AI changes;
  - the hostile-API corpus.
  These are all in the suites above.
- **Browser acceptance:**
  - all trader and administrator screens at 6 widths and in both themes, with axe accessibility checks and no horizontal scroll (1 273 tests);
  - the new Operations capture frame in the axe and scroll test at every width.

## 9. Local preview

| What | Where |
|---|---|
| **Live (Phase 4, unchanged)** | `http://localhost:3180` |
| **The final tip (synthetic stub data)** | <ul><li>Not started: on 26 Nov you kept :3180 as the only preview.</li><li>To look at it, run the two commands below in two terminals, then open `http://127.0.0.1:3190`.</li><li>Sign in with the test administrator or trader in `frontend/e2e/fixtures.ts`.</li><li>Everything shown is FIXTURE data from the stub, not live data.</li></ul> |

```
cd /Users/sara/twins/.claude/worktrees/p5-step26/frontend && STUB_PORT=4090 node e2e/stubBackend.mjs
```

```
cd /Users/sara/twins/.claude/worktrees/p5-step26/frontend && PORT=3190 HOSTNAME=127.0.0.1 NODE_ENV=production TWINS_PUBLIC_ORIGIN=http://127.0.0.1:3190 TWINS_API_BASE_URL=http://127.0.0.1:4090 TWINS_COOKIE_MODE=dev TWINS_ALLOW_INSECURE_COOKIES=true node .next/standalone/frontend/server.js
```

## 10. Owner acceptance, then a separately authorised deployment

1. **Accept:**
   - read this report, `PHASE5_9_EXECUTION_TRACKER.md` and the step documents (`docs/twins/PHASE9_STEP*.md` in the final tip);
   - optionally, start the preview above.
2. **Commit** (your typed yes, in this session): the chain is committed locally, one commit per step, in the order `commit-plan-p5-p9.md` gives. Nothing is pushed.
3. **Deploy** (a separate, explicit yes; from the committed tip; none of this has been run):
   1. `bash tools/local-persistent/twins-local.sh backup`, then `restore-check <file.dump>`: a verified backup.
   2. `bash tools/local-persistent/twins-local.sh build-backend`: pins the committed state (it refuses uncommitted code). The previous copy is kept as `backend.prev`. Today the live API and worker run from the pinned `~/.twins-local/backend-f3e3b69` copy and its launcher (the 27 Nov restore); the deploy moves them to the new pin.
   3. `bash tools/local-persistent/twins-local.sh pending-migrations`: expect exactly 0090–0094.
   4. Copy the current web build aside (`cp -c -R ~/.twins-local/frontend ~/.twins-local/frontend.before-<UTC time>`, as at the earlier deploys), then `build-frontend`, then `up`.
   5. `bash tools/local-persistent/twins-local.sh verify-db` and `status`.
   6. A smoke test of :3180 as administrator and trader.
   7. Option snapshots (`TWINS_OPTION_SNAPSHOTS_ENABLED`), Telegram follow-ups (`TWINS_TELEGRAM_FOLLOWUPS_ENABLED`) and the scheduler stay OFF unless you say otherwise.
   8. **Rollback:** the backup from step 1, `backend.prev`, and the `frontend.before-<UTC time>` copy.
