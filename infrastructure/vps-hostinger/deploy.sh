#!/usr/bin/env bash
# TWINS VPS deploy: preflight -> render the owner's switches -> (backup) -> database + Redis -> volumes -> MIGRATE -> roles -> services -> health checks. Runs ON THE VPS as root:
#   bash /opt/twins/releases/<sha>/infrastructure/vps-hostinger/deploy.sh --i-have-owner-approval
# REFUSES without --i-have-owner-approval: every `up` needs the owner's explicit yes, typed in the working session (owner rule). The flag records that it was given; it does not create it.
#   --skip-backup-first-deploy   allowed ONLY when no earlier TWINS deploy is recorded: a new empty database, or right after the cut-over restore once
#                                backup-vps.sh --pre-deploy has been run by hand (runbook step R4)
# What it never does: touch hermes-os (its compose project, hos-caddy, hos-postgres' networks or databases), change ufw, publish on 0.0.0.0, change a risk or execution setting
# (those come from switches.env, rendered exactly as the Mac launcher does), or turn on live trading (TRADING_MODE=paper, LIVE_TRADING=false are literals in the compose file).
# shellcheck source=infrastructure/vps-hostinger/lib.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

APPROVED=no; SKIP_FIRST_BACKUP=no
for a in "$@"; do case "$a" in --i-have-owner-approval) APPROVED=yes;; --skip-backup-first-deploy) SKIP_FIRST_BACKUP=yes;; *) die "unknown argument '$a'";; esac; done
[ "$APPROVED" = yes ] || die "REFUSED: a deploy changes the running system and needs the owner's explicit yes. Re-run with --i-have-owner-approval once the owner has approved THIS deploy."
[ "$(id -u)" = 0 ] || die "run as root"

load_config
[ "$HERE" = "$COMPOSE_DIR" ] || die "run the deploy.sh of the release being deployed ($COMPOSE_DIR/deploy.sh), not $HERE"
load_switches
exec > >(tee -a "$STATE_DIR/deploy-$IMAGE_TAG-$(date -u +%Y%m%dT%H%M%SZ).log") 2>&1
say "TWINS deploy of $IMAGE_TAG ($MODE database) at $(date -u +%FT%TZ)"
echo "  switches: pipeline=$SW_PIPELINE scheduler=$SW_SCHEDULER web_crawl=$SW_WEB_CRAWL ledger_export=$SW_LEDGER capture=$SW_CAPTURE trader_bot=$SW_TRADER_BOT news_feed_schedule=$SW_NEWS owner_feed_schedule=$SW_OWNER_FEED opportunity_scanner=$SW_OPP feed_owner=${SW_FEED_OWNER:-none}"
[ "$SW_WEB_CRAWL" != on ] || echo "  NOTE: WEB_CRAWL=on, but the worker has no route out on the VPS (internal networks only): crawls fail closed. See the runbook, Known gaps."

# host directories (owned by the app user where a container writes; nothing else changes)
install -d -m 0700 -o root -g root "$TWINS_ROOT" "$CONFIG_DIR" "$GEN_DIR" "$STATE_DIR"
install -d -m 0700 -o 1000 -g 1000 "$STATE_DIR/monitor" "$STATE_DIR/backups" "$STATE_DIR/backups/local" "$STATE_DIR/backups/spool"

say "preflight"
render_env false   # agents gate read after the migration (below); compose needs the files to exist
bash "$HERE/preflight.sh" || die "preflight failed: nothing was started or changed"

say "images"
docker image inspect "$PG_CLIENT_IMAGE" >/dev/null 2>&1 || docker pull -q "$PG_CLIENT_IMAGE"

PREV=""; [ ! -s "$STATE_DIR/releases.log" ] || PREV="$(tail -1 "$STATE_DIR/releases.log" | awk '{print $2}')"   # no log yet = first deploy (a missing file must not end the script under pipefail)
if [ -n "$PREV" ]; then
  say "backup before the migration (previous release $PREV)"
  bash "$HERE/backup-vps.sh" --pre-deploy || die "the pre-deploy backup FAILED: nothing was migrated or restarted"
elif [ "$SKIP_FIRST_BACKUP" = yes ]; then echo "  first deploy recorded on this host: backup skipped on request (empty database)"
else die "no earlier deploy is recorded and --skip-backup-first-deploy was not given; if the database is new and empty, add it, otherwise run backup-vps.sh first"; fi

say "database and Redis"
if [ "$MODE" = dedicated ]; then dc up -d --no-build postgres redis; wait_healthy 120 twins-postgres twins-redis || die "PostgreSQL or Redis not healthy"
else dc up -d --no-build redis; wait_healthy 120 twins-redis || die "Redis not healthy"; fi

say "volumes"
dc --profile init run --rm --no-deps init-volumes

say "migrate (packages/database/src/migrate.ts; refuses an unsafe journal)"
dc --profile migrate run --rm --no-deps migrate || { alert_hook migration.failed CRITICAL deploy migration_failed "VPS deploy: database migration failed; services not restarted."; die "migration FAILED: services were not restarted (the previous release, if any, is still running)"; }
say "roles (runtime roles + least-privilege role scripts)"
dc --profile migrate run --rm --no-deps roles || die "role scripts FAILED: services were not restarted"

say "switches -> environment (agents gate from the database control)"
AG="$(agents_flag)"; render_env "$AG"; echo "  research agents: $AG (control AND feed owner)"

say "services"
start_services
say "health"
if health_checks; then
  printf '%s %s %s %s\n' "$(date -u +%FT%TZ)" "$IMAGE_TAG" "$MODE" "previous=${PREV:-none}" >>"$STATE_DIR/releases.log"
  ln -sfn "$RELEASES/$IMAGE_TAG" "$TWINS_ROOT/current"
  say "deployed $IMAGE_TAG (current -> $RELEASES/$IMAGE_TAG). Rollback: bash $TWINS_ROOT/current/infrastructure/vps-hostinger/rollback.sh --i-have-owner-approval"
else
  alert_hook deploy.health_failed CRITICAL deploy health_failed "VPS deploy: services not healthy after the deploy."
  dc ps
  die "health checks FAILED for $IMAGE_TAG. The database is migrated; to go back see rollback.sh (refuses if the schema moved past the previous release)"
fi
