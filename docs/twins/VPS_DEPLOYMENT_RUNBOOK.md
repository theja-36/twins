# TWINS on the existing Hostinger VPS: deployment runbook

Status: **bundle written, nothing built, copied, started or deployed** (3 Dec 2026). Every step marked **[OWNER APPROVAL]** waits for the owner's explicit yes, typed in the working session. The owner's hard rules of 2 Dec 2026 apply: deploy only after the gates and a final yes, the EXISTING VPS only (no new VPS), and no change to financial risk or execution behaviour without explicit approval.

**Financial risk policy impact: NO CHANGE.** `TRADING_MODE=paper` and `LIVE_TRADING=false` are literals in the compose file, `TRADING_ENABLED` appears nowhere, the scheduler is always provider-free, and Kite stays read-only. The paper pipeline, feed owner, research agents, web crawl and ledger export are copied from the Mac instance's own switch files and rendered value for value, the same way `twins-local.sh` renders them.

Bundle: `infrastructure/vps-hostinger/`

| File | What it is | Runs on |
|---|---|---|
| `docker-compose.vps.yml` | Base stack (project `twins`): every TWINS process, the hardening, the limits, the secrets | VPS |
| `compose.db-dedicated.yml` | Database mode (b): a TWINS-only `postgres:16` (recommended) | VPS |
| `compose.db-reuse.yml` | Database mode (a): `hos-postgres` over the external network `twins_db` | VPS |
| `entry.sh` | Turns secret files into one process's environment. `VAR=name` is required and `VAR?=name` is optional | in containers |
| `roles.sh` | Creates the runtime roles and applies the least-privilege role scripts, in the launcher's order | in a container |
| `Dockerfile.backup` | App code plus `pg_dump`/`pg_restore` of the server's major version | VPS build |
| `local-encrypted-dump.mjs` | Nightly local copy: `pg_dump` of `twins` only, readability check, age encryption, plaintext deleted | in a container |
| `lib.sh` | Shared helpers: config checks, switch rendering, service start, health checks | VPS |
| `preflight.sh` | Read-only checks | VPS |
| `deploy.sh` | Migrate, then up, then health checks. Refuses without `--i-have-owner-approval` | VPS |
| `backup-vps.sh` | Local encrypted backup, status JSON, retention, off-host copy, alert on failure | VPS |
| `audit-verify-vps.sh` | Daily read-only audit-chain verification | VPS |
| `rollback.sh` | Code rollback. Refuses if the schema is ahead of the target | VPS |
| `systemd/twins-backup.{service,timer}`, `systemd/twins-audit-verify.{service,timer}` | Nightly timers. `OnFailure` uses `infrastructure/staging/twins-alert-on-failure@.service` | VPS |
| `install-secrets-from-mac.sh` | Keychain to VPS secret files, streamed over SSH. Prints names and byte counts only | Mac |
| `build-on-vps.sh` | Archives a clean commit with `git archive`, copies it with `scp`, builds the images on the VPS (amd64) | Mac |
| `Caddyfile.twins-site.proposed` | The ONE additive site block for `hos-caddy` (placeholder `TWINS_HOSTNAME`) | VPS, after approval |
| `twins.env.example`, `switches.env.example` | Non-secret settings, and the owner's switches | VPS |

## 1. What runs (from the launcher, `tools/local-persistent/twins-local.sh` + `twins-local-ops.sh`)

