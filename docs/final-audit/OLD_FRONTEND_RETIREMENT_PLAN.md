# TWINS classic frontend retirement plan (4 Dec 2026)

This is a plan only. Nothing of the classic interface has been removed, and nothing will be removed without the owner's explicit approval of each stage (decision OD-11 in `OWNER_DECISIONS_REQUIRED.md`).

Financial risk policy impact: NO CHANGE. Both interfaces read and write only through the same BFF routes and hooks. No stage changes any risk, execution, paper or live behaviour.

## 1. How the two interfaces coexist today

- **Same back end:** the classic interface and the new terminal interface use the same server-verified session, the same BFF (`frontend/src/bff/`), the same allowlist and the same permission checks (`canView` in `frontend/src/nav/registry.ts`). Switching interface grants nothing.
- **Per-browser choice:** the cookie `twins_ui` holds `terminal` or `classic` (`frontend/src/lib/uiMode.ts`). It is set by `GET /ui-mode?to=terminal|classic&back=…` (`frontend/src/app/ui-mode/route.ts`). Any other value falls back to the deployment default.
- **Deployment default:** `TWINS_UI_DEFAULT=terminal` makes the terminal the default. Unset, or any other value, means classic. Today it is **unset: classic is the default.**
- **Routing:** `frontend/src/app/(shell)/[[...slug]]/page.tsx` checks `canView` and then, in terminal mode, renders `terminalScreen(path)` from `frontend/src/terminal/screens.tsx`. A path the terminal does not map yet renders its classic screen inside the terminal frame, so no route is ever lost.
- **One-click return:** the terminal top bar has a "Classic interface" link.

## 2. Stages

Each stage needs its gates (section 4) to pass and a separate owner yes. Moving back a stage is always allowed without approval.

| Stage | What changes | Who sees the terminal | Classic state | Entry gates | Exit condition |
|---|---|---|---|---|---|
| 0. Build (now) | Terminal areas built on `feat/final-audit-ui`; not deployed | Nobody in production; preview only (stub backend) | Default, unchanged | — | All 14 areas built and registered |
| 1. Review | Owner reviews the terminal in the preview, as ADMIN and as TRADER, at 1440, 768 and 375 px | Owner (preview) | Default, unchanged | G1, G2 | Owner sign-off on the review |
| 2. Opt-in | Deploy with `TWINS_UI_DEFAULT` unset. Users opt in through `/ui-mode?to=terminal` | Users who opt in | Default | G1–G4, deploy approval | 2 weeks with no P1/P2 terminal defect |
| 3. Default terminal | Set `TWINS_UI_DEFAULT=terminal`. The classic link stays | Everyone, unless they choose classic | Opt-out fallback | G1–G5 | N weeks (proposed 4) with no rollback and no P1/P2 defect |
| 4. Classic read-only fallback | Classic stays reachable but is frozen: no new features or copy fixes; a banner says it will be removed on a date | Everyone | Frozen fallback | G5, G6 | Removal date reached with no rollback during stage 4 |
| 5. Removal | Classic screens and styles deleted in one reviewed commit; `twins_ui` handling simplified | Everyone | Gone (recoverable from git and the previous release image) | G6, G7, owner yes | — |

## 3. Rollback procedure

| From stage | Rollback | Time | Approval |
|---|---|---|---|
| 2 (opt-in) | User clicks "Classic interface" (cookie `twins_ui=classic`) | Instant, per browser | None |
| 3 (default terminal) | Unset `TWINS_UI_DEFAULT` in the deployment environment and restart `twins-web` only. Users who chose terminal by cookie can still switch back themselves | Minutes | Owner informed; no deploy needed |
| 4 (read-only) | As stage 3. Lift the freeze if classic must become the default again | Minutes | Owner informed |
| 5 (removed) | Redeploy the previous release image (kept for rollback, see INF-R8), or revert the removal commit and redeploy | One deploy | Owner yes (deploy) |

Rule: the release image that still contains the classic interface must be kept as the rollback target until at least 4 weeks after stage 5.

## 4. Gates

