# TWINS Phase 4 completion report (26–27 November 2026)

This report has two parts:
- **Part A (27 Nov)** is Phase 4.1: the review, the persistent preview, the six pattern-depth screens and the dual theme.
- **Part B (26 Nov)** is the original Phase 4 report, unchanged below it except where Part A says otherwise.

**DEPLOYED to :3180 on 26 Nov 2026 at 22:11 UTC (27 Nov 03:41 IST), on the owner's yes (record in §A9).**
- Web app only, with no migration (90 of 90).
- Committed as `2cb4698` on `feat/master-build`. **Not pushed.**

---

# Part A — Phase 4.1 (27 November 2026)

## A1. Which source tree serves which port (checked, not assumed)

| Port | What serves it | Source it runs | Started |
|---|---|---|---|
| **:3180** (the permanent preview) | `next-server` 15.5.29, `node server.js`. Started by `tools/local-persistent/twins-local.sh` (`FE_PORT=3180`, `start_frontend`) | **A built copy**, not the working tree: `~/.twins-local/frontend/frontend`. `build-frontend` rsyncs it from `frontend/.next/standalone`. `BUILD_INFO`: "built 2026-11-26T15:49:16Z from 3ce349f (working tree, uncommitted changes included)" | 26 Nov 15:49:30 UTC (the approved Phase 3 deploy) |
| :4100 (the persistent API) | `node` with `tsx`, `apps/api/src/index` | The working tree `/Users/sara/twins`, read when the process started | 26 Nov 15:49:27 UTC |
| :3190 (temporary Phase 4 preview) | `frontend/scripts/preview.sh`: `next dev` (distDir `.next-preview`) behind a loopback proxy | **The live working tree** `/Users/sara/twins/frontend`, plus the stub API on :4090 (`e2e/stubBackend.mjs`, synthetic data only) | 26 Nov 16:12:50 UTC |
| :3170 / :4070 | The Playwright test harness, started per run: the production build plus the stub API | The working tree's build | Only during a test run (not a preview) |

**How the trees differ:**
- Repository HEAD is `7784ba7`: `3ce349f` plus the verify-db fix and the Phase 3 deploy record. No frontend file differs between the two, so :3180 equals HEAD's frontend.
- The working tree adds Phase 4/4.1 on top of HEAD, uncommitted:
  - 76 modified and 5 new frontend source files: `ui/reference.tsx`, `styles/v10.css`, `styles/theme.css`, `lib/theme.ts`, `lib/useTheme.ts`;
  - tests and docs.
- There is no backend, API, worker or migration change.

**Before the deploy in §A9, the Phase 4 and 4.1 changes were NOT in :3180.**
- Its stylesheets contain none of the Phase 4 classes (for example `livepill`).
- Its build predates every Phase 4 edit.

**Bringing the work into :3180 needs your approval** (steps in A7). Nothing in this phase opened a new port. The :3190 preview must be stopped before :3180 can be rebuilt (`build-frontend` refuses while a `next dev` runs in `frontend/`). After that, :3180 stays the only preview.

## A2. The six pattern-depth screens: what actually changed

Each was rebuilt in content, not restyled. Every figure is still the server's, and nothing is computed, invented or filled in. Unavailable data is said to be unavailable, in words.

### Data Sources (`/admin/data-sources`)
- **Source board:** Telegram capture, the intake outbox, opportunity scans, and market-data providers (which report nothing).
  - Each card carries a fact pill, never "fresh" or "stale": "<n> in the last 24 h", "<n> pending", "<n> dead letter", "Newest failed", "Not reported".
  - Each card also shows its recorded facts, what they mean, and a link to where to act (Telegram channels, Workers & Queues, Opportunities, Operations Centre).
- **Latest ingestion:** the newest message, the oldest waiting outbox item and each scan, merged into one list, newest first.
- **States:**
  - The whole screen turns PARTIAL when any source is unreadable, and that card says so.
  - The newest scans keep their full table.

