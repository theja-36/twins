# TWINS staging packaging (local, prepared only)

Nothing here has been built, pulled, started, deployed or scheduled. `LIVE_TRADING=false` is a literal in the compose file.

## Contents
| File | Purpose |
|---|---|
| `Dockerfile` | One image for api / worker / scheduler / migrate (run through `tsx`; see header for why `node dist` does not work) |
| `docker-compose.staging.yml` | Separate project `twins-staging`: PostgreSQL 16, Redis 7, api, worker, scheduler (profile), migrate (profile) |
| `staging.env.example` | Placeholders only |
| `backup-postgres.sh`, `restore-check-postgres.sh` | Prepared, unscheduled, require `--yes` |
| `../../.dockerignore` | Keeps `.git`, `data/`, `docs/`, env files, tests out of the build context |

## Design facts
- **Isolation:** own project name, own named volumes (`twins_pgdata`, `twins_redisdata`), own PostgreSQL and Redis. `twins_data` is an `internal` network (no internet, no other stacks). Only the API also joins `twins_edge`, solely so Docker can publish `127.0.0.1:${TWINS_API_HOST_PORT:-4110}`. No database/Redis ports are published. Port 4110 was free in the 2026-10-21 listener inventory; re-check before use.
- **Versions:** PostgreSQL 16 / Redis 7 = what CI (`.github/workflows/ci.yml`) and `infrastructure/docker/docker-compose.test.yml` test against. Node 22 (CI matrix 20 and 22). Tags are not digest-pinned.
- **Providers off:** no market/news/macro/broker/AI keys, no `TELEGRAM_BOT_TOKEN`, no webhook registration, `TWINS_OPTIONS_*` unset (no contract master). The worker is on the internal network only, so it cannot reach the internet. The scheduler is a profile that is OFF by default and has `MARKET_WATCHLIST` forced empty (unset would default to a Yahoo watchlist).
- **Migrations:** a one-shot `migrate` service in a profile; never run on `up`. Run only deliberately, after a backup: `docker compose -f infrastructure/staging/docker-compose.staging.yml --env-file infrastructure/staging/staging.env --profile migrate run --rm migrate`. Note: the application services do NOT check the schema version at startup, so starting them before migrating gives runtime errors, not a clear refusal (gap).
- **Limits (assumptions, not measured):** postgres 768 MB/1 CPU, redis 192 MB/0.5, api 384 MB/0.75, worker 512 MB/1, migrate 384 MB/0.5 (transient), scheduler 192 MB/0.25 (off). Default stack caps at about 1.9 GB RAM; typical use is expected well below. Logs: json-file 10 MB x 3 per container. `stop_grace_period` 30 s (60 s for PostgreSQL, SIGINT fast shutdown). Containers run read-only, `cap_drop: ALL`, `no-new-privileges`, non-root user for the app image.
- **Health checks:** postgres (`pg_isready`), redis (`PING` with auth), api (`GET /health`). The worker and scheduler have no HTTP surface and therefore no health check (gap).

## Validation performed locally (no pull, no start, no network)
`docker compose -f infrastructure/staging/docker-compose.staging.yml --env-file infrastructure/staging/staging.env.example config -q` succeeds; omitting a required secret variable makes it fail. The Dockerfile has NOT been built (a build needs the registry and npm).

## Backup and restore (prepared, not scheduled, not executed)
- `bash infrastructure/staging/backup-postgres.sh --yes [dir]` writes a custom-format dump plus `.sha256` into a mode-700 directory.
- `bash infrastructure/staging/restore-check-postgres.sh --yes <dump>` restores into the scratch database `twins_restore_check` only (never the live database) and reports table and migration counts.
- **A backup on the same server is not off-site protection.** Server or disk loss destroys the database and its copy together. No off-site destination exists or is chosen. A restore test has never been run.
- Redis holds queue transport only; it is not backed up.

## Required approvals before any use (none granted)
1. Build the image (registry + npm access) and pin base image digests.
2. Create `staging.env` on the server with new random secrets (never in Git).
3. Start PostgreSQL/Redis, then the explicit one-shot migration.
4. Start api/worker; decide whether and how the loopback API is exposed (Traefik route, domain, DNS).
5. Backup schedule, off-site destination, and a first restore drill.
6. Any provider, Telegram registration, scheduler watchlist or contract-master snapshot.

## Open questions (unresolved)
- **Non-root access:** the `hostinger-agentops` SSH alias was refused (publickey) on 2026-10-21; only the root alias worked. Future actions must not silently fall back to root; a working non-root deploy user (docker group) is needed or root use must be explicitly approved per task.
- **Ollama exposure:** the host inventory showed a listener on `*:11434`. Whether it is reachable from the internet (UFW default policy was not displayed, and `DOCKER-USER` rules do not cover host services) is unverified and should be checked before relying on host firewall assumptions.

## Telegram intake guards (prepared, not deployed)
`TWINS_TELEGRAM_ALLOWED_CHAT_IDS` (empty = approve no chat) and `TWINS_TELEGRAM_OPTIONS_ONLY` (literal `true`) are passed to the API and the worker only. The approved numeric test-chat id is added to `staging.env` later, under separate approval. The `api` build context is `../../src` (host layout `/opt/twins-staging/{infrastructure/staging,src}`); app images are selected by `TWINS_IMAGE_TAG` (default `local`). See `docs/implementation/staging/TELEGRAM_INTAKE_DEPLOYMENT_PLAN.md`.

## Risk-control hardening (migration 0047): apply order

