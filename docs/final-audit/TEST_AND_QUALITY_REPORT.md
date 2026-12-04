# TWINS test and quality report (final audit, 4 Dec 2026)

Scope: the terminal interface built on branch `feat/final-audit-ui` (worktree `p5-step37`, HEAD `20c2104` plus documentation commits; base `2cde28e` = deployed release `222955dd5cd7` + docs), and the classic interface it must not break. Nothing here was run against production: every browser test uses the stub backend (`frontend/e2e/stubBackend.mjs` via `frontend/scripts/preview-dev.mjs`) and every database figure in other reports comes from read-only queries.

Financial risk policy impact: NO CHANGE

Status words: PASS, FAIL, PENDING (not yet run or not yet recorded), plus the audit vocabulary where a fact is quoted from another report. Figures are quoted from `IMPLEMENTATION_PROGRESS.md` (milestone log, 4 Dec) and from the code; none is estimated.

## 1. Summary

| Check | Result | Source |
|---|---|---|
| Frontend unit/component tests (vitest), audit start | PASS: 120 files / 947 tests | `FRONTEND_SCREEN_INVENTORY.md` "How this was produced" |
| Backend unit suites (`tests/unit/{api,api-contracts,distribution,auth,security}`), audit start | PASS: 57 files / 557 tests | same |
| Frontend vitest before integration (classic + terminal areas) | PASS: 132 files / 1083 tests | `IMPLEMENTATION_PROGRESS.md` milestone 08:05–08:30 UTC |
| Terminal suites only | PASS: 14 files / 152 tests | same |
| Typecheck (`tsc`) and lint (`eslint`) | PASS: clean | same |
| Full vitest after the detail pages, focus trap and shell tests (commit 20c2104; 20 terminal test files on disk) | PENDING: totals to be recorded with e2e run 2 | this report §2 |
| Terminal route sweep, 282 visits | PASS: 0 failures, 0 page errors, 0 horizontal overflow; axe clean except embedded classic components | `IMPLEMENTATION_PROGRESS.md`; `frontend/scripts/terminal-sweep.mjs` |
| Classic e2e regression, run 1 | 1372 / 1376 passed; the 4 failures were caused by the terminal and are fixed (6ec5ed6) | §4 |
| E2E run 2 (fresh build with all fixes + terminal specs) | **PENDING** | §5 |
| Database integration tests (`tests/integration/**`, RLS and door functions) | NOT RUN: no rehearsal database on 127.0.0.1:15432 (gap ADM-05) | `ADMIN_AUDIT.md` |
| Financial-safety verification | PASS (code diff + write-equivalence tests) | §6 |

## 2. Unit and component tests

- **Runner:** vitest with jsdom in `frontend/`; backend suites with the root vitest config.
- **At audit start** (classic only): frontend 120 files / 947 tests PASS; backend unit suites 57 files / 557 tests PASS.
- **Terminal suites** (`frontend/src/terminal/**`, `frontend/src/ds/**`): one test file per area plus the shell and screen map. Before integration: 14 files / 152 tests PASS, inside a full frontend run of 132 files / 1083 tests PASS.
- **What the terminal suites prove:**
  - **Write equivalence.** For each write, the classic component and the terminal component are driven through the same steps against a stubbed `fetch`, and the request URL and raw body are compared (key order normalised). This covers approve / reject / cancel, the paper order request (market, limit, stop) on the decision page, position management, policy edits, approval-inbox actions, reassignment, auto-release, Access Code issue / rotate / revoke, reservation reconciliation and the capital/risk saves (area NOTES.md "Writes" tables; for example `areas/detail/DecisionDetail.test.tsx`, `areas/traders/Traders.test.tsx`, `areas/approvals/Approvals.test.tsx`).
  - **Strict schemas.** Every GET body used in a test is parsed by the BFF's strict relay schema, so a test cannot pass on a shape the server would not send.
  - **Permissions.** `src/terminal/screens.test.ts` proves that every route a role may view has a terminal screen for that role. Area tests prove that a role without the permission sees a permission state and that no request is made.
  - **Copy defects.** Named tests for the FE fixes, for example `Signals.test.tsx` "FE-03", `shell.test.tsx` "FE-04" and "FE-19", `Research.test.tsx` "FE-16", `AccountArea.test.tsx` "FE-21", `CommandCentre.test.tsx` "the removed contradiction".
