# TWINS screen verification matrix

Every screen of the frontend, checked on the final build of the v2 design system at six widths in both themes.

## How to read this

- **pass** in a width column means that, at that width, in BOTH the dark and the light theme, the page loaded, did not scroll sideways, raised no browser console error and had no axe violation (WCAG 2.0, 2.1 and 2.2, levels A and AA, including colour contrast).
- The checks ran in headless Chromium against the production build and the end-to-end stub backend. All data on these screens is synthetic and labelled FIXTURE.
- **Seen by eye** lists the screenshots that were also looked at during the work (theme and width). Some were viewed on a build one or two small stylesheet changes before the final one. The other views were checked by the automated rules only.
- The same accessibility and overflow rules also run inside the Playwright suite (`frontend/e2e/responsive-a11y.spec.ts`) for every row below.

## Totals

| Measure | Result |
|---|---|
| Page views checked | 576 (48 views × 6 widths × 2 themes) |
| Failed to load | 0 |
| Scroll sideways | 0 |
| Axe runs / with a violation | 576 / 0 |
| With a console error | 0 |

## Matrix

| Screen | Route | Signed in as | 1440 | 1280 | 1024 | 820 | 390 | 320 | Seen by eye |
|---|---|---|---|---|---|---|---|---|---|
| Sign in | `/login` | signed out | pass | pass | pass | pass | pass | pass | dark 1440 |
| Overview | `/` | trader | pass | pass | pass | pass | pass | pass | dark 1440, dark 390, light 820 |
| Approval Center | `/approvals` | trader | pass | pass | pass | pass | pass | pass | — |
| Opportunities | `/opportunities` | trader | pass | pass | pass | pass | pass | pass | — |
| Opportunity detail | `/opportunities/00000000-0000-4000-8000-000000000001` | trader | pass | pass | pass | pass | pass | pass | — |
| Research | `/research` | trader | pass | pass | pass | pass | pass | pass | — |
| Research workspace | `/research/00000000-0000-4000-8000-000000000005` | trader | pass | pass | pass | pass | pass | pass | — |
| Playbooks | `/strategies` | trader | pass | pass | pass | pass | pass | pass | — |
| Playbook detail | `/strategies/00000000-0000-4000-8000-000000000700` | trader | pass | pass | pass | pass | pass | pass | — |
| Market Intelligence | `/market` | trader | pass | pass | pass | pass | pass | pass | — |
| Data Providers | `/providers` | trader | pass | pass | pass | pass | pass | pass | — |
| Learning Insights | `/insights` | trader | pass | pass | pass | pass | pass | pass | — |
| Learning Insights: strategies | `/insights?section=strategies` | trader | pass | pass | pass | pass | pass | pass | — |
| Learning Insights: outcomes | `/insights?section=outcomes` | trader | pass | pass | pass | pass | pass | pass | — |
| Capital & Risk | `/capital-risk` | trader | pass | pass | pass | pass | pass | pass | — |
| Paper Trading (positions and orders) | `/paper` | trader | pass | pass | pass | pass | pass | pass | dark 390 |
| Portfolio | `/portfolio` | trader | pass | pass | pass | pass | pass | pass | — |
| Decision History | `/decisions` | trader | pass | pass | pass | pass | pass | pass | — |
| Decision detail | `/decisions/00000000-0000-4000-8000-000000000500` | trader | pass | pass | pass | pass | pass | pass | dark 1440 |
| Outcomes & Performance | `/performance` | trader | pass | pass | pass | pass | pass | pass | light 1440 |
| Outcomes & Performance: outcomes | `/performance?section=outcomes` | trader | pass | pass | pass | pass | pass | pass | — |
| Alerts | `/alerts` | trader | pass | pass | pass | pass | pass | pass | — |
| Account | `/account` | trader | pass | pass | pass | pass | pass | pass | — |
| Design gallery | `/design-system` | trader | pass | pass | pass | pass | pass | pass | — |
| Trader on an admin page (refused) | `/admin/users` | trader | pass | pass | pass | pass | pass | pass | — |
| Quant Lab | `/quant` | trader | pass | pass | pass | pass | pass | pass | dark 1440 |
| Telegram Intelligence | `/quant/signals` | trader | pass | pass | pass | pass | pass | pass | light 1440 |
| Historical Data Centre | `/quant/data` | trader | pass | pass | pass | pass | pass | pass | — |
| Strategy Validation | `/quant/validation` | trader | pass | pass | pass | pass | pass | pass | — |
| Opportunity Validation | `/quant/opportunities` | trader | pass | pass | pass | pass | pass | pass | — |
| Learning & Performance | `/quant/learning` | trader | pass | pass | pass | pass | pass | pass | — |
| Degradation Alerts | `/quant/alerts` | trader | pass | pass | pass | pass | pass | pass | — |
| Options Data Coverage | `/quant/options` | trader | pass | pass | pass | pass | pass | pass | — |
| Integration Hub (incl. Expert Centre, AI, Marketplace) | `/integrations` | trader | pass | pass | pass | pass | pass | pass | — |
| Platform overview | `/admin/system` | administrator | pass | pass | pass | pass | pass | pass | dark 1440 |
| Users & Access | `/admin/users` | administrator | pass | pass | pass | pass | pass | pass | — |
| Alerts & Notifications | `/admin/alerts` | administrator | pass | pass | pass | pass | pass | pass | — |
| Operations Centre | `/admin/operations` | administrator | pass | pass | pass | pass | pass | pass | — |
| Workers & Queues | `/admin/observability` | administrator | pass | pass | pass | pass | pass | pass | — |
| Audit Trail | `/admin/audit` | administrator | pass | pass | pass | pass | pass | pass | — |
| Data Sources | `/admin/data-sources` | administrator | pass | pass | pass | pass | pass | pass | — |
| News Source Approvals | `/admin/news-approvals` | administrator | pass | pass | pass | pass | pass | pass | — |
| AI Governance | `/admin/ai` | administrator | pass | pass | pass | pass | pass | pass | — |
| Integration Experts | `/admin/experts` | administrator | pass | pass | pass | pass | pass | pass | — |
| Marketplace Review | `/admin/marketplace` | administrator | pass | pass | pass | pass | pass | pass | — |
| Platform Datasets | `/admin/datasets` | administrator | pass | pass | pass | pass | pass | pass | — |
| Playbooks (administrator) | `/strategies` | administrator | pass | pass | pass | pass | pass | pass | — |
| Administrator on a trader page (refused) | `/approvals` | administrator | pass | pass | pass | pass | pass | pass | — |

## Role separation

| Check | Result |
|---|---|
| A trader opening an administrator page | "Not available to you" |
| An administrator opening a trader page | "Not available to administrators" |
