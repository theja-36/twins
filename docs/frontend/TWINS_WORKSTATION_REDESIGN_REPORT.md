# TWINS workstation redesign (design system v4)

Date: 2026-11-18. Frontend only (`frontend/src`, `frontend/e2e`, `docs/frontend`). Builds on design system v3 "Ledger" and the content-simplification rules ([TWINS_DESIGN_SYSTEM.md](TWINS_DESIGN_SYSTEM.md), [TWINS_CONTENT_SIMPLIFICATION_REPORT.md](TWINS_CONTENT_SIMPLIFICATION_REPORT.md)). Colours, type, the admin rail and the motion rules are unchanged.

Build: `AYIdEmZKEw0xBcPrrERjX` (final, after the final completion pass). The completion round was verified on `jTf4w_q8uu2Ft_5mkii3C`. The first round was verified on `asWzanFSrgsQbFFGy30-O`. Isolated servers only, ports 3170/4070 and 3180/4080. Not deployed: localhost:3300 still serves the content-simplified build `WHJdxwbbrimrQEY8KH8jx`.

## What was wrong

From the code and the 60-route screenshot sets (`premium-ui-v3/`, `content-simplification/`):

- **One layout everywhere.** Almost every screen was a single column of full-width panels in the order the data was fetched. A dashboard, a decision review and a risk screen looked and read the same.
- **No record identity.** Detail screens put the title on its own and buried what the record *is* (instrument, side, entry, stop, state, validity) in the third or fourth panel.
- **Ledgers across 1,100 px.** Facts were label-left, value-far-right lists, so the eye had to travel the full page width for every value.
- **Counts instead of work.** The Overview said "1 pending decision" but did not show the decision. The pipeline was a 12-tile wall of cards.
- **Workflow meaning carried by sentences.** The difference between research, the engine's verdict, human approval and a paper order was explained in banners, not shown.
- **Risk as a list.** Capital, exposure and limits were three long ledgers with no sense of utilisation.
- **Inspectors far from their rows.** Paper trading's Manage, Events and Fills panels opened after the last section, away from the row that opened them.
- **No way to jump.** The trader rail lists 24 destinations and there was no way to jump straight to a screen.

## New compositions (src/ui/workstation.tsx)

| Component | What it is | Used for |
| --- | --- | --- |
| Record header (`PageHead` status, facts, actions) | Title with status tags; one line of identifying facts; the screen's primary action on the right; back links above | Every product screen |
| `KeyFigures` | One ruled strip of key figures (Stat cells), instead of separate cards | Overview, Capital & Risk, Paper Trading, Portfolio, Research workspace |
| `Split` | Main analysis on the left, a context rail on the right. It stacks on tablets and phones; `sideFirst` puts the rail first when it holds the primary action | Overview, Approval Center, Decision detail, Capital & Risk, Opportunity detail, Research workspace |
| `StepTrack` | A record's place in the lifecycle, mapped only from its own recorded state | Approval Center, Decision detail |
| `Meter` | A used amount against its limit, both as the backend sent them. Over-limit is marked in words and in red; a missing reading draws a dashed track | Capital & Risk, Portfolio |
| `Facts` | Label-over-value grid that fills the width | Decision summary, risk policy, trade plan, portfolio capital |
| `CheckGroup` | Counted evidence groups with neutral marks (supporting evidence is not a verdict) | Decision "Why this outcome" |
| Work queue (`.queue`) | One row per item: title, facts, action | Overview "Needs your decision" |
| Metric grid (`.mgrid`) | Outcome statistics as one ruled grid | Outcomes & performance, Learning insights |
| Jump to (⌘K) | Search over the role's own destinations (screen names only, no data) | Shell |

## Shell

- **Rail:** 240 px (was 256), with quieter group labels. All destinations stay listed, the Quant Lab's pages indented under it. A first version listed those pages only inside the Quant Lab, but the phone menu must hold every destination and match the rail (both are tested requirements), so it was reverted.
- **Jump to (⌘K / Ctrl+K):** a top-bar search over the screens the role may open. Navigation only.
- **Status line:** shorter and lighter, still on every screen and never dismissible.
- **Unchanged:** role chip, account selector and theme. The admin console keeps its dark rail and "Administration console" label.

## Screens

**Deep recomposition** (new layout, new hierarchy):

