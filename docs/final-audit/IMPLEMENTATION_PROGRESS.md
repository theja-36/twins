# TWINS final audit and frontend rebuild: implementation progress

Persistent record so the work can resume after context limits. Newest entries last.

## Ground rules (owner, 4 Dec 2026)
- Financial risk policy, capital, sizing, limits, eligibility, entry/exit rules, risk-engine decisions and execution behaviour: NO CHANGE (audit and recommend only).
- Paper auto-execution unchanged; live trading locked; brokers read-only.
- Hermes OS and every non-TWINS VPS resource untouched; TWINS isolated in /opt/twins.
- Repo stays public; no secrets/personal data committed; no push and no deploy without the owner's explicit yes; the current frontend stays intact and recoverable until the owner approves the replacement.
- Nothing is deleted or pruned during the audit (storage findings are proposals only).

## Working location
- Worktree `.claude/worktrees/p5-step37`, branch `feat/final-audit-ui`, created from `2cde28e` (= deployed release `222955dd5cd7` + docs).
- Reports: `docs/final-audit/` (20 files).

## Baseline facts (4 Dec 2026)
- `frontend/` is a separate Next.js 15 / React 19 app (TanStack Query, zod, Geist, lucide), OUTSIDE the backend workspace globs (`apps/*`, `services/*`, `packages/*`, `adapters/*`), with its own BFF (server-side session, CSRF double-submit, strict relay schemas). 47 registered routes, 218 .tsx files.
- Production: VPS 168.231.114.40, release `222955dd5cd7`, https://twins.theja.tech; Mac `:3180` instance frozen (down) since 3 Dec 14:41 UTC.
- `/Users/sara/Twins1`: not a git repository; 3.7 GB of third-party open-source trading frameworks plus "twins orginal" / "twins addons" folders.
- 29 git worktrees of `/Users/sara/twins`.

## Log
- Stage A started: baseline recorded; parallel read-only audits launched.
- 4 Dec ~01:10 UTC INCIDENT (caused by this audit): audit sub-agents had no SSH key loaded and made failed SSH attempts to the VPS; afterwards this Mac's public IP (owner home connection; address withheld from the public repo) is blocked by the VPS on 22 AND 443 (CrowdSec, installed by another party on 3 Dec 17:29 UTC, bans on repeated failed SSH). twins.theja.tech still serves through Cloudflare (200). Running agents told to stop all SSH. VPS-side evidence is BLOCKED until the ban expires (CrowdSec default 4 h) or the owner lifts it in hPanel's browser terminal: `cscli decisions list` then `cscli decisions delete --ip <owner IP>` (Hermes' CrowdSec: owner's call). Lesson: sub-agents never get SSH tasks; VPS checks run only from the main session.
- Audits back so far: SECURITY (no P0/P1 in code; SA-01 P2 shared sign-in throttle bucket — `frontend/src/bff/throttle.ts` collapses to one bucket without a trusted client-IP header; VPS parts BLOCKED), STORAGE + INFRASTRUCTURE (Mac ~9.3 GiB upper-bound savings, VPS disk +33.6 GB in 24 h from image builds, memory over-committed), AI AGENTS (4 registries; 13 deterministic research agents; LLM agents effectively dashboard names: 0/15 routes on), INTEGRATIONS + TELEGRAM (code-only; production BLOCKED).
- Stage C foundation (terminal interface): `frontend/src/ds/tokens.css`, `components.css`, `components.tsx` (Panel, Metric with mandatory source, DataTable, Tabs, Drawer, ConfirmDialog, all async states, Freshness, ModePill), `src/terminal/TerminalShell.tsx`, `src/terminal/nav.ts` (draft IA: admin 9 areas, trader 7), `src/terminal/screens.tsx` (path → rebuilt screen; unmapped paths render their classic screen inside the terminal frame).
- Coexistence: `src/lib/uiMode.ts` + `GET /ui-mode?to=terminal|classic` (cookie `twins_ui`; deployment default `TWINS_UI_DEFAULT`, unset = classic). Classic stays the default and recoverable.
- Preview: `frontend/scripts/preview-dev.mjs` (stub backend 4070 + next dev 3170), launch config `twins-ui-preview`.
- VERIFIED (throwaway PostgreSQL 16, all 108 migrations): 88 tables carry a per-user column (user_id / owner_user_id / trader_id / owner_id / admin_id); 86 have RLS enabled. The 2 without RLS (`budget_reconciliations`, `user_sessions`) are in the app role's deny-list (`infrastructure/staging/app-role.sql` none_for_runtime): admin doors only / authentication role only. Non-RLS tables such as `decisions`, `signals` carry no per-user column (shared platform data).
- Fixed: DB-07 drizzle-kit push/generate/studio refused (`b31d6c1`; on this branch the commit is `fe8e02c`).
- Final IA in `src/terminal/nav.ts`: admin Operate (Command Centre, Intelligence, Opportunities, Research, Decisions) + Manage (Traders, Integrations, AI Agents, System & Audit); trader Trade (Overview, Opportunities, Decisions, Trading, Performance) + Research + Account & Risk. Every former route is absorbed by exactly one area per role.
- Stage C representative screens (4 Dec), both VERIFIED in the preview (stub backend) at 1440×900 and 375×812, no horizontal scroll:
  - ADMIN Command Centre `src/terminal/areas/admin/CommandCentre.tsx` (`/admin/operations`, opens on the matching tab from `/admin/system`, `/admin/observability`, `/admin/alerts`): tabs Overview (component status from `admin.operations.overview`, open alerts, backup/off-host/restore proof), Alerts (filter, sortable table, detail drawer with rule; Escape closes), Workers & queues (process heartbeats + queue depth from `admin.operations.workers`), Backups & recovery, Operational audit (event-type filter). Read-only; no figure computed in the browser.
  - TRADER Overview `src/terminal/areas/trader/TraderOverview.tsx` (`/`): same hooks and server figures as the classic Home; every metric names its source, missing values say "Not available" with the reason; links point at the trader's own areas (no admin-only links — fixes the classic "All opportunities/research" dead links for traders).
