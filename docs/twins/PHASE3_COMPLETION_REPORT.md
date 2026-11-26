# TWINS Phase 3 completion report (26 November 2026)

*Owner directive "TWINS PHASE 3 — complete premium UI/UX transformation" (26 Nov 2026). Branch `feat/master-build`. **Nothing is committed, pushed or deployed.** The persistent instance (:3180) and its database were not touched; no migration was added or applied; no provider was called, no message was sent and no paid Actor was run. Every screen result below comes from the production build on the spare port 3170 against the SYNTHETIC stub backend (4070), never from real data.*

## 1. The honest summary

Phase 2 delivered a global restyle. Phase 3 rebuilt the **layout and hierarchy** of the screens where the trading work happens, on a new set of shared layout components. It did **not** rebuild every screen.

| Layout status | Screens | Count |
|---|---|---|
| **REDESIGNED** (layout and hierarchy rebuilt) | Decision detail, Signals, Trading (`/paper`), Portfolio, Performance, Capital & Risk, Approval Center, Decision History, Research workspace, Opportunities list | **10** |
| **PARTIAL** (a new structural element added; the rest kept) | Opportunity detail (trade-plan hero), Market Intelligence (new option chain panel), Platform overview (attention queue), Trader Management (metric strip + activity rail), trader Home (action items first) | **5** |
| **SYSTEM-ONLY** (shared styles only; **not** counted as redesigned) | the other 32 screens: Settings, Learn, Learning Insights, Alerts, Account, Integration Hub, Research list, Playbooks and playbook detail, Telegram Channels, Data Providers, Quant Lab and its 8 tools, Users & Access, Alerts & Notifications, Operations Centre, Workers & Queues, Audit Trail, Data Sources, News Source Approvals, AI control centre, Integration Experts, Marketplace Review, Platform Datasets, Distribution | **32** |

Per screen, with what changed, the responsive/accessibility result and the screenshots: [PHASE3_SCREEN_MATRIX.md](PHASE3_SCREEN_MATRIX.md).

## 2. What the audit found (before any change)

From the route registry (43 routes + 4 detail pages), the components and the 61-screen "before" capture:

| Finding | Where | Phase 3 answer |
|---|---|---|
| The decision screen did not show the trade itself (instrument, side, entry, stop, targets) before the paperwork | Decision detail | trade hero with the price ladder and key figures; decision actions in a sticky rail |
| Everything was a flat stack of equal-weight sections | most detail screens | one hero, a main column, a sticky action rail, records in tabs |
| Tables too wide to read (11–14 columns, sideways scroll on laptops) | Trading, Opportunities | consolidated stacked cells (7–8 columns), no sideways scroll |
| The trader's Home put the P&L above what was waiting for them | Home | waiting approvals and open positions first |
| The administrator's landing page showed health only, not what needed them | Platform overview | "Needs your attention" queue, each item linked to where it is resolved |
| No option chain anywhere, though the feed stores one | Market Intelligence | option chain panel on a new read-only route |
| Key numbers as large tiles that pushed the content below the fold | most screens | compact metric strips |

## 3. The unified component system (v9)

New: `frontend/src/ui/trading.tsx` and `frontend/src/styles/v9.css` (imported after v8). Same palette and rules as v8: `#FFFFFF`/`#F8FAFC` surfaces, `#2563EB` accent, `#111827` text, `#E5E7EB` lines, Geist, thin borders, subtle shadows, 150–200 ms transitions, light only, no gradients, glows or art in the new components. `#64748B` only on `#FFFFFF`/`#F8FAFC`; `#475569` on tints.