### Platform datasets (`/admin/datasets`)
- "Terms used for sizing" (what sizing reads today) leads.
- The four shared kinds (historical bars, instrument terms, fee schedules, option observations) become one catalogue with a tab per kind. Each tab shows:
  - its count, purpose and file format;
  - its own table and its own empty state.
- "Add platform data" is a guided three-step panel (what the file holds → the file, its format and the licence rule → add).
  - Its kind follows the catalogue tab, and the tab follows it, so the file being added and the table it lands in always match.
- Fee schedules and option datasets now show when they were added.

### Options data coverage (`/quant/options`)
- The BLOCKED statement and the readiness ladder lead.
- "What is held" is shown as:
  - figures: contracts, observation rows, contracts observed, premium bars;
  - completeness meters;
  - a split bar of where the Greeks came from (provider-reported, model-derived, none).
- **Field coverage** is a field × dataset matrix with a bar and a percentage per cell. Before, it was one long line of text per dataset.
- Contracts by underlying sit with the data they qualify.
- The import is a guided panel stating the three rules a file must meet before anything is sent: a historical archive, contracts already in the master, and Greeks with a stated basis.

### Historical data centre (`/quant/data`)
- The readiness checklist leads.
- The datasets table keeps only what decides whether a dataset can be used: provenance, coverage, quality, the instrument-master finding and the universe.
- **Details** opens a **Dataset Review** with four numbered sections:
  - each series (bars, period, price adjustment);
  - the checks and the master finding per series;
  - source, licence, retrieval, universe and checksum;
  - where to use the dataset.
- A note counts the datasets that carry warnings.
- The three import doors (CSV file, canonical file, connected provider) are tabs under one statement of the checks every door runs.

### Historical signal intelligence (`/quant/knowledge`)
- **What the research agents cite now** leads:
  - the published model, with its signals scored, setups with enough evidence, channels, and when and why it was published;
  - or a plain statement that nothing is published.
- A model opens in a numbered **Model Review** panel with:
  - what it learned from;
  - how it was learned;
  - the publish or withdraw decision;
  - then the four folded tables.
- The build form sits beside the models list.

### Telegram intelligence (`/quant/signals`)
- The import is a staged form (1 the file, 2 what it is, 3 your right to use it), with the account's usage as meters.
- An opened history is a full-width **History Review** workspace in the order the work happens:
  1. where it stands (reconstructed → unclear messages reviewed → replayed → results);
  2. the reconstruction;
  3. the messages, by state, with counts;
  4. the review queue;
  5. the replay form;
  6. replays and their results.

**Also fixed while checking every screen.** Since Phase 4, the Operations Centre section tabs had stacked into a full-width column, in the light theme too. They are now one wrapping row.

## A3. The dark theme

- **Architecture:**
  - `frontend/src/styles/theme.css` is now the one place where colour tokens get values. It holds the light set (exactly the existing values) and the dark set.
  - Every style layer (desk, v7–v10) was converted from colour literals to tokens. 472 literals were mapped by the property they colour (text, fill, line, stroke), with none left unmapped. No colour remains outside a token definition.
  - No CSS inversion or filter is used anywhere.
- **Dark palette:**
  - Near-black blue canvas `#0B1120`.
  - Cards `#111827`, with lighter steps for fills inside cards.
  - Lines `#263043`, text `#E5E7EB`.
- **The accent splits into two:**
  - a text blue `#60A5FA`;
  - the unchanged solid `#2563EB` under white text, so buttons keep 5.2:1.
- **Status colours keep their meaning:** profit stays green (`#4ADE80`), loss stays red (`#F87171`), caution stays amber.
- **Contrast was checked two ways:**
  - By calculation: each main text token against every dark surface and tint, all 4.5:1 or better. For example, muted text `#98A3B3` is 5.2–7.0:1.
  - By axe colour contrast: on every sweep page at six widths in the dark theme (section A5).
