#!/usr/bin/env bash
# TWINS persistent local environment (paper trading only). Separate from the disposable demo (tools/local-demo.sh): own containers, own named volumes, own ports, own secrets.
#
#   bash tools/local-persistent/twins-local.sh up              start (first run also creates the database, the roles and the secrets)
#   bash tools/local-persistent/twins-local.sh admin-init      FIRST RUN: create the first administrator (interactive; you type your own password)
#   bash tools/local-persistent/twins-local.sh user-add        an administrator creates a trader or another administrator (interactive)
#   bash tools/local-persistent/twins-local.sh status          what is running, on which addresses, and the state of the database and the vault
#   bash tools/local-persistent/twins-local.sh down            stop the services and the two containers (data stays in the volumes)
#   bash tools/local-persistent/twins-local.sh backup          dump the database to ~/.twins-local/<instance>/backups (mode 600)
#   bash tools/local-persistent/twins-local.sh restore-check <file.dump>   restore into a SCRATCH database and check it (never the live one)
#   bash tools/local-persistent/twins-local.sh rotate-key      add a new vault key and make it active (old credentials stay readable)
#   bash tools/local-persistent/twins-local.sh feed-owner [<user id>|off]   show, set or clear the ONE account whose own broker connection feeds the engines (takes effect at the next `up`)
#   bash tools/local-persistent/twins-local.sh pending-migrations   which repository migrations `up` would apply (reads only)
#   bash tools/local-persistent/twins-local.sh agents [status | on --reason "<why>" | off --reason "<why>"]   the research agents: changes the database's audited control (takes effect at the next `up`)
#   bash tools/local-persistent/twins-local.sh pipeline [status | on --reason "<why>" | off --reason "<why>"]   the PAPER stages after research (off by default; takes effect at the next `up`)
#   bash tools/local-persistent/twins-local.sh scheduler [status | on --reason "<why>" | off --reason "<why>"]   the scheduler, PROVIDER-FREE only: ops alerts, retention, risk housekeeping (off by default; takes effect at the next `up`)
#   bash tools/local-persistent/twins-local.sh web-crawl [status | on --reason "<why>" | off --reason "<why>"]   the web-intelligence crawl worker (off by default; takes effect at the next `up`)
#   bash tools/local-persistent/twins-local.sh ledger-export [status | run | on --reason "<why>" | agent --reason "<why>" | off --reason "<why>"]   evidence ledger -> news file (off by default)
#   bash tools/local-persistent/twins-local.sh telegram-capture [status | setup | build | login | start | stop | logout]   the Telegram capture client (off until you set it up and start it)
#   bash tools/local-persistent/twins-local.sh setup-code      FIRST RUN (web): a one-time code for the /setup page (shown once, 30 minutes, 5 tries); refused once an administrator exists
#   bash tools/local-persistent/twins-local.sh outbox [n]      the last n e-mails the instance "sent" (verification codes, reset links, invitations) when no SMTP server is configured
#   bash tools/local-persistent/twins-local.sh canary          GR-11: the end-to-end canary on a THROWAWAY database (its own tmpfs container, removed afterwards); never the live one. Result in Operations
#   bash tools/local-persistent/twins-local.sh build-backend   pin ONE COMMITTED state of the API, worker, scheduler, migrations and role scripts into ~/.twins-local/backend (refused with uncommitted runtime changes); the next `up` / restart-api runs it
#   bash tools/local-persistent/twins-local.sh verify-db | vault-check | build-frontend | restart-frontend | restart-api | restore-drop
#   bash tools/local-persistent/twins-local.sh pg-tools        the host PostgreSQL client tools: where they are, their versions against the server, and a readiness check (no credential used)
#   bash tools/local-persistent/twins-local.sh disk            free disk space against the host disk guard's thresholds (reads only; the same line `status` prints)
#   bash tools/local-persistent/twins-local.sh supervise-install [--yes] [--at-login] [api worker scheduler frontend backup audit-verify]   launchd supervision (Phase C; prints the plan, installs ONLY with --yes)
#   bash tools/local-persistent/twins-local.sh supervise-uninstall [--yes] [components] | supervise-status      remove supervision (dry run without --yes) | what launchd runs
#   bash tools/local-persistent/twins-local.sh serve api|worker|scheduler|frontend   one service in the foreground (what launchd runs; not for hand use)
#   bash tools/local-persistent/twins-local.sh backup-scheduled | backup-prune [--apply] | offhost-backup   the daily backup run (status, prune, off-host if configured) | retention (keeps all unless TWINS_BACKUP_KEEP_DAYS) | the off-host copy (only if configured, O4)
#   bash tools/local-persistent/twins-local.sh restore-rehearsal [<file.dump>]   the newest backup into a THROWAWAY container: verify-db, row counts, vault check, timing; container removed
#   bash tools/local-persistent/twins-local.sh audit-verify    read-only audit-chain verification; status file for the ops.audit.* alerts
#
# Host disk guard (step 45, docs/twins/STEP45_HOST_DISK_GUARD.md): `up`, `backup`, `build-frontend`, `build-backend` and `restore-check` first print the free disk space. Below the CRITICAL
# threshold (5 GiB or 5% free by default) they REFUSE with exit 3; below WARN (10 GiB or 10%) they warn and go on. For an emergency restore only: TWINS_DISK_GUARD_OVERRIDE=yes.
# Secrets (database passwords, Redis password, service keys, the credential-vault key ring) are generated on this machine and kept ONLY in the macOS
# login Keychain (service "twins-<instance>"). They are never written to the repository, a file, a Docker image, a process argument or this script's
# output: they travel on standard input or in the environment of the process that needs them. Everything listens on 127.0.0.1 only.
# The scheduler is started here ONLY in its provider-free mode and only once switched on (`scheduler on`): its daily market-data job, which would make the worker call an external provider
# (Yahoo Finance), is then disabled (TWINS_SCHEDULER_PROVIDER_JOBS=off, D-4 of the 27 Nov 2026 acceptance audit).
# Never run with `bash -x`: tracing would print secrets.
set -euo pipefail
case "$-" in *x*) echo "refusing to run under xtrace (it would print secrets)" >&2; exit 2;; esac
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"; cd "$ROOT"
die() { echo "twins-local: $*" >&2; exit 1; }

INSTANCE="${TWINS_LOCAL_INSTANCE:-local}"
[[ "$INSTANCE" =~ ^(local|verify[a-z0-9]{0,8})$ ]] || die "instance must be 'local' or 'verify…'"
# The web app of the local instance moved from :3300 to :3180 on 23 Nov 2026 (owner: the redesigned frontend is the primary application). FE_PORT also pins the frontend's origin and
# the API's TWINS_PUBLIC_ORIGIN (e-mail links, the provider return), so sign-in works only from http://localhost:3180. To go back: set FE_PORT=3300 here, then build-frontend and up.
if [ "$INSTANCE" = local ]; then PG_PORT=55470; REDIS_PORT=56470; API_PORT=4100; FE_PORT=3180; FE_OLD_PORT=3300; CB_PORT=8765; else PG_PORT=55471; REDIS_PORT=56471; API_PORT=4101; FE_PORT=3301; CB_PORT=8766; fi
# The ONE address a broker's browser sign-in (Kite, Upstox) returns to: the API's loopback callback receiver. This exact address is what must be saved as the redirect URL in the broker's developer console.
CALLBACK_URL="http://127.0.0.1:$CB_PORT/callback"
STATE="$HOME/.twins-local/$INSTANCE"; LOGS="$STATE/logs"; BACKUPS="$STATE/backups"; FE_BUILD="$HOME/.twins-local/frontend"; BE_BUILD="$HOME/.twins-local/backend"
# R-1 (27 Nov 2026 acceptance audit): the API, worker and scheduler ran from the repository WORKING TREE, so any restart shipped whatever the tree held, committed or not. Once `build-backend` has
# pinned a commit, services, migrations, the role scripts, verify-db and pending-migrations all use that copy; without a copy they use the repository exactly as before.
be_root() { if [ -f "$BE_BUILD/BUILD_INFO" ]; then printf %s "$BE_BUILD"; else printf %s "$ROOT"; fi; }
# GR-10 (Phase 9 step 12): the ONE commit the services run: the pinned build's, or HEAD of a working tree whose runtime code is unchanged. Nothing when the code is not one commit (uncommitted
# changes): backtest runs and the canary then record "not recorded", never a guess.
code_commit() {
  if [ -f "$BE_BUILD/BUILD_INFO" ]; then sed -nE 's/.* from ([0-9a-f]{7,40}) .*/\1/p' "$BE_BUILD/BUILD_INFO" | head -1; return 0; fi
  if [ -z "$(git -C "$ROOT" status --porcelain -- "${BACKEND_PATHS[@]}" 2>/dev/null)" ]; then git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || true; fi
}
BACKEND_PATHS=(apps services packages adapters scripts infrastructure package.json package-lock.json tsconfig.base.json tsconfig.json)   # the launcher itself (tools/) always runs from the repository
PGC="twins-pg-$INSTANCE"; RDC="twins-redis-$INSTANCE"; PGV="twins_${INSTANCE}_pgdata"; RDV="twins_${INSTANCE}_redisdata"
DB="twins_$INSTANCE"; OWNER=twins_owner; KC="twins-$INSTANCE"; SCRATCH="${DB}_restore_check"
TSX="$ROOT/node_modules/.bin/tsx"; MARK="--twins-instance=$INSTANCE"
RUNTIME_ROLES=(app auth platform system trader_bot feed_schedule)   # Phase C SE-13: twins_trader_bot runs the API's trader Telegram bot loop (infrastructure/staging/trader-bot-role.sql); 0108: twins_feed_schedule runs the API's owner-feed and RSS schedules (feed-schedule-role.sql)

# ── host disk guard (step 45; policy host-disk-policy-v1) ───────────────────────────────────────────────────────────────────────────────────────────────
# Twice in 24 hours (30 Nov 2026 21:44 UTC, 1 Dec 2026 07:49 UTC) the host disk filled up: Docker's virtual machine stopped, PostgreSQL and Redis went with it, and nothing had warned anybody.
# The four numbers below are the SAME defaults as packages/shared/src/ops/hostDisk.ts (WARN below 10 GiB or 10% free, CRITICAL below 5 GiB or 5%; either condition is enough; GiB = 2^30 bytes,
# what `df -h` shows). Each can be overridden with the same environment variable the services read; the launcher passes ITS values to the API and the scheduler (disk_env), so the preflight
# here and the ops.host.disk_low alert there always use one set of numbers. Measured: the file system holding ~/.twins-local (state, backups, logs, the frontend and backend copies). On this
# Mac Docker's disk image is on the same volume. A reading that cannot be taken is UNKNOWN, never OK.
DISK_WARN_GB="${TWINS_DISK_WARN_FREE_GB:-10}"; DISK_WARN_PCT="${TWINS_DISK_WARN_FREE_PERCENT:-0}"; DISK_CRIT_GB="${TWINS_DISK_CRITICAL_FREE_GB:-5}"; DISK_CRIT_PCT="${TWINS_DISK_CRITICAL_FREE_PERCENT:-0}"
DISK_OVERRIDE="${TWINS_DISK_GUARD_OVERRIDE:-}"
DISK_GB_RE='^[1-9][0-9]{0,5}$'; DISK_PCT_RE='^(0|[1-9][0-9]?)$'   # no leading zero: the shell would read "010" as octal
[[ "$DISK_WARN_GB" =~ $DISK_GB_RE && "$DISK_CRIT_GB" =~ $DISK_GB_RE ]] && [ "$DISK_WARN_GB" -le 100000 ] && [ "$DISK_CRIT_GB" -le "$DISK_WARN_GB" ] \
  || die "TWINS_DISK_WARN_FREE_GB and TWINS_DISK_CRITICAL_FREE_GB must be whole numbers from 1 to 100000 (no leading zero), the critical one not above the warning one"
[[ "$DISK_WARN_PCT" =~ $DISK_PCT_RE && "$DISK_CRIT_PCT" =~ $DISK_PCT_RE ]] && [ "$DISK_WARN_PCT" -le 90 ] && [ "$DISK_CRIT_PCT" -le "$DISK_WARN_PCT" ] \
  || die "TWINS_DISK_WARN_FREE_PERCENT and TWINS_DISK_CRITICAL_FREE_PERCENT must be whole numbers from 0 to 90 (no leading zero), the critical one not above the warning one"
