# F5 staging deployment runbook (migrations 0047-0049, commit `ef028ec`)

Status: **prepared, not executed.** Nothing here has been run against staging or production. Every command carries a status:
**[V]** verified against the committed files or by a read-only local check; **[D]** derived from standard tool behaviour or from a precedent in this repository, not run in this environment (rehearse it, section 7); **[U]** cannot be verified from the repository (host state).

Authority: `infrastructure/staging/docker-compose.staging.yml`, `infrastructure/staging/{app-role,system-role,approval-bot-role}.sql`, `packages/database/drizzle/00{47,48,49}_*.sql`, `scripts/ci/verify-migrations.mjs`, `docs/twins/STAGING_DEPLOY_PLAN.md`.

## 0. What changes, and why there is no rolling deploy

* One `migrate` run applies every migration not yet recorded. The committed journal has **50 entries (idx 0-49)**, 50 `.sql` files and 50 snapshots; `verify-migrations.mjs` derives its expected count from the journal in the image **[V]**. So the expected count after migrating is **50 only when the image is built from `ef028ec`**, whatever staging's current level is (unknown, see blocker B1).
* After 0049, row-level security and the definer doors read the database-bound identity (`twins_bound_user_id()`), not `twins.user_id`. An **old** image against the new schema sees no private rows and its private writes fail; a **new** image against the old schema fails on missing doors. Stop every PostgreSQL client, migrate, then start new images only.
* Worker and scheduler move to a **separate database role, `twins_system`**, with its own password (`TWINS_SYSTEM_DB_PASSWORD`). The API keeps `twins_app`. The approval bot keeps `twins_bot` (bot image must be the new one, section 5).

## 1. Every process that can read or write PostgreSQL

From the compose file (`DATABASE_URL` per service) and the host files in `infrastructure/staging/` **[V]** unless noted.

| Process | How it reaches PostgreSQL | Role | Action for the migration window |
|---|---|---|---|
| `postgres` | is the database | - | **keep running** |
| `redis`, `alert-relay` | none (alert-relay has no database setting) | - | keep running (alerts must still flow) |
| `api` | `DATABASE_URL` | `twins_app` | **stop** |
| `worker` | `DATABASE_URL` | `twins_system` (new compose) | **stop** |
| `scheduler` (profile `scheduler`) | `DATABASE_URL` | `twins_system` | **stop if running** |
| `channel-news-writer` (profile `news`, `restart: unless-stopped`) | `DATABASE_URL` | `twins_app` | **stop if running** |
| `approval-bot` (profile `bot`) | `TWINS_BOT_DATABASE_URL` in host-only `bot.env` | `twins_bot` | **stop if running**; update its image (section 5) |
| `capture` (profile `capture`, `restart: unless-stopped`) | **no direct database**; POSTs to the API at `http://twins-staging-api-1:4000/internal/ingest/telegram-user`, depends on `api` healthy | - | **stop** (otherwise it POSTs at a dead API and its gap alert fires) |
| `kite-login`, `kite-ticker`, `provider-exporter` | none: no `DATABASE_URL` in their definitions; compose comments say "no database". Their `env_file`s are host files **[U]** | - | no action; confirm their env files hold no database URL |
| one-shot ops: `migrate`, `safety-control`, `risk-control`, `audit-verify`, `outbox-deadletter` (profiles `migrate`/`ops`) | `environment: *app-env` = **owner** credential | `POSTGRES_USER` (owner) | run only the deliberate `migrate`; run no other during the window |
| host: `twins-audit-verify.service` | `docker compose ... --profile ops run --rm -T audit-verify` (owner) | owner | **pause its timer** (it would fail mid-migration and alert) |
| host: `twins-capture-gap-check.sh` | `docker exec <pg container> psql ... telegram_intake_outbox` (owner) | owner | **pause its timer** |
| host: `twins-backup.sh`, `backup-postgres.sh`, `twins-backup-verify.sh`, `restore-check-postgres.sh`, `offhost-backup.ts backup|verify|drill` | `pg_dump` / `pg_restore` | owner | **pause their timers** after the pre-migration backup is taken and checked |

