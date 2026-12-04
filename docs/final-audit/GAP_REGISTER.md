# TWINS gap register (final audit, 4 Dec 2026)

One table for every gap found by the final-audit reports in `docs/final-audit/`. Production facts come from the read-only VPS evidence collected at 07:54 UTC on 4 Dec 2026; code facts come from branch `feat/final-audit-ui`. Detail and file:line evidence live in the source report named by the ID prefix.

Financial risk policy impact: NO CHANGE

## How to read this register

| ID prefix | Source report |
|---|---|
| SA- | `SECURITY_AUDIT.md` |
| INF- | `INFRASTRUCTURE_AUDIT.md` (risk table R1–R10 and new items) |
| D-, DB-07 | `DATABASE_AUDIT.md` (DB-07 is D-02 there) |
| ST- | `STORAGE_AND_RESOURCE_AUDIT.md` (cleanup items R1–R14 are in that report) |
| AI- | `AI_AGENT_AUDIT.md` |
| I- | `INTEGRATION_AUDIT.md` |
| T- | `TELEGRAM_AND_DATA_PIPELINE_AUDIT.md` |
| B- | `BACKEND_AND_API_AUDIT.md` |
| ADM- | `ADMIN_AUDIT.md` |
| TRD- | `TRADER_AUDIT.md` |
| FE- | `FRONTEND_SCREEN_INVENTORY.md` |

- **Severity:** P0 critical, P1 high, P2 medium, P3 low, P4 informational.
- **Final status:** the audit vocabulary (VERIFIED, PARTIALLY VERIFIED, UNVERIFIED, NOT IMPLEMENTED, BLOCKED, BROKEN, REDUNDANT), plus OPEN (a confirmed gap with no fix yet), IN PROGRESS (fix being built) and FIXED. When a status says VERIFIED, the *gap* is confirmed by evidence; it does not mean the gap is resolved.
- **Duplicates:** when two reports found the same gap, one row is primary. The other row says "REDUNDANT (duplicate of X)" and is not counted twice.
- **Owner:** "owner" means only the owner can decide or act (see `OWNER_DECISIONS_REQUIRED.md`). "engineering" means it can be built once authorised.
- **Implementation authorised?** "no" means no change may be made without the owner's explicit yes. The only authorised work is the DB-07 fix and the terminal rebuild on `feat/final-audit-ui`, which is not deployed.

## Register