- No gradients, glows or artwork were added. Elevation comes from surface steps and lines.
- **The switch:**
  - A "Dark theme" toggle button (`aria-pressed`) sits in the top bar next to notifications, on every admin and trader route. That is the area you marked.
  - The choice is kept in this browser's `twins_theme` cookie. The server reads it, so a refresh renders straight in the chosen theme with no flash, and navigation keeps it.
  - Light is the default. The old opt-in value (`twins-theme` in localStorage, removed 22 Nov) is ignored, so nobody's theme changes by itself.
  - The preference is per browser: an account-level setting would need a migration, which was not approved.
- **Coverage:**
  - Every route, detail page and shared component: tables, forms, native controls (`color-scheme`), dialogs, menus, tabs, badges, notes, tooltips, toasts, the review panels and the empty, loading, error and stale states.
  - The two canvas charts (TradingView Lightweight Charts) redraw with the new colours when the theme changes.
- **Top bar:**
  - The search keeps a one-line label.
  - On a trader's bar, which also carries the paper-account selector, the "Live: Disabled" pill now needs 1600 px instead of 1440 px.

## A4. Defects found and fixed during 4.1

- **Operations Centre:** the section tabs had stacked into a full-width column since Phase 4, in the light theme too. They are now one wrapping row.
- **Tab selection** (every reference tab, hub and Operations tab):
  - The fill changed at once but the text faded over 150 ms, so for a moment the label was unreadable (measured down to 1.07:1).
  - Fill and text now change together, and only the hover border animates.
  - Found because axe caught it right after a click.
- **Trader top bar at 1280 px:**
  - It was 5 px too wide once the theme switch was added.
  - Between 1101 and 1439 px the gaps are now 10 px and the search field can shorten with an ellipsis. It fits at 1101, 1280, 1366, 1439, 1440 and 1600 px (measured).
  - On a trader's bar the "Live: Disabled" pill now needs 1600 px.
- **Admin sidebar in dark:**
  - It was lighter than the trader's, the reverse of the light theme, so an admin session was harder to tell apart.
  - It now has its own darker value (`#090E1A` vs `#0E1524`).
- **Options coverage matrix:** its scroll box is now keyboard-focusable and named (axe `scrollable-region-focusable` at 320 px).
- **Test harness, not product:**
  - Each test now gets a never-repeating client address from the IPv6 documentation range.
  - The old 250 IPv4 addresses wrapped around inside the sign-in throttle's 10-minute window once the suite ran in two themes. They also collided with the fixed addresses the throttle tests use on purpose.
  - The throttle itself is unchanged.
- **Tests updated to the owner's new rule** (dark theme by choice; the 22 Nov "light only" tests were rewritten, not deleted):
  - the theme test now checks the default, the switch, the cookie, refresh, navigation and switching back;
  - the admin/trader sidebar test now runs in both themes.

## A5. Final test results (one run, after the last code change)

The final run started after the last change to product or test code. Since then only documentation has changed. No test was skipped, loosened or retried into a pass.

| Check | Result |
|---|---|
| TypeScript (`tsc --noEmit`) | 0 errors |
| ESLint (whole frontend) | 0 problems |
| Frontend unit (Vitest) | **820 of 820 passed** (98 files) |
| Production build (`next build` + standalone) | OK |
| **Complete browser regression** (Playwright, production build on the spare test port 3170, stub API on 4070) | **1 236 of 1 236 passed**, 35 spec files, 45.3 min |
| … responsive, accessibility and contrast sweep | **840 of 840**: 70 sweep pages × 6 widths (1440, 1280, 1024, 820, 390, 320 px) × **2 themes** (420 light, 420 dark). Each check: no sideways page scroll, plus axe WCAG 2.0/2.1/2.2 A and AA including colour contrast |
| … other themed sweeps, now in both themes | Integration Hub (R4, R4.1, hub experience), Insights, Operations Centre, Research, Quant lab, Quantitative intelligence (seven screens with content open at 1440/1024/390/320), Historical signal intelligence, Telegram channels, sign-in and onboarding pages |
| … theme behaviour | default light (a system dark preference and the old opt-in changed nothing); the switch turns dark on and off; the cookie keeps the choice across refresh (rendered dark by the server) and navigation; the admin sidebar is darker than the trader's in both themes |
| … functional coverage | every one of the 47 screens is opened and driven by at least one functional spec that passed in full ([PHASE4_SCREEN_MATRIX.md](PHASE4_SCREEN_MATRIX.md), column "Functional verification") |
| Screenshots | 61 pages × desktop, tablet and phone × light and dark (A6) |