| Component | Purpose | Accessibility |
|---|---|---|
| `TradeIdentity` | side pill, instrument, contract, exchange, status, one meta line | text, never colour alone |
| `TradeLevels` | stop, entry (or range) and targets on one scale with exact prices; a SELL reads mirrored so "towards profit" is always left to right | the ladder is `aria-hidden`; a caption lists every level and price; display geometry only, no figure derived |
| `MetricStrip` | the screen's figures at a glance | a named group, each figure a named group |
| `TabPanels` | records that do not need to be on screen at once | WAI-ARIA tabs: arrows, Home, End, roving tab stop; one panel rendered |
| `WorkArea` | main column + sticky 340 px rail; one column under 1100 px with the rail first | rail is a named `complementary` landmark |
| `Card` | section with a header row (title, count, actions) | `section` labelled by its heading |
| link tabs, filter bar, segmented control, link list | sections that are their own URL; list filters; rail links | `aria-current`, `aria-pressed`, 36 px targets |

Rule kept from earlier phases: **the frontend calculates nothing financial.** The strips, heroes and ladders only place and label values the server sent.

## 4. Admin and Trader workspaces

**Trader** (redesigned): Signals, Trading, Portfolio, Performance, Capital & Risk, Approval Center, Decision History, Decision detail; Home re-ordered. The trader's flow now reads: what is waiting (Home, Signals, Approval Center) → the trade (decision hero) → the decision (rail) → the position (Trading, Portfolio) → the result (Performance).

**Admin** (redesigned or partial): Opportunities list, Research workspace, Market Intelligence (option chain), Platform overview (attention queue), Trader Management. The other administrator screens are SYSTEM-ONLY (§1).

Admin/Trader separation, tenant isolation and permissions are unchanged: no route, guard, permission or BFF rule was relaxed. The new route is `quant:read` (the same permission as the other Quant Lab reads).

## 5. Backend and data

| Change | Detail |
|---|---|
| New read-only route `GET /quant/options-chain?key=` | one expiry of the owner feed's stored chain snapshot, strike by strike, with the shared chain analysis (put-call ratios, max pain, call and put walls, ATM strike and IV, expected move) and each strike's share of its side's open interest; `key` validated; no network call; a missing value is null, never estimated |
| Contract catalogue | `quant.optionChain` (catalogue parity counts updated) |
| BFF | strict relay schema `OptionChainRelay`; allow-list +1 |
| Database | **no migration, no schema or data change** |

Real-data note: the live Kite chain on file (19 Nov) carries **no implied volatility** (0 of 88 rows), so on :3180 the chain will show IV as unavailable, and the snapshot is stale (the panel says how old it is).

## 6. Test results

All runs are on 26 Nov 2026, on the uncommitted tree. "Synthetic" means fixtures, the stub backend or test doubles, never a real provider.

| Suite | Result | When |
|---|---|---|
| Typecheck (root `tsc -b`) | clean | after the last change outside `frontend/` |
| Root unit | **5 372 passed, 0 failed** (371 files; +2 for the option chain view) | same |
| Integration, fresh 90-migration throwaway database | **1 940 passed, 0 failed, 57 skipped** (171 files; the same standing skips as Phase 2) | same |
| Frontend typecheck, lint | clean, 0 problems | after the last change |
| Frontend unit | **819 passed, 0 failed** (98 files) | after the last change |
| Build (Next.js production, standalone) | succeeded | after the last change |
| Browser, FULL suite (Chrome, production build on :3170, stub on :4070) | **761 passed, 0 failed** (20.6 min): Phase 2's 753 + the 8 new Phase 3 tests | after the last change |
| Responsive + accessibility | part of the full suite: 70 sweep pages × 6 viewports (1440 down to 320 px), axe WCAG 2.0/2.1/2.2 A + AA including colour contrast, no sideways page scroll; every page passes | after the last change |

The run before the last change had 753 passed / 8 failed: Performance (outcomes section) scrolled sideways at every width because the new work-area column grew to a wide table's width, and the Market option chain's scroll box was not focusable and its expiry picker did not fit a 320 px phone. All three were fixed, and the complete browser suite was run again on a fresh build (the result above).

