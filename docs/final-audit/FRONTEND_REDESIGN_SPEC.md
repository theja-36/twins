# TWINS — Frontend redesign specification (terminal interface)

Financial risk policy impact: NO CHANGE. Pages read and write only through the existing BFF routes and hooks (`frontend/src/api/*Hooks.ts`). No new backend endpoint, no new write, no change to any risk, execution, paper or live behaviour.

## 1. Coexistence and rollback
- The new interface ("terminal") and the classic interface use the same session, BFF, permissions and data.
- A browser selects the interface with the cookie `twins_ui` (`terminal` | `classic`), switched at `GET /ui-mode?to=…&back=…`. The deployment default is `TWINS_UI_DEFAULT`; unset means classic.
- Rollback is one click (the "Classic interface" link in the top bar) or unsetting the default. Nothing of the classic frontend is deleted.
- Routing: `src/app/(shell)/[[...slug]]/page.tsx` checks `canView`, then, in terminal mode, renders `terminalScreen(path)` from `src/terminal/screens.tsx`. A path not mapped there renders its classic screen inside the terminal frame.

## 2. Visual system
- Light theme. Tokens are in `src/ds/tokens.css`, scoped to `.tw-ds` (renamed from `.ds`, which collided with a classic class):
  - background `#FFFFFF`, subtle background `#F8FAFC`;
  - accent `#2563EB`, text `#111827`, secondary text `#64748B`, borders `#E5E7EB`;
  - Geist and Geist Mono; a 4 px spacing scale.
- Components are in `src/ds/components.tsx` and `src/ds/components.css`.
- **The CSP forbids inline `style` attributes.** No `style={…}` anywhere in terminal code; use classes only.
- Layout: a 232 px sidebar, a 48 px top bar, content up to 1440 px wide. At 860 px the sidebar becomes a drawer; at 560 px tables stack into records.

## 3. Information architecture (final)
Each area is one navigation item. Former screens become **tabs** inside an area, and visiting a former path opens the area on its tab. Permissions are exactly those of `src/nav/registry.ts`: every area and every tab is filtered with `canView`.

### Admin
| Group | Area | Path | Tabs (absorbed former routes) |
|---|---|---|---|
| Operate | Command Centre | /admin/operations | Overview (/admin/system), Alerts (/admin/alerts, /alerts), Services, Workers & queues (/admin/observability), Scheduler, Integrations, Telegram capture, AI & Apify spend, Canary & backups, Operational audit — **BUILT** |
| Operate | Intelligence | /market | Market (/market), Telegram channels (/channels), Signal intelligence (/quant/signals), Historical signals (/quant/knowledge), Message labels (/admin/message-labels) |
| Operate | Opportunities | /opportunities | Candidates, detail drawer, scan now, admin ideas, review queue |
| Operate | Research | /research | Research packages (/research), Quant lab (/quant), Validation [Strategy validation (/quant/validation), Opportunity validation (/quant/opportunities)], Learning [Paper results against validation (/quant/learning), Degradation alerts (/quant/alerts)], Insights (/insights) |
| Operate | Playbooks & policy | /strategies | Playbooks (/strategies), Distribution (/admin/distribution), Emergency policy (/admin/emergency-policy), Management policy (/admin/management-policy) |
| Manage | Traders | /admin/traders | Traders (/admin/traders), Users & access (/admin/users) |
| Manage | Integrations | /integrations | Hub (/integrations), Provider status (/providers), Ingest freshness (/admin/data-sources), News approvals (/admin/news-approvals), Experts (/admin/experts), Marketplace (/admin/marketplace), Shared datasets (/admin/datasets), Options coverage (/quant/options), Historical imports (/quant/data) |
| Manage | AI Agents | /admin/ai | Agents, Models & providers, Budget, Spend & monitoring |
| Manage | System & Audit | /admin/audit | Audit trail (/admin/audit), Settings (/settings), Account (/account) |