**How we got there** (nothing hidden):
- **Full run 1 was stopped.** It had 52 failures, all at 1280 px or caused by the sign-in throttle:
  - the trader top bar was 5 px too wide;
  - the test harness's per-test addresses wrapped around (A4).
- **Full run 2 was stopped.** It had 3 failures, both found by axe in light pages:
  - the tab-selection text fade, two tests;
  - the dark admin sidebar.
- All of those were fixed, the 1280 px and affected tests were re-checked on their own, and then run 3 ran from scratch. Run 3 is the result above.
- **Not rerun:** the root API unit and integration suites. Phase 4 and 4.1 changed no file outside `frontend/` and the docs; their last results are in the Phase 3 report.

## A6. Screenshots

| Folder | Content |
|---|---|
| `docs/twins/screenshots/phase4-1/light/` | 61 pages × desktop (1440), tablet (820), phone (390): the final build, light |
| `docs/twins/screenshots/phase4-1/dark/` | the same in dark (`*.dark.jpg`) |
| `docs/twins/screenshots/phase4/after/` | Phase 4 (26 Nov), light; `phase3/after/` is the build on :3180 |

All are taken from the production build with the stub API's synthetic data, never from a real account.

## A7. Exact steps to bring the finished work into :3180 safely (each needs your explicit yes)

This is a web-only transfer:
- no migration (90 of 90 stays);
- no API, worker, Redis or database restart;
- the scheduler stays off.

1. **Your yes.** Optionally commit first, as you did for Phase 3 ("Commit, then deploy"), so BUILD_INFO names a commit and not a dirty tree.
2. **Stop the temporary :3190 preview.** `build-frontend` refuses while a `next dev` runs in `frontend/`, and :3190 is not needed afterwards.

   ```bash
   bash frontend/scripts/preview.sh stop
   ```

3. **Prove no migration is pending.** Expect none.

   ```bash
   bash tools/local-persistent/twins-local.sh pending-migrations
   ```

4. **Back up and check the restore.** Also take a read-only fingerprint (hashes and counts only).

   ```bash
   bash tools/local-persistent/twins-local.sh backup
   ```

   ```bash
   bash tools/local-persistent/twins-local.sh restore-check ~/.twins-local/local/backups/<new file>.dump
   ```

   `restore-check` restores into a scratch database, never the live one. `restore-drop` removes that scratch database afterwards.

5. **Keep the current web build for rollback.**

   ```bash
   cp -a ~/.twins-local/frontend ~/.twins-local/frontend.before-phase4-$(date -u +%Y%m%dT%H%M%SZ)
   ```

6. **Build from the working tree.**

   ```bash
   bash tools/local-persistent/twins-local.sh build-frontend
   ```

7. **Restart the web app only.** Users' sessions are kept (cookie and database), with a few seconds without the web page.

   ```bash
   bash tools/local-persistent/twins-local.sh restart-frontend
   ```

8. **Verify:**
   - `twins-local.sh status`: frontend listening, BUILD_INFO new, API health `liveTradingEnabled:false`;
   - `http://localhost:3180/login` answers;
   - the fingerprint after matches the one before (only sessions and audit from normal use may move);
   - then your own check as each role, light and dark.
9. **Rollback**, if needed:

   ```bash
   mv ~/.twins-local/frontend ~/.twins-local/frontend.failed-$(date -u +%Y%m%dT%H%M%SZ) && cp -a ~/.twins-local/frontend.before-phase4-<stamp> ~/.twins-local/frontend && bash tools/local-persistent/twins-local.sh restart-frontend
   ```

   `restart-frontend` stops the running web app and starts it from the restored copy. Nothing else is touched.

After step 7, :3180 is again the only preview.

## A8. What is still not done, and the real-data limits