Which host timers are actually installed and enabled on staging is host state: **[U]** (blocker B2). The unit files exist in the repository: `twins-audit-verify`, `twins-capture-gap-check`, `twins-backup`, `twins-backup-verify`, `twins-offhost-backup`, `twins-offhost-verify`, `twins-offhost-drill`.

**Prove the stop is complete before migrating** (owner session, section 4): no connection from any application role and none from outside this session:
```sql
select usename, application_name, state, count(*) from pg_stat_activity
 where datname = current_database() and pid <> pg_backend_pid() and backend_type = 'client backend' group by 1, 2, 3;
```
Expected: no rows. (A stale `idle` connection means a service is still running.) **[D]**

## 2. Environment variables

In `infrastructure/staging/staging.env` (placeholders in `staging.env.example`) **[V]**:
`POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` (owner), `TWINS_APP_DB_PASSWORD` (existing), **`TWINS_SYSTEM_DB_PASSWORD` (new, required)**, `TWINS_IMAGE_TAG` (and `TWINS_BOT_IMAGE_TAG` / `TWINS_CAPTURE_IMAGE_TAG` if used). The bot keeps `TWINS_BOT_DATABASE_URL` in `bot.env`.

* **Add `TWINS_SYSTEM_DB_PASSWORD` to `staging.env` BEFORE the new compose file is put in place.** Compose interpolates `${TWINS_SYSTEM_DB_PASSWORD:?...}` for the whole file: with the variable missing, `config`, `--profile migrate`, `stop`, and every systemd unit that calls compose (the audit-verify unit) fail with `required variable TWINS_SYSTEM_DB_PASSWORD is missing a value`. Verified locally with a read-only `docker compose config` run against a copy of the example env with the line removed **[V]**.
* The password is embedded in a URL (`postgresql://twins_system:${TWINS_SYSTEM_DB_PASSWORD}@...`). Use URL-safe characters only (letters, digits, `-`, `_`); no `@ : / ? # %`. **[V]** from the compose definition.
* It must differ from `TWINS_APP_DB_PASSWORD` and `POSTGRES_PASSWORD` and must not be a `CHANGE_ME...` placeholder. Check without printing values **[D]**:
  ```sh
  f=infrastructure/staging/staging.env
  a=$(grep '^TWINS_APP_DB_PASSWORD=' $f | cut -d= -f2-); s=$(grep '^TWINS_SYSTEM_DB_PASSWORD=' $f | cut -d= -f2-)
  [ -n "$s" ] && [ "$a" != "$s" ] && ! grep -q 'CHANGE_ME' $f && echo "distinct, no placeholders"
  ```
* `APP_ENV=staging` (literal in the compose anchor) is what makes the startup guards run; they are skipped only for `APP_ENV=development` **[V]**.

## 3. Pre-deployment checks (stop at the first failure)

1. Staging's current migration level: `select count(*) from drizzle.__drizzle_migrations;` (record it). **[D]**
2. The migrating role is a superuser or has CREATEROLE (0047 requires it; the bootstrap `POSTGRES_USER` is a superuser): `select rolsuper, rolcreaterole from pg_roles where rolname = current_user;` **[D]**
3. `twins_control_writer` (created by 0047) must have no members other than the migrator, otherwise 0047 refuses **[V]**: `select m.rolname from pg_auth_members am join pg_roles m on m.oid = am.member where am.roleid = 'twins_control_writer'::regrole;` (errors harmlessly if the role does not exist yet.)
4. Fresh backup taken and its checksum verified (`twins-backup` or `bash infrastructure/staging/backup-postgres.sh --yes`, then the checksum step in the earlier plan). A same-server backup is not off-site protection (README). Prefer an off-host backup too **[V** README**]**.
5. `TWINS_SYSTEM_DB_PASSWORD` present and distinct (section 2).
6. `docker compose -f infrastructure/staging/docker-compose.staging.yml --env-file infrastructure/staging/staging.env config -q` exits 0. Run against the **example** env it exits 0 locally **[V]**; against the real `staging.env` **[U]**.
7. Images built from `ef028ec`: api/worker/scheduler/migrate/risk-control (`TWINS_IMAGE_TAG`), the approval-bot image (`TWINS_BOT_IMAGE_TAG`), and the capture image if rebuilt. Copy `staging.env` and the compose file to timestamped backups (mode 0600).
8. Scratch rehearsal completed and signed off (section 7).
9. Maintenance window agreed: API, worker and capture are down for the duration (no rolling deploy).