| Mac launcher | VPS service (container) | Notes |
|---|---|---|
| `postgres:16-alpine` `twins-pg-local` | `postgres` (`twins-postgres`), dedicated mode only | Reuse mode: `hos-postgres`, database `twins` |
| `redis:7-alpine` `twins-redis-local` (AOF, noeviction) | `redis` (`twins-redis`) | 320m limit, maxmemory 256mb noeviction, AOF everysec, password via `requirepass` on tmpfs, internal network only |
| `migrate_and_grant` (`npm run db:migrate` + `apply_role_scripts`) | `migrate` + `roles` (one-shots) | `migrate.ts` does NOT apply the role scripts; `roles` does |
| `api` (`apps/api`, includes the trader Telegram bot loop and the provider callback receiver) | `api` (`twins-api`) | Callback receiver NOT configured (loopback only, see section 8) |
| `worker` | `worker` (`twins-worker`) | Heartbeat health check |
| `scheduler` (only while `scheduler on`, provider-free) | `scheduler`, profile `scheduler` (switch `SCHEDULER`) | `TWINS_SCHEDULER_PROVIDER_JOBS=off`, empty watchlist, opportunity off (literals) |
| `frontend` (Next.js standalone, :3180) | `web` (`twins-web`) on `127.0.0.1:3180` | The only published port |
| `ledger-export` (only while `ledger-export on/agent`) | `ledger-export`, profile `ledger-export` | Writes `news.json` to a shared volume the worker reads |
| `telegram-capture` client + egress proxy (only after setup/login/start) | `capture` + `capture-egress`, profile `capture` (switch `CAPTURE`) | Capture is on an internal network; the proxy enforces the Telegram allowlist |
| `audit-verify` (launchd 19:35) | `audit-verify` (profile `ops`) + `twins-audit-verify.timer` | |
| `backup-scheduled` / `offhost-backup` (launchd 19:05) | `backup` (profile `backup`) + `twins-backup.timer` | |
| `verify-db`, `vault-check`, `setup-code`, `admin-init`, `agents`, `pending-migrations` | `ops` (profile `ops`) one-shots | |
| Not run by the launcher | `alert-relay` (`twins-alert-relay`) | Required by the owner's VPS plan; destinations are optional secrets |
| Not run by the launcher | Approval bot (`services/approval-bot`) | **Not included.** The launcher does not run it; the trader bot runs inside the API |
| `canary`, `restore-rehearsal` | Not ported | They create throwaway databases; run them from the Mac or port them later |

## 2. Database mode: choose one (owner decision)

**Recommended: dedicated (b).** A TWINS-only `postgres:16` on the internal network `twins_db_local`. It is the same major version and digest as the live instance, the dump restores 1:1 (event trigger, owners, `twins_control_writer`), the 1 GB limit is TWINS' own, and hermes-os is not touched. "No duplicate PostgreSQL" is satisfied in spirit only if the owner accepts a second *cluster*; if not, use reuse.

**Reuse (a): `hos-postgres`.** Possible, with caveats that the owner must accept:

1. `hos-postgres` is PostgreSQL **17**. TWINS is tested on 16. Backups need `pg_dump` 17: `build-on-vps.sh --db-mode reuse` builds `twins-backup:<sha>-pg17`.
2. Its **2 GB memory limit** is shared with n8n, hermes and others.
3. Migration 0010's audit **DDL-watch event trigger needs a superuser**. If the cut-over restore is run by the hos-postgres superuser (step R3), the trigger comes over with the data. On a fresh database it is skipped, and `audit-verify --require-ddl-watch` then FAILS. Making `twins_owner` a superuser would give TWINS power over the hermes databases, so it is not proposed.
4. `twins_owner` gets `CREATEROLE`, which migration 0047 needs, and owns the runtime roles it creates. It does not get `SUPERUSER` or `BYPASSRLS`.
5. A hermes-os restart, upgrade or restore of `hos-postgres` is then also a TWINS outage.

## 3. Ordered runbook

The VPS facts (3 Dec 2026, read-only audit): Ubuntu 24.04.5 amd64, 4 vCPU, 15 GiB RAM, 123 GB free. ufw allows only 22, 80, 443/tcp and 443/udp. `hos-caddy` owns :80/:443. Port 3180 is free on loopback. There is no Redis. TWINS limits sum to about 5 GB (dedicated) and typical use is far below that.

### Step 0 (Mac): choose the commit

The tree must be clean (`git status`). Note that migrations 0103–0106 are in the repository but NOT on the live Mac database. Deploying a commit that contains them applies them on the VPS: that is part of what the owner approves.

### Step 1 [OWNER APPROVAL]: build on the VPS (uses CPU and disk on a shared host)

