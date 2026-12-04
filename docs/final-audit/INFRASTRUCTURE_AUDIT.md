# TWINS infrastructure audit (4 Dec 2026)

Read-only. Sources: the deployed bundle `infrastructure/vps-hostinger/` at 2cde28e (= release `222955dd5cd7` + docs), the 3 Dec gate report and evidence files in `docs/twins/`, the Hostinger API (VM details and 24 h metrics, read 4 Dec ~01:30 UTC), and direct measurements on the Mac. **SSH to the VPS was not possible during the first pass** (see "Measurement gap"); in-host facts were then taken from the deployed configuration and the 3 Dec evidence and are labelled so.

**Production evidence (4 Dec 2026 07:54 UTC).** A second, read-only collection on the VPS (no restarts, no deletes, no secret values read) measured disk, memory, `docker system df`, TWINS images and volumes, per-container `docker stats`, container state, release directories, local backups, systemd timers and their last runs, the monitor status files (backup, off-host, audit-verify, alert relay), process heartbeats, schedule runs and `ops_alerts`. It did not read ufw, CrowdSec, the Caddyfile or `docker inspect` hardening fields. Updated cells say "live 4 Dec".

**Production evidence, session 2 (4 Dec 2026 09:33 UTC).** A second read-only host session (`q_blocked.sh`, output `vps-evidence-blocked-20261204.txt` in the audit scratchpad; nothing written, restarted or deleted, no secret value read) read `ufw status verbose`, the public listening sockets, the TWINS Caddy site block, `/opt/twins/secrets` modes, `docker inspect` hardening fields, `twins_*` network membership, env variable NAMES of worker/scheduler/capture/web, and Redis/BullMQ queue counts. Cells updated from it say "live 09:33". CrowdSec was still not read.

Financial risk policy impact: NO CHANGE

## Measurement gap (first pass, early 4 Dec)

From the Mac's current public address, the VPS dropped ICMP and TCP 22/80/443 (timeouts), while `https://twins.theja.tech/login` through Cloudflare returned 200 and the Hostinger API reported the VM `running`. Cause (confirmed by the coordinator): the VPS CrowdSec (installed 17:29 UTC 3 Dec, not TWINS) banned the Mac address after failed SSH attempts. No further SSH was attempted, since retries can extend the ban. Consequence: the operator's SSH path (deploy, rollback, backup checks, Telegram capture login) is currently blocked from this Mac. Recover through the Hostinger browser terminal or another network; any unban is a CrowdSec (non-TWINS) change and needs the owner. **Update:** the read-only collection reached the host at 07:54 UTC 4 Dec, so an operator path existed by then; whether the CrowdSec decision against the Mac address was lifted was not recorded (CrowdSec not read): UNVERIFIED.

## 1. VPS layout

