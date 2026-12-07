#!/usr/bin/env bash
# TWINS restore drill (gaps D-15, D-16, SA-10, SA-04; owner decision OD-05). PREPARED, NOT INSTALLED, NEVER RUN BY AN AGENT.
# Proves that the newest LOCAL encrypted backup (backup-vps.sh -> /opt/twins/state/backups/local/twins-vps-<UTC>.dump.age, age-encrypted to the PUBLIC recipient
# TWINS_BACKUP_AGE_RECIPIENT, with a .sha256 next to it) can be decrypted with the owner's age identity and restored, WITHOUT touching the live database:
#   1. pick the newest twins-vps-*.dump.age (or --file), check its .sha256;
#   2. decrypt it with `age -d -i <identity>` into a private work directory (0700) that is always removed;
#   3. start a THROWAWAY postgres:16-alpine container on its own INTERNAL docker network (no published port, no route out, random superuser password that is
#      never printed), create the TWINS role names (NOLOGIN) so row-level-security policies restore, and pg_restore into a database named twins;
#   4. sanity checks: the migration journal count against the release's packages/database/drizzle/meta/_journal.json, row counts of key tables, and (unless
#      --skip-audit-verify) the audit-chain verifier scripts/ops/verify-audit-chain.ts run from the release's twins-app image against the scratch copy;
#   5. write <monitor>/restore-drill.json {ok, ts, epoch, last_ok_epoch, file, migrations, journal, audit, failed_step} (0600) and ALWAYS remove the
#      container, the network and the decrypted dump (trap).
# Where: on the VPS (a throwaway container next to the live stack; the live twins-postgres is never addressed) or on a recovery host with a copy of the backups.
# The age identity (AGE-SECRET-KEY-1...) must NOT stay on the VPS: bring it for the drill (for example on a tmpfs path), pass its path, delete it afterwards.
#
#   restore-drill.sh --identity /run/twins-drill/age-identity.txt [--file <path.dump.age>] [--backup-dir DIR] [--monitor-dir DIR] [--release-dir DIR]
#                    [--app-image twins-app:<tag>] [--pg-image postgres:16-alpine] [--work-dir DIR] [--skip-audit-verify] [--dry-run]
# Exit: 0 drill passed, 1 a step failed (status file says which), 2 usage / configuration.
set -euo pipefail
case "$-" in *x*) echo "refusing to run under xtrace (it could print secrets)" >&2; exit 2;; esac
umask 077

TWINS_ROOT="${TWINS_ROOT:-/opt/twins}"
BACKUP_DIR="$TWINS_ROOT/state/backups/local"; MONITOR_DIR="$TWINS_ROOT/state/monitor"; RELEASE_DIR="$TWINS_ROOT/current"
IDENTITY=""; FILE=""; APP_IMAGE=""; PG_IMAGE="postgres:16-alpine"; WORK_BASE="${TMPDIR:-/var/tmp}"; SKIP_AUDIT=no; DRY=no
usage() { sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'; exit 2; }
die() { echo "restore-drill: $*" >&2; exit 2; }
while [ "$#" -gt 0 ]; do
  case "$1" in
    --identity) IDENTITY="${2:-}"; shift 2;;
    --file) FILE="${2:-}"; shift 2;;
    --backup-dir) BACKUP_DIR="${2:-}"; shift 2;;
    --monitor-dir) MONITOR_DIR="${2:-}"; shift 2;;
    --release-dir) RELEASE_DIR="${2:-}"; shift 2;;
    --app-image) APP_IMAGE="${2:-}"; shift 2;;
    --pg-image) PG_IMAGE="${2:-}"; shift 2;;
    --work-dir) WORK_BASE="${2:-}"; shift 2;;
    --skip-audit-verify) SKIP_AUDIT=yes; shift;;
    --dry-run) DRY=yes; shift;;
    -h|--help) usage;;
    *) die "unknown option $1 (see --help)";;
  esac
done
[[ "$PG_IMAGE" == postgres:16* ]] || die "--pg-image must be a postgres:16 image (the dump is made by pg_dump 16)"
if [ -z "$APP_IMAGE" ] && [ -f "$TWINS_ROOT/config/twins.env" ]; then
  tag="$(sed -n 's/^TWINS_IMAGE_TAG=//p' "$TWINS_ROOT/config/twins.env" | tail -1 | tr -d "\"'")"
  [[ "$tag" =~ ^[0-9a-f]{7,40}$ ]] && APP_IMAGE="twins-app:$tag"
fi

if [ -z "$FILE" ]; then
  FILE="$(find "$BACKUP_DIR" -maxdepth 1 -type f -name 'twins-vps-*.dump.age' 2>/dev/null | sort -r | head -1 || true)"