- **Deployed (§A9) and committed (`2cb4698`, not pushed).** :3180 serves the build `zcObz6goHaElRis0wF2m5` since 26 Nov 22:11 UTC.
- **Never looked at with a real account.** Every result above comes from synthetic test data. The owner's accounts are never used for testing.
- **Live data is mostly empty.** Read-only counts:
  - 2 administrators and 2 traders;
  - 0 decisions, 0 paper orders and positions, 0 distributions;
  - 1 opportunity, 3 Telegram channels with 72 messages;
  - 0 quant datasets and strategies;
  - 846 audit events.

  So most trader screens will open on their empty states, which are tested in both themes.
- **The theme preference is per browser.** An account-level preference would need a migration, which was not approved.
- **The design is frozen after Phase 4,** except for genuine functional or accessibility defects (your rule, Part 2).
- **What remains across the platform** is in [REQUIREMENTS_GAP_REGISTER.md](REQUIREMENTS_GAP_REGISTER.md) and [PHASE5_9_PLAN.md](PHASE5_9_PLAN.md).

## A9. Deploy record: Phase 4 + 4.1 on :3180 (26 Nov 2026, 22:10–22:12 UTC = 27 Nov 03:40–03:42 IST)

**Approval.** The owner wrote "Yes, deploy now" in this session, after their "Yes, deploy Phase 4" was relayed by the coordinating session.

**Commit.** Afterwards, on the owner's separate "Yes, commit it", the work was committed as **`2cb4698`** on `feat/master-build`. Its frontend is byte-for-byte the source of the deployed build. **Not pushed.** Screenshot images under `docs/` stay uncommitted, as in Phase 3.

| Step | Result |
|---|---|
| 1. Temporary :3190 preview | stopped (`preview.sh stop`); :3190 and :4090 no longer listen. An unrelated project's `next dev` on :3000 was left alone. |
| 2. Pending migrations | none (90 of 90 applied, none differing from the repository) |
| 3. Backup | `~/.twins-local/local/backups/twins-local-20261126T221020Z.dump` (1 975 083 bytes, with `.sha256` and `.keys.txt`) |
| 3. Restore check | restored into the scratch database `twins_local_restore_check`. It matched the live database: 90 migrations, 4 accounts, 850 audit events, 17 connections, 9 credential versions (all 9 opened with the key ring), 139 row-security policies. Then dropped (`restore-drop`). |
| 4. Rollback copy | `~/.twins-local/frontend.before-phase4-20261126T221043Z` (identical to the Phase 3 build, `diff -rq` empty) |
| 5. Build | `build-frontend`: **"built 2026-11-26T22:11:33Z from 7784ba7 (working tree, uncommitted changes included)"**, Next `BUILD_ID` `zcObz6goHaElRis0wF2m5` |
| 5. Restart | `restart-frontend` only: new web process from `~/.twins-local/frontend/frontend`, started 22:11:38 UTC |
| Not touched | API (pid unchanged, started 26 Nov 15:49:27 UTC); worker (15:49:29); PostgreSQL; Redis; Telegram capture. Scheduler still **not running**. No migration. |
| Safeguards after | API health `{"tradingMode":"paper","liveTradingEnabled":false}` |
| Database fingerprint before/after | identical except changes from people using :3180 *before* the restart, all audited (UTC): an admin sign-in 22:03:03; a trader Access Code rotation 22:08:44; a sign-out 22:09:05; a trader sign-in 22:09:39. Effects: 2 new sessions, 4 audit events, one sign-in-failure row cleared on success. A web restart writes nothing to the database. |
| :3180 live, no sign-in | `/login`, `/login?as=admin`, `/register` and `/forgot-password` answer 200 in both themes. The server renders `data-theme` from the cookie: light = canvas `#F8FAFC`, accent `#2563EB`, chrome `#FFFFFF`; dark = canvas `#0B1120`, text accent `#60A5FA`, chrome `#0B1120`. Signed-out visits to `/signals`, `/admin/system` and `/quant/signals` go to sign-in. |
| Both roles, both themes | **726 of 726 passed** on the deployed build itself, with the same `BUILD_ID` `zcObz6goHaElRis0wF2m5`. It ran in the isolated test harness on :3170 with stub ADMIN and TRADER test accounts, never the owner's. The 726 cover: roles 11/11; the theme switch (default light, dark on, server-rendered after refresh, kept across navigation, off again); the admin sidebar darker than the trader's in both themes; and the responsive/accessibility sweep, 355 light + 355 dark admin and trader pages at six widths with axe contrast. 23.8 min. |

