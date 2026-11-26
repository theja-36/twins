# TWINS content simplification

Date: 2026-11-18. Scope: the frontend only (`frontend/src`, `frontend/e2e`, `docs/frontend`). Built on design system v3 "Ledger" ([TWINS_DESIGN_SYSTEM.md](TWINS_DESIGN_SYSTEM.md)), which is unchanged apart from the disclosure controls added here. The writing rules are in the design system's "Content design" section.

Aim: less to read, more to understand. Each screen shows its title, its figures, its status tags and one next action. Explanations are one click away. Risk warnings, failed checks, missing evidence, data provenance, approval requirements and navigation stay visible.

## Result

Measured on all 60 routes in the accessibility sweep (trader, administrator, quant, hub views, detail pages, sign-in, blocked pages). The measurement counts the words a person sees on first load at 1440 px: text inside `main`, excluding closed disclosures, visually hidden text and the global navigation. Before = the v3 source as served on localhost:3300, measured before any change in this task. After = build `Iw3fp5r_teA2Vioqc-5MB`. Both against the same e2e stub data.

| | Before | After | Change |
| --- | ---: | ---: | ---: |
| All visible words | 21,119 | 15,053 | −29% |
| Visible words excluding table data | 14,575 | 8,694 | **−40.3%** |
| Paragraphs of 12+ words on first load | 229 | 66 | −71% |
| Safety line (every screen) | 23 words | 13 words | −43% |
| Median page (excluding table data) | | | −36% |
| Pages reduced by 40% or more | | | 29 of 60 |

Table cells are data (prices, quantities, states), so the target was the copy around them. The result is −40.3%, the low end of the 40–60% aim. Short empty-state explanations and navigation links were deliberately kept visible, which costs about one point.

By kind of text:

| Kind | Before | After | Change |
| --- | ---: | ---: | ---: |
| Paragraphs, list items, captions | 5,603 | 2,587 | −54% |
| Page intros | 1,269 | 306 | −76% |
| Banners | 1,934 | 1,119 | −42% |
| Empty / unavailable states | 613 | 561 | −8% |
| "Loaded at" stamps | 325 | 136 | −58% |
| Tags | 511 | 257 | −50% |
| Key–value rows | 1,153 | 1,009 | −12% |
| Headings, labels, other | 2,613 | 2,165 | −17% |
| Buttons | 501 | 501 | 0% |
| Figure tiles | 53 | 53 | 0% |
| Table data | 6,544 | 6,359 | −3% |

Banners: 68 before, 68 after. None was removed; each now shows its label and first sentence.

## What changed

Shared components, so every screen follows the same pattern:

- **Page intros** (`PageHead`): the paragraph under each title is now behind "About this page" beside the title.
- **Navigation** (`PageHead links`): back links and links to related records sit above the title and are never folded. A first pass folded them into "About this page" on four detail screens (decision, opportunity, research workspace, playbook). The e2e suite caught it and it was fixed.
- **Banners** (`Banner`): plain-text banners show the label and first sentence; the rest is under an inline "More". Banners with links or badges are shown whole, or split by hand with the critical sentence first.
- **Inline notes** (`Brief`, new): the same first-sentence rule for any plain text. It splits only at the end of a sentence, never at a semicolon or colon, and the first sentence is its own element.
- **Empty, unavailable and planned states** (`DataRegion`, `PlannedPanel`): the NOT AVAILABLE tag and the name of what is missing stay visible. A reason of 25 words or fewer is shown whole, for example "No dataset yet. Import a file below. Until then there is nothing to backtest: no data is invented." A longer reason shows its first sentence and "More".
- **Explanations** (`Explain`): method notes, how to read a table and similar text are behind "More info". Metric cards use "Definition" for their formula.
- **Sections that only say "not available"** (`Section folded`): 13 such sections collapse to their title with Show/Hide.
- **Load time** (`LoadedAt`): "Updated 14:11"; the full date and time is in the tooltip.
- **Snapshot bar** (insights): shows PAPER, freshness and PARTIAL; dataset facts and provenance detail are under "About these figures".
- **Insight cards**: severity, FIXTURE-BACKED and FOR HUMAN REVIEW stay visible; method, scope, limitations and provenance rows are under "Details · N limitations".
- **Safety line**: "Paper trading only · live trading disabled · no broker connected · FIXTURE marks synthetic data".

Screen-level edits:

- 55 explanatory notes in 35 files were folded into `Explain`. 11 of these were then put back as visible text because they state a risk, a missing record or an approval rule. Examples: "No halt, kill switch or restriction is in force…" (Capital & Risk), "Listed is not approved" (AI workspace), "Never paste a key" (connection wizard).
- Approval, decision and outcome banners were rewritten so the safety statement is the first sentence. For example: "A QUALIFIED outcome is an eligibility verdict, not an approval…".
- Paper trading lists: "Showing the latest … first, up to 200 at a time; there is no total. N of the M loaded rows are in {account}." How the browser-side account filter works is under "More info".
- Research workspace: "13 reports · COMPLETED 2 · … An agent that could not run is 'no evidence', never a pass." The ordering and confidence-scale notes are under "More info".
- Options coverage: the BLOCKED status, its reason and "No options result is shown or implied" stay visible. "What is built" is under "More".
- Integration Hub: the notification and historical-data notes show their first sentence and their link.
- Strategy validation: the redundant "Meaning" column was removed. Each status code keeps its meaning as a tooltip.

## What stays visible

These are never folded, on any screen:

- Risk warnings, halts, kill-switch state and restriction notes
- Failed, blocked or expired checks (BLOCKED, FAILED, STALE, PARTIAL banners)
- Missing evidence: the NOT AVAILABLE tag and the name of what is missing
- Provenance tags: PAPER, FIXTURE, FIXTURE-BACKED, SIMULATED, AI-DERIVED, DERIVED
- Approval rules: "Only a human approves", "not an approval", "never places a broker order"
- Limits that were reached ("The limit of 200 was reached, so older … exist that are not shown")
- Navigation: back links and links to related records
- Honest empty-state hints of 25 words or fewer
- The screen's primary action

Folded text stays in the page. It is reachable by keyboard and screen readers through its summary control and is never only a tooltip.

## Trader and administrator

Trader screens lead with figures, tags and the next action. Administrator screens keep their denser tables and key–value detail. Administrator copy fell 16–80% per page, mainly from page intros, banner tails and folded "not available" sections; the blocked page is unchanged. The darker administrator sidebar and the "Administration console" label are unchanged.

## Per-page measurement (visible words excluding table data)

| Page | Before | After | Change | Long paragraphs |
| --- | ---: | ---: | ---: | --- |
| sign-in | 25 | 25 | 0% | 0 → 0 |
| trader-overview | 383 | 279 | −27% | 2 → 1 |
| trader-opportunities | 149 | 78 | −48% | 2 → 0 |
| trader-opportunity | 341 | 258 | −24% | 6 → 2 |
| trader-market | 243 | 92 | −62% | 2 → 1 |
| trader-research | 180 | 129 | −28% | 2 → 1 |
| trader-decisions | 121 | 72 | −40% | 3 → 1 |
| trader-decision | 347 | 275 | −21% | 4 → 0 |
| trader-decision-minimal | 331 | 273 | −18% | 3 → 0 |
| trader-decision-hostile | 363 | 291 | −20% | 4 → 0 |
| trader-playbooks | 68 | 29 | −57% | 1 → 0 |
| trader-playbook | 161 | 129 | −20% | 2 → 1 |
| trader-portfolio | 200 | 111 | −44% | 4 → 2 |
| trader-paper | 278 | 106 | −62% | 6 → 2 |
| trader-performance | 635 | 310 | −51% | 6 → 1 |
| trader-performance-outcomes | 248 | 66 | −73% | 5 → 0 |
| trader-research-workspace | 375 | 275 | −27% | 4 → 2 |
| trader-research-rich | 361 | 261 | −28% | 4 → 2 |
| trader-insights | 600 | 311 | −48% | 5 → 1 |
| trader-insights-strategies | 231 | 83 | −64% | 4 → 0 |
| trader-insights-outcomes | 213 | 67 | −69% | 4 → 0 |
| trader-insights-insights | 2,194 | 959 | −56% | 75 → 24 |
| trader-account | 79 | 77 | −3% | 2 → 0 |
| trader-gallery | 420 | 416 | −1% | 4 → 4 |
| trader-alerts | 207 | 112 | −46% | 1 → 0 |
| trader-capital | 302 | 179 | −41% | 2 → 1 |
| trader-approvals | 78 | 44 | −44% | 2 → 1 |
| trader-providers | 86 | 40 | −53% | 1 → 0 |
| trader-blocked | 26 | 26 | 0% | 0 → 0 |
| admin-playbooks | 71 | 32 | −55% | 2 → 1 |
| admin-platform | 237 | 102 | −57% | 2 → 1 |
| admin-users | 137 | 27 | −80% | 1 → 0 |
| admin-alerts | 166 | 106 | −36% | 0 → 0 |
| admin-queues | 150 | 58 | −61% | 2 → 1 |
| admin-audit | 136 | 41 | −70% | 2 → 0 |
| admin-sources | 141 | 61 | −57% | 1 → 0 |
| admin-blocked | 45 | 45 | 0% | 1 → 1 |
| admin-operations | 141 | 117 | −17% | 2 → 1 |
| admin-news-approvals | 89 | 41 | −54% | 1 → 0 |
| admin-ai | 281 | 235 | −16% | 3 → 1 |
| admin-experts | 68 | 44 | −35% | 2 → 1 |
| admin-marketplace | 91 | 61 | −33% | 1 → 0 |
| admin-datasets | 162 | 107 | −34% | 1 → 0 |
| trader-integrations | 114 | 100 | −12% | 1 → 0 |
| trader-integrations-news | 150 | 101 | −33% | 3 → 2 |
| trader-integrations-ai | 224 | 183 | −18% | 3 → 2 |
| trader-integrations-expert | 136 | 77 | −43% | 3 → 1 |
| trader-integrations-modules | 107 | 90 | −16% | 2 → 1 |
| trader-integrations-details | 226 | 134 | −41% | 2 → 0 |
| trader-integrations-activity | 42 | 28 | −33% | 2 → 1 |
| trader-integrations-advanced | 74 | 60 | −19% | 1 → 0 |
| trader-integrations-feeds | 140 | 62 | −56% | 4 → 0 |
| quant-lab | 484 | 262 | −46% | 6 → 0 |
| quant-signals | 281 | 179 | −36% | 4 → 1 |
| quant-data | 563 | 337 | −40% | 8 → 0 |
| quant-validation | 216 | 161 | −25% | 2 → 1 |
| quant-opportunities | 157 | 87 | −45% | 2 → 1 |
| quant-learning | 85 | 55 | −35% | 1 → 0 |
| quant-alerts | 133 | 94 | −29% | 1 → 0 |
| quant-options | 283 | 234 | −17% | 3 → 2 |

