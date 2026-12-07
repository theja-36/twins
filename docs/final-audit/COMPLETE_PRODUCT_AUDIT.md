# TWINS complete product audit (4 Dec 2026)

One page that consolidates the final audit. Each domain has an overall status, the evidence behind it, and a link to the detail report. Production facts come from read-only evidence collected on the VPS (168.231.114.40, release `222955dd5cd7`) at 07:54 UTC and 09:33 UTC on 4 Dec 2026: SELECT-only queries, container logs, status files, switch names, `docker inspect`, ufw, the Caddy site block and Redis queue counts; nothing was written, restarted, deleted or pruned. Code facts come from branch `feat/final-audit-ui`. Every gap is listed in `GAP_REGISTER.md`. Every decision that only the owner can take is in `OWNER_DECISIONS_REQUIRED.md`.

Financial risk policy impact: NO CHANGE. The audit changed no capital, sizing, limit, eligibility, entry/exit rule, risk-engine decision, paper auto-execution or live-trading behaviour. `LIVE_TRADING=false` is VERIFIED in production.

Status vocabulary: VERIFIED, PARTIALLY VERIFIED, UNVERIFIED, NOT IMPLEMENTED, BLOCKED, BROKEN, REDUNDANT.

## 1. Verdict

The platform is up, isolated and recoverable. All 9 TWINS containers are healthy with 0 restarts. The off-host backup upload is verified, and the audit chains verified ok. **It does not do its core job in production today:** the owner market feed is down and its schedules fail on every tick, so there are no market data, no research and no decisions (0 decisions, 0 AI runs). The market-data licence scope is owner-only, so other traders receive nothing even when the feed works. No P0 gap was found. There are 5 P1 gaps (AI-02, I-8, T-1, B-18, ADM-07) out of 143 unique gaps. No gap is BLOCKED for lack of evidence any more. A replacement "terminal" interface is built on `feat/final-audit-ui` (not deployed, not the default); see `EXECUTIVE_SUMMARY.md` and `FINAL_ACCEPTANCE_REPORT.md`.

## 2. Per-domain status