**Rollback** (web only, takes seconds):

```bash
mv ~/.twins-local/frontend ~/.twins-local/frontend.failed-$(date -u +%Y%m%dT%H%M%SZ) && cp -a ~/.twins-local/frontend.before-phase4-20261126T221043Z ~/.twins-local/frontend && bash tools/local-persistent/twins-local.sh restart-frontend
```

No database step is needed: this deploy changed no schema or data. The database backup above is for an unrelated emergency.

**Still yours to check.** Sign in as an administrator and as a trader on :3180, switch the theme in the top bar, and look at the screens you use. Your real data is mostly empty, so most trader screens show their empty states.

---

# Part B — Phase 4 (26 November 2026)

*Kept as written on 26 Nov, with three exceptions where Part A supersedes it:*
- *the six Pattern screens are now rebuilt in content (A2);*
- *the dark theme exists (A3);*
- *the review URL is :3180 after the transfer in A7. :3190 was temporary.*

*Owner directive: "TWINS Phase 4 — complete the remaining 37 screens", with the supplied Signals screen image as the mandatory design specification. **Nothing is deployed, committed or pushed.** No service was restarted, no migration was written or applied (the live database still has 90 of 90), and the persistent app on :3180 still runs the Phase 3 build. The work is in the working tree on `feat/master-build` and can be reviewed in the isolated preview (section 9).*

## B1. The honest summary

- **Layout status: 47 of 47 screens REDESIGNED, 0 PARTIAL, 0 SYSTEM-ONLY** (docs/twins/PHASE4_SCREEN_MATRIX.md). Every one of the 37 screens that Phase 3 left SYSTEM-ONLY (32) or PARTIAL (5) has had its component tree rebuilt in TSX. None is counted on shared styles alone.
- **The rebuilds are not all equally deep, and the matrix says so per screen:**
  - **Bespoke (30):** a layout designed for that screen. These have record cards, or a list beside a numbered review panel, and their own filters.
  - **Layout (11):** the screen is reorganised around its content (figures strip, numbered blocks, reference filters, side panel), but has no per-record review panel.
  - **Pattern (6):** the shared reference layout is applied, but the content of each section is unchanged. The six are Signals import (`/quant/signals`), Knowledge (`/quant/knowledge`), Data centre (`/quant/data`), Options coverage (`/quant/options`), Data sources (`/admin/data-sources`) and Platform datasets (`/admin/datasets`).
  - If "fully redesigned" means per-section content work on these six too, they are the remaining gap.
- **The 10 Phase 3 screens were not redesigned again**, except where the directive required it:
  - Signals was rebuilt to the reference, since it is the reference screen.
  - The Opportunities levels cell no longer wraps.
  - They pick up the reference header, filters and pills from v10.
- **Behaviour change to review:** a Signals card now offers Reject / More info / Approve.
  - Approve and Reject open the **same confirmation dialog** as the decision screen.
  - The server re-checks every decision, and execution stays paper-only.
  - "More info" opens the decision record; there is no "Request more info" because no backend exists for it.

## B2. The reference, and where the build departs from it

Reproduced on every rebuilt screen:
- compact page header with a title, short meta and a status pill;
- status tabs with counts, a search and an order control in one toolbar;
- one record per card, with a status pill, chips, the price ladder (on trade screens) and named figures;
- a numbered `[01]…` review panel on the right, with key : value blocks, note strips in four tones, and actions at the foot;
- a pager where records are shown one at a time;
- the same Geist type scale, 1 px #E5E7EB borders, 8–12 px radii, and dense rows.

