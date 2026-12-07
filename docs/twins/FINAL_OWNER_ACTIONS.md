# TWINS remaining owner actions (26 November 2026)

*Deliverable 12. Only genuine external blockers: things that need your approval, your sign-in, your data, a credential or a permission. Everything that could be done safely without them has been done in the repository (see the completion reports). Nothing below has been done for you.*

## A. Approvals I can carry out on your "yes" (each with a backup and a rollback path)

| # | What | Effect | Risk / rollback |
|---|---|---|---|
| A1 | ~~**Worker restart**~~ **DONE 26 Nov 00:38:47 UTC** (`up`; verify-db 58 PASS; details `FINAL_LIVE_STATE_REPORT.md` §7). to load this mission's worker-side changes: parser `telegram-regex-v4` (no invented instruments), the Yahoo switch (OFF), the news relevance score, the market-regime provider for the research agent | stops the unapproved Yahoo calls; stops fake "ONLY" signals; scores news relevance; market-context agent reports a real (or honestly stale) regime | no migration (`pending-migrations`: none). `up` restarts the API, worker and web app (there is no worker-only command); the database, Redis and the Telegram capture containers are not touched. Backup first. Rollback: nothing is committed, so the previous worker code exists only as the edits listed in the test report §9; each is small and isolated and can be reverted by hand, then `up` again |
| A2 | ~~API + web deploy~~ **DONE with A1** (the API restart loaded the broker-portfolio module and the readiness text; the web build was already current) | none visible except readiness text | no migration; `build-frontend` + `restart-api` + `restart-frontend` |
| A3 | Commit the working tree (859+ paths across all sessions) | nothing at runtime | your decision on what to commit and how |

## B. Your own sign-ins and data entry

| # | What | Why it blocks |
|---|---|---|
| B1 | ~~**Issue the trader's Access Code**~~ **No longer blocks the feed** (corrected 2 Dec 2026): since the deploy of 28 Nov (`DEPLOY_P42_P43_2026-11-28.md`) the feed owner is your own administrator account `d7cb7484…`, not the trader `02465d52…`. The trader still has no Access Code; issue one only if the trader is to sign in for their own use | — (not a feed blocker) |
| B2 | **Kite sign-in in market hours as the feed owner `d7cb7484…` (your administrator account)** (procedure: `FINAL_KITE_INTEGRATION_REPORT.md` §3), then both refresh buttons and Scan now | no market data since 19 Nov; `d7cb7484`'s token (signed in 28 Nov 22:32 IST, after the close) expired 29 Nov 06:00 IST |
| B3 | **Instrument terms and the NFO options fee schedule** (Platform datasets, from the official documents in `POSITION_SIZING.md` §10) | sizing refuses without them: no paper trade can be sized |
| B4 | **Capital and risk policy** for the trader (Capital & Risk) if not already set | sizing |
| B5 | **Replay the signal channel's history and publish its model** (Quant → Signals / Knowledge) | every Telegram risk decision says `source_intelligence_unavailable` |

## C. Decisions only you can make

| # | Decision | Options |
|---|---|---|
| C1 | **G-19 audit-trail row-level security** (a migration; a trader can read the whole audit trail at the database level today) | approve the migration work (rehearsal on a restored copy first) or accept the API-only boundary |
| C2 | Set `TWINS_SOURCE_DEFAULT_LEVEL_BASIS` for the signal channel (levels are premium unless stated) | only if you know the channel writes premium levels |
| C3 | Expiry written without a year: may TWINS resolve it against the contract master when exactly one listed contract matches? | today: never (refused) |
| C4 | Regime in the evaluation / decision / management cycles (today `null`; research has it after A1) | changes sizing and gating |
| C5 | Show Kite funds / holdings / positions in TWINS (code ready, no route) | yes / no |
| C6 | D19 (challenger for scanner candidates), D23 (paper fills follow presses or continuous data), D11 (spread limit), D21, D9 (rate for TWINS's greeks), D20 (sandbox), D8 (scheduled scans) | see `MASTER_ROADMAP_2026-11-18.md` |
| C7 | AI routes on under the $10 budget | today off; 0 AI runs |
| C8 | Ledger export to the news agent; crawling | both off by rule |

## D. Credentials and permissions (external)

| # | Provider | Needed |
|---|---|---|
| D1 | SMTP | provider account + verified sending domain (real e-mail; today the local outbox) |
| D2 | External alerts | a relay or webhook destination (capture outages went unnoticed, G-1) |
| D3 | Upstox / Dhan / FRED / Apify | their credentials (Apify actor runs also need a paid-run approval each) |
| D4 | SEBI | your permission e-mail before its feed is stored |
| D5 | PIB / RBI / Moneycontrol | their permission (robots or terms refuse TWINS today) |
| D6 | An off-host backup destination | backups sit on the same disk as the database |

## E. Housekeeping (yours, unchanged)

Correct the owner e-mail stored as `…@gamil.com` (script ready; type the exact address); approve or reject the pending gmail administrator request; the OpenRouter monthly key reset; removing administrator `ba0c06a5`'s older OpenRouter connection (needs your explicit yes).