### Trader
| Group | Area | Path | Tabs |
|---|---|---|---|
| Trade | Overview | / | **BUILT** |
| Trade | Signals | /signals | Signals sent to me, detail drawer, approval inbox |
| Trade | Decisions | /approvals | Waiting (/approvals), History (/decisions) |
| Trade | Trading | /paper | Orders & fills (/paper), Portfolio (/portfolio) |
| Trade | Performance | /performance | Results (/performance), What if (/what-if), Insights (/insights), Learn (/learn) |
| Research | Research | /quant | The same research area as the admin, filtered by permission |
| Account | Account & Risk | /capital-risk | Capital & risk (/capital-risk), Settings (/settings), Account (/account), Integrations (/integrations), Alerts (/alerts) |

Detail routes `/decisions/[id]`, `/opportunities/[id]`, `/research/[id]` and `/strategies/[id]` render terminal pages (`src/terminal/areas/detail/`, `detail2/`) when the browser uses the terminal, after the unchanged server checks.

Shared paths (/quant…, /insights, /integrations, /settings, /account, /alerts) are role-aware: the same path opens the admin area for an ADMIN and the trader area for a TRADER (`screens.tsx` resolves by role).

## 4. Build rules (every area)
1. **Equivalence.** Read the classic screen(s) the area replaces, and their tests, before writing. Every capability the classic screen offers (every read, filter, write, confirmation and empty/error message that matters) must exist in the new area, using **the same hooks and mutations**. Never call `fetch` directly, never add an endpoint, never change a request body. If an equivalent cannot be built safely (a very complex editor or chart), embed the classic component inside a `Panel` as a documented interim and record it in the area's `NOTES.md` as PARTIAL.
2. **Real data only.**
   - Every figure comes from a hook.
   - `Metric` requires `source`; a missing value shows "Not available" with the reason.
   - No placeholder numbers, decorative charts or fixture text in production code.
   - `dataSource === "FIXTURE"` data is labelled "Contains test data".
3. **States.** Wrap each query in `Async` (loading, error with retry, 403 → permission, empty → `EmptyState`). Show freshness with `Freshness` where the data has a timestamp.
4. **Writes.**
   - Use `Button` and `ConfirmDialog` for anything irreversible.
   - Disable the control while it is pending; show the server's error text on failure.
   - Keep the classic confirmation wording for safety-relevant actions (risk, policy, approvals, access codes).
5. **Financial safety.**
   - Nothing may enable live trading, broker order placement or an auto-execution change that the classic screen did not already expose under the same permission.
   - Paper mode is always labelled.
6. **Accessibility.**
   - Every control has a label.
   - Tabs use `Tabs`/`TabPanel`.
   - Tables have a caption.
   - Colour is never the only signal (use a badge with text).
7. **Responsive.** Use `Grid`, `Panel` and `DataTable` (they stack); check at 375 px that nothing overflows.
8. **Files.**
   - Each area lives in `src/terminal/areas/<area>/`.
   - It exports one component `<Area>({ user, path })` that picks its tab from `path`, plus `export const PATHS: string[]` (the paths it serves).
   - Local helpers stay inside the area folder. Shared `src/ds/*` and `src/terminal/*` files are changed only by the integrator.
   - Pure helpers from classic code (`@/lib/format`, `@/components/desk/parts`, `*Types.ts`) may be imported. Classic visual components (`@/ui/*`) only as a documented interim.
9. **Verification per area.**
   - `npx tsc --noEmit -p .` passes with no errors in the area.
   - `npx eslint src/terminal/areas/<area>` is clean.
   - A vitest file `src/terminal/areas/<area>/<Area>.test.tsx` renders the area with mocked hooks and checks: tabs from paths, an empty state, an error state, and one primary interaction (vitest `vi.mock` of the hook modules, as the classic `*.test.tsx` files do).

## 5. Integrator duties
Register areas in `src/terminal/screens.tsx` (role-aware). Verify every route in the preview as ADMIN and as TRADER at 1440, 768 and 375 px. Run typecheck, lint, vitest, the e2e suites, and axe. Record the results in `TEST_AND_QUALITY_REPORT.md`.

## 6. Naming and consolidation decisions (4 Dec, FE-16/FE-19)
- Trader "Opportunities" is named **Signals**; admin "Decisions" is **Playbooks & policy** (no area name means different screens for the two roles).
- Integrations data tabs: Provider status, Ingest freshness, Shared datasets, Historical imports.
- Research merges the quant pairs into **Validation** (strategy + opportunity) and **Learning** (results vs validation + degradation alerts); former URLs open the matching inner view.