| Screen | Before | After |
| --- | --- | --- |
| Overview | Counts in two cards; a 12-tile pipeline; tables stacked | Header with PAPER/FIXTURE tags and "Review N pending decisions". A five-figure strip. Main column: the real decision queue (headline, verdict "not an approval", validity, Review), open positions and recent decisions. Rail: latest scans, account and session, the pipeline as a compact list, what is not available |
| Approval Center | Paragraph, banner, table | Lifecycle track (Research → Eligibility verdict → **Your approval** → Paper order → Position and outcome). The queue table now shows each headline and verdict. A rail checklist of what approving does and does not do |
| Decision detail (3 variants) | 12 panels in one column | Record header (state, verdict, data source, validity) and a lifecycle track from the decision's own state. Main: summary facts; evidence as four counted groups (supporting, contradictory, **missing**, risk restrictions); what would change it; reasons; timeline; comparables; linked paper; post-trade. Rail: **Your decision** (first on phones), paper order, stop-loss validation, permitted size, provenance |
| Capital & Risk | Five long ledgers | Halt / no-halt status first. Exposure strip and limit meters: capital allocated of total, concurrent positions of maximum, drawdown shown as **not available** against its limit. Risk policy as a limit grid. Active controls. Rail: capital in force with profile history, what is not available. Halts still render when there is no trading account |
| Paper trading | Two wide tables; inspectors after everything | SIMULATED and PAPER tags. A strip of loaded counts (open, closed, working, filled; labelled "in the loaded rows", never a total). Manage and Events open under Positions, Fills under Orders; on narrow screens the page scrolls to them |
| Portfolio | One ledger | Figure strip, two capital meters, a capital fact grid, the same notes |
| Opportunities | Filters and table | "Proposals" tag; latest scan, time and data source in the header; one-tap quick views (All, Ready for a decision, In research, by origin) that set the same URL filters |
| Opportunity detail | 10 panels in one column | Record header: origin, state, data source, exchange, side, entry, stop, targets, expiry, and a "Research workspace" action. Main: trade plan grid, research, evidence, options and liquidity, market context, lifecycle, decisions. Rail: candidate state and source provenance |
| Research workspace (2 variants) | Overview ledger above a wide agents table | "Evidence only" tag; package version, stored time and report count in the header. Execution-status strip above the agent reports. Contradictions, missing required agents and evidence index in the main column. Rail: package overview (assessment, halt, score, provenance) and role coverage |
| Outcomes & performance, Learning insights | 12 metric tiles | One ruled metric grid; definitions under "Definition" |
| Platform overview (admin) | Five ledgers stacked | Console layout: overall, dependencies and safety posture side by side, then intake queue and backup/audit verification; status tag in the header |

**Header and fact-layout pass** (record header tags and actions; wide fact lists as two columns of pairs; structure otherwise kept):
- **Trader:** Research, Market intelligence, Decision history, Playbooks, Data providers.
- **Quant Lab:** Telegram intelligence, Historical data centre, Strategy validation, Opportunity validation, Learning and performance, Degradation alerts, Options coverage.
- **Admin:** all admin screens, which carry an "Admin console" tag.

**Unchanged in this pass:**
- **Integration Hub (9 views):** redesigned on 2026-11-17.
- **Sign-in, Account, Alerts, Playbook detail.**
- **The two "not available to this role" pages.**
- **The design gallery.**

## Full screen inventory

