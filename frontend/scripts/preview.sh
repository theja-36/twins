#!/usr/bin/env bash
# TWINS design preview: the Next dev server against the e2e stub backend (synthetic users and data only, in memory, loopback only). It never touches the persistent instance
# (the real app at http://localhost:3180 since 23 Nov 2026), its database or its build copy; it builds into frontend/.next-preview, never .next.
#
#   bash frontend/scripts/preview.sh            run in the foreground (Ctrl+C stops it; the desktop app's launch.json can also use this)
#   bash frontend/scripts/preview.sh start      run detached under a small supervisor that restarts it if it exits; survives the terminal or session closing
#   bash frontend/scripts/preview.sh stop       stop the detached preview (and anything still holding its ports)
#   bash frontend/scripts/preview.sh status     what is listening and whether the sign-in page answers
#   bash frontend/scripts/preview.sh logs       follow the detached preview's log
#
# Ports: web 3190 (PREVIEW_PORT), stub 4090 (PREVIEW_STUB_PORT); :3180 is the persistent instance's real app. The web server binds 127.0.0.1 and a loopback bridge answers on [::1], so http://localhost:3180 works over IPv4 and IPv6
# (the previous "-H localhost" bound IPv6 only, and anything that reached localhost over 127.0.0.1 was refused).
set -uo pipefail
FRONTEND="$(cd "$(dirname "$0")/.." && pwd)"; cd "$FRONTEND"
WEB="${PREVIEW_PORT:-3190}"; STUB="${PREVIEW_STUB_PORT:-4090}"
STATE="${PREVIEW_STATE_DIR:-$HOME/.twins-preview}"; LOG="$STATE/preview.log"; mkdir -p "$STATE"   # outside .next-preview: next dev empties its build folder on start
SELF="$FRONTEND/scripts/preview.sh"

