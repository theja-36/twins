# TWINS completion pass after the final audit (4 Dec 2026)

Owner request (4 Dec 2026): "audit the whole project in depth and complete it". The in-depth audit had already been done that morning (reports 1-20 of this folder, 143 gaps). This pass
took that audit as its starting point: it found the root causes of the production failures the audit could only describe, fixed what engineering can fix, and proved each fix with tests on
real PostgreSQL. Branch `feat/final-audit-completion` (worktree `.claude/worktrees/p5-step46`), based on `da82de0` (the audit tip, which includes the terminal interface).

**Nothing was deployed, pushed or changed in production.** No VPS command was run (the SSH agent held no key, and the CrowdSec rule forbids a failing attempt). The Mac instance stays frozen.

Financial risk policy impact: NO CHANGE. No sizing, price bound, stop, exit, limit, fee, kill switch, approval or execution rule was touched. The opportunity scanner stays off (owner decision).

## 1. Root causes found and fixed

| Gap | What production showed | Root cause (proven) | Fix (repository) | Proof |
|---|---|---|---|---|
| **B-18, I-8, I-9** (P1) | `owner_feed.schedule.list_failed` 280x and `news.feed_schedule.owner_failed` 445x in 24 h; 0 news collection runs ever; no Kite sign-in reminder | Both schedules run inside the API process **outside any request**. With no session token, `withUser` falls back to `twins_bind_system_user`, which the API role may not call (F5, migration 0049): every tick was refused with SQLSTATE 42501, and the error was swallowed. Even after a Kite sign-in, the owner feed would not have refreshed, and the 08:45 IST reminder could never be sent (listing fails before it). | Migration **0108**: allow-list `twins_schedule_principals` + door `twins_bind_schedule_principal(user, purpose)`. New least-privilege role **twins_feed_schedule** (`infrastructure/staging/feed-schedule-role.sql`, same pattern as the trader bot's role) with its own small pool in the API (`TWINS_FEED_SCHEDULE_DATABASE_URL`); its only identity proof is the allow-list, which the role script syncs from the switches (`FEED_OWNER` while `OWNER_FEED_SCHEDULE=on`, `NEWS_FEED_SCHEDULE_OWNERS` while `NEWS_FEED_SCHEDULE=on`). The API role gets no new power; F5 is unchanged. | `tests/integration/integrations/feedScheduleRole.test.ts` (11): the 42501 refusal reproduced under the real API role; binding only an allow-listed, active owner, only for its purpose; no other door; the allow-list unreadable and unwritable by both roles; re-apply replaces it exactly; malformed lists refused. `ownerOptionFeedService.test.ts`: the **real scheduled Kite option refresh** (fake Kite, no network) runs end to end under the new role, every audit row attributed to the owner. `news/feedSchedule.test.ts`: a **real scheduled RSS collection** (scripted feed) under the new role. |
| **B-18, AI-12** (silent outage) | The failures above were logged at info level with no code, and alerted no one | No error code was kept; no alert on repeated failure | Each failure now logs its code (SQLSTATE or reason, never a message). After 5 failing ticks in a row (or 3 failed refreshes of one kind) ONE operator alert is raised through the alert relay; recovery is logged. The two schedules log failures at warn level. If a schedule is switched on but its pool is missing, the API says so at start-up and alerts. | `tests/unit/api/scheduleFailures.test.ts` (9) |
| **SA-12** (P2) | CRITICAL integrity alert (3 Dec 14:45) and the capture-gap alert (1738 occurrences) never delivered; relay delivered 0 | (1) An alert raised while no destination existed is stored `NOT_CONFIGURED`, and a repeat sighting never re-arms it: the capture-gap alert was opened on the Mac before the cut-over and stayed undeliverable on the VPS. (2) The worker's security monitor raises its CRITICAL alert with `senderConfigured: false` by design (the worker sends nothing), so it was never owed a delivery. | When the scheduler has a destination, every OPEN alert still `NOT_CONFIGURED` (never INFO, never in-app-only rules) is re-armed `PENDING` and delivered; each re-arm is audited `ops.alert.delivery_armed`. | `tests/integration/ops/r3Scheduler.test.ts` (new case): a late destination delivers both kinds; in-app-only alerts untouched |
| **AI-03, INF-13** | 1 opportunity scan ever (19 Nov); queue empty | The VPS compose file **hard-codes** `TWINS_OPPORTUNITY_ENABLED: "false"` for the scheduler (which enqueues scans) while the worker carries `true`: no scan job is ever queued | A real switch: `OPPORTUNITY_SCANNER=on|off` in `switches.env` (default **off**, today's behaviour), rendered into `generated/scheduler.env`. Switching it on is **your decision** (it creates research candidates that flow on to the strategy gate, risk and the administrator's review). | compose validated; `render_env` exercised with sample switches |
| **SA-16** | TDLib `db.sqlite*` 0644 inside the 0700 session volume | TDLib creates its files with the process umask | Session files narrowed to 0600 before the client starts; umask 0077 for what TDLib creates next; links never followed | new Python test; capture suite 138/138 |
| **T-6** | Capture README said "NOT deployed" | stale text | status rewritten | - |
| **SA-14** | "secret scan not wired into CI" | already wired on this branch line (`ci.yml`, "Secret scan (tracked files)"); the audit read the stale public `main` (SA-02) | none needed | - |

## 2. Diagnosed, not fixed (evidence needed or owner decision)

- **T-7** (capture-gap alert never clears). By design the alert stays open while a run of 20+ unexplained message ids lies in the last 24 h, so a live message does not clear it. Whether the runs are
  real losses (the 3 Dec cut-over window, the in-memory queue) or media/service posts that the capture does not store needs the production ids, which were not read. Its delivery part is fixed (SA-12).
  Proposed fix once confirmed: the capture reports the ids it skipped (content-free) so the coverage can explain them, like observed deletions.
- **T-1** (no live SIGNAL message since 30 Nov): needs the channel itself to be checked; not a code finding.
- **AI-02, I-14, ADM-08, AI-13**: downstream of the owner feed. With 0108 deployed and a Kite sign-in, data flows again; wiring the regime into the live cycles changes decisions and stays an owner decision.
- **ADM-04** (users without RLS), **T-2** (in-memory capture queue), **AI-04** (agent exporters): larger designs, proposed in their reports, not started.

## 3. Deploying this pass (each step needs your yes; nothing here has been run)

1. Generate the new role's secret ON THE VPS (never on the Mac): the two `pg_feed_schedule_password` / `db_url_feed_schedule` lines of `install-secrets-from-mac.sh` (run the script, or those two lines alone). Preflight then lists them.
2. Build the release images on the VPS from the new commit (`build-on-vps.sh`), as for every release.
3. `deploy.sh`: verified backup first, then migration **0108** (one new table, one function, a CHECK constraint widened; no data change), then `roles.sh` (creates `twins_feed_schedule`, applies its script with the allow-list from your switches), then the restart.
4. After deploy, expected within a few minutes: no more `owner_feed.schedule.list_failed` / `news.feed_schedule.owner_failed`; the Kite sign-in reminder at 08:45 IST on the next trading day if you are not signed in; RSS collection for every news connection that is ENABLED with an APPROVED licence; previously undelivered alerts (including the capture-gap alert) delivered once to your Telegram alerts bot.
5. Rollback: `rollback.sh` to `222955dd5cd7`. 0108 is additive; the previous release ignores the new table and role.

## 4. What only you can do

- Sign in to Kite (daily, 06:00 IST expiry) and approve the RSS licences per source (OD-01).
- Decide `OPPORTUNITY_SCANNER` (AI-03), the licence scope (OD-02 / ADM-07), key escrow and a restore drill (OD-05), the Caddy client-IP change (OD-03 / SA-01), storage cleanup (OD-08), and when the terminal interface becomes the default (OD-11).
- Approve the deploy of this pass (and, separately, the push of the branch).

## 5. Terminal interface defects found by the first complete browser run (fixed)

The audit's e2e run 2 of the terminal interface had been cut off by an app restart. The full browser suite on this branch (1,402 tests) found 10 failures, all in the terminal, all real:
- the top-bar Alerts / Inbox entries read the operations overview or the inbox **on routes the role may not open** (a refused page must request no data), including the four detail routes; the frame now
  asks the registry's new `pathAccess` (exact screens by `canView`, detail pages by their list's detail rule, as the detail pages check it);