| Gap ID | Domain | Severity (P0–P4) | Description | Evidence | Actual impact | Dependencies | Owner | Proposed resolution | Implementation authorised? | Verification method | Final status |
|---|---|---|---|---|---|---|---|---|---|---|---|
| SA-01 | Security / rate limiting | P2 | No trusted client-IP header for twins-web; all clients share one throttle bucket | code + compose (`frontend/src/bff/throttle.ts`) | 30 sign-ins in 10 min by anyone block all sign-in; shared write bucket includes exit/stop | Caddy trusted-proxy change needs a hos-caddy restart (shared host) | owner | Set TWINS_TRUST_PROXY_HEADER from Caddy client_ip / cf-connecting-ip; exempt exit/stop | no | Throttle test from two client IPs | OPEN |
| SA-02 | Security / dependencies | P3 | Public `main` is 195 commits behind; vulnerable fastify/find-my-way pins on it | Dependabot; package pins | Stale alerts; public main advertises a vulnerable runtime | Branch/history push decision | owner | Fast-forward main or make the deployed branch the default | no | Dependabot runtime alerts = 0 | OPEN |
| SA-03 | Security / DB privilege | P3 | `twins_owner` is superuser + BYPASSRLS; audit-verify, migrate, ops and backup run as it | live pg_roles 4 Dec 07:54 UTC | The verifier could rewrite the chain it checks | Dedicated-mode superuser decision | owner | Non-superuser owner role + read-only verifier role | no | pg_roles; verifier runs as new role | OPEN (finding VERIFIED) |
| SA-04 | Security / audit chain | P3 | Unkeyed SHA-256 chain; anchor file on the same host | design; `state/monitor/audit-anchor.json` | Root/superuser tampering caught only via off-host copies | SA-03 | engineering | Ship the anchor off-host with backups; compare in drill | no | Drill compares off-host anchor | OPEN |
| SA-05 | Security / auth | P3 | Account lockout can be triggered by anyone who knows an admin e-mail | service.ts | Targeted sign-in denial | SA-01 | engineering | Accept, or add IP-scoped lockout after SA-01 | no | Lockout test | OPEN (accepted trade-off) |
| SA-06 | Security / SSRF | P4 | feedFetch does not pin DNS (rebinding TOCTOU) | feedFetch.ts:40-54 | Low (https-only, no redirects, admin-only sources) | none | engineering | Pin the resolved address as webintel does | no | Unit test with rebinding resolver | OPEN |
| SA-07 | Security / privacy | P4 | Owner Telegram chat id in a parent commit on a public pushed branch | git history | Non-credential identifier exposed | History rewrite decision | owner | Optional rewrite / branch delete | no | git log -G on public refs | OPEN |
| SA-08 | Security / HSTS | P4 | Edge HSTS lacks includeSubDomains and overrides the app header | live header | Weaker HSTS than intended | Edge config | owner | Align HSTS at Caddy/Cloudflare | no | curl -I | OPEN |
| SA-09 | Security / dev deps | P4 | Dev-only critical/medium alerts; 8 moderate minimatch via crawlee | Dependabot; npm audit | None at runtime (crawl OFF) | none | engineering | Upgrade dev toolchain | no | npm audit | OPEN |
| SA-10 | Security / host controls | P3 | Secret-file modes, docker inspect hardening, ufw, CrowdSec and Caddy not read; restore drill not re-run | 4 Dec evidence covers timers, backups, relay, volume modes, secret presence, fail2ban | Host hardening only partly confirmed | Host access | engineering | Read-only host checks + restore drill | no | stat, docker inspect, ufw, cscli, drill log | PARTIALLY VERIFIED (rest BLOCKED) |
| SA-12 | Security / alert delivery | P2 | In-app alert delivery is not configured except for missed-schedule alerts; includes the CRITICAL integrity alert of 3 Dec 14:45:32 UTC; capture-gap alert OPEN (1738 occurrences) undelivered | live ops_alerts 4 Dec 07:54 UTC; relay delivered 0 since 00:55:51 UTC | CRITICAL alerts reach no one | Relay/alert bot | engineering | Route CRITICAL and capture-gap rules through the relay | no | Test alert; delivery_state DELIVERED | OPEN (finding VERIFIED) |
| SA-13 | Security / mail | P3 | SMTP and alert-webhook secret files EMPTY; capabilities still report `emailDelivery:true` | live secret presence 4 Dec; capabilities probe | Reset and e-mail codes cannot leave the host | SMTP provider choice | owner | Decide on SMTP; configure it or hide e-mail flows | no | Send test mail | PARTIALLY VERIFIED |
| SA-14 | Security / CI | P4 | secret-scan.mjs not wired into any CI workflow | .github/workflows grep | Secret leaks not blocked in CI | none | engineering | Add an `npm run scan:secrets` step | no | CI log shows scan | OPEN |
| SA-15 | Security / key escrow | P2 | Off-host escrow of the age private identity and the vault key ring not established | Keychain presence; backup-vps.sh:11 | Backups/credentials may be unrestorable | Owner holds the keys | owner | Owner confirms off-host escrow | no | Owner attestation + drill decrypt | UNVERIFIED |
| SA-16 | Security / TDLib files | P4 | `db.sqlite*` files are 0644 inside the 0700 session volume | live volume listing 4 Dec | None while the directory stays 0700 | none | engineering | chmod 0600 at capture start | no | ls -la in volume | OPEN |
| SA-17 | Security / firewall | P3 | ufw/CrowdSec not read; 0 Hostinger panel firewalls | Hostinger API; host not read | Host filtering unconfirmed | Host access; CrowdSec is not TWINS | owner | Read ufw/cscli; consider a panel firewall | no | ufw status, cscli decisions list | BLOCKED |
| INF-R1 | Infrastructure / access | P2 | Operator lockout: CrowdSec banned the Mac address after failed SSH (4 Dec ~01:10 UTC) | first-pass timeouts; ban expired ~05:10 UTC; host reached 07:54 UTC | Deploy/rollback/capture login blocked from the Mac while banned | CrowdSec is not TWINS | owner | Sub-agents never get SSH; check ban via Hostinger terminal if it recurs | no | SSH from Mac succeeds | UNVERIFIED |
| INF-R2 | Infrastructure / disk | P2 | Disk growth from on-host image builds | live 4 Dec: 92G free; build cache 47.47 GB; 6 superseded image sets | Disk-fill risk on a shared host | Storage cleanup approval | owner | See ST-01, ST-02; build off-box | no | docker system df after cleanup | REDUNDANT (duplicate of ST-01/ST-02) |
| INF-R3 | Infrastructure / memory | P3 | Container memory limits sum 21312 MiB on 15992 MiB RAM | live docker stats | Swap under load during build/backup | Hermes out of scope | owner | See ST-05 | no | docker stats / free -m | REDUNDANT (duplicate of ST-05) |
| INF-R4 | Infrastructure / shared host | P3 | Other tenants/agents can change the Caddyfile or redeploy neighbours | 3 Dec evidence | External changes hit the TWINS edge | none | owner | Re-hash the Caddyfile before any change | no | Hash compare | UNVERIFIED |
| INF-R5 | Infrastructure / backups | P4 | Unlimited local backup retention (TWINS_BACKUP_KEEP_DAYS unset) | 6 local dumps 3–4 Dec | Slow growth on the same disk | Owner approval | owner | See D-14 | no | ls backups/local | REDUNDANT (duplicate of D-14) |
| INF-R6 | Infrastructure / alerting | P3 | Alerting runs only on the VPS; no external uptime probe | config | Host down = no alert | none | owner | Add an external uptime check | no | Outage test fires probe | OPEN |
| INF-R7 | Infrastructure / Mac | P3 | Mac disk pressure | 21 GiB free (90 %) 08:00 UTC 4 Dec | Local outages | Cleanup approval | owner | See ST-07 | no | df on Mac | REDUNDANT (duplicate of ST-07) |
| INF-R8 | Infrastructure / rollback | P3 | Rollback needs the kept images and release trees | rollback.sh | A wrong prune breaks rollback | ST-02 | engineering | Never prune `56541db649da` or `222955dd5cd7` without a new rollback target | no | Review the prune list | VERIFIED (config) |
| INF-R9 | Infrastructure / alerting | P2 | Same as SA-12 | live ops_alerts | see SA-12 | see SA-12 | engineering | see SA-12 | no | see SA-12 | REDUNDANT (duplicate of SA-12) |
| INF-R10 | Infrastructure / monitoring | P4 | Pre-cut-over heartbeat rows still show RUNNING, last beat up to 8 days old | live ops_process_heartbeats 4 Dec | Misleading health views | none | engineering | Mark superseded instances STOPPED or filter by version | no | Heartbeat query | OPEN |
| INF-11 | Infrastructure / disk alert | P3 | The only host disk check is the backup guard; API env has TWINS_DISK_* names (values not read) | live env names 4 Dec | Disk fill may go unalerted | none | engineering | Confirm in-app thresholds; add an alert | no | Read values; simulate threshold | PARTIALLY VERIFIED |
| DB-07 | Database | P2 | drizzle-kit push/generate/studio would diff against a model of 49 of 221 tables (D-02 in DATABASE_AUDIT) | package.json; commit `fe8e02c` | Could have dropped/altered ~170 tables | — | engineering | Scripts refuse drizzle-kit | yes | Run `db:push` → refused | FIXED |
| D-03 | Database / isolation | P2 | 117 of 222 tables without RLS; live per-table list and grants not collected | pg_class 105 enabled / 103 forced / 222; 149 policies | Isolation relies on grants/doors for non-RLS tables | Grant query (D-17) | engineering | List non-RLS tables + twins_app grants; confirm each is shared by design | no | role_table_grants query | PARTIALLY VERIFIED |
| D-04 | Database / security | P3 | `twins_owner` superuser + BYPASSRLS in dedicated mode | pg_roles; compose.db-dedicated.yml:18 | Operator sessions see all rows; runtime unaffected (api twins_app, worker/scheduler twins_system) | Owner decision | owner | See SA-03 | no | pg_roles + heartbeat db_role | REDUNDANT (duplicate of SA-03) |
| D-08 | Database | P4 | 5 dead tables from 0000/0033 | grep; count(*): news_event_instruments 0, broker_connections 0 | Dead schema | count(*) of the other 3 | engineering | count(*) the rest; retire in a reviewed migration | no | count(*) + migration review | REDUNDANT |
| D-10 | Database | P3 | Overlapping paper/backtest/telegram/signal models | paper_orders no rows; signals 2; candidates 3 | Two sources of truth for P&L | paper_trades count | engineering | Pick a canonical model (no risk-policy change) | no | count(*) + code refs | REDUNDANT |
| D-11 | Database | P4 | ops_schedule_runs is the fastest-growing table (7032 kB) | pg_total_relation_size; DB 42 MB | None today | Retention prune | engineering | Watch ops_schedule_runs retention | no | Monthly size query | OPEN |
| D-12 | Database | P4 | 208 "zero-row" tables by statistics, unreliable after the 3 Dec restore | audit_events 7 by stats vs 1131 by count(*) | Figure unusable | ANALYZE or count(*) | engineering | count(*) per table | no | count(*) | UNVERIFIED |
| D-13 | Database | P4 | 581 unused indexes (7704 kB); statistics about 1 day old | pg_stat_user_indexes; stats_reset empty | Negligible | 30 days of statistics | engineering | Re-measure after ≥30 days | no | idx_scan query | PARTIALLY VERIFIED |
| D-14 | Database / backup | P3 | Local backups work; keep-days not confirmed | timer active; 6 dumps 3–4 Dec; backup.json ok 00:25 UTC 4 Dec | Unbounded growth possible (~3.3 MB/dump) | Owner yes | owner | Set TWINS_BACKUP_KEEP_DAYS ≥7 | no | Read backup env; ls local | VERIFIED (retention UNVERIFIED) |
| D-15 | Database / backup | P2 | Off-host upload verified; restore drill and key-ring escrow not evidenced | offhost-backup.json 3 Dec 18:14:18 UTC | A restore may leave credentials unreadable without escrow | SA-15 | owner | See SA-15; monthly drill on a recovery host | no | Drill log + escrow check | PARTIALLY VERIFIED |
| D-16 | Database / backup | P3 | No restore-drill timer on the VPS | systemctl list-units 'twins*' | Restorability depends on manual drills | D-15 | engineering | Monthly drill on a recovery host | no | Timer present + drill result | NOT IMPLEMENTED |
| D-17 | Database | P4 | Per-table grants not collected | not in evidence | Unknown | VPS read access | engineering | Run a role_table_grants query | no | Query output | BLOCKED |
| ST-01 | Storage | P3 | VPS build cache 47.47 GB (26.19 GB private), host-wide, may be shared with another product | docker system df; builder du | Largest disk consumer | Owner check of other product's builds | owner | Time-filtered prune after the check (STORAGE R3) | no | builder du before/after | OPEN (finding VERIFIED) |
| ST-02 | Storage | P3 | 6 superseded TWINS release image sets (~26.7 GB nominal, shared layers); only `222955dd5cd7` in use | docker images/ps; 14.42 GB reclaimable host-wide | Disk | Keep `56541db649da` for rollback (INF-R8) | owner | Remove the 5 oldest (R1); `56541db649da` later (R2) | no | docker images; system df | REDUNDANT |
| ST-03 | Storage | P4 | 43 dangling images, product not attributed | docker images -f dangling | Some disk | Attribution | owner | Attribute; remove TWINS ones by ID (R5) | no | Dangling list | UNVERIFIED |
| ST-04 | Storage | P4 | 6 release dirs (93M each) without a kept image set, incl. `95e7d2e1dcd9` with no image | du /opt/twins/releases | 558M | R1 | owner | Archive, then remove (R4) | no | ls releases | REDUNDANT |
| ST-05 | Infra / resources | P3 | Container memory limits 21312 MiB vs 15992 MiB RAM; actual use ~2.8 GiB | docker stats/inspect | OOM risk under load | Other product out of scope | owner | TWINS-only limit review (R7) | no | Sum of limits vs free -m | OPEN (finding VERIFIED) |
| ST-06 | Storage / backup | P4 | Local backup retention unbounded unless keep-days set | 30M today | Slow growth | D-14 | owner | See D-14 | no | ls local | REDUNDANT (duplicate of D-14) |
| ST-07 | Storage (Mac) | P3 | Mac data volume 90 % full (21 GiB free) | df 08:00 UTC 4 Dec | Development machine near full; past disk-full outage | — | owner | R8–R13 | no | df -h | OPEN (finding VERIFIED) |
| ST-08 | Storage (Mac) | P4 | p5-step37 `frontend/test-results` 1.6G of orphaned Playwright artefacts | du | Disk | No e2e run in progress | owner | R8 | no | du | REDUNDANT |
| ST-09 | Storage (Mac) | P4 | 23 old worktrees ≈2.3 GiB | worktree list; du | Disk | Patch archive | owner | R10, R11 | no | worktree list | REDUNDANT |
| ST-10 | Storage (Mac) | P4 | `~/.twins-local` superseded rollback copies and raw tars ≈852 MiB | du | Disk | — | owner | R12 | no | du | REDUNDANT |
| ST-11 | Storage (Mac) | P4 | `~/Twins1` scratch, old-copy build folders, frameworks ≈3.4 GiB | du | Disk | — | owner | R13 | no | du | REDUNDANT |
| ST-12 | Storage (Mac) | P4 | Docker Desktop: 78 stopped containers, 4.9 GB unreferenced volumes, 1.53 GB reclaimable images; holds the frozen TWINS fallback | docker system df 08:00 UTC | Disk; a prune could destroy the fallback | Owner per stack | owner | Image prune only (R14); never volume/container prune | no | docker system df | OPEN (finding VERIFIED) |
| ST-13 | Storage (Mac) | P4 | Main checkout `.next` cache and `.next-preview` ≈1.26 GiB | du | Disk | — | owner | R9 | no | du | REDUNDANT |
| ST-14 | Storage | P4 | Worktrees p5-step6/9/15 and the main checkout hold uncommitted work | git status | Must not be removed blindly | Developer review | owner | Review before any removal | no | git status | UNVERIFIED |
| AI-01 | AI agents | P3 | All 15 LLM routes off; no AI call ever; LLM agents and experts are names only | ai_task_routes 15× off; ai_task_runs 0; ai_usage_records 0 | No AI explanations anywhere | Owner decision; AI-06 | owner | Decide per route, or label as disabled in the UI | no | Re-query routes and runs | OPEN (finding VERIFIED) |
| AI-02 | AI agents / research | P1 | Every research synthesis is RESEARCH_BLOCKED | 50/50 syntheses RESEARCH_BLOCKED (last 3 Dec 17:44:32 UTC); 1 package, 10 of 13 agents UNAVAILABLE | Research layer adds no usable evidence | I-8, AI-04 | engineering | Restore owner feed; source the advisory agents | no | Count non-blocked syntheses after feed restored | BROKEN |
| AI-03 | Research / opportunity | P2 | Opportunity scanner not running or recording since 19 Nov | opportunity_scans 1 (19 Nov 06:43 UTC); candidates 3, last 30 Nov | No independent candidates | I-8; scheduler/worker config | engineering | Find why scans stopped; record FAILED scans | no | opportunity_scans rows per day | BROKEN |
| AI-04 | Research agents | P2 | 5 agents have no source on the VPS; exporters stubbed | worker env; exporters/stubs.ts NOT_CONFIGURED | Those agents are always UNAVAILABLE | Data sources (FRED, ledger) | engineering | Implement exporters (macro, news first) | no | research_agent_runs COMPLETED share | NOT IMPLEMENTED |
| AI-05 | AI gateway | P3 | Second OpenRouter connection (account ba0c06a5) still ENABLED | integration_instances: 2 openrouter ENABLED | Unclear gateway owner; extra key exposure | Owner's explicit yes | owner | Disconnect the old connection | no | integration_instances query | REDUNDANT |
| AI-06 | AI gateway | P3 | Model catalogue prices 13 days old (over the 72 h rule); key reset none | ai_gateway_state refreshed 20 Nov | No model eligible if a route is enabled | AI-01 | engineering | Refresh the catalogue before any enablement | no | ai_gateway_state timestamp | OPEN (finding VERIFIED) |
| AI-07 | AI / Telegram | P4 | Telegram-sourced AI tasks can never run (Telegram AI gate) | telegramGate.ts; setRoute refusal | 2 agents permanently unusable | Owner decision T1 | owner | Decide T1, or remove these agents from the UI | no | Code + route state | BLOCKED (by design) |
| AI-08 | AI agents | P4 | 4 task categories have no caller; `internal` budget row unused | tasks.ts, routing.ts | Dashboard clutter | — | engineering | Wire or remove | no | Code review | REDUNDANT |
| AI-09 | Integration experts | P4 | openai/anthropic experts cover retired providers; upstox/notification not implemented; 0 diagnoses | experts/registry.ts; expert_diagnoses 0 | Misleading cards | — | engineering | Remove or label; fix text | no | Code + UI review | REDUNDANT |
| AI-10 | Agents code | P4 | debate.ts never called; exporter stubs; empty packages/analytics | grep for callers | Dead code | — | engineering | Remove or wire | no | Code review | REDUNDANT |
| AI-11 | Testing | P3 | No test crosses a real boundary (Kite snapshot, OpenRouter) | tests/unit/agents, tests/unit/ai synthetic only | Production formats unproven | — | engineering | Sanitised real fixture; opt-in capped smoke test | no | CI run | PARTIALLY VERIFIED |
| AI-12 | Observability | P2 | Research outage is silent (no package-age or scan-streak alert) | No alert raised for absence since 19 Nov / 3 Dec | Silent research outage | — | engineering | Add metric and alert rule | no | Alert fires on stale research | NOT IMPLEMENTED |
| AI-13 | Agents / decision | P3 | Regime passed as null to the cycles; market_regimes 0 | worker index.ts:1062, 1104, 1152; market_regimes 0 | Regime context unused | I-8 | engineering | Wire regime into the cycles (no risk-policy change) | no | market_regimes rows; code | NOT IMPLEMENTED |
| AI-14 | AI / Telegram | P4 | Telegram gate checks news_evidence only | telegramGate.ts | Low; relies on how reports are built | Owner decision T1 | engineering | Extend gate to research references | no | Unit test | PARTIALLY VERIFIED |
| AI-15 | Product scope | P4 | No audience, creative or CRM agents | Registry review | Owner's named categories not met | — | owner | Confirm out of scope | no | Owner sign-off | NOT IMPLEMENTED |
| I-2 | Integrations / approval bot | P4 | Approval bot not deployed; overlaps the trader bot | No container; approval_bot_* empty | None | Owner decision | owner | See B-05 | no | docker ps; tables | REDUNDANT (duplicate of B-05) |
| I-3 | Integrations | P3 | Registry evidence levels are hard-coded strings | providerRegistry.ts | Hub may show a stale "verified" label | — | engineering | Derive from live health | no | Compare Hub with provider_health | PARTIALLY VERIFIED |
| I-4 | Kite | P4 | Reminder de-duplication kept in memory | ownerFeedSchedule.ts | Possible duplicate reminder after restart | — | engineering | Persist the counter | no | Restart test | OPEN |
| I-5 | Mail / capture | P3 | Mail retries and capture queue kept in memory | mail/delivery.ts; ingest.py:136 | Pending items lost on restart | — | engineering | Persist the queues | no | Restart test | OPEN |
| I-6 | Monitoring | P4 | Capture gap-check timer not on the VPS | only backup + audit-verify timers | Relies on the in-app rule | — | engineering | See T-2 | no | systemctl list-timers | REDUNDANT (duplicate of T-2) |
| I-7 | Integrations | P3 | Dhan, Upstox, WhatsApp, GDELT and FRED never proven live; no production instances | integration_instances | Unproven providers | Owner licences | owner | Connect only when needed | no | Test run + data rows | UNVERIFIED |
| I-8 | Market data (Kite) | P1 | Owner feed down; schedule listing fails every minute | Kite EXPIRED 3 Dec 15:18:51 UTC; LOGIN_STARTED 4 Dec 00:34:14 UTC not completed; feed volume empty; list_failed 280 in 24 h | All market-derived features starved | Daily owner Kite sign-in; FEED_OWNER | owner + engineering | Owner signs in to Kite; fix the list_failed cause | no | owner_feed refresh events; feed files present | BROKEN |
| I-9 | News | P2 | News schedule fails every tick; nothing ever collected | owner_failed 445/445 ticks; news_collection_runs 0; 8 news-feed instances DISABLED; 2 licence approvals PENDING | No RSS news | Licence approvals; B-18 | owner + engineering | Fix owner_failed; approve and enable sources | no | news_collection_runs rows | BROKEN |
| I-10 | Integrations | P3 | Stale connection rows (old Kite shows AUTHENTICATED after expiry; second OpenRouter; 2 intake instances without a webhook; leftover anthropic row) | integration_instances | Misleading Hub state | Owner's yes for removals | owner | Remove or disable; derive auth state from expiry | no | integration_instances | REDUNDANT |
| I-11 | Alerting | P2 | Only some alert rules are delivered; the CRITICAL integrity alert shows NOT_CONFIGURED | ops_alerts delivery_state | Critical alerts may go unseen | Relay configuration | engineering | See SA-12 | no | ops_alerts delivered_at | REDUNDANT (duplicate of SA-12) |
| I-12 | Mail | P3 | SMTP secrets empty, but capabilities say emailDelivery true | secrets EMPTY; outbox 0 files; capabilities probe | Users may expect e-mail that is not sent | Owner's SMTP choice | owner | See SA-13 | no | Compare capabilities with the transport | REDUNDANT (duplicate of SA-13) |
| I-13 | Monitoring | P4 | Old heartbeat rows stay RUNNING | ops_process_heartbeats | Misleading state column | — | engineering | See INF-R10 | no | Heartbeat query | REDUNDANT (duplicate of INF-R10) |
| I-14 | Market / macro data | P2 | No market or macro data rows in production | option snapshots 0, contract master 0, macro 0, market_observations 0; market_data_checks last 28 Nov | No pricing or context data | I-8; FRED not configured | engineering | Restore the feed; configure FRED | no | Row counts | BROKEN |
| T-1 | Telegram | P1 | No live SIGNAL-channel message on the VPS since 30 Nov 05:23 UTC; 9 live NEWS messages since capture start (3 Dec 17:23 UTC) | telegram_messages counts 07:54 UTC 4 Dec | No live signals reach the pipeline | Channel activity; capture session | engineering | Check SIGNAL channel activity against capture updates | no | count(*) api_live per source after the next channel post | VERIFIED (counts); cause UNVERIFIED |
| T-2 | Telegram | P2 | Capture queue in memory (500, drop-oldest); no gap-check timer on the VPS | ingest.py:136; systemd units | Messages lost silently on restart/overflow | Backfill import | engineering | Durable queue or deploy the gap-check timer | no | Restart test; gap-check unit listed | NOT IMPLEMENTED |
| T-3 | Telegram | P4 | No GROUP purpose; groups only via verification JSON; production has 0 groups | 0083 schema; verification keys | Reporting needs a JSON check | none | engineering | Expose chat type in registry views | no | Query verification->>isChannel | OPEN |
| T-4 | Telegram | P2 | Imported history feeds candidacy/risk/paper like live; the 3 Dec backfill produced 35 claims and 87 risk decisions | worker index.ts; production counts since start | Old messages can create paper decisions | Owner decision (risk behaviour stays unchanged unless approved) | owner | Owner confirms, or history is gated out of execution | no | Owner sign-off | OPEN (finding VERIFIED) |
| T-6 | Telegram / docs | P4 | Capture README stale ("NOT deployed", "broadcast only") | services/telegram-capture README | Misleading docs | none | engineering | Update README | no | Doc review | OPEN |
| T-7 | Telegram / ops | P2 | ops.capture.gap OPEN since 3 Dec 02:28 UTC (1738 occurrences) despite a live message at 06:36 UTC 4 Dec; delivery NOT_CONFIGURED | ops_alerts 07:54 UTC | Alert never clears; no one is told of real gaps | SA-12 | engineering | Fix gap-rule clearing; route capture WARNING alerts | no | Alert resolves after a live message; delivery DELIVERED | BROKEN |
| T-8 | Telegram / news | P3 | news_event_instruments 0 against 117 news_events | count(*) 07:54 UTC | News not linked to instruments | Entity reference data | engineering | Investigate annotation linking | no | count(*) news_event_instruments > 0 | OPEN (cause UNVERIFIED) |
| T-9 | Telegram | P4 | 225 `capture.skipped no_text` (media-only posts dropped by design) | capture log since 00:55 UTC | Image-only signals lost | none | owner | Decide whether media posts matter | no | Log counts | OPEN (finding VERIFIED) |
| T-10 | Telegram | P3 | All 3 channels have source_class UNVERIFIED | telegram_channels | Source trust not classified | Owner review | owner | Classify sources | no | Registry query | OPEN (finding VERIFIED) |
| T-11 | Telegram / audit | P3 | Some production checks failed on missing columns; options-only flag and worker env not read | evidence query errors | Evidence incomplete | VPS read access | engineering | Re-run corrected SELECTs | no | Re-query | BLOCKED |
| B-02 | Backend / API | P3 | 31 shared-bearer platform routes with no frontend caller | route grep | Second auth model kept alive | Operator tooling | engineering | Retire behind a flag | no | Route enumeration | REDUNDANT |
| B-03 | Backend / API | P3 | decisions.watch/unwatch not relayed; no UI | allowlist.ts:51 | Dead feature | Frontend | engineering | Relay + UI, or remove | no | BFF test | BROKEN |
| B-04 | Backend / API | P4 | 6 relayed GETs + register/role/active routes without callers | route inventory | Small attack surface | none | engineering | Mark API-only or remove | no | grep + enumeration | REDUNDANT |
| B-05 | Backend / deploy | P3 | Approval bot only in staging compose; production has no container and 0 rows | compose grep; approval_bot_* 0 rows | Approval cards never delivered by that bot | Owner decision on the bot | owner | Confirm retired and archive, or deploy | no | docker ps; table counts | NOT IMPLEMENTED |
| B-06 | Backend | P4 | packages/ai used only by tests | import scan | Duplicate gateway | none | engineering | Delete or fold the tests | no | import scan | REDUNDANT |
| B-07 | Backend | P4 | adapter-broker skeleton used by tests only | ports.ts | Dead code | Broker plans | engineering | Archive unless planned | no | import scan | REDUNDANT |
| B-08 | Backend | P4 | apps/web legacy viewer with bearer flow | server.ts | Legacy auth path | B-02 | engineering | Remove with B-02 | no | repo grep | REDUNDANT |
| B-10 | Backend | P3 | Scheduled work in 3 places (scheduler, worker setInterval, API timers) | source refs | API timers lack run history and MISSED detection; double-fire if scaled | B-18 | engineering | Move API timers into the scheduler | no | ops_schedule_runs covers all jobs | OPEN (finding VERIFIED) |
| B-11 | Backend | P4 | 1044-line buildApp; 1369-line worker entry | file sizes | Hard review | none | engineering | Split modules | no | Code review | OPEN |
| B-12 | Backend | P4 | BFF write allowlist is one 124-id line | allowlist.ts:51 | Silent omissions | none | engineering | Derive from a catalogue flag | no | Contract test | OPEN |
| B-13 | Backend / ops | P4 | Scheduler stdout empty; 29 MISSED per evaluation job in 48 h (all caught up) | logs + ops_schedule_runs 07:54 UTC | Running; misses around restarts only | none | engineering | Per-run scheduler log line | no | ops_schedule_runs | PARTIALLY VERIFIED |
| B-14 | Backend / ops | P3 | Redis/BullMQ queue state not collected | not in evidence | Unknown backlog/failed jobs | VPS read access | engineering | Read-only LLEN/ZCARD | no | redis-cli counts | BLOCKED |
| B-15 | Backend / ops | P4 | API env names VERIFIED; worker/scheduler names not read | env names 07:54 UTC | Worker switches unknown | VPS read access | engineering | Capture names only | no | docker inspect names | PARTIALLY VERIFIED |
| B-16 | Backend | P4 | Queue retention bounded; Redis 15.61 MiB of 320 MiB | scheduler source; docker stats | Low OOM risk | B-14 | engineering | Verify key counts | no | redis-cli | PARTIALLY VERIFIED |
| B-18 | Backend / data | P1 | `news.feed_schedule.owner_failed` 445× and `owner_feed.schedule.list_failed` 280× in 24 h; news_collection_runs 0; feed volume empty; logged at info level only | API logs 07:54 UTC | No RSS news or owner market feed on the VPS, silently | FEED_OWNER / Kite owner decision; B-10 | owner + engineering | Log the error code; alert on repeated failure; owner decides feed owner and sources | no | news_collection_runs > 0; no owner_failed | BROKEN |
| ADM-01 | Admin auth | P3 | No MFA for administrators | ADMIN_AUDIT #1 | One password protects admin | Owner decision | owner | Add TOTP/WebAuthn for admins | no | Unit + e2e sign-in | OPEN |
| ADM-02 | Admin / mail | P2 | Access Code not e-mailed over SMTP; admin relays it by hand; lost if the dialog closes | notifier.ts:43,85 | Onboarding friction / lost codes | SA-13 | engineering | Copy/resend flow in the terminal Traders area | no | e2e create-trader | OPEN |
| ADM-03 | Mail | P2 | SMTP secrets empty while capabilities say emailDelivery:true | VPS 4 Dec secret presence; capabilities | Approvals/resets may never reach a mailbox | Owner SMTP choice | owner | See SA-13 | no | Test mail; check capabilities | REDUNDANT (duplicate of SA-13) |
| ADM-04 | Admin isolation | P2 | `users` has no RLS; admin-to-admin scoping is a JS filter over unbound reads | app-role.sql:147; traderOps.ts:26-36; 0105:112-119 | One code bug could expose other admins' traders | DB migration | engineering | RLS or definer door for admin-scoped reads | no | r2TenancySweep / tenTraderIsolation | OPEN |
| ADM-05 | Testing | P2 | DB isolation/RLS integration tests not run in this audit | ADMIN_AUDIT status rules | Isolation only PARTIALLY VERIFIED | Rehearsal DB on :15432 | engineering | Run tests/integration on the rehearsal DB | no | CI run green | OPEN |
| ADM-06 | Market data | P1 | Owner feed and RSS schedules fail every tick; feed volume empty; owner Kite EXPIRED | 24 h logs; Kite expiry | No market data, so no decisions | I-8, B-18 | owner | See I-8 / B-18 | no | Logs show started > 0 | REDUNDANT (duplicate of I-8/B-18) |
| ADM-07 | Licence scope | P1 | OWNER_ONLY refuses market reads and decisions to everyone but the owner | FEED_OWNER set (VERIFIED 4 Dec); worker index.ts:1095 | Multi-trader workflow blocked | Owner licence decision | owner | Owner decides licence scope / co-holders | no | Switch value + per-trader decision count | BLOCKED (owner decision) |
| ADM-08 | Decision engine | P2 | Worker runs decisions with regime/quotes/strategy null | worker index.ts:1095 | Inputs missing in explanations; 0 decisions in production | I-8 | engineering | Wire inputs once the feed works (risk policy unchanged) | no | Decision rows carry inputs | OPEN |
| ADM-09 | AI agents | P3 | No screen for agent registry / runs / usage | aiHooks.ts:12,22,25 | Admin cannot see agent history | none | engineering | terminal rebuild (AI Agents area) | yes (terminal rebuild) | Screen renders agents and runs | IN PROGRESS |
| ADM-10 | Admin UX | P3 | Approvals in five places; only two counts reach the landing page | ADMIN_AUDIT #10 | Missed approvals | none | engineering | terminal rebuild (single inbox) | yes (terminal rebuild) | Preview review | IN PROGRESS |
| ADM-11 | Admin audit | P3 | Opportunity idea audit write not located | adminIdeaApi.ts:17 | Claimed audit may be missing | none | engineering | Locate or add the audit write | no | Integration test asserts audit row | UNVERIFIED |
| ADM-12 | Risk visibility | P3 | Admin cannot see a trader's effective risk policy/capital; policy-approval audit write not located | ADMIN_AUDIT #9 | Limited oversight | Design decision | owner | Read-only view if the owner wants it (no policy change) | no | Code review | OPEN |
| ADM-13 | Safety controls | P4 | Kill switch / trading enable / intake switches only via owner CLI (by design) | AdminSystemScreen.tsx:121 | None (intentional) | none | owner | Keep; document | no | n/a | NOT IMPLEMENTED (by design) |
| ADM-14 | Audit UX | P3 | Audit Trail shows newest rows only; no search/filter/export | AdminAuditScreen.tsx:69 | Hard investigations | none | engineering | terminal rebuild (System & Audit) | yes (terminal rebuild) | Preview filter test | IN PROGRESS |
| ADM-15 | Notifications | P3 | Delivered Telegram alert history not stored; relay delivered 0 since 4 Dec 00:55 UTC | AdminAlertsScreen.tsx:38; alert-relay.json | No delivery record | SA-12 | engineering | Persist delivery results | no | Relay status + DB rows | OPEN |
| ADM-16 | Backup UX | P4 | No restore/drill control in the UI (by design) | ADMIN_AUDIT #24 | None | none | owner | Keep operator-only | no | n/a | NOT IMPLEMENTED (by design) |
| ADM-17 | Monitoring | P3 | No DB size / per-table / Redis memory view | ADMIN_AUDIT #26 | Storage growth unseen in the UI | none | engineering | Add to the System area | no | Screen shows DB size | OPEN |
| ADM-18 | Errors | P3 | Client render errors not reported to the server; no error log browser | ADMIN_AUDIT #27 | Silent UI failures | none | engineering | Error beacon route | no | Forced error is logged | OPEN |
| ADM-19 | Admin UX | P4 | Trader policy history route has no UI | traderApi.ts:107 | History invisible | none | engineering | terminal rebuild (Traders) | yes (terminal rebuild) | Preview | IN PROGRESS |
| ADM-20 | Admin UX | P4 | Admin cannot (re)run research for a candidate | ADMIN_AUDIT #13 | Stale research | Worker | engineering | Add a rerun action | no | Integration test | OPEN |
| TRD-01 | Trader onboarding | P3 | Three identifiers to type; no "forgot Access Code" path | TRADER_AUDIT #1 | Lock-outs need an admin | none | engineering | Clearer copy in terminal; admin reissue | yes (terminal rebuild) | Preview | IN PROGRESS |
| TRD-02 | Trader onboarding | P3 | Account, capital and risk policy are three steps, two on a hidden page | TRADER_AUDIT #2 | Traders cannot finish setup | none | engineering | terminal rebuild (Account & Risk) | yes (terminal rebuild) | Preview | IN PROGRESS |
| TRD-03 | Trader signals | P1 | Under OWNER_ONLY no other trader gets decisions or research | worker :1095; FEED_OWNER set | Traders get nothing actionable (0 decisions) | ADM-07 | owner | See ADM-07 | no | Decision count per trader | REDUNDANT (duplicate of ADM-07) |
| TRD-04 | Trader orders | P4 | Orders only from a decision, not from Trading | TRADER_AUDIT #11 | By design | none | owner | Keep | no | n/a | NOT IMPLEMENTED (by design) |
| TRD-05 | Trader positions | P4 | Targets cannot be edited | PaperTradingScreen.tsx:139 | Limited management | Risk policy (no change) | owner | Owner decision only | no | n/a | NOT IMPLEMENTED (by design) |
| TRD-06 | Trader history | P3 | No single ledger decision→order→fill→position→outcome | PerformanceScreen.tsx:33 | Hard to review trades | none | engineering | terminal rebuild (Trading/Performance) | yes (terminal rebuild) | Preview | IN PROGRESS |
| TRD-07 | Trader outcomes | P3 | What-if rows only if the counterfactual cycle is on | TRADER_AUDIT #17 | Empty screen | Owner switch | owner | Owner decides on the cycle | no | Row count | UNVERIFIED |
| TRD-08 | Trader sessions | P4 | No list of active sessions/devices | AccountPanel.tsx | Cannot spot foreign sessions | API route | engineering | Add a sessions list | no | Unit + e2e | OPEN |
| TRD-09 | Trader D25 | P3 | Learning Insights shows channel/agent analytics to traders, against D25 | InsightsScreen.tsx:15-16 | Policy inconsistency | none | engineering | terminal rebuild (Performance) | yes (terminal rebuild) | Preview as trader | IN PROGRESS |
| TRD-10 | Trader bot | P3 | Trader Telegram bot on but 0 messages in production | trader_telegram_messages 0; TRADER_BOT=on | Delivery unproven | TRD-03 | engineering | Exercise after the first decision | no | Message row count | UNVERIFIED |
| TRD-11 | Shell | P4 | Market clock ignores NSE holidays | lib/marketClock.ts:6-12 | Wrong open/closed on holidays | Exchange calendar | engineering | terminal rebuild (backend calendar) | yes (terminal rebuild) | Holiday date test | IN PROGRESS |
| FE-01 | Frontend copy | P2 | Platform overview lists 4 features as unavailable that exist | AdminSystemScreen.tsx:121 | Misleads admin | none | engineering | terminal rebuild | yes (terminal rebuild) | Preview | IN PROGRESS |
| FE-02 | Frontend copy | P2 | Capital & Risk says "no write route" above working forms | CapitalRiskScreen.tsx:104 vs :145 | Misleads trader | none | engineering | terminal rebuild | yes (terminal rebuild) | Preview | IN PROGRESS |
| FE-03 | Frontend copy | P2 | Stale "Telegram not connected" in Signals inbox, Learn and Alerts | ApprovalInbox.tsx:86; LearnScreen.tsx:48; AlertsScreen.tsx:61 | Contradicts the working bot | none | engineering | terminal rebuild | yes (terminal rebuild) | Preview | IN PROGRESS |
| FE-04 | Frontend dead control | P2 | Shell bell says "no per-user inbox" though /inbox exists; no unread count | Shell.tsx:187,205-208 | Dead control | none | engineering | terminal rebuild | yes (terminal rebuild) | Preview | IN PROGRESS |
| FE-05 | Frontend dead control | P2 | Trader back-links to admin-only /opportunities and /research | OpportunityDetail.tsx:26; ResearchWorkspace.tsx:37 | Dead end | none | engineering | terminal rebuild (fixed in TraderOverview) | yes (terminal rebuild) | Preview as trader | IN PROGRESS |
| FE-06 | Frontend copy | P3 | Shell "no broker connected" hard-coded; Live pill not read from /trading-mode | Shell.tsx:38,183-184 | Wrong after Kite connect | none | engineering | terminal rebuild | yes (terminal rebuild) | Preview | IN PROGRESS |
| FE-07 | Frontend copy | P3 | Decision detail progress hard-codes "outcome not verified" | DecisionDetail.tsx:34-36 | Misleading progress | none | engineering | terminal rebuild | yes (terminal rebuild) | Preview | IN PROGRESS |
| FE-08 | Frontend copy | P3 | Market Intelligence UNAVAILABLE list partly stale | MarketScreen.tsx:18-24 | Misleads admin | none | engineering | terminal rebuild | yes (terminal rebuild) | Preview | IN PROGRESS |
| FE-09 | Frontend copy | P3 | Data Sources says "no provider has a health route" though Ops providers exists | AdminDataSourcesScreen.tsx:87 | Misleads admin | none | engineering | terminal rebuild | yes (terminal rebuild) | Preview | IN PROGRESS |
| FE-10 | Frontend copy | P3 | Performance/Insights always say "synthetic fixture data" | PerformanceScreen.tsx:30; InsightsScreen.tsx:37; registry.ts:44 | Misleads trader | none | engineering | terminal rebuild | yes (terminal rebuild) | Preview | IN PROGRESS |
| FE-11 | Frontend dead control | P3 | Message labels "prepare pilot" bound to a dated hard-coded TG10_PILOT | messageLabelTypes.ts:10 | One-off tool in the permanent rail | none | engineering | terminal rebuild (drop from rail) | yes (terminal rebuild) | Preview | IN PROGRESS |
| FE-12 | Frontend dead control | P4 | Playbooks link to /insights shown to an admin-only audience; step track all "todo" | PlaybooksScreen.tsx:59,62 | Dead link | none | engineering | terminal rebuild | yes (terminal rebuild) | Preview | IN PROGRESS |
| FE-13 | Frontend unused routes | P4 | Relayed routes never called (inbox redeem, watch/unwatch, policy history, etc.) | FRONTEND_SCREEN_INVENTORY §D | Unused surface | B-03, B-04 | engineering | terminal rebuild (use or drop from allowlist) | yes (terminal rebuild) | Allowlist diff | IN PROGRESS |
| FE-14 | Frontend duplicates | P3 | Three approval paths with two different pending counts | OverviewScreen.tsx:65 | Confusion | ADM-10 | engineering | terminal rebuild | yes (terminal rebuild) | Preview | IN PROGRESS |
| FE-15 | Frontend duplicates | P3 | Health/alerts/audit split over Platform overview, Ops Centre, Workers & Queues, Alerts & Notifications | inventory Overlaps | Fragmentation | none | engineering | terminal rebuild (Command Centre) | yes (terminal rebuild) | Preview | IN PROGRESS |
| FE-16 | Frontend duplicates | P3 | 7 data-source screens; 6 Telegram screens; quant pair screens share components | inventory Overlaps | Fragmentation | none | engineering | terminal rebuild | yes (terminal rebuild) | Preview | IN PROGRESS |
| FE-17 | Frontend duplicates | P3 | Performance ⊂ Insights; Settings duplicates Capital & Risk; Users & Access duplicates Traders | PerformanceScreen.tsx:12; SettingsScreen.tsx:43-67; AdminUsersScreen.tsx:58 | Redundant screens | none | engineering | terminal rebuild | yes (terminal rebuild) | Preview | IN PROGRESS |
| FE-18 | Frontend IA | P3 | Essential trader pages hidden from the rail | registry.ts hidden | Hard to find | none | engineering | terminal rebuild (final IA nav.ts) | yes (terminal rebuild) | Preview | IN PROGRESS |
| FE-19 | Frontend naming | P4 | Colliding names (Learn / Learning Insights / Learning & Performance; Signals / Signal Intelligence; three "Alerts") | inventory | Confusion | none | engineering | terminal rebuild | yes (terminal rebuild) | Preview | IN PROGRESS |
| FE-20 | Frontend size | P4 | Integration Hub is one screen (26 sub-components, 81 hooks) mixing admin tools | IntegrationHubScreen.tsx:71 | Hard to use | none | engineering | terminal rebuild (Integrations area) | yes (terminal rebuild) | Preview | IN PROGRESS |
| FE-21 | Frontend alerts | P3 | Trader Alerts derived in the browser; omit inbox and Telegram items | AlertsScreen.tsx:30-38 | Incomplete alerts | none | engineering | terminal rebuild | yes (terminal rebuild) | Preview | IN PROGRESS |
| FE-22 | Frontend stale comment | P4 | Relay route comment says only approve/reject/cancel POSTs are relayed; 124 write ids are | app/api/session/[...path]/route.ts | Misleads maintainers | none | engineering | terminal rebuild (fix comment) | yes (terminal rebuild) | Code review | IN PROGRESS |
| FE-23 | Frontend low relevance | P4 | Marketplace Review / Integration Experts low relevance; practice `mock-test` provider card shown | hubModel.ts:88 | Clutter | Owner retire decision | owner | terminal rebuild (fold or drop) | yes (terminal rebuild) | Preview | IN PROGRESS |
| FE-24 | Frontend sign-in | P4 | Admin sign-in needs `?as=admin`; trader form is the default | LoginForm.tsx | Admin confusion | none | engineering | terminal rebuild (clear role switch) | yes (terminal rebuild) | Preview | IN PROGRESS |