- **After integration:** commit `20c2104` added the detail pages (`DecisionDetail.test.tsx`, `OpportunityDetail.test.tsx`, `Detail2.test.tsx`), the dialog focus trap and further shell tests; 20 terminal test files exist now. The full-suite totals after that commit are not in the log yet and are recorded with run 2 (§5).

## 3. Typecheck, lint and the CSP rule

- `tsc --noEmit` and `eslint` (frontend): clean at the integration milestone (`IMPLEMENTATION_PROGRESS.md`).
- **CSP rule.** The app's CSP (`style-src` without `'unsafe-inline'` for elements) silently drops server-rendered `style={…}` attributes. The design system and the terminal therefore use classes only, and the DOM was checked for 0 `[style]` attributes inside the terminal scope. Visual bars that needed an inline width (open-interest shares, meters, split bars) are shown as numbers or CSS buckets instead; the area NOTES.md files record these as PARTIAL.

## 4. Terminal route sweep and classic e2e regression run 1

### 4.1 Route sweep (`frontend/scripts/terminal-sweep.mjs`)

- **Matrix:** 47 registered routes × {ADMIN, TRADER} × {1440 × 900, 768 × 1024, 375 × 812} = **282 visits**, in the terminal interface, against the stub backend.
- **Each visit checks:** HTTP status and page errors; the terminal frame is present; no horizontal overflow; an axe scan.
- **Final run: 0 failures, 0 page errors, 0 horizontal overflow**, terminal frame on every route. axe is clean apart from findings inside classic components that the terminal embeds unchanged (the Integrations tools, the Backtest studio and the learning/insight section bodies).
- **Defects the sweep found and fixed:**
  - every page returned 500 until the terminal path lists were kept server-side (client-module values are references in React Server Components; commit `b2fdd0c`);
  - a contrast token, link underlines, `aria-controls`, SSR/CSR id drift and grid overflow (commit `cbba3de`).

### 4.2 Classic e2e regression, run 1

- **Build:** a production build taken **before** commit `6ec5ed6`, with the classic interface as the default.
- **Result: 1372 of 1376 passed.**
- **The 4 failures:** contrast assertions on the classic **dark-theme trader overview**. The terminal's root style rule was scoped to `.ds`, and the classic `WorkflowStrip` also uses a class named `.ds`, so terminal colours leaked onto the classic overview and broke its dark-mode contrast. These were genuine regressions caused by the terminal, not test flakiness.
- **Fix:** the terminal style scope was renamed to `.tw-ds` (commit `6ec5ed6`). No test was weakened. Run 2 (§5) re-runs the whole suite on a build that includes the fix.

## 5. E2E run 2 (fresh build with all fixes + terminal specs) — RESULTS PENDING

> **Placeholder for the integrator.** Do not read anything below as a result until it is filled in.

- Build: production build of `feat/final-audit-ui` at commit `<sha>` (must include `6ec5ed6` and `20c2104`).
- Suites: the full classic Playwright suite plus the terminal specs `frontend/e2e/terminal-workflows.spec.ts`, `terminal-permissions.spec.ts`, `terminal-switch.spec.ts` and `terminal-a11y.spec.ts` (helpers in `frontend/e2e/terminal.ts`; 26 new terminal tests according to the progress log).
- Classic suite: `<passed> / <total>`; failures: `<list, with cause and fix commit>`.
- Terminal specs: `<passed> / <total>`; failures: `<list>`.
- Re-runs of failing specs after fixes: `<results>` (never by weakening a test).
- Full vitest after `20c2104`: `<files> / <tests>`; `tsc` / `eslint`: `<result>`.
- Date / time (UTC) and runner host: `<…>`.