- their spoken names did not start with their visible text (WCAG 2.5.3);
- section tab lists lost keyboard focus when a key changed the page (the list re-renders on the new route) and a slower, earlier navigation could undo a newer choice; the tab list now keeps
  focus on the selected tab through the route change, and the eight tabbed areas ignore route updates for an earlier choice;
- a 64-character evidence hash widened the opportunity detail page on a 375 px phone; links in metric sub-lines were not underlined; a tab count inside a primary button was below 4.5:1;
  wide data tables could not be reached by keyboard (now focusable regions);
- three comments named a backend path, which the browser-safety rule forbids (unit test).

## 6. Test evidence (fresh throwaway PostgreSQL 16 + Redis 7, 4 Dec 2026)

| Suite | Result |
|---|---|
| Root lint / type-check | 0 errors |
| Root unit (vitest, incl. the Python capture suite) | 5,993 / 5,993 (one boundary failure, comments, fixed) |
| Python capture suite (direct) | 138 / 138 |
| Migrations | 109 of 109 apply on an empty database; `verify-migrations.mjs` passes |
| Integration (real PostgreSQL, synthetic data) | 2,135 passed, 0 failed, 58 opt-in skipped (the one first-run failure, the RLS exception list, fixed and re-run) |
| Frontend type-check / lint | 0 errors |
| Frontend unit | 1,173 / 1,173 (shell tests updated for the new names and the refused-route rule) |
| Browser, full suite (6 widths, both themes, axe) | first run 1,391 passed, 11 failed (section 5; one was a closed browser in Quant Lab, which passed on re-run); terminal specs after the fixes: **26 / 26** (a11y at all six role/width combinations, permissions, workflows, switch); Quant Lab passed on re-run |
| Keyboard tab lists, repeated (ADMIN and TRADER at 1440 px, 4 repeats) | 6 of 8 runs clean; 2 runs each had ONE intermittent miss (a different route each time: "selected tab 0 instead of 1", "Home selected tab 3 instead of 0") while the Mac ran at load average 150-260 from other processes. **FIXED since (FE-25):** sections now switch in place without a route navigation, late address updates are ignored; after the fix 26 / 26 terminal specs and 8 / 8 keyboard runs pass. Original finding: a tab choice made while an earlier route change is still in flight can still lose to it under heavy load, despite the remembered-choice fix; not hidden, not retried away. Next step: make the section tabs local state with `history.replaceState` (no route re-mount), then re-run. Terminal is not deployed. |

## 7. Warm redesign of the terminal interface (owner direction, 4 Dec 2026)

The owner found the terminal look confusing and asked for a friendly, clear, neat, premium design (a warm dashboard reference). `frontend/src/ds/warm.css` re-themes the whole terminal from its tokens:
cream page, white rounded cards with soft shadows, one burnt-orange accent (AA contrast kept: #c2410c), a sidebar card with an orange active item and Sign out / Classic interface at its foot,
a "Welcome back" top bar with a section search and a profile chip, key figures as separate cards with colour chips, pill-shaped section tabs, roomier tables. No behaviour changed.
Checked: frontend type-check and lint clean, 226 / 226 terminal unit tests, 26 / 26 terminal browser specs (axe WCAG 2.2 AA at six role/width combinations). Charts from the reference are added only where real data exists.
