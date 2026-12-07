#!/usr/bin/env bash
# TWINS VPS preflight: READ-ONLY checks ON THE VPS before a deploy (run as root from the release: bash /opt/twins/releases/<sha>/infrastructure/vps-hostinger/preflight.sh).
# Changes nothing: no container, network, volume, file or firewall rule is created or modified. In reuse mode one THROWAWAY client container (pg_isready, --rm) is run on twins_db.
# Exit 0 = every check passed (warnings allowed); 1 = at least one FAIL. Prints names, modes, sizes and counts only, never a secret value.
# shellcheck source=infrastructure/vps-hostinger/lib.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"
FAILS=0; WARNS=0
ok() { echo "  ok    $*"; }
warn() { echo "  WARN  $*"; WARNS=$((WARNS + 1)); }
fail() { echo "  FAIL  $*"; FAILS=$((FAILS + 1)); }

say "host"
[ "$(id -u)" = 0 ] && ok "running as root" || fail "run as root (it reads /opt/twins/secrets metadata and docker)"
[ "$(uname -m)" = x86_64 ] && ok "amd64" || fail "architecture $(uname -m) (images are built for amd64)"
grep -q 'VERSION_ID="24.04"' /etc/os-release 2>/dev/null && ok "Ubuntu 24.04" || warn "not Ubuntu 24.04 (the bundle was written for it)"
docker info >/dev/null 2>&1 && ok "docker $(docker version -f '{{.Server.Version}}' 2>/dev/null)" || fail "docker is not running"
docker compose version >/dev/null 2>&1 && ok "$(docker compose version --short 2>/dev/null | sed 's/^/compose /')" || fail "docker compose plugin missing"
avail_kb="$(df -Pk "$TWINS_ROOT" 2>/dev/null | awk 'NR==2 {print $4}')"; avail_kb="${avail_kb:-0}"
if [ "$avail_kb" -lt $((20 * 1048576)) ]; then fail "free disk under $TWINS_ROOT: $((avail_kb / 1048576)) GiB (< 20 GiB)"; elif [ "$avail_kb" -lt $((40 * 1048576)) ]; then warn "free disk $((avail_kb / 1048576)) GiB (< 40 GiB)"; else ok "free disk $((avail_kb / 1048576)) GiB"; fi
mem_kb="$(awk '/^MemAvailable:/ {print $2}' /proc/meminfo)"
if [ "$mem_kb" -lt $((3 * 1048576)) ]; then fail "MemAvailable $((mem_kb / 1024)) MiB (< 3 GiB; TWINS limits sum to about 5 GiB, typical use far less)"; else ok "MemAvailable $((mem_kb / 1048576)) GiB"; fi
command -v ufw >/dev/null 2>&1 && { ufw status 2>/dev/null | grep -q '^Status: active' && ok "ufw active (unchanged by TWINS; nothing new is opened)" || warn "ufw is not active"; }

say "configuration"
load_config
ok "twins.env: mode $MODE, image tag $IMAGE_TAG, database host $DB_HOST (PostgreSQL $PG_MAJOR), web 127.0.0.1:$WEB_PORT"
[ -d "$COMPOSE_DIR" ] && ok "release $RELEASES/$IMAGE_TAG present" || fail "release directory $COMPOSE_DIR missing (build-on-vps.sh extracts it)"
for f in "$SWITCHES_FILE"; do if [ -f "$f" ]; then [ "$(stat -c %a "$f")" = 600 ] && ok "$(basename "$f") 0600" || fail "$f must be 0600"; else fail "$f missing (copy switches.env.example and the Mac's values)"; fi; done
[ ! -f "$MARKET_FILE" ] || { [ "$(stat -c %a "$MARKET_FILE")" = 600 ] && ok "market-settings 0600" || fail "$MARKET_FILE must be 0600"; }
origin="$(kv "$ENV_FILE" TWINS_PUBLIC_ORIGIN)"; cookie="$(kv "$ENV_FILE" TWINS_COOKIE_MODE)"
case "$origin|$cookie" in "http://localhost:$WEB_PORT|dev") warn "SSH-tunnel trial settings (origin http://localhost:$WEB_PORT, dev cookies): fine before DNS + Caddy, not for real use";;
  https://*"|host") ok "public origin $origin with secure host cookies";; *) fail "TWINS_PUBLIC_ORIGIN / TWINS_COOKIE_MODE combination '$origin' / '$cookie' is not one of the two allowed (see twins.env.example)";; esac
