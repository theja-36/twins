# TWINS design system (v3, "Ledger")

One system for every TWINS screen, in both themes. It replaced v2 ("Terminal": near-black surfaces, an orange accent, mono labels) on 2026-11-17.

**Direction**, approved by the owner:

- **Product.** A private paper-trading desk for NSE options traders that turns Telegram signals and market data into evidence, decisions a human must approve, and recorded outcomes.
- **Character.** Exact, unhurried, accountable.
- **World.** A broker's contract note beside a market-watch list at 09:15 IST: white paper, black figures in ruled columns, blue ink only for the thing you act on.
- **Moments.** Each screen's one leading figure or chart carries the colour. Everything else is quiet.
- **Signature.** The provenance tag (fixture, simulated, paper, not available), set one way everywhere.

The visual reference for colour discipline and hierarchy is a professional broker interface. Nothing of another product's interface or branding is copied; the blue, the type and the layout are TWINS's own.

**Credit.** The audit, the five-line direction and the order of the passes follow [unslop](https://github.com/heydamir/unslop) by Damir Sokolovsky ([@heydamir](https://x.com/heydamir)), licensed CC BY 4.0.

Everything here lives in two places:

- **Tokens and classes:** [frontend/src/styles/desk.css](../../frontend/src/styles/desk.css), one stylesheet in eight numbered parts (tokens, base, shell, components, data visualisation, patterns, motion, responsive).
- **React components:** [frontend/src/ui/](../../frontend/src/ui/) (`primitives`, `state`, `table`, `badges`, `dialog`, `toast`, `viz`, `icons`) and the formatters in [frontend/src/lib/format.ts](../../frontend/src/lib/format.ts).

A live gallery of every component in both themes is at `/design-system` when `TWINS_ENABLE_DESIGN_GALLERY=true` (development and CI only).

## Rules

1. A screen never defines a colour, shadow, radius or duration of its own. It uses tokens and the classes below.
2. A screen never uses an inline `style` object for layout. The layout utilities and Tailwind's spacing scale cover it.
3. No figure is calculated in the browser. A chart mark is drawn by the stylesheet from a value the backend returned, and the same value is present as text.
4. Colour is never the only cue: every status has text.
5. **Colour never implies that a trade is approved, safe or profitable.** Green and red are for signed results (profit and loss, a change) and for system checks that passed or failed. Decision, order and position states are neutral tags.
6. FIXTURE, PAPER, SIMULATED and "not available" labels are part of the data. No restyling may hide or soften them.
7. The administrator console is marked by a darker sidebar and the "Administration console" label. A trader session and an administrator session must never look alike.
8. Money and prices show two decimals; the exact source value is never changed and stays on the element as its title (see Figures).
9. Less to read by default: a screen shows its title, its figures and its one next action; explanations sit one click away (see Content design).

## Content design

Every screen should make sense in three to five seconds. Write for that, then put the rest one click away. The full audit and the measurements are in [TWINS_CONTENT_SIMPLIFICATION_REPORT.md](TWINS_CONTENT_SIMPLIFICATION_REPORT.md).

**Always visible (never folded):** risk warnings and halts, failed or blocked checks, missing evidence (the "NOT AVAILABLE" tag and the name of what is missing), data provenance tags (PAPER, FIXTURE, SIMULATED), approval requirements, limits that were reached, navigation (back links and links to related records, via `PageHead links`), honest empty-state hints of 25 words or fewer, and the one action the screen exists for.

**One click away:** why something is missing, how a figure is defined or calculated, how to read a table, what a page is for, method notes, and the long tail of any note.

**Removed:** repeated statements already made by the safety line or a provenance tag, eyebrows, and timestamps written out twice.

Writing rules:

- Titles are short nouns in sentence case. No subtitle or intro paragraph under a page title.
- Cards: title, value or status, a short label, at most one action.
- Table headings are one or two words; numbers are right-aligned; the exact value goes in the title.
- Buttons are a verb and an object at most ("Approve", "Show older orders").
- Statuses are one or two words in a tag.
- A note's first sentence must stand alone, because it is the only part shown by default.

Mechanisms (all in [primitives.tsx](../../frontend/src/ui/primitives.tsx) and [state.tsx](../../frontend/src/ui/state.tsx)):

| Need | Use | Shows by default |
| --- | --- | --- |
| Page purpose | `PageHead` children | "About this page" |
| Standing note | `Banner` | Label + first sentence + "More" (plain-text notes only) |
| Long plain text anywhere inline | `Brief` | First sentence + "More" |
| Empty, unavailable or planned state | `DataRegion`, `PlannedPanel` | Tag + title + the reason (first sentence only when it is longer than 25 words) |
| Back and related-record links | `PageHead links` | Always shown above the title |
| Method, definition, how to read | `Explain` (`summary` defaults to "More info"; metric cards use "Definition") | The summary only |
| A section that only says "not available" | `Section folded` | The section title with Show/Hide |
| Load time | `LoadedAt` | "Updated HH:MM", full time in the title |

Notes that carry links, badges or code values are not split automatically; split them by hand, keeping the critical sentence first. Text that is folded stays in the DOM, so assistive technology reaches it through the summary control, and e2e tests open folded text with `openDetails(page)` from `e2e/fixtures.ts` before asserting it.

## Workstation compositions (v4)

Compose each screen for its workflow instead of stacking panels. Components are in [workstation.tsx](../../frontend/src/ui/workstation.tsx); the record header is `PageHead` with `status`, `facts` and `actions`. The full rationale is in [TWINS_WORKSTATION_REDESIGN_REPORT.md](TWINS_WORKSTATION_REDESIGN_REPORT.md).

- **Record header** on every product screen: the title, status tags (provenance, state), one line of identifying facts and the primary action. Back links go in `links`.
- **`KeyFigures`**: the few figures that summarise the screen, in one ruled strip. Counts of loaded rows say so in their sub-line.
- **`Split`**: analysis left, context rail right. Use `sideFirst` when the rail holds the primary action, so it comes first on phones.
- **`StepTrack`**: where a record stands. Map steps from the record's own state only; never predict a step.
- **`Meter`**: a used amount against its limit, both from the backend. A missing reading is a dashed track and an exceeded limit says "over limit" in words.
- **`Facts`**: in wide areas; the ruled `kv` ledger only in narrow rails.
- **`CheckGroup`**: evidence groups with neutral marks. The missing-evidence group is dashed and never folded.
- **Class names:** never reuse an existing class name (`.meter` was taken; the limit meter is `.lmeter`).

## Colour tokens

Every token has a light and a dark value. Every text pair meets WCAG AA (4.5:1 or better) and is checked by axe in the end-to-end suite, in both themes, including tags on hovered and selected table rows (the hardest case: a tag's own wash over the selection wash over the hover fill).

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `--bg` | `#f6f7f9` | `#0f1115` | Page |
| `--s1` | `#ffffff` | `#15181d` | Card, panel, table, input |
| `--s2` | `#f2f4f7` | `#1a1e24` | Subtle fill: hover, inset tile, segmented track |
| `--s3` | `#e9ecf1` | `#20252c` | Raised: chip, bar track, avatar |
| `--s4` | `#dfe3e9` | `#2a3038` | Pressed |
| `--rail-bg` | `#fbfcfd` | `#121418` | Trader sidebar, drawer, phone bar |
| `--line` / `--line2` / `--line3` | `#e4e7ec` / `#d3d8df` / `#b9bfc9` | `#242930` / `#30363f` / `#444b56` | Hairline / control border / strong |
| `--tx` / `--tx2` / `--tx3` | `#111827` / `#4b5565` / `#5f6779` | `#e8ebf0` / `#a7aebb` / `#8b93a0` | Primary / secondary / muted (meta, captions) |
| `--tx4` | `#9aa1ad` | `#565d69` | Decorative only, never text that must be read |
| `--accent` | `#1d5fc4` | `#6ea8f7` | TWINS blue as text: links, the selection, the one key figure |
| `--btn-a` / `--btn-b` | `#1d5fc4` / `#1a54ad` | `#2563c9` / `#2e6fd8` | Primary button fill / hover, with `--btn-ink` white text |
| `--heat` | `#2f6fd6` | `#4f8fef` | Fill for chart marks and bars |
| `--gain` / `--loss` | `#0a6532` / `#c42b26` | `#43c381` / `#f47a74` | Signed results; passed and failed checks |
| `--warn` | `#734b00` | `#e3ab3c` | Caution: FIXTURE, SIMULATED, stale data |
| `--alert` | `#b8231f` | `#f68b86` | Critical: errors, halts, danger actions |
| `--dec` / `--ord` / `--pos` | neutral (`--tx2`) | neutral | Decision / order / position tags, deliberately colourless |

Each semantic colour has a `-bg` companion (a low-alpha wash) for tags and banners. `--accent-soft` and `--accent-line` are the accent's wash and hairline.

**Administrator console.** Under `html[data-role="admin"]` the sidebar and the menu drawer get their own dark token scope: on the light theme the sidebar is dark (`#14171c`), on the dark theme it is deeper than the page (`#0a0b0e`). The role chip reads "Administrator" in the accent and the sidebar names the "Administration console". The accent itself is the same blue for both roles.

## Typography

| Role | Face | Size / weight |
| --- | --- | --- |
| Interface, headings and figures | Inter, tabular lining numerals for figures | Body 14px / 400; h1 28px / 500 (24px on phones); h2 15px / 500; h3 14px / 500; key figures 28px / 500 |
| Identifiers, codes, provenance tags | JetBrains Mono | 11 to 13px / 400 |

Weights are 400 and 500, with 600 only for the wordmark and banner labels. Labels and table headers are sentence case; nothing is tracked uppercase. Fonts are self-hosted by `next/font` at build time; the browser requests no font from a third party. Helpers: `.small` 13px, `.xs` 12px, `.muted`, `.tx2`, `.fig` (24px figure), `.fig-l` (28px), `.lead`.

## Figures

Formatters in `lib/format.ts`, components in `ui/badges.tsx`. Values arrive as decimal strings and are handled as strings: nothing passes through floating point.

| Kind | Formatter | Component | Display |
| --- | --- | --- | --- |
| Money | `formatMoney` | `MoneyValue`, `PnlValue` | `₹ 21,00,000.50`: Indian grouping, two decimals, non-breaking space after the symbol |
| Price, cost, level | `formatPrice` | `PriceValue` | `100.05`: two decimals |
| Quantity, lots | `formatQty` | `QtyValue` | `4,500`: every significant digit, trailing zeros removed, never rounded |
| Ratio, rate, version | `formatDecimal` | `NumberValue` | Exactly as supplied |

Two-decimal display rounds half away from zero on the digits (`roundDecimalString`). Whenever the display differs from the source in any digit or in scale, the component carries the exact value as its title, for example `Exact value 100.0500000000000000`. Signed results show an arrow, a sign and a colour together.

## Spacing, shape, elevation

- **Spacing** is on the 4px grid, from Tailwind's scale: `mt-1` (4px), `mt-2` (8px), `mb-3` (12px), `mb-4` (16px). Panels pad 20px, tiles 16px. Page gutter `--gutter`: 32px, 24px from 1100px down, 16px on phones.
- **Radius:** `--radius` 12px (panels, cards), `--radius-s` 8px (buttons, inputs, nav rows), `--radius-xs` 6px (tags). Provenance tags 4px. Nothing is a pill.
- **Elevation:** light theme `--shadow` (`0 1px 2px` at 5%) on panels and `--shadow-pop` on dialogs, toasts and the drawer. Dark theme uses surface steps and hairlines only. No glows, no coloured shadows, no gradients except the skeleton sweep.

**Do not define a class in `desk.css` whose name Tailwind also uses.** Tailwind's utilities are emitted after `desk.css` and win.

## Layout utilities

| Class | Meaning |
| --- | --- |
| `.grid`, `.g2`, `.g2.even`, `.g3`, `.g4` | Page grids. `.g2` is 1.55 : 1, `.g2.even` is 1 : 1. `.g2` and `.g3` become one column at 1100px, `.g4` two |
| `.vstack` (+ `.tight`, `.loose`, `.g14`, `.g22`) | Vertical stack with a gap |
| `.row` (+ `.g6`, `.g14`, `.nowrap`) | Wrapping row |
| `.cluster` (+ `.base`, `.end`, `.g10`, `.right`, `.nowrap`) | Wrapping row, items centred (or on the baseline or bottom) |
| `.spread` | Row with its ends pushed apart |
| `.plain`, `.plain.rows-gap`, `.bullets` | Lists without markers, with a gap, or with compact bullets |
| `.wrap-any`, `.pre` | Break anywhere (hashes), preserve line breaks |

## Components

| Component | React | Class | Notes |
| --- | --- | --- | --- |
| Page header | `PageHead` | `.pagehead` | Title and one purpose paragraph. No eyebrow: the breadcrumb names the workspace |
| Section | `SectionPanel` (also `Section` in `desk/parts` and `insights/shared`) | `.panel` + `.phead` | A region named by its own h2, with an aside on the right. No index chips |
| Inset tile | `Panel flat` | `.panel.flat` | Nested facts on the subtle fill |
| Key figure | `Stat` | `.stats` > `.stat` (+ `.hot`) | Label, figure as supplied, one line of context. `hot` puts the accent on the figure that needs action |
| Facts | n/a (markup only) | `dl.kv` (+ `.stack` on phones) | Ruled ledger: label left, value right in tabular numerals |
| Table | `DataTable` (+ `wide`) | `.tblwrap` > `table` | Focusable scroll region, sticky sentence-case head, figures right-aligned, row hover, selected row in the accent wash |
| Buttons | `Button` (`primary`, `ghost`, `danger`), `IconButton` | `.btn`, `.iconbtn` | 36px (38px on phones). Primary is a flat blue fill. Press scales to 0.98. `aria-busy` shows a spinner |
| Fields | `Field` | `.field` > `.input` | 36px, label always visible, blue focus ring, error linked with `aria-describedby` |
| Segmented control | n/a | `.tabs`, `nav[aria-label$="sections"]`, `.btn[aria-pressed]` | Tabs, section switchers, filter chips |
| Workflow tag | `DecisionStatusBadge`, `OrderStatusBadge`, `PositionStatusBadge` | `.badge.b-dec`, `.b-ord`, `.b-pos` | Neutral, with a dot. Never green or red |
| Provenance tag | `ProvenanceBadge`, `AvailabilityBadge`, `.src` | `.b-fix`, `.b-live`, `.b-na`, `.src` | The signature: mono, 4px radius. FIXTURE and SIMULATED in caution amber; "not available" dashed |
| Other tags | n/a | `.b-ok`, `.b-warn`, `.b-alert`, `.b-neutral`, `.fresh`, `.verdict` | Passed check, caution, critical, neutral, freshness, verdict |
| Signed result | `PnlValue` | `.pl.gain`, `.pl.loss`, `.pl.flat` | Arrow, sign and colour together |
| Figures | `MoneyValue`, `PriceValue`, `QtyValue`, `NumberValue` | `.num` | See Figures |
| Banner | `Banner` (`warn`, `info`) | `.banner` | Standing notes (PAPER, FIXTURE, RESEARCH ONLY) with a 3px bar: amber caution, blue information |
| Data states | `DataRegion`, `PlannedPanel` | `.state` (+ `.warn`, `.err`) | Eight states from one value: LOADING, READY, EMPTY, STALE, ERROR, DENIED, UNAVAILABLE, PARTIAL |
| Loading | `Skeleton` (`lines`, `rows`, `tiles`) | `.skel` | Shaped like what is coming, with a slow low-contrast sweep |
| Tooltip | any element with `data-tip` | `[data-tip]` | Shows on hover and keyboard focus. Used on chart marks, which also carry the value as text |
| Dialog | `Dialog` | `.dlg` | Native `<dialog>`: focus trap, Escape, focus return. Fades and rises in; closes at once, so two dialogs are never exposed together |
| Drawer | `Drawer` | `.drawer` | Native `<dialog>` side sheet that slides in |
| Toast | `ToastProvider`, `useToast` | `.toasts` > `.toast` | Polite region bottom right; errors assertive, top right. A draining bar shows the six seconds |

## Data visualisation

React: [frontend/src/ui/viz.tsx](../../frontend/src/ui/viz.tsx).

| Mark | Component | Input | How it is drawn |
| --- | --- | --- | --- |
| Parts of a whole | `SplitBar` | A count per part | Each segment's `flex-grow` is its own count; nothing is summed. Each segment shows "name: count" on hover |
| A rate | `FractionBar` | One value on a 0 to 1 scale | Width is `--v × 100%`, clamped by CSS. Focusable, with its label as a tooltip |
| A value in its interval | `RangeMark` | Value, lower, upper | Position computed by CSS `calc()` from the three numbers. Focusable, with its label as a tooltip |

One accent per chart: the series that matters is `--heat`; others sit in neutral steps (`--tx3`, `--line3`, `--tx4`). Green and red appear only when a series is a gain or a loss. Marks grow in once (500ms) and never loop. Every mark has an accessible name that states its numbers, and a visible legend or caption with the same numbers.

TWINS has no time-series chart because no endpoint returns a series. When one exists, it belongs in `.chart`: a `--heat` line that draws in once, a `--line` grid and mono `--tx3` axis labels.

## Navigation

- **Sidebar (wider than 1100px):** 256px, grouped by workspace under sentence-case labels, one 16px line icon per destination (`iconFor` in `ui/icons`). Rows are 34px with 2px between them. The current destination has the subtle fill, a blue icon and a 2px blue marker. The Quant Lab's pages are indented children. A toggle collapses the rail to 68px; the choice lasts for the session.
- **Icon rail (721 to 1100px):** automatic, with the menu button.
- **Phones (720px and below):** a bottom bar with one entry per workspace and a menu button for the full role menu in a drawer.
- **All three are built from the role registry** ([frontend/src/nav/registry.ts](../../frontend/src/nav/registry.ts)). A destination the role may not see is never rendered.

## Motion

One easing curve, `--ease` = `cubic-bezier(.22, 1, .36, 1)`, and three durations.

| What | Duration | Notes |
| --- | --- | --- |
| Hover, press, toggles (`--d1`) | 140ms | Colour or surface step; press scales to 0.98 |
| Tabs, menus, tooltips, dialogs (`--d2`) | 200ms | Fade with an 8px rise |
| Page content, drawer, rail, chart marks (`--d3`) | 320ms | A new screen fades and rises 8px in at most four steps, 40ms apart |

Only colour, background, border, opacity and transform are animated. Nothing loops except a busy button's spinner and a loading skeleton. Motion never delays a figure: every value is readable from the first frame. Under `prefers-reduced-motion: reduce` every animation and transition is cut to one frame; a test asserts this.

## Breakpoints

| Width | Layout |
| --- | --- |
| Above 1100px | Full sidebar, multi-column grids |
| 721 to 1100px | Icon rail and menu drawer; `.g2`, `.g2.even` and `.g3` one column |
| 720px and below | No rail; bottom bar and menu drawer; 16px inputs; stacked dialogs |
| 480px and below | `dl.kv.stack` stacks label over value |
| 400px and below | Breadcrumb hidden |

Supported and tested widths: 1440, 1280, 1024, 820, 390, 320.

## Accessibility

- Focus ring: 2px solid `--focus`, 2px offset, on every interactive element; inputs add a 3px accent wash.
- Skip link is the first tab stop and appears for keyboard focus only.
- Tables are labelled, focusable scroll regions; a wide table scrolls inside itself, never the page.
- Dialog and drawer use the native element, so focus is trapped and returned.
- Touch targets on the bottom bar are at least 44px.
- The suite runs axe (WCAG 2.0, 2.1 and 2.2 A and AA, including contrast) on every screen at six widths in both themes.

## Adding a screen

1. Start with `PageHead`, then a `.grid` of `Section`s.
2. Put key numbers in `Stat` tiles, facts in `dl.kv`, rows in `DataTable`, figures in `MoneyValue`, `PriceValue` or `QtyValue`.
3. Wrap every data region in `DataRegion` with the state from `deriveState`.
4. Add the path to `BY_PATH` in `ui/icons.tsx` if it needs its own icon.
5. Add the route to the page list in `frontend/e2e/responsive-a11y.spec.ts`.