Departures, each made on purpose:

| In the image | In the build | Why |
|---|---|---|
| Decorative illustration in the card | The real price ladder (stop, entry, targets on one scale) | The directive forbids decorative illustrations, and the ladder carries the same space with data |
| Dark-mode toggle | None | The design system is light only |
| "Request More Info" button | "More info" opens the full decision record | No backend for information requests; a button that does nothing would mislead |
| "Live" status pill always visible | "Live: Disabled" pill from 1440 px up | At 1280 px it pushed the top bar sideways; the safety pill stays at every width |
| ⌘K in the search field | "/" focuses the screen's search | ⌘K is already the global screen search |
| Confidence and R:R on every card | Shown only where the server provides them | The frontend calculates nothing financial |

## B3. What was built

- `frontend/src/ui/reference.tsx` (new) contains:
  - filters: StatusPill, Chip, FilterTabs, FilterLinks, SearchBox, SortSelect, RefToolbar;
  - layout: RSection, KV2, Note, ReviewPanel, RecordCard, Figures, Pager;
  - lists and panels: MasterDetail (+ `revealDetail`), RowList, CompareTable, ActionRow, RefSplit.
- `frontend/src/styles/v10.css` (new) is imported after v9. Tokens are unchanged.
- The Shell gained the "Live: Disabled" pill. `icons.tsx` gained 27 icons.
- The rules are documented in docs/frontend/design-system.md, section "v10 Signals reference".
- Screens rebuilt are listed one by one in the matrix, with what changed on each.
- **Backend:** unchanged.
  - No API, schema or migration change. Every screen reads the same real routes it read before.
  - No new endpoint was needed. Counts, filters and search narrow data that is already loaded, unless the screen says otherwise.
  - No synthetic data outside tests.
- **Protected and unchanged:**
  - auth, roles and per-user isolation (no new route, no new BFF relay);
  - the audit chain;
  - paper-only execution (writes still go through the existing confirmation dialogs and server re-checks);
  - Kite stays read-only, the scheduler stays off, and crawling and ledger export stay OFF.

## B4. Phase 3 issues fixed

- **Opportunities wrapping:** each level sits on one line in the list (`.lv-cell`). It is checked at all six widths by the responsive sweep.
- **Responsive:**
  - Tables no longer spill under a side panel. Every grid child is now `minmax(0,1fr)`.
  - The top bar fits at 1280 px.
  - Detail panels drop below their list under 1100 px and scroll into view on selection.
  - Long tab labels wrap at ≤ 420 px.
- **The five PARTIAL screens are now fully rebuilt:**
  - Opportunity detail: trade-plan record card plus Opportunity Review panel.
  - Market: numbered dashboard. Its "not available" block was also corrected, because option data now exists and only the Greeks do not.
  - Admin Platform overview: attention queue first, plus a Platform Review panel.
  - Trader Management: list plus profile review panel, with activity always visible.
  - Trader Home: next pending decision as a record card, plus a Desk Review panel.

## B5. Defects found and fixed during Phase 4

- **Contrast:**
  - Banner "More" links and row meta text failed contrast on tints; they now use #475569.
  - Insights metric cells became transparent inside numbered blocks and failed contrast; their white surface is restored.
- **Layout:**
  - In narrow lists, "Details" buttons were covered by the sticky first column. Action columns now come second.
  - On Learn, module tabs pushed a 320 px phone sideways; they now wrap.
- **Content:**
  - Trader Management hid recent activity while a profile was open; it is now always shown.
  - Workers & Queues dropped its "Not readable" note; it is restored.
  - The Experts tool allow-list was folded away; it is now its own open block.
  - Home said "paper trading only" twice; one was removed.
- **Naming:** the Users "Deactivated" tab collided with a write-button pattern in the tests and was renamed "Inactive".

## B6. Test results (final run, after the last change)

All results below come from one run, on 26 Nov ending 18:56 UTC, after the last code change. No test was skipped, retried into a pass, or weakened.

