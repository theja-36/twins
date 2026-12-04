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
