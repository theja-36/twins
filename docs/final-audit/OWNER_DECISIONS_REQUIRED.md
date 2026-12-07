# TWINS owner decisions required (final audit, 4 Dec 2026)

These decisions can be taken only by the owner. Nothing listed here has been changed. Each item names the gaps it settles (see `GAP_REGISTER.md`), the options, a recommendation, the risk, and what happens if no decision is taken. A decision counts only when the owner types it in the working session; no agent or document can give it.

Financial risk policy impact: NO CHANGE. No option below changes capital, sizing, limits, eligibility, entry/exit rules, risk-engine decisions, paper auto-execution or the live-trading lock unless the owner approves that change separately and explicitly.

## Summary

| # | Decision | Gaps | Urgency |
|---|---|---|---|
| OD-01 | Restore the owner market feed (daily Kite sign-in) and fix the failing schedules | I-8, B-18, AI-02, AI-03, I-14, ADM-06, ADM-08 | High (P1) |
| OD-02 | Market-data licence scope (`FEED_OWNER`, co-holders) | ADM-07, TRD-03, TRD-10 | High (P1) |
| OD-03 | Caddy trusted client-IP header and origin certificate (one Caddy restart on the shared host) | SA-01, SA-05, SA-19 | Medium (P2) |
| OD-04 | Alert delivery for CRITICAL and capture alerts | SA-12, T-7, ADM-15 | Medium (P2) |
| OD-05 | Key escrow for backups and the credential vault | SA-15, D-15, D-16 | Medium (P2) |
| OD-06 | Superuser role in dedicated database mode | SA-03, D-04, SA-04 | Low (P3) |
| OD-07 | SMTP / e-mail delivery | SA-13, ADM-02, ADM-03, I-12 | Medium (P2) |
| OD-08 | Storage cleanup approval (VPS and Mac) | ST-01–ST-14, INF-R2, INF-R5, D-14 | Medium (P2–P3) |
| OD-09 | Enabling any AI route | AI-01, AI-05, AI-06, AI-07, AI-15 | Low (P3) |
| OD-10 | Approval bot: deploy or retire | B-05, I-2 | Low (P3) |
| OD-11 | Frontend default switch to the terminal and classic retirement date | FE-01–FE-24; `OLD_FRONTEND_RETIREMENT_PLAN.md` | Medium |
| OD-12 | Pushing history and branches to the public repository | SA-02, SA-07 | Low (P3) |
| OD-13 | Telegram history and media handling | T-4, T-9, T-10 | Medium (P2) |
| OD-14 | Stale connections and news sources | AI-05, I-9, I-10 | Low (P3) |
| OD-15 | Host-level items outside TWINS (CrowdSec, SSH exposure, panel firewall, HSTS, uptime probe) | SA-08, SA-17, INF-R1, INF-R4, INF-R6 | Low (P3) |

## Decisions