| Domain | Overall status | Key evidence (4 Dec 2026 unless stated) | Main gaps | Detail report |
|---|---|---|---|---|
| Admin | PARTIALLY VERIFIED | Admin capabilities traced UI → BFF → API → table in code; unit tests pass; 4 users (2 ADMIN, 2 TRADER); 1131 audit_events (newest 4 Dec 03:00 UTC); no MFA; approvals spread over five places | ADM-01, ADM-04, ADM-05, ADM-07, ADM-09–ADM-18 | [ADMIN_AUDIT.md](ADMIN_AUDIT.md) |
| Trader | BLOCKED (licence scope) / PARTIALLY VERIFIED (code) | OWNER_ONLY active (`FEED_OWNER` set); 0 decisions; paper_orders returned no rows; 0 broker connections; 0 trader Telegram messages with `TRADER_BOT=on` | TRD-03 (= ADM-07), TRD-01/02/06/09, TRD-10 | [TRADER_AUDIT.md](TRADER_AUDIT.md) |
| Frontend | PARTIALLY VERIFIED (classic); terminal BUILT, not deployed | 47 classic routes with stale copy, dead controls and duplicate screens. Terminal interface on `feat/final-audit-ui`: 14 areas + 4 detail pages, every route each role may view mapped; route sweep 282 visits with 0 failures; classic e2e run 1 1372/1376 (4 failures fixed in 6ec5ed6); run 2 PENDING. Classic stays the default (`twins_ui` / `TWINS_UI_DEFAULT`) | FE: 16 FIXED, 6 PARTIAL (terminal), FE-13 OPEN, FE-23 OWNER DECISION | [FRONTEND_SCREEN_INVENTORY.md](FRONTEND_SCREEN_INVENTORY.md), [FRONTEND_REDESIGN_SPEC.md](FRONTEND_REDESIGN_SPEC.md), [OLD_FRONTEND_RETIREMENT_PLAN.md](OLD_FRONTEND_RETIREMENT_PLAN.md) |
| Backend / API | PARTIALLY VERIFIED; schedules BROKEN | 363 routes enumerated; catalogue = server (320/320); worker ran 445 planning/decision/auto-execution cycles in 24 h; scheduler 2851 RAN per evaluation job in 48 h, 29 MISSED and caught up; `news.feed_schedule.owner_failed` 445× and `owner_feed.schedule.list_failed` 280× in 24 h; Redis/BullMQ (09:33): 0 waiting/failed in all 4 queues, `signal_queue` 137 completed, `opportunity_queue` and `market_queue` empty | B-18 (P1), B-03, B-05, B-10 | [BACKEND_AND_API_AUDIT.md](BACKEND_AND_API_AUDIT.md) |
| AI agents | BROKEN (research) / VERIFIED unused (LLM) | Agent engine on since 19 Nov; 50 orchestrator runs, 50/50 syntheses RESEARCH_BLOCKED; 650 agent runs; 0 of 15 LLM routes enabled; 0 ai_task_runs; $0 spent; model catalogue last refreshed 20 Nov | AI-02 (P1), AI-03, AI-04, AI-12, AI-01, AI-05, AI-06 | [AI_AGENT_AUDIT.md](AI_AGENT_AUDIT.md) |
| Telegram | PARTIALLY VERIFIED | Capture READY, 3 channels ACTIVE (1 SIGNAL, 2 NEWS); 270 messages all-time; 0 duplicate rows; 314/314 unique event keys; outbox 302 rows all COMPLETED; SIGNAL channel has had no live message since 30 Nov 05:23 UTC; capture-gap alert OPEN since 3 Dec 02:28 UTC | T-1 (P1), T-2, T-4, T-7, T-8, T-10, T-11 | [TELEGRAM_AND_DATA_PIPELINE_AUDIT.md](TELEGRAM_AND_DATA_PIPELINE_AUDIT.md) |
| Market data / news integrations | BROKEN | Owner Kite EXPIRED (3 Dec 15:18:51 UTC); feed volume empty; 0 news collection runs ever; 8 news-feed instances DISABLED; 2 licence approvals PENDING; option snapshots, contract master, macro and market observations all 0 rows; web crawl off; SMTP not configured | I-8 (P1), I-9, I-14, I-7, I-10 | [INTEGRATION_AUDIT.md](INTEGRATION_AUDIT.md) |
| Database / isolation | PARTIALLY VERIFIED | DB 42 MB; 108 migrations applied; RLS enabled on 105 of 222 public tables (103 forced), 149 policies; runtime roles are not superusers; `twins_owner` is superuser + BYPASSRLS; per-user tables without RLS live: only `budget_reconciliations` and `user_sessions`, neither readable by the app role (09:33); per-role grants collected; DB-07 FIXED (`fe8e02c`) | ADM-04, SA-03, D-12 | [DATABASE_AUDIT.md](DATABASE_AUDIT.md) |
| Security / auth | PARTIALLY VERIFIED | No P0/P1 security finding; shared sign-in throttle bucket (SA-01); CRITICAL alert of 3 Dec undelivered; SMTP empty while capabilities claim e-mail; fail2ban sshd 0 banned; 09:33: ufw default-deny with 22/80/443 only, TWINS loopback-only, 8 of 9 containers non-root with read-only rootfs (postgres the expected exception), secret files 0400 in a 0700 directory, Caddy `tls internal` with no client-IP header; CrowdSec not read | SA-01, SA-12, SA-15, SA-13, SA-03, SA-10, SA-17, SA-19 | [SECURITY_AUDIT.md](SECURITY_AUDIT.md) |
| Infrastructure / reliability | VERIFIED (running) / PARTIALLY VERIFIED (resilience) | 9 TWINS containers healthy, 0 restarts, started 00:55:42 UTC 4 Dec after a host reboot; backup and audit-verify timers active; off-host upload verified 3 Dec 18:14 UTC; no restore-drill timer; memory limits 21312 MiB on 15992 MiB RAM; no external uptime probe; stale heartbeat rows | INF-R6, D-16, SA-15, INF-R10, INF-11 | [INFRASTRUCTURE_AUDIT.md](INFRASTRUCTURE_AUDIT.md) |
| Storage | VERIFIED (measured); cleanup pending owner approval | VPS disk 102G used / 92G free (53 %); build cache 47.47 GB; 6 superseded TWINS release image sets (shared layers; 14.42 GB reclaimable across all images); 43 dangling images; Mac data volume 90 % full (21 GiB free). Nothing deleted or pruned | ST-01, ST-02, ST-05, ST-07, D-14 | [STORAGE_AND_RESOURCE_AUDIT.md](STORAGE_AND_RESOURCE_AUDIT.md) |
| Testing / CI | PARTIALLY VERIFIED | Frontend vitest 947/947 and backend unit suites 557/557 passed during the audit; DB-door/RLS integration tests not run (no rehearsal DB); no test crosses a real provider boundary; secret scan not wired into CI; terminal: tsc and eslint clean, vitest 1083/1083 (pre-integration) and terminal suites 152/152, route sweep 0 failures, classic e2e run 1 1372/1376 (fixed), run 2 PENDING | ADM-05, AI-11, SA-14, SA-09 | [TEST_AND_QUALITY_REPORT.md](TEST_AND_QUALITY_REPORT.md) |