| Item | Value | Source |
|---|---|---|
| Host | Hostinger KVM 4, `srv1789481.hstgr.cloud`, 168.231.114.40, Ubuntu 24.04 LTS, 4 vCPU, 16 GiB RAM, 200 GiB disk, 8 GiB swap. Live 4 Dec: `uptime` 6:58 at 07:54 UTC, i.e. the host rebooted at about 00:56 UTC 4 Dec (the API's "47 days" was stale) | Hostinger API; live 4 Dec |
| Disk | Live 4 Dec 07:54 UTC: `/` 193G, 102G used, 92G free (53 %), inodes 13 %. (Earlier: 109.5 GB used at 00:48 UTC 4 Dec, +33.6 GB since 00:17 UTC 3 Dec, Hostinger API, decimal units) | live 4 Dec; Hostinger API |
| RAM | Live 4 Dec 07:54 UTC: 15992 MiB total, 3098 MiB used, 12893 MiB available; swap 8191 MiB, 0 used. (Earlier: 4.15 GB used at 00:48 UTC, 24 h peak 7.85 GB, Hostinger API) | live 4 Dec; Hostinger API |
| Docker | Engine 29.9.1, Compose v5.6.0, overlayfs (3 Dec) | VPS_HOSTINGER_PLAN |
| Public exposure | Live 09:33: ufw active, default deny incoming; allow 22/tcp, 80/tcp, 443/tcp, 443/udp (v4 + v6). Public listeners: `sshd` 0.0.0.0:22 and `caddy` *:80/*:443 only | live 4 Dec 09:33 |
| TWINS root | `/opt/twins`: `releases/<sha>/` (one source tree per release), `current` → `releases/222955dd5cd7`, `config/` (`twins.env`, `switches.env`, `market-settings`, `generated/`, `.before-*` copies), `secrets/` (38 files reported; live 09:33: directory `root` 0700, the 26 files shown by a truncated listing all 0400), `state/` (`releases.log`, `pre-deploy-backups.log`, `deploy-*.log`, `backups/local`, `backups/spool`, `monitor/`), `caddy-proposed/`, `incoming/`, `build-logs/` | lib.sh, gate report |
| Other tenants (never touched) | Hermes OS in `/opt/hermes-os`: `hos-caddy` (host network, owns :80/:443), `hos-postgres` 17, `hos-n8n`, `hos-ollama`, `hermes`, `arcatic-web`; 8 `hos-*` timers; CrowdSec; uid-10000 home-dir volumes of another workload | 3 Dec evidence |

## 2. TWINS services, resources and limits

All services: `restart: unless-stopped` (one-shot jobs `no`), json-file logs capped at 10 MB × 3, `no-new-privileges`, `pids_limit: 256`, images built on the VPS by `build-on-vps.sh`.

Live hardening (`docker inspect`, 09:33) — VERIFIED: every running TWINS container has `cap_drop: ALL`, `no-new-privileges:true`, `pids_limit 256`, a memory limit equal to the table below, `privileged=false` and restart `unless-stopped`. Eight of nine run as a non-root user (`node`, `1000:1000` or `redis`) with a read-only root filesystem and no added capability. **`twins-postgres` is the only container without a read-only rootfs and without a fixed non-root user, and it keeps five capabilities (CHOWN, DAC_OVERRIDE, FOWNER, SETGID, SETUID)**: expected for the official database image, whose entrypoint starts as root and drops to `postgres` (SECURITY_AUDIT SA-18). Published ports: `twins-web` 3000/tcp → 127.0.0.1:3180 and `twins-alert-relay` 8099/tcp → 127.0.0.1:8099 only.

| Service (container) | Image | Profile / switch | mem_limit | cpus | Networks | Published |
|---|---|---|---|---|---|---|
| postgres (`twins-postgres`) | postgres:16-alpine (pinned digest, 16.15); `max_connections=60`, `shared_buffers=256MB` | default (dedicated DB mode) | 1 GiB | 1.0 | twins_db_local | none |
| redis (`twins-redis`) | redis:7-alpine 7.4.11 (pinned), AOF, `maxmemory 256mb noeviction` | default | 320 MiB | 0.5 | twins_backend | none |
| api (`twins-api`) | twins-app:<tag> | default | 768 MiB | 1.0 | backend, db, web, capture_api, api_egress | none |
| worker | twins-app | default | 1 GiB | 1.0 | backend, db (no route out) | none |
| scheduler | twins-app | `scheduler` (on) | 256 MiB | 0.25 | backend, db | none |
| web (`twins-web`) | twins-frontend:<tag> | default | 512 MiB | 1.0 | web, web_publish | **127.0.0.1:3180** |
| alert-relay (`twins-alert-relay`) | twins-app | default | 128 MiB | 0.25 | backend, alert_egress | **127.0.0.1:8099** |
| capture + capture-egress | twins-capture:<tag> (TDLib 1.8.68) | `capture` (on since 3 Dec) | 512 + 128 MiB | 0.5 + 0.25 | capture_internal, capture_api, capture_egress | none |
| ledger-export | twins-app | `ledger-export` (off) | 256 MiB | 0.25 | db | none |
| migrate / roles / init-volumes / ops / audit-verify / backup | one-shot | `migrate`, `init`, `ops`, `backup` | 384 / 128 / 64 / 384 / 256 / 768 MiB | ≤ 0.5 | as needed | none |

Running set limits (postgres, redis, api, worker, scheduler, web, relay, capture, egress): **4.56 GiB RAM, 5.75 vCPU**.

Live usage, 4 Dec 07:54 UTC (`docker stats --no-stream`) — VERIFIED:

| Container | Memory used / limit | CPU |
|---|---|---|
| twins-api | 162.3 MiB / 768 MiB | 0.06 % |
| twins-worker | 149.8 MiB / 1 GiB | 1.65 % |
| twins-web | 150.4 MiB / 512 MiB | 0.02 % |
| twins-scheduler | 120.5 MiB / 256 MiB | 0.07 % |
| twins-postgres | 101.3 MiB / 1 GiB | 0.42 % |
| twins-capture | 63.84 MiB / 512 MiB | 0.02 % |
| twins-alert-relay | 42.39 MiB / 128 MiB | 0.12 % |
| twins-redis | 15.61 MiB / 320 MiB | 0.40 % |
| twins-capture-egress | 6.617 MiB / 128 MiB | 5.50 % |

TWINS total ≈ 813 MiB in use. All nine containers `running`, `healthy`, `restarts=0`, started 00:55:42 UTC 4 Dec. All 15 containers on the host have limits (`unlimited=0`); the limits sum to **21312 MiB** against 15992 MiB RAM. Writable layers: `docker system df` reports 49.74 MB for all 15 containers (per-container `docker ps -s` not collected). The scheduler is the closest to its cap (120.5 of 256 MiB, 47 %).

## 3. Networks (TWINS only)

Live membership (09:33) — VERIFIED: `twins_backend` = api, worker, scheduler, alert-relay, redis; `twins_db_local` = api, worker, scheduler, postgres; `twins_web` = web, api; `twins_web_publish` = web; `twins_api_egress` = api; `twins_alert_egress` = alert-relay; `twins_capture_internal` = capture, capture-egress; `twins_capture_api` = capture-egress, api; `twins_capture_egress` = capture-egress; `twins_backup_egress` empty (used only by the one-shot backup job). **No non-TWINS container is attached to any `twins_*` network**; hos-caddy reaches TWINS only through the loopback port 3180.

| Network | Internal | Purpose |
|---|---|---|
| twins_backend | yes | Redis, API, worker, scheduler, relay; no route out |
| twins_db_local | yes | PostgreSQL and its clients |
| twins_web | yes | web app ↔ API |
| twins_web_publish | no | only to publish the web port on loopback |
| twins_api_egress | no | API outbound (providers, Kite, RSS) |
| twins_alert_egress | no | alert relay outbound (Telegram alert bot) |
| twins_backup_egress | no | off-host (R2) upload |
| twins_capture_internal | yes | capture client ↔ egress proxy |
| twins_capture_api | yes | egress proxy ↔ API ingest |
| twins_capture_egress | no | egress proxy outbound (Telegram allowlist enforced in the proxy) |

## 4. Published ports and edge

- `127.0.0.1:3180` → web (the only user-facing port). `127.0.0.1:8099` → alert relay (host alert hook). Nothing TWINS is on 0.0.0.0; the API, Redis and PostgreSQL publish nothing.
- ufw: 22/tcp, 80/tcp, 443/tcp, 443/udp only (unchanged by TWINS). Live 09:33 — VERIFIED: active, default deny incoming / allow outgoing / deny routed, exactly those four rules for IPv4 and IPv6. SSH is open to any address; it is guarded by fail2ban (sshd jail loaded, 0 banned at 07:54) and CrowdSec (not read).
- Caddy: one additive site block appended in place to `/opt/hermes-os/caddy/Caddyfile` (C7, 15:13 UTC 3 Dec; backup `/opt/twins/caddy-proposed/Caddyfile.before-twins-20261203T151311Z`). Block shape: `twins.theja.tech { encode zstd gzip; header -Server; reverse_proxy 127.0.0.1:3180 (X-Forwarded-Proto https, health_uri /login every 30 s with Host header); json access log }`, with `tls internal` because Cloudflare proxies the name (SSL mode **Full**, not strict). The API and `/webhooks/telegram` are not routed. Live 09:33 — VERIFIED: the block is present as described, with `tls internal`, `encode zstd gzip`, `Strict-Transport-Security "max-age=31536000"` and `-Server`, `reverse_proxy 127.0.0.1:3180` with only `header_up X-Forwarded-Proto https` (no client-IP header: SECURITY_AUDIT SA-01) and the `/login` health probe. Differences from the 3 Dec description: the live block sets the HSTS header itself (the source of SA-08) and has **no access-log directive**. The Cloudflare SSL mode was not read (SA-19). hos-caddy has `admin off`, so any Caddy change needs a hos-caddy restart (owner approval). The Caddyfile is a single-file read-only bind mount: always edit in place.
- DNS: `twins.theja.tech` Cloudflare-proxied; never changed by TWINS.

## 5. systemd timers (TWINS)

| Unit | Schedule | Does | On failure |
|---|---|---|---|
| `twins-backup.timer` → `twins-backup.service` | daily 19:05 Asia/Kolkata (13:35 UTC), ±5 min, `Persistent=true` | `backup-vps.sh`: `pg_dump -Fc` of `twins` → age-encrypted to the public recipient → `state/backups/local/twins-vps-<stamp>.dump.age`; then off-host copy to R2 | `twins-alert-on-failure@%n` → host alert |
| `twins-audit-verify.timer` → `twins-audit-verify.service` | daily 19:35 Asia/Kolkata (14:05 UTC), ±5 min | read-only audit-chain verification; status `state/monitor/audit-verify.json` | same |

Last run results, live 4 Dec — VERIFIED:
- Both timers `active (waiting)`; last trigger Thu 2026-12-03 18:14:02 UTC; next `twins-backup` 13:36:38 UTC 4 Dec, next `twins-audit-verify` 14:09:03 UTC 4 Dec. Both `twins-alert-on-failure@` units are loaded and inactive (no failure fired).
- Backup 18:14 UTC 3 Dec: local `twins-vps-20261203T181405Z.dump.age` (3290342 bytes); off-host `twins-vps-production-20261203T181413Z.tar.age` (3308520 bytes) `backup.upload.verified` under `daily/`, `weekly/` and `monthly/`, then `backup.completed` 18:14:18 UTC; service `Deactivated successfully`.
- Audit verify 18:14:34 UTC 3 Dec: `ok:true`, `first_failure: null`, every chain ok (`audit_events` 1103/1103).
- The scheduled 13:35 UTC run on 4 Dec had not happened yet at collection time.

## 6. Backups

| Copy | Where | Encryption | Retention | Note |
|---|---|---|---|---|
| VPS local | `/opt/twins/state/backups/local` (same disk) | age, public recipient only; private key never on the VPS | **unlimited** (`TWINS_BACKUP_KEEP_DAYS` not set) | disk guard refuses a backup below 5 GiB free. Live 4 Dec: 6 dumps with `.sha256` sidecars, 3019441–3351862 bytes, 15:16 UTC 3 Dec to 00:25 UTC 4 Dec; `state/backups` 30M in all |
| VPS pre-deploy | same folder, logged in `pre-deploy-backups.log` | age | as above | taken by `deploy.sh` before every migration |
| Off-host | Cloudflare R2 bucket `twins-backups`, prefix `vps-production/` | age | bucket lifecycle; no automatic prune from a workstation (bucket also holds October `drill/` and `staging/` objects) | upload verified 18:14 UTC 3 Dec (live 4 Dec, `offhost-backup.json`); restore drill passed on the Mac 3 Dec (reported, not re-run) |
| Mac (frozen) | `~/.twins-local/local/backups`: 52 dumps (84.5 MiB) + 2 raw volume tars (124 MiB) | dumps referenced by key id | manual | the cut-over source dump of 3 Dec is here |
| Not in backups | credential-vault key ring (Keychain escrow on the Mac), Telegram session volume | — | — | a restore without the escrowed vault keys cannot open stored credentials |
| Hostinger | weekly VPS snapshots (Hostinger plan) | provider | provider | covers the whole host |

## 7. Monitoring and alerting

- Host hook `/usr/local/sbin/twins-alert.sh` (destination `/etc/twins-alerts/alert.env`, root 0600) posts to the relay on `127.0.0.1:8099`; the relay sends to the dedicated TWINS alert bot in the owner's private Telegram chat. A host test alert was delivered on 3 Dec.
- Raised by: `deploy.sh` (migration failure, health failure), `rollback.sh` (unhealthy), `backup-vps.sh` (config, disk guard, dump, off-host failure), systemd `OnFailure` on both timers.
- Live 4 Dec relay state — VERIFIED: `alert-relay.json` `ok:true`, destinations `telegram`, started 00:55:51 UTC, delivered 0, failed 0, no pending/dropped CRITICAL. The relay log shows three `relay.forwarded` WARNING alerts at 00:29:01 UTC 4 Dec (before the reboot).
- Live 4 Dec `ops_alerts` — VERIFIED gap (R9, = SA-12): delivery state is `NOT_CONFIGURED` for every rule except `ops.schedule.missed` (`DELIVERED`) and `ops.backup.status_unavailable` (`NOT_REQUIRED`), including CRITICAL `security.integrity_failed` (3 Dec 14:45:32 UTC, restore window, RESOLVED) and CRITICAL `ops.component.heartbeat_missing`. Open now: one `ops.capture.gap` WARNING (first 02:28 UTC 3 Dec, last 07:54:00 UTC 4 Dec, 1738 occurrences, 0 delivery attempts).
- Live 4 Dec heartbeats: api, worker and scheduler on `222955dd5cd7` beat within 15 s of collection. Rows written by earlier instances (the Mac instance before cut-over, no version) still show `RUNNING` with last beats up to 8 days old (risk R10).
- Live 4 Dec schedule runs (48 h): `circuit_breaker_evaluation`, `ops_alert_evaluation`, `risk_decision_expiry` each RAN 2851 and MISSED 29 (`CAUGHT_UP_BY_LATER_RUN`, last 01:06:16 UTC 4 Dec, around the deploy and reboot); `ops_retention_prune` RAN 2.
- Redis/BullMQ, live 09:33 — VERIFIED: `db0` holds 147 keys (3 with expiry). Queues: `signal_queue` wait 0 / active 0 / failed 0 / delayed 0 / completed 137 (retained history); `market_queue`, `opportunity_queue` and `web_crawl_queue` all 0 in every state. No backlog and no failed job; the empty `opportunity_queue` and `market_queue` agree with the idle scanner (AI-03) and the provider jobs being off (`TWINS_SCHEDULER_PROVIDER_JOBS=off`).
- In-app: the scheduler's `ops.*` rules read `state/monitor/*.json` (backup, off-host, audit) and the heartbeats; Docker healthchecks on api, web, relay, postgres, redis, capture-egress; Caddy health probe on `/login`.
- Gaps: no host-level disk/RAM alert of its own for the VPS (the backup disk guard fires only at 19:05 IST; the API environment, and live 09:33 also the scheduler's, carry `TWINS_DISK_WARN_*`, `TWINS_DISK_CRITICAL_*` and `TWINS_HOST_DISK_PATH` names, so an in-app disk check is configured, values not read: PARTIALLY VERIFIED); no external uptime probe independent of the VPS; alert delivery depends on the VPS itself (if the host is down, nothing alerts).

## 8. Deployment and rollback

- **Build**: `build-on-vps.sh --commit <sha>` unpacks the release into `/opt/twins/releases/<sha>` and builds `twins-app`, `twins-frontend`, `twins-capture`, `twins-backup:<sha>-pg16` on the VPS (≈ 4.5 GB of image data per set on 3 Dec; layers partly shared; plus build cache).
- **Deploy**: `bash /opt/twins/releases/<sha>/infrastructure/vps-hostinger/deploy.sh --i-have-owner-approval` → preflight → render switches → pre-deploy backup → postgres/redis healthy → init volumes → migrate → roles → services → health → append to `state/releases.log` and repoint `current`. Refuses without the approval flag; never touches hermes-os, ufw, or live trading (`TRADING_MODE=paper`, `LIVE_TRADING=false` are literals).
- **Rollback**: `bash /opt/twins/current/infrastructure/vps-hostinger/rollback.sh --i-have-owner-approval [--to <sha>]`: code-only, to the previous line of `releases.log`; requires that release's directory and its three images to still exist; refuses if the database has more migrations than the target knows (then the way back is a restore of the pre-deploy backup with the private age key from the Mac). Config rollbacks use the `twins.env.before-*` / `switches.env.before-*` copies.
- Release history on the VPS (3–4 Dec), live 4 Dec from heartbeat versions: `0f57745e1a04` (api/worker 14:45:57–14:53:36 UTC 3 Dec) → `c58331926bd0` (14:53:49) → `c6106d744606` (16:27:51) → `56541db649da` (relay on loopback, 18:24:35) → `222955dd5cd7` (00:26:04 UTC 4 Dec, current; processes restarted 00:56 UTC after the host reboot). Images of `6819e1262d61` and `77409f1612f4` were built but never ran. Live 4 Dec: 8 release directories of 93M each (one, `95e7d2e1dcd9`, has no images); 7 image tags per TWINS image; only `222955dd5cd7` in use.

## 9. Mac frozen instance

- Down since 14:41 UTC 3 Dec (capture stopped, `twins-local.sh down`); the VPS is the single live instance. Never start the Mac instance while the VPS runs (two trader bots, two schedulers, two pipelines). Fallback order: stop the VPS services first.
- State: `~/.twins-local` 1.57 GiB (pinned `backend` at 3a7ebea, web build, backups, logs). Docker VM disk 22.2 GiB allocated, holding `twins_local_*` volumes (database, Redis, Telegram session) plus other projects' stacks. Docker Desktop was not running at audit time (Mac rebooted shortly before), so the frozen containers are stopped as well.
- Mac disk: 24 GiB free (89 % used) after a reboot cleared swap; measured again 08:00 UTC 4 Dec: 21 GiB free of 228 GiB (90 %). Two disk-full outages happened on 30 Nov and 1 Dec.

## 10. Risks

| # | Risk | Evidence | Suggested handling | Status |
|---|---|---|---|---|
| R1 | **Operator lockout from the VPS** | SSH/ICMP/80/443 from the Mac's address time out while the site works via Cloudflare | Use the Hostinger browser terminal to check CrowdSec decisions for the Mac's address (owner decision: CrowdSec is not TWINS). Until fixed, deploy/rollback/capture login are only possible from another path | UNVERIFIED (host reached 07:54 and 09:33 UTC 4 Dec; CrowdSec decisions not read) |
| R2 | **VPS disk growth from on-host builds** | +33.6 GB in 24.5 h (Hostinger API). Live 4 Dec: 92G free (53 % used); 6 superseded TWINS image sets (~4.45 GB each, shared layers); build cache 485 entries 47.47 GB (26.19 GB private); 43 dangling images; `docker system df` images 39.66 GB, 14.42 GB reclaimable | After measuring, remove superseded TWINS tags (keep current + previous) with the owner's yes; consider building off-box; add a disk alert | VERIFIED (live 4 Dec) |
| R3 | **Memory over-commit on a shared host** | Hermes limits ≈ 16.25 GiB (arcatic-web 1, hermes 6, n8n 2, ollama 5, hos-postgres 2, caddy 0.25) + TWINS running set 4.56 GiB; live 4 Dec all-container limits sum 21312 MiB on 15992 MiB RAM + 8 GiB swap; in use 3098 MiB, swap 0; 24 h peak 7.85 GB (API) | Fine at today's load; an Ollama model load during a TWINS build or backup could push into swap. Hard caps protect TWINS from Hermes and vice versa only up to the host's total | VERIFIED (live 4 Dec) |
| R4 | **Shared host changes outside TWINS' control** | `hos-claude-runner` redeploys arcatic-web; another agent can edit the Caddyfile; a network outage on 3 Dec 10:47–10:55 | Re-hash the Caddyfile before any Caddy change; treat Hermes changes as external | UNVERIFIED |
| R5 | **Unlimited local backup retention on the same disk** | `TWINS_BACKUP_KEEP_DAYS` unset; live 4 Dec 6 dumps ≈ 19 MB | Small today (database tens of MB), but set retention (≥ 7 days) with the owner's yes; R2 is the real off-host copy | VERIFIED (6 local dumps) |
| R6 | **Single point of failure for alerting** | relay and hook run on the VPS | Add an external uptime check (owner decision) | VERIFIED (config) |
| R7 | **Mac disk pressure** | 24 GiB free, 22 GiB Docker VM, earlier disk-full outages | Apply the safe Mac optimisations in STORAGE_AND_RESOURCE_AUDIT.md (2.74 GiB) when approved | VERIFIED (21 GiB free 4 Dec) |
| R8 | **Rollback depends on kept images and release trees** | `rollback.sh` refuses if they are missing | Never prune `56541db649da` (previous) or `222955dd5cd7` (current) | VERIFIED (config) |
| R9 | **In-app alerts mostly undelivered** (= SA-12) | live 4 Dec `ops_alerts` delivery `NOT_CONFIGURED` for CRITICAL rules | Route CRITICAL and capture-gap rules through the relay | VERIFIED (live 4 Dec) |
| R10 | **Stale heartbeat rows** | pre-cut-over rows still `RUNNING`, last beat up to 8 days old | Mark old instances STOPPED on restore, or filter by version in the health view | VERIFIED (live 4 Dec) |
| R11 | **Database container is the hardening exception** | live 09:33 `docker inspect`: `twins-postgres` writable rootfs, image-default user, CapAdd CHOWN/DAC_OVERRIDE/FOWNER/SETGID/SETUID; internal network only | Accept (expected for the official image); keep it off every network but `twins_db_local` | VERIFIED (accepted) |
| R12 | **Shared Caddyfile owned by another product** | live 09:33: the TWINS block lives in `/opt/hermes-os/caddy/Caddyfile`; `tls internal`; no access log | Re-hash before any change (R4); decide SA-19 (origin certificate) and SA-01 (client-IP header) together, since both need the same hos-caddy restart | VERIFIED |

## Evidence session 3 (4 Dec 2026, read-only)
- VERIFIED switch values (booleans only, values of secrets never read): `LIVE_TRADING=false`; `TWINS_EXECUTION_ENABLED=true` (paper execution), `TWINS_DECISIONS_ENABLED=true`, `TWINS_EVALUATION_ENABLED=true`, `TWINS_LEARNING_ENABLED=true`, `TWINS_TRADE_MANAGEMENT_ENABLED=true`, `TWINS_TELEGRAM_CANDIDATES_ENABLED=true`, `TWINS_AGENT_ENGINE_ENABLED=true`, `TWINS_AGENT_UNSOURCED_ADVISORY=true`, `TWINS_SCHEDULER_PROVIDER_JOBS=off`, `TWINS_NEWS_FEED_SCHEDULE=on`, `TWINS_OWNER_FEED_SCHEDULE=on`.
- NEW FINDING (P3, INF-13): `TWINS_OPPORTUNITY_ENABLED` is `false` in one of api/worker/scheduler and `true` in another (inconsistent per container). Recommend aligning in the deploy env (owner decision; no change made).
- NEW FINDING (P3, INF-14): `TWINS_DISK_WARN_FREE_PERCENT=0` and `TWINS_DISK_CRITICAL_FREE_PERCENT=0` — the percentage-based disk alerts are effectively disabled (GB thresholds still set). Recommend setting them (owner decision).
- UNVERIFIED: a TWINS restore drill. The only restore-drill timer on the host is Hermes' own `hos-restore-drill.timer`; `/opt/twins/state/backups` holds the off-host manifest, `local/` and `spool/` only. Recommend a TWINS restore drill (OD-05 key escrow first).
- Financial risk policy impact: NO CHANGE.
