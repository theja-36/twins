# TWINS Frontend — Design System

> **Current state (corrected 2 Dec 2026, Phase C, FE-15).** Light is the default theme and dark is offered by the user's own choice: the top-bar "Dark theme" switch (`aria-pressed`), kept in the `twins_theme` cookie and rendered by the server (Phase 4.1, 27 Nov 2026; see "Dual theme" below). This reverses the 22 Nov "light only" decision recorded in the older sections, which are kept as history and marked where superseded. The administrator console is marked by a darker sidebar and the "Administration console" label in both themes (`TWINS_DESIGN_SYSTEM.md` rule 7, checked by `frontend/e2e/responsive-a11y.spec.ts`). The token values in the v8 tables are the light theme's; every colour token's light and dark value is in `frontend/src/styles/theme.css`.

## v8 "Premium light" (current, 26 Nov 2026; owner directive "TWINS — Phase 2", priority 1)

v8 is one layer, `frontend/src/styles/v8.css`, loaded last after `desk.css` (v6) and `v7.css`. It acts only through the shared tokens and the shared components, so every screen uses the same system. No screen has its own styling.

| Token | Value | Use |
|---|---|---|
| Surfaces | `#FFFFFF` | cards, top bar, rail, dialogs, page head |
| Secondary background | `#F8FAFC` | page canvas, table header band, hover |
| Primary blue | `#2563EB` (hover `#1D4ED8`) | primary buttons, active navigation, focus ring, selected tab: nothing decorative |
| Main text | `#111827` | 17.7:1 on white |
| Secondary text | `#64748B` | 4.76:1 on white, 4.55:1 on `#F8FAFC`: AA |
| Secondary text on grey or blue tint | `#475569` | `#64748B` fails on `#F1F5F9` (4.36:1) and `#EFF6FF` (4.37:1), as axe confirmed on 26 Nov |
| Borders | `#E5E7EB`, 1 px | every card, table and field |
| Radius | 8 px (controls), 10 px (tables, banners), 12 px (cards) | — |
| Shadow | `0 1px 2px rgba(17,24,39,.04)`; hover adds a 4 px blur | — |
| Motion | 150–180 ms, one easing; nothing animates on load; removed under reduced motion | — |
| Type | Geist; page title 24/32 (20/28 on phones), section title 16/24 | — |

Removed from v7, because the owner's brief forbids them:
- every gradient: brand, page-head halo, key-figure wash, banner, rail card, sign-in side;
- the logo glow and the coloured button shadows;
- the five rotating key-figure accents (now one blue);
- the indigo administrator tint;
- the page-head artwork, the empty-state pictures and the rail wave;
- the 16–20 px rounding and the 32 px title.

Green and red remain for profit and loss, risk and state only.

Components added in this phase, built in the system:
- the Approval inbox, a full-width request list with delivery badges and a confirmation step;
- the limit-entry choice in the paper-order dialog;
- the reassignment dialog and history on Distribution;
- the term-structure panel on Market Intelligence;
- the Learn screen, with disclosure lessons (`details.disclosure`).

## v5 "Clarity" (21 Nov 2026)

Owner directive "TWINS — Complete premium UI/UX transformation" (21 Nov 2026), with the owner's dashboard mock-up as the primary visual reference. Implementation: `frontend/src/styles/desk.css`
(parts 1–3 rewritten, part 10 is the v5 component layer), `frontend/src/components/Shell.tsx`, `frontend/src/ui/` (`art.tsx` and `charts.tsx` are new). Route-by-route status: [SCREEN_COMPLETION_TRACKER.md](SCREEN_COMPLETION_TRACKER.md).
Everything below replaces the v3 "Ledger" look where it differs; the v3/v4 rules not mentioned here (honest labelling, the eight data states, provenance tags, no browser arithmetic, content design) still hold.

### Tokens (light theme values; the 22 Nov removal of the dark theme was reversed in Phase 4.1: see "Dual theme")

