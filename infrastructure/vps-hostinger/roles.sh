#!/bin/sh
# TWINS VPS, compose service `roles` (one-shot, after every migration; deploy.sh runs it). Runs INSIDE a postgres client image as uid 1000, connected as twins_owner
# (PGHOST/PGUSER/PGDATABASE from compose; the password from the secret file into PGPASSWORD, never an argument).
# Does exactly what the launcher does (tools/local-persistent/twins-local.sh pg_up + apply_role_scripts):
#   1. each runtime role (app auth platform system trader_bot feed_schedule): created if missing, then LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS + its password
#      (sent on psql's STANDARD INPUT; the value is checked to be hex so it can never break out of the quoted literal);
#   2. the repository's least-privilege role scripts (infrastructure/staging/*.sql, mounted read-only at /opt/twins/role-sql) in the launcher's order.
# Prints role names only. Never run with `sh -x`.
set -eu
case "$-" in *x*) echo "roles: refusing to run under xtrace" >&2; exit 78;; esac
S=/opt/twins/role-sql
[ -s /run/secrets/pg_owner_password ] || { echo "roles: secret pg_owner_password missing" >&2; exit 78; }
PGPASSWORD="$(cat /run/secrets/pg_owner_password)"; export PGPASSWORD
q() { psql -v ON_ERROR_STOP=1 -q -X "$@"; }

n=0; until pg_isready -q; do n=$((n + 1)); [ "$n" -lt 60 ] || { echo "roles: database not ready" >&2; exit 1; }; sleep 2; done

for r in app auth platform system trader_bot feed_schedule; do
  f="/run/secrets/pg_${r}_password"
  [ -s "$f" ] || { echo "roles: secret pg_${r}_password missing" >&2; exit 78; }
  pw="$(cat "$f")"
  case "$pw" in *[!0-9a-f]*|'') echo "roles: the password of twins_$r is not lower-case hex (as the launcher generates); refusing" >&2; exit 78;; esac
  printf "do \$\$ begin if not exists (select 1 from pg_roles where rolname = 'twins_%s') then create role twins_%s login; end if; end \$\$;\nalter role twins_%s login nosuperuser nocreatedb nocreaterole noreplication nobypassrls password '%s';\n" "$r" "$r" "$r" "$pw" | q -f -
  pw=""
  echo "roles: twins_$r ready"
done
# Cut-over (runbook): the roles must exist BEFORE a dump is restored (its GRANTs and policies name them), the role scripts only AFTER (they walk the restored tables).
if [ "${TWINS_ROLES_CREATE_ONLY:-}" = 1 ]; then echo "roles: create-only (role scripts not applied)"; exit 0; fi

q -v app_role=twins_app -f "$S/app-role.sql" >/dev/null
q -v app_role=twins_system -f "$S/app-role.sql" >/dev/null
q -v system_role=twins_system -f "$S/system-role.sql" >/dev/null
q -v auth_role=twins_auth -f "$S/auth-role.sql" >/dev/null
q -v platform_role=twins_platform -f "$S/platform-role.sql" >/dev/null
if [ -f "$S/trader-bot-role.sql" ]; then q -v app_role=twins_trader_bot -f "$S/app-role.sql" >/dev/null; q -v trader_bot_role=twins_trader_bot -f "$S/trader-bot-role.sql" >/dev/null; fi
# migration 0108: the API schedules' role and its allow-list (roles.env, rendered from switches.env: user ids only, checked here as the script checks them again)
OWNER_FEED_USERS="${TWINS_SCHEDULE_OWNER_FEED_USERS:-}"; NEWS_FEED_USERS="${TWINS_SCHEDULE_NEWS_FEED_USERS:-}"
case "$OWNER_FEED_USERS$NEWS_FEED_USERS" in *[!0-9a-f,-]*) echo "roles: the schedule allow-list holds something other than user ids; refusing" >&2; exit 78;; esac
if [ -f "$S/feed-schedule-role.sql" ]; then q -v app_role=twins_feed_schedule -f "$S/app-role.sql" >/dev/null; q -v feed_schedule_role=twins_feed_schedule -v owner_feed_users="$OWNER_FEED_USERS" -v news_feed_users="$NEWS_FEED_USERS" -f "$S/feed-schedule-role.sql" >/dev/null; fi
[ ! -f "$S/readiness-role.sql" ] || q -v app_role=twins_app -f "$S/readiness-role.sql" >/dev/null
echo "roles: role scripts applied (app, system, auth, platform, trader_bot, feed_schedule, readiness)"
