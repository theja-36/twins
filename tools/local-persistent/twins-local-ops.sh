# shellcheck shell=bash
# TWINS persistent local environment: Phase C operations (supervision, scheduled backup, retention, off-host copy, restore rehearsal, audit verification, Redis memory cap).
# SOURCED by twins-local.sh (never run on its own): it uses that script's variables (INSTANCE, STATE, LOGS, BACKUPS, PGC, RDC, DB, OWNER, MARK, TSX, ROOT ...) and functions.
# Nothing here is called by `up` except the Redis memory cap (redis_tune) and the supervised start/stop hooks, which do nothing unless the owner installed supervision.
# Docs: docs/twins/RUNBOOK_OPERATIONS.md, docs/twins/PHASEC_INFRA_RECOVERY.md.

# ── Redis memory cap (Phase C item 6) ───────────────────────────────────────────────────────────────────────────────────────────────────
# BullMQ REQUIRES maxmemory-policy noeviction: an evicting policy would silently drop queue keys (jobs, locks). With noeviction a full Redis REFUSES new writes (an enqueue fails and the
# PostgreSQL outbox keeps the message; the reconciler re-enqueues it later), which is loud instead of lossy. The cap keeps a runaway queue from eating the Mac's memory. Default 512mb
# (the queues hold ids only; finished jobs are bounded by queue-retention-v1); override with TWINS_REDIS_MAXMEMORY (e.g. 768mb). A NEW container gets it on its command line; an existing
# one gets it at each `up` by CONFIG SET (not persisted by Redis itself), and only when Redis currently uses less than half of the cap (a cap below the data would refuse every write).
REDIS_MAXMEMORY="${TWINS_REDIS_MAXMEMORY:-512mb}"
[[ "$REDIS_MAXMEMORY" =~ ^[1-9][0-9]{1,4}mb$ ]] || die "TWINS_REDIS_MAXMEMORY must look like 512mb (64mb to 99999mb)"
redis_cli() { { printf 'AUTH default %s\n' "$(kc_get redis)"; cat; } | docker exec -i "$RDC" redis-cli 2>/dev/null | tail -n +2; }
redis_tune() {
  local used cap; cap=$(( ${REDIS_MAXMEMORY%mb} * 1048576 ))
  used="$(printf 'INFO memory\n' | redis_cli | tr -d '\r' | sed -n 's/^used_memory:\([0-9]*\)$/\1/p')"
  if [ -z "$used" ]; then echo "  Redis memory cap: NOT applied (INFO memory unreadable)"; return 0; fi
  if [ "$used" -ge $(( cap / 2 )) ]; then echo "  Redis memory cap: NOT applied: Redis already uses $(( used / 1048576 )) MiB, more than half of $REDIS_MAXMEMORY (set TWINS_REDIS_MAXMEMORY higher)"; return 0; fi
  printf 'CONFIG SET maxmemory %s\nCONFIG SET maxmemory-policy noeviction\n' "$REDIS_MAXMEMORY" | redis_cli >/dev/null
  echo "  Redis memory cap: maxmemory $REDIS_MAXMEMORY, policy noeviction (in use: $(( used / 1048576 )) MiB)"
}

