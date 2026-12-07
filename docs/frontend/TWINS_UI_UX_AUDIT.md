# TWINS UI and UX audit

Audit of the frontend as it stood before the v2 design system, made on 2026-11-16 from the code and from 192 screenshots of every screen (48 views, two widths, both themes) rendered against the end-to-end stub backend. Each finding states what was observed, why it matters, and what was done.

## Scope

- 34 registered screens, 4 detail routes, the account page, the sign-in page, the design gallery and the two "not available to you" pages: 48 views in all.
- 86 component files (about 8,000 lines), one stylesheet (`desk.css`, 233 lines), 10 shared UI modules.

## What was already sound

These were kept as they were.

- **One stylesheet with colour tokens**, a dark and a light theme, and a separate accent for the administrator console.
- **Eight data states from one component** (`DataRegion`): loading, empty, error, denied, unavailable, stale and partial states exist on every data region and explain themselves in words.
- **Honest labelling**: FIXTURE, PAPER, "not available" and "not computed" are shown wherever they apply; LIVE is never drawn as live.
- **Accessibility baseline**: the 192 baseline views had no axe violations, no sideways page scroll and no console errors.
- **Role separation** comes from one registry; the shell only renders what the role may see.

## Findings

Severity: **High** blocks a task or misleads; **Medium** slows or confuses; **Low** is polish.

### Navigation

| # | Finding | Severity | Resolution |
|---|---|---|---|
| N1 | **Most screens could not be reached from the phone navigation.** The bottom bar links to the first screen of each workspace: 5 of a trader's 23 destinations. The Integration Hub, Alerts and every Quant page had no navigation entry on a phone | High | A menu button opens the full role menu in a drawer on phones and tablets |
| N2 | **Ten icons for 34 screens.** Ten screens shared the database icon and seven the compass; the collapsed tablet rail was a column of identical glyphs | High | One icon per destination (37 icons in the set); unknown paths fall back to the workspace icon |
| N3 | **A flat list of 23 links.** The seven Quant pages sat at the same level as their parent | Medium | Screens under another screen's path are drawn as indented children |
| N4 | **Two destinations marked current** on every Quant child page (the child and the Quant Lab) | Medium | Exactly one is current; a detail route still marks its parent |
| N5 | **The rail could not be collapsed** on a wide screen | Low | Toggle to a 68px icon rail, animated, kept for the session |
| N6 | **The theme and account buttons used the same sun-like icon**, and the theme icon did not change with the theme | Medium | A person icon for the account; sun or moon according to the theme it switches to |
| N7 | **The skip link appeared on any focus**, including focus that follows a pointer action, where it would sit over the first control of the top bar | Low | Shown for keyboard focus only |

### Information hierarchy

| # | Finding | Severity | Resolution |
|---|---|---|---|
| H1 | **The Overview buried its key numbers.** Pending decisions was one line of text; opportunity counts were a three-row list; account facts came first | Medium | Key figures as tiles; "Needs your decision" and "Opportunities" lead; account facts moved down |
| H2 | **Key-value lists spanned wide panels with nothing connecting label to value**, up to 1,000px apart | Medium | Ruled ledger rows |
| H3 | **Every panel looked the same**: one surface, one border, a bracketed number | Low | Layered surfaces, an accent index chip, a ruled header with the aside on the right |
| H4 | **A single-choice filter was a full-width select**, 1,000px wide for "Open and closed" | Low | Selects are capped at 30rem (full width on phones) |
| H5 | **Page headers were tall** (about 170px before any content) | Low | Compact header, 30px title |
| H6 | **"Not computed" was set in the mono face** at figure size, reading like a value | Low | Missing values use the interface face, smaller and muted |

### Consistency and duplication

