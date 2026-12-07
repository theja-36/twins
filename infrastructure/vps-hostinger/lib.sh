# shellcheck shell=bash
# TWINS VPS: shared helpers, SOURCED by preflight.sh, deploy.sh, backup-vps.sh and rollback.sh (never run on its own). Runs ON THE VPS as root.
# Layout: /opt/twins/releases/<sha>/ (git archive of one commit), /opt/twins/current -> releases/<sha>, /opt/twins/{secrets,config,state}.
set -euo pipefail
case "$-" in *x*) echo "refusing to run under xtrace (it could print secrets)" >&2; exit 2;; esac
umask 077

TWINS_ROOT="${TWINS_ROOT:-/opt/twins}"
CONFIG_DIR="$TWINS_ROOT/config"; SECRETS_DIR="$TWINS_ROOT/secrets"; STATE_DIR="$TWINS_ROOT/state"; RELEASES="$TWINS_ROOT/releases"
ENV_FILE="$CONFIG_DIR/twins.env"; SWITCHES_FILE="$CONFIG_DIR/switches.env"; MARKET_FILE="$CONFIG_DIR/market-settings"; GEN_DIR="$CONFIG_DIR/generated"
HISTORY="$STATE_DIR/deploy-history.log"
die() { echo "twins-vps: $*" >&2; exit 1; }
say() { echo "── $*"; }

# KEY=VALUE reader: never `source`s a file. Prints the value of $2 in file $1 (last one wins), surrounding quotes removed.
kv() { [ -f "$1" ] || return 0; sed -n "s/^$2=//p" "$1" | tail -1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/"; }

# Every secret file the compose files name (optional ones must exist, possibly EMPTY). uid that must own it.
SECRETS_REQUIRED=(redis_password redis_url pg_owner_password pg_app_password pg_auth_password pg_platform_password pg_system_password pg_trader_bot_password pg_feed_schedule_password
  db_url_owner db_url_app db_url_auth db_url_platform db_url_system db_url_trader_bot db_url_feed_schedule api_key webhook_secret vault_keys vault_active_key alert_relay_token)
SECRETS_OPTIONAL=(alert_email_to capture_ingest_token tg_api_id tg_api_hash tg_session_key smtp_host smtp_port smtp_user smtp_password mail_from smtp_security mail_from_name mail_access_code_in_email
  alert_webhook_url alert_webhook_secret alert_telegram_bot_token alert_telegram_chat_id offhost_s3_access_key_id offhost_s3_secret_access_key fred_api_key)
secret_uid() { case "$1" in redis_password) echo 999;; postgres_init_password) echo 70;; *) echo 1000;; esac; }