| # | Route | Purpose | Primary information | Primary action | Composition now |
| --- | --- | --- | --- | --- | --- |
| 1 | /login | Sign in | Fields, paper-only note | Sign in | Unchanged |
| 2 | / | Trader desk | Pending decisions, positions, scans | Review pending decisions | Dashboard: strip + queue + rail |
| 3 | /opportunities | Candidates from scans and Telegram | Candidate table, state, origin | Open a candidate | List with quick views |
| 4 | /opportunities/:id | One candidate | Trade plan, research, evidence | Open research workspace | Record header + split |
| 5 | /market | Channel, claim and scan intelligence | Channel health, scans | Opportunities | Header pass |
| 6 | /research | Research packages | Candidate list | Open research | Header pass |
| 7 | /research/:id (×2) | One research package | Agent verdicts, halt, missing agents | Candidate detail | Record header + strip + split |
| 8 | /decisions | Decision history | Decisions table | Approval Center | Header pass |
| 9 | /decisions/:id (×3) | Decision review | Verdict, evidence, size, stop | Approve / reject (human) | Record header + lifecycle + split |
| 10 | /strategies, /strategies/:id | Playbooks (trader and admin) | Versions, state | Open playbook | Header pass / unchanged |
| 11 | /approvals | Decision queue | Pending decisions | Approve / reject | Lifecycle + queue + rail |
| 12 | /capital-risk | Risk workspace | Halts, exposure, limits | — (read-only) | Status + strip + meters + split |
| 13 | /paper | Simulated orders and positions | Positions, orders | Manage / cancel entry | Strip + tables + inline inspectors |
| 14 | /portfolio | Account facts | Exposure, capital | Paper trading | Strip + meters + facts |
| 15 | /performance (×2) | Outcomes | Metrics, outcomes | — | Metric grid |
| 16 | /insights (×4) | Learning insights | Metrics, findings | — | Metric grid + header pass |
| 17 | /account | Sign-in and theme | Session | Sign out | Unchanged |
| 18 | /alerts | Trader alerts | Alert list | Mark read | Unchanged |
| 19 | /providers | Data providers | Source freshness | Integration Hub | Header pass |
| 20 | /integrations (×9) | Integration Hub | Providers, connections | Connect | Unchanged (redesigned 11-17) |
| 21 | /quant… (×8) | Quant Lab and its pages | Datasets, runs, validation | Import / run | Header pass |
| 22 | /admin/system | Platform overview | Health, safety posture | Refresh | Console layout |
| 23 | /admin/… (×12) | Administration | Users, audit, queues, AI, sources | Screen-specific | Header pass + fact layout |
| 24 | /design-system | Component gallery (dev/CI) | Components | — | Unchanged |
| 25 | blocked pages (×2) | Role mismatch | Explanation | — | Unchanged |

Each screen's required behaviour (data bindings, empty, error, denied and partial states, confirmation dialogs, write controls and their server checks) is unchanged. No route, permission, API call or figure was added or removed.

## Preserved rules

- **Approval:** a human action in a confirmation dialog, re-checked by the server. The lifecycle track and the Approval Center checklist say so, and the engine's verdict is labelled "not an approval" wherever it appears.
- **Paper only:** SIMULATED / PAPER tags, the status line and every banner remain. No broker or live control exists.
- **Never hidden:** halts, failed checks, missing evidence, the NOT AVAILABLE tags and provenance tags stay visible. Missing evidence has its own dashed group, and missing readings draw a dashed meter.
- **No new figures:** counts are counts of rows already loaded, labelled as such. Meters scale their drawing from two backend values; their text is the values as sent.
- **Colour:** neutral for workflow. Green and red only for signed results, checks and an exceeded limit. Evidence groups use neutral marks.

## Verification

All on build `asWzanFSrgsQbFFGy30-O`, against the e2e stub backend. The other session's ports 3100/4010 and localhost:3300 were not used.

| Check | Result |
| --- | --- |
| TypeScript, ESLint (`src`, `e2e`) | pass |
| Unit tests (vitest) | 591 of 591 |
| Full end-to-end suite (Playwright, 1,034 tests) | 1,033 passed. The one failure was the browser closing during sign-in under heavy machine load (the run took 54 min against the usual 35); that page's 12 checks were re-run and all passed |
| Responsive and accessibility sweep | 60 routes × 6 widths (320–1440 px) × 2 themes, axe incl. colour contrast and target size, plus keyboard and phone-menu checks: 732 checks, all passed |
| Browser console | 0 errors across 240 screenshots (60 routes × light/dark × 1440/390 px) |

Problems the suite caught and fixed during the work:

- **Search button name:** its accessible name did not match its visible text (axe `label-content-name-mismatch`). Its name now comes from its text, and it hides on phones, where the menu already lists every screen.
- **Top bar overflow:** at 320 px the extra button pushed the top bar to 345 px.
- **Hidden destinations:** the rail first hid the Quant Lab's pages outside the Quant Lab, but the phone menu must list every destination; reverted.
- **Meter class collision:** the new meter reused an existing class name and rendered collapsed; renamed `.lmeter`.
- **Duplicate text:** two pieces of new text repeated text that strict lookups expect once ("none linked", the research assessment); reworded or removed.
- **Halts without an account:** halts and controls now also render when no trading account exists, as before.
- **Target size:** a hub disclosure control was enlarged to the 24 px minimum.

No assertion was weakened or removed.

**Screenshots:** [workstation-v4/](workstation-v4/), 60 routes in light and dark at 1440 and 390 px. Before: [content-simplification/](content-simplification/) (the build on localhost:3300) and [premium-ui-v3/](premium-ui-v3/).