# Prints "<size in KiB> <available KiB>" of the file system holding ~/.twins-local (or the home directory before the first run); prints nothing when it cannot be read.
disk_probe() { local d="$HOME/.twins-local"; [ -d "$d" ] || d="$HOME"; df -Pk "$d" 2>/dev/null | awk 'NR == 2 && $2 ~ /^[0-9]+$/ && $4 ~ /^[0-9]+$/ && $2 > 0 && $4 <= $2 { print $2, $4 }' || true; }
disk_gib() { printf '%d.%d' "$(( $1 / 1048576 ))" "$(( ($1 % 1048576) * 10 / 1048576 ))"; }   # KiB -> GiB with one decimal, rounded down (a figure never reads better than the disk is)
# disk_level <size KiB> <available KiB> -> OK | WARN | CRITICAL. "Below" is strict; the percentage is compared as a product, so no rounding moves a reading across a threshold.
disk_level() {
  if [ "$2" -lt $(( DISK_CRIT_GB * 1048576 )) ] || [ $(( $2 * 100 )) -lt $(( DISK_CRIT_PCT * $1 )) ]; then echo CRITICAL
  elif [ "$2" -lt $(( DISK_WARN_GB * 1048576 )) ] || [ $(( $2 * 100 )) -lt $(( DISK_WARN_PCT * $1 )) ]; then echo WARN
  else echo OK; fi
}
# One line: the free space and its level. Sets DISK_LEVEL (OK | WARN | CRITICAL | UNKNOWN) for the caller.
disk_line() {
  local total="" avail=""; read -r total avail <<<"$(disk_probe)" || true
  if [ -z "$total" ] || [ -z "$avail" ]; then DISK_LEVEL=UNKNOWN; echo "free disk space: UNKNOWN (it could not be measured; this is not an OK)"; return 0; fi
  DISK_LEVEL="$(disk_level "$total" "$avail")"
  echo "free disk space: $(disk_gib "$avail") GiB of $(disk_gib "$total") GiB ($(( avail * 100 / total ))%)  $DISK_LEVEL  (WARN below $DISK_WARN_GB GiB or $DISK_WARN_PCT%, CRITICAL below $DISK_CRIT_GB GiB or $DISK_CRIT_PCT%)"
}
# disk_preflight <command>: prints the line; refuses below CRITICAL (exit 3) unless TWINS_DISK_GUARD_OVERRIDE=yes; warns below WARN and when the reading is UNKNOWN.
disk_preflight() {
  local DISK_LEVEL=UNKNOWN; disk_line
  case "$DISK_LEVEL" in
    CRITICAL)
      if [ "$DISK_OVERRIDE" = yes ]; then echo "twins-local: WARNING: free disk space is CRITICAL and TWINS_DISK_GUARD_OVERRIDE=yes was given: '$1' goes on. A full disk stops Docker, PostgreSQL and Redis." >&2; return 0; fi
      echo "twins-local: REFUSED: '$1' needs disk space and the free space is below the CRITICAL threshold ($DISK_CRIT_GB GiB or $DISK_CRIT_PCT%)." >&2
      echo "  A full disk stopped Docker, PostgreSQL and Redis twice (30 Nov and 1 Dec 2026). Free some space first, then run '$1' again; nothing was started or changed." >&2
      echo "  For an emergency restore only: TWINS_DISK_GUARD_OVERRIDE=yes bash tools/local-persistent/twins-local.sh $1 ...   (see docs/twins/STEP45_HOST_DISK_GUARD.md)" >&2
      exit 3;;
    WARN) echo "twins-local: WARNING: free disk space is below the WARN threshold ($DISK_WARN_GB GiB or $DISK_WARN_PCT%); '$1' goes on. Free some space soon." >&2;;
    UNKNOWN) echo "twins-local: WARNING: free disk space could not be measured; '$1' goes on WITHOUT the disk check (unknown is not OK)." >&2;;
  esac
}
# Call only inside a service subshell, after clean_env: where the services measure, and the launcher's own thresholds.
disk_env() { export TWINS_HOST_DISK_PATH="$STATE" TWINS_DISK_WARN_FREE_GB="$DISK_WARN_GB" TWINS_DISK_WARN_FREE_PERCENT="$DISK_WARN_PCT" TWINS_DISK_CRITICAL_FREE_GB="$DISK_CRIT_GB" TWINS_DISK_CRITICAL_FREE_PERCENT="$DISK_CRIT_PCT"; }

# ── Keychain ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
kc_has() { security find-generic-password -s "$KC" -a "$1" >/dev/null 2>&1; }
kc_get() { security find-generic-password -s "$KC" -a "$1" -w 2>/dev/null || die "secret '$1' is missing from the Keychain (service $KC)"; }
# The value goes to `security` on standard input (printf is a shell builtin), so it never appears in a process argument.
kc_put() { printf 'add-generic-password -U -s %s -a %s -w %s\n' "$KC" "$1" "$2" | security -i >/dev/null 2>&1; [ "$(kc_get "$1")" = "$2" ] || die "the Keychain did not store '$1'"; }
kc_ensure_hex() { kc_has "$1" || { kc_put "$1" "$(openssl rand -hex 24)"; echo "  generated $1 (kept in the Keychain)"; }; }
fingerprint() { printf %s "$1" | shasum -a 256 | cut -c1-12; }   # of a 256-bit random key: identifies it, reveals nothing

vault_init() {
  kc_has vault-key-ids && return 0
  local id; id="k$(date -u +%Y%m%d)"
  kc_put "vault-key.$id" "$(openssl rand -base64 32)"; kc_put vault-key-ids "$id"; kc_put vault-active "$id"
  echo "  generated the credential-vault key $id (32 random bytes, kept in the Keychain)"
}
# Exports the key ring for the process that is about to start (the API, or the offline vault check). Call only inside a subshell.
vault_env() {
  local ids json="" id; ids="$(kc_get vault-key-ids)"
  local IFS=,; for id in $ids; do json+="${json:+,}\"$id\":\"$(kc_get "vault-key.$id")\""; done
  export TWINS_SECRET_KEYS="{$json}" TWINS_SECRET_ACTIVE_KEY; TWINS_SECRET_ACTIVE_KEY="$(kc_get vault-active)"
}
vault_show() {
  local ids id active; ids="$(kc_get vault-key-ids)"; active="$(kc_get vault-active)"
  local IFS=,; for id in $ids; do echo "  key $id  fingerprint $(fingerprint "$(kc_get "vault-key.$id")")$([ "$id" = "$active" ] && echo '  (active)')"; done
}
rotate_key() {
  kc_has vault-key-ids || die "no key ring yet: run 'up' first"
  local ids n id; ids="$(kc_get vault-key-ids)"; n=$(( $(printf %s "$ids" | tr -cd , | wc -c) + 2 )); id="k$(date -u +%Y%m%d)-$n"
  kc_put "vault-key.$id" "$(openssl rand -base64 32)"; kc_put vault-key-ids "$ids,$id"; kc_put vault-active "$id"
  echo "new key $id is active; earlier keys are kept so existing credentials still open. Restarting the API to load the ring."
  restart_api; vault_show
}

# ── connection strings (built in memory only) ───────────────────────────────────────────────────────────────────────────────────────────
db_url() { local role="$1" db="${2:-$DB}"; if [ "$role" = owner ]; then printf 'postgresql://%s:%s@127.0.0.1:%s/%s' "$OWNER" "$(kc_get pg-owner)" "$PG_PORT" "$db"; else printf 'postgresql://twins_%s:%s@127.0.0.1:%s/%s' "$role" "$(kc_get "pg-$role")" "$PG_PORT" "$db"; fi; }
redis_url() { printf 'redis://default:%s@127.0.0.1:%s' "$(kc_get redis)" "$REDIS_PORT"; }
pgq() { docker exec -i "$PGC" psql -U "$OWNER" -d "${PGDB:-$DB}" -v ON_ERROR_STOP=1 -q "$@"; }   # local socket inside the container; statements arrive on standard input
# A clean environment for a service: nothing inherited from the calling shell except the basics, so a stray provider key or demo switch cannot leak in.
clean_env() { local v; for v in $(compgen -e); do case "$v" in PATH|HOME|USER|LOGNAME|LANG|LC_ALL|LC_CTYPE|TMPDIR|TZ|TERM|PWD|SHLVL) ;; *) unset "$v" 2>/dev/null || true;; esac; done; }
# Phase C (MD-26 / MD-27 / MD-05): exchange-calendar and Kite-ticker settings for every service, read from "$STATE/market-settings" (NAME=VALUE lines, '#' comments). Only the names below are
# read; any other name or a value outside [A-Za-z0-9,:@._-] stops the launcher. Nothing is set by default: no holidays (D18), no special sessions (MD-27; freshness then fails closed across weekends
# and holidays), the ticker OFF (D23). The values are the owner's data and decisions; this only passes them through.
MARKET_SETTINGS_FILE="$STATE/market-settings"
market_settings_env() {
  [ -f "$MARKET_SETTINGS_FILE" ] || return 0
  local line name value
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in ''|'#'*) continue;; esac
    name="${line%%=*}"; value="${line#*=}"
    case "$name" in TWINS_KITE_HOLIDAYS|TWINS_EXCHANGE_SPECIAL_SESSIONS|TWINS_EXCHANGE_SPECIAL_SESSIONS_COMPLETE_YEARS|TWINS_KITE_TICKER_ENABLED|TWINS_KITE_EXPORT_INTERVAL_SECONDS|TWINS_KITE_UNDERLYINGS|TWINS_KITE_OPTION_EXPIRIES) ;; *) die "$MARKET_SETTINGS_FILE: '$name' is not a market setting";; esac
    [[ "$value" =~ ^[A-Za-z0-9,:@._-]*$ ]] || die "$MARKET_SETTINGS_FILE: the value of $name has characters outside A-Z a-z 0-9 , : @ . _ -"
    export "$name=$value"
  done <"$MARKET_SETTINGS_FILE"
}
base_env() { export NODE_ENV=production APP_ENV=staging TWINS_ENV_NAME="local-$INSTANCE" LIVE_TRADING=false TRADING_MODE=paper; market_settings_env; }   # APP_ENV=staging turns ON the start-up privilege checks (exit 82 if a role is too powerful)

