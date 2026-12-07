# TWINS interface rebuild from scratch (owner decision, 5 Dec 2026)

**Owner's instruction:** delete every interface version (the classic interface and v0 to v8) and rebuild the whole interface from scratch: "best premium + minimal + advanced", every screen complete and neat. The owner chose **no restore point**, and that the new interface **fully replaces** the classic one. The live site changes only when the owner approves a deploy.

**Deleted (5 Dec):**
- `frontend/src/components`, `src/terminal`, `src/ds`, `src/ui`, and the old styles;
- every page under `src/app` except `src/app/api`, plus `src/lib/uiMode.ts` and `/ui-mode`;
- all screen-level browser specs (only `security.spec.ts` and `routeAccess.spec.ts` are kept);
- the design concepts and screenshots under `docs/final-audit`.

**Kept (not interface):**
- `src/app/api/**` (auth and relay route handlers), `src/bff`, `src/api` (hooks), `src/lib`, `src/nav/registry.ts` (permissions), `src/state`, `middleware.ts`;
- the stub backend and the fixtures;
- the server-side fixes and `GET /analytics/daily-pnl`.

The content of each screen is defined by `UX_STUDY_V8.md` (an analysis, not a design), `FRONTEND_SCREEN_INVENTORY.md` and the hooks.

## Design direction: "premium, minimal, advanced"

- **Premium:**
  - Geist type with tight headings and tabular figures;
  - calm neutral surfaces, white on a near-white page (light) or near-black (dark);
  - one confident accent (blue) and soft depth;
  - generous but disciplined spacing;
  - small, meaningful motion.
- **Minimal:**
  - one job per page, one primary action;
  - lists open into detail pages;
  - no decoration that carries no information;
  - colour only for meaning (blue action, green profit / approve, red loss / reject, amber waiting).
- **Advanced:**
  - a ⌘K command palette (jump to any page, search signals, traders and candidates);
  - keyboard navigation;
  - sortable dense tables;
  - live freshness;
  - the P&L calendar;
  - every number traceable to the server.

## Architecture (new)

```
src/design/      tokens.css, base.css, components.css, ui.tsx (primitives), icons
src/shell/       Providers, AppShell (sidebar, top bar, mobile bar), CommandPalette, nav (information architecture), theme
src/screens/     auth/*, trader/*, admin/*, shared/* (detail pages)
src/app/         layout.tsx; (auth) pages; (app)/layout.tsx (session gate + shell); (app)/[[...slug]]/page.tsx (path → screen); detail routes
```

## Route map (every registered path; permissions unchanged, checked by `canView` / `canViewDetail` before rendering)

| Destination | Role | Paths it serves | Status |
|---|---|---|---|
| Today | TRADER | `/` | built |
| Signals | TRADER | `/signals`, `/approvals`, `/decisions`, `/decisions/[id]` | built |
| Trades | TRADER | `/paper`, `/portfolio` | built |
| Results | TRADER | `/performance`, `/what-if`, `/insights`, `/learn` | built |
| Account | TRADER | `/capital-risk`, `/brokers`, `/settings`, `/account`, `/alerts` (7 Dec 2026: `/integrations` is the administrator's; a trader who opens it is sent to `/brokers`) | built |
| Dashboard | ADMIN | `/admin/operations`, `/admin/system`, `/admin/observability`, `/admin/alerts`, `/alerts` | built |
| Review | ADMIN | `/opportunities`, `/opportunities/[id]` | built |
| Traders | ADMIN | `/admin/traders`, `/admin/users` | built |
| Rules | ADMIN | `/strategies`, `/strategies/[id]`, `/admin/distribution`, `/admin/emergency-policy`, `/admin/management-policy` | built |
| Connections | ADMIN | `/integrations`, `/providers`, `/admin/data-sources`, `/admin/news-approvals`, `/admin/experts`, `/admin/marketplace`, `/admin/datasets`, `/quant/options`, `/quant/data` | built |
| Market intelligence | ADMIN | `/market`, `/channels`, `/quant/signals`, `/quant/knowledge`, `/admin/message-labels` | built |
| Research | ADMIN | `/research`, `/research/[id]`, `/quant`, `/quant/validation`, `/quant/opportunities`, `/quant/learning`, `/quant/alerts`, `/insights` | built |
| AI agents | ADMIN | `/admin/ai` | built |
| System | ADMIN | `/admin/audit`, `/settings`, `/account` | built |
| Auth | all | `/login`, `/register`, `/forgot-password`, `/reset-password`, `/setup`, `/invite`, `/provider-return` | built |

## Rules kept from the safety baseline (non-negotiable)

- **Writes:** every write is an existing hook with its server checks.
  - Approve and reject use the inbox fingerprint path where an inbox item exists, otherwise the decision path.
  - The paper order is a separate step.
  - Nothing is summed in the browser.
- **Honest states:** a read that failed says so and is never shown as 0 or "nothing".
- **Labelling:** test (FIXTURE) data is labelled; paper only; live stays locked.
- **Platform rules:**
  - a strict CSP: no inline style attributes, no remote fonts or scripts;
  - WCAG 2.2 AA in light and dark;
  - no sideways scroll at 375, 768 or 1440;
  - the access table (`e2e/fixtures/routeAccess.json`) is honoured;
  - a refused route shows the heading "Not available to you" or "Not available to administrators".
- **Sign-in labels** stay "Admin ID", "Trader ID", "Access Code", "Email", "Password" and the button "Sign in" (the security and access specs rely on them).
