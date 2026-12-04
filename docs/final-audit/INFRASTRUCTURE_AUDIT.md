# TWINS infrastructure audit (4 Dec 2026)

Read-only. Sources: the deployed bundle `infrastructure/vps-hostinger/` at 2cde28e (= release `222955dd5cd7` + docs), the 3 Dec gate report and evidence files in `docs/twins/`, the Hostinger API (VM details and 24 h metrics, read 4 Dec ~01:30 UTC), and direct measurements on the Mac. **SSH to the VPS was not possible during this audit** (see "Measurement gap"); in-host facts below are taken from the deployed configuration and the 3 Dec evidence and are labelled so.

## Measurement gap

From the Mac's current public address, the VPS dropped ICMP and TCP 22/80/443 (timeouts), while `https://twins.theja.tech/login` through Cloudflare returned 200 and the Hostinger API reported the VM `running`. Cause (confirmed by the coordinator): the VPS CrowdSec (installed 17:29 UTC 3 Dec, not TWINS) banned the Mac address after failed SSH attempts. No further SSH was attempted, since retries can extend the ban. Consequence: the operator's SSH path (deploy, rollback, backup checks, Telegram capture login) is currently blocked from this Mac. Recover through the Hostinger browser terminal or another network; any unban is a CrowdSec (non-TWINS) change and needs the owner.

## 1. VPS layout

| Item | Value | Source |
|---|---|---|
| Host | Hostinger KVM 4, `srv1789481.hstgr.cloud`, 168.231.114.40, Ubuntu 24.04 LTS, 4 vCPU, 16 GiB RAM, 200 GiB disk, 8 GiB swap; up 47 days | Hostinger API; runbook (swap) |
| Disk | 109.5 GB used at 00:48 UTC 4 Dec (+33.6 GB since 00:17 UTC 3 Dec) | Hostinger API |
| RAM | 4.15 GB used at 00:48 UTC 4 Dec; 24 h peak 7.85 GB | Hostinger API |
| Docker | Engine 29.9.1, Compose v5.6.0, overlayfs (3 Dec) | VPS_HOSTINGER_PLAN |
| TWINS root | `/opt/twins`: `releases/<sha>/` (one source tree per release), `current` → `releases/222955dd5cd7`, `config/` (`twins.env`, `switches.env`, `market-settings`, `generated/`, `.before-*` copies), `secrets/` (38 files, mode 0400), `state/` (`releases.log`, `pre-deploy-backups.log`, `deploy-*.log`, `backups/local`, `backups/spool`, `monitor/`), `caddy-proposed/`, `incoming/`, `build-logs/` | lib.sh, gate report |
| Other tenants (never touched) | Hermes OS in `/opt/hermes-os`: `hos-caddy` (host network, owns :80/:443), `hos-postgres` 17, `hos-n8n`, `hos-ollama`, `hermes`, `arcatic-web`; 8 `hos-*` timers; CrowdSec; uid-10000 home-dir volumes of another workload | 3 Dec evidence |

## 2. TWINS services, resources and limits

All services: `restart: unless-stopped` (one-shot jobs `no`), json-file logs capped at 10 MB × 3, `no-new-privileges`, `pids_limit: 256`, images built on the VPS by `build-on-vps.sh`.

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

Running set limits (postgres, redis, api, worker, scheduler, web, relay, capture, egress): **4.56 GiB RAM, 5.75 vCPU**. Live usage per container (`docker stats`) and writable-layer sizes (`docker ps -s`): **BLOCKED (VPS unreachable from audit host; to be measured by the main session)** (no SSH).

## 3. Networks (TWINS only)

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
- ufw (3 Dec): 22/tcp, 80/tcp, 443/tcp, 443/udp only (unchanged by TWINS).
- Caddy: one additive site block appended in place to `/opt/hermes-os/caddy/Caddyfile` (C7, 15:13 UTC 3 Dec; backup `/opt/twins/caddy-proposed/Caddyfile.before-twins-20261203T151311Z`). Block shape: `twins.theja.tech { encode zstd gzip; header -Server; reverse_proxy 127.0.0.1:3180 (X-Forwarded-Proto https, health_uri /login every 30 s with Host header); json access log }`, with `tls internal` because Cloudflare proxies the name (SSL mode **Full**, not strict). The API and `/webhooks/telegram` are not routed. hos-caddy has `admin off`, so any Caddy change needs a hos-caddy restart (owner approval). The Caddyfile is a single-file read-only bind mount: always edit in place.
- DNS: `twins.theja.tech` Cloudflare-proxied; never changed by TWINS.