# Loads and validates twins.env into shell variables (no eval). Sets MODE, IMAGE_TAG, DB_HOST, PG_MAJOR, PG_CLIENT_IMAGE, WEB_PORT, COMPOSE_DIR.
load_config() {
  [ -f "$ENV_FILE" ] || die "$ENV_FILE is missing (copy infrastructure/vps-hostinger/twins.env.example)"
  [ "$(stat -c %a "$ENV_FILE")" = 600 ] || die "$ENV_FILE must be mode 0600"
  MODE="$(kv "$ENV_FILE" TWINS_DB_MODE)"; IMAGE_TAG="$(kv "$ENV_FILE" TWINS_IMAGE_TAG)"; DB_HOST="$(kv "$ENV_FILE" TWINS_DB_HOST)"
  PG_MAJOR="$(kv "$ENV_FILE" TWINS_PG_MAJOR)"; PG_CLIENT_IMAGE="$(kv "$ENV_FILE" TWINS_PG_CLIENT_IMAGE)"; WEB_PORT="$(kv "$ENV_FILE" TWINS_WEB_PORT)"; WEB_PORT="${WEB_PORT:-3180}"
  [[ "$IMAGE_TAG" =~ ^[0-9a-f]{7,40}$ ]] || die "TWINS_IMAGE_TAG must be a commit id (got '${IMAGE_TAG}')"
  [[ "$WEB_PORT" =~ ^[0-9]{4,5}$ ]] || die "TWINS_WEB_PORT must be a port number"
  case "$MODE" in
    dedicated) [ "$DB_HOST" = twins-postgres ] && [ "$PG_MAJOR" = 16 ] || die "dedicated mode needs TWINS_DB_HOST=twins-postgres and TWINS_PG_MAJOR=16";;
    reuse) [ "$DB_HOST" = hos-postgres ] && [ "$PG_MAJOR" = 17 ] || die "reuse mode needs TWINS_DB_HOST=hos-postgres and TWINS_PG_MAJOR=17";;
    *) die "TWINS_DB_MODE must be dedicated or reuse";;
  esac
  [[ "$PG_CLIENT_IMAGE" == postgres:"$PG_MAJOR"-* ]] || die "TWINS_PG_CLIENT_IMAGE must be a postgres:$PG_MAJOR image"
  [ "$(kv "$ENV_FILE" TWINS_SECRETS_DIR)" = "" ] || [ "$(kv "$ENV_FILE" TWINS_SECRETS_DIR)" = "$SECRETS_DIR" ] || die "TWINS_SECRETS_DIR must be $SECRETS_DIR (the scripts check that directory)"
  [ "$(kv "$ENV_FILE" TWINS_STATE_DIR)" = "" ] || [ "$(kv "$ENV_FILE" TWINS_STATE_DIR)" = "$STATE_DIR" ] || die "TWINS_STATE_DIR must be $STATE_DIR"
  [ "$(kv "$ENV_FILE" TWINS_CONFIG_DIR)" = "" ] || [ "$(kv "$ENV_FILE" TWINS_CONFIG_DIR)" = "$CONFIG_DIR" ] || die "TWINS_CONFIG_DIR must be $CONFIG_DIR"
  COMPOSE_DIR="$RELEASES/$IMAGE_TAG/infrastructure/vps-hostinger"
}
# docker compose for THIS deployment: project twins, the env file, the base file and the ONE mode file. DC_DIR=<release compose dir> overrides the release (rollback).
dc() {
  local dir="${DC_DIR:-$COMPOSE_DIR}"
  docker compose -p twins --project-directory "$dir" --env-file "$ENV_FILE" -f "$dir/docker-compose.vps.yml" -f "$dir/compose.db-$MODE.yml" "$@"
}
secret_ok() {   # secret_ok <name> <required yes|no>: present, 0400, right owner, and non-empty if required
  local f="$SECRETS_DIR/$1"
  [ -f "$f" ] || { echo "MISSING"; return 1; }
  [ "$(stat -c %a "$f")" = 400 ] || { echo "MODE $(stat -c %a "$f") (want 400)"; return 1; }
  [ "$(stat -c %u "$f")" = "$(secret_uid "$1")" ] || { echo "OWNER uid $(stat -c %u "$f") (want $(secret_uid "$1"))"; return 1; }
  if [ "$2" = yes ] && [ ! -s "$f" ]; then echo "EMPTY"; return 1; fi
  if [ -s "$f" ]; then echo "ok ($(stat -c %s "$f") bytes)"; else echo "ok (empty: not configured)"; fi
}
alert_hook() {   # best-effort host-side alert (infrastructure/staging/twins-alert.sh, installed as /usr/local/sbin/twins-alert.sh); never fails the caller
  if [ -x /usr/local/sbin/twins-alert.sh ]; then /usr/local/sbin/twins-alert.sh --throttle 300 "$@" || true; else echo "twins-vps: alert hook not installed (/usr/local/sbin/twins-alert.sh); alert '$1' only logged" >&2; fi
}