pids_on() { lsof -nP -iTCP:"$1" -sTCP:LISTEN -t 2>/dev/null | sort -u | tr '\n' ' '; }
code_of() { curl -s -o /dev/null -w "%{http_code}" --max-time 20 "$1" 2>/dev/null || true; }
preflight() {
  command -v node >/dev/null 2>&1 || { echo "preview: node is not installed"; exit 1; }
  local major; major="$(node -p 'process.versions.node.split(".")[0]')"
  [ "$major" -ge 20 ] || { echo "preview: Node 20 or newer is required (found $(node --version))"; exit 1; }
  [ -x node_modules/.bin/next ] || { echo "preview: frontend dependencies are missing; run 'npm ci' in frontend/"; exit 1; }
  [ -f e2e/stubBackend.mjs ] || { echo "preview: e2e/stubBackend.mjs is missing"; exit 1; }
  command -v lsof >/dev/null 2>&1 && command -v curl >/dev/null 2>&1 || { echo "preview: lsof and curl are required"; exit 1; }
}
run() {
  preflight
  pkill -f "scripts/loopback6.mjs $WEB" 2>/dev/null; sleep 0.3   # a bridge left by an earlier run would hold the port
  local p; for p in "$WEB" "$STUB"; do
    if [ -n "$(pids_on "$p")" ]; then echo "preview: port $p is already in use (pid $(pids_on "$p")). Stop it with 'bash frontend/scripts/preview.sh stop', or set PREVIEW_PORT / PREVIEW_STUB_PORT."; exit 3; fi
  done
  export NEXT_DIST_DIR=.next-preview TWINS_PUBLIC_ORIGIN="http://localhost:$WEB" TWINS_API_BASE_URL="http://127.0.0.1:$STUB" TWINS_COOKIE_MODE=dev TWINS_ALLOW_INSECURE_COOKIES=true TWINS_ENABLE_DESIGN_GALLERY=true NEXT_TELEMETRY_DISABLED=1
  echo "[$(date '+%F %T')] preview: starting web 127.0.0.1:$WEB (+ [::1]), stub 127.0.0.1:$STUB"
  STUB_PORT="$STUB" node e2e/stubBackend.mjs & S=$!   # S, B, N are globals: the exit trap runs after run() has returned
  # the IPv6 bridge restarts if it dies; it exits 0 only when IPv6 loopback is unavailable, and then it is not retried
  OWNER=$$
  ( while kill -0 "$OWNER" 2>/dev/null; do node scripts/loopback6.mjs "$WEB" "$OWNER"; [ $? -eq 0 ] && break; sleep 2; done ) & B=$!
  node_modules/.bin/next dev -p "$WEB" -H 127.0.0.1 & N=$!
  trap 'kill $N $S 2>/dev/null; pkill -P $B 2>/dev/null; kill $B 2>/dev/null; wait 2>/dev/null' EXIT INT TERM
  # warm the sign-in page so the first visit does not wait for its first compile
  ( for _ in $(seq 1 90); do sleep 2; [ "$(code_of "http://127.0.0.1:$WEB/login")" = "200" ] && { echo "[$(date '+%F %T')] preview: ready at http://localhost:$WEB"; break; }; done ) &
  wait "$N"; local code=$?
  echo "[$(date '+%F %T')] preview: next dev exited with code $code"
  return "$code"
}
supervise() {
  rm -f "$STATE/stop"; local n=0
  while :; do
    bash "$SELF" run; local code=$?   # a separate process per attempt: its exit trap stops that attempt's stub and bridge
    [ -f "$STATE/stop" ] && { echo "[$(date '+%F %T')] preview: stopped on request"; break; }
    n=$((n + 1)); [ "$n" -ge 20 ] && { echo "[$(date '+%F %T')] preview: exited 20 times; giving up (see the lines above)"; break; }
    [ "$code" = "3" ] && { echo "[$(date '+%F %T')] preview: ports busy; retrying in 5s"; sleep 5; continue; }
    echo "[$(date '+%F %T')] preview: restarting (attempt $n)"; sleep 2
  done
}
start() {
  preflight
  if [ -n "$(pids_on "$WEB")" ]; then echo "preview: already running"; status; return 0; fi
  # a new session (setsid) so closing the terminal, or the session that started it going idle, does not stop it
  nohup python3 -c 'import os,sys; os.setsid(); os.execvp(sys.argv[1], sys.argv[1:])' bash "$SELF" supervise >>"$LOG" 2>&1 </dev/null &
  echo $! >"$STATE/supervisor.pid"
  echo "preview: starting (log: $LOG)"
  for _ in $(seq 1 120); do sleep 2; [ "$(code_of "http://127.0.0.1:$WEB/login")" = "200" ] && break; done
  status
}
stop() {
  touch "$STATE/stop"
  [ -f "$STATE/supervisor.pid" ] && kill "$(cat "$STATE/supervisor.pid")" 2>/dev/null
  pkill -f "scripts/preview.sh supervise" 2>/dev/null
  local p pid; for p in "$WEB" "$STUB"; do for pid in $(pids_on "$p"); do kill "$pid" 2>/dev/null; done; done
  sleep 2; for p in "$WEB" "$STUB"; do for pid in $(pids_on "$p"); do kill -9 "$pid" 2>/dev/null; done; done
  rm -f "$STATE/supervisor.pid"; echo "preview: stopped"
}
status() {
  echo "web  :$WEB  listening pids: $(pids_on "$WEB")"; echo "stub :$STUB listening pids: $(pids_on "$STUB")"
  echo "http://127.0.0.1:$WEB/login -> $(code_of "http://127.0.0.1:$WEB/login")"; echo "http://[::1]:$WEB/login -> $(code_of "http://[::1]:$WEB/login")"
  echo "http://localhost:$WEB/login -> $(code_of "http://localhost:$WEB/login")"
}
case "${1:-run}" in
  run) run ;; start) start ;; stop) stop ;; status) status ;; supervise) supervise ;; logs) tail -n 50 -f "$LOG" ;;
  *) echo "usage: bash frontend/scripts/preview.sh [run|start|stop|status|logs]"; exit 2 ;;
esac