[ "$(kv "$ENV_FILE" TWINS_APP_ENV)" != production ] || [ -s "$SECRETS_DIR/smtp_host" ] || fail "TWINS_APP_ENV=production refuses the mail outbox, and smtp_host is empty"
[[ "$(kv "$ENV_FILE" TWINS_BACKUP_AGE_RECIPIENT)" =~ ^age1[023456789acdefghjklmnpqrstuvwxyz]{58}$ ]] && ok "backup age recipient is a PUBLIC age key" || warn "TWINS_BACKUP_AGE_RECIPIENT not set: backup-vps.sh will refuse (no unencrypted backups)"

say "secrets ($SECRETS_DIR)"
if [ -d "$SECRETS_DIR" ]; then
  [ "$(stat -c '%a %u' "$SECRETS_DIR")" = "700 0" ] && ok "directory root 0700" || fail "$SECRETS_DIR must be root-owned 0700 (is $(stat -c '%a uid %u' "$SECRETS_DIR"))"
  for s in "${SECRETS_REQUIRED[@]}"; do r="$(secret_ok "$s" yes)" && ok "$s: $r" || fail "$s: $r"; done
  for s in "${SECRETS_OPTIONAL[@]}"; do r="$(secret_ok "$s" no)" && ok "$s: $r" || fail "$s: $r"; done
  if [ "$MODE" = dedicated ]; then r="$(secret_ok postgres_init_password yes)" && ok "postgres_init_password: $r" || fail "postgres_init_password: $r"; fi
  extra="$(find "$SECRETS_DIR" -maxdepth 1 -type f ! -perm 0400 2>/dev/null | wc -l)"; [ "$extra" = 0 ] || fail "$extra file(s) in $SECRETS_DIR are not 0400"
else fail "$SECRETS_DIR missing (install-secrets-from-mac.sh)"; fi

say "names and ports (nothing may collide with hermes-os)"
# a twins-* container / twins_* network / volume that does NOT belong to compose project `twins` is a collision
while read -r n p; do [ -z "$n" ] || { [ "$p" = twins ] || fail "container $n exists and is not part of project twins (project '${p:-none}')"; }; done < <(docker ps -a --filter name='^twins' --format '{{.Names}} {{.Label "com.docker.compose.project"}}')
while read -r n p; do [ -z "$n" ] || [ "$n" = twins_db ] || { [ "$p" = twins ] || fail "network $n exists and is not part of project twins"; }; done < <(docker network ls --filter name='^twins' --format '{{.Name}} {{.Label "com.docker.compose.project"}}')
docker ps -a --format '{{.Names}}' | grep -q '^twins' && ok "existing twins containers belong to project twins (a redeploy)" || ok "no twins container yet"
holder="$(ss -Hltn "sport = :$WEB_PORT" 2>/dev/null | awk '{print $4}' | head -1)"
if [ -z "$holder" ]; then ok "127.0.0.1:$WEB_PORT is free"
elif docker port twins-web 2>/dev/null | grep -q ":$WEB_PORT\$"; then ok "127.0.0.1:$WEB_PORT is held by twins-web (redeploy)"
else fail "port $WEB_PORT is in use by something else ($holder)"; fi
relay_holder="$(ss -Hltn "sport = :8099" 2>/dev/null | awk '{print $4}' | head -1)"   # the alert relay's loopback port (host alert hook)
if [ -z "$relay_holder" ]; then ok "127.0.0.1:8099 is free (alert relay)"
elif docker port twins-alert-relay 2>/dev/null | grep -q ":8099\$"; then ok "127.0.0.1:8099 is held by twins-alert-relay (redeploy)"
else fail "port 8099 (alert relay) is in use by something else ($relay_holder)"; fi
pub="$(docker ps --filter name='^twins' --format '{{.Names}} {{.Ports}}' | grep -E '0\.0\.0\.0:|\[::\]:|:::' || true)"; [ -z "$pub" ] && ok "no twins container publishes on 0.0.0.0 / ::" || fail "published on all interfaces: $pub"
for c in hos-caddy hos-postgres; do docker inspect "$c" >/dev/null 2>&1 && ok "$c present (not modified by this bundle)" || warn "$c not found"; done
if [ -r /opt/hermes-os/caddy/Caddyfile ]; then grep -q "127.0.0.1:$WEB_PORT" /opt/hermes-os/caddy/Caddyfile && ok "hos-caddy already has a site block for 127.0.0.1:$WEB_PORT" || warn "hos-caddy has NO TWINS site block yet (owner-approved step; Caddyfile.twins-site.proposed)"; fi

