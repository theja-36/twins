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

1. **R1 (Mac): freeze.** Run `bash tools/local-persistent/twins-local.sh down`, then `docker start twins-pg-local`, then `twins-local.sh backup`, then `docker stop twins-pg-local`.
   - The Mac instance stays DOWN from here. Do not run both instances: two trader bots polling one bot token conflict, two schedulers run twice, and the paper books diverge.
   - List the live roles: `docker exec twins-pg-local psql -U twins_owner -d twins_local -Atc "select rolname from pg_roles where rolname like 'twins\_%' order by 1"` (run before the stop).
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
   - The deploy migrates any pending migrations (0103–0106 if the commit has them), applies the role scripts, starts the services and checks health. A healthy result means the API reports `tradingMode=paper` and `liveTradingEnabled=false`, the web page answers on `127.0.0.1:3180/login`, and nothing is on `0.0.0.0`.
5. **R5: verify.**
   - `docker compose … --profile ops run --rm ops node --import tsx scripts/ops/local-persistent/verify-db.ts`
   - `… run --rm ops node --import tsx scripts/ops/local-persistent/vault-check.ts twins` (stored credentials open with the copied key ring)
   - `bash …/audit-verify-vps.sh`
6. **R6: trial over an SSH tunnel** (until DNS and Caddy exist). The trial settings in `twins.env.example` are on by default: `ssh -L 3180:127.0.0.1:3180 root@<vps>`, then sign in at http://localhost:3180.

### Step 7 [OWNER APPROVAL]: DNS record

Add an A (and AAAA, if used) record for the chosen host name to the VPS IP. The bundle assumes no domain.

### Step 8 [OWNER APPROVAL]: Caddy site block, then reload `hos-caddy`

1. Append `Caddyfile.twins-site.proposed`, with `TWINS_HOSTNAME` replaced, to `/opt/hermes-os/caddy/Caddyfile`. The file explains the backup, validate and reload commands.
2. If the hermes Caddyfile has `admin off`, `caddy reload` cannot work, and a `docker restart hos-caddy` is needed instead. That interrupts hermes' site briefly and needs its own yes.
3. Then set `TWINS_PUBLIC_ORIGIN=https://<host>`, `TWINS_COOKIE_MODE=host` and `TWINS_ALLOW_INSECURE_COOKIES=false`.
4. Redeploy **[OWNER APPROVAL]**.

### Step 9: firewall

**Unchanged.** Nothing new is opened: TWINS publishes only on 127.0.0.1, and `hos-caddy` already serves 80/443.

### Step 10 [OWNER APPROVAL]: timers (persistent host configuration)

```
install -m 0750 /opt/twins/current/infrastructure/staging/twins-alert.sh /usr/local/sbin/twins-alert.sh      # alert hook; destination in /etc/twins-alerts/alert.env (0600)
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
