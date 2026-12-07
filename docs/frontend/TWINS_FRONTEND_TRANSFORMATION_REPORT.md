# TWINS frontend transformation report

Date: 2026-11-17 (IST). Branch `feat/master-build`, HEAD `ef028ec`. Nothing was committed, pushed or deployed.

## Outcome

Every TWINS screen now draws from one design system (v2, "Terminal"): near-black layered surfaces, one orange accent, Inter / Inter Tight / JetBrains Mono, ruled data, restrained motion, and a light theme built to the same standard. The change was made at the level every screen shares (one stylesheet, ten UI modules, the shell), so all 48 views changed together, and then at the screens where hierarchy or navigation was weakest.

No route, API contract, permission, role rule, calculation or label of data provenance was changed. Live trading remains disabled.

Related documents: [design system](TWINS_DESIGN_SYSTEM.md), [audit](TWINS_UI_UX_AUDIT.md), [screen verification matrix](TWINS_SCREEN_VERIFICATION_MATRIX.md), [before and after screenshots](premium-ui/README.md).

## What changed

### Design system

- **Stylesheet rewritten** ([frontend/src/styles/desk.css](../../frontend/src/styles/desk.css)): 233 lines to 382, in eight numbered parts. Every existing class name still works, so no screen lost a style.
- **Tokens:** five surface levels, three line weights, a text-safe accent separate from the bright fill, a primary-button gradient, elevation tokens, motion tokens. Each has a dark and a light value. The administrator console swaps only the accent.
- **Typography:** Inter (interface), Inter Tight (headings), JetBrains Mono (figures, codes, labels). Self-hosted at build time.
- **New components:** `SectionPanel`, `Stat`, `Skeleton` shapes (`lines`, `rows`, `tiles`), `Drawer`, and three chart marks in `ui/viz` (`SplitBar`, `FractionBar`, `RangeMark`).
- **Icons:** 10 to 37, one per destination.
- **Layout utilities** replace inline styles: 232 inline `style` objects in 56 files became zero.

### Shell and navigation

- Rail regrouped with ruled workspace labels, one icon per screen, the Quant Lab's seven pages as indented children, a user chip with initials, and a collapse toggle (animated, session-long).
- **Phones and tablets get the full menu** in a drawer. Before, a phone could reach 5 of a trader's 23 destinations from the navigation.
- Exactly one destination is marked current.
- Theme button shows a sun or a moon; the account button is a person.
- Safety line restyled as a status bar; its wording is unchanged and it cannot be dismissed.

### Screens

Every screen changed through the shared layer: panels, section headers, tables, key-value lists (now ruled ledgers), badges, banners, buttons, fields, tabs, state boxes, dialogs, toasts, page headers and spacing.

Screens that were also restructured:

| Screen | Change |
|---|---|
| Overview | Key figures as tiles; "Needs your decision" and "Opportunities" lead; account facts moved beside recent activity |
| Outcomes & Performance, Learning Insights | Outcome split bar (wins, losses, breakeven as supplied); each metric with an interval shows the value inside it |
| Sign in | Centred card with accent rule and glow; same fields, messages and behaviour |
| Design gallery | Now shows tokens, typography, key figures, chart marks and loading shapes as well as the original components |
| All 56 files with inline styles | Layout expressed in system classes |

Screens **not** individually restructured: the other 40 or so views keep their existing content order and wording. They look and behave as part of the new system, but their layout decisions (what comes first, how a long page is divided) are as they were. The audit lists the two where that matters most: the Integration Hub's length and the long decimals in Paper Trading.

### Motion

Page blocks rise in sequence; tiles stagger; bars grow; the rail and drawer slide; dialogs and their backdrop fade in; toasts slide in with a draining bar; buttons press; the workflow strip underlines on hover. All of it is cut to a single frame under `prefers-reduced-motion`, which a test asserts. No animation library was added: the dependency list is unchanged.

## What was preserved

| Requirement | Evidence |
|---|---|
| No functionality removed | Every pre-existing unit and end-to-end test passes without a weakened assertion (results below) |
| Trading logic, risk calculations, database, RLS, authentication | No file outside `frontend/` and `docs/frontend/` was touched; within `frontend/`, no file under `src/bff`, `src/api`, `src/state`, `src/lib` or `src/nav` changed |
| API contracts | No schema, hook or route changed |
| Role-specific navigation | `Shell.test.tsx` (unchanged) still pins both roles' link lists; new tests pin the drawer to the same lists |
| Trader and administrator separation | Separate accents kept; `roles.spec.ts` unchanged and passing; a new test checks an administrator's phone menu holds no trader screen |
| Real versus FIXTURE distinction | Badges, banners and their wording unchanged; `ProvenanceBadge` untouched |
| Live trading disabled | Safety line and every PAPER banner unchanged |

