# TWINS final audit: executive summary (4 Dec 2026)

Financial risk policy impact: NO CHANGE

## What TWINS is

TWINS is a paper-trading decision platform for options traders. It does the following:
- captures Telegram signal and news channels;
- turns option calls into claims, risk decisions and paper orders;
- adds research from 13 deterministic agents and an opportunity scanner;
- gives an administrator and a set of traders a web app (Next.js with its own BFF over a Fastify API, PostgreSQL 16, Redis/BullMQ, worker and scheduler).

**Live trading is locked.** Brokers are read-only, and paper auto-execution is on by owner decision.

Production runs on a shared Hostinger VPS (168.231.114.40) as nine isolated containers in `/opt/twins`, release `222955dd5cd7`. A Hermes OS stack runs beside it and was not touched.

## Overall readiness

**The platform is up, isolated and recoverable, but it does not do its core job in production today.**
- All nine containers are healthy. Backups reach off-host storage, and the audit chains verify.
- With no market feed, there are no market data, no research and no decisions.
- The licence scope is owner-only, so other traders would receive nothing even with a working feed.

The gap register holds **143 unique gaps: 0 P0, 5 P1, 23 P2, 62 P3, 53 P4**. No gap is blocked for lack of evidence any more.

The new terminal interface is built and tested on a branch. It is **not deployed and not the default**.

## What was verified

**Code.**
- All 363 API routes were enumerated, and the 320 catalogue routes match the server (0 permission mismatches).
- Every admin and trader capability was traced UI → BFF → API → table.

**Production, read-only, 07:54 and 09:33 UTC 4 Dec.** Nothing was written, restarted or deleted, and no secret was read.
- **Database:** 108/108 migrations applied. Per-user data sits behind RLS or out of the app role's reach: only `budget_reconciliations` and `user_sessions` lack RLS, and the app role cannot read either.
- **Network exposure:** ufw denies incoming by default and allows only 22/80/443. TWINS publishes on loopback only.
- **Containers:** 8 of 9 run non-root with a read-only root filesystem and `cap_drop: ALL`. PostgreSQL is the expected exception.
- **Secrets:** secret files are 0400 in a 0700 directory.
- **Queues:** Redis queues hold no backlog and no failed job.
- **Safety switch:** `LIVE_TRADING=false`.

## What was rebuilt

A complete replacement "terminal" interface, on branch `feat/final-audit-ui`:
- **Areas:** 14 role-aware areas (admin: Operate / Manage; trader: Trade / Research / Account) plus terminal detail pages for decisions, opportunities, research and playbooks.
- **Coverage:** every route a role may view opens a terminal screen.
- **Same back end:** every read and write uses the existing hooks and BFF, and the writes are proven byte-identical to classic.
- **Rollback:** the classic interface stays the default, one click away (cookie `twins_ui`, `TWINS_UI_DEFAULT`).
- **Capability record (area NOTES.md):** about 293 rows. Most are EQUIVALENT. PARTIAL rows are mainly classic tools embedded unchanged and bar visuals that the CSP blocks.

## What was fixed

- **DB-07:** drizzle-kit push/generate/studio are refused. They would have diffed 221 hand-written tables against a 49-table model.
- **Frontend gaps:** 16 of 24 fixed in the terminal (contradictory copy, dead controls, back-links traders could not open, naming collisions, trader pages hidden from navigation). 6 are partial, FE-13 is open and FE-23 is an owner decision.
- **Defects found during the build and fixed:**
  - the CSP dropped inline styles;
  - every page returned 500 while path lists were client-side;
  - the terminal `.ds` scope leaked into the classic dark overview, which was caught by e2e run 1 (1372/1376) and fixed in 6ec5ed6.

## What is broken in production

| Item | Evidence | Gap |
|---|---|---|
| Owner Kite feed expired | AUTH_EXPIRED 3 Dec 15:18:51 UTC; a sign-in started 4 Dec 00:34 UTC was not completed; feed volume empty; `owner_feed.schedule.list_failed` 280× in 24 h | I-8 (P1) |
| News schedule failing | `news.feed_schedule.owner_failed` on 445 of 445 ticks; 0 news collection runs ever; 8 news feeds disabled; 2 licence approvals pending | B-18 (P1), I-9 |
| Research starved | 50 of 50 agent syntheses RESEARCH_BLOCKED; the only research package has 10 of 13 agents UNAVAILABLE | AI-02 (P1) |
| Scanner idle | 1 opportunity scan ever (19 Nov); `opportunity_queue` empty | AI-03 |
| No live signals | SIGNAL channel silent since 30 Nov 05:23 UTC; 0 decisions; paper orders: no rows | T-1 (P1) |
| Alerts not delivered | CRITICAL rules `NOT_CONFIGURED`; capture-gap alert stuck OPEN (1738 occurrences) | SA-12, T-7 |
| E-mail | SMTP secrets empty while capabilities claim e-mail delivery | SA-13 |
| No market or macro data | Option snapshots, contract master, macro and market observations: 0 rows | I-14 |

## Top risks

1. **Silent outage.** The feed and news failures are logged at info level and alert no one (B-18, SA-12, AI-12).
2. **Owner-only licence scope** makes the multi-trader product single-user (ADM-07).
3. **Restorability not proven:** key escrow is unconfirmed and there is no restore drill (SA-15, D-15, D-16).
4. **Shared sign-in throttle bucket:** anyone can block sign-in for all users. Caddy forwards no client IP (SA-01).
5. **Shared host:**
   - the Caddyfile, CrowdSec and memory are owned by another product;
   - container memory limits sum to 21 GiB on 16 GiB RAM;
   - the VPS disk grew 33.6 GB in a day from on-host builds (INF-R4, ST-05, ST-01).

## Top owner decisions (`OWNER_DECISIONS_REQUIRED.md`)

- **OD-01:** sign in to Kite and fix the failing schedules.
- **OD-02:** decide the licence scope.
- **OD-04:** route CRITICAL and capture alerts.
- **OD-05:** confirm key escrow and order a restore drill.
- **OD-03:** one Caddy change for the client-IP header and the origin certificate.
- **OD-11:** review the terminal and choose when to make it the default.
- **OD-08:** approve storage cleanup.

## Recommendation

1. **Production first.** Restore the owner feed and fix the failing news and owner-feed schedules (OD-01), and turn on alert delivery (OD-04). The interface cannot show value while production produces no data.
2. **Frontend.** Once e2e run 2 passes (`TEST_AND_QUALITY_REPORT.md` §5), review the terminal in the preview as ADMIN and as TRADER. Then deploy it **opt-in** with classic as the default (stage 2 of `OLD_FRONTEND_RETIREMENT_PLAN.md`), and only later make it the default.
3. **No deploy, push or cleanup** without the owner's explicit yes.

Acceptance status per criterion is in `FINAL_ACCEPTANCE_REPORT.md`.
