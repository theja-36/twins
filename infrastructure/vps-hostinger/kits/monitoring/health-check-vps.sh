#!/usr/bin/env bash
# TWINS VPS health check of every background job (kit "monitoring"). PREPARED, NOT INSTALLED. Runs ON THE VPS as root, every 5 minutes from twins-health-check.timer.
# Runs scripts/ops/health-check.ts (read-only) in the release's `ops` container (owner database URL from the Docker secret, never on a command line), writes the
# result to /opt/twins/state/monitor/health-check.json (0600) and raises ONE host alert per state change through /usr/local/sbin/twins-alert.sh:
#   exit 2 (a job failing)     -> CRITICAL ops.health_check.failing  (throttled 1 h)
#   exit 1 (attention/unknown) -> WARNING  ops.health_check.attention (throttled 6 h)
#   exit 3 (database unreadable / the check could not run) -> CRITICAL ops.health_check.unavailable (throttled 1 h)
# The owner feed and news feed schedules are expected only when switches.env turns them on (OWNER_FEED_SCHEDULE / NEWS_FEED_SCHEDULE).
# The scheduler's own ops alerts (ops_alert_evaluation) stay the primary alarm; this check also works when the scheduler itself is down, which that cannot.
set -euo pipefail
# shellcheck source=infrastructure/vps-hostinger/lib.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)/lib.sh"
[ "$(id -u)" = 0 ] || die "run as root"
load_config
expect=()
[ "$(kv "$SWITCHES_FILE" OWNER_FEED_SCHEDULE)" != on ] || expect+=(owner_feed)
[ "$(kv "$SWITCHES_FILE" NEWS_FEED_SCHEDULE)" != on ] || expect+=(news_feed)
args=(--json); [ "${#expect[@]}" -eq 0 ] || args+=(--expect "$(IFS=,; echo "${expect[*]}")")
install -d -m 0700 "$STATE_DIR/monitor"
out="$STATE_DIR/monitor/health-check.json"
set +e
line="$(dc --profile ops run --rm --no-deps -T ops node --import tsx scripts/ops/health-check.ts "${args[@]}" 2>/dev/null | tail -1)"; rc=$?
set -e
# docker compose returns the script's exit code; anything that is not 0-2 is "could not run"
case "$rc" in 0|1|2) ;; *) rc=3;; esac
[[ "$line" == \{* ]] || { line='{"ok":false,"error":"no_output"}'; rc=3; }
printf '%s\n' "$line" >"$out.tmp"; chmod 600 "$out.tmp"; mv -f "$out.tmp" "$out"
failing="$(grep -o '"verdict":"failing"' <<<"$line" | wc -l | tr -d ' ')"
case "$rc" in
  0) echo "health: OK";;
  1) alert_hook --throttle 21600 --detail "count=$(grep -oE '"verdict":"(attention|unknown)"' <<<"$line" | wc -l | tr -d ' ')" ops.health_check.attention WARNING health-check attention "TWINS health check: some background jobs need a look (see the admin page What is running)."; echo "health: WARNING";;
  2) alert_hook --throttle 3600 --detail "count=$failing" ops.health_check.failing CRITICAL health-check failing "TWINS health check: a background job is failing (see the admin page What is running)."; echo "health: CRITICAL"; exit 2;;
  3) alert_hook --throttle 3600 ops.health_check.unavailable CRITICAL health-check unavailable "TWINS health check could not read the database."; echo "health: UNAVAILABLE"; exit 3;;
esac
exit 0