| Token | Value | Use |
|---|---|---|
| `--bg`, `--s1` | #FFFFFF | page and cards (primary background) |
| `--s2` | #F8FAFC | secondary background: table headers, inset tiles, empty states, the administrator's sidebar |
| `--s3` | #F1F5F9 | subtle hover background |
| `--line` | #E5E7EB | borders |
| `--tx` | #111827 | primary text |
| `--tx-sub` | #64748B | secondary text on white (subtitles, supporting lines) |
| `--tx2` / `--tx3` | #475569 / #5E6B7F | body-secondary / muted labels. #5E6B7F is #64748B darkened one step so labels stay WCAG AA on tinted rows (selected, unread, caution) |
| `--accent`, `--btn-a` | #2563EB (hover #1D4ED8) | the one interaction and selection colour |
| `--gain` / `--gain-fill` | #15803D / #22C55E | profit text / chart marks |
| `--loss` / `--loss-fill` | #C2261D / #F87171 | loss text / chart marks |
| `--warn` / `--warn-fill` | #95560A / #F59E0B | caution text / marks |

Washes are solid colours (`--accent-soft` #EFF4FF, `--gain-bg` #ECFDF3, `--loss-bg` #FEF3F2, `--warn-bg` #FFF8EB) so every text pair has a fixed, checked contrast.

### Type (Geist)

Geist and Geist Mono from the `geist` package 1.9.2 (SIL OFL 1.1), self-hosted through `next/font/local`. Scale: page title 30/600 (−0.025em) · card and section heading 17/600 · sub-heading 14.5/600 ·
body 14 · labels 13–13.5/500 · table header 12.5/500 · table data 13.5 · metadata 12 · key figure 22–30/600 with tabular numerals. Geist Mono only for identifiers, codes and provenance tags.

### Components

- **Shell**: white sidebar with the TWINS mark (two slanted bars), "Trader workspace" / "Administration console", grouped navigation with line icons, the selected item as a pale-blue pill,
  a quiet status card over a faint wave. Top bar: screen search (⌘K, Enter opens the first match), the paper-trading statement as a pill (full statement on hover/focus and for screen readers),
  market session by the clock (soft 2 s pulse while open), IST clock, notifications, account menu (Account, Settings, sign out). Breadcrumbs sit above the page and hide when they would only repeat the title.
- **Page header**: title, status tags, one subtitle line, one facts line, actions on the right; faint candles (trading screens) or a restrained bull and bear (learning and market screens) behind them on wide screens only.
- **Cards**: 1px #E5E7EB border, 14px radius, very subtle shadow; cards that open something rise 1–2px on hover (180 ms).
- **KPI cards**: separate cards with a line icon, the figure, one supporting line and a faint corner wave whose tone names the subject (blue capital, green results, grey positions, amber waiting), never the value. Inside another card they stay quiet (no wave).
- **Tags**: pills. Workflow pills stay neutral with a dot; caution amber, critical red, passed green. Provenance tags (FIXTURE, PAPER source, NOT AVAILABLE) keep the mono rectangle signature.
- **Buttons**: 40px, 10px radius; primary is filled #2563EB with a soft blue shadow and may carry a count pill; press feedback 150 ms.
- **Tabs** (`.tabs`, `nav[aria-label$="sections"]`): underlined, the selected tab in the accent; vertical with a left bar in a section rail.
- **Tables**: header on #F8FAFC, ruled rows, figures right-aligned and tabular, sticky header inside the scroll region, selected row with a blue inset bar.
- **States**: empty states carry a small line picture; error, denied, unavailable and partial keep their mark and words.
- **Charts**: `ResultBars` (Lightweight Charts histogram) draws one bar per recorded result exactly as sent; the library scales its own axis; the table beside it stays the exact record.

### Motion (all removed under `prefers-reduced-motion`)

Page 200 ms fade and 6px slide · KPI figures 600 ms fade and rise · charts 800 ms fade-in · buttons 150 ms press · cards 180 ms elevation · market dot 2 s pulse · toasts 250 ms slide and fade · tooltips 150 ms fade.
KPI count-up (phase 2, 22 Nov): a whole-number COUNT passed to `Stat` as a number rises to its value in 500 ms (`src/ui/motion.tsx`, layout effect, ends on the exact value); money, prices and
ratios are never counted up and fade in at their exact value. Tabs: one underline slides to the selected tab in 180 ms in every `.tabs`, `.hub-tabs` and section switcher (`TabIndicator`, mounted by
the shell). Charts reveal left to right in 800 ms (clip-path). Dialog and drawer backdrops carry a 2px blur; the drawer slides in 240 ms; a very faint blue radial highlight sits behind page headers.

### Phase 2 additions (22 Nov 2026)

- **Icons:** Lucide (`lucide-react` 1.33.0, ISC) behind the existing `Icon name="…"` vocabulary; 20px in navigation, 17–18px in buttons and cards, stroke set by the stylesheet.
- **Artwork:** 29 original Higgsfield line-art SVGs in `public/art` (catalogue `docs/frontend/ART_LIBRARY.md`), shown as CSS backgrounds through `<Artwork>` (no `<img>` in the page): 18 page headers,
  empty states by subject, the notifications dialog and the sign-in sheet. Operational admin screens carry none.
- **Tables:** columns with `sortValue` are reader-sortable (loaded rows only; `aria-sort`); applied to Holdings, Paper positions and orders, Users & Access. Columns whose header word would read as
  an action ("Created", "Role") are not made sortable, so the read-only screens keep no action-like buttons.
- **Libraries:** evaluation and decisions in `docs/frontend/LIBRARY_EVALUATION.md` (Lucide adopted; Motion, shadcn/ui, Radix, TanStack Table and AutoAnimate not adopted, with reasons).

### Rules changed by v5 (old → new)

The trader rail is unchanged (D25: Home, Signals, Trading, Portfolio, Performance, Settings). Learning Insights was briefly added to it and the owner removed it again (22 Nov 2026); it stays reachable from Performance and the screen search.

| v3/v4 rule | v5 rule | Why |
|---|---|---|
| Dark is the default when nothing is stored and the system does not ask for light | Light only: the dark theme, its switch and its pre-paint script were removed (22 Nov 2026). **Superseded 27 Nov 2026 (Phase 4.1):** light by default, dark by the user's own choice in the top bar | Owner: "Do not create a dark theme"; asked to remove the opt-in (later reversed by the owner's Phase 4 directive) |
| Admin console = dark sidebar | Admin console = sidebar on the secondary background (#F8FAFC) + "Administration console" label + "Administrator" role in the account button. **Superseded:** the administrator's sidebar is darker than the trader's in both themes | Same white design language for both panels |
| Tags: one 6px shape, no pills | Status and workflow tags are pills; provenance tags keep the mono rectangle | The reference's pill language; the provenance signature is kept |
| Inter + JetBrains Mono ("Geist is not usable through next/font/google") | Geist + Geist Mono through the `geist` package and `next/font/local` | The directive asks for Geist |
| Segmented tabs | Underlined tabs | The reference |
| Safety statement as a full-width strip under the top bar | The same statement as a top-bar pill (full text on hover/focus and for screen readers; a second row on phones); the Home facts line still says "paper trading only" | The reference's "Paper Trading" pill; the statement is still on every page and never dismissible |
| Market session as a Home key figure | Market session in the top bar, still "by the clock" | The reference |
| Theme toggle and Account link as top-bar icons | Account link in the account menu; no theme toggle (light only). **Superseded 27 Nov 2026:** the top bar has a "Dark theme" switch | The reference; owner removed the dark theme (later reversed) |
| Home titled "Home" | Home titled "Personal overview" (the rail still says Home) | The reference |

---

# Original proposal: "Trading Research Desk" (2026-11-15)

> **Superseded on 2026-11-16 by [TWINS_DESIGN_SYSTEM.md](TWINS_DESIGN_SYSTEM.md) (design system v2).** This document records the original proposal. Its rules on honest labelling, status shapes and the eight data states still hold; its colour values, typography and layout measurements do not.

Status: PROPOSED (corrected after the Stage 09.0 final review). Reference implementation of tokens and components: `mockups/assets/desk.css` (verified with axe-core: 32 page/theme/width combinations, 0 violations). Screenshots: `mockups/screenshots/`. All mockup data is synthetic and labelled.

## 1. Character

A premium research desk, not a trading arcade: calm, dense where it must be, never flashing. Dark-first with a deliberately designed light "paper" variant (not an inversion). Borders over shadows. Motion ≤ 200 ms and fully disabled under `prefers-reduced-motion`.

## 2. Typography

| Role | Face | Use |
|---|---|---|
| Display | Newsreader (serif) | page titles, section heroes, empty-state headlines |
| UI | IBM Plex Sans | all controls, labels, prose |
| Numeric | IBM Plex Mono, `font-variant-numeric: tabular-nums` | every price, quantity, money, id, timestamp |

Scale (rem): 0.75 / 0.8125 / 0.875 (base) / 1 / 1.125 / 1.375 / 1.75 / 2.25. Uppercase micro-labels get +0.06em tracking. Body measure ≤ 70ch. Fonts are self-hosted via `next/font` (no runtime third-party requests; CSP `font-src 'self'`).

## 3. Colour tokens

Defined as CSS variables on `:root` (dark default), redefined under `@media (prefers-color-scheme: light)` guarded by `:not([data-theme="dark"])` and under `[data-theme="light"]`; Tailwind consumes them through `theme.extend.colors = { token: "var(--token)" }`. No component uses a literal colour.

| Token | Dark | Light | Meaning |
|---|---|---|---|
| `--bg / --bg2 / --bg3` | warm graphite ramp | paper ramp | page / panel / raised |
| `--tx / --tx2 / --tx3` | text ramp (`--tx3` ≥ 4.5:1) | `--tx3:#5a564d` | primary / secondary / muted |
| `--line` | hairline | hairline | borders |
| `--accent` | brass | `#6f4c0e` | TRADER accent, focus ring |
| `--admin` | steel-blue | steel-blue (AA) | ADMIN accent + role chip |
| `--gain / --loss` | teal / coral | `--gain:#0a6a4f` | **profit and loss only** |
| `--dec` | violet | `#4636a8` | decision workflow |
| `--ord` | blue | `#12507f` | order workflow |
| `--pos` | sand | `#5a4620` | position workflow |
| `--warn` | amber | `#6e4f00` | caution, STALE |

Rule: **P&L colours never signal status, and workflow hues never signal profit.** A red/green pair is never the only cue: P&L always has sign and arrow; status always has text and shape.

## 4. Status vocabulary (never conflate)

| Domain | Shape | Values (from backend enums) |
|---|---|---|
| Decision | violet pill with leading dot | PENDING, APPROVED, REJECTED, EXPIRED, CANCELLED, SUPERSEDED; outcome QUALIFIED etc. shown separately. Approval-action states INVALIDATED, ALREADY_ACTIONED, NOT_PENDING, NOT_QUALIFIED are separate notices, not badges |
| Order | blue outlined rectangle | per `PAPER_ORDER_STATES` |
| Position | sand ringed pill | OPEN, CLOSED (+ partial) |
| Data source | `FIXTURE` hatched badge · `LIVE` badge specified, **never rendered until a live source is verified** (analytics return `liveStatus:"UNAVAILABLE"`) | |
| Freshness | `CURRENT` / `STALE` chip with age | from snapshot metadata |
| Availability | dashed `NOT AVAILABLE` / `PLANNED` | availability registry |

Enumerations are imported from `@twins/api-contracts`; an unknown value renders a neutral "UNKNOWN (value)" badge rather than crashing (forward compatibility).

## 5. Money, quantity, time

- The backend sends money as decimal **strings** (orders, fills, positions, `maxLossAtStop`, portfolio facts) and some values as **numbers** (candidate prices, `lots`, `quantity`, `sizeMultiplier`). Both are **display-only**. `formatMoney("1100920.00")` → `₹ 11,00,920.00` (Indian grouping) by string manipulation; numbers are formatted to fixed decimals without arithmetic. The frontend performs **no financial or risk calculation** (no totals, P&L, R-multiples, sizing, exposure, validity). A tiny sign/zero helper for presentation (arrow, colour) is allowed. Charts may convert to numbers for drawing only; that module is the single exception to the `no-number-money` lint rule.
- There is no unrealised P&L, mark price or live balance anywhere in the backend; the design system has no component for them.
- Quantities are integers as strings/numbers per contract; lots are shown with units.
- Times are ISO strings displayed in `Asia/Kolkata` with the zone suffix; relative age is secondary text. Market-hours context uses IST.
- Signed P&L: `+₹ 945.00 ▲` / `−₹ 310.00 ▼`, minus is U+2212.

## 6. Layout and responsive behaviour

| Width | Shell |
|---|---|
| ≥ 1100 | left rail 252 px (five workspaces + role chip), topbar, safety strip |
| 720–1099 | collapsible rail (icons + labels on hover/focus), topbar |
| < 720 | bottom navigation (five workspaces), single-column content, tables become `.tblwrap` horizontal scroll regions (focusable) or `.drow` stacked rows |

Safety strip (always visible): `PAPER TRADING ONLY · Live execution disabled` and the data-source badge for the current screen. No horizontal page scroll at 390 px (verified in mockups).

## 7. Component inventory

Primitives: Button (primary/secondary/quiet/danger), IconButton, Input, Select, Textarea, Checkbox, Switch, Tabs (arrow-key), Dialog (focus trap, Esc), Toast (polite live region), Tooltip (hover+focus), Skeleton, Divider, Card/Panel.

Data: DataTable (sort, column visibility, sticky header, row focus), KeyValueList, Stat, Sparkline, Meter, Timeline, Ladder (entry / stop / targets), Chart wrapper (Recharts + always a "View as table" toggle), Pagination ("Load more" — backend is limit-only).

Domain: `DecisionStatusBadge`, `OrderStatusBadge`, `PositionStatusBadge`, `DataSourceBadge`, `FreshnessChip`, `PnlValue`, `MoneyValue`, `RiskMeter`, `PermissionGate` (UX only), `ApprovalCard`, `PriceLadder`, `PositionRow`, `ReasonList` (backend `reasons[]`).

State: `DataRegion` (renders the eight states from one `DataState`), `StateBanner`, `EmptyPanel`, `UnavailablePanel`, `DeniedPanel`, `ErrorPanel` (shows correlation id, retry).

Each component specifies: props typed from contracts, all states, keyboard behaviour, ARIA, and a Vitest + axe test (see testing doc).

## 8. Interaction rules

- Approve, reject and cancel open a confirmation dialog stating the instrument, quantity and maximum loss **as returned by the backend** and "Approving records your decision; it does not place an order". Buttons are disabled while pending. The `idempotencyKey` (request **body** field, 8–128 chars) is created when the dialog opens and reused on retry (approve, reject, watch, unwatch). Reason: optional for approve and reject; required, 5–300 characters, for cancel.
- After a successful action the affected queries are invalidated and the UI shows the *server's* returned status, not an optimistic guess.
- Polling: 15 s on the approvals queue and positions while the tab is visible; 60 s elsewhere; paused when hidden; a visible "last updated" timestamp on every polled region.

## 9. Accessibility baseline

WCAG 2.2 AA. Contrast: text ≥ 4.5:1, UI ≥ 3:1 in both themes (tokens above tuned for it). Visible 2 px focus ring in `--accent`. Targets ≥ 24 px (44 px on touch). Every chart has a data-table equivalent. No information by colour alone. Live regions for toasts and state changes. Scrollable regions are keyboard-focusable and labelled. Details in [testing-and-accessibility](testing-and-accessibility.md).

## 10. Mockups

`mockups/index.html` is the gallery: Overview, Approval Center, Opportunity Detail, Paper Trading, Learning Insights, Admin System Health, States & Components. All numbers are synthetic and clearly labelled MOCKUP / FIXTURE. Corrected in the review: the mockups no longer show unrealised P&L, mark prices or computed open notional; positions show **stop-loss** and **realised P&L**, the portfolio shows backend-style **allocated notional** (₹ 11,00,920.00 = 428,715.00 + 592,480.00 + 79,725.00, shown as one reported figure) and realised P&L. Navigation matches the documented workspaces; the ADMIN console shows no private trader screens, and its events/audit and user-administration areas are PLANNED panels.

## v6 "Reference" (23–24 Nov 2026)

The owner rejected the v5 look as not matching the reference image. v6 was designed on a canvas first (private artifact, "TWINS Premium UI Rebuild": 5 trader boards, 4 admin boards, a Foundations sheet) and then carried into the app as **part 11 of `desk.css`**, written last so it wins. v5 parts 1 to 10 remain underneath.

| Rule | v6 value |
| --- | --- |
| Type | Page title 34/40 700 · card title 22/28 700 (20/26 in a side column, 18/24 nested) · key figure up to 32/38 700, sized to its card with a container query · body 15 · table head 13/500 · caption 13.5 |
| Layout | Sidebar 256 · header 84 · side margins 36 (24 under 1100, 16 under 720) · 24 between sections · 20 between key-figure cards |
| Cards | Radius 16, padding 22–24, one shadow `0 1px 2px /4%` + `0 6px 20px -12px /10%` |
| Controls | 44 high, radius 11; primary is filled blue with a soft blue shadow; in-table buttons 38 high |
| Tables | Run edge to edge inside their card under a `#F8FAFC` header band; hairline `#F1F5F9` rows; the first column may wrap; many-column tables keep the first column in view |
| Pills | 26 high, sentence case. The page text stays the backend's own word (`PENDING`); only the drawing changes (CSS), so tests and screen readers read the same value as before |
| Decoration | One blue for every corner wave. Banners are quiet lines with a small label, not coloured bars |
| Page header | Title alone; subtitle; then one quiet line with the status tags, the identifying facts and "About this page" |
| Sidebar | A trader keeps the six D25 entries. An administrator's five groups are an accordion: the group that holds the open screen is expanded, the rest are one row each (the icon rail still lists every destination) |
| Home sections | Overview, Approvals, Activity and Alerts share one tab row (`HomeTabs`); they are links between existing routes |

Things v6 did **not** change: no browser-side financial arithmetic, provenance tags stay on every figure that needs one, eight data states, light theme only (at the time; dark by choice since Phase 4.1), paper trading only.

## v9 "Screen layouts" (Phase 3, 26 Nov 2026)

v8 set the tokens; v9 (`frontend/src/styles/v9.css`, components in `frontend/src/ui/trading.tsx`) sets how a screen is laid out. Use these for any screen that is rebuilt; do not restyle a screen by CSS overrides alone.

| Pattern | Rule |
|---|---|
| Page header | compact title bar on the canvas (22 px title), not a card: the content leads |
| Hero | the first card of a detail screen states the subject: `TradeIdentity` (side, instrument, contract, status) and `TradeLevels` (stop, entry, targets on one scale with exact prices) and, where the server sent them, a `MetricStrip` |
| Work area | `WorkArea`: main column + sticky 340 px rail for what the user acts on (decision, policy, scope); one column under 1100 px with the rail FIRST |
| Figures | `MetricStrip`, not stat tiles: a named group, each figure a named group; a missing value says so in words |
| Records | `TabPanels` (WAI-ARIA tabs) for records that need not be on screen together; sections that are their own URL use link tabs with `aria-current` |
| Tables | at most 7–8 columns; stack a value over its context (`.cell-stack`); no sideways scroll on a laptop |
| Lists with filters | `.fbar` filter bar; quick views as a `.seg` segmented control with `aria-pressed` |
| Rail links | `.linklist` (36 px rows, WCAG 2.5.8) |

Unchanged: the frontend calculates nothing financial (the ladder only places markers), every figure keeps its provenance tag, light theme only (at the time; dark by choice since Phase 4.1), paper trading only.

## v10 "Signals reference" (Phase 4, 26 Nov 2026)

The owner's Signals screen image is the design specification for every rebuilt screen. v10 (`frontend/src/styles/v10.css`, imported after v9; components in `frontend/src/ui/reference.tsx`) reproduces its header, filters, cards, review panel and density. Tokens are unchanged (#FFFFFF, #F8FAFC, #2563EB, #111827, #E5E7EB, Geist, light only, 150–200 ms transitions).

| Pattern | Component | Rule |
|---|---|---|
| Filters | `RefToolbar` + `FilterTabs` / `FilterLinks`, `SearchBox`, `SortSelect` | status tabs with counts on the left (`aria-pressed`, or `aria-current` for URL tabs), search and order on the right; the local search hint is "/" (⌘K stays the global search) |
| Status | `StatusPill`, `Chip` | one pill per record state; chips for small facts (timeframe, source, role) |
| Sections | `RSection` | numbered `[01]` blocks with an icon and a title; the number is `aria-hidden`; `folded` only for reference material a test or a user does not need first |
| Records | `RecordCard`, `Figures`, `KV2`, `Note`, `Pager` | one record per card; figures as named groups; key : value blocks; note strips in four tones |
| Review | `MasterDetail` + `ReviewPanel`, or `RefSplit` | a list on the left and the selected record in a numbered review panel on the right; under 1100 px the panel follows the list and `revealDetail` scrolls to it |
| Rows | `RowList` (`.rlist` / `.rrow`) | selectable rows with `aria-pressed`; row meta in #475569 |
| Actions | `ActionRow` | Reject / More info / Approve order on decision screens; every write goes through the existing confirmation dialog and the server re-check |

Rules that tests enforce: grid children need `grid-template-columns:minmax(0,1fr)` (a wide table must not widen the page); #64748B text only on #FFFFFF / #F8FAFC (use #475569 on tints); a tab label wraps at ≤ 420 px; the "Live: Disabled" pill shows only from 1440 px so the top bar never overflows. Not adopted from the image: the decorative illustration (the real price ladder takes its place) and "Request More Info" (no backend for it). The dark theme came in Phase 4.1 (below).

## Dual theme (Phase 4.1, 27 Nov 2026)

Light stays the default and is unchanged value for value. Dark is a designed token set, not an inversion.

- **One source of colour.** `frontend/src/styles/theme.css` (imported last) gives every colour token its value, for `:root` (light) and for `:root[data-theme="dark"]`. The style layers (desk, v7–v10) use tokens only: no colour literal outside a token definition. A new rule uses an existing token. A new token gets a light AND a dark value in theme.css, checked at 4.5:1 for text against every surface it sits on.
- **Roles.**

  | Role | Tokens | Light | Dark |
  |---|---|---|---|
  | Canvas | `--bg` | #F8FAFC | #0B1120 |
  | Cards | `--s1` | #FFFFFF | #111827 |
  | Fills inside cards | `--s2`, `--s3`, `--s4` | #F8FAFC, #F1F5F9, #E5E7EB | #151E2E, #1B2536, #243044 |
  | Lines | `--line`, `--line2`, `--line3`, `--hair` | #E5E7EB, #E5E7EB, #C3CAD4, #F1F5F9 | #263043, #2B364A, #3A465C, #1D2636 |
  | Text | `--tx`, `--tx-ink`, `--tx-on-grey`, `--tx-sub` (muted), `--tx4` (decorative only) | #111827, #374151, #475569, #64748B, #A3ADBA | #E5E7EB, #CBD5E1, #B4BECC, #98A3B3, #6B7789 |
  | Accent text | `--accent` | #2563EB | #60A5FA |
  | Accent solid, under white text | `--accent-fill`, `--btn-a` | #2563EB | #2563EB |
  | Washes and borders | `--accent-soft`, `--accent-line` | #EFF6FF, #BFDBFE | #14213B, #1E3A66 |
  | States | `--gain*`, `--loss*`, `--warn*`, `--alert*` | text, soft wash, line and fill each | same set |

  Profit is green and loss is red in both themes.
- **Never** use `--accent` as a background under white text (it is light in the dark theme): use `--accent-fill`. Never hard-code white for text on a fill: use `--on-solid`.
- **Choosing the theme.**
  - The top-bar "Dark theme" toggle (`aria-pressed`) calls `applyTheme()` (`src/lib/theme.ts`). It sets `<html data-theme>`, writes the `twins_theme` cookie (one year, this browser) and fires `twins:theme`.
  - The root layout reads the cookie, so the server renders the chosen theme (no flash). `generateViewport` sets the browser chrome colour.
  - A canvas chart lists `useTheme()` in its effect dependencies to redraw.
  - The old localStorage key `twins-theme` is ignored on purpose.
- **Elevation in the dark** comes from surface steps and lines; shadows only separate floating layers. No gradients, glows or artwork.
- **Tests.** Every themed sweep runs in light and dark (`setTheme(page, "light" | "dark")` sets the cookie). The responsive/accessibility sweep runs both themes at 1440, 1280, 1024, 820, 390 and 320 px with axe colour contrast.