# ── the owner's switches -> generated env files (the launcher's pipeline_env / feed_env / web_crawl_env / ledger_agent_env / mail_env, value for value) ──────────────
UUID_RE='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
FEED=/var/lib/twins/feed; LEDGER=/var/lib/twins/news-ledger; PROVIDERS=/var/lib/twins-providers
load_switches() {
  [ -f "$SWITCHES_FILE" ] || die "$SWITCHES_FILE is missing (switches.env.example; copy the Mac's current values)"
  local name line
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in ''|'#'*) continue;; esac
    name="${line%%=*}"
    case "$name" in FEED_OWNER|FEED_COHOLDERS|PIPELINE|SCHEDULER|WEB_CRAWL|LEDGER_EXPORT|CAPTURE|TRADER_BOT|NEWS_FEED_SCHEDULE|NEWS_FEED_SCHEDULE_OWNERS|OWNER_FEED_SCHEDULE|OPPORTUNITY_SCANNER|MACRO_AGENT_DATA) ;; *) die "$SWITCHES_FILE: '$name' is not a switch";; esac
  done <"$SWITCHES_FILE"
  SW_FEED_OWNER="$(kv "$SWITCHES_FILE" FEED_OWNER)"; SW_COHOLDERS="$(kv "$SWITCHES_FILE" FEED_COHOLDERS)"
  SW_PIPELINE="$(kv "$SWITCHES_FILE" PIPELINE)"; SW_SCHEDULER="$(kv "$SWITCHES_FILE" SCHEDULER)"; SW_WEB_CRAWL="$(kv "$SWITCHES_FILE" WEB_CRAWL)"
  SW_LEDGER="$(kv "$SWITCHES_FILE" LEDGER_EXPORT)"; SW_CAPTURE="$(kv "$SWITCHES_FILE" CAPTURE)"; SW_TRADER_BOT="$(kv "$SWITCHES_FILE" TRADER_BOT)"; SW_NEWS="$(kv "$SWITCHES_FILE" NEWS_FEED_SCHEDULE)"; SW_NEWS_OWNERS="$(kv "$SWITCHES_FILE" NEWS_FEED_SCHEDULE_OWNERS)"; SW_OWNER_FEED="$(kv "$SWITCHES_FILE" OWNER_FEED_SCHEDULE)"; SW_OPP="$(kv "$SWITCHES_FILE" OPPORTUNITY_SCANNER)"; SW_MACRO_DATA="$(kv "$SWITCHES_FILE" MACRO_AGENT_DATA)"
  SW_OPP="${SW_OPP:-on}"   # 5 Dec 2026: default ON (provider-free; idle without FEED_OWNER or fresh bars)
  SW_MACRO_DATA="${SW_MACRO_DATA:-off}"   # 7 Dec 2026: FRED world data -> the Macro / Global agent. off until the owner switches it on (it makes that agent REQUIRED, see switches.env.example)
  SW_PIPELINE="${SW_PIPELINE:-off}"; SW_SCHEDULER="${SW_SCHEDULER:-off}"; SW_WEB_CRAWL="${SW_WEB_CRAWL:-off}"; SW_LEDGER="${SW_LEDGER:-off}"; SW_CAPTURE="${SW_CAPTURE:-off}"; SW_TRADER_BOT="${SW_TRADER_BOT:-off}"; SW_NEWS="${SW_NEWS:-off}"; SW_OWNER_FEED="${SW_OWNER_FEED:-off}"
  [ -z "$SW_FEED_OWNER" ] || [[ "$SW_FEED_OWNER" =~ $UUID_RE ]] || die "FEED_OWNER is not a user id (fail closed, as the launcher)"
  local id; for id in ${SW_COHOLDERS//,/ }; do [[ "$id" =~ $UUID_RE ]] || die "FEED_COHOLDERS must be user ids separated by commas"; done
  local v; for v in "$SW_PIPELINE" "$SW_SCHEDULER" "$SW_WEB_CRAWL" "$SW_CAPTURE" "$SW_TRADER_BOT" "$SW_NEWS" "$SW_OWNER_FEED" "$SW_OPP" "$SW_MACRO_DATA"; do case "$v" in on|off) ;; *) die "PIPELINE, SCHEDULER, WEB_CRAWL, CAPTURE, TRADER_BOT, NEWS_FEED_SCHEDULE, OWNER_FEED_SCHEDULE, OPPORTUNITY_SCANNER and MACRO_AGENT_DATA must be on or off";; esac; done
  # OPPORTUNITY_SCANNER=on without FEED_OWNER is allowed since 5 Dec 2026 (default on): the scanner then stays idle (scheduler.env below enqueues nothing without a feed owner)
  case "$SW_LEDGER" in off|export|agent) ;; *) die "LEDGER_EXPORT must be off, export or agent";; esac
  # RSS feed schedule (apps/api/src/news/feedSchedule.ts): the owners whose news-feed connections are collected, 1-10 user ids; required when on
  local n=0; for id in ${SW_NEWS_OWNERS//,/ }; do [[ "$id" =~ $UUID_RE ]] || die "NEWS_FEED_SCHEDULE_OWNERS must be user ids separated by commas"; n=$((n + 1)); done
  [ "$n" -le 10 ] || die "NEWS_FEED_SCHEDULE_OWNERS lists at most 10 user ids"
  [ "$SW_OWNER_FEED" != on ] || [ -n "$SW_FEED_OWNER" ] || die "OWNER_FEED_SCHEDULE=on needs FEED_OWNER (the Kite connection it refreshes belongs to the feed owner)"
  [ "$SW_NEWS" != on ] || [ "$n" -ge 1 ] || die "NEWS_FEED_SCHEDULE=on needs NEWS_FEED_SCHEDULE_OWNERS (the admins whose news-feed connections are collected)"
}
# render_env <agents true|false>: writes $GEN_DIR/{common,api,worker,roles,scheduler}.env (0600) atomically.
render_env() {
  local agents="$1" tmp; mkdir -p "$GEN_DIR"; tmp="$(mktemp -d "$GEN_DIR/.render.XXXXXX")"
  # common.env: the Mac's market-settings file, same names and the same character check (twins-local.sh market_settings_env)
  : >"$tmp/common.env"
  if [ -f "$MARKET_FILE" ]; then
    local line name value
    while IFS= read -r line || [ -n "$line" ]; do
      case "$line" in ''|'#'*) continue;; esac
      name="${line%%=*}"; value="${line#*=}"
      case "$name" in TWINS_KITE_HOLIDAYS|TWINS_EXCHANGE_SPECIAL_SESSIONS|TWINS_EXCHANGE_SPECIAL_SESSIONS_COMPLETE_YEARS|TWINS_KITE_TICKER_ENABLED|TWINS_KITE_EXPORT_INTERVAL_SECONDS|TWINS_KITE_UNDERLYINGS|TWINS_KITE_OPTION_EXPIRIES) ;; *) rm -rf "$tmp"; die "$MARKET_FILE: '$name' is not a market setting";; esac
      [[ "$value" =~ ^[A-Za-z0-9,:@._-]*$ ]] || { rm -rf "$tmp"; die "$MARKET_FILE: the value of $name has characters outside A-Z a-z 0-9 , : @ . _ -"; }
      printf '%s=%s\n' "$name" "$value" >>"$tmp/common.env"
    done <"$MARKET_FILE"
  fi
  local pipeline_lines="TWINS_EVALUATION_ENABLED=true
