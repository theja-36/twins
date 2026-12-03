#!/usr/bin/env bash
# TWINS VPS rollback: back to an earlier release's IMAGES (code only), ON THE VPS as root:
#   bash /opt/twins/current/infrastructure/vps-hostinger/rollback.sh --i-have-owner-approval [--to <sha>]
# Default target: the release deployed before the current one (state/releases.log). Migrations are FORWARD-ONLY, so it REFUSES when the database has more migrations applied than
# the target release knows (its code would run against a schema it was never tested with). In that case the way back is a RESTORE of the pre-deploy backup
# (state/pre-deploy-backups.log names it) into the database, an owner-approved procedure in docs/twins/VPS_DEPLOYMENT_RUNBOOK.md ("Rollback with a restore"): it needs the
# PRIVATE age key, which is never kept on the VPS.
# Never touches hermes-os, the firewall, secrets or the switches; the target's services start with the same switches.env.
# shellcheck source=infrastructure/vps-hostinger/lib.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"
APPROVED=no; TO=""
while [ "$#" -gt 0 ]; do case "$1" in --i-have-owner-approval) APPROVED=yes; shift;; --to) TO="${2:-}"; shift 2;; *) die "usage: rollback.sh --i-have-owner-approval [--to <sha>]";; esac; done
[ "$APPROVED" = yes ] || die "REFUSED: a rollback restarts the services and needs the owner's explicit yes (--i-have-owner-approval)."
[ "$(id -u)" = 0 ] || die "run as root"
load_config; load_switches
CUR="$IMAGE_TAG"
if [ -z "$TO" ]; then TO="$(awk -v cur="$CUR" '$2 != cur {t = $2} END {print t}' "$STATE_DIR/releases.log" 2>/dev/null)"; fi
[[ "$TO" =~ ^[0-9a-f]{7,40}$ ]] || die "no earlier release recorded in $STATE_DIR/releases.log (or --to is not a commit id)"
[ "$TO" != "$CUR" ] || die "the target $TO is already the configured release"
TDIR="$RELEASES/$TO/infrastructure/vps-hostinger"
[ -f "$TDIR/docker-compose.vps.yml" ] || die "release $TO is not on this host ($TDIR)"
for i in "twins-app:$TO" "twins-frontend:$TO" "twins-backup:$TO-pg$PG_MAJOR"; do docker image inspect "$i" >/dev/null 2>&1 || die "image $i is gone; rebuild it with build-on-vps.sh --commit $TO first"; done

say "schema check (forward-only migrations)"
want="$(python3 -c 'import json,sys; print(len(json.load(open(sys.argv[1]))["entries"]))' "$RELEASES/$TO/packages/database/drizzle/meta/_journal.json")" || die "cannot read the migration journal of $TO"
have="$(dc --profile ops run --rm --no-deps -T ops node -e '
  const pg = require("pg"); const c = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 }); c.on("error", () => undefined);
  c.connect().then(() => c.query("select count(*)::int as n from drizzle.__drizzle_migrations")).then((r) => { console.log(r.rows[0].n); return c.end(); }, () => { console.log("unknown"); process.exit(1); });' | tail -1)" || die "could not read the applied migrations: refusing"
echo "  database: $have migrations applied; release $TO knows $want"
[[ "$have" =~ ^[0-9]+$ ]] || die "applied migration count unreadable: refusing"
if [ "$have" -gt "$want" ]; then
  die "REFUSED: the database is $((have - want)) migration(s) ahead of $TO. Code-only rollback is unsafe; follow 'Rollback with a restore' in docs/twins/VPS_DEPLOYMENT_RUNBOOK.md (pre-deploy backup: $(tail -1 "$STATE_DIR/pre-deploy-backups.log" 2>/dev/null | awk '{print $3}'))"
fi

say "switching the configured release $CUR -> $TO"
cp -p "$ENV_FILE" "$ENV_FILE.before-rollback-$(date -u +%Y%m%dT%H%M%SZ)"
sed -i "s/^TWINS_IMAGE_TAG=.*/TWINS_IMAGE_TAG=$TO/" "$ENV_FILE"
load_config
AG="$(agents_flag)"; render_env "$AG"
DC_DIR="$TDIR"; export DC_DIR
start_services
if health_checks; then
  printf '%s %s %s %s\n' "$(date -u +%FT%TZ)" "$TO" "$MODE" "rollback-from=$CUR" >>"$STATE_DIR/releases.log"
  ln -sfn "$RELEASES/$TO" "$TWINS_ROOT/current"
  say "rolled back to $TO"
else
  alert_hook deploy.health_failed CRITICAL deploy rollback_unhealthy "VPS rollback: services not healthy."
  die "rollback to $TO is NOT healthy; twins.env was saved as $ENV_FILE.before-rollback-*"
fi