## 4. Role creation: explicit, idempotent, never overwriting a credential

**Facts [V]:** migration 0049 does **not** create any role. It only grants, *if the role already exists*: `twins_bind_session` to `twins_app`, `twins_bind_system_user` to `twins_system`. `app-role.sql` starts with `ALTER ROLE :"app_role" ...` and `system-role.sql` with `GRANT ... TO :"system_role"`: both **fail** if the role does not exist, and neither ever sets a password. So role creation and the password are separate, manual, deliberate steps. (Roles are cluster-wide, which matters for rehearsal: section 7.)

Open an owner `psql` session in the PostgreSQL container **[D]**: precedent for the `sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" ...'` form is `infrastructure/staging/twins-capture-gap-check.sh` line 41 **[V]**; `-it` is needed only for the interactive password prompt:
```sh
docker exec -it twins-staging-postgres-1 sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
```
(`twins-staging-postgres-1` is the container name used by the API's `DATABASE_URL` host and by `STAGING_DEPLOYMENT_VERIFICATION.md` **[V]**.)

**Step A, inspect (read-only; prints no password hash):**
```sql
select rolname, rolcanlogin, rolsuper, rolcreaterole, rolcreatedb, rolreplication, rolbypassrls,
       (rolpassword is not null) as has_password, rolconnlimit
  from pg_authid where rolname in ('twins_app','twins_system','twins_bot','twins_control_writer');
select r.rolname as member, g.rolname as member_of from pg_auth_members am
  join pg_roles r on r.oid = am.member join pg_roles g on g.oid = am.roleid where r.rolname in ('twins_app','twins_system','twins_bot');
select count(*) as owned_relations from pg_class where relowner in (select oid from pg_roles where rolname in ('twins_app','twins_system','twins_bot'));
```
Expect: `twins_app` exists with a password (and `twins_bot` if the bot is used). Memberships: none. `owned_relations`: 0.

**Step B, decide by case for `twins_system`:**

| Case seen in Step A | Create? | Password | Notes |
|---|---|---|---|
| **absent** | create it (below) | set it once, interactively (below) and put the same value in `TWINS_SYSTEM_DB_PASSWORD` | the normal fresh case |
| **present, `has_password` = true** | no | **do NOT run `\password`.** Do not overwrite. Obtain the existing value from whoever owns it, put it in `TWINS_SYSTEM_DB_PASSWORD`, and confirm it is not the `twins_app` password. Proof it is correct = the worker starts (login failure is explicit) | needs the credential owner's authorization to reuse it |
| **present, `has_password` = false** | no | needs explicit authorization before setting one (the role pre-existed unexpectedly) | |
| **present with memberships, owned objects or odd attributes** | no | stop and escalate | `app-role.sql` resets attributes (NOSUPERUSER, NOCREATEROLE, NOBYPASSRLS, ...) but not memberships or ownership |

Create only if absent (idempotent, no credential involved) **[D]**:
```sql
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'twins_system') then create role twins_system login; end if;
end $$;
```
Set the password **only** for a role you just created (psql prompts silently; nothing lands in argv, history or the repository; this is the method both script headers prescribe) **[V]**:
```
\password twins_system
```
Then `\q`. The new role has no table privileges until section 5.

## 5. Deployment order

1. **Stop** per section 1: `docker compose -f infrastructure/staging/docker-compose.staging.yml --env-file infrastructure/staging/staging.env stop api worker scheduler channel-news-writer approval-bot capture` **[D]** (service names **[V]**; `stop` on a service that is not running is harmless). Pause the host timers. Run the connection check from section 1.
2. **Backup** is already taken (section 3.4). Put the new compose file, `staging.env` (with `TWINS_SYSTEM_DB_PASSWORD`) and `TWINS_IMAGE_TAG` in place.
3. **Migrate** (copied from the README **[V]**):
   `docker compose -f infrastructure/staging/docker-compose.staging.yml --env-file infrastructure/staging/staging.env --profile migrate run --rm migrate`
   Expect `[database] migrations applied` and exit 0. The migrator prints a CRITICAL alert event and exits 1 on failure (`packages/database/src/migrate.ts`) **[V]**.
4. **Verify structure** (read-only) **[D, static-checked]**:
   `docker compose -f infrastructure/staging/docker-compose.staging.yml --env-file infrastructure/staging/staging.env --profile migrate run --rm -T --entrypoint node migrate /app/scripts/ci/verify-migrations.mjs`
   Checked against the definitions: the image `WORKDIR` is `/app` and the script reads `packages/database/drizzle/meta/_journal.json` by a path relative to the working directory **[V]**; the script needs only `DATABASE_URL` (the migrate service gets the owner URL from `*app-env`) **[V]**; it performs read-only queries and has no CI-only guard **[V]**; `--entrypoint` is a valid `compose run` flag **[V** `run --help`**]**; the image defines no `CMD`/`ENTRYPOINT`, so the override is clean **[V]**. Not executed (the image has never been built here). Expected output starts `[ci] 50 migrations recorded`. It fails if any definer function is PUBLIC-executable, the identity doors are wrongly defined, or a policy still reads `twins.user_id` **[V]**.
5. **Roles** (section 4 done first). Apply as the owner, in this order, each with `ON_ERROR_STOP` **[D]** (psql reads the script from stdin with `-f -`; `-v name=value` interpolation applies to stdin scripts; this exact stdin-with-variables form is not used elsewhere in the repository, rehearse it):
   ```sh
   pg() { docker exec -i twins-staging-postgres-1 sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 "$@" -f -' sh "$@"; }
   pg -v app_role=twins_app    < infrastructure/staging/app-role.sql
   pg -v app_role=twins_system < infrastructure/staging/app-role.sql
   pg -v system_role=twins_system < infrastructure/staging/system-role.sql
   pg -v bot_role=twins_bot    < infrastructure/staging/approval-bot-role.sql     # only if the bot is used
   ```
   Order matters **[V]**: `app-role.sql` for `twins_app` grants the token door and revokes the system door; for `twins_system` it first gives the API-style grants, and `system-role.sql` then grants the system door and revokes the token door.
6. **Verify** (section 6).
7. **Start** new images in this order: `api` (wait for its health check), `worker`, then `scheduler`, `channel-news-writer`, `approval-bot`, `capture` as used. Unpause timers.

## 6. Post-deployment verification (owner session unless stated)

1. `select count(*) from drizzle.__drizzle_migrations;` = **50** **[D]**.
2. Structure script already passed (step 5.4).
3. Door grants: `select has_function_privilege('twins_app','public.twins_bind_session(text)','EXECUTE') a, has_function_privilege('twins_app','public.twins_bind_system_user(uuid)','EXECUTE') b, has_function_privilege('twins_system','public.twins_bind_system_user(uuid)','EXECUTE') c, has_function_privilege('twins_system','public.twins_bind_session(text)','EXECUTE') d;` expect **t, f, t, f** **[D]**.
4. No runtime write on the identity table: `select r.rolname, x.p from pg_roles r cross join (values ('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE')) x(p) where r.rolname in ('twins_app','twins_system','twins_bot') and has_table_privilege(r.rolname,'public.twins_txn_identity',x.p);` expect **no rows** **[D]**.
5. No stale reads of the old setting: `select (select count(*) from pg_policies where schemaname='public' and (qual like '%twins.user_id%' or with_check like '%twins.user_id%')) p, (select count(*) from pg_proc where pronamespace='public'::regnamespace and prosrc like '%twins.user_id%') f;` expect **0 / 0** **[D]**.
6. Definer catalogue audit (read-only, `BEGIN READ ONLY`): `pg < scripts/ops/audit-definer-functions.sql` (the `pg` helper from step 5.5, no `-v`). No `PUBLIC_EXECUTE` and no `TRUSTS_USER_BINDING` flag expected (the latter now signals a regression to the settable setting). This exact form was run against a disposable database earlier in this work **[V]**.
7. Services stay up and healthy: `docker compose ... ps` for `api` (health check `GET /health`), `worker`, others. A restart loop means the startup guard refused (section 8).
8. Functional: sign in through the API and read a private route; a second user sees only their own data; a worker cycle completes without `42501` or `planning.halt_write_failed` in its log **[D]**.
9. `audit-verify` as in the earlier plan's D7: `docker compose ... --profile ops run --rm audit-verify --require-ddl-watch`, and with the anchor file as the hourly unit does **[V** unit file**]**.

## 7. Scratch-restore rehearsal (do this before staging)

**Use a separate PostgreSQL cluster, not a scratch database on the staging cluster.** Roles are cluster-wide: migration 0047 creates `twins_control_writer`, and the steps below create `twins_system`; doing that on the staging cluster would change staging's real role state and the pre-conditions in section 3. Use a throwaway PostgreSQL 16 container of the same pinned image as the compose file, on its own network, with its own throwaway credentials (the staging credentials never leave staging). **[D]**

Checklist (record the result of each line):

* [ ] **R0** Restore the latest verified staging backup into the throwaway cluster (`pg_restore`, same flags as `restore-check-postgres.sh`/`STAGING_DEPLOYMENT_VERIFICATION.md`: `--no-owner`). Record `select count(*) from drizzle.__drizzle_migrations;` (pre-level) and a row-count/chain-head baseline.
* [ ] **R1 Migration replay.** Run the image built from `ef028ec`: `migrate`, pointing `DATABASE_URL` at the throwaway cluster **[U: no repository-documented way; the earlier PB8 rehearsal did this, mechanism not recorded. `docker run --rm --network <throwaway-net> -e DATABASE_URL=<throwaway owner URL> twins-staging:<tag> node --import tsx /app/packages/database/src/migrate.ts` is the equivalent of the compose `migrate` command]**. Expect `migrations applied`, then `verify-migrations.mjs` reports `50 migrations recorded`.
* [ ] **R2 Role grants, both cases.** Case 1: `twins_app` exists, `twins_system` absent: run section 4 and 5.5; check the grant matrix (6.3-6.5). Case 2: repeat on a second restore with `twins_system` **pre-created with a password**: run section 5.5 and prove the stored password hash is **unchanged** (`select md5(rolpassword) from pg_authid where rolname='twins_system'` before and after; safe to print in the throwaway cluster only).
* [ ] **R3 Negative role checks.** Start the API image with the `twins_system` URL: expect exit 82 with `api_can_bind_system`. Start the worker with the `twins_app` URL: expect exit 82 with `system_cannot_bind_system`. Start with a wrong password: explicit authentication failure, no start.
* [ ] **R4 API startup.** API with `twins_app` reaches `GET /health` 200 and does not exit 82.
* [ ] **R5 Worker startup.** Worker with `twins_system` stays up and completes a planning cycle with no `42501`.
* [ ] **R6 Two-user isolation.** Create two synthetic users and one session each in the throwaway cluster (owner SQL; never on staging). Then: A's token reads A's records only; B's token reads B's only; A's token asking for a B resource returns 404; as `twins_app` over SQL, `select set_config('twins.user_id', '<B>', true)` followed by a read of a private table returns no rows; two tokens used in an interleaved sequence on one connection never cross. The automated equivalents are `tests/integration/database/userBinding.test.ts` and `tests/integration/api-contracts/sessionBinding.test.ts`; they refuse any database that is not the CI one (`tests/integration/targetConfig.ts`), so run them in a disposable `twins_ci` database, not against the restored copy.
* [ ] **R7 Audit chain.** `audit-verify` twice (with and without an anchor copy), both PASS.
* [ ] **R8 Rollback restore.** Restore the R0 backup into a second database, swap by `ALTER DATABASE ... RENAME` as in `STAGING_DEPLOY_PLAN.md` section 6.1, re-apply the **old** commit's `app-role.sql` (and bot script), start the **old** images against `twins_app` for all services: counts equal the R0 baseline and the old stack serves a private route.
* [ ] **R9** Dispose of the throwaway cluster and its credentials.

## 8. Fail-closed behaviour to expect

| Situation | Behaviour |
|---|---|
| `twins_system` missing, or its grant not applied | worker/scheduler: one JSON line `audit.role_separation.refused` (problem `system_cannot_bind_system`, or an authentication failure) then **exit 82**; no cycle runs |
| API started with the system role's credential | refuses: `api_can_bind_system`, exit 82 |
| Worker started with the `twins_app` credential | refuses: `system_cannot_bind_system`, exit 82 |
| A door is PUBLIC-executable, or a runtime role can write `twins_txn_identity` | refuses: `public_can_bind` / `can_write:twins_txn_identity`, exit 82 |
| Database unreadable at start | refuses: `check_failed:<code>`, exit 82 |
| API request with no/invalid/expired/revoked token reaching a database-bound path | HTTP 500; nothing is bound; the API role cannot fall back to naming a user |
| Old image against the new schema | private routes return no rows and private writes fail (row-level security finds no bound user) |
| New image against the old schema | doors missing: refusal at start or `42883` at first use |

Services with `restart: unless-stopped` will loop on exit 82; watch `docker compose ps` and logs, not just "started". The guards are skipped only under `APP_ENV=development`.

## 9. Rollback

* Migrations are forward-only; there is no down-migration. Before migrating, rollback is "start the old images".
* After 0049, the old image cannot run against the new schema (section 0). Rollback = database restore: restore the pre-migration backup into a scratch database, check counts, rename-swap (`STAGING_DEPLOY_PLAN.md` section 6.1), re-apply the **old** commit's role scripts, start **old** images with the **old** compose file and `twins_app` for all services (restore your timestamped compose/env copies).
* Cluster-level roles `twins_system` and `twins_control_writer` survive a database restore. Leave them (harmless to the old stack) or remove them deliberately (`drop owned by` then `drop role`); a later redeploy needs `twins_control_writer` to have no members besides the migrator.
* If 0049 fails mid-way it rolls back as one transaction; fix the cause and re-run `migrate`. Role scripts are idempotent; re-run after fixing.

## 10. Known hazards

* The approval-bot self-check was changed so it ignores read access to `twins_txn_identity` (PUBLIC-readable, row-level secured to the caller's own transaction). **An older bot image refuses to start** (`can_access_other_table:twins_txn_identity`) after 0049. Deploy the new bot image or keep the bot stopped.
* `twins_system` is an all-users background identity: keep its credential only in the worker and scheduler environments.
* The stored `COMMENT ON FUNCTION` of `twins_bind_system_user` says "named active user"; the code checks only that the user exists. The migration is committed and not edited; the README, ADR-015 Amendment 2 and this runbook are the authority.

## 11. Blockers (unresolved)

* **B1** Staging's current migration level is unknown (the docs I can see stop near 0029). A multi-migration catch-up is assumed to work; only the rehearsal (section 7) can show it.
* **B2** Host state is unverifiable from the repository: which timers are installed, whether `bot.env` and the kite/provider env files contain database URLs, whether `staging.env` currently has `TWINS_SYSTEM_DB_PASSWORD`.
* **B3** `twins_system` and its password do not exist; creating them needs an authorized person (section 4). No credential is stored or invented here.
* **B4** The stdin-with-variables `psql` form, the `verify-migrations` invocation inside a built image, the container-network `DATABASE_URL` override for the rehearsal, and the real `staging.env` `compose config` are unexecuted ([D]/[U]).
* **B5** A maintenance window and a decision on inbound Telegram capture during downtime are needed.