TWINS_DECISIONS_ENABLED=true
TWINS_TELEGRAM_CANDIDATES_ENABLED=true
TWINS_EXECUTION_ENABLED=true
TWINS_TRADE_MANAGEMENT_ENABLED=true
TWINS_LEARNING_ENABLED=true
TWINS_QUANT_OPPORTUNITY_GATE=annotate"
  {
    echo "# generated by deploy.sh from switches.env at $(date -u +%FT%TZ); do not edit (edit switches.env and deploy)"
    if [ -n "$SW_FEED_OWNER" ]; then
      echo "TWINS_MARKET_FEED_OWNER=$SW_FEED_OWNER"; [ -z "$SW_COHOLDERS" ] || echo "TWINS_MARKET_FEED_COHOLDERS=$SW_COHOLDERS"
      echo "TWINS_OWNER_FEED_DIR=$FEED"
      echo "TWINS_AGENT_LAST_PRICE_PROVIDER=reload:$FEED/owner-feed.last-price.json"
      echo "TWINS_AGENT_OPTION_QUOTE_PROVIDER=reload:$FEED/owner-feed.option-quotes.json"
    fi
    [ "$SW_PIPELINE" != on ] || echo "$pipeline_lines"
    [ "$agents" != true ] || echo "TWINS_AGENT_ENGINE_ENABLED=true"
    # the trader Telegram bot polls ONE bot token: it runs in exactly one place. Off until the owner switches it on after the Mac API is stopped (cut-over).
    [ "$SW_TRADER_BOT" = on ] || echo "TWINS_TRADER_BOT=off"
    # RSS/Atom collection on schedule (the API fetches; each feed still needs its APPROVED licence and an enabled connection)
    # The owner feed during market hours + the daily Kite sign-in reminder (apps/api/src/integrations/ownerFeedSchedule.ts)
    [ "$SW_OWNER_FEED" != on ] || echo "TWINS_OWNER_FEED_SCHEDULE=on"
    if [ "$SW_NEWS" = on ]; then echo "TWINS_NEWS_FEED_SCHEDULE=on"; echo "TWINS_NEWS_FEED_SCHEDULE_OWNERS=$SW_NEWS_OWNERS"; fi
    # FRED world data (the providers service): the economic calendar behind the event history (read on every request; no file yet = "unreadable", never a guess)
    echo "TWINS_AGENT_ECONOMIC_CALENDAR=reload:$PROVIDERS/economic-calendar.json"
    if [ -s "$SECRETS_DIR/smtp_host" ]; then echo "TWINS_MAIL_TRANSPORT=smtp"
    else echo "TWINS_MAIL_TRANSPORT=outbox"; echo "TWINS_MAIL_OUTBOX_DIR=/var/lib/twins/outbox"; echo "TWINS_MAIL_FROM=no-reply@twins.invalid"; fi
  } >"$tmp/api.env"
  {
    echo "# generated by deploy.sh from switches.env at $(date -u +%FT%TZ); do not edit (edit switches.env and deploy)"
    if [ -n "$SW_FEED_OWNER" ]; then
      echo "TWINS_MARKET_FEED_OWNER=$SW_FEED_OWNER"; [ -z "$SW_COHOLDERS" ] || echo "TWINS_MARKET_FEED_COHOLDERS=$SW_COHOLDERS"
      echo "TWINS_AGENT_OHLC_PROVIDER=reload:$FEED/owner-feed.ohlc.json"
      echo "TWINS_AGENT_LAST_PRICE_PROVIDER=reload:$FEED/owner-feed.last-price.json"
      echo "TWINS_AGENT_INSTRUMENT_REFERENCE=reload:$FEED/owner-feed.instrument-reference.json"
      echo "TWINS_AGENT_QUOTE_PROVIDER=reload:$FEED/owner-feed.quotes.json"
      echo "TWINS_AGENT_OPTION_QUOTE_PROVIDER=reload:$FEED/owner-feed.option-quotes.json"
      echo "TWINS_AGENT_OPTION_CHAIN_PROVIDER=reload:$FEED/owner-feed.option-chain.json"
      echo "TWINS_OPTION_SNAPSHOT_FILE=$FEED/owner-feed.option-quotes.json"
      echo "TWINS_OPPORTUNITY_ENABLED=true"; echo "TWINS_OPPORTUNITY_EXCHANGE=NSE"; echo "TWINS_OPPORTUNITY_UNIVERSE=NIFTY,BANKNIFTY"; echo "TWINS_OPPORTUNITY_DATA_SOURCE=LIVE"
    fi
    [ "$SW_PIPELINE" != on ] || echo "$pipeline_lines"
    [ "$SW_WEB_CRAWL" != on ] || echo "TWINS_WEB_CRAWL_ENABLED=true"
    [ "$SW_LEDGER" != agent ] || echo "TWINS_AGENT_NEWS_PROVIDER=reload:$LEDGER/news.json"
    [ "$agents" != true ] || { echo "TWINS_AGENT_ENGINE_ENABLED=true"; echo "TWINS_AGENT_UNSOURCED_ADVISORY=true"; }
    # FRED world data (the providers service, re-read when replaced). The economic calendar alone changes no verdict here (the Market Calendar agent still has no holiday calendar on the
    # VPS, so it stays UNAVAILABLE and advisory); it feeds the reduce-only SHADOW only. The macro context is wired ONLY with MACRO_AGENT_DATA=on: a configured macro source makes the
    # Macro / Global agent REQUIRED under D18 (no longer advisory), so a missing or stale file (no Kite sign-in, a weekend) then leaves research INCOMPLETE. The owner's decision.
    echo "TWINS_AGENT_ECONOMIC_CALENDAR=reload:$PROVIDERS/economic-calendar.json"
    [ "$SW_MACRO_DATA" != on ] || echo "TWINS_AGENT_MACRO_PROVIDER=reload:$PROVIDERS/macro-context.json"
    echo "TWINS_CODE_COMMIT=$IMAGE_TAG"
  } >"$tmp/worker.env"
  chmod 600 "$tmp"/*.env
  # roles.env (migration 0108): the feed-schedule role's allow-list, exactly what the switches turn on: the feed owner only while OWNER_FEED_SCHEDULE=on, the news owners only while
  # NEWS_FEED_SCHEDULE=on. roles.sh hands both to feed-schedule-role.sql, which replaces the allow-list on every deploy (an empty value removes that schedule's principals).
  {
    echo "# generated by deploy.sh from switches.env at $(date -u +%FT%TZ); do not edit (edit switches.env and deploy)"
    if [ "$SW_OWNER_FEED" = on ] && [ -n "$SW_FEED_OWNER" ]; then echo "TWINS_SCHEDULE_OWNER_FEED_USERS=$SW_FEED_OWNER"; else echo "TWINS_SCHEDULE_OWNER_FEED_USERS="; fi
    if [ "$SW_NEWS" = on ]; then echo "TWINS_SCHEDULE_NEWS_FEED_USERS=$SW_NEWS_OWNERS"; else echo "TWINS_SCHEDULE_NEWS_FEED_USERS="; fi
  } >"$tmp/roles.env"
  # scheduler.env (final audit AI-03 / INF-13): the scheduler enqueues the opportunity scan ONLY when OPPORTUNITY_SCANNER=on AND a FEED_OWNER is set (the scan reads the owner feed's stored
  # bars). Default on since 5 Dec 2026 (owner request); without a feed owner, or before the morning Kite sign-in, it is idle. The scanner creates research candidates only; what follows is unchanged.
  {
    echo "# generated by deploy.sh from switches.env at $(date -u +%FT%TZ); do not edit (edit switches.env and deploy)"
    if [ "$SW_OPP" = on ] && [ -n "$SW_FEED_OWNER" ]; then echo "TWINS_OPPORTUNITY_ENABLED=true"; echo "TWINS_OPPORTUNITY_EXCHANGE=NSE"; echo "TWINS_OPPORTUNITY_UNIVERSE=NIFTY,BANKNIFTY"; echo "TWINS_OPPORTUNITY_DATA_SOURCE=LIVE"
    else echo "TWINS_OPPORTUNITY_ENABLED=false"; fi
  } >"$tmp/scheduler.env"
  local f; for f in common api worker roles scheduler; do mv -f "$tmp/$f.env" "$GEN_DIR/$f.env"; done; rmdir "$tmp"
}
# The research agents gate (twins-local.sh agents_on): the database's audited control is true AND a feed owner is set. A read failure is "off".
agents_flag() {
  [ -n "$SW_FEED_OWNER" ] || { echo false; return 0; }
  local v; v="$(dc --profile ops run --rm --no-deps -T ops node -e '
    const pg = require("pg"); const c = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 }); c.on("error", () => undefined);
    c.connect().then(() => c.query("select enabled from agent_engine_state where id = 1")).then((r) => { console.log(r.rows[0]?.enabled === true ? "true" : "false"); return c.end(); }, () => { console.log("false"); process.exit(0); });' 2>/dev/null | tail -1)" || v=false
  [ "$v" = true ] && echo true || echo false
}
# the profiles deploy/rollback start, from the switches
active_profiles() {
  PROFILES=(); OFF_PROFILES=()
  if [ "$SW_SCHEDULER" = on ]; then PROFILES+=(scheduler); else OFF_PROFILES+=(scheduler); fi
  if [ "$SW_LEDGER" != off ]; then PROFILES+=(ledger-export); else OFF_PROFILES+=(ledger-export); fi
  if [ "$SW_CAPTURE" = on ]; then PROFILES+=(capture); else OFF_PROFILES+=(capture); fi
}
profile_services() { case "$1" in scheduler) echo scheduler;; ledger-export) echo ledger-export;; capture) echo "capture capture-egress";; esac; }
# Starts (or updates) the long-running services for the current switches, and stops a profile that was switched off.
start_services() {
  active_profiles
  local p args=(); for p in "${PROFILES[@]}"; do args+=(--profile "$p"); done
  local svc=(redis alert-relay api worker web providers); [ "$MODE" != dedicated ] || svc=(postgres "${svc[@]}")   # providers: FRED world data files only (no switch: it changes no verdict by itself)
  for p in "${PROFILES[@]}"; do read -r -a extra <<<"$(profile_services "$p")"; svc+=("${extra[@]}"); done
  dc "${args[@]}" up -d --no-build "${svc[@]}"
  for p in "${OFF_PROFILES[@]}"; do read -r -a extra <<<"$(profile_services "$p")"; dc --profile "$p" rm -sf "${extra[@]}" >/dev/null 2>&1 || true; done
  RUNNING_SERVICES=("${svc[@]}")
}
# wait_healthy <timeout s> <container...>: every container running AND healthy (one without a health check: running).
wait_healthy() {
  local limit="$1"; shift; local t=0 c st bad
  while :; do
    bad=""
    for c in "$@"; do st="$(docker inspect -f '{{.State.Status}}/{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$c" 2>/dev/null || echo missing)"
      case "$st" in running/healthy|running/none) ;; *) bad+="$c=$st ";; esac; done
    [ -n "$bad" ] || return 0
    [ "$t" -lt "$limit" ] || { echo "not healthy after ${limit}s: $bad" >&2; return 1; }
    sleep 5; t=$((t + 5))
  done
}
# post-start checks: health, the web page on loopback, the API's own safety posture, and nothing on 0.0.0.0
health_checks() {
  local names=() s; for s in "${RUNNING_SERVICES[@]}"; do names+=("twins-$s"); done
  wait_healthy 300 "${names[@]}" || return 1
  curl -fsS -m 10 -o /dev/null "http://127.0.0.1:$WEB_PORT/login" || { echo "the web app does not answer on 127.0.0.1:$WEB_PORT" >&2; return 1; }
  local h; h="$(docker exec twins-api node -e 'fetch("http://127.0.0.1:4000/health").then(r=>r.text()).then(t=>console.log(t),()=>process.exit(1))')" || { echo "API /health unreachable" >&2; return 1; }
  [[ "$h" == *'"tradingMode":"paper"'* && "$h" == *'"liveTradingEnabled":false'* ]] || { echo "API /health does not report paper mode with live trading disabled: refusing to call this healthy" >&2; return 1; }
  if docker ps --filter name='^twins' --format '{{.Ports}}' | grep -Eq '0\.0\.0\.0:|\[::\]:|:::'; then echo "a twins container publishes on all interfaces" >&2; return 1; fi
  echo "healthy: ${names[*]}; web 127.0.0.1:$WEB_PORT/login answers; API reports tradingMode=paper, liveTradingEnabled=false"
}