# ── launchd supervision (Phase C item 2; owner decision OD-5 / IN-04) ───────────────────────────────────────────────────────────────────
# Templates: tools/local-persistent/launchd/com.twins.<component>.plist.template. Installed ONLY by `supervise-install --yes`, which the owner runs; `up` never installs anything.
# Once installed, `up` starts the four services THROUGH launchd (bootstrap + kickstart) and `down` boots them out, so the two never fight over a process.
LA_DIR="$HOME/Library/LaunchAgents"; SUP_SERVICES=(api worker scheduler frontend); SUP_TIMERS=(backup audit-verify)
sup_label() { printf 'com.twins.%s.%s' "$INSTANCE" "$1"; }
sup_plist() { printf '%s/%s.plist' "$LA_DIR" "$(sup_label "$1")"; }
sup_domain() { printf 'gui/%s' "$(id -u)"; }
sup_installed() { [ -f "$(sup_plist "$1")" ]; }
sup_loaded() { launchctl print "$(sup_domain)/$(sup_label "$1")" >/dev/null 2>&1; }
# start_<service> calls this first: under supervision the service is (re)started by launchd and the caller only waits for it. Returns 1 when not supervised (start as before).
sup_start() {
  sup_installed "$1" || return 1
  sup_loaded "$1" || launchctl bootstrap "$(sup_domain)" "$(sup_plist "$1")" || die "launchd refused to load $(sup_plist "$1")"
  launchctl kickstart -k "$(sup_domain)/$(sup_label "$1")" >/dev/null || die "launchd could not start $(sup_label "$1")"
  return 0
}
# stop_services calls this first: a supervised service is booted out (launchd sends SIGTERM, waits ExitTimeOut, and does not restart it). The plist stays installed for the next `up`.
sup_stop_all() { local c; for c in "${SUP_SERVICES[@]}"; do if sup_installed "$c" && sup_loaded "$c"; then launchctl bootout "$(sup_domain)/$(sup_label "$c")" >/dev/null 2>&1 || true; fi; done; }
sup_describe() {
  case "$1" in
    api) echo "the API (apps/api) on 127.0.0.1:$API_PORT; restarted by launchd when it crashes";;
    worker) echo "the worker (services/worker); restarted by launchd when it crashes";;
    scheduler) echo "the scheduler, PROVIDER-FREE (only while 'scheduler' is on; otherwise it exits 0 and stays stopped)";;
    frontend) echo "the web app on http://localhost:$FE_PORT; restarted by launchd when it crashes";;
    backup) echo "DAILY 19:05 local: backup-scheduled (dump, checksum, readable-dump check, status file; prune only if TWINS_BACKUP_KEEP_DAYS is set; off-host only if configured)";;
    audit-verify) echo "DAILY 19:35 local: audit-verify (read-only audit-chain verification, status file audit-verify.json)";;
  esac
}
sup_parse() {   # sets SUP_YES, SUP_AT_LOGIN, SUP_LIST from the command's arguments
  SUP_YES=no; SUP_AT_LOGIN=false; SUP_LIST=()
  local a; for a in "$@"; do
    case "$a" in --yes) SUP_YES=yes;; --at-login) SUP_AT_LOGIN=true;; api|worker|scheduler|frontend|backup|audit-verify) SUP_LIST+=("$a");; services) SUP_LIST+=("${SUP_SERVICES[@]}");; "") ;; *) die "unknown argument '$a' (components: api worker scheduler frontend backup audit-verify, or 'services'; flags: --yes --at-login)";; esac
  done
}
supervise_install_cmd() {
  sup_parse "$@"; [ "${#SUP_LIST[@]}" -gt 0 ] || SUP_LIST=("${SUP_SERVICES[@]}")
  local c extra=""
  # retention for the backup timer: copied from THIS shell's environment into the plist only when the owner set it (unset = keep every backup)
  [ -z "${TWINS_BACKUP_KEEP_DAYS:-}" ] || extra+="\n    <key>TWINS_BACKUP_KEEP_DAYS</key><string>${TWINS_BACKUP_KEEP_DAYS//[^0-9]/}</string>"
  [ -z "${TWINS_BACKUP_KEEP_FLOOR:-}" ] || extra+="\n    <key>TWINS_BACKUP_KEEP_FLOOR</key><string>${TWINS_BACKUP_KEEP_FLOOR//[^0-9]/}</string>"
  [ "${TWINS_BACKUP_PRUNE_APPLY:-}" != yes ] || extra+="\n    <key>TWINS_BACKUP_PRUNE_APPLY</key><string>yes</string>"
  echo "launchd supervision for instance '$INSTANCE' (repository $ROOT):"
  for c in "${SUP_LIST[@]}"; do echo "  $(sup_label "$c")  ->  $(sup_plist "$c")"; echo "      $(sup_describe "$c")"; done
  echo "  services start at login: $SUP_AT_LOGIN$([ "$SUP_AT_LOGIN" = true ] || echo " (they start with 'up'; add --at-login to also start them when you log in)")"
  echo "  logs: $LOGS/<component>.log (service) and $LOGS/launchd-<component>.log (launchd)"
  echo "  backup retention: ${TWINS_BACKUP_KEEP_DAYS:+keep ${TWINS_BACKUP_KEEP_DAYS} days (prune $([ "${TWINS_BACKUP_PRUNE_APPLY:-}" = yes ] && echo applied || echo "DRY RUN only"))}${TWINS_BACKUP_KEEP_DAYS:-every backup is kept (TWINS_BACKUP_KEEP_DAYS not set)}"
  if [ "$SUP_YES" != yes ]; then echo "DRY RUN: nothing was installed or changed. To install exactly this: bash tools/local-persistent/twins-local.sh supervise-install --yes $*"; return 0; fi
  [ "$(uname -s)" = Darwin ] || die "launchd supervision is for macOS only"
  ( umask 077; mkdir -p "$LOGS" ); umask 022; mkdir -p "$LA_DIR"
  for c in "${SUP_LIST[@]}"; do
    local tpl="$ROOT/tools/local-persistent/launchd/com.twins.$c.plist.template" tmp; tmp="$(mktemp "${TMPDIR:-/tmp}/twins-plist.XXXXXX")"
    [ -f "$tpl" ] || die "template missing: $tpl"
    sed -e "s#@ROOT@#$ROOT#g; s#@LOGS@#$LOGS#g; s#@INSTANCE@#$INSTANCE#g; s#@LABEL@#$(sup_label "$c")#g; s#@RUNATLOAD@#$SUP_AT_LOGIN#g; s#@EXTRAENV@#$extra#g" "$tpl" >"$tmp"
    plutil -lint "$tmp" >/dev/null || { rm -f "$tmp"; die "the rendered plist for $c is not valid; nothing installed for it"; }
    ! sup_loaded "$c" || launchctl bootout "$(sup_domain)/$(sup_label "$c")" >/dev/null 2>&1 || true
    chmod 644 "$tmp"; mv "$tmp" "$(sup_plist "$c")"
    launchctl bootstrap "$(sup_domain)" "$(sup_plist "$c")" || die "launchd refused to load $(sup_plist "$c")"
    echo "installed and loaded $(sup_label "$c")"
  done
  echo "done. Services already running keep running; a launchd 'serve' waits for them and takes over only if one stops. 'up' now starts the services through launchd. Check: supervise-status"
}
supervise_uninstall_cmd() {
  sup_parse "$@"; [ "${#SUP_LIST[@]}" -gt 0 ] || SUP_LIST=("${SUP_SERVICES[@]}" "${SUP_TIMERS[@]}")
  local c; echo "remove launchd supervision for instance '$INSTANCE':"
  for c in "${SUP_LIST[@]}"; do echo "  $(sup_label "$c")  $(sup_installed "$c" && echo "installed ($(sup_plist "$c"))" || echo "not installed")"; done
  echo "  a supervised service that is running is STOPPED by this (launchd sends SIGTERM); start it again with 'up' (it then runs without supervision)"
  if [ "$SUP_YES" != yes ]; then echo "DRY RUN: nothing was changed. To remove exactly this: bash tools/local-persistent/twins-local.sh supervise-uninstall --yes $*"; return 0; fi
  for c in "${SUP_LIST[@]}"; do
    ! sup_loaded "$c" || launchctl bootout "$(sup_domain)/$(sup_label "$c")" >/dev/null 2>&1 || true
    if sup_installed "$c"; then rm -f "$(sup_plist "$c")"; echo "removed $(sup_label "$c")"; fi
  done
}
supervise_status_cmd() {
  local c info; echo "launchd supervision for instance '$INSTANCE' (domain $(sup_domain)):"
  for c in "${SUP_SERVICES[@]}" "${SUP_TIMERS[@]}"; do
    if ! sup_installed "$c"; then echo "  $c  not installed"; continue; fi
    if ! sup_loaded "$c"; then echo "  $c  installed, NOT loaded (starts at the next 'up' or login)"; continue; fi
    info="$(launchctl print "$(sup_domain)/$(sup_label "$c")" 2>/dev/null)"
    echo "  $c  loaded; state $(sed -n 's/^\s*state = //p' <<<"$info" | head -1); pid $(sed -n 's/^\s*pid = //p' <<<"$info" | head -1 | grep . || echo -); last exit $(sed -n 's/^\s*last exit code = //p' <<<"$info" | head -1 | grep . || echo -); runs $(sed -n 's/^\s*runs = //p' <<<"$info" | head -1 | grep . || echo 0)"
  done
}

