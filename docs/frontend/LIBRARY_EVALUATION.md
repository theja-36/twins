# Open-source UI and motion libraries — evaluation (22 Nov 2026)

Owner directive "Complete premium visual redesign", section 3. Checked with `npm view` on 22 Nov 2026 against this frontend: Next 15.5.29, React 19.3.1, Tailwind 3.4 (preflight off,
tokens in `src/styles/desk.css`), native `<dialog>` modals and drawer, a strict CSP (no inline `<style>` elements; style attributes allowed), and the axe sweep in `e2e/responsive-a11y.spec.ts`.
Supply-chain rule kept from earlier stages: a new package is pinned exactly to a release at least about three months old.

| Library | Latest seen | Licence | React 19 | Maintained | Size / performance | What TWINS already has | Decision |
|---|---|---|---|---|---|---|---|
| **lucide-react** | 1.77.0 | ISC | yes (peer `^19`) | yes (modified 20 Nov 2026) | per-icon ES modules, tree-shaken; ~50 icons used, each a few hundred bytes gzipped; no dependencies | 50 hand-drawn SVG paths in `src/ui/icons.tsx` | **Adopted** at **1.33.0** (19 Aug 2026, the newest release ≥ 3 months old). One consistent, professionally drawn line set that matches the reference; kept behind the existing `Icon name="…"` API so no screen changed |
| motion (Framer Motion) | 14.14.0 | MIT | yes | yes | `motion/react` with layout animation is tens of KB gzipped even with `LazyMotion` | CSS keyframes and transitions for 8 of the 10 targets (page, card, button, tooltip, modal, drawer, notification, chart) | **Not adopted.** The two missing targets (KPI count-up, sliding tab indicator) were written in ~60 lines (`src/ui/motion.tsx`); a large animation runtime for two effects would slow every page |
| @formkit/auto-animate | 0.10.2 | MIT | n/a (DOM) | yes | ~2 KB | keyed CSS entrance animations | **Not adopted**: duplicates the CSS entrances; list reordering is rare here |
| shadcn/ui | (copy-in code, no package) | MIT | yes | yes | depends on Radix + Tailwind preflight + its own token names | a complete, axe-verified component layer used by 57 routes | **Not adopted as code.** It would mean rewriting every screen and re-enabling Tailwind preflight (which resets the whole stylesheet). Its patterns (cards, tabs, menus) informed the v5 components instead |
| @radix-ui/react-dialog / dropdown-menu / tooltip | 1.3.1 / 2.2.1 / 1.4.1 | MIT | yes | yes | ~100–140 KB unpacked each, plus shared primitives | native `<dialog>` (browser focus trap, Escape, inert background, focus return), a disclosure account menu, CSS tooltips | **Not adopted**: the native elements already pass the accessibility tests; Radix would add weight and a second way to build the same dialogs |
| @tanstack/react-table | 9.3.1 | MIT | yes (`>=18`) | yes | headless, ~15 KB gzipped | `DataTable` with typed columns, scroll region, sticky header | **Not adopted**: sorting of loaded rows was added to `DataTable` in ~30 lines (`sortValue` per column, `aria-sort`); paging stays server-side where the API offers a cursor |
| Charts | — | — | — | — | — | Lightweight Charts 5.2.1 (already the one chart library) | **Kept**; no second chart library |
| Fonts | — | — | — | — | — | `geist` 1.9.2 (OFL-1.1), added in v5 | **Kept** |

Result: one new runtime dependency in this phase (`lucide-react`), none duplicated. Details of each decision are in the table; nothing was installed and then left unused.
