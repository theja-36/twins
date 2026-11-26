# UI / UX and design-system audit

## 1. Inventory

* Next.js 15.5 standalone app, React 19, TanStack Query 5, zod 4. 27 registered screens (`frontend/src/nav/registry.ts`): 16 trader, 10 admin, plus Account; role-aware navigation (admins never see private trader screens and get "Not available to administrators").
* 11 component areas (admin, alerts, control, decisions, desk, insights, integrations, performance, providers, research, strategies); 9 UI primitives (`ui/*`: buttons, fields, panels, banners, dialog, tables, badges, toast, icons, state regions).
* Design tokens: `styles/desk.css` (219 lines, 23 tokens, light/dark via `prefers-color-scheme` and `data-theme`, admin accent variant, reduced-motion respected).
* Evidence: 498 Playwright tests (stub backend, production build) including axe (WCAG 2A/2AA/2.1A/2.1AA) on 35 screen×viewport combinations and horizontal-overflow checks; 447 unit tests; Stage 10.10 real-stack walkthrough with screenshots (desktop and 390 px phone).

## 2. What works well

* **Honesty by construction.** Every data region has loading/empty/error/unavailable states (`DataRegion`), provenance badges (FIXTURE, SIMULATED, PAPER), and "NOT AVAILABLE" panels that say why a capability is absent instead of showing inert controls. 17 components carry such panels.
* **Failure guidance.** Stage 10.9's failure guide tells the user whether a failure is temporary, blocked or held for review, whether retry is safe and whether an administrator must act.
* **Security UX.** Confirmations for every irreversible action; no success shown before the backend confirms (D-05 fixed the one async case); CSRF and origin checks are invisible to the user.
* **Accessibility.** Labelled controls, dialogs with names, tables with captions, axe clean across themes and viewports.

## 3. Findings

| ID | Severity | Finding | Evidence | Recommendation |
|---|---|---|---|---|
| UX-01 | P2 | **Incompleteness is visible**: 17 components show NOT AVAILABLE / planned panels (capital & risk writes, targets editing, exit-order cancellation, live drawdown, queue depth on some admin views). Honest, but the product surface is thinner than the screen count suggests. | grep counts per component | Keep the panels; publish a user-facing "what works today" page from the same registry so expectations match. |
| UX-02 | P2 | **No paging or totals** on positions, orders and several lists: "up to 200 rows, older rows not reachable". | `PaperTradingScreen` copy; API returns capped lists | Cursor paging on the hot lists (positions, orders, fills, events, jobs) in API + relay + table. |
| UX-03 | P3 | **Two approval surfaces** (Telegram bot cards for legacy claims; web Approval Center for decisions) with different vocabularies. | services/approval-bot vs `ApprovalCenterScreen` | Resolve with ARCH-01; until then label the bot flow as "legacy claim review" in admin docs. |
| UX-04 | P3 | **Account filtering done in the browser** ("the API cannot filter by account, so paper account is narrowed in the browser"). | screen copy | Add `accountId` filters to the execution list routes. |
| UX-05 | P3 | **Documentation drift**: the implementation tracker lists all 30 UI requirements as NOT_STARTED. | `IMPLEMENTATION_TRACKER.md` | Regenerate from the registry and the Playwright evidence. |
| UX-06 | P3 | **Long-line components** (293 lines > 300 chars in `frontend/src`) hinder review of JSX. | counts | Formatting commit after merge (ARCH-03). |
| UX-07 | P3 | Phone layout verified for overflow and axe, but **no touch-target or density review** was done; dense tables rely on `hideOnMobile`. | spec coverage | Manual review of the five densest screens on a device; consider card layouts under 480 px. |
| UX-08 | P3 | Dark-mode contrast is axe-clean; **colour is not the only signal** in badges (text labels present) — confirmed, keep. | `badges.tsx` | — |

## 4. Design-system health

* Tokens are defined once on `:root`, redefined for dark and for the admin role; components use tokens (no literal one-theme colours found in a spot check of `ui/*`).
* Primitive coverage is adequate for the current screens; missing primitives for future work: pagination control, chart container (dataviz is tabular today), skeleton variants for cards.
* Recommendation: extract the token file and primitives into a documented catalogue page (the design gallery flag `TWINS_ENABLE_DESIGN_GALLERY` exists for e2e) and add visual regression snapshots for the primitives only.

## 5. Features that should remain unchanged

Role separation UX, provenance badges, DataRegion states, confirmation dialogs, the failure guide, the honest NOT AVAILABLE panels, the admin accent variant.