# ── serve: one service in the FOREGROUND, for launchd ───────────────────────────────────────────────────────────────────────────────────
# The same clean environment, Keychain secrets and pinned backend as `up` (the run_* / *_exec functions of twins-local.sh), but in the foreground and exec'd, so launchd's process IS the service.
# If the same service is already running outside launchd (started by `up` before supervision was installed), serve WAITS for it to end and only then starts: one copy, and a supervised
# takeover when that copy dies. The service log is moved aside once it passes 50 MiB (one earlier generation kept).
svc_running() {
  case "$1" in
    api) pgrep -f -- "apps/api/src/./index.ts $MARK\$" >/dev/null 2>&1;; worker) pgrep -f -- "services/worker/src/./index.ts $MARK\$" >/dev/null 2>&1;;
    scheduler) [ -n "$(scheduler_pid)" ];; frontend) [ -n "$(frontend_pids)" ];;
  esac
}
svc_log_trim() { local f="$LOGS/$1.log"; if [ -f "$f" ] && [ "$(stat -f %z "$f" 2>/dev/null || echo 0)" -gt $(( 50 * 1048576 )) ]; then mv "$f" "$f.prev"; fi; }
serve_cmd() {
  local c="${1:-}"
  case "$c" in api|worker|scheduler|frontend) ;; *) die "usage: serve api|worker|scheduler|frontend (run by launchd; see supervise-install)";; esac
  if [ "$c" = scheduler ] && ! scheduler_on; then echo "$(date -u +%FT%TZ) scheduler is off for '$INSTANCE': not started (exit 0, so launchd leaves it stopped)"; exit 0; fi
  umask 077; mkdir -p "$LOGS"
  docker info >/dev/null 2>&1 || die "Docker is not running (launchd retries in 30 s)"
  if [ "$c" != frontend ]; then pg_ready && redis_ready || die "PostgreSQL or Redis is not ready (launchd retries in 30 s)"; fi
  if svc_running "$c"; then echo "$(date -u +%FT%TZ) $c is already running outside launchd: waiting for it to stop before taking over"; while svc_running "$c"; do sleep 15; done; fi
  svc_log_trim "$c"; echo "$(date -u +%FT%TZ) serve $c (launchd, instance $INSTANCE)"
  case "$c" in api) api_exec "";; worker) worker_exec "";; scheduler) scheduler_exec "";; frontend) frontend_exec "";; esac
}