### OD-01 Restore the owner market feed
- **Evidence:** the owner's Kite connection is EXPIRED (AUTH_EXPIRED 3 Dec 15:18:51 UTC; a sign-in was started at 00:34:14 UTC 4 Dec and not completed). The feed volume is empty. In 24 h the API logged `owner_feed.schedule.list_failed` 280 times and `news.feed_schedule.owner_failed` 445 times. All 50 research syntheses are RESEARCH_BLOCKED; there are 0 decisions.
- **Options:** (a) the owner completes the daily Kite sign-in, and engineering then investigates why the schedule listing fails even before that; (b) switch the feed schedules off until a feed owner is ready, so the failures stop; (c) leave as is.
- **Recommendation:** (a). Completing the sign-in is owner-only. The fix to the schedule error and an alert on repeated failure are engineering work that needs the owner's yes.
- **Risk:** low. Market data is read-only, and this changes no risk rule.
- **If no decision:** no market data, no research, no decisions and no paper trades for any user. The failures stay silent (info-level logs).
- **Update, completion pass (4 Dec 2026, `COMPLETION_PASS_2026-12-04.md`):** the engineering half of (a) is done in the repository, not deployed. The listing failed because the schedules run outside any request and the API role may not bind a user there (42501 on every tick). Migration 0108 and the new `twins_feed_schedule` role fix it, and repeated failures now alert. What remains is yours: approve the deploy, then the daily Kite sign-in and the RSS licences.
- **Opportunity scanner (AI-03, new switch):** the scheduler never queued a scan because the VPS compose file hard-coded it off. It is now `OPPORTUNITY_SCANNER=on|off` in `switches.env`, default off (today's behaviour). Turning it on creates research candidates from the owner feed's bars every 15 minutes in market hours; everything after them (strategy gate, risk, your review, distribution) is unchanged. Recommendation: on, after the feed has worked for a day.

### OD-02 Market-data licence scope
- **Evidence:** `FEED_OWNER` is set, so OWNER_ONLY scope is active (VERIFIED 4 Dec). Market-derived reads and decisions are refused to every user except the owner and co-holders; `FEED_COHOLDERS` is empty.
- **Options:** (a) keep OWNER_ONLY; other traders see no market data or decisions; (b) name co-holders who are covered by the owner's data licence; (c) obtain a licence that covers redistribution to all traders.
- **Recommendation:** decide according to the actual Kite/exchange licence terms. Until then keep (a), and tell traders in the UI that their decisions depend on it.
- **Risk:** (b) or (c) without licence cover is a compliance risk.
- **If no decision:** the multi-trader product cannot work; traders get nothing actionable.

### OD-03 Caddy trusted client-IP header (SA-01)
- **Evidence:** `twins-web` has no trusted client-IP header, so every client shares one throttle bucket. Confirmed live 4 Dec 09:33 UTC: the TWINS Caddy block forwards only `X-Forwarded-Proto`, and `twins-web` has no `TWINS_TRUST_PROXY_HEADER`. The same block uses `tls internal`, so Cloudflare cannot validate the origin certificate (SA-19); both fixes need the same Caddy edit and restart. 30 sign-in attempts in 10 min by anyone block sign-in for everyone, and the shared write bucket includes position exit/stop.
- **Options:** (a) configure the shared Caddy (`hos-caddy`) to pass a trusted client IP, set `TWINS_TRUST_PROXY_HEADER`, optionally install a Cloudflare origin certificate with "Full (strict)", and restart Caddy in a quiet window; (b) trust `cf-connecting-ip` only after locking the origin to Cloudflare; (c) accept the risk.
- **Recommendation:** (a), with exit/stop exempt from the shared write bucket. The Caddy restart briefly affects other products on the host, so it is the owner's call.
- **Risk:** a Caddy restart is a short outage for every site behind it. A misconfigured header lets clients spoof their IP.
- **If no decision:** anyone can deny sign-in to all users at will.

### OD-04 Alert delivery
- **Evidence:** the alert relay sends to Telegram. It has delivered 0 alerts since its 00:55:51 UTC restart. Only `ops.schedule.missed` alerts were ever DELIVERED. The CRITICAL `security.integrity_failed` alert of 3 Dec 14:45:32 UTC and the `ops.capture.gap` alert (OPEN since 3 Dec 02:28 UTC, 1738 occurrences) are NOT_CONFIGURED for delivery.
- **Options:** (a) route all CRITICAL rules and the capture rules to the relay; (b) also add an e-mail or webhook destination (the webhook secret files are empty today); (c) keep as is.
- **Recommendation:** (a) now, (b) once OD-07 is decided.
- **Risk:** more alert noise. The capture-gap rule must first be fixed so it clears (T-7).
- **If no decision:** critical events are recorded but nobody is told.
- **Update, completion pass (4 Dec 2026):** (a) needed no new routing: the relay was configured, but an alert raised while no destination existed kept `NOT_CONFIGURED` for ever, and the worker raises its CRITICAL integrity alert with no sender by design. Fixed in the repository (not deployed): the scheduler re-arms such alerts and delivers them. Expect one delivery of each open alert after the deploy, including the capture-gap alert, whose cause (T-7) is still to be confirmed from production data.

### OD-05 Key escrow
- **Evidence:** the off-host backup upload was verified on 3 Dec 18:14 UTC (daily, weekly, monthly). There is no evidence that the age private identity or the vault key ring is held off-host. There is no restore-drill timer.
- **Options:** (a) the owner stores both keys in two independent places (for example a password manager and an offline copy) and confirms it; (b) keep them only on the Mac Keychain.
- **Recommendation:** (a), followed by a monthly restore drill on a recovery host.
- **Risk:** escrow copies must be protected as well as the originals.
- **If no decision:** if the Mac is lost, backups cannot be decrypted and stored credentials cannot be read.

### OD-06 Superuser role in dedicated mode
- **Evidence:** `twins_owner` has superuser and BYPASSRLS. Every runtime role has neither (the API runs as `twins_app`; worker and scheduler run as `twins_system`). The audit-chain verifier, migrations, ops scripts and backups run as `twins_owner`.
- **Options:** (a) keep it; (b) create a NOSUPERUSER migration-owner role and a read-only verifier role.
- **Recommendation:** (b) at the next planned maintenance window, after a rehearsal on a copy.
- **Risk:** role changes can break migrations or backups if they are not rehearsed.
- **If no decision:** the verifier keeps the power to rewrite the chain it checks. That is acceptable only while host access stays tightly held.

### OD-07 SMTP / e-mail delivery
- **Evidence:** every SMTP secret file and `mail_from*` is EMPTY. The public capabilities endpoint still reports `emailDelivery:true`, most likely because a file outbox is configured. Access Codes are relayed by hand.
- **Options:** (a) configure an SMTP provider; (b) stay without e-mail, and make the capabilities flag and the UI say so.
- **Recommendation:** decide (a) or (b). In either case the flag must stop claiming e-mail delivery when no mail can leave the host.
- **Risk:** (a) adds a provider credential to manage.
- **If no decision:** password resets and approval e-mails silently go nowhere.

### OD-08 Storage cleanup approval
- **Evidence:** see `STORAGE_AND_RESOURCE_AUDIT.md`. On the VPS: build cache 47.47 GB (26.19 GB private), 6 superseded TWINS release image sets (shared layers, so the real reclaim is lower than their sum; Docker reports 14.42 GB reclaimable across all images), 43 dangling images, 7 superseded release directories, and container memory limits of 21312 MiB on 15992 MiB RAM. On the Mac: the data volume is 90 % full, with 21 GiB free.
- **Options:** approve each row of the cleanup table (R1–R14) one by one, or none.
- **Recommendation:** approve R1 (5 oldest TWINS image sets) and the Mac artefact cleanups first. Approve the build-cache prune only after confirming that no other product on the host relies on that cache. Keep `222955dd5cd7` (current) and `56541db649da` (rollback). Never touch Hermes, `hos-*` or `arcatic-web` resources.
- **Risk:** a wrong prune breaks rollback (INF-R8) or another product's builds.
- **If no decision:** disk keeps growing with every on-host build. The VPS has 92 GB free today; the Mac is close to full.

### OD-09 Enabling any AI route
- **Evidence:** 0 of 15 routes are enabled; there have been 0 AI runs and $0 spent. The model catalogue was last refreshed on 20 Nov (stale). 3 models are APPROVED and 455 UNREVIEWED. The budget is $10 a month and not paused. Telegram-sourced tasks are refused by design (decision T1).
- **Options:** (a) keep all routes off and label AI features as disabled in the UI; (b) enable selected non-Telegram routes (for example RESEARCH_SUMMARY) after a catalogue refresh, within the $10 budget.
- **Recommendation:** (a) until the feed (OD-01) works, because research is blocked anyway.
- **Risk:** (b) sends data to a third-party model provider; data-collection deny is on, zero data retention is off.
- **If no decision:** AI screens keep showing agents that never run.

### OD-10 Approval bot
- **Evidence:** the approval bot appears only in the staging compose file. Production has no container, and `approval_bot_state` and `approval_bot_events` are empty. The trader bot (`TRADER_BOT=on`) overlaps it.
- **Options:** (a) retire it and archive its code; (b) deploy it.
- **Recommendation:** (a), unless the owner needs approvals in Telegram that the trader bot cannot carry.
- **If no decision:** dead code and an unused schema remain.

### OD-11 Frontend default switch and classic retirement date
- **Evidence:** the terminal interface is being built on `feat/final-audit-ui` (not deployed). The classic interface is the default (`TWINS_UI_DEFAULT` unset) and fully recoverable.
- **Options:** follow the stages in `OLD_FRONTEND_RETIREMENT_PLAN.md`: review, opt-in, default terminal, classic read-only fallback, removal.
- **Recommendation:** approve each stage separately, only after its gates pass. Set the removal date only after N weeks (proposed: 4) at the default stage with no rollback.
- **Risk:** a regression in a less-used screen. The cookie switch makes rollback instant.
- **If no decision:** both interfaces are kept, and the classic copy keeps its stale and contradictory text.

### OD-12 Pushing history and branches
- **Evidence:** public `main` is 195 commits behind the deployed code and pins vulnerable dependencies (SA-02). A parent commit on a public pushed branch contains a non-credential Telegram chat id (SA-07). Local commits on this branch are not pushed.
- **Options:** (a) fast-forward `main` (or change the default branch) after a secret scan; (b) also rewrite or delete the branch that carries the chat id; (c) leave as is.
- **Recommendation:** (a) after a clean secret scan; (b) at the owner's discretion.
- **Risk:** pushing publishes code to a PUBLIC repository; a history rewrite affects every clone.
- **If no decision:** Dependabot keeps flagging vulnerabilities that production no longer has.

### OD-13 Telegram history and media handling
- **Evidence:** the 3 Dec backfill fed imported history into candidacy and risk like live messages (35 claims and 87 risk decisions since capture start). 225 media-only posts were skipped as `no_text`. All 3 channels are `source_class` UNVERIFIED.
- **Options:** (a) confirm "leave as is"; (b) ask engineering to gate history out of execution. That is an execution-behaviour change and needs explicit approval. (c) classify the 3 sources.
- **Recommendation:** decide (a) or (b) explicitly, and do (c).
- **If no decision:** future backfills may create paper decisions from old messages.

### OD-14 Stale connections and news sources
- **Evidence:** a second OpenRouter connection and an old Kite row (account ba0c06a5) are still ENABLED. 2 Telegram intake instances have no webhook. An anthropic row is left over. 2 news licence approvals are PENDING. All 8 news-feed instances are DISABLED.
- **Options:** approve removal or disabling of each stale row; approve or reject each pending news licence.
- **Recommendation:** remove the old OpenRouter connection (already flagged as needing an explicit yes). Decide the pending licences.
- **If no decision:** the Hub shows misleading state, and an extra API key stays live.

### OD-15 Host items outside TWINS
- **Evidence:** CrowdSec (not TWINS) banned the operator's address on 4 Dec after the audit's failed SSH attempts; the ban expired at about 05:10 UTC. Live 4 Dec 09:33 UTC: ufw is active with default deny and allows only 22/tcp, 80/tcp, 443/tcp and 443/udp from anywhere; only sshd and Caddy listen publicly. CrowdSec was not read. There is no Hostinger panel firewall, so SSH accepts connections from any address (fail2ban guards it). Edge HSTS lacks includeSubDomains. There is no external uptime probe.
- **Options:** for each item, act or accept.
- **Recommendation:** add an external uptime probe, align HSTS at the edge, and consider limiting SSH to known sources (panel firewall). Leave CrowdSec to its owner.
- **If no decision:** an outage of the whole host raises no alert.