Order matters; each step is safe to stop after.
1. Run the migrations as the owner (`migrate`). 0047 adds the writer role, the owner allowlist, the guard trigger and the door `twins_set_user_halt`. The guard already allows the exact row the current planning cycle writes, so a running worker keeps working.
2. Deploy the application image that calls the door (`recordUserHalt`), then re-run `app-role.sql` as the owner: it removes the runtime INSERT on `risk_control_events` and grants EXECUTE on the door. Re-running it before the new image is live would stop the old worker writing halts.
3. The API, worker and scheduler refuse to start (exit 82) outside `APP_ENV=development` unless the role matches this design, including the risk-control checks; the channel-news job refuses with exit 82 too.
4. Platform-wide controls and CLEARs are written only with the owner CLI: `risk-control controls list|set|clear` (compose service `risk-control`, profile `ops`, owner credential). It needs a login role on `twins_control_privileged_roles`; nothing but a new migration removes a role from that list.
5. F5 is closed by migration 0049 (see "Authenticated user binding" below): the database binds the acting user from a session token or the system door.

## SECURITY DEFINER EXECUTE hardening (migration 0048)

0048 revokes PUBLIC EXECUTE on the user-management, decision-door, account-lister and audit-chain trigger functions, and re-grants the application doors to `twins_app` when that role exists. Re-run `app-role.sql` after migrating as usual (it also grants `twins_paper_set_switch`, `twins_record_risk_approval` and `twins_set_user_halt`, which 0048 does not). The approval bot is unaffected. `scripts/ops/audit-definer-functions.sql` (read-only) lists every definer function with its owner, search_path and grantees.

## R2 closure: the API's three database roles (migrations 0060-0062)

The API now opens three pools. Each is a separate least-privilege LOGIN role; all are NOSUPERUSER / NOBYPASSRLS and members of no role.

| Role | Script | Pool / variable | Holds | Never holds |
|---|---|---|---|---|
| `twins_app` | `app-role.sql` | `DATABASE_URL` | every trader and admin session route | `users.password_hash`, the credential doors, `user_sessions`, `auth_login_failures`, the legacy operator book, `backtests` |
| `twins_auth` | `auth-role.sql` | `TWINS_AUTH_DATABASE_URL` | sign-in, sessions, password change, user creation, role/active doors, the three credential doors (0060) | the hash column directly, the operator book, any row-level-secured table |
| `twins_platform` | `platform-role.sql` | `TWINS_PLATFORM_DATABASE_URL` | the shared-service-key / admin-key routes: read the legacy operator book, create approval cards, the approval and paper-switch doors, audit rows | any user-owned or row-level-secured table, sessions, credentials, identity binding |

One-time and after every migration (as the database owner): `CREATE ROLE twins_auth LOGIN; CREATE ROLE twins_platform LOGIN;`, set their passwords with `\password` (never on a command line), then
`psql -v auth_role=twins_auth -f auth-role.sql` and `psql -v platform_role=twins_platform -f platform-role.sql` (in addition to the app and system scripts below, in the same order as before:
`app-role.sql` for `twins_app` and `twins_system`, then `system-role.sql` for `twins_system`). Put the passwords in `TWINS_AUTH_DB_PASSWORD` / `TWINS_PLATFORM_DB_PASSWORD`.
Outside development the API refuses to start (exit 82, `api.role_boundary.refused`) if either pool is missing or if any role crosses its boundary (`packages/audit-chain/src/roleBoundaries.ts`).

Phase C SE-13 (migration 0106): a fourth, OPTIONAL pool `twins_trader_bot` (`app-role.sql` for that role, then `psql -v trader_bot_role=twins_trader_bot -f trader-bot-role.sql`; variable
`TWINS_TRADER_BOT_DATABASE_URL`) runs ONLY the trader Telegram bot loop. It is the only role holding the Telegram-link binding door, the link list and the bot credential door (`app-role.sql` revokes
them from every other role), and it cannot bind a session, name a user or read stored credentials. Without the variable the API starts and the bot stays OFF (outside development); when it is set,
the role must hold exactly that boundary or the API refuses to start (exit 82). The staging compose does not set it yet, so the bot is off there until it is added.

## Authenticated user binding (migration 0049, closes F5)

Policies and doors read `twins_bound_user_id()`, never a setting. Two runtime database roles are required:

| Role | Used by | Door it holds |
|---|---|---|
| `twins_app` | api, channel-news-writer | `twins_bind_session(token)` (api) - binds only the owner of a live session token |
| `twins_system` | worker, scheduler | `twins_bind_system_user(uid)` - binds a named EXISTING user for background cycles (existence only, not activity: a deactivated user must still be reachable for wind-down such as closing paper positions) |

One-time and after every migration (as the database owner): `CREATE ROLE twins_system LOGIN;` then set its password (`\password twins_system`, never on a command line), then
`psql -v app_role=twins_app -f app-role.sql`, `psql -v app_role=twins_system -f app-role.sql`, `psql -v system_role=twins_system -f system-role.sql`.
Put the password in `TWINS_SYSTEM_DB_PASSWORD` (distinct from `TWINS_APP_DB_PASSWORD`). The API, worker and scheduler refuse to start (exit 82) if their role holds the wrong door. Until the roles are applied, background cycles fail closed. Residual limitations: ADR-015 Amendment 2. Neither migration 0049 nor any role script creates `twins_system` (or `twins_app`): the role is created explicitly and the password set by a person; the full ordered procedure, stop list, checks and rollback are in `docs/twins/F5_STAGING_RUNBOOK.md`. The stored `COMMENT ON FUNCTION` text of `twins_bind_system_user` ("named active user") is inaccurate; the committed migration is not edited, and this README, ADR-015 Amendment 2 and the runbook are the authority.