Pages that changed little, and why:

- **Sign-in and blocked pages** were already a few lines.
- **Design gallery** is a reference page by design.
- **Decision detail and the hub card list** are mostly safety statements, missing-evidence states and data that must stay visible.
- **Learning insights** still carries the most text (959 words). Most of it is the insight findings the backend writes; these are data and are shown as written.

## Verification

All on the final build `Iw3fp5r_teA2Vioqc-5MB`, against the e2e stub backend on ports 3170/4070. The other session's ports 3100/4010 and localhost:3300 were not used.

| Check | Result |
| --- | --- |
| TypeScript (`tsc --noEmit`) | pass |
| ESLint (whole frontend) | pass |
| Unit tests (vitest) | 591 of 591 passed |
| End-to-end suite (Playwright) | **1,034 of 1,034 passed** (26.4 min) |
| Accessibility sweep inside it | 60 pages × 6 widths (320–1440 px) × 2 themes, axe including contrast and target size: all passed |

How the suite got there:

- **Run 1:** 90 failures. 63 were axe target-size failures on the new "More info" control (fixed with a 24 px minimum). 27 were assertions on text that had been folded. Critical text was restored to view; tests for secondary text now open the disclosures first with `openDetails(page)`.
- **Run 3:** 10 failures. One was a real defect: the folded navigation links described above. The others were short empty-state hints that should not have been split, a first sentence that was not its own element, and `openDetails` running before data loaded. All were fixed in the UI or the helper.
- **Run 4:** all passed.

Assertion changes:

- No assertion was weakened or removed. Where a test checks text that is now one click away, it opens the disclosure first and then makes the same visibility assertion.
- Two wording assertions follow the new copy and check the same facts:
  - the paper-trading row count, now "3 of the 4 loaded rows are in …"
  - the safety line.

Screenshots of every page after the change, in both themes at 1440, 820 and 390 px, are in [content-simplification/](content-simplification/). The before set is [premium-ui-v3/](premium-ui-v3/).

## Preservation

- No backend, API contract, database schema, migration, permission, authentication, trading, sizing, risk-control or live-trading code was changed. Only `frontend/src`, `frontend/e2e` and `docs/frontend` were edited in this task.
- No database reset or reseed, no provider calls, no commit, push or deploy.
- localhost:3300 was not touched and still serves the v3 build from 2026-11-17. Updating it needs the owner's go-ahead.

## Limitations

- The word count is a proxy for reading effort. It does not measure layout, scanning or comprehension, and no usability test with traders was run.
- Measurements use the e2e stub data. Real data with longer names or more rows will change the absolute counts, not the default-versus-folded split.
- Automatic splitting applies only to plain-text notes. Notes that contain links, badges or code values were split by hand where it was safe; some remain whole.