**Preservation:**
- All 472 files outside `frontend/src`, `frontend/e2e` and `docs/frontend` are byte-identical to the pre-redesign baseline, and HEAD is unchanged (`ef028ec`).
- No migration, database access, provider call, commit, push or deploy.
- localhost:3300 still serves `WHJdxwbbrimrQEY8KH8jx` in paper mode with live trading off.

## Completion round (final status)

The remaining screens were recomposed with the same components plus two new ones: `Timeline` (day-grouped chronology) and the source/queue board. Data bindings, routes, permissions and API calls are unchanged.

### All 60 routes

| Route (sweep name) | Status | Composition now |
| --- | --- | --- |
| sign-in | Unchanged | Single sign-in form |
| trader-overview | Preserved (round 1) | Dashboard: queue, strip, rail |
| trader-opportunities | Partially redesigned | Header, quick views; list layout kept |
| trader-opportunity | Preserved (round 1) | Record header + split |
| trader-market | **Redesigned** | Strip; channel-health board; channel and scan tables; rail with candidates by origin |
| trader-research | Partially redesigned | Header, quick views; list and agent registry kept full width |
| trader-decisions | **Redesigned** | State strip; day-grouped timeline (engine verdict and your decision shown separately); legend; table kept |
| trader-decision, -minimal, -hostile | Preserved (round 1) | Lifecycle + decision rail |
| trader-playbooks, admin-playbooks | **Redesigned** | Inventory strip; version-lifecycle legend; table |
| trader-playbook | **Redesigned** | Header facts; version track; versions main; record and drift rail |
| trader-portfolio | Preserved (round 1) | Strip, meters, facts |
| trader-paper | Preserved (round 1) | Strip, tables, inline inspectors |
| trader-performance, -outcomes | Preserved (round 1) | Metric grid |
| trader-research-workspace, -rich | Preserved (round 1) | Record header, strip, split |
| trader-insights, -strategies, -outcomes, -insights | Partially redesigned | Metric grid and header; section layouts kept |
| trader-account | Unchanged | Account and theme |
| trader-gallery | Unchanged | Development gallery, not a product screen |
| admin-platform | Preserved (round 1) | Console layout |
| admin-users | **Redesigned** | Account strip; accounts table; role-access matrix from the shared role table |
| admin-alerts | **Redesigned** | Severity strip; event list; rail with critical events and unreadable sources |
| admin-queues | **Redesigned** | Strip; queue board (attention outline when no worker or failed jobs); table |
| admin-audit | **Redesigned** | Strip; day-grouped timeline; events-by-type rail; table |
| admin-sources | Partially redesigned | Ingestion strip; Telegram and outbox side by side; scans |
| trader-alerts | **Redesigned** | Severity strip; filterable list first; rail with critical lane and sources read |
| trader-capital | Preserved (round 1) | Risk workspace |
| trader-approvals | Preserved (round 1) | Lifecycle, queue, rail |
| admin-blocked, trader-blocked | Unchanged | "Not available to this role" panel |
| trader-providers | Partially redesigned | Provider table with a detail inspector rail |
| trader-integrations (9 views) | Preserved (Integration Hub, 2026-11-17) | Five-item cards, wizard |
| quant-lab | **Redesigned** | Pipeline track; usage meters; setups, data, strategies, backtests; overview rail |
| quant-signals | **Redesigned** | Lifecycle strip per history (messages, originals, duplicates, linked, unlinked, edited); histories; import rail |
| quant-data | **Redesigned** | Replay-readiness track; datasets, terms and fees; import rail |
| quant-validation | **Redesigned** | Strategies-by-state strip; strategies; gates rail |
| quant-opportunities | **Redesigned** | Findings strip; findings and strategies; gate rail |
| quant-learning | **Redesigned** | Strip; strategy learning; policy rail |
| quant-alerts | **Redesigned** | Strip; decision queue of proposals; findings rail |
| quant-options | **Redesigned** | Readiness track ending in BLOCKED; coverage meters; contracts rail |
| admin-operations | Partially redesigned | Vertical section rail on desktop; section content kept |
| admin-news-approvals | Partially redesigned | Pending strip; table; "before approving" checklist rail |
| admin-ai | **Redesigned** | Strip; catalogue and usage; routing rail |
| admin-experts | **Redesigned** | Strip; specialists and usage; allow-list rail |
| admin-marketplace | **Redesigned** | Strip; catalogue, decisions, usage; runner and queue rail |
| admin-datasets | **Redesigned** | Strip; datasets, terms, fees; add-data rail |