# ── containers ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
wait_for() { local what="$1" n=0; shift; until "$@" >/dev/null 2>&1; do n=$((n + 1)); [ "$n" -lt 90 ] || die "$what did not become ready"; sleep 1; done; }
pg_ready() { docker exec "$PGC" pg_isready -q -h 127.0.0.1 -U "$OWNER" -d "$DB"; }
pg_up() {
  if ! docker inspect "$PGC" >/dev/null 2>&1; then
    docker volume create "$PGV" >/dev/null
    # The image insists on an initial password. It is a throwaway, replaced below by the Keychain value, so what `docker inspect` shows opens nothing.
    docker run -d --name "$PGC" --restart unless-stopped --label "twins.instance=$INSTANCE" --log-opt max-size=10m --log-opt max-file=3 -p "127.0.0.1:$PG_PORT:5432" -v "$PGV:/var/lib/postgresql/data" \
      -e POSTGRES_USER="$OWNER" -e POSTGRES_DB="$DB" --env-file <(printf 'POSTGRES_PASSWORD=%s\n' "$(openssl rand -hex 24)") \
      --health-cmd "pg_isready -q -h 127.0.0.1 -U $OWNER -d $DB" --health-interval 10s --health-timeout 3s --health-retries 6 postgres:16-alpine >/dev/null
    echo "  created PostgreSQL container $PGC with volume $PGV"
  elif [ "$(docker inspect -f '{{.State.Running}}' "$PGC")" != true ]; then docker start "$PGC" >/dev/null; fi
  wait_for "PostgreSQL" pg_ready
  printf "alter role %s password '%s';\n" "$OWNER" "$(kc_get pg-owner)" | pgq -f -
  local r; for r in "${RUNTIME_ROLES[@]}"; do
    printf "do \$\$ begin if not exists (select 1 from pg_roles where rolname = 'twins_%s') then create role twins_%s login; end if; end \$\$;\nalter role twins_%s login nosuperuser nocreatedb nocreaterole noreplication nobypassrls password '%s';\n" "$r" "$r" "$r" "$(kc_get "pg-$r")" | pgq -f -
  done
}
redis_ready() { [ "$(printf 'AUTH default %s\nPING\n' "$(kc_get redis)" | docker exec -i "$RDC" redis-cli 2>/dev/null | tail -1)" = PONG ]; }
redis_up() {
  if ! docker inspect "$RDC" >/dev/null 2>&1; then
    docker volume create "$RDV" >/dev/null
    # Only the SHA-256 of the password is stored (Redis ACL file inside the volume); the password itself stays in the Keychain.
    printf 'user default on #%s ~* &* +@all\n' "$(printf %s "$(kc_get redis)" | shasum -a 256 | cut -d' ' -f1)" | docker run --rm -i -v "$RDV:/data" redis:7-alpine sh -c 'umask 077; cat > /data/users.acl; chown redis:redis /data/users.acl'
    # Phase C SE-27: least capabilities. The image's entrypoint (root) only re-owns /data and drops to the redis user (su-exec), which needs CHOWN, SETUID, SETGID and, on a restart, DAC_READ_SEARCH
    # (to walk the 0700 append-only directory); verified on redis:7-alpine with the ACL file, the append-only file and a restart. Applies to a NEWLY created container only.
    docker run -d --name "$RDC" --restart unless-stopped --label "twins.instance=$INSTANCE" --log-opt max-size=10m --log-opt max-file=3 -p "127.0.0.1:$REDIS_PORT:6379" -v "$RDV:/data" \
      --cap-drop ALL --cap-add CHOWN --cap-add SETUID --cap-add SETGID --cap-add DAC_READ_SEARCH --security-opt no-new-privileges \
      --health-cmd 'redis-cli ping 2>&1 | grep -qE "PONG|NOAUTH"' --health-interval 10s --health-timeout 3s --health-retries 6 \
      redis:7-alpine redis-server --appendonly yes --appendfsync everysec --aclfile /data/users.acl --maxmemory "$REDIS_MAXMEMORY" --maxmemory-policy noeviction >/dev/null   # Phase C: BullMQ needs noeviction (twins-local-ops.sh)
    echo "  created Redis container $RDC with volume $RDV (append-only file on, password required)"
  elif [ "$(docker inspect -f '{{.State.Running}}' "$RDC")" != true ]; then docker start "$RDC" >/dev/null; fi
  wait_for "Redis" redis_ready
  redis_tune   # Phase C: the memory cap and noeviction on an EXISTING container too (twins-local-ops.sh)
}
migrate_and_grant() {
  ( clean_env; base_env; cd "$(be_root)"; export DATABASE_URL REDIS_URL; DATABASE_URL="$(db_url owner)"; REDIS_URL="$(redis_url)"; npm run db:migrate -w @twins/database ) >"$LOGS/migrate.log" 2>&1 || die "migration failed (see $LOGS/migrate.log)"
  apply_role_scripts
}
apply_role_scripts() {   # the repository's own least-privilege scripts, in the order the staging runbook and the demo use
  local s; s="$(be_root)/infrastructure/staging"
  pgq -v app_role=twins_app -f - <"$s/app-role.sql" >/dev/null
  pgq -v app_role=twins_system -f - <"$s/app-role.sql" >/dev/null
  pgq -v system_role=twins_system -f - <"$s/system-role.sql" >/dev/null
  pgq -v auth_role=twins_auth -f - <"$s/auth-role.sql" >/dev/null
  pgq -v platform_role=twins_platform -f - <"$s/platform-role.sql" >/dev/null
  # Phase C SE-13 (0106): the trader bot's own role (the runtime role's grants, then the bot doors); a pinned backend copy older than the script simply skips it
  if [ -f "$s/trader-bot-role.sql" ]; then pgq -v app_role=twins_trader_bot -f - <"$s/app-role.sql" >/dev/null; pgq -v trader_bot_role=twins_trader_bot -f - <"$s/trader-bot-role.sql" >/dev/null; fi
  # migration 0108: the API schedules' own role. This launcher never switches the owner-feed or RSS schedules on (they are VPS switches), so its allow-list stays EMPTY here: the role binds nobody.
  if [ -f "$s/feed-schedule-role.sql" ]; then pgq -v app_role=twins_feed_schedule -f - <"$s/app-role.sql" >/dev/null; pgq -v feed_schedule_role=twins_feed_schedule -v owner_feed_users= -v news_feed_users= -f - <"$s/feed-schedule-role.sql" >/dev/null; fi
  [ ! -f "$s/readiness-role.sql" ] || pgq -v app_role=twins_app -f - <"$s/readiness-role.sql" >/dev/null   # Phase C: the API's /health/ready may read the migration ledger (a pinned copy without the file skips it)
}