# ── backups: status file, retention, off-host copy, schedule (Phase C item 3) ─────────────────────────────────────────────────────────────
backup_local() { local kd="${KEEP_DAYS_IN:-}" kf="${KEEP_FLOOR_IN:-}"; ( clean_env; export TWINS_BACKUP_KEEP_DAYS="$kd" TWINS_BACKUP_KEEP_FLOOR="$kf"; cd "$ROOT"; exec "$TSX" scripts/ops/local-persistent/backup-local.ts "$@" ); }
backup_status() { backup_local status --dir "$STATE/status" "$@" || echo "twins-local: WARNING: the backup status file could not be written" >&2; }
# backup-prune [--apply]: local-backup-retention-v1. Keeps EVERYTHING unless the owner set TWINS_BACKUP_KEEP_DAYS; a dry run (a list) unless --apply.
backup_prune_cmd() { case "${1:-}" in ""|--apply) ;; *) die "usage: backup-prune [--apply]";; esac; KEEP_DAYS_IN="${TWINS_BACKUP_KEEP_DAYS:-}" KEEP_FLOOR_IN="${TWINS_BACKUP_KEEP_FLOOR:-}" backup_local prune --dir "$BACKUPS" ${1:+"$1"}; }
# Off-host copy (O4): ONLY when the owner configured a destination: $STATE/offhost.env (mode 0600, non-secret settings: TWINS_BACKUP_S3_ENDPOINT, TWINS_BACKUP_S3_BUCKET, optional
# TWINS_BACKUP_S3_REGION, TWINS_BACKUP_AGE_RECIPIENT (a PUBLIC age key), optional TWINS_BACKUP_ENV_NAME) and the two Keychain items offhost-s3-access-key-id / offhost-s3-secret-access-key.
# No destination is ever assumed. The pipeline is scripts/ops/offhost-backup.ts (packages/backup): dump, bundle, encrypt to the recipient, upload, re-download and re-checksum; its status is offhost-backup.json.
OFFHOST_ENV="$STATE/offhost.env"
offhost_configured() { [ -f "$OFFHOST_ENV" ] && kc_has offhost-s3-access-key-id && kc_has offhost-s3-secret-access-key; }
offhost_backup_run() {
  [ "$(stat -f %Lp "$OFFHOST_ENV")" = 600 ] || die "$OFFHOST_ENV must be mode 0600"
  ( clean_env; base_env
    local k v; while IFS='=' read -r k v; do case "$k" in TWINS_BACKUP_S3_ENDPOINT|TWINS_BACKUP_S3_BUCKET|TWINS_BACKUP_S3_REGION|TWINS_BACKUP_AGE_RECIPIENT|TWINS_BACKUP_ENV_NAME) export "$k=$v";; ''|\#*) ;; *) echo "twins-local: ignored unknown setting '$k' in $OFFHOST_ENV" >&2;; esac; done <"$OFFHOST_ENV"
    export TWINS_BACKUP_S3_ACCESS_KEY_ID TWINS_BACKUP_S3_SECRET_ACCESS_KEY TWINS_BACKUP_DATABASE_URL; TWINS_BACKUP_S3_ACCESS_KEY_ID="$(kc_get offhost-s3-access-key-id)"; TWINS_BACKUP_S3_SECRET_ACCESS_KEY="$(kc_get offhost-s3-secret-access-key)"; TWINS_BACKUP_DATABASE_URL="$(db_url owner)"
    export TWINS_BACKUP_PG_CONTAINER="$PGC" TWINS_BACKUP_STATUS_DIR="$STATE/status" TWINS_BACKUP_SPOOL_DIR="$STATE/offhost-spool" TWINS_BACKUP_MANIFEST_LOG="$STATE/offhost-manifest.jsonl" TWINS_BACKUP_ANCHOR_FILE="$STATE/audit/audit-anchor.json" TWINS_BACKUP_REPO_DIR="$(be_root)"
    umask 077; mkdir -p "$STATE/offhost-spool" "$STATE/audit"; cd "$(be_root)"; exec "$(be_root)/node_modules/.bin/tsx" scripts/ops/offhost-backup.ts backup )
}
offhost_backup_cmd() { offhost_configured || { echo "off-host backup: NOT CONFIGURED (owner decision O4: a destination in $OFFHOST_ENV and the two Keychain items; see docs/twins/RUNBOOK_OPERATIONS.md). Nothing was sent."; return 0; }; offhost_backup_run; }
# backup-scheduled: what the launchd timer runs. The local backup (with its status file) always; the prune only per the owner's setting; the off-host copy only if configured.
# Exit: the local backup's code if it failed, else 4 if the off-host copy failed, else 0.
backup_scheduled_cmd() {
  local rc=0 orc=0; echo "── $(date -u +%FT%TZ) scheduled backup, instance $INSTANCE"
  ( backup ) || rc=$?
  if [ "$rc" -eq 0 ] && [ -n "${TWINS_BACKUP_KEEP_DAYS:-}" ]; then backup_prune_cmd $([ "${TWINS_BACKUP_PRUNE_APPLY:-}" = yes ] && echo --apply) || echo "twins-local: WARNING: the retention prune failed (backups are kept)" >&2; fi
  if [ "$rc" -eq 0 ]; then ( offhost_backup_cmd ) || orc=$?; fi
  [ "$orc" -eq 0 ] || echo "twins-local: the off-host copy FAILED (exit $orc); its status is in $STATE/status/offhost-backup.json" >&2
  [ "$rc" -ne 0 ] && return "$rc"; [ "$orc" -ne 0 ] && return 4; return 0
}

