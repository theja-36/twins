# Stage 10: product-wide UI redesign

Local state only: implemented and locally tested (unit, e2e, axe, real-browser audit). Not committed, not hosted-CI verified, not staged.

## Firecrawl research (what was actually inspected)
Inspected with a real browser (Playwright/Chromium, 1440 and 390 px) on the public site: the homepage scrolled in full (8 captures), pricing, playground, docs introduction, blog, the sign-in page, the Products mega-menu (hover), the mobile homepage and its open menu, plus computed styles, CSS variables, keyframe names and transition timings read from the live stylesheets.
**Not inspected:** the authenticated dashboard (every `/app` URL redirects to sign-in), activity logs, usage, API-key and settings screens. Their patterns are not claimed. Animation playback was sampled (header, link/button transitions, route change, mobile menu), not recorded frame by frame.

Measured facts used: off-white page `#f9f9f9`, charcoal text `#262626`, heat orange `#fa5d19` (+ alpha tints), semantic accents (forest `#42c366`, crimson `#eb3424`, honey `#ecb730`, bluetron `#2a6dfb`, amethyst `#9061ff`), hairline borders `#ededed`/`#e8e8e8`, a 1112 px container, headings weight 500 with slightly negative tracking, mono (Roboto Mono) for technical labels, radii 6-16 px and pills, very soft shadows, 0.15-0.2 s `ease` transitions, a framed grid motif (thin rules with registration marks), bracketed mono section labels (`[ 02 / 07 ] POWER YOUR AGENT`), segmented controls (grey track, white active pill), a header that condenses from 100 to 72 px on scroll, mega-menu panels of hairline-ruled cells. No scroll-reveal fades and no page-transition animation were found; links have no transition; buttons transition `all`, `scale`, `box-shadow`.
Adapted, not copied: no logo, asset, copy or font file. Suisse (proprietary) is not used; Inter and Roboto Mono (open licence) are.

## TWINS design system (one stylesheet: `frontend/src/styles/desk.css`)
- **Tokens** (light "paper" default, dark charcoal): surfaces `--bg --s1 --s2 --s3`, lines `--line --line2`, text `--tx --tx2 --tx3 --tx4`, accent `--accent` (text-safe orange) and `--heat` (bright fill), profit/loss, workflow families (decision violet, order blue, position bronze, caution amber, alert magenta), radii, shadows, easing. Admin gets its own blue accent. Every text pair was checked for WCAG AA and is verified by axe in the browser audit and the e2e suite.
- **Type:** Inter (UI and headings), Roboto Mono (labels, numbers, breadcrumbs, table headers).
- **Signature elements:** bracketed mono labels (`[ DECIDE ]`), CSS-counter section index (`[ 01 ]`), the faint grid band behind each page header with a registration mark, hairline panels, segmented controls, pill and squared badges with text always present.
- **Components restyled (shared, so every screen changes together):** shell, rail, top bar, breadcrumbs, page header, panels, tables (word-boundary wrapping, sticky mono header), badges, banners, buttons, inputs and selects, tabs and section switchers, dialog, toasts, empty/loading/error states, skeletons, ladders, timelines, meters, charts.
- **New component:** `WorkflowStrip` on the Overview: the twelve-stage pipeline (Signals to Learning) with links; a count appears only where the backend reported one.
- **Motion** (CSS only, no new dependency): content rise on mount (0.28 s), nav active indicator, hover/active states, tab and dialog transitions, toast slide, meter grow, skeleton shimmer; everything is disabled under `prefers-reduced-motion`.
- **Responsive:** 1100 px collapses the rail to icons; 720 px switches to a bottom navigation, stacked layouts and card/table fallbacks. Verified at 1440, 1024, 768, 390 and 375 px.

## Defects found and fixed during the redesign audit
- Links distinguished by colour alone (axe `link-in-text-block`): underlined.
- Tables wrapped one letter per line (page-wide `overflow-wrap:anywhere`): tables now wrap at word boundaries, keep dates and numbers on one line, and scroll inside their region.
- Research Detail returned HTTP 502 on demo data: the demo fixture stored `synthesisInputSha256: "a"`, while the strict relay schema requires a 64-hex SHA-256. The fixture now carries a real digest; the schema is unchanged.
- A REPEATABLE READ identity bind could fail with SQLSTATE 40001 when two requests purged finished identity rows at once (Learning Insights showed "could not be loaded" once). Reproduced at the database level; `withUser` now retries (bounded, 40001 only, repeatable-read callers only). A migration-level improvement (ignore the purge conflict inside the door) is possible and would need its own approval.