# ── owner feed (owner decisions D3 "staged, mine first" and D13 "on my refresh") ────────────────────────────────────────────────────────
# ONE account's own broker connection may feed the engines, for that account alone. Which account is not a secret: its user id is kept in the state
# directory. With no id on file nothing below is exported and the services behave exactly as before (no feed owner, no scanner).
# What is switched on with a feed owner: the gate (API and worker), the feed directory (API), and for the worker the two re-reading snapshot providers
# and the index scanner. What stays OFF whatever is on file: the research agents (they need the owner-run database control, scripts/ops/agent-engine-control.ts),
# candidate evaluation, decisions, paper execution, position management and the scheduler. Nothing here contacts a provider: the snapshots are written
# only when the feed owner presses "Refresh my market feed" in the hub.
FEED_OWNER_FILE="$STATE/feed-owner"; FEED_DIR="$STATE/feed"; FEED_COHOLDERS_FILE="$STATE/feed-coholders"
UUID_RE='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
# Prints the feed owner's user id, or nothing when none is on file. A malformed file stops the launcher (fail closed: it must never fall back to "no gate").
feed_owner_id() {
  [ -f "$FEED_OWNER_FILE" ] || return 0
  local id; id="$(tr -d '[:space:]' <"$FEED_OWNER_FILE")"
  [[ "$id" =~ $UUID_RE ]] || die "the feed owner on file ($FEED_OWNER_FILE) is not a user id: correct it with 'feed-owner <user id>' or clear it with 'feed-owner off'"
  printf %s "$id"
}
# Call only inside a service subshell, after clean_env. $1 = api | worker, $2 = the id from feed_owner_id (may be empty).
# The worker's four option-data sources (instrument reference, quotes, option quotes, option chain) are `reload:` files the hub's "Refresh option data" button writes. They are read only by the
# research agents and by position management, both off here; until a file exists the agents treat that evidence as unavailable, never as a pass.
feed_env() {
  [ -n "$2" ] || return 0
  export TWINS_MARKET_FEED_OWNER="$2"
  # D26: the feed owner's OTHER accounts (the same person, e.g. their administrator account), from 'feed-coholders <user id,...>'. Never another person.
  if [ -f "$FEED_COHOLDERS_FILE" ]; then local co; co="$(tr -d '[:space:]' <"$FEED_COHOLDERS_FILE")"; [ -n "$co" ] && export TWINS_MARKET_FEED_COHOLDERS="$co"; fi
  case "$1" in
    api) export TWINS_OWNER_FEED_DIR="$FEED_DIR" TWINS_AGENT_LAST_PRICE_PROVIDER="reload:$FEED_DIR/owner-feed.last-price.json" TWINS_AGENT_OPTION_QUOTE_PROVIDER="reload:$FEED_DIR/owner-feed.option-quotes.json";;   # paper marks, manual exits and stop moves from the API read the same files as the worker, re-read after each press
    worker) export TWINS_AGENT_OHLC_PROVIDER="reload:$FEED_DIR/owner-feed.ohlc.json" TWINS_AGENT_LAST_PRICE_PROVIDER="reload:$FEED_DIR/owner-feed.last-price.json" \
      TWINS_AGENT_INSTRUMENT_REFERENCE="reload:$FEED_DIR/owner-feed.instrument-reference.json" TWINS_AGENT_QUOTE_PROVIDER="reload:$FEED_DIR/owner-feed.quotes.json" \
      TWINS_AGENT_OPTION_QUOTE_PROVIDER="reload:$FEED_DIR/owner-feed.option-quotes.json" TWINS_AGENT_OPTION_CHAIN_PROVIDER="reload:$FEED_DIR/owner-feed.option-chain.json" \
      TWINS_OPTION_SNAPSHOT_FILE="$FEED_DIR/owner-feed.option-quotes.json" \
      TWINS_OPPORTUNITY_ENABLED=true TWINS_OPPORTUNITY_EXCHANGE=NSE TWINS_OPPORTUNITY_UNIVERSE=NIFTY,BANKNIFTY TWINS_OPPORTUNITY_DATA_SOURCE=LIVE;;   # LIVE = "not a fixture": the bars are the owner's broker data, and a scan still refuses bars older than its own limit
  esac
}
feed_owner_cmd() {
  local arg="${1:-}" cur; cur="$(feed_owner_id)"
  case "$arg" in
    "") if [ -n "$cur" ]; then echo "feed owner: $cur   feed directory: $FEED_DIR"; else echo "no feed owner (market-derived screens are not gated; the scanner is off)"; fi;;
    off) rm -f "$FEED_OWNER_FILE"; echo "feed owner cleared; takes effect at the next 'up'";;
    *) [[ "$arg" =~ $UUID_RE ]] || die "usage: feed-owner [<user id>|off]"
       pg_ready 2>/dev/null || die "the database is not running: start it with 'up' first"
       local role; role="$(printf "select role from users where id = '%s' and is_active;\n" "$arg" | pgq -At -f -)"
       [ -n "$role" ] || die "no active account has that id"
       umask 077; mkdir -p "$STATE" "$FEED_DIR"; printf '%s\n' "$arg" >"$FEED_OWNER_FILE"
       echo "feed owner set to $arg (role $role); takes effect at the next 'up'";;
  esac
}
# D26: `feed-coholders <id>[,<id>]` names the feed owner's own other accounts (same person, same licence); `feed-coholders off` clears it. Takes effect at the next 'up'.
feed_coholders_cmd() {
  local arg="${1:-}"
  case "$arg" in
    "") if [ -f "$FEED_COHOLDERS_FILE" ]; then echo "feed co-holders: $(cat "$FEED_COHOLDERS_FILE")"; else echo "no feed co-holders"; fi;;
    off) rm -f "$FEED_COHOLDERS_FILE"; echo "feed co-holders cleared; takes effect at the next 'up'";;
    *) local id; for id in ${arg//,/ }; do [[ "$id" =~ $UUID_RE ]] || die "usage: feed-coholders <user id>[,<user id>]|off"; done
       umask 077; mkdir -p "$STATE"; printf '%s\n' "$arg" >"$FEED_COHOLDERS_FILE"; echo "feed co-holders set; takes effect at the next 'up'";;
  esac
}
# ── the PAPER pipeline after research (evaluation, decisions, Telegram candidates, paper execution, trade management, learning) ───────────────────────────────
# OFF unless the owner turns it on for this instance: `pipeline on --reason "<why>"`. ONE recorded switch (a file in the state directory holding when, by whom and why; every change is
# appended to pipeline.log). It only ever enables PAPER stages: LIVE_TRADING stays false and TRADING_MODE paper (base_env), and nothing here can enable a live mode. Takes effect at the next 'up'.
PIPELINE_FILE="$STATE/pipeline-stages"; PIPELINE_LOG="$STATE/pipeline.log"
pipeline_on() { [ -f "$PIPELINE_FILE" ] && [ "$(head -1 "$PIPELINE_FILE")" = on ]; }
# Owner decision D1 (19 November 2026, "annotate for paper"): with the paper pipeline on, the strategy-validation gate RECORDS on each decision that no validated strategy exists instead of
# blocking it. Paper only: live trading is deferred and stays off; enforce must return before anything beyond paper.
pipeline_env() { pipeline_on || return 0; export TWINS_EVALUATION_ENABLED=true TWINS_DECISIONS_ENABLED=true TWINS_TELEGRAM_CANDIDATES_ENABLED=true TWINS_EXECUTION_ENABLED=true TWINS_TRADE_MANAGEMENT_ENABLED=true TWINS_LEARNING_ENABLED=true TWINS_QUANT_OPPORTUNITY_GATE=annotate; }
pipeline_cmd() {
  local arg="${1:-status}" reason="${3:-}"
  case "$arg" in
    status) if pipeline_on; then echo "paper pipeline ON: $(sed -n 2,3p "$PIPELINE_FILE" | tr '\n' ' ')"; else echo "paper pipeline off (stops after research: no evaluation, decision, paper order, management or learning)"; fi;;
    on|off) [ "${2:-}" = --reason ] && [ "${#reason}" -ge 10 ] || die "usage: pipeline [status | on --reason \"<at least 10 characters>\" | off --reason \"...\"]"
       umask 077; mkdir -p "$STATE"; local at; at="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
       printf '%s\n%s\n%s\n' "$arg" "set $at by operator:${USER:-unknown}" "reason: ${reason:0:300}" >"$PIPELINE_FILE"
       printf '%s %s operator:%s %s\n' "$at" "$arg" "${USER:-unknown}" "${reason:0:300}" >>"$PIPELINE_LOG"
       echo "paper pipeline $arg; takes effect at the next 'up'";;
    *) die "usage: pipeline [status | on --reason \"...\" | off --reason \"...\"]";;
  esac
}
# ── the scheduler, PROVIDER-FREE only (D-4, 27 November 2026 acceptance audit) ──────────────────────────────────────────────────────────────────────────
# The operational alert rules (a dead worker, a stuck queue, a missed schedule, a stale backup), their retention, risk-decision expiry and the periodic loss circuit-breaker evaluation run in the
# scheduler. Without it none of them runs here, and no operational alert can fire. OFF unless the owner turns it on: `scheduler on --reason "<why>"`. ONE recorded switch, like the pipeline's;
# takes effect at the next 'up'. It is ALWAYS started with TWINS_SCHEDULER_PROVIDER_JOBS=off and an empty watchlist, so the market-bars job (the Yahoo fetch) is DISABLED. The opportunity
# enqueue stays off, and neither the pipeline nor the feed settings are passed to it. Alerts stay in the app (NOT_CONFIGURED) until an alert destination exists.
# Note for the owner: once on, risk-decision expiry appends an EXPIRED version to each stale PENDING risk decision. That is the designed housekeeping (append-only, audited).
SCHED_FILE="$STATE/scheduler-ops"; SCHED_LOG="$STATE/scheduler-ops.log"
scheduler_on() { [ -f "$SCHED_FILE" ] && [ "$(head -1 "$SCHED_FILE")" = on ]; }
scheduler_pid() { pgrep -f -- "services/scheduler/src/./index.ts $MARK\$" 2>/dev/null | head -1; }
scheduler_cmd() {
  local arg="${1:-status}" reason="${3:-}"
  case "$arg" in
    status) if scheduler_on; then echo "scheduler ON (provider-free): $(sed -n 2,3p "$SCHED_FILE" | tr '\n' ' ')"; else echo "scheduler off (no operational alert rule runs; the loss circuit breakers are still enforced whenever a trade is sized or approved)"; fi
       if [ -n "$(scheduler_pid)" ]; then echo "  running now (pid $(scheduler_pid), provider-free)"; else echo "  not running now"; fi;;
    on|off) [ "${2:-}" = --reason ] && [ "${#reason}" -ge 10 ] || die "usage: scheduler [status | on --reason \"<at least 10 characters>\" | off --reason \"...\"]"
       umask 077; mkdir -p "$STATE"; local at; at="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
       printf '%s\n%s\n%s\n' "$arg" "set $at by operator:${USER:-unknown}" "reason: ${reason:0:300}" >"$SCHED_FILE"
       printf '%s %s operator:%s %s\n' "$at" "$arg" "${USER:-unknown}" "${reason:0:300}" >>"$SCHED_LOG"
       echo "scheduler $arg (provider-free); takes effect at the next 'up'";;
    *) die "usage: scheduler [status | on --reason \"...\" | off --reason \"...\"]";;
  esac
}
# ── web intelligence (Crawlee, migration 0079) ────────────────────────────────────────────────────────────────────────────────────
# OFF unless the owner turns it on: with it on, the worker runs the crawl queue and the schedule/reconcile loop (TWINS_WEB_CRAWL_ENABLED). Sources, previews and approvals work either way; a crawl
# only ever contacts the domains on its connection's allowlist, through the egress policy of @twins/webintel. Takes effect at the next 'up'.
WEBCRAWL_FILE="$STATE/web-crawl"; WEBCRAWL_LOG="$STATE/web-crawl.log"
web_crawl_on() { [ -f "$WEBCRAWL_FILE" ] && [ "$(head -1 "$WEBCRAWL_FILE")" = on ]; }
web_crawl_env() { web_crawl_on || return 0; export TWINS_WEB_CRAWL_ENABLED=true; }
web_crawl_cmd() {
  local arg="${1:-status}" reason="${3:-}"
  case "$arg" in
    status) if web_crawl_on; then echo "web crawling ON: $(sed -n 2,3p "$WEBCRAWL_FILE" | tr '\n' ' ')"; else echo "web crawling off (sources can be set up; previews and crawls need the website's approved terms; queued crawls wait)"; fi;;
    on|off) [ "${2:-}" = --reason ] && [ "${#reason}" -ge 10 ] || die "usage: web-crawl [status | on --reason \"<at least 10 characters>\" | off --reason \"...\"]"
       umask 077; mkdir -p "$STATE"; local at; at="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
       printf '%s\n%s\n%s\n' "$arg" "set $at by operator:${USER:-unknown}" "reason: ${reason:0:300}" >"$WEBCRAWL_FILE"
       printf '%s %s operator:%s %s\n' "$at" "$arg" "${USER:-unknown}" "${reason:0:300}" >>"$WEBCRAWL_LOG"
       echo "web crawling $arg; takes effect at the next 'up'";;
    *) die "usage: web-crawl [status | on --reason \"...\" | off --reason \"...\"]";;
  esac
}
# ── evidence ledger -> news file (Phase 3.1) ───────────────────────────────────────────────────────────────────────────────────────────
# OFF unless the owner turns it on. "on": a background process (the API's runtime role, twins_app; it reads the database and writes ONE file) exports the evidence ledger every 15 minutes to
# $LEDGER_DIR/news.json (twins-news-v1). It refuses, and keeps the previous file, while no evidence has arrived for 24 hours. "agent": the same, and the worker's News / Sentiment agent reads that
# file (TWINS_AGENT_NEWS_PROVIDER=reload:...). Owner decision D18: the agent is then SOURCED, so it is no longer advisory: with no file yet, or a refused export, it is UNAVAILABLE and the research
# assessment is INCOMPLETE. Collected items are NEUTRAL: only an OFFICIAL high-impact item in the near term can add caution. Takes effect at the next 'up'.
LEDGER_FILE="$STATE/ledger-export"; LEDGER_LOG="$STATE/ledger-export.log"; LEDGER_DIR="$STATE/news-ledger"
ledger_mode() { if [ -f "$LEDGER_FILE" ]; then case "$(head -1 "$LEDGER_FILE")" in export|agent) head -1 "$LEDGER_FILE"; return;; esac; fi; echo off; }
ledger_agent_env() { [ "$(ledger_mode)" = agent ] || return 0; export TWINS_AGENT_NEWS_PROVIDER="reload:$LEDGER_DIR/news.json"; }
ledger_export_run() { umask 077; mkdir -p "$LEDGER_DIR"; ( clean_env; base_env; export DATABASE_URL; DATABASE_URL="$(db_url app)"; exec "$TSX" scripts/ops/ledger-news-export.ts --dir "$LEDGER_DIR" ); }
start_ledger_export() {
  [ "$(ledger_mode)" != off ] || return 0
  umask 077; mkdir -p "$LEDGER_DIR"; rotate_log ledger-export
  ( clean_env; base_env; export DATABASE_URL; DATABASE_URL="$(db_url app)"
    exec nohup "$TSX" scripts/ops/ledger-news-export.ts --dir "$LEDGER_DIR" --every-minutes 15 "$MARK" >>"$LOGS/ledger-export.log" 2>&1 ) &
}
ledger_export_cmd() {
  local arg="${1:-status}" reason="${3:-}"
  case "$arg" in
    status) local m; m="$(ledger_mode)"
       case "$m" in off) echo "ledger export off (the News agent reads no collected evidence)";; export) echo "ledger export ON, News agent NOT connected: $(sed -n 2,3p "$LEDGER_FILE" | tr '\n' ' ')";; agent) echo "ledger export ON and the News agent reads it: $(sed -n 2,3p "$LEDGER_FILE" | tr '\n' ' ')";; esac
       if [ -f "$LEDGER_DIR/news.json" ]; then echo "  news.json written $(date -u -r "$LEDGER_DIR/news.json" +%Y-%m-%dT%H:%M:%SZ), $(wc -c <"$LEDGER_DIR/news.json" | tr -d ' ') bytes"; else echo "  news.json not written yet"; fi;;
    run) ledger_export_run;;
    on|agent|off) [ "${2:-}" = --reason ] && [ "${#reason}" -ge 10 ] || die "usage: ledger-export [status | run | on --reason \"<at least 10 characters>\" | agent --reason \"...\" | off --reason \"...\"]"
       local mode="$arg"; [ "$arg" != on ] || mode=export
       umask 077; mkdir -p "$STATE"; local at; at="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
       printf '%s\n%s\n%s\n' "$mode" "set $at by operator:${USER:-unknown}" "reason: ${reason:0:300}" >"$LEDGER_FILE"
       printf '%s %s operator:%s %s\n' "$at" "$mode" "${USER:-unknown}" "${reason:0:300}" >>"$LEDGER_LOG"
       echo "ledger export $mode; takes effect at the next 'up'";;
    *) die "usage: ledger-export [status | run | on --reason \"...\" | agent --reason \"...\" | off --reason \"...\"]";;
  esac
}
# ── Telegram capture client (ADR-030) ─────────────────────────────────────────────────────────────────────────────────────────────────
# The ONLY Telegram client: services/telegram-capture (TDLib 1.8.68, Dockerfile.capture), reading the channels registered in the Integration Hub (Telegram channels) with YOUR own
# Telegram account. Nothing runs until you do all of: setup (your API ID and hash from my.telegram.org go into the Keychain; typed in YOUR terminal, never on a command line), build
# (compiles TDLib; downloads its pinned source and the base image's packages), login (Telegram sends the code to your Telegram app; you type it here, once), start.
# Egress: the client sits on an INTERNAL Docker network with no route out (its fail-closed self-test holds); a small proxy (infrastructure/local/telegram_egress_proxy.py)
# relays only SOCKS5 connections to Telegram's published address ranges and the TWINS API's internal endpoints. The session database stays in a Docker volume (encrypted with a
# key from the Keychain); it is never copied, printed or backed up.
TGC_IMAGE="twins-local-capture:tdlib-1.8.68"; TGC="twins-tg-capture-$INSTANCE"; TGE="twins-tg-egress-$INSTANCE"; TGNET="twins-tg-internal-$INSTANCE"; TGV="twins_${INSTANCE}_tg_session"; TGSV="twins_${INSTANCE}_tg_state"
tg_state() { local v; v="$(docker inspect -f '{{.State.Status}}' "$1" 2>/dev/null | head -1)"; echo "${v:-not started}"; }
tg_ready() { kc_has tg-api-id && kc_has tg-api-hash && kc_has tg-session-key && kc_has capture-ingest-token; }
tg_envfile() {   # a private temporary env file (0600): docker reads it once; the values never appear in a process list or a log
  local f; f="$(mktemp "${TMPDIR:-/tmp}/twins-tg.XXXXXX")"; chmod 600 "$f"
  printf 'TWINS_TELEGRAM_API_ID=%s\nTWINS_TELEGRAM_API_HASH=%s\nTWINS_TELEGRAM_SESSION_DB_KEY=%s\nTWINS_CAPTURE_INGEST_TOKEN=%s\nTWINS_CAPTURE_INGEST_URL=http://egress:4100/internal/ingest/telegram-user\nTWINS_CAPTURE_CONTROL=on\nTWINS_TELEGRAM_SOCKS5=egress:1080\nLIVE_TRADING=false\nTRADING_MODE=paper\n' \
    "$(kc_get tg-api-id)" "$(kc_get tg-api-hash)" "$(kc_get tg-session-key)" "$(kc_get capture-ingest-token)" >"$f"
  echo "$f"
}
tg_egress_up() {
  docker image inspect "$TGC_IMAGE" >/dev/null 2>&1 || die "build the capture image first: telegram-capture build"
  docker network inspect "$TGNET" >/dev/null 2>&1 || docker network create --internal --label "twins.instance=$INSTANCE" "$TGNET" >/dev/null
  if ! docker inspect "$TGE" >/dev/null 2>&1; then
    # Phase C SE-27: the proxy runs as the image's non-root user, listens on 1080 and 4100 only and needs no capability at all. Applies to a NEWLY created container only.
    docker run -d --name "$TGE" --restart unless-stopped --label "twins.instance=$INSTANCE" --cap-drop ALL --security-opt no-new-privileges --add-host host.docker.internal:host-gateway -e "TWINS_API_RELAY_TARGET=host.docker.internal:$API_PORT" \
      -v "$ROOT/infrastructure/local/telegram_egress_proxy.py:/opt/egress/proxy.py:ro" -v "$ROOT/infrastructure/staging/telegram-cidr-ipv4.txt:/etc/twins/telegram-cidr-ipv4.txt:ro" \
      --entrypoint python3 "$TGC_IMAGE" -E -s -B /opt/egress/proxy.py >/dev/null
    docker network connect --alias egress "$TGNET" "$TGE"
  elif [ "$(docker inspect -f '{{.State.Running}}' "$TGE")" != true ]; then docker start "$TGE" >/dev/null; fi
}
tg_volumes_ready() {   # the TOP folders of the two volumes must belong to the image's runtime user and be private (0700). Docker creates a new named volume root-owned 0755 when the
  # image has no folder there (Dockerfile.capture now has them; volumes created before keep root 0755), and the client then rightly refuses its session directory
  # (owner's first login, 21 Nov 2026: the bare "error"). Only those two folders' owner and mode are set; nothing inside them is read, changed or deleted.
  local ids out
  ids="$(docker run --rm --network none --entrypoint sh "$TGC_IMAGE" -c 'echo "$(id -u):$(id -g)"')" && [[ "$ids" =~ ^[0-9]+:[0-9]+$ ]] || die "cannot read the capture image's runtime user"
  out="$(docker run --rm --network none --user 0:0 -v "$TGV:/v/session" -v "$TGSV:/v/state" --entrypoint sh "$TGC_IMAGE" -c '
    for d in /v/session /v/state; do
      [ ! -L "$d" ] || { echo "LINK"; exit 3; }
      if [ "$(stat -c %u:%g:%a "$d")" != "$1:700" ]; then chown "$1" "$d" && chmod 0700 "$d" && echo "${d#/v/}"; fi
    done' sh "$ids")" || die "could not prepare the capture volumes (nothing inside them was changed)"
  [ -z "$out" ] || echo "capture volumes: made private to the capture user (top folder only, nothing inside touched): $(echo $out)"
}
tg_last_alert() { docker logs ${2:+--since "$2"} --tail 400 "$1" 2>&1 | sed -n 's/.*"event": "capture.alert".*"reason": "\([A-Za-z0-9_.:-]*\)".*/\1/p' | tail -1; }
tg_advice() {   # what to do about a reason the client logged (codes only)
  case "$1" in
    login_required|"") echo "not signed in to Telegram yet: run 'telegram-capture login' in your own terminal, then 'telegram-capture start'";;
    session_ended|session_unauthorized) echo "the Telegram session was signed out (or revoked in Telegram's settings): run 'telegram-capture login' again, then 'telegram-capture start'";;
    login_*_interrupted|login_interrupted) echo "the login was interrupted: run 'telegram-capture login' again (if you no longer have the code, press Enter at the code prompt to be sent a new one)";;
    login_code_not_given) echo "no code was entered: run 'telegram-capture login' again and type the code Telegram sent (or press Enter to be sent a new one)";;
    login_*_not_accepted) echo "Telegram did not accept that answer (its reason is in the line above): run 'telegram-capture login' again";;
    session_dir_*|state_dir_*) echo "the capture volumes are still not private to the capture user ($1); nothing was started. Report this: the launcher could not repair them";;
    tdlib_proxy_refused|tdlib_parameters_refused) echo "TDLib refused its start-up settings ($1; its error identifier is in the client's log). This needs a code fix, not a new login or new credentials";;
    tdlib_*) echo "the TDLib library in the image is not usable ($1): run 'telegram-capture build' again";;
    flood_wait|flood_block_active) echo "Telegram asked TWINS to wait (flood wait); it does not retry before that time. Start again later";;
    egress_unrestricted) echo "the capture network is not restricted to Telegram; the client refused to start (safety stop). Nothing was sent";;
    *) echo "stopped with reason '$1' (see 'telegram-capture status')";;
  esac
}
tg_check_started() {   # after start: what the client actually did (its own report to TWINS and its log), never just "the container was started"
  local since="$1" n=0 st auth reason
  while [ "$n" -lt 45 ]; do
    auth="$(printf "select authorization_state from telegram_capture_state where id = 1 and last_seen_at >= '%s'::timestamptz;\n" "$since" | pgq -At -f - 2>/dev/null || true)"
    reason="$(tg_last_alert "$TGC" "$since")"; st="$(tg_state "$TGC")"
    [ "$auth" != READY ] || { echo "connected: signed in to Telegram; it reads the channels that are Active in the Integration Hub (Telegram channels)"; return 0; }
    { [ -z "$reason" ] && [ -z "$auth" ] && [ "$st" = running ]; } || break
    sleep 1; n=$((n + 1))
  done
  if [ -z "$reason" ] && [ -z "$auth" ] && [ "$st" = running ]; then echo "running, but it has not reported to TWINS yet: check 'telegram-capture status' in a minute"; return 0; fi
  docker stop -t 30 "$TGC" >/dev/null 2>&1 || true; docker rm "$TGC" >/dev/null 2>&1 || true
  echo "NOT running: $(tg_advice "${reason:-$( [ "$auth" = WAITING_FOR_LOGIN ] && echo login_required || echo "${auth:-unknown}")}")"
  echo "(the client was stopped so it does not wait and retry on its own; your encrypted session, if any, is kept in volume $TGV)"
  return 1
}
tg_run() {   # tg_run <interactive?> <main.py args...>
  tg_volumes_ready
  local it="$1"; shift; local f; f="$(tg_envfile)"
  local flags=(--rm --network "$TGNET" --env-file "$f" -v "$TGV:/var/lib/twins-capture/tdlib-db" -v "$TGSV:/var/lib/twins-capture/state")
  [ "$it" = yes ] && flags+=(-it)
  DOCKER_CLI_HINTS=false docker run "${flags[@]}" "$TGC_IMAGE" python3 -E -s -B /app/services/telegram-capture/main.py "$@"; local rc=$?; rm -f "$f"; return "$rc"
}
telegram_capture_cmd() {
  case "${1:-status}" in
    status)
      echo "Telegram capture client: $(tg_state "$TGC")  (egress proxy: $(tg_state "$TGE"); image: $(docker image inspect "$TGC_IMAGE" >/dev/null 2>&1 && echo built || echo 'not built'); credentials: $(tg_ready && echo 'in the Keychain' || echo 'not set up'))"
      printf 'select authorization_state, coalesce(to_char(last_seen_at, '"'"'YYYY-MM-DD"T"HH24:MI:SS"Z"'"'"'), '"'"'never'"'"'), coalesce(last_error_code, '"'"'-'"'"'), channels_watched from telegram_capture_state where id = 1;\n' | pgq -At -F ' | ' -f - 2>/dev/null | sed 's/^/  reported: auth | last contact | last error | channels watched = /' || true
      if docker inspect "$TGC" >/dev/null 2>&1; then local la; la="$(tg_last_alert "$TGC")"; echo "  container: $(docker inspect -f 'restarts {{.RestartCount}}, last exit {{.State.ExitCode}}' "$TGC")${la:+, last alert: $la}"; [ -z "$la" ] || echo "  what to do: $(tg_advice "$la")"; fi;;
    setup)
      local id hash
      read -r -p "Telegram API ID (digits, from my.telegram.org): " id; [[ "$id" =~ ^[0-9]{1,12}$ ]] || die "the API ID is digits only"
      read -r -s -p "Telegram API hash (32 hex characters; hidden): " hash; echo; [[ "$hash" =~ ^[0-9a-f]{32}$ ]] || die "the API hash is 32 lower-case hex characters"
      kc_put tg-api-id "$id"; kc_put tg-api-hash "$hash"; id=""; hash=""
      kc_has tg-session-key || kc_put tg-session-key "$(openssl rand -hex 32)"
      kc_ensure_hex capture-ingest-token
      echo "stored in the Keychain. Next: telegram-capture build, then telegram-capture login, then 'up' (so the API opens its internal capture endpoints), then telegram-capture start";;
    build) echo "building $TGC_IMAGE (compiles TDLib from its pinned commit; downloads the pinned source and the base image's packages)"; docker build -f infrastructure/staging/Dockerfile.capture -t "$TGC_IMAGE" .;;
    login)
      tg_ready || die "run telegram-capture setup first"; tg_egress_up
      if [ "$(tg_state "$TGC")" != "not started" ]; then docker stop -t 30 "$TGC" >/dev/null 2>&1 || true; docker rm "$TGC" >/dev/null 2>&1 || true; echo "stopped the running capture client first (one TDLib client per session)"; fi
      echo "Telegram will send a login code to your Telegram app. Type it below (and your two-step password if you set one); nothing is stored but the encrypted session."
      echo "No code (or it expired)? Press Enter at the code prompt and Telegram sends a new one. Ctrl-C stops the login cleanly; run it again to continue."
      local rc=0; tg_run yes login || rc=$?
      case "$rc" in
        0) echo "signed in. Next: telegram-capture start";;
        *) echo "login did not complete (exit $rc): $(tg_advice "$(docker run --rm --network none -v "$TGSV:/s:ro" --entrypoint sh "$TGC_IMAGE" -c 'cat /s/login.json 2>/dev/null' 2>/dev/null | sed -n 's/.*"result": "\([A-Za-z0-9_.:-]*\)".*/\1/p')")"; return "$rc";;
      esac;;
    start)
      tg_ready || die "run telegram-capture setup first"; tg_egress_up; tg_volumes_ready
      # always a fresh container from the current image and the Keychain's current values (the encrypted session stays in its volume); the old one is stopped gracefully
      if docker inspect "$TGC" >/dev/null 2>&1; then docker stop -t 30 "$TGC" >/dev/null 2>&1 || true; docker rm "$TGC" >/dev/null 2>&1 || true; fi
      local since; since="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
      local f; f="$(tg_envfile)"
      docker run -d --name "$TGC" --restart unless-stopped --stop-timeout 30 --label "twins.instance=$INSTANCE" --network "$TGNET" --env-file "$f" -v "$TGV:/var/lib/twins-capture/tdlib-db" -v "$TGSV:/var/lib/twins-capture/state" \
        "$TGC_IMAGE" python3 -E -s -B /app/services/telegram-capture/main.py run >/dev/null; local rc=$?; rm -f "$f"; [ "$rc" = 0 ] || die "the capture container could not be created"
      echo "started; checking what it reports (up to 45 seconds)"
      tg_check_started "$since";;
    stop) docker stop "$TGC" "$TGE" >/dev/null 2>&1 || true; docker rm "$TGC" >/dev/null 2>&1 || true; echo "stopped (the session stays in volume $TGV)";;
    logout) docker stop "$TGC" >/dev/null 2>&1 || true; docker rm "$TGC" >/dev/null 2>&1 || true; tg_egress_up; tg_run no logout && echo "signed out on Telegram's side; the local session database was deleted";;
    *) die "usage: telegram-capture [status | setup | build | login | start | stop | logout]";;
  esac
}
# ── research agents (owner decision D14) ───────────────────────────────────────────────────────────────────────────────────────────────
# There is ONE switch: the database's own audited control (agent_engine_state, changed only by scripts/ops/agent-engine-control.ts). The launcher gives the API and the worker
# TWINS_AGENT_ENGINE_ENABLED=true exactly when that control is true AND a feed owner is on file; it never sets the flag from anything else. If the control cannot be read, the answer is "off".
# What "on" means: every scan candidate and every Telegram signal is researched; the risk flow stops before sizing, and approval is refused, on a BLOCKED, ADVERSE or INCOMPLETE assessment.
# The agents read local snapshot files only; none of them contacts a provider.
agents_state() { printf 'select enabled from agent_engine_state where id = 1;\n' | pgq -At -f - 2>/dev/null || true; }
agents_on() { [ -n "$(feed_owner_id)" ] && [ "$(agents_state)" = t ]; }
agents_control() { ( clean_env; base_env; export DATABASE_URL; DATABASE_URL="$(db_url owner)"; exec "$TSX" scripts/ops/agent-engine-control.ts "$@" ); }
agents_cmd() {
  local arg="${1:-status}" reason="${3:-}"
  pg_ready 2>/dev/null || die "the database is not running: start it with 'up' first"
  case "$arg" in
    status) agents_control status; if agents_on; then echo "the services are started with the research agents ON at the next 'up'"; else echo "the services are started with the research agents OFF at the next 'up'"; fi;;
    on|off)
      [ "${2:-}" = "--reason" ] && [ "${#reason}" -ge 8 ] || die "usage: agents [status | on --reason \"<why, at least 8 characters>\" | off --reason \"<why>\"]"
      [ "$arg" = off ] || [ -n "$(feed_owner_id)" ] || die "no feed owner on file: the agents would have no market data to read. Set one with 'feed-owner <user id>' first"
      local who; who="$(id -un | tr -cd 'A-Za-z0-9._-' | cut -c1-50)"; [ -n "$who" ] || who=local
      agents_control set --value "$([ "$arg" = on ] && echo true || echo false)" --reason "$reason" --changed-by "operator:$who" || die "the control was not changed"
      echo "takes effect at the next 'up' (the running services keep the setting they were started with)";;
    *) die "usage: agents [status | on --reason \"<why>\" | off --reason \"<why>\"]";;
  esac
}
# Reads only: which repository migrations the next 'up' would apply, and whether the applied ones still match the repository files byte for byte.
pending_migrations() {
  pg_ready 2>/dev/null || die "the database is not running"
  [ "$(be_root)" = "$ROOT" ] || echo "(compared with the pinned backend copy: $(head -1 "$BE_BUILD/BUILD_INFO"))"
  pgq -At -c "select hash from drizzle.__drizzle_migrations order by id" | ( cd "$(be_root)" && node -e '
    const fs = require("fs"), c = require("crypto"), j = require("./packages/database/drizzle/meta/_journal.json").entries;
    const applied = fs.readFileSync(0, "utf8").split("\n").filter(Boolean);
    const sha = (e) => c.createHash("sha256").update(fs.readFileSync("packages/database/drizzle/" + e.tag + ".sql")).digest("hex");
    const changed = j.slice(0, applied.length).filter((e, i) => sha(e) !== applied[i]).map((e) => e.tag), pending = j.slice(applied.length).map((e) => e.tag);
    console.log("applied: " + applied.length + " of " + j.length + " in the repository");
    console.log("applied but different from the repository file: " + (changed.length ? changed.join(", ") : "none"));
    console.log("pending: " + (pending.length ? pending.join(", ") : "none"));
    process.exit(changed.length || applied.length > j.length ? 1 : 0);' )
}

# ── services (API, worker, frontend; the scheduler only provider-free, once switched on) ───────────────────────────────────────────────────────────────────────────────
rotate_log() { [ ! -f "$LOGS/$1.log" ] || mv "$LOGS/$1.log" "$LOGS/$1.log.prev"; }   # one earlier generation is kept
# The Next.js server renames its own process ("next-server"), so it is found by the loopback port this instance owns, and only if it is that server.
# It also looks at the port this instance used before the move to :3180 (local: 3300), so a server left from an older run is stopped too, and only if it runs from this build copy.
frontend_pids() { local port p d; for port in "$FE_PORT" ${FE_OLD_PORT:-}; do for p in $(lsof -nP -tiTCP:"$port" -sTCP:LISTEN 2>/dev/null); do d="$(lsof -a -p "$p" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p')"; case "$(ps -o command= -p "$p" 2>/dev/null)" in next-server*|*"server.js $MARK") [ "$port" = "$FE_PORT" ] || [ "$d" = "$FE_BUILD/frontend" ] && echo "$p";; esac; done; done; }
stop_services() {
  sup_stop_all   # Phase C: a service supervised by launchd is booted out first, so launchd does not restart what is being stopped (nothing when supervision is not installed)
  pkill -f -- "$MARK\$" 2>/dev/null || true
  local f; for f in $(frontend_pids); do kill "$f" 2>/dev/null || true; done
  local n=0; while pgrep -f -- "$MARK\$" >/dev/null 2>&1 || [ -n "$(frontend_pids)" ]; do n=$((n + 1)); [ "$n" -lt 20 ] || { pkill -9 -f -- "$MARK\$" 2>/dev/null || true; for f in $(frontend_pids); do kill -9 "$f" 2>/dev/null || true; done; break; }; sleep 1; done
}
# The entry paths are written with "/./" on purpose: the demo script stops its own API with `pkill -f apps/api/src/index.ts`, which must not match this instance.
# Phase C: each service's start is split in two. <service>_exec builds the clean environment and EXECs the service; it is called in a background subshell with "nohup" by `up`, and in the
# foreground with "" by `serve` (launchd). start_<service> under launchd supervision only asks launchd to (re)start it (sup_start in twins-local-ops.sh) and waits as before.
start_api() {
  feed_owner_id >/dev/null || exit 1
  rotate_log api
  if ! sup_start api; then ( api_exec nohup ) & fi
  wait_for "the API" curl -fs -m 2 "http://127.0.0.1:$API_PORT/health"
}
api_exec() {
  local owner ag=false; owner="$(feed_owner_id)" || exit 1; if agents_on; then ag=true; fi
  clean_env; base_env; feed_env api "$owner"; pipeline_env
    [ "$ag" != true ] || export TWINS_AGENT_ENGINE_ENABLED=true   # approval's research check; must agree with the database control, which was just read
    export PORT="$API_PORT" HOST=127.0.0.1 DATABASE_URL TWINS_AUTH_DATABASE_URL TWINS_PLATFORM_DATABASE_URL REDIS_URL TWINS_API_KEY TELEGRAM_WEBHOOK_SECRET
    export TWINS_STATUS_DIR="$STATE/status"   # GR-11: the canary's result (and any other exported status file) for Operations; read only
    disk_env   # step 45: the Operations overview's host-disk tile
    export TWINS_PROVIDER_CALLBACK_URL="$CALLBACK_URL" TWINS_PUBLIC_ORIGIN="http://localhost:$FE_PORT"   # the callback receiver (loopback only) and where it sends the browser on to
    DATABASE_URL="$(db_url app)"; TWINS_AUTH_DATABASE_URL="$(db_url auth)"; TWINS_PLATFORM_DATABASE_URL="$(db_url platform)"; REDIS_URL="$(redis_url)"
    TWINS_API_KEY="$(kc_get api-service-key)"; TELEGRAM_WEBHOOK_SECRET="$(kc_get telegram-webhook-secret)"
    # Phase C SE-13 (0106): the trader bot loop's own pool (built in memory from the Keychain, never printed); without it the bot stays off
    ! kc_has pg-trader_bot || { export TWINS_TRADER_BOT_DATABASE_URL; TWINS_TRADER_BOT_DATABASE_URL="$(db_url trader_bot)"; }
    ! kc_has pg-feed_schedule || { export TWINS_FEED_SCHEDULE_DATABASE_URL; TWINS_FEED_SCHEDULE_DATABASE_URL="$(db_url feed_schedule)"; }   # 0108
    vault_env
    case "$INSTANCE" in verify*) export TWINS_INTEGRATIONS_TEST_PROVIDER=true;; esac   # the simulated provider exists ONLY in a verification instance
    mail_env
    ! kc_has capture-ingest-token || export TWINS_CAPTURE_INGEST_TOKEN="$(kc_get capture-ingest-token)"   # ADR-030: the internal capture endpoints exist only once telegram-capture setup ran
    cd "$(be_root)"; exec ${1:+"$1"} "$(be_root)/node_modules/.bin/tsx" apps/api/src/./index.ts "$MARK" >>"$LOGS/api.log" 2>&1
}
start_worker() {
  feed_owner_id >/dev/null || exit 1
  rotate_log worker
  if ! sup_start worker; then ( worker_exec nohup ) & fi
  wait_for "the worker" grep -q "listening on" "$LOGS/worker.log"
}
worker_exec() {
  local owner ag=false cc; owner="$(feed_owner_id)" || exit 1; if agents_on; then ag=true; fi; cc="$(code_commit)"
  # owner decision D18 ("advisory until sourced"): with the agents on, a research agent whose data source is not configured is recorded but not required; it is required again once its source is set
  clean_env; base_env; feed_env worker "$owner"; pipeline_env; web_crawl_env; ledger_agent_env; [ "$ag" != true ] || export TWINS_AGENT_ENGINE_ENABLED=true TWINS_AGENT_UNSOURCED_ADVISORY=true; export DATABASE_URL REDIS_URL TWINS_CODE_COMMIT="$cc"; DATABASE_URL="$(db_url system)"; REDIS_URL="$(redis_url)"
  cd "$(be_root)"; exec ${1:+"$1"} "$(be_root)/node_modules/.bin/tsx" services/worker/src/./index.ts "$MARK" >>"$LOGS/worker.log" 2>&1
}
start_scheduler() {
  rotate_log scheduler
  if ! sup_start scheduler; then ( scheduler_exec nohup ) & fi
  wait_for "the scheduler (provider-free)" grep -q "provider-free mode" "$LOGS/scheduler.log"
}
scheduler_exec() {
  # GR-11/GR-15: the alert evaluator reads the canary's result and the owner feed files' own times (read only; nothing is fetched)
  clean_env; base_env; export DATABASE_URL REDIS_URL TWINS_SCHEDULER_PROVIDER_JOBS=off MARKET_WATCHLIST="" TWINS_OPPORTUNITY_ENABLED=false TWINS_STATUS_DIR="$STATE/status" TWINS_OWNER_FEED_DIR="$FEED_DIR"; DATABASE_URL="$(db_url system)"; REDIS_URL="$(redis_url)"
  disk_env   # step 45: the ops.host.disk_low alert uses the launcher's thresholds
  cd "$(be_root)"; exec ${1:+"$1"} "$(be_root)/node_modules/.bin/tsx" services/scheduler/src/./index.ts "$MARK" >>"$LOGS/scheduler.log" 2>&1
}
start_frontend() {
  [ -f "$FE_BUILD/frontend/server.js" ] || die "no frontend build yet: run 'build-frontend' first"
  rotate_log frontend
  if ! sup_start frontend; then ( frontend_exec nohup ) & fi
  wait_for "the frontend" curl -fs -m 5 -o /dev/null "http://127.0.0.1:$FE_PORT/login"
}
frontend_exec() {
  [ -f "$FE_BUILD/frontend/server.js" ] || die "no frontend build yet: run 'build-frontend' first"
  # Plain http on loopback: the insecure cookie mode is allowed explicitly and the origin is pinned, so only http://localhost:$FE_PORT can sign in.
  clean_env; cd "$FE_BUILD/frontend"
  export NODE_ENV=production PORT="$FE_PORT" HOSTNAME=127.0.0.1 TWINS_API_BASE_URL="http://127.0.0.1:$API_PORT" TWINS_COOKIE_MODE=dev TWINS_ALLOW_INSECURE_COOKIES=true TWINS_PUBLIC_ORIGIN="http://localhost:$FE_PORT"
  exec ${1:+"$1"} node server.js "$MARK" >>"$LOGS/frontend.log" 2>&1
}
restart_api() { pkill -f -- "apps/api/src/./index.ts $MARK\$" 2>/dev/null || true; local n=0; while curl -fs -m 1 "http://127.0.0.1:$API_PORT/health" >/dev/null 2>&1; do n=$((n + 1)); [ "$n" -lt 20 ] || die "the API did not stop"; sleep 1; done; start_api; echo "API restarted"; }
# Only a 'next dev' started in THIS repository's frontend/ shares the build directory. One belonging to another project is none of this launcher's business; one whose folder cannot be read counts as ours (fail safe).
next_dev_here() { local p d; for p in $(pgrep -f "next dev" 2>/dev/null); do d="$(lsof -a -p "$p" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p')"; if [ -z "$d" ] || [ "$d" = "$ROOT/frontend" ]; then return 0; fi; done; return 1; }
# The web app only: stops the running frontend and starts the build copy again (after 'build-frontend'). The API, worker, database and Redis are not touched, so nothing in flight is interrupted.
restart_frontend() { [ -f "$FE_BUILD/frontend/server.js" ] || die "no frontend build yet: run 'build-frontend' first"; local f n=0; for f in $(frontend_pids); do kill "$f" 2>/dev/null || true; done; while [ -n "$(frontend_pids)" ]; do n=$((n + 1)); [ "$n" -lt 20 ] || { for f in $(frontend_pids); do kill -9 "$f" 2>/dev/null || true; done; break; }; sleep 1; done; start_frontend; echo "frontend restarted on http://localhost:$FE_PORT ($(cat "$FE_BUILD/BUILD_INFO" 2>/dev/null))"; }
build_frontend() {
  disk_preflight build-frontend
  next_dev_here && die "a 'next dev' server is running from frontend/ (the demo?) and shares its build directory: stop it first, build, then start it again"
  mkdir -p "$FE_BUILD"; ( cd frontend && npm run build && npm run prepare:standalone ) >"$HOME/.twins-local/frontend-build.log" 2>&1 || die "frontend build failed (see ~/.twins-local/frontend-build.log)"
  rsync -a --delete frontend/.next/standalone/ "$FE_BUILD/"
  printf 'built %s from %s (working tree, uncommitted changes included)\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$(git rev-parse --short HEAD)" >"$FE_BUILD/BUILD_INFO"
  echo "frontend built into $FE_BUILD"
}