## Findings that are confirmed controls, not gaps

These rows appear in the source reports as findings. The evidence shows the control works, so they need no action and are not counted below.

| ID | What is confirmed | Status |
|---|---|---|
| SA-11 | Dev/CI DSN placeholder passwords only (disposable databases) | VERIFIED (accepted) |
| INF-12 | 29 MISSED runs per evaluation job in 48 h, all caught up by later runs (restarts) | VERIFIED (no action) |
| D-01 | Migration journal consistent; 108 of 108 applied in production | VERIFIED |
| D-05 | Runtime roles NOSUPERUSER NOBYPASSRLS | VERIFIED |
| D-06 | Audit-chain verification ok 3 Dec 18:14:34 UTC (integrity alert of 3 Dec 14:45 UTC was the restore, RESOLVED) | VERIFIED |
| D-07 | Append-only forbid triggers on ≥33 tables | VERIFIED |
| D-09 | 10 tables written only by SQL definer functions (not unused) | PARTIALLY VERIFIED |
| I-1 | First-pass production gap closed by the 4 Dec evidence | VERIFIED |
| T-5 | Telegram AI gate holds; 0 AI runs, all routes off | VERIFIED |
| B-01 | API catalogue equals the server: 320 routes, 0 permission mismatches | VERIFIED |
| B-09 | No import cycles (6 unused declared dependencies, hygiene only) | VERIFIED |
| B-17 | Admin paper switch and capture routes fail closed; admin key absent on the VPS | VERIFIED |
| B-19 | db.pool / Redis / heartbeat errors only during the 00:54 UTC restart | VERIFIED |