Browser tests added: `frontend/e2e/phase3.spec.ts` (8 tests covering: decision hero, tabs by keyboard, phone order, opportunity and research heroes, signal rows and rail, option chain, attention queue, performance link tabs, Capital & Risk strip, approval queue, opportunity quick views; axe on each). Existing specs updated only where the layout genuinely moved content: the decision records now need a tab click (`strategies.spec.ts`, `control.spec.ts`). No assertion was weakened.

Defects found and fixed during Phase 3 (each caught by a test):

| Found by | Defect | Fix |
|---|---|---|
| axe `dlitem` (browser) | the metric strip put `role` on a `<dl>`, which hides its list semantics | strip rebuilt as named groups with label and value |
| axe `target-size` | rail lesson links 17 px tall | 36 px link rows |
| axe `label-content-name-mismatch` | "Open" buttons named "Learning Insights" | the visible link text is the name |
| unit + browser | new labels duplicated text that tests (and screen-reader users) look up ("Capital in force", "Max daily loss", "grants no approval", "not linked to a decision here", "RESEARCH INCOMPLETE") | distinct wording |
| browser | research tables squeezed by the new rail | technical details moved below the work area, full width |
| full browser run (responsive sweep) | the work-area main column grew to a wide table's width (Performance outcomes scrolled sideways at every width) | the column is `minmax(0,1fr)`; wide tables scroll inside their own box |
| full browser run (responsive sweep) | option chain: scroll box not focusable; expiry picker wider than a 320 px phone | focusable named region; the picker stacks its label |
| screenshot review | a rail taller than the window kept its lower part below the fold while sticky | on wide screens the rail scrolls on its own (focusable) |
| unit | Portfolio lost the "oldest price" time in the Unrealised figure | restored |
| lint | `Math` in the chain panel, non-null assertions in the ladder | removed |

## 7. Screenshots

- Before (Phase 2 build, 61 screens, desktop + phone): `docs/twins/screenshots/phase3/before/`
- After (final Phase 3 build, same screens and viewports): `docs/twins/screenshots/phase3/after/`

Both sets are taken on the stub backend (synthetic data) and carry the same file names, so each pair compares directly.

## 8. Limitations and what is not done

| Item | Why |
|---|---|
| 32 screens are SYSTEM-ONLY | not rebuilt in Phase 3; listed by name in §1 and the matrix |
| Deployment | needs your explicit yes. **The working tree also carries the undeployed Phase 1 and 2 work**, including migrations 0086–0089 and the role scripts; deploying Phase 3 from this tree deploys those too (backup, `up`, API + worker + web restart) |
| Real-data verification | every result is on synthetic stub data; no redesigned screen has rendered real data |
| Implied volatility | the provider sends none; TWINS's own IV waits on D9 |
| Preview | the preview runs on the stub backend, not on your data (§9) |
| Opportunities polish | at 1440 px the stacked levels cell wraps onto three lines; noted in the matrix, not changed after the final run |

## 9. Preview for review

**http://localhost:3190** — the Phase 3 frontend on the e2e **stub backend** (synthetic users and data, in memory, loopback only). It never reads or writes the persistent instance, its database or its build copy (its own build folder is `frontend/.next-preview`). It runs detached under a small supervisor, so it survives this session closing; it does not survive a reboot.

```bash
bash frontend/scripts/preview.sh status
```

```bash
bash frontend/scripts/preview.sh stop
```

```bash
bash frontend/scripts/preview.sh start
```

Sign in as the synthetic administrator with the e-mail and password in `frontend/e2e/fixtures.ts` (`ADMIN`). A synthetic trader signs in on the Trader tab with the three values the stub serves for `trader@example.test` at `http://127.0.0.1:4090/__creds?email=trader@example.test`.

Your real app at **http://localhost:3180 is unchanged** (still the 26 Nov 08:50 UTC deploy). Earlier you asked for a single URL and the :3190 preview had been stopped; it was started again only because this directive asks for a preview URL. Stop it with the command above when the review is done.