```
bash infrastructure/vps-hostinger/build-on-vps.sh --host root@<vps> --commit <rev> --db-mode dedicated
#   add --with-capture to also build twins-capture (compiles TDLib; 20-40 min at nice 10 / ionice idle)
```

### Step 2 (VPS): configuration (non-secret)

```
install -d -m 0700 /opt/twins/config
cp /opt/twins/releases/<sha>/infrastructure/vps-hostinger/twins.env.example /opt/twins/config/twins.env && chmod 600 /opt/twins/config/twins.env
cp /opt/twins/releases/<sha>/infrastructure/vps-hostinger/switches.env.example /opt/twins/config/switches.env && chmod 600 /opt/twins/config/switches.env
```

Set `TWINS_IMAGE_TAG=<sha>`, the mode trio (`TWINS_DB_MODE`/`TWINS_DB_HOST`/`TWINS_PG_MAJOR`/`TWINS_PG_CLIENT_IMAGE`), and `TWINS_BACKUP_AGE_RECIPIENT` (the PUBLIC key from `docs/twins` off-host backup setup).

**Carry the switches over (NO CHANGE).** On the Mac, read line 1 of each of `~/.twins-local/local/{pipeline-stages,scheduler-ops,web-crawl,ledger-export}` and the contents of `feed-owner` and `feed-coholders`. Copy each value unchanged into `switches.env`, then copy `~/.twins-local/local/market-settings`, if it exists, to `/opt/twins/config/market-settings` (0600). These are the values the live instance runs with today; the bundle never chooses them.

### Step 3 [OWNER APPROVAL]: secrets (moves credentials off the Mac)

```
bash infrastructure/vps-hostinger/install-secrets-from-mac.sh --host root@<vps> --db-mode dedicated --dry-run   # names + sizes only
bash infrastructure/vps-hostinger/install-secrets-from-mac.sh --host root@<vps> --db-mode dedicated
```

Values go Keychain → memory → SSH stdin → a 0400 file. They never pass through argv, stdout or a local file.

The vault key ring travels too, as `vault_keys`. It is NOT in any backup: keep it escrowed (OD-4).

### Step 4 [OWNER APPROVAL] (reuse mode only): connect `hos-postgres` and bootstrap the database

These steps change a hermes-os container's networking (additively) and create a database and a role in its cluster.

```
docker network create --internal --label twins.owner=twins twins_db
docker network connect twins_db hos-postgres            # undo: docker network disconnect twins_db hos-postgres
# twins_owner: login, CREATEROLE only; password from the secret file, on psql's stdin (never an argument)
{ printf "create role twins_owner login nosuperuser nocreatedb createrole noreplication nobypassrls password '%s';\n" "$(cat /opt/twins/secrets/pg_owner_password)";
  printf 'create database twins owner twins_owner;\nrevoke all on database twins from public;\n'; } \
  | docker exec -i hos-postgres sh -c 'psql -v ON_ERROR_STOP=1 -q -U "$POSTGRES_USER" -d postgres -f -'
```

This uses the container's own superuser through its local socket, so no hermes password is needed or seen. Check that `pg_hba` allows scram from the `twins_db` subnet; the stock image does.

### Step 5 (VPS): preflight (read-only)

```
bash /opt/twins/releases/<sha>/infrastructure/vps-hostinger/preflight.sh
```

It must end with `0 FAIL`.

### Step 6 [OWNER APPROVAL]: data cut-over from the Mac

**One instance only (checked 3 Dec 2026).** Every process that acts on its own must run in exactly one place: the trader Telegram bot (polls the ONE bot token stored in the database; it starts automatically in any API that has the trader-bot pool), the scheduler, the paper pipeline (evaluation → decisions → paper execution → trade management, incl. trader paper auto-execution), and Telegram capture. Safeguards:
- The VPS starts with **every switch off**, including `TRADER_BOT=off` (renders `TWINS_TRADER_BOT=off` for the API). Nothing acts on the VPS until the Mac is proven down.
- `twins-local.sh down` stops the API, worker, scheduler, web, PostgreSQL and Redis, **but NOT the Telegram capture containers** (`twins-tg-capture-local`, `twins-tg-egress-local`, restart policy `unless-stopped`). `telegram-capture stop` is therefore a separate, mandatory step. (`stop`, not `logout`: the Mac session is kept for a rollback to the Mac.)
- Mac switch values on 3 Dec 2026 (to be re-read at R1, not copied from here): `feed-owner` d7cb7484-…, `pipeline-stages` on, `scheduler-ops` on, web-crawl / ledger-export / market-settings absent (off), capture running.

