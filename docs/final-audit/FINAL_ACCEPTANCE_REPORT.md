# TWINS final acceptance report (4 Dec 2026)

Each acceptance criterion of the final audit and frontend rebuild below carries a result and its evidence:
- **PASS:** met, with evidence;
- **PARTIAL:** met in part, with the remainder named;
- **FAIL:** not met;
- **PENDING:** depends on e2e run 2, which had not reported when this report was written (`TEST_AND_QUALITY_REPORT.md` §5).

The integrator updates the PENDING rows when run 2 is in. The branch is `feat/final-audit-ui` (worktree `p5-step37`, HEAD `20c2104` plus documentation), and it is not deployed or pushed.

Financial risk policy impact: NO CHANGE

## Criteria

| # | Criterion | Result | Evidence | Remaining |
|---|---|---|---|---|
| 1 | Every registered Admin and Trader route reviewed | **PASS** | All 47 registry routes traced in code for both roles (`FRONTEND_SCREEN_INVENTORY.md` §A: component, hooks, backend route file:line, states, dead controls); terminal mapping for every route and role, plus the 4 detail routes (same file, "Terminal rebuild mapping"); capability tables per workflow (`ADMIN_AUDIT.md`, `TRADER_AUDIT.md`, both with a "Terminal interface (4 Dec 2026)" section); route sweep visited all 47 routes as ADMIN and TRADER at 3 widths | No screen was exercised signed in against production (no credentials used; production data would show empty states) |
| 2 | Complete replacement frontend implemented | **PARTIAL** | 14 areas + 4 terminal detail pages; `screens.test.ts` proves every route a role may view has a terminal screen (34 ADMIN, 15 TRADER, no classic fallback among the 47); about 293 capability rows recorded in the area NOTES.md files, mostly EQUIVALENT | 6 FE gaps PARTIAL (FE-11, FE-14, FE-16, FE-17, FE-20, FE-21). Several classic components are embedded unchanged inside terminal panels: the Integrations wizard and tools, the Backtest studio, the performance/insight section bodies (integrations NOTES.md: 9 PARTIAL). The sign-in pages are shared and outside the terminal |
| 3 | Supported workflows use real backend functionality | **PASS** | Every read and write goes through the existing `@/api` hooks and the BFF relay; there is no direct `fetch` in terminal code; no new endpoint and no new BFF write id (diff in `TEST_AND_QUALITY_REPORT.md` §6); no production file imports e2e fixtures; writes proven byte-identical to classic (§2 there) | Verified against the stub backend and in unit tests, not against production |
| 4 | No dead controls | **PARTIAL** | Dead controls from the inventory are fixed in the terminal: FE-04 (inbox entry with real counts), FE-05 (back-links only to pages the role may open), FE-12 (no admin /insights link); FE-24 needed no change. The terminal's only intentionally inert control is the disabled, labelled LIVE radio | FE-11 (pilot control still bound to the dated `TG10_PILOT` constant; works, but one-off) is PARTIAL. FE-13 (relayed routes no screen calls) is OPEN. Classic keeps its dead controls until retirement. Confirmation by the terminal workflow e2e specs is PENDING (run 2) |
| 5 | No fake production metrics | **PASS** | The design-system `Metric` requires a source; figures come from server responses, not computed in the browser; missing values read "Not available" with the reason; fixture wording only where the backend marks data as test data (FE-10 FIXED); mode pill PAPER by relay contract (FE-06 FIXED); bars the CSP blocks are shown as numbers rather than approximated | Trader Alerts are still assembled in the browser from open requests (a list, not a metric; FE-21 PARTIAL) |
| 6 | Required tests executed and documented | **PENDING** | Documented so far: vitest 947/947 at the start and 1083/1083 before integration (terminal 152/152); backend unit 557/557; tsc and eslint clean; route sweep 282 visits with 0 failures, 0 page errors, 0 overflow; classic e2e run 1 1372/1376, with the 4 failures fixed in 6ec5ed6 | E2E run 2 on a fresh build with all fixes and the terminal specs, plus full vitest totals after 20c2104 (`TEST_AND_QUALITY_REPORT.md` §5). DB integration tests not run (no rehearsal DB; ADM-05) |
| 7 | All 20 reports finalised | **PARTIAL** | All 20 exist and are indexed in `README.md`. 18 are final, with production evidence from 07:54 and 09:33 UTC folded in and no item BLOCKED for lack of evidence | `TEST_AND_QUALITY_REPORT.md` §5 and this report's PENDING rows wait for run 2 |
| 8 | Storage measurements and cleanup recommendations documented | **PASS** | `STORAGE_AND_RESOURCE_AUDIT.md`: Mac and VPS measured on 4 Dec. VPS: 92 GB free (53 %), build cache 47.47 GB, 6 superseded image sets. Mac: 21 GiB free (90 % full). 14 cleanup recommendations (R1–R14) with risk, exact command and approval; nothing deleted (OD-08) | Cleanup itself awaits the owner's yes |
| 9 | Financial safety behaviour unchanged | **PASS** | No change on the branch against the deployed base `2cde28e` under `apps/`, `services/`, `adapters/`, `packages/api-contracts`, `frontend/src/bff/`, `frontend/src/api/`, `frontend/src/nav/` or the middleware. The only non-frontend change is the drizzle-kit refusal (DB-07) and a README line. Terminal sends LIVE nowhere; safety writes byte-identical (`TEST_AND_QUALITY_REPORT.md` §6). Every report carries "Financial risk policy impact: NO CHANGE" | Regression confirmation on the fixed build is part of run 2 |
| 10 | Production untouched | **PASS** | No deploy and no push (the branch has no upstream). Both VPS sessions (07:54 and 09:33 UTC) were read-only: SELECT-only SQL, logs, status files, `docker inspect`, `ufw status`, file modes, env names; nothing written, restarted, deleted or pruned; no secret value read | Incident noted: early on 4 Dec, failed SSH attempts by audit sub-agents triggered a CrowdSec ban of the operator's address (expired about 05:10 UTC). No production state was changed (`IMPLEMENTATION_PROGRESS.md`) |
| 11 | Old frontend available for rollback | **PASS** | Classic stays the default (`TWINS_UI_DEFAULT` unset; per-browser cookie `twins_ui`; "Classic interface" link in the terminal top bar). The classic branch of every route and detail page is unchanged and renders after the same server checks. Retirement stages, gates and rollback steps are in `OLD_FRONTEND_RETIREMENT_PLAN.md`; nothing classic was removed | Retirement needs the owner's decision (OD-11) |
| 12 | Desktop, tablet and mobile verified | **PASS** | Route sweep at 1440 × 900, 768 × 1024 and 375 × 812 for both roles: 0 horizontal overflow, terminal frame on every route. Phone layout rules: sidebar becomes a drawer at 860 px, tables stack at 560 px. Representative screens were checked by hand at 1440 and 375 | Stub backend only. Real-data layouts (long names, many rows) were not seen in production |

## Result

| PASS | PARTIAL | FAIL | PENDING |
|---|---|---|---|
| 8 (1, 3, 5, 8, 9, 10, 11, 12) | 3 (2, 4, 7) | 0 | 1 (6) |

**Acceptance is not yet complete.** Criterion 6 waits for e2e run 2. Criteria 2, 4 and 7 are partial for the reasons stated: embedded classic tools, the dated pilot control and the two reports that wait for run 2. No criterion failed.

**Separate from frontend acceptance**, production has five P1 gaps that the frontend cannot fix:
- owner Kite feed expired (I-8);
- failing schedules (B-18);
- research starved (AI-02);
- SIGNAL channel silent (T-1);
- owner-only licence scope (ADM-07).

See `EXECUTIVE_SUMMARY.md` and `OWNER_DECISIONS_REQUIRED.md`.

## For the integrator (after run 2)

1. Fill in `TEST_AND_QUALITY_REPORT.md` §5.
2. Set criterion 6 to PASS or FAIL. If run 2 found genuine failures and they were fixed, also update criteria 4 and 9 with the spec names.
3. Set criterion 7 to PASS once both reports are complete, and update the Result table.
4. Add the run 2 entry to `IMPLEMENTATION_PROGRESS.md`.