**Totals:** 22 redesigned in this round · 23 preserved from round 1 (incl. 9 Integration Hub views) · 10 partially redesigned · 5 unchanged.

### Not finished

- **Partially redesigned:** Opportunities, Research, Learning Insights (4 views), Data Sources, Data Providers, Operations Centre, News source approvals.
- **Unchanged product screen:** Account.
- **Unchanged on purpose:** sign-in, the two role-mismatch pages and the development gallery.

The redesign is therefore **not 100% complete**.

### Test results (actual)

| Build | Run | Result |
| --- | --- | --- |
| `asWzanFSrgsQbFFGy30-O` (round 1) | Full suite (1,034) | 1,033 passed; the failure was a browser closing under load, and that page's 12 checks then passed. Earlier, 766 navigation-sensitive tests incl. the 732-check sweep passed |
| `e8AyrnlSSctTm1cWbkvC6` (this round) | Full suite (1,034) | 1,031 passed, 3 failed: two agent-registry readable-cell checks, one label collision on Decision History. All fixed |
| `3OY4WlyNgeEfSXZTERopZ` | research + strategies + full responsive/accessibility sweep | 789 passed (incl. all 732 accessibility checks) |
| `jTf4w_q8uu2Ft_5mkii3C` (final) | Targeted specs for the defect fixes (roles, alerts, Telegram intelligence, Quant Lab) | 47 passed |
| `jTf4w_q8uu2Ft_5mkii3C` (final) | Sweep for the fixed pages (admin-users, trader/admin alerts, quant-signals, quant-lab; 6 widths × 2 themes) | 60 passed |
| final source | TypeScript, ESLint, unit tests | pass, pass, 591/591 |

A complete 1,034-test run was **not** repeated on the final build, as instructed. The final build differs from `e8Ayrn…` only in:
- the three fixed failures;
- the four visual defect fixes below.

### Defects found in the screenshot review and fixed

- **Users & Access:** the role matrix was clipped in the side column. It is now a fixed-layout table that fits.
- **Telegram intelligence:** "Import a history you own" appeared twice. The rail section is now titled "Import".
- **Alerts (trader and admin) on phones:** the critical lane and sources came before the alert list. The list now comes first.
- **Quant Lab:** the overview facts were cramped in a narrow rail. The rail is now the wider variant.

### Outstanding (known, not fixed)

- **Empty-state wording:** the empty states of Telegram intelligence and the Historical Data Centre still say "Import one below". On desktop the import form is now beside the list, not below. The text is pinned by tests, so it was left.
- **Market detail table:** the last column of the channel detail table needs the table's own horizontal scroll at 1440 px, as before.
- **Persistent instance not running:** at the end of this round localhost:3300 and the API on 4100 were not running. Postgres and Redis were healthy; their containers had restarted about an hour earlier, apparently a host restart, and nothing in this work stops or starts them. Bringing it back needs `twins-local.sh up` with the owner's go-ahead.

### Screenshots

- **After:** [workstation-v4-complete/](workstation-v4-complete/) — the 27 routes changed in this round, light and dark at 1440 and 390 px (108 images, 0 console errors).
- **Before:** [workstation-v4/](workstation-v4/) — the same routes before this round, plus the round-1 screens.

### Backend and trading behaviour

- **No backend change:** HEAD is unchanged (`ef028ec`). No file under `apps/`, `packages/`, `services/`, `tools/` or `tests/` was modified in this work; the earlier byte-level check also found all 472 non-frontend files identical to the baseline.
- **Nothing written or called:** no migration, database write, provider call, commit, push or deploy.
- **Controls preserved:** approval stays a human action re-checked by the server. Paper-only, the risk controls, position sizing and fixture labels are unchanged.

## Final completion pass (frontend frozen)

Scope: the 10 partially redesigned routes and Account. The 45 redesigned routes and the 4 intentionally unchanged routes were not touched. The exceptions are one shared phone rule (figure strips inside a panel use two columns on phones), applied with its affected routes re-tested, and the section-rail layout for Learning Insights.

### What was completed