## 5. systemd timers (TWINS)

| Unit | Schedule | Does | On failure |
|---|---|---|---|
| `twins-backup.timer` → `twins-backup.service` | daily 19:05 Asia/Kolkata (13:35 UTC), ±5 min, `Persistent=true` | `backup-vps.sh`: `pg_dump -Fc` of `twins` → age-encrypted to the public recipient → `state/backups/local/twins-vps-<stamp>.dump.age`; then off-host copy to R2 | `twins-alert-on-failure@%n` → host alert |
| `twins-audit-verify.timer` → `twins-audit-verify.service` | daily 19:35 Asia/Kolkata (14:05 UTC), ±5 min | read-only audit-chain verification; status `state/monitor/audit-verify.json` | same |

Last run results: BLOCKED (VPS unreachable from audit host; to be measured by the main session) today (first backup to R2 `vps-production/` succeeded 18:14 UTC 3 Dec per the gate report).

## 6. Backups

| Copy | Where | Encryption | Retention | Note |
|---|---|---|---|---|
| VPS local | `/opt/twins/state/backups/local` (same disk) | age, public recipient only; private key never on the VPS | **unlimited** (`TWINS_BACKUP_KEEP_DAYS` not set) | disk guard refuses a backup below 5 GiB free |
| VPS pre-deploy | same folder, logged in `pre-deploy-backups.log` | age | as above | taken by `deploy.sh` before every migration |
| Off-host | Cloudflare R2 bucket `twins-backups`, prefix `vps-production/` | age | bucket lifecycle; no automatic prune from a workstation (bucket also holds October `drill/` and `staging/` objects) | restore drill passed on the Mac 3 Dec |
| Mac (frozen) | `~/.twins-local/local/backups`: 52 dumps (84.5 MiB) + 2 raw volume tars (124 MiB) | dumps referenced by key id | manual | the cut-over source dump of 3 Dec is here |
| Not in backups | credential-vault key ring (Keychain escrow on the Mac), Telegram session volume | — | — | a restore without the escrowed vault keys cannot open stored credentials |
| Hostinger | weekly VPS snapshots (Hostinger plan) | provider | provider | covers the whole host |

## 7. Monitoring and alerting

- Host hook `/usr/local/sbin/twins-alert.sh` (destination `/etc/twins-alerts/alert.env`, root 0600) posts to the relay on `127.0.0.1:8099`; the relay sends to the dedicated TWINS alert bot in the owner's private Telegram chat. A host test alert was delivered on 3 Dec.
- Raised by: `deploy.sh` (migration failure, health failure), `rollback.sh` (unhealthy), `backup-vps.sh` (config, disk guard, dump, off-host failure), systemd `OnFailure` on both timers.
- In-app: the scheduler's `ops.*` rules read `state/monitor/*.json` (backup, off-host, audit) and the heartbeats; Docker healthchecks on api, web, relay, postgres, redis, capture-egress; Caddy health probe on `/login`.
- Gaps: no host-level disk/RAM alert of its own for the VPS (the backup disk guard is the only disk check and fires only at 19:05 IST); no external uptime probe independent of the VPS; alert delivery depends on the VPS itself (if the host is down, nothing alerts).

## 8. Deployment and rollback