say "images"
for i in "twins-app:$IMAGE_TAG" "twins-frontend:$IMAGE_TAG" "twins-backup:$IMAGE_TAG-pg$PG_MAJOR"; do docker image inspect "$i" >/dev/null 2>&1 && ok "$i" || fail "image $i missing (build-on-vps.sh)"; done
if [ "$(kv "$SWITCHES_FILE" CAPTURE)" = on ]; then ct="$(kv "$ENV_FILE" TWINS_CAPTURE_IMAGE_TAG)"; ct="${ct:-$IMAGE_TAG}"; docker image inspect "twins-capture:$ct" >/dev/null 2>&1 && ok "twins-capture:$ct" || fail "CAPTURE=on but twins-capture:$ct is missing (build-on-vps.sh --with-capture)"; fi
docker image inspect "$PG_CLIENT_IMAGE" >/dev/null 2>&1 && ok "$PG_CLIENT_IMAGE present" || warn "$PG_CLIENT_IMAGE not pulled yet (deploy pulls it)"

say "database ($MODE)"
if [ "$MODE" = reuse ]; then
  if docker network inspect twins_db >/dev/null 2>&1; then
    [ "$(docker network inspect -f '{{.Internal}}' twins_db)" = true ] && ok "network twins_db exists and is internal" || fail "network twins_db is not internal"
    members="$(docker network inspect -f '{{range .Containers}}{{.Name}} {{end}}' twins_db)"
    for m in $members; do case "$m" in hos-postgres|twins-*) ;; *) fail "twins_db has a foreign member: $m";; esac; done
    if [[ " $members " == *" hos-postgres "* ]]; then
      ok "hos-postgres is connected to twins_db (owner-approved step done)"
      docker run --rm --network twins_db --cap-drop ALL --security-opt no-new-privileges "$PG_CLIENT_IMAGE" pg_isready -q -h hos-postgres -d twins -U twins_owner -t 5 \
        && ok "hos-postgres answers on twins_db for database twins" || fail "hos-postgres does not answer for database twins (bootstrap done?)"
    else fail "hos-postgres is NOT connected to twins_db (owner-approved: docker network connect twins_db hos-postgres)"; fi
  else fail "external network twins_db missing (owner-approved: docker network create --internal --label twins.owner=twins twins_db)"; fi
  [ "$(docker inspect -f '{{.Config.Image}}' hos-postgres 2>/dev/null)" = postgres:17-alpine ] && ok "hos-postgres image postgres:17-alpine" || warn "hos-postgres image is not postgres:17-alpine: re-check TWINS_PG_MAJOR"
else
  docker volume inspect twins_pgdata >/dev/null 2>&1 && ok "volume twins_pgdata exists (data kept)" || ok "volume twins_pgdata will be created on the first deploy (empty database until the cut-over restore)"
fi

say "compose model"
if [ -d "$COMPOSE_DIR" ]; then
  if [ -f "$GEN_DIR/common.env" ]; then dc config -q && ok "docker compose config -q" || fail "docker compose config failed"
  else warn "generated env files not rendered yet (deploy.sh renders them); compose not validated here"; fi
fi

echo; echo "preflight: $FAILS FAIL, $WARNS WARN"
[ "$FAILS" -eq 0 ]