## Counts

The register table above has 161 rows. 15 of them are duplicates ("REDUNDANT (duplicate of …)"), which leaves **146 unique gaps**.

| Severity | Unique gaps | Duplicate rows (not counted) |
|---|---|---|
| P0 | 0 | 0 |
| P1 | 5 (AI-02, I-8, T-1, B-18, ADM-07) | 2 (ADM-06, TRD-03) |
| P2 | 24 | 4 |
| P3 | 62 | 4 |
| P4 | 55 | 5 |
| **Total** | **146** | **15** |

| Final status (unique gaps) | Count |
|---|---|
| OPEN | 43 |
| IN PROGRESS (terminal rebuild, not deployed) | 33 |
| REDUNDANT (dead or duplicate code/data/resources to retire) | 19 |
| PARTIALLY VERIFIED | 12 |
| NOT IMPLEMENTED | 11 |
| UNVERIFIED | 10 |
| BROKEN | 8 |
| BLOCKED | 6 |
| VERIFIED (gap confirmed, cause pending) | 3 |
| FIXED | 1 (DB-07) |

The five P1 gaps come from three causes: the owner market feed is down and its schedules fail on every tick (I-8, B-18, and AI-02 downstream), the licence scope is owner-only (ADM-07), and the SIGNAL channel has had no live message since 30 Nov (T-1). No P0 gap was found.