## Test results

| Check | Before | After |
|---|---|---|
| Typecheck (`tsc --noEmit`) | clean | clean |
| Lint (`eslint .`) | clean | clean |
| Unit tests (Vitest) | 522 passed, 60 files | 540 passed, 62 files |
| End-to-end (Playwright, production build) | 577 passed (same tree, earlier on 2026-11-16) | 926 passed, 0 failed (28.9 min, final build) |
| Screens in the axe and overflow sweep | 35 views × 4 widths × 2 themes | 52 views × 6 widths × 2 themes |
| Screenshot audit | 192 views: 0 overflow, 0 axe, 0 console errors | 576 views (48 × 6 widths × 2 themes): 0 overflow, 0 axe, 0 console errors |

Three full runs were made. The first was 924 passed, 2 failed; both failures had one cause (the dialog closing animation, see below). The second, after that fix, was 926 passed. Two spacing rules were then added to the stylesheet, so the suite and the 576-view sweep were run a third time on the final build: the figures in this table are from that run.

New tests: 18 unit tests (design-system components, drawer, rail, navigation hierarchy, theme) and, end to end, 5 interaction tests plus 344 additional sweep cases.

Two tests were changed, both because the thing they describe changed on purpose: the rail unit test expects `data-rail="expanded"` after re-expanding, and the accessibility sweep's page and width lists grew. No existing assertion was relaxed.

## Problems found and fixed during the work

| Problem | Root cause | Fix |
|---|---|---|
| Gaps of 48 to 64px between form rows | New utility classes such as `mb-16` shared names with Tailwind utilities, which are emitted later and won | Spacing now uses Tailwind's own scale; the rule is in the design system document |
| Rail still 256px wide just after resizing to a tablet width (existing test) | The collapse animation also ran when a breakpoint was crossed | The rail animates only after the person has used its toggle |
| Phone drawer missing its child links and labels | Icon-rail rules at 1100px were not scoped to the rail | Scoped to `.rail`; tablets also get the menu button, since the icon rail hides child screens |
| "Skip to content" covering the new menu button after sign-in | The link showed on any focus | Shown for keyboard focus only |
| Two approval tests failed (strict-mode and contrast) | A closing animation kept the closed dialog rendered for 200ms beside the next dialog | Dialogs animate in only |
| Build failed with Geist | `next/font/google` in this Next version cannot parse Geist's file URLs | Inter, Inter Tight and JetBrains Mono |

## Limits and what was not done

- **No time-series charts.** No endpoint returns a series, and none was invented.
- **Visual review by eye covered a sample**: ten screenshots, listed per row in the matrix, some of them on a build one or two small stylesheet changes before the final one. Every view was checked by the automated rules; the other 566 screenshots were not looked at.
- **Some secondary buttons on phones are under 32px tall** (inline actions in banners and compact selects). All pass the 24px minimum that axe checks for WCAG 2.2 AA.
- **Browsers:** checks ran in headless Chromium only. Safari and Firefox were not run. The dialog and drawer entrance uses `@starting-style`, which older Safari and Firefox ignore (the drawer then appears without sliding).
- **Screen readers:** verified through roles, names and axe, not with VoiceOver or NVDA.
- **The rail choice is not remembered across reloads** (the lint rules allow browser storage for the theme only).
- **Per-screen layout** of most screens is unchanged; see "Screens" above.
- **Real backend:** the screens were exercised against the stub backend. The persistent local instance at `http://localhost:3300` runs an earlier build copy and was not rebuilt; run `bash tools/local-persistent/twins-local.sh build-frontend` and `up` to see the new design there.

## Files

- **Changed (63):** `frontend/src/styles/desk.css`, `frontend/src/app/layout.tsx`, `frontend/src/app/login/LoginForm.tsx`, `frontend/src/components/Shell.tsx`, `frontend/src/ui/{primitives,state,dialog,icons}.tsx`, 53 screen components (inline styles to classes; Overview, insights `shared`, desk `parts`, `DesignGallery` also restructured), `frontend/e2e/{fixtures,responsive-a11y.spec}.ts`.
- **New (3 source, 4 documents, screenshots):** `frontend/src/ui/viz.tsx`, `frontend/src/ui/system.test.tsx`, `frontend/src/components/ShellNav.test.tsx`; this report, the design system, the audit and the matrix; `docs/frontend/premium-ui/`.
- **Annotated:** `docs/frontend/design-system.md` (marked superseded).
- **Dependencies:** none added or removed.

## How to see it

```
cd frontend
npm run build && npm run prepare:standalone
npx playwright test                     # full suite, starts its own stub backend
TWINS_ENABLE_DESIGN_GALLERY=true …      # the gallery is at /design-system
```