up() {
  disk_preflight up   # step 45: before anything is started or changed
  docker info >/dev/null 2>&1 || die "Docker is not running"
  umask 077; mkdir -p "$LOGS" "$BACKUPS"
  echo "TWINS persistent local instance '$INSTANCE'"
  local owner; owner="$(feed_owner_id)" || exit 1; [ -z "$owner" ] || mkdir -p "$FEED_DIR"   # a malformed feed owner stops here, before anything is touched
  local a; for a in pg-owner pg-app pg-auth pg-platform pg-system pg-trader_bot pg-feed_schedule redis api-service-key telegram-webhook-secret; do kc_ensure_hex "$a"; done
  vault_init
  pg_up; redis_up; migrate_and_grant
  stop_services
  start_api; start_worker; start_frontend; start_ledger_export
  if scheduler_on; then start_scheduler; fi   # D-4: provider-free only, and only once switched on
  status
}
down() { stop_services; docker stop "$PGC" "$RDC" >/dev/null 2>&1 || true; echo "stopped (data is kept in volumes $PGV and $RDV)"; }

status() {
  echo "── host"; echo "  $(disk_line)"
  echo "── containers"
  local c; for c in "$PGC" "$RDC"; do
    if docker inspect "$c" >/dev/null 2>&1; then echo "  $c  $(docker inspect -f '{{.State.Status}} / {{if .State.Health}}{{.State.Health.Status}}{{else}}no healthcheck{{end}} / restart={{.HostConfig.RestartPolicy.Name}}' "$c")  $(docker port "$c" | tr '\n' ' ')"; else echo "  $c  not created"; fi
  done
  echo "── processes and listening addresses"
  local p; for p in "api:$API_PORT" "frontend:$FE_PORT" "callback:$CB_PORT" "postgres:$PG_PORT" "redis:$REDIS_PORT"; do
    local at; at="$(lsof -nP -iTCP:"${p##*:}" -sTCP:LISTEN 2>/dev/null | awk 'NR>1 {print $9}' | sort -u | tr '\n' ' ' || true)"; echo "  ${p%%:*}  ${at:-NOT LISTENING}"
  done
  echo "  worker  $(pgrep -f -- "services/worker/src/./index.ts $MARK\$" >/dev/null 2>&1 && echo running || echo "not running")"
  if [ -n "$(scheduler_pid)" ]; then echo "  scheduler  running (provider-free: ops alerts, retention, risk housekeeping; no provider job)"
  elif pgrep -f "services/scheduler/src" >/dev/null 2>&1; then echo "  scheduler  a scheduler this launcher did not start is RUNNING (it must not be)"
  elif scheduler_on; then echo "  scheduler  NOT RUNNING (switched on: it starts at the next 'up')"; else echo "  scheduler  not running (off)"; fi
  echo "  trader bot  runs inside the API while the platform owner's \"Telegram signals bot\" hub connection is enabled (Integration Hub)"
  echo "  ledger export  $(pgrep -f -- "scripts/ops/ledger-news-export.ts .*$MARK\$" >/dev/null 2>&1 && echo "running ($(ledger_mode))" || echo "not running ($(ledger_mode))")"
  echo "── API"; echo "  $(curl -fs -m 3 "http://127.0.0.1:$API_PORT/health" || echo "not answering")"
  echo "  readiness (/health/ready): $(curl -s -m 5 "http://127.0.0.1:$API_PORT/health/ready" || echo "not answering")"   # Phase C: database, Redis and migrations at head
  echo "  supervision: $(c=0; for x in api worker scheduler frontend backup audit-verify; do ! sup_installed "$x" || { c=$((c + 1)); printf '%s ' "$x"; }; done; [ "$c" -gt 0 ] && echo "(launchd; supervise-status for details)" || echo "none (services run under nohup; supervise-install prints the plan)")"
  if docker inspect "$PGC" >/dev/null 2>&1 && pg_ready 2>/dev/null; then
    echo "── database $DB"
    local want; want="$(node -e 'console.log(require("./packages/database/drizzle/meta/_journal.json").entries.length)')"
    pgq -At <<SQL | sed 's/^/  /'
select 'migrations applied: ' || count(*) || ' of $want in the repository' from drizzle.__drizzle_migrations;
select 'accounts: ' || coalesce(string_agg(role || '=' || n, ', '), 'none') from (select role::text as role, count(*) n from users group by role order by role) x;
select 'provider connections: ' || count(*) from integration_instances;
select 'stored credential versions: ' || count(*) || coalesce(' (by vault key: ' || (select string_agg(key_id || '=' || n, ', ') from (select key_id, count(*) n from integration_credentials group by key_id) k) || ')', '') from integration_credentials;
SQL
  fi
  echo "── credential vault (Keychain service $KC)"
  if kc_has vault-key-ids; then vault_show; else echo "  no key ring yet"; fi
  echo "── broker sign-in callback"
  # "listening" means TWINS' own receiver answered (it names itself); another program holding the port does not count. The API makes the authoritative check before every sign-in.
  if curl -s -m 2 "http://127.0.0.1:$CB_PORT/__twins_callback_ready" 2>/dev/null | grep -q '"receiver":"provider-callback-v1"'; then echo "  $CALLBACK_URL  LISTENING (loopback only). Save exactly this as the redirect URL in the broker's developer console"
  else echo "  $CALLBACK_URL  NOT LISTENING: a broker sign-in cannot return, and the hub will refuse to start one. $(lsof -nP -iTCP:"$CB_PORT" -sTCP:LISTEN 2>/dev/null | awk 'NR==2 {print "Port held by: " $1}')"; fi
  echo "── owner feed"
  local fo; fo="$(feed_owner_id)"
  if [ -n "$fo" ]; then
    local ag; ag="$(agents_state)"
    echo "  feed owner $fo; scanner on (NSE: NIFTY, BANKNIFTY); research agents $([ "$ag" = t ] && echo "ON in the database control (services started after it was set run them)" || echo off); $(pipeline_cmd status)"
    local f; for f in owner-feed.ohlc.json owner-feed.last-price.json; do if [ -f "$FEED_DIR/$f" ]; then echo "  $f  written $(date -u -r "$FEED_DIR/$f" +%Y-%m-%dT%H:%M:%SZ)  $(wc -c <"$FEED_DIR/$f" | tr -d ' ') bytes"; else echo "  $f  not written yet (no refresh has succeeded)"; fi; done
    # option data (owner decision D15): a separate button in the hub; read by the research agents once they are on
    for f in owner-feed.instrument-reference.json owner-feed.quotes.json owner-feed.option-quotes.json owner-feed.option-chain.json; do if [ -f "$FEED_DIR/$f" ]; then echo "  $f  written $(date -u -r "$FEED_DIR/$f" +%Y-%m-%dT%H:%M:%SZ)  $(wc -c <"$FEED_DIR/$f" | tr -d ' ') bytes"; else echo "  $f  not written yet (no option-data refresh has written it)"; fi; done
  else echo "  no feed owner on file (not gated; scanner off)"; fi
  echo "── frontend"; echo "  http://localhost:$FE_PORT   $([ -f "$FE_BUILD/BUILD_INFO" ] && cat "$FE_BUILD/BUILD_INFO")"
  echo "── backend (API, worker, scheduler)"; if [ -f "$BE_BUILD/BUILD_INFO" ]; then echo "  pinned copy $BE_BUILD: $(cat "$BE_BUILD/BUILD_INFO")"; else echo "  runs from the repository WORKING TREE ($ROOT, HEAD $(git -C "$ROOT" rev-parse --short HEAD)$([ -n "$(git -C "$ROOT" status --porcelain -- "${BACKEND_PATHS[@]}" | grep -v "^??")" ] && echo ", with UNCOMMITTED runtime changes: a restart would ship them")); no pinned copy (build-backend)"; fi
}

# ── e-mail (D36): SMTP when its settings are in the Keychain (smtp-host, smtp-port, smtp-user, smtp-password, mail-from; optional smtp-security, mail-from-name, mail-access-code-in-email), else the local OUTBOX folder ───────────────────────────
# The outbox holds verification codes, reset links and invitation codes: it is in the state directory (mode 0700), read with 'outbox', and never leaves this machine.
OUTBOX="$STATE/outbox"
mail_env() {   # call only inside the API's service subshell
  if kc_has smtp-host; then
    export TWINS_MAIL_TRANSPORT=smtp TWINS_SMTP_HOST TWINS_SMTP_PORT TWINS_MAIL_FROM; TWINS_SMTP_HOST="$(kc_get smtp-host)"; TWINS_SMTP_PORT="$(kc_get smtp-port)"; TWINS_MAIL_FROM="$(kc_get mail-from)"
    if kc_has smtp-user; then export TWINS_SMTP_USER TWINS_SMTP_PASSWORD; TWINS_SMTP_USER="$(kc_get smtp-user)"; TWINS_SMTP_PASSWORD="$(kc_get smtp-password)"; fi
    # optional (25 Nov 2026): smtp-security (tls | starttls; default from the port), mail-from-name (default TWINS), mail-access-code-in-email (on | off; default off over SMTP)
    if kc_has smtp-security; then export TWINS_SMTP_SECURITY; TWINS_SMTP_SECURITY="$(kc_get smtp-security)"; fi
    if kc_has mail-from-name; then export TWINS_MAIL_FROM_NAME; TWINS_MAIL_FROM_NAME="$(kc_get mail-from-name)"; fi
    if kc_has mail-access-code-in-email; then export TWINS_MAIL_ACCESS_CODE_IN_EMAIL; TWINS_MAIL_ACCESS_CODE_IN_EMAIL="$(kc_get mail-access-code-in-email)"; fi
  else
    mkdir -p "$OUTBOX"; export TWINS_MAIL_TRANSPORT=outbox TWINS_MAIL_OUTBOX_DIR="$OUTBOX" TWINS_MAIL_FROM="no-reply@twins.invalid"
  fi
}
outbox_cmd() {   # the latest messages, newest last, bodies decoded (they are base64 on disk)
  local n="${1:-3}"; [[ "$n" =~ ^[0-9]{1,2}$ ]] || die "usage: outbox [number of messages]"
  [ -d "$OUTBOX" ] || { echo "no outbox yet (nothing sent, or SMTP is configured)"; return 0; }
  local f; for f in $(ls -1tr "$OUTBOX"/*.eml 2>/dev/null | tail -n "$n"); do
    echo "──── $(basename "$f")"; sed -n '/^To:/p;/^Subject:/p' "$f"
    # the plain-text part only: a text-only message (before 25 Nov 2026) is one base64 body; a newer one is multipart/alternative and its text/plain part is decoded (the HTML part is skipped)
    if grep -q '^Content-Type: multipart/alternative' "$f"; then
      awk 'BEGIN{inpart=0; body=0} /^--twins-/{inpart=0; body=0; next} /^Content-Type: text\/plain/{inpart=1; next} inpart && /^\r?$/{body=1; next} inpart && body' "$f" | tr -d '\r' | base64 -d 2>/dev/null
    else
      awk 'BEGIN{b=0} /^\r?$/{b=1; next} b' "$f" | tr -d '\r' | base64 -d 2>/dev/null
    fi; echo
  done
}
setup_code() { ( clean_env; base_env; export V_OWNER; V_OWNER="$(db_url owner)"; exec "$TSX" scripts/ops/local-persistent/setup-code.ts ); }

# ── accounts (interactive; the password is typed by the person, never passed as an argument or printed) ─────────────────────────────────
admin_init() { ( clean_env; base_env; export TWINS_AUTH_DATABASE_URL; TWINS_AUTH_DATABASE_URL="$(db_url auth)"; exec "$TSX" scripts/ops/local-persistent/account.ts admin-init ); }
user_add() { ( clean_env; base_env; export TWINS_LOCAL_API_URL="http://127.0.0.1:$API_PORT"; exec "$TSX" scripts/ops/local-persistent/account.ts user-add ); }

# ── checks, backup, restore ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
# R-1: pins ONE COMMITTED state. Refused while the runtime code has uncommitted changes, so what runs is always a named commit. The copy is made from `git archive HEAD` (never from the
# working tree), and the repository's installed node_modules are copied in (their workspace links are relative, so they resolve inside the copy). The previous copy is kept as
# backend.prev for a rollback (`mv`). Nothing restarts here: the copy is used at the next `up` or restart-api, which needs the owner's yes like any restart.
build_backend() {
  disk_preflight build-backend
  local dirty; dirty="$(git -C "$ROOT" status --porcelain -- "${BACKEND_PATHS[@]}" 2>/dev/null | grep -v '^??' || true)"
  [ -z "$dirty" ] || die "the runtime code has uncommitted changes ($(printf '%s\n' "$dirty" | wc -l | tr -d ' ') files): commit them first, then build (a pinned backend is one commit)"
  local head tmp="$BE_BUILD.new"; head="$(git -C "$ROOT" rev-parse --short HEAD)"
  rm -rf "$tmp"; mkdir -p "$tmp"
  git -C "$ROOT" archive --format=tar HEAD -- "${BACKEND_PATHS[@]}" | tar -x -C "$tmp"
  rsync -a --delete "$ROOT/node_modules/" "$tmp/node_modules/"
  ( cd "$tmp" && "$tmp/node_modules/.bin/tsx" -e 'import("@twins/database").then(() => process.exit(0), () => process.exit(1))' ) || { rm -rf "$tmp"; die "the copy cannot load its own packages; nothing was changed"; }
  printf 'built %s from %s (committed; %s)\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$head" "$(git -C "$ROOT" log -1 --format=%s HEAD | cut -c1-80)" >"$tmp/BUILD_INFO"
  if [ -d "$BE_BUILD" ]; then rm -rf "$BE_BUILD.prev"; mv "$BE_BUILD" "$BE_BUILD.prev"; fi
  mv "$tmp" "$BE_BUILD"
  echo "pinned backend: $(cat "$BE_BUILD/BUILD_INFO")"; echo "the services use it from the next 'up' or restart-api (each needs the owner's yes); previous copy: $([ -d "$BE_BUILD.prev" ] && echo "$BE_BUILD.prev" || echo none)"
}
verify_db() { ( clean_env; base_env; cd "$(be_root)"; export V_OWNER V_APP V_AUTH V_PLATFORM V_SYSTEM; V_OWNER="$(db_url owner)"; V_APP="$(db_url app)"; V_AUTH="$(db_url auth)"; V_PLATFORM="$(db_url platform)"; V_SYSTEM="$(db_url system)"; ! kc_has pg-trader_bot || { export V_TRADER_BOT; V_TRADER_BOT="$(db_url trader_bot)"; }; exec "$TSX" scripts/ops/local-persistent/verify-db.ts ); }
# ONLY_KEY=<id> opens with that single key instead of the whole ring (used to prove that a credential needs the key it was sealed with).
vault_check() { local db="${1:-$DB}" only="${ONLY_KEY:-}"; ( clean_env; base_env; export V_OWNER; V_OWNER="$(db_url owner "$db")"; vault_env; [ -z "$only" ] || { TWINS_SECRET_KEYS="{\"$only\":\"$(kc_get "vault-key.$only")\"}"; TWINS_SECRET_ACTIVE_KEY="$only"; }; exec "$TSX" scripts/ops/local-persistent/vault-check.ts "$db" ); }
# Phase C (BE-26): every backup, by hand or scheduled, ends by writing $STATE/status/backup.json (ok, epoch, last_ok_epoch: the keys the scheduler's ops.backup.* rules read), a failure too
# (last_ok_epoch survives it). The dump is also proved READABLE (pg_restore --list) before it counts.
backup() {
  local rc=0 out; out="$BACKUPS/twins-$INSTANCE-$(date -u +%Y%m%dT%H%M%SZ).dump"
  ( backup_run "$out" ) || rc=$?
  if [ "$rc" -eq 0 ]; then backup_status --ok --file "$(basename "$out")" --bytes "$(wc -c <"$out" | tr -d ' ')"
  else rm -f "$out.partial"; backup_status --failed --step "$([ "$rc" -eq 3 ] && echo disk_guard || echo "exit_$rc")"; echo "twins-local: BACKUP FAILED (exit $rc); the status file records it" >&2; fi
  return "$rc"
}
backup_run() {
  disk_preflight backup
  umask 077; mkdir -p "$BACKUPS"; local out="$1"
  docker exec "$PGC" pg_dump -Fc -U "$OWNER" -d "$DB" >"$out.partial"; [ -s "$out.partial" ] || die "the dump is empty"
  docker exec -i "$PGC" pg_restore --list <"$out.partial" >/dev/null || die "the dump is not readable by pg_restore"; mv "$out.partial" "$out"
  ( cd "$BACKUPS" && shasum -a 256 "$(basename "$out")" >"$(basename "$out").sha256" )
  { echo "instance $INSTANCE, database $DB, taken $(date -u +%Y-%m-%dT%H:%M:%SZ)"; echo "vault keys needed to read the credentials in this backup (they are in the Keychain, NOT in this backup):"; vault_show; } >"$out.keys.txt"
  echo "wrote $out ($(wc -c <"$out" | tr -d ' ') bytes), its .sha256 and .keys.txt"
  echo "this copy is on the same disk as the database, and it is useless without the vault key in your Keychain: keep a copy of both somewhere else"
}
restore_check() {
  local file="${1:-}"; [ -f "$file" ] || die "usage: restore-check <file.dump>"
  disk_preflight restore-check   # the scratch copy needs about as much space as the database itself; for an emergency restore on a nearly full disk: TWINS_DISK_GUARD_OVERRIDE=yes
  [ ! -f "$file.sha256" ] || ( cd "$(dirname "$file")" && shasum -a 256 -c "$(basename "$file").sha256" >/dev/null ) || die "checksum mismatch"
  # The target is ALWAYS the scratch database (a fixed name that can never be the live one); the live database is only read.
  docker exec "$PGC" dropdb -U "$OWNER" --if-exists "$SCRATCH"; docker exec "$PGC" createdb -U "$OWNER" "$SCRATCH"
  docker exec -i "$PGC" pg_restore -U "$OWNER" -d "$SCRATCH" --exit-on-error <"$file"
  local q="select (select count(*) from drizzle.__drizzle_migrations) || ' migrations, ' || (select count(*) from users) || ' accounts, ' || (select count(*) from audit_events) || ' audit events, ' || (select count(*) from integration_instances) || ' connections, ' || (select count(*) from integration_credentials) || ' credential versions, ' || (select count(*) from pg_policies) || ' row-security policies'"
  echo "  live now : $(pgq -Atc "$q")"; echo "  restored : $(PGDB=$SCRATCH pgq -Atc "$q")"
  echo "  credentials in the restored copy, opened with the Keychain key ring:"; vault_check "$SCRATCH" | sed 's/^/    /'
  echo "scratch database $SCRATCH left in place for inspection; remove it with: restore-drop"
}
restore_drop() { docker exec "$PGC" dropdb -U "$OWNER" --if-exists "$SCRATCH"; echo "dropped $SCRATCH"; }
# ── GR-11 end-to-end canary (Phase 8 step 11). Synthetic data on a THROWAWAY PostgreSQL: its own tmpfs container on a random loopback port, named twins_canary, removed afterwards.
#    The live database, Redis, the providers and the network are never used (scripts/ops/canary.ts refuses any database not named twins_canary*, or one holding a user it did not create).
#    The result goes to $STATE/status/canary.json, which the API serves to Operations when it runs with TWINS_STATUS_DIR (set by start_api). Running it on a schedule is the owner's decision.
canary_cmd() {
  local c="twins-canary-$INSTANCE" pw port rc=0 status_dir="$STATE/status" cc; cc="$(code_commit)"
  pw="$(openssl rand -hex 24)"; mkdir -p "$status_dir"; chmod 700 "$status_dir"
  docker rm -f "$c" >/dev/null 2>&1 || true
  docker run -d --name "$c" --tmpfs /var/lib/postgresql/data:rw,size=1g -e POSTGRES_USER=twins_canary -e POSTGRES_DB=twins_canary --env-file <(printf 'POSTGRES_PASSWORD=%s\n' "$pw") -p 127.0.0.1::5432 postgres:16-alpine >/dev/null || die "could not start the canary's throwaway database"
  wait_for "the canary database" docker exec "$c" pg_isready -q -h 127.0.0.1 -U twins_canary -d twins_canary
  port="$(docker port "$c" 5432/tcp | head -1 | sed 's/.*://')"; [ -n "$port" ] || { docker rm -f "$c" >/dev/null 2>&1; die "the canary database has no port"; }
  ( clean_env; export LIVE_TRADING=false NODE_ENV=production TWINS_CANARY_DATABASE_URL="postgresql://twins_canary:${pw}@127.0.0.1:${port}/twins_canary" TWINS_CODE_COMMIT="$cc"
    cd "$(be_root)" && "$TSX" scripts/ops/canary.ts --status-dir "$status_dir" ) || rc=$?
  docker rm -f "$c" >/dev/null 2>&1 || true
  echo "canary: exit $rc (0 passed, 1 failed, 2 refused); result in $status_dir/canary.json"; return "$rc"
}
# ── host PostgreSQL client tools (25 Nov 2026). `backup` and `restore-check` deliberately use the tools INSIDE the database container (always the server's exact version);
#    the host tools are for operators and for the integration tests that call pg_dump. A client of the SAME MAJOR version as the server is required: a newer pg_dump writes settings
#    (transaction_timeout, from 17) that a 16 server refuses on restore. Nothing here prints a credential; the connection check uses pg_isready, which needs none.
pg_host_bin() {   # the directory holding the host's pg_dump of the server's major version: PATH first, then the Homebrew keg-only formula (Apple silicon, then Intel)
  local major="${1:-16}" d
  for d in "$(dirname "$(command -v pg_dump 2>/dev/null || echo /nonexistent/x)")" "/opt/homebrew/opt/postgresql@$major/bin" "/usr/local/opt/postgresql@$major/bin" "/opt/homebrew/opt/libpq/bin" "/usr/local/opt/libpq/bin"; do
    [ -x "$d/pg_dump" ] && [[ "$("$d/pg_dump" --version 2>/dev/null)" =~ \)\ $major\. ]] && { echo "$d"; return 0; }
  done
  return 1
}
pg_tools_cmd() {
  local server major bin t missing=0
  server="$(docker exec "$PGC" postgres --version 2>/dev/null | awk '{print $3}')" || true
  [ -n "$server" ] || die "the database container $PGC is not running: start the instance first (up)"
  major="${server%%.*}"; echo "server: PostgreSQL $server in container $PGC (backup and restore-check use the container's own tools)"
  if ! bin="$(pg_host_bin "$major")"; then
    echo "host client tools: NOT FOUND for major version $major"
    echo "  install (no server is started, nothing is linked over other tools):  brew install postgresql@$major"
    echo "  then open a new terminal, or add to PATH:  /opt/homebrew/opt/postgresql@$major/bin"; return 1
  fi
  echo "host client tools: $bin"
  for t in psql pg_dump pg_restore pg_isready createdb dropdb; do
    if [ -x "$bin/$t" ]; then printf '  %-11s %s\n' "$t" "$("$bin/$t" --version)"; else printf '  %-11s MISSING\n' "$t"; missing=1; fi
  done
  case ":$PATH:" in *":$bin:"*) echo "  on PATH: yes";; *) echo "  on PATH: no (this shell); add $bin to PATH, or open a new login shell";; esac
  "$bin/pg_isready" -h 127.0.0.1 -p "$PG_PORT" -d "$DB" >/dev/null 2>&1 && echo "  pg_isready 127.0.0.1:$PG_PORT/$DB: accepting connections" || { echo "  pg_isready 127.0.0.1:$PG_PORT/$DB: NOT accepting connections"; missing=1; }
  return "$missing"
}
destroy() {   # verification instances only: it can never be pointed at the real one
  [[ "$INSTANCE" == verify* ]] || die "destroy is refused for instance '$INSTANCE': it exists only for throwaway verification instances"
  stop_services; docker rm -f "$PGC" "$RDC" >/dev/null 2>&1 || true; docker volume rm "$PGV" "$RDV" >/dev/null 2>&1 || true
  while security delete-generic-password -s "$KC" >/dev/null 2>&1; do :; done
  case "$STATE" in "$HOME/.twins-local/verify"*) rm -rf "$STATE";; esac
  echo "verification instance '$INSTANCE' removed (containers, volumes, Keychain items, state directory)"
}

# Phase C operations (supervision, scheduled backup, retention, off-host copy, restore rehearsal, audit verification, Redis memory cap): tools/local-persistent/twins-local-ops.sh
# shellcheck source=tools/local-persistent/twins-local-ops.sh
. "$ROOT/tools/local-persistent/twins-local-ops.sh"

case "${1:-}" in
  up) up;; down) down;; status) status;; restart-api) restart_api;; build-frontend) build_frontend;; build-backend) build_backend;; restart-frontend) restart_frontend;;
  admin-init) admin_init;; user-add) user_add;; rotate-key) rotate_key;; verify-db) verify_db;; vault-check) vault_check "${2:-$DB}";;
  feed-owner) feed_owner_cmd "${2:-}";; feed-coholders) feed_coholders_cmd "${2:-}";; pending-migrations) pending_migrations;; agents) agents_cmd "${2:-}" "${3:-}" "${4:-}";; pipeline) pipeline_cmd "${2:-}" "${3:-}" "${4:-}";; scheduler) scheduler_cmd "${2:-}" "${3:-}" "${4:-}";; web-crawl) web_crawl_cmd "${2:-}" "${3:-}" "${4:-}";; ledger-export) ledger_export_cmd "${2:-}" "${3:-}" "${4:-}";; telegram-capture) telegram_capture_cmd "${2:-}";;
  backup) backup;; restore-check) restore_check "${2:-}";; restore-drop) restore_drop;; destroy) destroy;;
  setup-code) setup_code;; outbox) outbox_cmd "${2:-3}";; pg-tools) pg_tools_cmd;; canary) canary_cmd;;
  disk) DISK_LEVEL=UNKNOWN; disk_line;;
  supervise-install) shift; supervise_install_cmd "$@";; supervise-uninstall) shift; supervise_uninstall_cmd "$@";; supervise-status) supervise_status_cmd;; serve) serve_cmd "${2:-}";;
  backup-scheduled) backup_scheduled_cmd;; backup-prune) backup_prune_cmd "${2:-}";; offhost-backup) offhost_backup_cmd;; restore-rehearsal) restore_rehearsal_cmd "${2:-}";; audit-verify) audit_verify_cmd;;
  *) awk 'NR > 1 && /^#$/ && ++n == 2 { exit } NR > 1 { sub(/^# ?/, ""); print }' "${BASH_SOURCE[0]}"; exit 2;;   # the title and the whole command list (up to the second bare "#")
esac