| Gate | Requirement | Evidence |
|---|---|---|
| G1 Tests | `typecheck`, `lint`, `vitest` (frontend), the e2e suites and axe all pass on the terminal; no inline `style` attributes (the CSP drops them) | `TEST_AND_QUALITY_REPORT.md` |
| G2 Coverage | Every former route opens an area or tab for every role allowed to see it; ADMIN and TRADER checked at 1440/768/375 px; no horizontal scroll | Preview verification log |
| G3 Financial safety | No change to risk, paper, live or broker behaviour; the same BFF write ids as classic, with no new write | Diff of `bff/allowlist.ts` and the write-route ids; risk test suite |
| G4 Deploy gate | Normal deployment gates plus the owner's final yes (owner rule of 2 Dec) | Deployment gate report |
| G5 Usage | No open P1/P2 terminal defect; the owner has used the terminal for daily work | Gap register; owner confirmation |
| G6 Owner sign-off | Written owner approval of the stage, with the removal date | Session record |
| G7 Removal review | Removal commit reviewed; e2e suites updated; rollback image tag recorded | PR review; release notes |

## 5. What would eventually be removed (stage 5 only, after approval)

Candidates. The exact list must be produced from an import scan at stage 5, because terminal areas may still reuse some classic components or hooks.

- Classic screen components under `frontend/src/components/` (folders such as `admin/`, `alerts/`, `control/`, `decisions/`, `desk/`, `insights/`, `integrations/`, `learn/`, `ops/`, `performance/`, `providers/`, `quant/`, `research/`, `settings/`, `signals/`, `strategies/`, plus `Shell.tsx`, `ShellNav`, `ScreenFoundation.tsx`, `DesignGallery.tsx`) once no terminal area imports them.
- Classic UI kit files under `frontend/src/ui/` that only classic screens import (for example `art.tsx`, `artLibrary.tsx`, `reference.tsx`, `workstation.tsx`, `trading.tsx`, `motion.tsx`).
- Classic style layers `frontend/src/styles/desk.css`, `v7.css`, `v8.css`, `v9.css`, `v10.css` and the parts of `theme.css` and `globals.css` that only they use.
- The design gallery route `frontend/src/app/(shell)/design-system/`.
- The classic branch of the routing in `frontend/src/app/(shell)/[[...slug]]/page.tsx`, and the "unmapped path renders classic" fallback in `frontend/src/terminal/screens.tsx`.
- Classic-only unit tests and e2e specs, replaced by terminal equivalents first.

**Never removed by this plan:** the BFF (`frontend/src/bff/`), the API hooks (`frontend/src/api/`), `frontend/src/nav/registry.ts` (permissions), auth pages (`login`, `register`, `forgot-password`, `reset-password`, `invite`, `setup`, `provider-return`) unless they are rebuilt first, `frontend/src/middleware.ts`, and any backend code.

After removal, `twins_ui` and `TWINS_UI_DEFAULT` can be kept as harmless no-ops for one release, then deleted.

## 6. Open items before stage 1

Status on 4 Dec 2026 (branch `feat/final-audit-ui` at `20c2104`):
- Stage 0 exit condition met: the 14 areas are built and registered role-aware, and the four detail routes render terminal pages (`IMPLEMENTATION_PROGRESS.md`, `FRONTEND_SCREEN_INVENTORY.md`).
- G1 Tests: typecheck, lint and vitest clean; route sweep 0 failures; classic e2e run 1 1372/1376 with the 4 failures fixed (6ec5ed6). **E2E run 2 (fresh build with all fixes + terminal specs) is PENDING** (`TEST_AND_QUALITY_REPORT.md`).
- G2 Coverage: 47 routes × ADMIN/TRADER × 1440/768/375 px swept by `frontend/scripts/terminal-sweep.mjs` (stub backend), 0 horizontal overflow. Owner review in the preview not yet done.
- G3 Financial safety: no backend, API, BFF handler, allowlist, hook or registry change on the branch against the deployed base `2cde28e` (`TEST_AND_QUALITY_REPORT.md` §6).
- Frontend gaps still PARTIAL (terminal): FE-11, FE-14, FE-16, FE-17, FE-20, FE-21; FE-13 OPEN; FE-23 OWNER DECISION. ADM-09/10/14/19 and TRD-01/02/06/09/11 are still listed IN PROGRESS in `GAP_REGISTER.md` (not re-checked).
- The classic interface's contradictory copy (FE-01 to FE-03, FE-06 to FE-10) remains in classic during stages 2–3. Correcting it there is optional and needs the owner's yes, because stage 4 freezes classic.