- Found + fixed during Stage C: the app CSP (`style-src` without `'unsafe-inline'`) silently drops every server-rendered `style={…}` attribute. The design system and terminal now use classes only (0 `[style]` attributes inside `.ds`, checked in the DOM). Rule for every rebuilt screen: no inline `style`.
- Phone layout fixes in the design system: stacked tables are blocks at ≤560 px (were 16 px wider than their panel); cells wrap; mode pill never wraps; metric captions wrap.
- 4 Dec 07:16 UTC: the CrowdSec ban had expired (4 h, ~05:10 UTC). CrowdSec is Hermes-owned (FC-X04); a read-only investigation confirmed the 9 triggering events were this audit's sub-agents. Personal IP addresses are kept out of this public repository; the evidence report is held privately.

- 4 Dec 2026: production evidence collected read-only on the VPS at 07:54 UTC (psql `count(*)`, container logs, status files, switch names; nothing written, restarted or deleted) and the audit reports finalised with it: BLOCKED production items replaced by VERIFIED / PARTIALLY VERIFIED / UNVERIFIED / BROKEN where the evidence answers; BLOCKED kept only where it still does not. New files added to `docs/final-audit/`: `GAP_REGISTER.md`, `OWNER_DECISIONS_REQUIRED.md`, `OLD_FRONTEND_RETIREMENT_PLAN.md`, `COMPLETE_PRODUCT_AUDIT.md`. Key production facts: 4 users, 0 decisions, paper_orders no rows returned, OWNER_ONLY feed scope active with an empty feed and failing owner-feed/RSS schedules (BROKEN), SMTP secrets empty, `LIVE_TRADING=false`, 0/15 AI routes on.
- Financial risk policy impact: NO CHANGE

## Execution checklist (authoritative, from 4 Dec 07:30 UTC "execution reset")
| # | Item | Status |
|---|---|---|
| 1 | Reconcile state (branch feat/final-audit-ui @518e6e2, clean; backup ref refs/backup/feat-final-audit-ui-pre-ip-redact-20261204; 12 report drafts; 2 of 14 areas built) | DONE |
| 2 | Redesign spec + build rules (`FRONTEND_REDESIGN_SPEC.md`) | DONE |
| 3 | Admin areas: Intelligence, Opportunities, Research (shared), Decisions, Traders, System, Integrations (shared), AI Agents | IN PROGRESS (parallel builders, one folder each under src/terminal/areas/) |
| 4 | Trader areas: Opportunities (signals), Decisions (approvals), Trading, Performance, Account & Risk | IN PROGRESS |
| 5 | Register screens role-aware; verify every route ADMIN + TRADER at 1440/768/375 | TODO |
| 6 | typecheck, lint, vitest, e2e, axe, responsive, regression | TODO |
| 7 | Financial safety verification (no risk/paper/live/broker change) | TODO |
| 8 | Storage measured Mac + VPS (read-only, 4 Dec 07:54–08:00 UTC) | DONE (evidence held privately; summarised in STORAGE report) |
| 9 | VPS production evidence (blocked earlier by the ban) collected in one read-only session 07:54 UTC | DONE; folded into reports 4 Dec |
| 10 | Finalise 20 reports + acceptance package | DONE except e2e run 2 results (all 20 reports + README index exist; TEST_AND_QUALITY_REPORT §5 and FINAL_ACCEPTANCE_REPORT criterion 6 PENDING) |