## 3. Gaps by severity

From `GAP_REGISTER.md` (unique gaps; duplicates counted once):

| P0 | P1 | P2 | P3 | P4 | Total |
|---|---|---|---|---|---|
| 0 | 5 | 23 | 62 | 53 | 143 |

## 4. What unblocks the most

1. **Restore the owner market feed and fix the failing schedules** (OD-01). This settles I-8, B-18 and I-14, and unblocks AI-02, AI-03, ADM-08 and every downstream decision.
2. **Decide the licence scope** (OD-02). Without it, the multi-trader product serves only the owner.
3. **Deliver alerts** (OD-04). CRITICAL and capture alerts currently reach no one, and both of the outages above stayed silent.
4. **Key escrow and a restore drill** (OD-05). The off-host copies exist but have not been proven restorable.
5. **Trusted client IP** (OD-03). Removes the shared sign-in denial risk.

## 5. Reports in this audit

| Report | Scope |
|---|---|
| [EXECUTIVE_SUMMARY.md](EXECUTIVE_SUMMARY.md) | One-page summary and recommendation |
| [SECURITY_AUDIT.md](SECURITY_AUDIT.md) | Auth, BFF, secrets, dependencies, host controls |
| [INFRASTRUCTURE_AUDIT.md](INFRASTRUCTURE_AUDIT.md) | VPS layout, containers, monitoring, backups, risks |
| [STORAGE_AND_RESOURCE_AUDIT.md](STORAGE_AND_RESOURCE_AUDIT.md) | Disk and memory on the Mac and VPS; cleanup recommendations |
| [DATABASE_AUDIT.md](DATABASE_AUDIT.md) | Migrations, RLS, roles, sizes, backups |
| [BACKEND_AND_API_AUDIT.md](BACKEND_AND_API_AUDIT.md) | Routes, jobs, schedules, dead code |
| [AI_AGENT_AUDIT.md](AI_AGENT_AUDIT.md) | Research agents, LLM routes, gateway, budget |
| [INTEGRATION_AUDIT.md](INTEGRATION_AUDIT.md) | Providers, feeds, news, mail, relay |
| [TELEGRAM_AND_DATA_PIPELINE_AUDIT.md](TELEGRAM_AND_DATA_PIPELINE_AUDIT.md) | Capture, ingestion, outbox, downstream pipeline |
| [ADMIN_AUDIT.md](ADMIN_AUDIT.md) | Administrator capabilities |
| [TRADER_AUDIT.md](TRADER_AUDIT.md) | Trader capabilities |
| [FRONTEND_SCREEN_INVENTORY.md](FRONTEND_SCREEN_INVENTORY.md) | Every classic screen, copy and control |
| [FRONTEND_REDESIGN_SPEC.md](FRONTEND_REDESIGN_SPEC.md) | Terminal interface specification |
| [OLD_FRONTEND_RETIREMENT_PLAN.md](OLD_FRONTEND_RETIREMENT_PLAN.md) | Stages, rollback and gates for retiring the classic interface |
| [GAP_REGISTER.md](GAP_REGISTER.md) | Every gap in one table |
| [OWNER_DECISIONS_REQUIRED.md](OWNER_DECISIONS_REQUIRED.md) | Decisions only the owner can take |
| [TEST_AND_QUALITY_REPORT.md](TEST_AND_QUALITY_REPORT.md) | Tests, sweep, e2e and financial-safety verification |
| [FINAL_ACCEPTANCE_REPORT.md](FINAL_ACCEPTANCE_REPORT.md) | Acceptance criteria with PASS / PARTIAL / FAIL / PENDING |
| [IMPLEMENTATION_PROGRESS.md](IMPLEMENTATION_PROGRESS.md) | Working log and execution checklist |
| [README.md](README.md) | Index of the 20 reports |