## 6. Financial-safety verification

**Goal:** show that the branch changes no risk, sizing, eligibility, entry/exit, paper-execution, live-trading or broker behaviour.

**Code diff against the deployed base** (`git diff 2cde28e..HEAD`, read-only):
- **No change** under `apps/`, `services/`, `adapters/`, `packages/api-contracts`, `frontend/src/bff/` (handlers, allowlist, relay schemas), `frontend/src/api/` (hooks), `frontend/src/nav/` (registry and permissions) or `frontend/src/middleware.ts`.
- **Outside the terminal and design-system folders** (`frontend/src/terminal`, `frontend/src/ds`: 147 new files) and the docs, only these change:
  - `packages/database/scripts/refuse-drizzle-kit.mjs` plus `packages/database/package.json`: drizzle-kit push/generate/studio are refused (DB-07);
  - one `README.md` line (migrations are hand-written SQL);
  - `.claude/launch.json` (preview launch configuration);
  - a comment in `frontend/src/app/api/session/[...path]/route.ts` (FE-22; no code);
  - the cookie switch `frontend/src/lib/uiMode.ts` and `frontend/src/app/ui-mode/route.ts`;
  - the routing branches in `frontend/src/app/(shell)/[[...slug]]/page.tsx` and the four `…/[id]/page.tsx` files, and the shell choice in `layout.tsx` (`TerminalShell` instead of the classic shell): each renders the terminal only after the unchanged server checks and when the `twins_ui` cookie (or the deployment default) selects `terminal`;
  - the e2e specs and the preview/sweep scripts.

**Terminal code sends LIVE nowhere.** In `frontend/src/terminal` and `frontend/src/ds`, `"LIVE"` appears only:
- as display labels ("Live · not verified" provenance badges, provider-status counts);
- as one `disabled`, `aria-disabled`, never-checked radio on the trading-mode card (`areas/account/ControlCards.tsx:52`).

The top-bar mode pill is PAPER by contract: the relay schema accepts only `effective: "PAPER"` (`src/bff/schemas.tradingMode.ts:16`). There is no direct `fetch` in terminal code: every request goes through the existing hooks and the BFF.

**Safety writes are byte-identical.** Every write the terminal can make uses the classic hook with the classic request body. The tests in §2 compare the classic and terminal requests byte for byte, including:
- the paper order request (market, limit, stop) and approve / reject / cancel (`areas/detail/DecisionDetail.test.tsx`);
- trader policy, approvals, reassignment, auto-release, Access Codes and reservation reconciliation (area tests).

No confirmation dialog was removed, and no new write id was added to the BFF allowlist.

**Production:** not touched by the branch (not deployed, not pushed). Live state confirmed read-only on 4 Dec: `LIVE_TRADING=false` in the API environment; `TRADING_MODE` and `LIVE_TRADING` are among the env names of the api, worker, scheduler and capture containers (values read only for the API).

**Result: PASS.** The final confirmation that the regression suite passes on the fixed build is part of run 2 (§5).

## 7. Known test gaps

| Gap | Why it matters | Reference |
|---|---|---|
| DB integration tests (RLS, door functions, tenancy sweeps) not run in this audit | Isolation is PARTIALLY VERIFIED, not proven by tests here | ADM-05 |
| No test crosses a real provider boundary (Kite snapshot, OpenRouter) | Production formats unproven | AI-11 |
| `npm run scan:secrets` not wired into CI | Secret leaks are not blocked in CI | SA-14 |
| Dev-only dependency alerts (vitest, vite, esbuild, tinypool) | No runtime exposure | SA-09 |
| Terminal not exercised signed in against production data | Production has 0 decisions and an owner-only feed, so most trader screens would show empty states | `TRADER_AUDIT.md` |
| Embedded classic components (Integrations tools, Backtest studio, section bodies) keep their own axe findings | Accessibility is only as good as the classic component inside the terminal frame | FE-17, FE-20 |