0. **R0 (Mac): record the facts before the freeze.** With the Mac still up, read the current switch files (`~/.twins-local/local/{feed-owner,feed-coholders,pipeline-stages,scheduler-ops,web-crawl,ledger-export,market-settings}`) into the VPS `switches.env` *as the target values*, but deploy first with every switch off (R4).
1. **R1 (Mac): freeze.**
   - `bash tools/local-persistent/twins-local.sh telegram-capture stop`
   - `bash tools/local-persistent/twins-local.sh down`
   - Check nothing is left: `pgrep -fl 'twins-instance=local'` prints nothing; `docker ps --filter label=twins.instance=local` and `docker ps | grep -E 'twins-(pg|redis|tg-)'` print nothing.
   - List the live roles, then take the dump: `docker start twins-pg-local`; `docker exec twins-pg-local psql -U twins_owner -d twins_local -Atc "select rolname from pg_roles where rolname like 'twins\_%' order by 1"`; `twins-local.sh backup`.
   - Record the frozen facts (row count of every table, audit chain heads): `node --import tsx scripts/ops/verify-audit-chain.ts --json > ~/.twins-local/local/cutover-mac-facts.json` with `DATABASE_URL` set to the owner URL, plus the row-count query from `twins-local-ops.sh restore-check`. Then `docker stop twins-pg-local`.
   - The Mac instance stays DOWN from here. Do not run both instances: two trader bots polling one bot token conflict (Telegram answers 409), two schedulers run twice, two pipelines execute paper trades twice, and the paper books diverge.