| Suite | Result |
|---|---|
| TypeScript (`tsc --noEmit`) | 0 errors |
| ESLint (whole frontend) | 0 problems |
| Frontend unit (Vitest) | **819 of 819 passed**, 98 of 98 files |
| Production build (`next build` + standalone) | OK |
| Full browser regression (Playwright, production build on :3170 against the stub API on :4070) | **761 of 761 passed**, 35 spec files, 27.0 min |
| … of which the responsive / accessibility sweep | **431 of 431 passed**: every sweep page at 1440, 1280, 1024, 820, 390 and 320 px. Each check covers no sideways page scroll plus axe WCAG 2.0/2.1/2.2 A and AA, including colour contrast |
| Screenshot capture (61 pages × desktop and phone) | 2 of 2 passed |

How the results got here:
- The first full run after the rebuild had 157 failures. These were tests reading the old layouts, plus the defects in section 5.
- The tests were updated to the new layouts without loosening what they check:
  - the Signals journey: one card, the pager, the review panel, and the Reject dialog;
  - Learn modules and lessons;
  - alert selection;
  - Experts enable/disable naming;
  - the Market "Option Greeks" text.
- The run before this one had 8 failures:
  - the Experts allow-list was folded;
  - Insights contrast failed at six widths;
  - the Learn tabs overflowed at 320 px.
- These were fixed, rerun on their own (35 of 35), and then the whole suite above was run again.
- The root API unit and integration suites were not rerun: Phase 4 changed no file outside `frontend/src`, `frontend/e2e` and the docs. Their last results are in the Phase 3 report.

## B7. Screenshots

- **Before:** `docs/twins/screenshots/phase3/after/` (the Phase 3 build, live on :3180).
- **After:** `docs/twins/screenshots/phase4/after/`.
- Each folder has 61 pages, as `<page>.desktop.jpg` (1440 px) and `<page>.phone.jpg` (390 px).
- They were captured from the production build on the spare port 3170 with the stub API's synthetic test data. Real accounts were not used.
- The matrix links each screen's before and after.

## B8. Real data: what the live app will show, and the limits of this check

Live row counts were read only on 26 Nov at 18:24 UTC, as hashes and counts with no row content and no change:

| Table | Rows |
|---|---|
| users | 4 |
| user_sessions | 38 |
| user_decisions | 0 |
| paper_orders / paper_positions | 0 / 0 |
| distribution_events / trader_notifications | 0 / 0 |
| opportunity_candidates / opportunity_scans | 1 / 1 |
| telegram_channels / telegram_messages | 3 / 72 |
| quant_strategies / quant_datasets / research_packages | 0 / 0 / 0 |
| integration_instances | 17 |
| ops_alerts | 2 (both resolved) |
| audit_events | 846 |
| migrations | 90 |

What follows from these counts:
- **Most trader screens will open on their empty state** on :3180 today:
  - Signals, Approvals, Decision History, Trading, Portfolio, Performance and Insights;
  - Home's next decision and Alerts.
- Every empty state was built and is tested. It names what is missing and where it comes from, and does not invent a figure.
- **Admin screens will show:**
  - real users and sessions;
  - 17 integrations;
  - 3 channels with 72 messages;
  - 1 opportunity;
  - 846 audit events;
  - an empty Distribution, and empty quant screens.
- **Not done:**
  - The rebuilt screens were not looked at while signed in as a real account; the rule is never to sign in as the owner's accounts.
  - Layouts with many records (paging, long tables) are verified only with stub data.
  - The first real look comes after an approved deploy.

## B9. Preview for review

- **Preview:** http://localhost:3190 (`frontend/scripts/preview.sh`, a `next dev` server in `.next-preview` against the stub API on :4090).
- It uses synthetic test data only and is separate from the persistent app and its database.
- Sign in with the stub's test accounts from the project fixtures.
- **To ship this**, the owner's explicit approval is needed for each step:
  - the commit;
  - `build-frontend` plus `restart-frontend` (web only; there is no migration and the API is unchanged);
  - a fresh backup first, per the standing rule.