| # | Finding | Severity | Resolution |
|---|---|---|---|
| C1 | **232 inline `style` objects in 56 files**, 102 distinct. The same flex row was written out eleven times | Medium | All replaced by layout utilities and Tailwind's spacing scale. No inline `style` object remains; the four `style` props left pass a value to the stylesheet (three chart marks, one skeleton width) |
| C2 | **Two `Section` components** (`desk/parts` and `insights/shared`) with the same markup and different spacing | Medium | Both delegate to one `SectionPanel` |
| C3 | **Classes defined and never used**: `.chart`, `.meter`, `.ladder`, `.tl`, `.search`, `.sect`, `.rows`, `.drow` | Low | Visualisation classes kept and documented; the unused search box style removed |
| C4 | **Operations Centre fields had their own input styling** with no focus treatment | Low | Same field background, border and focus ring as every other input |
| C5 | **Class names that collide with Tailwind utilities** take Tailwind's value, because Tailwind is emitted after the stylesheet | Medium | Found during this work (`mb-16` rendered as 64px). Spacing now uses Tailwind's scale; the rule is documented |

### Data visualisation

| # | Finding | Severity | Resolution |
|---|---|---|---|
| V1 | **No visual encoding of any quantity.** Every figure was text in a table or a card | Medium | Three marks drawn from supplied values: outcome split, fraction bar, value-in-interval |
| V2 | **No time-series chart.** No endpoint returns a series (no equity curve, no price history) | Not a frontend defect | Not built: a chart would need invented data. Chart frame and tokens are documented for when a series exists |

### Interaction and feedback

| # | Finding | Severity | Resolution |
|---|---|---|---|
| I1 | **One skeleton shape** (three lines) for tables, tiles and text alike | Low | `lines`, `rows` and `tiles` shapes |
| I2 | **The dialog backdrop appeared abruptly** while the dialog itself animated | Low | Backdrop fades and blurs in with the dialog. A closing animation was tried and removed: it left the closed dialog exposed beside the next one for 200ms |
| I3 | **Toasts gave no sense of how long they stay**, and errors stacked with confirmations | Low | A draining bar; errors in their own region at the top right |
| I4 | **A busy button changed only its label** | Low | `aria-busy` shows a spinner |
| I5 | **Hover and press states were colour only** | Low | 1px press, hover elevation on linked tiles, an underline sweep on the workflow strip |

### Responsive and mobile

| # | Finding | Severity | Resolution |
|---|---|---|---|
| R1 | See N1 | High | |
| R2 | **Inputs were 14px on phones**, which makes iOS zoom the page on focus | Medium | 16px inputs at 720px and below |
| R3 | **Buttons were about 30px tall on phones** | Low | 38px on phones; the bottom bar stays at 44px or more |
| R4 | **Toasts on phones sat under the bottom bar** | Low | Raised above it, full width |
| R5 | **Only four widths were tested** (1440, 820, 390, 320) | Medium | 1280 and 1024 added |

### Accessibility and test coverage

| # | Finding | Severity | Resolution |
|---|---|---|---|
| A1 | **17 views were outside the automated accessibility sweep**: Data Providers, the Integration Hub, all eight Quant pages, the Operations Centre, News Source Approvals, AI Governance, Integration Experts, Marketplace Review, Platform Datasets and the trader's "not available" page | Medium | All added: every screen, six widths, both themes |
| A2 | **Reduced motion was honoured by one rule but not tested** | Low | A test asserts no animation or transition exceeds one frame |
| A3 | **No test that the phone menu respects role separation** (there was no phone menu) | — | Added for both roles |

## Not changed, by decision

- **Navigation labels, routes, permissions and API calls.** No route, contract, permission or query was altered.
- **Figures.** Values are shown exactly as returned, including long decimals such as `2250.00000000`. Shortening them is a display rule the product owner should set, because a rounded quantity is a different statement.
- **The notification inbox.** The backend has none; the dialog still says so.
- **Persisting the rail choice.** The frontend's lint rules allow browser storage for the theme only.
- **Unused pattern classes** (`.sect`, `.rows`, `.drow`): harmless, left in place.

## Open observations for the product owner

1. **Long decimals** in quantities and fill prices (up to 16 places) dominate the Paper Trading tables. A display precision per instrument type would help, with the exact value on hover.
2. **The Integration Hub is one very long page** (catalogue, connections, readiness, verification, news, AI, experts, marketplace). Splitting it into sections with their own addresses, as the Quant Lab is, would make it easier to use; that changes routes and tests, so it was not done here.
3. **Search** across screens does not exist. The top bar has room for it.
