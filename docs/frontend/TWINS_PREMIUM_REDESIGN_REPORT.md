# TWINS premium frontend redesign (design system v3, "Ledger")

Date: 2026-11-17 and 18 (UTC). Branch `feat/master-build`, HEAD `ef028ec`. Frontend only. Nothing was committed, pushed or deployed. On the owner's authorisation, `localhost:3300` was updated to this design at 2026-11-17 23:28 UTC (see the last section).

The token, component and motion reference is [TWINS_DESIGN_SYSTEM.md](TWINS_DESIGN_SYSTEM.md). The audit, the five-line direction and the order of the passes follow [unslop](https://github.com/heydamir/unslop) by Damir Sokolovsky ([@heydamir](https://x.com/heydamir)), licensed CC BY 4.0.

## Outcome

Every screen moved from v2 ("Terminal": near-black surfaces, an orange accent with glows and gradients, uppercase mono labels) to v3: quiet neutral surfaces in both themes, one TWINS blue for the primary action, the selection and the one figure that needs action, Inter with tabular figures, and neutral workflow tags so that colour never suggests a trade is approved, safe or profitable. The administrator console is marked by a darker sidebar and its own label. Money and prices show two decimals with the exact source value kept on the element.

The change lives in one stylesheet and the shared components, so all 60 pages in the accessibility page list changed together, with a handful of screen-level fixes.

## Audit findings and what changed

| Finding (v2) | Where | v3 |
|---|---|---|
| Radial orange wash and grid lines behind every page header and the sign-in page | `.pagehead::before`, `.login::before` | Removed; plain page |
| Glowing gradient line on the sign-in card; gradient brand tile with a glow | `.login .panel::before`, `.brand i` | Removed; flat blue mark and wordmark |
| Gradient primary buttons with coloured glow shadows | `.btn.primary` | Flat blue fill, a darker blue on hover, press scales to 0.98 |
| Glows on the active nav marker, hot stats and range marks | several | Removed; a 2px blue marker, accent on the key figure |
| Accent everywhere (section numbers, eyebrows, links, nav, count pills) | several | Accent only for the primary action, selection, links and the one key figure |
| Nine hue families including violet, bronze and magenta workflow colours | tokens | Neutral workflow tags; green and red for results and checks; amber caution; red critical |
| Uppercase, tracked mono labels on eyebrows, stats, every table header, tags | `.up`, `.stat .lbl`, `th`, `.badge` | Sentence case in Inter; mono only for identifiers and provenance tags |
| Three typefaces, weights to 700 | layout | Inter (400, 500, 600) and JetBrains Mono |
| Numbered accent chips on every panel | `.phead h2::before` | Removed |
| Figures in mixed formats (`2250.00000000` beside `100.50`) | trading tables | Two-decimal money and prices, exact quantities, exact value as the title |
| Empty band beside "Needs your decision" on Overview | Overview | Equal columns |
| Pulsing safety dot (not a live signal) | `.safety .dot` | Static |
| Blurred top bar and phone bar | `.top`, `.mobnav` | Solid surfaces |

Found and fixed during verification: a filled blue "Approve for paper" button in every queue row (it visually pushed approval; now neutral, with the confirmation dialog's button as the single primary action), the same pattern for "Manage" on Paper trading and "Install" on modules, "not connected" drawn in the provenance style, chart tooltips widening a 320px page while hidden, tags that broke mid-word on phones, and four contrast failures (critical tag on an unread alert row in dark, green and amber tags on hovered and selected rows in light).

## Screen inventory and coverage

All 60 entries of the accessibility page list: the 36 navigable screens of both roles, the four detail routes with their edge cases, the Integration Hub's views, sign-in, the blocked pages and the design gallery. Each was captured from the final build in dark and light at 1440px and dark at 390px, and checked by axe at six widths in both themes.

Before: the v2 design captures in [premium-ui/after/](premium-ui/after/) (17 pages) and the Integration Hub in [../integrations/hub-screens-simple/](../integrations/hub-screens-simple/). After: [premium-ui-v3/](premium-ui-v3/) (180 images).

| Route | Page | Role | Before (v2) | After (v3) |
|---|---|---|---|---|
| `/login` | sign-in | Signed out | [dark](premium-ui/after/sign-in.dark.1440.jpg) · [light](premium-ui/after/sign-in.light.1440.jpg) | [dark](premium-ui-v3/sign-in.dark.1440.jpg) · [light](premium-ui-v3/sign-in.light.1440.jpg) · [phone](premium-ui-v3/sign-in.dark.390.jpg) |
| `/` | trader-overview | Trader | [dark](premium-ui/after/overview.dark.1440.jpg) · [light](premium-ui/after/overview.light.1440.jpg) | [dark](premium-ui-v3/trader-overview.dark.1440.jpg) · [light](premium-ui-v3/trader-overview.light.1440.jpg) · [phone](premium-ui-v3/trader-overview.dark.390.jpg) |
| `/opportunities` | trader-opportunities | Trader | [dark](premium-ui/after/opportunities.dark.1440.jpg) · [light](premium-ui/after/opportunities.light.1440.jpg) | [dark](premium-ui-v3/trader-opportunities.dark.1440.jpg) · [light](premium-ui-v3/trader-opportunities.light.1440.jpg) · [phone](premium-ui-v3/trader-opportunities.dark.390.jpg) |
| `/opportunities/00000000-0000-4000-8000-000000000001` | trader-opportunity | Trader | not captured in v2 | [dark](premium-ui-v3/trader-opportunity.dark.1440.jpg) · [light](premium-ui-v3/trader-opportunity.light.1440.jpg) · [phone](premium-ui-v3/trader-opportunity.dark.390.jpg) |
| `/market` | trader-market | Trader | not captured in v2 | [dark](premium-ui-v3/trader-market.dark.1440.jpg) · [light](premium-ui-v3/trader-market.light.1440.jpg) · [phone](premium-ui-v3/trader-market.dark.390.jpg) |
| `/research` | trader-research | Trader | not captured in v2 | [dark](premium-ui-v3/trader-research.dark.1440.jpg) · [light](premium-ui-v3/trader-research.light.1440.jpg) · [phone](premium-ui-v3/trader-research.dark.390.jpg) |
| `/decisions` | trader-decisions | Trader | not captured in v2 | [dark](premium-ui-v3/trader-decisions.dark.1440.jpg) · [light](premium-ui-v3/trader-decisions.light.1440.jpg) · [phone](premium-ui-v3/trader-decisions.dark.390.jpg) |
| `/decisions/00000000-0000-4000-8000-000000000500` | trader-decision | Trader | [dark](premium-ui/after/decision-detail.dark.1440.jpg) · [light](premium-ui/after/decision-detail.light.1440.jpg) | [dark](premium-ui-v3/trader-decision.dark.1440.jpg) · [light](premium-ui-v3/trader-decision.light.1440.jpg) · [phone](premium-ui-v3/trader-decision.dark.390.jpg) |
| `/decisions/00000000-0000-4000-8000-000000000501` | trader-decision-minimal | Trader | not captured in v2 | [dark](premium-ui-v3/trader-decision-minimal.dark.1440.jpg) · [light](premium-ui-v3/trader-decision-minimal.light.1440.jpg) · [phone](premium-ui-v3/trader-decision-minimal.dark.390.jpg) |
| `/decisions/00000000-0000-4000-8000-000000000504` | trader-decision-hostile | Trader | not captured in v2 | [dark](premium-ui-v3/trader-decision-hostile.dark.1440.jpg) · [light](premium-ui-v3/trader-decision-hostile.light.1440.jpg) · [phone](premium-ui-v3/trader-decision-hostile.dark.390.jpg) |
| `/strategies` | trader-playbooks | Trader | not captured in v2 | [dark](premium-ui-v3/trader-playbooks.dark.1440.jpg) · [light](premium-ui-v3/trader-playbooks.light.1440.jpg) · [phone](premium-ui-v3/trader-playbooks.dark.390.jpg) |
| `/strategies/00000000-0000-4000-8000-000000000700` | trader-playbook | Trader | not captured in v2 | [dark](premium-ui-v3/trader-playbook.dark.1440.jpg) · [light](premium-ui-v3/trader-playbook.light.1440.jpg) · [phone](premium-ui-v3/trader-playbook.dark.390.jpg) |
| `/strategies` | admin-playbooks | Admin | not captured in v2 | [dark](premium-ui-v3/admin-playbooks.dark.1440.jpg) · [light](premium-ui-v3/admin-playbooks.light.1440.jpg) · [phone](premium-ui-v3/admin-playbooks.dark.390.jpg) |
| `/portfolio` | trader-portfolio | Trader | not captured in v2 | [dark](premium-ui-v3/trader-portfolio.dark.1440.jpg) · [light](premium-ui-v3/trader-portfolio.light.1440.jpg) · [phone](premium-ui-v3/trader-portfolio.dark.390.jpg) |
| `/paper` | trader-paper | Trader | [dark](premium-ui/after/paper.dark.1440.jpg) · [light](premium-ui/after/paper.light.1440.jpg) | [dark](premium-ui-v3/trader-paper.dark.1440.jpg) · [light](premium-ui-v3/trader-paper.light.1440.jpg) · [phone](premium-ui-v3/trader-paper.dark.390.jpg) |
| `/performance` | trader-performance | Trader | [dark](premium-ui/after/performance.dark.1440.jpg) · [light](premium-ui/after/performance.light.1440.jpg) | [dark](premium-ui-v3/trader-performance.dark.1440.jpg) · [light](premium-ui-v3/trader-performance.light.1440.jpg) · [phone](premium-ui-v3/trader-performance.dark.390.jpg) |
| `/performance?section=outcomes` | trader-performance-outcomes | Trader | not captured in v2 | [dark](premium-ui-v3/trader-performance-outcomes.dark.1440.jpg) · [light](premium-ui-v3/trader-performance-outcomes.light.1440.jpg) · [phone](premium-ui-v3/trader-performance-outcomes.dark.390.jpg) |
| `/research/00000000-0000-4000-8000-000000000001` | trader-research-workspace | Trader | [dark](premium-ui/after/research-workspace.dark.1440.jpg) · [light](premium-ui/after/research-workspace.light.1440.jpg) | [dark](premium-ui-v3/trader-research-workspace.dark.1440.jpg) · [light](premium-ui-v3/trader-research-workspace.light.1440.jpg) · [phone](premium-ui-v3/trader-research-workspace.dark.390.jpg) |
| `/research/00000000-0000-4000-8000-000000000005` | trader-research-rich | Trader | not captured in v2 | [dark](premium-ui-v3/trader-research-rich.dark.1440.jpg) · [light](premium-ui-v3/trader-research-rich.light.1440.jpg) · [phone](premium-ui-v3/trader-research-rich.dark.390.jpg) |
| `/insights` | trader-insights | Trader | not captured in v2 | [dark](premium-ui-v3/trader-insights.dark.1440.jpg) · [light](premium-ui-v3/trader-insights.light.1440.jpg) · [phone](premium-ui-v3/trader-insights.dark.390.jpg) |
| `/insights?section=strategies` | trader-insights-strategies | Trader | not captured in v2 | [dark](premium-ui-v3/trader-insights-strategies.dark.1440.jpg) · [light](premium-ui-v3/trader-insights-strategies.light.1440.jpg) · [phone](premium-ui-v3/trader-insights-strategies.dark.390.jpg) |
| `/insights?section=outcomes` | trader-insights-outcomes | Trader | not captured in v2 | [dark](premium-ui-v3/trader-insights-outcomes.dark.1440.jpg) · [light](premium-ui-v3/trader-insights-outcomes.light.1440.jpg) · [phone](premium-ui-v3/trader-insights-outcomes.dark.390.jpg) |
| `/insights?section=insights` | trader-insights-insights | Trader | not captured in v2 | [dark](premium-ui-v3/trader-insights-insights.dark.1440.jpg) · [light](premium-ui-v3/trader-insights-insights.light.1440.jpg) · [phone](premium-ui-v3/trader-insights-insights.dark.390.jpg) |
| `/account` | trader-account | Trader | not captured in v2 | [dark](premium-ui-v3/trader-account.dark.1440.jpg) · [light](premium-ui-v3/trader-account.light.1440.jpg) · [phone](premium-ui-v3/trader-account.dark.390.jpg) |
| `/design-system` | trader-gallery | Trader | [dark](premium-ui/after/design-system.dark.1440.jpg) · [light](premium-ui/after/design-system.light.1440.jpg) | [dark](premium-ui-v3/trader-gallery.dark.1440.jpg) · [light](premium-ui-v3/trader-gallery.light.1440.jpg) · [phone](premium-ui-v3/trader-gallery.dark.390.jpg) |
| `/admin/system` | admin-platform | Admin | [dark](premium-ui/after/admin-system.dark.1440.jpg) · [light](premium-ui/after/admin-system.light.1440.jpg) | [dark](premium-ui-v3/admin-platform.dark.1440.jpg) · [light](premium-ui-v3/admin-platform.light.1440.jpg) · [phone](premium-ui-v3/admin-platform.dark.390.jpg) |
| `/admin/users` | admin-users | Admin | [dark](premium-ui/after/admin-users.dark.1440.jpg) · [light](premium-ui/after/admin-users.light.1440.jpg) | [dark](premium-ui-v3/admin-users.dark.1440.jpg) · [light](premium-ui-v3/admin-users.light.1440.jpg) · [phone](premium-ui-v3/admin-users.dark.390.jpg) |
| `/admin/alerts` | admin-alerts | Admin | not captured in v2 | [dark](premium-ui-v3/admin-alerts.dark.1440.jpg) · [light](premium-ui-v3/admin-alerts.light.1440.jpg) · [phone](premium-ui-v3/admin-alerts.dark.390.jpg) |
| `/admin/observability` | admin-queues | Admin | not captured in v2 | [dark](premium-ui-v3/admin-queues.dark.1440.jpg) · [light](premium-ui-v3/admin-queues.light.1440.jpg) · [phone](premium-ui-v3/admin-queues.dark.390.jpg) |
| `/admin/audit` | admin-audit | Admin | not captured in v2 | [dark](premium-ui-v3/admin-audit.dark.1440.jpg) · [light](premium-ui-v3/admin-audit.light.1440.jpg) · [phone](premium-ui-v3/admin-audit.dark.390.jpg) |
| `/admin/data-sources` | admin-sources | Admin | not captured in v2 | [dark](premium-ui-v3/admin-sources.dark.1440.jpg) · [light](premium-ui-v3/admin-sources.light.1440.jpg) · [phone](premium-ui-v3/admin-sources.dark.390.jpg) |
| `/alerts` | trader-alerts | Trader | not captured in v2 | [dark](premium-ui-v3/trader-alerts.dark.1440.jpg) · [light](premium-ui-v3/trader-alerts.light.1440.jpg) · [phone](premium-ui-v3/trader-alerts.dark.390.jpg) |
| `/capital-risk` | trader-capital | Trader | [dark](premium-ui/after/capital-risk.dark.1440.jpg) · [light](premium-ui/after/capital-risk.light.1440.jpg) | [dark](premium-ui-v3/trader-capital.dark.1440.jpg) · [light](premium-ui-v3/trader-capital.light.1440.jpg) · [phone](premium-ui-v3/trader-capital.dark.390.jpg) |
| `/approvals` | trader-approvals | Trader | [dark](premium-ui/after/approvals.dark.1440.jpg) · [light](premium-ui/after/approvals.light.1440.jpg) | [dark](premium-ui-v3/trader-approvals.dark.1440.jpg) · [light](premium-ui-v3/trader-approvals.light.1440.jpg) · [phone](premium-ui-v3/trader-approvals.dark.390.jpg) |
| `/approvals` | admin-blocked | Admin | not captured in v2 | [dark](premium-ui-v3/admin-blocked.dark.1440.jpg) · [light](premium-ui-v3/admin-blocked.light.1440.jpg) · [phone](premium-ui-v3/admin-blocked.dark.390.jpg) |
| `/providers` | trader-providers | Trader | not captured in v2 | [dark](premium-ui-v3/trader-providers.dark.1440.jpg) · [light](premium-ui-v3/trader-providers.light.1440.jpg) · [phone](premium-ui-v3/trader-providers.dark.390.jpg) |
| `/integrations` | trader-integrations | Trader (hub) | [dark](premium-ui/after/integrations.dark.1440.jpg) · [light](premium-ui/after/integrations.light.1440.jpg) | [dark](premium-ui-v3/trader-integrations.dark.1440.jpg) · [light](premium-ui-v3/trader-integrations.light.1440.jpg) · [phone](premium-ui-v3/trader-integrations.dark.390.jpg) |
| `/integrations#news` | trader-integrations-news | Trader (hub) | not captured in v2 | [dark](premium-ui-v3/trader-integrations-news.dark.1440.jpg) · [light](premium-ui-v3/trader-integrations-news.light.1440.jpg) · [phone](premium-ui-v3/trader-integrations-news.dark.390.jpg) |
| `/integrations#ai` | trader-integrations-ai | Trader (hub) | not captured in v2 | [dark](premium-ui-v3/trader-integrations-ai.dark.1440.jpg) · [light](premium-ui-v3/trader-integrations-ai.light.1440.jpg) · [phone](premium-ui-v3/trader-integrations-ai.dark.390.jpg) |
| `/integrations#expert` | trader-integrations-expert | Trader (hub) | not captured in v2 | [dark](premium-ui-v3/trader-integrations-expert.dark.1440.jpg) · [light](premium-ui-v3/trader-integrations-expert.light.1440.jpg) · [phone](premium-ui-v3/trader-integrations-expert.dark.390.jpg) |
| `/integrations#modules` | trader-integrations-modules | Trader (hub) | not captured in v2 | [dark](premium-ui-v3/trader-integrations-modules.dark.1440.jpg) · [light](premium-ui-v3/trader-integrations-modules.light.1440.jpg) · [phone](premium-ui-v3/trader-integrations-modules.dark.390.jpg) |
| `/integrations#details` | trader-integrations-details | Trader (hub) | not captured in v2 | [dark](premium-ui-v3/trader-integrations-details.dark.1440.jpg) · [light](premium-ui-v3/trader-integrations-details.light.1440.jpg) · [phone](premium-ui-v3/trader-integrations-details.dark.390.jpg) |
| `/integrations#activity` | trader-integrations-activity | Trader (hub) | not captured in v2 | [dark](premium-ui-v3/trader-integrations-activity.dark.1440.jpg) · [light](premium-ui-v3/trader-integrations-activity.light.1440.jpg) · [phone](premium-ui-v3/trader-integrations-activity.dark.390.jpg) |
| `/integrations#advanced` | trader-integrations-advanced | Trader (hub) | not captured in v2 | [dark](premium-ui-v3/trader-integrations-advanced.dark.1440.jpg) · [light](premium-ui-v3/trader-integrations-advanced.light.1440.jpg) · [phone](premium-ui-v3/trader-integrations-advanced.dark.390.jpg) |
| `/integrations#feeds` | trader-integrations-feeds | Trader (hub) | not captured in v2 | [dark](premium-ui-v3/trader-integrations-feeds.dark.1440.jpg) · [light](premium-ui-v3/trader-integrations-feeds.light.1440.jpg) · [phone](premium-ui-v3/trader-integrations-feeds.dark.390.jpg) |
| `/admin/users` | trader-blocked | Trader | not captured in v2 | [dark](premium-ui-v3/trader-blocked.dark.1440.jpg) · [light](premium-ui-v3/trader-blocked.light.1440.jpg) · [phone](premium-ui-v3/trader-blocked.dark.390.jpg) |
| `/quant` | quant-lab | Trader (Quant Lab data) | [dark](premium-ui/after/quant-lab.dark.1440.jpg) · [light](premium-ui/after/quant-lab.light.1440.jpg) | [dark](premium-ui-v3/quant-lab.dark.1440.jpg) · [light](premium-ui-v3/quant-lab.light.1440.jpg) · [phone](premium-ui-v3/quant-lab.dark.390.jpg) |
| `/quant/signals` | quant-signals | Trader (Quant Lab data) | not captured in v2 | [dark](premium-ui-v3/quant-signals.dark.1440.jpg) · [light](premium-ui-v3/quant-signals.light.1440.jpg) · [phone](premium-ui-v3/quant-signals.dark.390.jpg) |
| `/quant/data` | quant-data | Trader (Quant Lab data) | [dark](premium-ui/after/quant-data.dark.1440.jpg) · [light](premium-ui/after/quant-data.light.1440.jpg) | [dark](premium-ui-v3/quant-data.dark.1440.jpg) · [light](premium-ui-v3/quant-data.light.1440.jpg) · [phone](premium-ui-v3/quant-data.dark.390.jpg) |
| `/quant/validation` | quant-validation | Trader (Quant Lab data) | not captured in v2 | [dark](premium-ui-v3/quant-validation.dark.1440.jpg) · [light](premium-ui-v3/quant-validation.light.1440.jpg) · [phone](premium-ui-v3/quant-validation.dark.390.jpg) |
| `/quant/opportunities` | quant-opportunities | Trader (Quant Lab data) | not captured in v2 | [dark](premium-ui-v3/quant-opportunities.dark.1440.jpg) · [light](premium-ui-v3/quant-opportunities.light.1440.jpg) · [phone](premium-ui-v3/quant-opportunities.dark.390.jpg) |
| `/quant/learning` | quant-learning | Trader (Quant Lab data) | not captured in v2 | [dark](premium-ui-v3/quant-learning.dark.1440.jpg) · [light](premium-ui-v3/quant-learning.light.1440.jpg) · [phone](premium-ui-v3/quant-learning.dark.390.jpg) |
| `/quant/alerts` | quant-alerts | Trader (Quant Lab data) | not captured in v2 | [dark](premium-ui-v3/quant-alerts.dark.1440.jpg) · [light](premium-ui-v3/quant-alerts.light.1440.jpg) · [phone](premium-ui-v3/quant-alerts.dark.390.jpg) |
| `/quant/options` | quant-options | Trader (Quant Lab data) | not captured in v2 | [dark](premium-ui-v3/quant-options.dark.1440.jpg) · [light](premium-ui-v3/quant-options.light.1440.jpg) · [phone](premium-ui-v3/quant-options.dark.390.jpg) |
| `/admin/operations` | admin-operations | Admin | [dark](premium-ui/after/admin-operations.dark.1440.jpg) · [light](premium-ui/after/admin-operations.light.1440.jpg) | [dark](premium-ui-v3/admin-operations.dark.1440.jpg) · [light](premium-ui-v3/admin-operations.light.1440.jpg) · [phone](premium-ui-v3/admin-operations.dark.390.jpg) |
| `/admin/news-approvals` | admin-news-approvals | Admin | not captured in v2 | [dark](premium-ui-v3/admin-news-approvals.dark.1440.jpg) · [light](premium-ui-v3/admin-news-approvals.light.1440.jpg) · [phone](premium-ui-v3/admin-news-approvals.dark.390.jpg) |
| `/admin/ai` | admin-ai | Admin | not captured in v2 | [dark](premium-ui-v3/admin-ai.dark.1440.jpg) · [light](premium-ui-v3/admin-ai.light.1440.jpg) · [phone](premium-ui-v3/admin-ai.dark.390.jpg) |
| `/admin/experts` | admin-experts | Admin | not captured in v2 | [dark](premium-ui-v3/admin-experts.dark.1440.jpg) · [light](premium-ui-v3/admin-experts.light.1440.jpg) · [phone](premium-ui-v3/admin-experts.dark.390.jpg) |
| `/admin/marketplace` | admin-marketplace | Admin | not captured in v2 | [dark](premium-ui-v3/admin-marketplace.dark.1440.jpg) · [light](premium-ui-v3/admin-marketplace.light.1440.jpg) · [phone](premium-ui-v3/admin-marketplace.dark.390.jpg) |
| `/admin/datasets` | admin-datasets | Admin | [dark](premium-ui/after/admin-datasets.dark.1440.jpg) · [light](premium-ui/after/admin-datasets.light.1440.jpg) | [dark](premium-ui-v3/admin-datasets.dark.1440.jpg) · [light](premium-ui-v3/admin-datasets.light.1440.jpg) · [phone](premium-ui-v3/admin-datasets.dark.390.jpg) |

The 43 pages without a v2 image were never captured in v2; recreating the old design for them would mean rolling back uncommitted work, which was not done.

## Figures

| Kind | Display | Exact value |
|---|---|---|
| Money (capital, P&L, costs, exposure) | `₹ 21,00,000.50`, two decimals | Title: "Exact value …" whenever the display differs |
| Prices and levels (entry, stop, fills, targets) | `100.05` | Same |
| Quantities and lots | `4,500`, trailing zeros removed, never rounded | Same |
| Ratios, rates, versions | Exactly as supplied | n/a |

Rounding is done on the digits of the decimal string (half away from zero), never in floating point. Unit tests cover carries, negatives, padding and an 18-digit value.

## Animation and interaction

One easing curve (`cubic-bezier(.22,1,.36,1)`) and three durations: 140ms hover and press, 200ms tabs, menus, tooltips and dialogs, 320ms page content, drawer, rail and chart marks. A new page fades and rises 8px in at most four steps. Dialogs and toasts rise in; the phone drawer slides; tabs fade; chart marks grow in once and show their value on hover or keyboard focus. Nothing loops except a busy spinner and the loading skeleton's slow sweep. Under reduced motion everything is instant (asserted by a test).

## Tests (final source and build)

| Check | Result |
|---|---|
| Typecheck | exit 0 |
| Lint | exit 0 |
| Unit tests | 591 passed in 63 files, 0 failed (exit 0) |
| Accessibility and responsive sweep (60 pages × 6 widths × 2 themes, axe incl. contrast) | 730 of 732 passed on the first full run; the two failures (gallery at 320px) fixed; every affected page rerun: 156, 96 and all 243 phone-width checks passed |
| Targeted e2e (trading, approvals, roles, screens, security, auth, Integration Hub, strategies) | 113 of 115, then the remaining 28 in approvals and roles passed after two fixes |
| Full regression (1034 tests) | 1027 passed, 5 failed, 2 did not run; all 7 fixed and their two spec files rerun: 19 of 19 passed |

All end-to-end runs used the project's own specs on ports 3170 and 4070 (another session's run held 3100 and 4010). The spec helpers now read the stub address and web origin from the environment, with the original ports as defaults, so a run on other ports never touches another run's stub.

Test changes that follow deliberate design decisions: sidebar workspace labels are sentence case (`Shell.test.tsx`, `roles.spec.ts`); trading figures show two decimals and the tests also check the exact value on the element (`control.test.tsx`, `control.spec.ts`, `ManagePositionPanel.test.tsx`, `trade-management.spec.ts`); the admin distinction is a darker sidebar, so the test that compared accents now compares sidebar darkness and the console label in both themes (`responsive-a11y.spec.ts`). One race fixed: the approval-queue test counted rows before the queue had loaded (`approvals.spec.ts`). No assertion was weakened.

## Not completed or limited

- **Before images** exist for 17 of the 60 pages (see above).
- **Signed-in view at `localhost:3300`** has not been seen: it needs one of the owner's real accounts. All rendered checks used the e2e stub backend.
- **The full regression ran once**, before the last two style fixes (light-theme green and amber, phone tag wrapping). Those changes were verified by rerunning the affected specs and every phone-width check, not by a second full run.
- **Brand marks** in the Integration Hub stay tinted monograms; no third-party logo is bundled.
- **No time-series chart** exists because no endpoint returns a series; the chart style is defined for when one does.

## Preserved

No file outside `frontend/src`, `frontend/e2e` and `docs` changed. Every uncommitted file present before the redesign is still present. Backend, database schema, migrations, API contracts, BFF schemas, permissions, authentication, trading logic, risk controls, paper-trading restrictions and live-trading safeguards are untouched. Role separation and FIXTURE, PAPER and SIMULATED labelling are unchanged in content.

## Files changed

- Stylesheet and layout: `frontend/src/styles/desk.css`, `frontend/src/app/layout.tsx`.
- Shared components and formatting: `frontend/src/ui/primitives.tsx`, `badges.tsx`, `viz.tsx`, `icons.tsx` (comment), `frontend/src/lib/format.ts`.
- Screens: `Shell.tsx`, `DesignGallery.tsx`, `desk/OverviewScreen.tsx`, `desk/parts.tsx` (comment), `control/PaperTradingScreen.tsx`, `control/ManagePositionPanel.tsx`, `decisions/DecisionDetail.tsx`, `decisions/DecisionActions.tsx`, `decisions/ExecutionPanel.tsx`, `integrations/Marketplace.tsx`.
- Tests: `lib/format.test.ts`, `Shell.test.tsx`, `control/control.test.tsx`, `control/ManagePositionPanel.test.tsx`, `e2e/fixtures.ts`, `approvals.spec.ts`, `control.spec.ts`, `roles.spec.ts`, `security.spec.ts`, `trade-management.spec.ts`, `responsive-a11y.spec.ts`.
- Documents: `docs/frontend/TWINS_DESIGN_SYSTEM.md` (rewritten for v3), this report, `docs/frontend/premium-ui-v3/` (180 screenshots).

## Update of localhost:3300

Done 2026-11-17 23:26 to 23:28 UTC with `bash tools/local-persistent/twins-local.sh build-frontend` (exit 0) then `bash tools/local-persistent/twins-local.sh up` (exit 0).

- **Served build:** built 23:27:39 UTC; all 49 static files byte-identical to the verified build; all 20 assets of the sign-in page served byte-identical.
- **Migrations:** 0 pending before and immediately before `up`; the runner applied nothing; records identical after.
- **Unchanged:** accounts, sessions (9: 6 active, 3 revoked), audit ledger (468 events, same chain head), connections and credentials (0 and 0), schema, grants, policies, triggers, the 11 Keychain items and their fingerprints, the vault key, the PostgreSQL and Redis containers and volumes, and all 1,128 uncommitted files.
- **Expected differences only:** process heartbeat rows (12 to 14), new API, worker and frontend process ids, the build copy.
- **Served design:** the blue palette and darker admin sidebar are in the served stylesheet; the old orange, Inter Tight and pulse animation are gone; light and dark themes resolve to the v3 accent and page colours; no console message, page error or failed request on the public pages in either theme.
- **Protection and safety:** without a session every trader and admin route redirects to sign-in and the session API answers 401; the API reports paper mode with live trading disabled; the scheduler is not running.
- **Not checked:** the signed-in screens at `localhost:3300`, which need one of the owner's accounts.

The full-regression limitation above still applies: the last two style fixes (light-theme green and amber, phone tag wrapping) passed their affected test reruns, but the complete 1,034-test suite was not rerun after them.