## Milestone log (4 Dec, after the execution reset)
- 08:05–08:30 UTC: 13 areas built by parallel builders (one folder each), every write via the classic hook and body (byte-identical tests for policy, approvals, reassign, auto-release, access codes, reconciliation). Capability records (area NOTES.md): 293 rows — 249 EQUIVALENT, 33 PARTIAL (mostly embedded classic charts/wizards and bar visuals the CSP blocks), 8 NOT CARRIED with reasons, 3 FIXED classic defects.
- Integration: `src/terminal/screens.tsx` role-aware map; path lists kept server-side (client-module values are references in RSC — found by the sweep: every page 500'd until fixed, commit b2fdd0c); `screens.test.ts` proves every route a role may view has a terminal screen.
- Route sweep (`frontend/scripts/terminal-sweep.mjs`): 47 routes × ADMIN/TRADER × 1440/768/375 = 282 visits. Final run: 0 failures, 0 page errors, 0 horizontal overflow, terminal frame on every route; axe clean apart from embedded classic components. Fixes from the sweep: contrast token, link underlines, aria-controls, SSR/CSR id drift, grid overflow (commit cbba3de).
- Unit tests: 132 files / 1083 tests before integration (all pass); terminal suites 14 files / 152 tests pass; eslint clean; tsc clean.
- In progress: Command Centre + Trader Overview equivalence pass; production build + full classic e2e regression.

## Milestone log (4 Dec, continued)
- FE gap reconciliation (24 rows): FIXED 16 (FE-01,02,03,04,05,06,07,08,09,10,12,15,18,19,22,24), PARTIAL 6 (FE-11,14,16,17,20,21 — reasons in GAP_REGISTER), OPEN 1 (FE-13 unused relayed routes: allowlist change is a BFF change, left for an owner/engineering decision), OWNER DECISION 1 (FE-23).
- Detail routes now terminal (commit 20c2104): /decisions/[id] (16 EQ, 2 PARTIAL, 2 FIXED), /opportunities/[id] (14/2/0/1), /research/[id] (17/1/1/1), /strategies/[id] (10/0/0/1). Paper order (market/limit/stop), approve/reject/cancel proven byte-identical to classic.
- Command Centre (10 tabs) and Trader Overview at classic equivalence (commit e237351).
- Design system: `.tw-ds` scope (collision with classic `.ds` fixed, 6ec5ed6), focus trap + focus return in dialogs, Home/End in tabs, stale data kept on a failed refresh.
- Classic e2e regression run 1 (build before 6ec5ed6): 1372/1376 passed; the 4 failures were the scope collision (fixed). Run 2 on a fresh build with all fixes + 26 new terminal specs: IN PROGRESS.
- VPS read-only evidence session 2 (09:33 UTC): ufw, Caddy TWINS block, container hardening, secret modes, grants, RLS gaps, Redis queues, Telegram/AI counts — folded into reports by the report pass (in progress).
- Next task: read e2e run 2; fix genuine failures (never weaken tests); re-run failing specs; finish TEST_AND_QUALITY_REPORT and FINAL_ACCEPTANCE_REPORT with the results; final screenshots (classic vs terminal) for the acceptance package.
- Report pass (4 Dec, after 09:33 UTC): the 09:33 evidence was folded into SECURITY, INFRASTRUCTURE, DATABASE, BACKEND_AND_API, TELEGRAM_AND_DATA_PIPELINE, AI_AGENT and INTEGRATION. Every item that was BLOCKED for lack of evidence is now answered:
  - ufw, public sockets, the Caddy block (`tls internal`, no client-IP header, which confirms SA-01), secret modes, docker hardening and network isolation;
  - per-role grants and per-user tables without RLS (only `budget_reconciliations`, `user_sessions`);
  - Redis queues (4 queues, 0 waiting/failed; `signal_queue` 137 completed);
  - worker/scheduler/capture/web env names (options-only gate OFF by default);
  - users 2 ADMIN + 2 TRADER.
- Still not read: CrowdSec, a restore drill, the three Telegram counts (T-11).
- Gap register recount: 143 unique gaps (P1 5, P2 23, P3 62, P4 53). D-03, D-17, B-14 and B-16 moved to confirmed controls; SA-19 (edge TLS) added; SA-18 (postgres container exception) recorded as accepted. BLOCKED now only AI-07 (by design) and ADM-07 (owner licence decision).
- ADMIN and TRADER audits gained "Terminal interface (4 Dec 2026)" sections; the screen inventory mapping reflects the renamed areas and the four terminal detail routes.
- New: EXECUTIVE_SUMMARY, TEST_AND_QUALITY_REPORT (run 2 placeholder), FINAL_ACCEPTANCE_REPORT (8 PASS, 3 PARTIAL, 1 PENDING), README index.
- Financial risk policy impact: NO CHANGE
