# TWINS production deployment plan

*2 Dec 2026. Nothing here has been purchased, provisioned or deployed. Prices were checked on 2 Dec 2026 by the infrastructure audit (`docs/twins/audit/AUDIT_INFRA_RECOVERY_CI.md`, with source URLs); verify them again before buying. Operating procedures: `docs/twins/RUNBOOK_OPERATIONS.md`.*

## 1. Where we are

| Item | State |
|---|---|
| Live instance | owner's MacBook Air (16 GB RAM, 228 GiB disk, shared with other projects, heavy swap); web :3180, API :4100, loopback only |
| Live code | 3a7ebea (103 migrations). Repository: 9282a53 (step 45) + Phase C (uncommitted at the time of writing), 107 migrations |
| Availability last week | about 81%; two disk-full outages (30 Nov, 1 Dec), about 32 hours down in 33 at the worst |
| Supervision | none (nohup). launchd templates written (Phase C), not installed |
| Backups | manual, same disk, ~51 dumps; vault keys only in the login Keychain |
| Alerts | in-app only; no external destination |
| Hosted CI | green up to 12 Nov (ef028ec); the last 62+ commits never ran on GitHub |
| Verdict | **the Mac is not suitable for production.** It is acceptable only as a development / controlled paper environment with the interim measures in section 3 |

## 2. Readiness levels and what each needs

| Level | Meaning | Status today | Needs |
|---|---|---|---|
| Development | runs locally for engineering | **reached** | - |
| Staging | a faithful, disposable copy of production on a server | not reached | host (I1), production compose deployed, TLS, secrets, CI green |
| Controlled paper-production | real users, real market data, paper orders only, monitored and recoverable | not reached | staging + off-host backups (I3), alert destination (I2), restore drill passed, risk policy + sizing terms (R10), daily Kite sign-in, step 45 + Phase C deployed, e2e green |
| Live-trading consideration | real orders | **not in scope; locked in code** | an independent security review (XC-09), calibrated probabilities on real outcomes, a broker order adapter written and reviewed, regulatory review; none of this exists |

## 3. Interim steps on the Mac (owner approvals each)

1. Make the GitHub repository private (U1), then push the branch so hosted CI runs (I6).
2. Deploy step 45 + Phase C to :3180 (U3): `backup` → `restore-rehearsal` (throwaway) → `pending-migrations` (expect 0103-0106) → `build-backend` → `build-frontend` → `up` → `verify-db` → smoke. The launcher now refuses below 5 GiB free disk.
3. `supervise-install --yes services` (launchd KeepAlive for API, worker, scheduler, web) and the `backup` and `audit-verify` timers (I5).
4. Configure the alert relay to a Telegram chat (I2) and a dead-man heartbeat check.
5. Export a second, encrypted copy of the vault key ring to an offline store you control (I4).
6. Free memory on the Mac (close unused sessions/apps) or reboot when convenient; keep 20+ GiB free.

## 4. Target production architecture (dedicated host)

```
Internet ── 443 ──► Caddy (automatic TLS, host name from env)
                      ├─► web (Next.js standalone + BFF)  ──► api (Fastify, loopback network only)
                      └─► /health only from outside
 api, worker, scheduler, approval-bot, telegram-capture (+ egress proxy)
 PostgreSQL 16 (volume, separate least-privilege roles: owner/migrator, app, system, auth, platform, trader_bot)
 Redis 7 (AOF, ACL, maxmemory 512 MB noeviction)
 secrets: files mounted read-only (vault key ring, DB role passwords, provider tokens) — never in compose or env files in git
 backups: nightly encrypted dump → off-host object storage (R2/B2), weekly verify, monthly restore drill
 monitoring: /health (liveness), /health/ready (DB, Redis, migrations), ops alerts → relay → Telegram; external dead-man check
```

The compose file for this exists in the repository: `infrastructure/production/` (Caddy, `Dockerfile.frontend`, `docker-compose.production.yml`, `with-secrets.sh`, `heartbeat-check.mjs`, `production.env.example`). It has passed `docker compose config -q` only; it has NOT been built or run. Missing before first use: pin the Caddy image digest; wire `TWINS_TRADER_BOT_DATABASE_URL` and the `twins_trader_bot` role (the bot stays off until then); a CI job that builds and scans the images.

## 5. Host sizing and cost (checked 2 Dec 2026, before tax)

Measured footprint: PostgreSQL ~100 MiB RAM, Redis ~22 MiB, capture ~62 MiB, database 40 MB, a dump 2.6 MB. Plan 150-300 MB per Node service on Linux; the Next.js build needs ~2-3 GB RAM.

| Option | Plan | Monthly | Notes |
|---|---|---|---|
| **DigitalOcean, Bangalore (recommended)** | 4 vCPU / 8 GB / 160 GB | $48 (+$14.40 with daily backups) | India region; simple |
| AWS Lightsail | 2 vCPU / 8 GB / 160 GB | $44 + snapshots | Mumbai has half the transfer allowance |
| Hetzner | CPX32 4 vCPU / 8 GB | €49.49 (Singapore) / €30.49 (Helsinki) | no India region |
| Hostinger VPS | KVM 2, 2 vCPU / 8 GB / 100 GB | ₹779 intro, ₹1,199 renewal | India not listed as a location; do NOT reuse the existing shared Coolify VPS (root-only SSH, exposed Ollama port) |
| Off-host backups | Cloudflare R2 | ~$0 at this size (10 GB free) | Backblaze B2 $6.95/TB-month alternative |
| Alerting | relay → Telegram chat; healthchecks.io free | $0 | |
| **Total** | | **about $46-62 / month** | |

Data residency: the March 2023 SEBI cloud framework applies to SEBI-regulated entities; whether a private paper-only tool is in scope is a legal question (I7). An India region avoids it.

## 6. Deployment procedure (staging, then paper-production)

1. Provision the host (Ubuntu 24.04, Docker Engine), SSH keys only, non-root deploy user, firewall: 22 (restricted), 80/443.
2. Create secrets files from the Keychain export (vault key ring, role passwords) on the host, mode 0400, owned by the deploy user.
3. `docker compose -f infrastructure/production/docker-compose.production.yml build` (or pull CI-built images by digest).
4. Run migrations with the owner/migrator role only; then apply `app-role.sql`, `trader-bot-role.sql`, `readiness-role.sql`.
5. Restore the latest Mac backup into the new database (`restore-check` then restore), run `verify-db`.
6. Start; check `/health/ready`, TLS, sign-in, Operations health, alert relay test message, backup to R2, a restore drill into a throwaway database.
7. Switch the owner's Kite redirect URL if it must change (the Kite callback is loopback-only by design: the daily sign-in may need an SSH tunnel or a hosted callback; decide before cut-over).
8. Keep the Mac instance read-only for one week as a fallback, then retire it.

## 7. Rollback

- Code: the previous image tags / pinned backend copy; frontend copy (`frontend.before-*`).
- Database: migrations are forward-only; rollback = restore the pre-deploy backup (taken and restore-checked before every deploy) into a new database and switch.
- Every deploy records: commit, migration count, backup file and checksum, rollback copy names (as in `docs/twins/DEPLOY_*.md`).

## 8. CI/CD

- Workflows: `ci.yml` (static, unit, integration on Node 22 and 26, crash recovery + outage survival, gate), `frontend.yml`, `offhost-drill.yml` (skips cleanly without secrets), `ci-failure-alert.yml`.
- Before relying on it: make the repository private, push, confirm green, pin actions by commit SHA, add an image build + vulnerability scan job, enable branch protection on `main`.
- Deployment stays manual and owner-approved (no automatic deploy).