- **Opportunities, Research:** a figure strip for the page (on this page, ready for decision, researching, from Telegram, fixture-backed), above the quick views and filters.
- **Learning Insights (4 views):** the 11 section links became a vertical section rail beside the content on desktop. PAPER and LIVE ANALYTICS UNAVAILABLE moved into the header.
- **Data Sources:** split layout. Ingestion strip and console in the main column; a rail with related consoles and what is not available.
- **Data Providers:** the label counts became a figure strip; the provider detail stays in the inspector rail.
- **Account:** record header (role, status, email); identity facts and session in the main column; unavailable account functions in the rail.
- **Operations Centre, News source approvals:** inspected; nothing genuinely missing. The vertical section rail with the overview status board, and the strip, table and checklist rail, already form complete layouts. No change.

### Final status of all 60 routes

| Status | Count | Routes |
| --- | ---: | --- |
| Complete (workstation layout) | 56 | Every route except the four below |
| Partially redesigned | 0 | — |
| Intentionally unchanged | 4 | sign-in, admin-blocked, trader-blocked (role-mismatch panels), trader-gallery (development gallery) |

The route-by-route table above ("All 60 routes") still applies. These rows change from partially redesigned or unchanged to complete: trader-opportunities, trader-research, trader-insights ×4, admin-sources, trader-providers, admin-operations, admin-news-approvals, trader-account.

### Tests (this pass)

| Build | Run | Result |
| --- | --- | --- |
| `4kNAX7nwYcHiUrYKR5U6m` | TypeScript, ESLint (src, e2e), unit tests | pass, pass, 591/591 |
| `4kNAX7nwYcHiUrYKR5U6m` | Targeted e2e: screens, research, insights, providers, alerts-observability, auth, security | 113 passed |
| `4kNAX7nwYcHiUrYKR5U6m` | Accessibility sweep for the 9 changed routes (6 widths × 2 themes, axe incl. contrast and target size) | 108 passed |
| `AYIdEmZKEw0xBcPrrERjX` (final) | After the phone strip fix: providers spec + sweep for providers, sources, capital, portfolio, research workspace ×2 | 76 passed |

The full 1,034-test suite was not rerun. The last full run (`e8AyrnlSSctTm1cWbkvC6`) had 1,031 passing; its 3 failures were fixed and re-verified (789 passed, including all 732 accessibility checks).

### Remaining known issues (not defects in the new layouts)

- **Empty-state wording:** the empty states of Telegram intelligence and the Historical Data Centre say "Import one below". On desktop the form is beside the list. The text is pinned by tests.
- **Market detail table:** at 1440 px the channel detail table's last column needs the table's own horizontal scroll, as before.
- **Learning Insights on phones:** the section strip scrolls sideways inside itself, as before; the desktop rail is new.
- **Persistent instance not running:** localhost:3300 and the API on 4100 are not running since the host restart. This is unrelated to this work, and the startup command was not run.

### Screenshots

[workstation-v4-final/](workstation-v4-final/): the 9 routes changed in this pass (Opportunities, Research, Learning Insights ×4, Data Sources, Data Providers, Account), light and dark at 1440 and 390 px. 36 images, 0 console errors. Earlier rounds are in [workstation-v4-complete/](workstation-v4-complete/) and [workstation-v4/](workstation-v4/).

### Backend, trading and repository

- **Backend and trading code:** HEAD is still `ef028ec` (12 Nov). No source file under `apps/`, `packages/`, `services/`, `tools/` or `tests/` changed; the only recent writes there are macOS `.DS_Store` files from Finder (17 Nov).
- **API and data:** no API, database, migration, risk-control, approval, sizing or paper-trading change.
- **Repository and deployment:** nothing committed (no new commits, no stash) and nothing pushed. localhost:3300 was not updated; its build copy is still `WHJdxwbbrimrQEY8KH8jx`.

## Outstanding (round 1)

- **Not fully recomposed:**
  - Market intelligence, Decision history, Playbooks, Alerts, the Quant Lab pages and most admin screens got the header and fact-layout pass, not a new screen-specific layout.
  - The Integration Hub views were left as redesigned on 2026-11-17.
  - These are the next candidates: a channel-health view for Market intelligence, a signal-lifecycle view for Telegram intelligence, and an audit timeline for the Audit Trail.
- **No evidence-ledger route:** there is no separate "Evidence ledger" route in the code. Evidence is inspected on Opportunity detail, Research workspace and Decision detail, and no route was invented for it.
- **No time-series charts:** the backend exposes no price or P&L series to the browser, so no time-series chart was added. Charts remain the existing split bars, range marks and the new meters.
- **No usability test:** no study with traders was run. The judgement of "materially better" rests on the screenshot review in this report.