# ── audit-chain verification (Phase C item 9; BE-25) ───────────────────────────────────────────────────────────────────────────────────
# Read-only, as the database owner (it reads the chain tables, triggers and heads; it writes nothing in the database). The anchor file (earlier verified chain heads, kept OUTSIDE the database:
# a rewritten history no longer matches it) and the status file live in the state directory. The status file is what the scheduler's ops.audit.* rules and Operations read.
audit_verify_cmd() {
  umask 077; mkdir -p "$STATE/status" "$STATE/audit"
  ( clean_env; base_env; export DATABASE_URL; DATABASE_URL="$(db_url owner)"; cd "$(be_root)"
    exec "$(be_root)/node_modules/.bin/tsx" scripts/ops/verify-audit-chain.ts --require-ddl-watch --anchor-file "$STATE/audit/audit-anchor.json" --status-file "$STATE/status/audit-verify.json" )
}

# ── restore rehearsal (Phase C item 4; extends restore-check, which restores into a scratch database ON THE LIVE SERVER) ─────────────────
# restore-rehearsal [<file.dump>]: the newest backup (or the one named) into a THROWAWAY PostgreSQL 16 container (tmpfs, random loopback port, random password, its own name), the role
# scripts applied as on `up`, then verify-db against it, a table-by-table row-count comparison with the live database, and the vault check of its credentials with the Keychain key ring.
# The container is removed afterwards whatever happened. The live database is only READ (row counts and the role names). Result and timing (an RTO measure): status/restore-rehearsal.json.
restore_rehearsal_cmd() {
  local file="${1:-}" rc=0 t0 rcn="twins-rehearsal-$INSTANCE" pw port
  [ -n "$file" ] || file="$(ls -1 "$BACKUPS"/twins-"$INSTANCE"-*.dump 2>/dev/null | sort | tail -1)"
  [ -f "$file" ] || die "no backup to rehearse (usage: restore-rehearsal [<file.dump>]; backups are in $BACKUPS)"
  disk_preflight restore-rehearsal
  pg_ready 2>/dev/null || die "the live database is not running (it is read for the role names and the row-count comparison)"
  [ ! -f "$file.sha256" ] || ( cd "$(dirname "$file")" && shasum -a 256 -c "$(basename "$file").sha256" >/dev/null ) || die "checksum mismatch: $file"
  t0="$(date +%s)"; pw="$(openssl rand -hex 24)"; echo "restore rehearsal of $(basename "$file") into a throwaway container $rcn"
  docker rm -f "$rcn" >/dev/null 2>&1 || true
  ( trap 'docker rm -f "'"$rcn"'" >/dev/null 2>&1 || true' EXIT
    docker run -d --name "$rcn" --label "twins.instance=rehearsal-$INSTANCE" --tmpfs /var/lib/postgresql/data:rw,size=2g -p 127.0.0.1::5432 -e POSTGRES_USER="$OWNER" -e POSTGRES_DB=twins_rehearsal \
      --env-file <(printf 'POSTGRES_PASSWORD=%s\n' "$pw") postgres:16-alpine >/dev/null || die "could not start the throwaway database"
    wait_for "the throwaway database" docker exec "$rcn" pg_isready -q -h 127.0.0.1 -U "$OWNER" -d twins_rehearsal
    port="$(docker port "$rcn" 5432/tcp | head -1 | sed 's/.*://')"; [ -n "$port" ] || die "the throwaway database has no port"
    rq() { docker exec -i "$rcn" psql -U "$OWNER" -d twins_rehearsal -v ON_ERROR_STOP=1 -q "$@"; }
    # the roles the dump's GRANTs and policies name (read from the live server), created here; the four runtime roles get a throwaway password so verify-db can log in as each
    local r rpw="$(openssl rand -hex 24)"
    for r in $(pgq -At -c "select rolname from pg_roles where rolname like 'twins\\_%' and rolname <> '$OWNER' order by 1"); do
      [[ "$r" =~ ^twins_[a-z0-9_]+$ ]] || continue
      printf 'create role %s nologin;\n' "$r" | rq -f - >/dev/null
    done
    for r in "${RUNTIME_ROLES[@]}"; do printf "do \$\$ begin if exists (select 1 from pg_roles where rolname = 'twins_%s') then alter role twins_%s login password '%s'; end if; end \$\$;\n" "$r" "$r" "$rpw" | rq -f - >/dev/null; done
    docker exec -i "$rcn" pg_restore -U "$OWNER" -d twins_rehearsal --exit-on-error <"$file" || die "pg_restore failed"
    local s; s="$(be_root)/infrastructure/staging"
    rq -v app_role=twins_app -f - <"$s/app-role.sql" >/dev/null; rq -v app_role=twins_system -f - <"$s/app-role.sql" >/dev/null; rq -v system_role=twins_system -f - <"$s/system-role.sql" >/dev/null
    rq -v auth_role=twins_auth -f - <"$s/auth-role.sql" >/dev/null; rq -v platform_role=twins_platform -f - <"$s/platform-role.sql" >/dev/null
    if [ -f "$s/trader-bot-role.sql" ] && [ "$(rq -At -c "select count(*) from pg_roles where rolname = 'twins_trader_bot'")" = 1 ]; then rq -v app_role=twins_trader_bot -f - <"$s/app-role.sql" >/dev/null; rq -v trader_bot_role=twins_trader_bot -f - <"$s/trader-bot-role.sql" >/dev/null; fi
    [ ! -f "$s/readiness-role.sql" ] || rq -v app_role=twins_app -f - <"$s/readiness-role.sql" >/dev/null
    local tb; tb="$(rq -At -c "select count(*) from pg_roles where rolname = 'twins_trader_bot'")"
    echo "  restored in $(( $(date +%s) - t0 )) s"
    local u="postgresql://%s:%s@127.0.0.1:$port/twins_rehearsal"
    echo "── verify-db on the restored copy"
    if ! ( clean_env; base_env; cd "$(be_root)"; export V_OWNER V_APP V_AUTH V_PLATFORM V_SYSTEM
      V_OWNER="$(printf "$u" "$OWNER" "$pw")"; V_APP="$(printf "$u" twins_app "$rpw")"; V_AUTH="$(printf "$u" twins_auth "$rpw")"; V_PLATFORM="$(printf "$u" twins_platform "$rpw")"; V_SYSTEM="$(printf "$u" twins_system "$rpw")"
      [ "$tb" != 1 ] || { export V_TRADER_BOT; V_TRADER_BOT="$(printf "$u" twins_trader_bot "$rpw")"; }
      exec "$(be_root)/node_modules/.bin/tsx" scripts/ops/local-persistent/verify-db.ts ) | sed 's/^/  /'; then die "verify-db FAILED on the restored copy"; fi
    echo "── row counts (live now | restored | difference): the live database has moved on since the dump, so only a MISSING table or a restored count above the live one is a finding"
    local cq="select table_name || ' ' || (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from public.%I', table_name), false, true, '')))[1]::text from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1"
    local live rest; live="$(pgq -At -c "$cq")"; rest="$(rq -At -c "$cq")"
    local missing=0 above=0 tables=0 t ln rn
    while read -r t ln; do tables=$((tables + 1)); rn="$(awk -v t="$t" '$1 == t { print $2 }' <<<"$rest")"
      if [ -z "$rn" ]; then echo "  MISSING in the restored copy: $t"; missing=$((missing + 1)); elif [ "$rn" -gt "$ln" ]; then echo "  restored above live: $t ($ln | $rn) (rows pruned since the dump?)"; above=$((above + 1)); fi
    done <<<"$live"
    echo "  $tables tables compared: $missing missing, $above with more rows restored than live, the rest equal or behind (rows written since the dump)"
    printf '%s\n' "$live" | awk '{ s += $2 } END { printf "  rows: live %d", s }'; printf '%s\n' "$rest" | awk '{ s += $2 } END { printf ", restored %d\n", s }'
    [ "$missing" -eq 0 ] || die "tables are missing from the restored copy"
    echo "── credentials in the restored copy, opened with the Keychain key ring"
    if ! ( clean_env; base_env; export V_OWNER; V_OWNER="$(printf "$u" "$OWNER" "$pw")"; vault_env; cd "$(be_root)"; exec "$(be_root)/node_modules/.bin/tsx" scripts/ops/local-persistent/vault-check.ts twins_rehearsal ) | sed 's/^/  /'; then die "the vault check FAILED on the restored copy"; fi
  ) || rc=$?
  docker rm -f "$rcn" >/dev/null 2>&1 || true
  local secs=$(( $(date +%s) - t0 )) epoch; epoch="$(date +%s)"
  umask 077; mkdir -p "$STATE/status"
  local prev; prev="$(sed -n 's/.*"last_ok_epoch":\([0-9]*\).*/\1/p' "$STATE/status/restore-rehearsal.json" 2>/dev/null | head -1 || true)"
  printf '{"ok":%s,"ts":"%s","epoch":%s,"last_ok_epoch":%s,"kind":"restore-rehearsal","seconds":%s,"file":"%s"}\n' "$([ "$rc" -eq 0 ] && echo true || echo false)" "$(date -u +%FT%TZ)" "$epoch" "$([ "$rc" -eq 0 ] && echo "$epoch" || echo "${prev:-null}")" "$secs" "$(basename "$file")" >"$STATE/status/restore-rehearsal.json"
  echo "restore rehearsal: $([ "$rc" -eq 0 ] && echo PASSED || echo "FAILED (exit $rc)") in $secs s (restore + checks; an RTO measure for this database size); throwaway container removed; result in $STATE/status/restore-rehearsal.json"
  return "$rc"
}