- **Build**: `build-on-vps.sh --commit <sha>` unpacks the release into `/opt/twins/releases/<sha>` and builds `twins-app`, `twins-frontend`, `twins-capture`, `twins-backup:<sha>-pg16` on the VPS (≈ 4.5 GB of image data per set on 3 Dec; layers partly shared; plus build cache).
- **Deploy**: `bash /opt/twins/releases/<sha>/infrastructure/vps-hostinger/deploy.sh --i-have-owner-approval` → preflight → render switches → pre-deploy backup → postgres/redis healthy → init volumes → migrate → roles → services → health → append to `state/releases.log` and repoint `current`. Refuses without the approval flag; never touches hermes-os, ufw, or live trading (`TRADING_MODE=paper`, `LIVE_TRADING=false` are literals).
- **Rollback**: `bash /opt/twins/current/infrastructure/vps-hostinger/rollback.sh --i-have-owner-approval [--to <sha>]`: code-only, to the previous line of `releases.log`; requires that release's directory and its three images to still exist; refuses if the database has more migrations than the target knows (then the way back is a restore of the pre-deploy backup with the private age key from the Mac). Config rollbacks use the `twins.env.before-*` / `switches.env.before-*` copies.
- Release history on the VPS (3–4 Dec): `c58331926bd0` (first deploy 14:54) → `c6106d744606` → `56541db649da` (relay on loopback, 18:24) → `222955dd5cd7` (00:25 UTC 4 Dec, current). Images of `6819e1262d61`, `77409f1612f4`, `0f57745e1a04` were built but superseded before or at deploy.

## 9. Mac frozen instance

- Down since 14:41 UTC 3 Dec (capture stopped, `twins-local.sh down`); the VPS is the single live instance. Never start the Mac instance while the VPS runs (two trader bots, two schedulers, two pipelines). Fallback order: stop the VPS services first.
- State: `~/.twins-local` 1.57 GiB (pinned `backend` at 3a7ebea, web build, backups, logs). Docker VM disk 22.2 GiB allocated, holding `twins_local_*` volumes (database, Redis, Telegram session) plus other projects' stacks. Docker Desktop was not running at audit time (Mac rebooted shortly before), so the frozen containers are stopped as well.
- Mac disk: 24 GiB free (89 % used) after a reboot cleared swap; two disk-full outages happened on 30 Nov and 1 Dec.

## 10. Risks

| # | Risk | Evidence | Suggested handling |
|---|---|---|---|
| R1 | **Operator lockout from the VPS** | SSH/ICMP/80/443 from the Mac's address time out while the site works via Cloudflare | Use the Hostinger browser terminal to check CrowdSec decisions for the Mac's address (owner decision: CrowdSec is not TWINS). Until fixed, deploy/rollback/capture login are only possible from another path |
| R2 | **VPS disk growth from on-host builds** | +33.6 GB in 24.5 h; 5 superseded TWINS image sets + build cache; 90 GB free now | After measuring, remove superseded TWINS tags (keep current + previous) with the owner's yes; consider building off-box; add a disk alert |
| R3 | **Memory over-commit on a shared host** | Hermes limits ≈ 16.25 GiB (arcatic-web 1, hermes 6, n8n 2, ollama 5, hos-postgres 2, caddy 0.25) + TWINS running set 4.56 GiB ≈ 20.8 GiB of limits on 16 GiB RAM + 8 GiB swap; 24 h peak 7.85 GB used | Fine at today's load; an Ollama model load during a TWINS build or backup could push into swap. Hard caps protect TWINS from Hermes and vice versa only up to the host's total |
| R4 | **Shared host changes outside TWINS' control** | `hos-claude-runner` redeploys arcatic-web; another agent can edit the Caddyfile; a network outage on 3 Dec 10:47–10:55 | Re-hash the Caddyfile before any Caddy change; treat Hermes changes as external |
| R5 | **Unlimited local backup retention on the same disk** | `TWINS_BACKUP_KEEP_DAYS` unset | Small today (database tens of MB), but set retention (≥ 7 days) with the owner's yes; R2 is the real off-host copy |
| R6 | **Single point of failure for alerting** | relay and hook run on the VPS | Add an external uptime check (owner decision) |
| R7 | **Mac disk pressure** | 24 GiB free, 22 GiB Docker VM, earlier disk-full outages | Apply the safe Mac optimisations in STORAGE_AND_RESOURCE_AUDIT.md (2.74 GiB) when approved |
| R8 | **Rollback depends on kept images and release trees** | `rollback.sh` refuses if they are missing | Never prune `56541db649da` (previous) or `222955dd5cd7` (current) |