fi
JOURNAL="$RELEASE_DIR/packages/database/drizzle/meta/_journal.json"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"; RUN_ID="twins-restore-drill-$$-$STAMP"
CONTAINER="$(printf %s "$RUN_ID" | tr "[:upper:]" "[:lower:]")"; NETWORK="${CONTAINER}-net"

plan() {
  cat <<EOF
Restore drill plan ($([ "$DRY" = yes ] && echo "DRY RUN: nothing is done" || echo "will run now"))
  backup file        : ${FILE:-<none found in $BACKUP_DIR>}
  checksum           : ${FILE:+$FILE.sha256} (must match)
  age identity       : ${IDENTITY:-<missing: --identity is required>} (path only; never read into a variable or printed)
  decrypt into       : $WORK_BASE/$RUN_ID/ (0700, removed on exit)
  scratch database   : container $CONTAINER from $PG_IMAGE on internal network $NETWORK (no published port), database twins
  roles created      : twins_owner twins_app twins_auth twins_platform twins_system twins_trader_bot twins_feed_schedule (NOLOGIN)
  checks             : migrations vs $JOURNAL; row counts of users, audit_events, telegram_messages, integration_instances, ops_schedule_runs, paper_orders
  audit-chain verify : $([ "$SKIP_AUDIT" = yes ] && echo skipped || echo "${APP_IMAGE:-<no app image: set --app-image>} node --import tsx /app/scripts/ops/verify-audit-chain.ts --json")
  status file        : $MONITOR_DIR/restore-drill.json
  cleanup            : container, network and decrypted dump removed whatever happens
  live database      : NOT addressed (no twins-postgres, no DATABASE_URL from /opt/twins/secrets)
EOF
}
if [ "$DRY" = yes ]; then plan; exit 0; fi