2. **R2: copy the dump.** `scp ~/.twins-local/local/backups/twins-local-<stamp>.dump root@<vps>:/opt/twins/state/restore.dump`, then `chmod 600` it. It is plaintext in transit only inside SSH.
3. **R3: restore.**
   - Dedicated: `docker compose -p twins … up -d postgres` (use `lib.sh`'s `dc`, or pass the same `-f` files and `--env-file`). Run `… run --rm -e TWINS_ROLES_CREATE_ONLY=1 roles`. Create every other role from the R1 list as `NOLOGIN` (e.g. `twins_control_writer`, `twins_bot`) through `docker exec -i twins-postgres psql -U twins_owner -d twins -f -`. Then restore:
     ```
     docker exec -i twins-postgres pg_restore -U twins_owner -d twins --exit-on-error < /opt/twins/state/restore.dump
     ```
   - Reuse: run the same `roles` create-only step first, which creates the roles as `twins_owner` so it holds ADMIN on them. Then restore as the superuser:
     ```
     docker exec -i hos-postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d twins --exit-on-error' < /opt/twins/state/restore.dump
     ```
     This brings the event trigger over.
   - Then `shred -u /opt/twins/state/restore.dump`.
4. **R4: back up, then deploy.**
   - `bash …/backup-vps.sh --pre-deploy` takes the first VPS backup and needs the age recipient.
   - `bash …/deploy.sh --i-have-owner-approval --skip-backup-first-deploy`. The flag is accepted only while no deploy is recorded; the backup was just taken.
   - The deploy migrates any pending migrations (0103–0107 for the Mac at 103 migrations; rehearsed on a restore of real data on 3 Dec 2026), applies the role scripts, starts the services and checks health. A healthy result means the API reports `tradingMode=paper` and `liveTradingEnabled=false`, the web page answers on `127.0.0.1:3180/login`, and nothing is on `0.0.0.0`.
5. **R5: verify.**
   - `docker compose … --profile ops run --rm ops node --import tsx scripts/ops/local-persistent/verify-db.ts`
   - `… run --rm ops node --import tsx scripts/ops/local-persistent/vault-check.ts twins` (stored credentials open with the copied key ring)
   - `bash …/audit-verify-vps.sh`
   - **Data integrity against the freeze:** run the same verify-audit-chain `--json` and row-count query on the VPS. Every chain head and every table count must equal `cutover-mac-facts.json`, except tables written by the migrations the deploy applied (`audit_events`, `ops_alerts`: rehearsed on 3 Dec as +16 and +2 for 0103-0107) and the new empty tables. Risk/policy tables (`user_risk_policies`, `trader_policies`, `user_capital_profiles`, `quant_sizing_terms`, `emergency_position_policies`, `management_policies`, `distribution_auto_release_policies`, `risk_control_events`, `system_controls`) must hash identically (rehearsal query in `DEPLOYMENT_GATE_REPORT_2026-12-03-vps.md`).
   - API health shows `tradingMode=paper`, `liveTradingEnabled=false`; `GET /trading-mode` shows PAPER with LIVE locked.
5b. **R5b [OWNER APPROVAL]: switch the actors on, in one place.** Only after R1's checks and R5 pass: set `switches.env` to the Mac's R0 values (`FEED_OWNER`, `PIPELINE=on`, `SCHEDULER=on`, the rest as recorded) and `TRADER_BOT=on`; redeploy. Paper auto-execution then behaves exactly as on the Mac (same switches, same database policies). `CAPTURE` follows Step 11.
6. **R6: trial over an SSH tunnel** (until DNS and Caddy exist). The trial settings in `twins.env.example` are on by default: `ssh -L 3180:127.0.0.1:3180 root@<vps>`, then sign in at http://localhost:3180.

### Step 7: DNS record: NOT NEEDED

`twins.theja.tech` already exists at Cloudflare (proxied) and reaches this VPS (verified 3 Dec 2026). Owner rule: never create, modify or recreate it. Cloudflare SSL/TLS mode is **Full** (owner, 3 Dec), which accepts Caddy's `tls internal` certificate.

### Step 8 [OWNER APPROVAL]: Caddy site block, then RESTART `hos-caddy` (separate explicit yes)

1. Re-hash `/opt/hermes-os/caddy/Caddyfile` and compare with the copy in `/opt/twins/caddy-proposed/existing.Caddyfile` (another agent works on this VPS). If it changed, rebuild and re-validate the candidate first.
2. Back up the live file (`cp -p … Caddyfile.before-twins-<stamp>`), append `/opt/twins/caddy-proposed/twins-site.block`, and validate with hos-caddy's own image in a throwaway container (`docker run --rm --network none … caddy validate`).
3. The hermes Caddyfile has `admin off`, so `caddy reload` cannot work: `docker restart hos-caddy` is needed. Theja's Kingdom is unreachable for ~1-3 s. **Owner: do not restart or reload until explicitly approved.**
4. Rollback: copy `Caddyfile.before-twins-<stamp>` back and restart hos-caddy again (same ~1-3 s).
3. Then set `TWINS_PUBLIC_ORIGIN=https://<host>`, `TWINS_COOKIE_MODE=host` and `TWINS_ALLOW_INSECURE_COOKIES=false`.
4. Redeploy **[OWNER APPROVAL]**.

### Step 9: firewall

**Unchanged.** Nothing new is opened: TWINS publishes only on 127.0.0.1, and `hos-caddy` already serves 80/443.

### Step 10 [OWNER APPROVAL]: timers (persistent host configuration)

```
install -m 0750 /opt/twins/current/infrastructure/staging/twins-alert.sh /usr/local/sbin/twins-alert.sh      # alert hook; destination in /etc/twins-alerts/alert.env (0600)
# /etc/twins-alerts/alert.env (root 0600): TWINS_ENV_NAME=vps-production, TWINS_BUILD=<tag>, TWINS_ALERT_WEBHOOK_URL=http://127.0.0.1:8099/v1/alert,
#   TWINS_ALERT_WEBHOOK_BEARER=<contents of /opt/twins/secrets/alert_relay_token> (written file-to-file, never printed); the relay is published on loopback only
cp /opt/twins/current/infrastructure/staging/twins-alert-on-failure@.service /etc/systemd/system/
cp /opt/twins/current/infrastructure/vps-hostinger/systemd/twins-{backup,audit-verify}.{service,timer} /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now twins-backup.timer twins-audit-verify.timer
```

### Step 11 [OWNER APPROVAL]: Telegram capture on the VPS

1. Build with `--with-capture`.
2. The owner logs in once, interactively: `docker compose … --profile capture run --rm capture login`. The Mac session is never copied.
3. Set `CAPTURE=on` in `switches.env` and redeploy.

## 4. Rollback

- **Code only:** `bash /opt/twins/current/infrastructure/vps-hostinger/rollback.sh --i-have-owner-approval [--to <sha>]`. It refuses if the database has more migrations than the target release knows.
- **Rollback with a restore [OWNER APPROVAL]** (dedicated). Restore the pre-deploy backup named in `/opt/twins/state/pre-deploy-backups.log`:
  1. Stop the services: `dc stop api worker scheduler ledger-export web capture`.
  2. Recreate the database: `docker exec twins-postgres dropdb -U twins_owner twins && docker exec twins-postgres createdb -U twins_owner twins`.
  3. Recreate the roles: `roles` with `TWINS_ROLES_CREATE_ONLY=1`, plus the NOLOGIN roles.
  4. Stream the backup, decrypted on the owner's machine, which holds the private key:
     ```
     ssh root@<vps> cat /opt/twins/state/backups/local/<file>.dump.age | age -d -i <key> | ssh root@<vps> 'docker exec -i twins-postgres pg_restore -U twins_owner -d twins --exit-on-error'
     ```
     No plaintext lands on any disk.
  5. Run `rollback.sh --to <previous sha>`.
- **Back to the Mac:** stop the VPS services, then run `twins-local.sh up` on the Mac. Its database is as of the R1 freeze, so writes made on the VPS since then are not on the Mac.

## 5. Gaps in `infrastructure/production/` compared with the launcher (fixed in this bundle)

1. **Role scripts.** The production compose says `migrate` applies the role scripts. It does not (`packages/database/src/migrate.ts`). Here a separate `roles` one-shot applies them.
2. **API isolated from the internet.** The API was on internal networks only, so the trader Telegram bot, SMTP and the hub's broker feed refresh could not work. Here the API has an `api_egress` network and still publishes nothing.
3. **Missing processes and API inputs.** The production compose has no Telegram capture or egress proxy and no ledger export. The API also lacked the trader-bot pool (`TWINS_TRADER_BOT_DATABASE_URL`), the capture ingest token, mail settings, the feed and pipeline switches, the disk-guard settings, and the volume shared between the API (feed writer) and the worker (reader).
4. **Alert relay token.** `TWINS_ALERT_RELAY_TOKEN` was an env-file value that defaulted to empty, and the relay exits 2 when it is shorter than 24 characters, so it would restart forever. The relay's status file path (`/status`) was also not writable on a read-only root. Here the token is a generated secret file and the status file is written to `/monitor`.
5. **Mail in production mode.** `APP_ENV=production` refuses the mail outbox, but no SMTP settings existed. Here `TWINS_APP_ENV` defaults to `staging`, which is what the live instance runs.
6. **Telegram intake settings.** The production compose sets `TWINS_TELEGRAM_OPTIONS_ONLY=true` and `TWINS_TELEGRAM_ALLOWED_CHAT_IDS`; the live launcher sets neither. To avoid a behaviour change, this bundle follows the live launcher and sets neither. Changing that is an owner decision.
7. **Secret file ownership.** The production comment says `postgres_password` is root-owned. The postgres entrypoint reads it after dropping to uid 70, so here it is owned by uid 70.

## 6. Known gaps and open owner decisions

- **Broker sign-in (Kite) from the VPS.** The callback receiver is loopback-only by design, so it is not configured. Today's feed owner's Kite token is already expired. Re-connecting needs a design decision; this bundle does not change it.
- **Web crawl.** The worker keeps the production compose's isolation (no route out). With `WEB_CRAWL=on` crawls would fail closed. It is off on the live instance.
- **The 0103–0106 migrations** come with any current commit (see Step 0).
- **Not ported:** canary and restore rehearsal. Off-host drills (`offhost-backup.ts drill`) need the private key and stay off the VPS by design.
- **Image digests.** `postgres:17-alpine`, `postgres:{16,17}-bookworm` (backup base) and `caddy` are not digest-pinned here. Pin them on the VPS after the first pull.
- **Shellcheck** has not been run (not installed on the authoring Mac). `bash -n`, `dash -n` and a functional test of `entry.sh` and `roles.sh` were run.

## 7. Market data, news and groups on the VPS (owner decisions, 3 Dec 2026)

**Kite market data (`OWNER_FEED_SCHEDULE=on`).** All prices come from the feed owner's own Kite Connect app (`TWINS_MARKET_FEED_OWNER`); traders' Kite connections are read-only views of their own accounts. Zerodha expires every access token at 06:00 IST ("regulatory requirement", kite.trade/docs/connect/v3/user/) and gives individual apps no refresh token, so the owner signs in once each trading morning; automating that sign-in (storing the Zerodha password or TOTP) is not done.
1. Once, in the Kite developer console: set the app's redirect URL to `https://twins.theja.tech/provider-return`.
2. `switches.env`: `OWNER_FEED_SCHEDULE=on` (needs `FEED_OWNER`); redeploy.
3. Each trading day from 08:45 IST, if no usable Kite connection exists, ONE Telegram reminder carries `https://twins.theja.tech/integrations`; the owner signs in on Zerodha's page. The schedule then proves the new token with the connection's own read-only test and refreshes prices (every `TWINS_OWNER_FEED_SCHEDULE_MINUTES`, default 5) and option data (`TWINS_OWNER_FEED_OPTION_MINUTES`, default 5) from 09:10 to 15:35 IST, using exactly the Hub buttons' code (`apps/api/src/integrations/ownerFeedRun.ts`). Weekends and `TWINS_KITE_HOLIDAYS` are skipped; failures back off; an expired token stops refreshes until a later verified sign-in.

**RSS news (`NEWS_FEED_SCHEDULE=on`, `NEWS_FEED_SCHEDULE_OWNERS=<admin user id>`).** The API collects each ENABLED news-feed connection with an APPROVED licence. Only Fed, NSE, BSE and generic feeds can be approved; RBI (ACCESS_DENIED), SEBI (PERMISSION_REQUIRED) and PIB (BLOCKED_BY_ROBOTS) stay blocked by the source access register until written permission. Per source in the Hub: Test → licence request (NSE: an `nsearchives.nseindia.com/content/RSS/...` feed URL with declared dates, +05:30) → approve in News Source Approvals after reading the publisher's terms → Enable.

**Telegram groups (T2: "whatever the admin selects").** The capture client accepts a registry entry that is a broadcast channel OR a group (Telegram supergroup) the owner is a member of; basic groups and protected-content chats stay refused. No sender id or name is stored; Telegram content never reaches AI (compliance gate).

## 8. FRED world data (owner decision, 7 Dec 2026: "Yes, add FRED")

**What it is.** The `providers` service (`twins-providers`, always started by `deploy.sh`) runs `scripts/ops/provider-exporter.ts loop --every-min 60 calendar macro`. Once an hour it writes two files into the named volume `twins_providers` (`/var/lib/twins-providers`):
- `economic-calendar.json`: US release dates from FRED (CPI, jobs report, GDP, PPI, retail sales, PCE, JOLTS) plus the fixed FOMC decision days. **Needs the FRED key**; without it the run logs `provider.skipped` with `key_missing`.
- `macro-context.json`: NIFTY / BANKNIFTY / SENSEX level, previous close, today's open and the recent daily closes, all from the owner feed (`twins_feed`, read-only; the daily close is the last 15-minute bar of each IST day), plus the S&P 500, NASDAQ, DOW, NIKKEI 225 and USD/INR (`DEXINUS`) daily moves from FRED, and the release dates. Without a key it holds the Indian indices only. If the owner feed is stale (no Kite sign-in that morning, a weekend), **nothing is written** (`no_fresh_index`) and the previous file ages out. The FRED-only part is not published on its own, because the macro agent cannot use a context without an index level.

The container has no database, no Redis and no broker credential, and it is on no other container's network. Its only network is `twins_providers_egress`, a plain outbound bridge like `api_egress`, and the code only allows requests to `api.stlouisfed.org`. The worker and the API mount the volume read-only.

**Who reads it.**
- `TWINS_AGENT_ECONOMIC_CALENDAR=reload:/var/lib/twins-providers/economic-calendar.json` is always rendered, for the worker and the API. It feeds the API's event history and the worker's reduce-only *shadow* only. The Market Calendar agent stays UNAVAILABLE and advisory on the VPS, because no holiday calendar is configured.
- `TWINS_AGENT_MACRO_PROVIDER=reload:/var/lib/twins-providers/macro-context.json` is rendered for the worker **only with `MACRO_AGENT_DATA=on`** in `switches.env` (default `off`). **This changes research behaviour.** Under D18 a configured macro source makes the Macro / Global agent REQUIRED again, so it is no longer advisory. Its unchanged thresholds then apply, including BLOCKING on a CRITICAL release such as an FOMC day. A missing or stale macro file (no Kite sign-in, a weekend, Monday before the first refresh) leaves that agent UNAVAILABLE, and research is then INCOMPLETE. Turn it on only as an explicit owner decision.
- `reload:` sources are re-read whenever the file is replaced. A missing, invalid or stale file makes the agent UNAVAILABLE. It is never a pass and it never stops the worker. `file:` sources still behave as before: they are read once, and a bad file stops start-up.

**1. Get a free key (owner).** Sign up for a free account at https://fredaccount.stlouisfed.org, then open https://fredaccount.stlouisfed.org/apikeys and request an API key. The key is 32 letters and digits. Never paste it into a chat, an e-mail or a command line.

**2. Install it on the VPS without showing it.** From the Mac (a hidden prompt; the value never reaches an argument, the shell history or a log):
```
ssh -t root@<vps> 'bash /opt/twins/current/infrastructure/vps-hostinger/set-secret.sh fred_api_key'
```
or, equivalently, by hand:
```
ssh -t root@<vps> 'umask 077; read -rs -p "FRED API key: " k; echo; printf %s "$k" > /opt/twins/secrets/.fred.tmp && chown 1000:1000 /opt/twins/secrets/.fred.tmp && chmod 0400 /opt/twins/secrets/.fred.tmp && mv -f /opt/twins/secrets/.fred.tmp /opt/twins/secrets/fred_api_key'
```
`set-secret.sh` accepts only `fred_api_key` and the optional mail and alert settings (`smtp_host`, `smtp_port`, `smtp_user`, `smtp_password`, `smtp_security`, `mail_from`, `mail_from_name`, `alert_email_to`). It checks the value's shape and writes the file as 0400, owner 1000:1000, with an atomic move. It prints only the name and the length. An empty answer writes an empty file, which means "not configured". `preflight.sh` requires the file to exist, so on a VPS that was installed before 7 Dec 2026, run the command once before the next deploy, even with an empty answer.

**3. Restart only that container.** Run `docker restart twins-providers`. Its first pass runs at once. Check the outcome with `docker logs --tail 20 twins-providers`. It prints fixed codes and counts only: `provider.published` with `file`, `count` and `bytes`, or `provider.skipped` / `provider.failed` with a `reason`. To see when the files were last written: `docker exec twins-providers ls -l /var/lib/twins-providers`.

**4. (Optional, owner decision) wire the macro context into the agents.** Set `MACRO_AGENT_DATA=on` in `/opt/twins/config/switches.env`, then redeploy (`deploy.sh`, which re-renders `generated/worker.env` and recreates the worker). `off` plus a redeploy undoes it.