[ -n "$FILE" ] && [ -f "$FILE" ] || die "no backup file (looked in $BACKUP_DIR; or pass --file)"
[ -n "$IDENTITY" ] && [ -f "$IDENTITY" ] || die "--identity <age identity file> is required"
mode="$(stat -c %a "$IDENTITY" 2>/dev/null || stat -f %Lp "$IDENTITY")"
[ $((8#$mode & 8#077)) -eq 0 ] || die "the identity file must not be readable by group or others (chmod 400)"
case "$(cd "$(dirname "$IDENTITY")" && pwd)" in "$TWINS_ROOT"*) echo "restore-drill: WARNING: the identity is under $TWINS_ROOT; remove it from the server after the drill (it must not live there)" >&2;; esac
for b in age docker sha256sum; do command -v "$b" >/dev/null || die "$b is required"; done
[ "$SKIP_AUDIT" = yes ] || [ -n "$APP_IMAGE" ] || die "no twins-app image known: pass --app-image twins-app:<tag> or --skip-audit-verify"
plan

WORK="$WORK_BASE/$RUN_ID"; install -d -m 0700 "$WORK"
STEP="start"; MIGRATIONS=""; JOURNAL_N=""; AUDIT="not_run"; COUNTS=""
cleanup() {
  docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
  docker network rm "$NETWORK" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
write_status() {   # write_status true|false
  local ok="$1" now last_ok=null prev="$MONITOR_DIR/restore-drill.json"
  now="$(date +%s)"
  if [ "$ok" = true ]; then last_ok="$now"; elif [ -f "$prev" ]; then last_ok="$(sed -n 's/.*"last_ok_epoch":\([0-9]*\).*/\1/p' "$prev")"; last_ok="${last_ok:-null}"; fi
  install -d -m 0700 "$MONITOR_DIR"
  printf '{"ok":%s,"ts":"%s","epoch":%s,"last_ok_epoch":%s,"file":"%s","migrations":"%s","journal":"%s","audit":"%s","counts":"%s","failed_step":%s}\n' \
    "$ok" "$(date -u +%FT%TZ)" "$now" "$last_ok" "$(basename "$FILE")" "$MIGRATIONS" "$JOURNAL_N" "$AUDIT" "$COUNTS" "$([ "$ok" = true ] && echo null || echo "\"$STEP\"")" >"$MONITOR_DIR/restore-drill.json.tmp"
  chmod 600 "$MONITOR_DIR/restore-drill.json.tmp"; mv -f "$MONITOR_DIR/restore-drill.json.tmp" "$MONITOR_DIR/restore-drill.json"
}
fail() { echo "restore-drill: FAILED at step $STEP${1:+: $1}" >&2; write_status false; exit 1; }
trap cleanup EXIT
trap 'fail "interrupted"' INT TERM

psql_q() { docker exec -i "$CONTAINER" psql -U postgres -d twins -v ON_ERROR_STOP=1 -At "$@"; }

STEP="checksum"
if [ -f "$FILE.sha256" ]; then
  want="$(awk '{print $1}' "$FILE.sha256")"; have="$(sha256sum "$FILE" | awk '{print $1}')"
  [ "$want" = "$have" ] || fail "sha256 does not match $FILE.sha256"
else fail "no $FILE.sha256 next to the backup"; fi

STEP="decrypt"
age -d -i "$IDENTITY" -o "$WORK/drill.dump" "$FILE" 2>/dev/null || fail "age could not decrypt (wrong identity?)"
[ -s "$WORK/drill.dump" ] || fail "decrypted dump is empty"

STEP="scratch_start"
docker network create --internal "$NETWORK" >/dev/null || fail
PW="$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')"
printf 'POSTGRES_PASSWORD=%s\n' "$PW" >"$WORK/pg.env"   # env file, so the password is never a process argument
docker run -d --name "$CONTAINER" --network "$NETWORK" --env-file "$WORK/pg.env" --memory 768m --label twins.kind=restore-drill "$PG_IMAGE" >/dev/null || fail
for _ in $(seq 1 60); do docker exec "$CONTAINER" pg_isready -U postgres -q 2>/dev/null && break; sleep 2; done
docker exec "$CONTAINER" pg_isready -U postgres -q || fail "scratch postgres did not start"

STEP="restore"
docker exec -i "$CONTAINER" psql -U postgres -v ON_ERROR_STOP=1 -q >/dev/null <<'SQL' || fail "role setup"
DO $$ DECLARE r text; BEGIN
  FOREACH r IN ARRAY ARRAY['twins_owner','twins_app','twins_auth','twins_platform','twins_system','twins_trader_bot','twins_feed_schedule'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('CREATE ROLE %I NOLOGIN', r); END IF;
  END LOOP; END $$;
CREATE DATABASE twins OWNER twins_owner;
SQL
docker exec -i "$CONTAINER" pg_restore -U postgres -d twins --no-owner --exit-on-error <"$WORK/drill.dump" >/dev/null 2>"$WORK/restore.err" || fail "pg_restore ($(tail -c 300 "$WORK/restore.err" | tr -d '\n' | tr '"' "'"))"
rm -f "$WORK/drill.dump"   # the plaintext is no longer needed

STEP="migrations"
MIGRATIONS="$(psql_q -c 'select count(*) from drizzle.__drizzle_migrations')" || fail
if [ -f "$JOURNAL" ]; then
  JOURNAL_N="$(grep -c '"idx"' "$JOURNAL")"
  [ "$MIGRATIONS" -le "$JOURNAL_N" ] || fail "the backup has $MIGRATIONS migrations, more than this release's journal ($JOURNAL_N)"
  [ "$MIGRATIONS" = "$JOURNAL_N" ] || echo "restore-drill: note: backup at migration level $MIGRATIONS, release journal $JOURNAL_N (an older backup is fine)" >&2
else JOURNAL_N="unknown"; fi

STEP="row_counts"
for t in users audit_events telegram_messages integration_instances ops_schedule_runs paper_orders; do
  n="$(psql_q -c "select case when to_regclass('public.$t') is null then -1 else (select count(*) from public.$t) end" 2>/dev/null || echo error)"
  [ "$n" != error ] || fail "count of $t"
  COUNTS="${COUNTS:+$COUNTS,}$t=$n"
done
[ "$(psql_q -c 'select count(*) from public.users')" -ge 1 ] || fail "no user rows: the restored copy is empty"

if [ "$SKIP_AUDIT" = no ]; then
  STEP="audit_verify"
  printf 'DATABASE_URL=postgresql://postgres:%s@%s:5432/twins\nLIVE_TRADING=false\nTRADING_MODE=paper\nNODE_ENV=production\nAPP_ENV=staging\n' "$PW" "$CONTAINER" >"$WORK/verify.env"
  if docker run --rm --network "$NETWORK" --env-file "$WORK/verify.env" --memory 256m --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true \
       -w /app --entrypoint node "$APP_IMAGE" --import tsx /app/scripts/ops/verify-audit-chain.ts --json >"$WORK/audit.json" 2>/dev/null; then AUDIT="pass"
  else AUDIT="fail"; fail "audit-chain verification did not pass on the restored copy"; fi
fi

STEP="done"
write_status true
echo "restore-drill: PASSED $(basename "$FILE"): migrations $MIGRATIONS (journal $JOURNAL_N), audit $AUDIT, $COUNTS"
