#!/usr/bin/env bash
# TWINS: copy the live instance's secrets from the macOS Keychain (service "twins-local", the item names tools/local-persistent/twins-local.sh uses) to the VPS as Docker
# secret FILES in /opt/twins/secrets (root 0700; each file 0400, owned by the uid that reads it). RUNS ON THE MAC:
#   bash infrastructure/vps-hostinger/install-secrets-from-mac.sh --host root@<vps> --db-mode dedicated|reuse [--dry-run]
# How a value travels: `security ... -w` -> a shell variable in THIS process (command substitution) -> printf (a bash BUILTIN: no new process, so no argv) -> the stdin of
# `ssh <host> '<fixed remote command>'` -> `cat > <temp file>` on the VPS (umask 077) -> chown/chmod 0400 -> mv. A value is never in a process argument, on stdout, in a log or in a
# local file; the remote command text holds only the secret's NAME. Prints names and byte counts only. Never run with `bash -x`.
# Composite secrets (database URLs, the Redis URL, the vault key ring JSON) are assembled in memory here exactly as the launcher does (db_url, redis_url, vault_env), with the VPS host
# names: dedicated -> twins-postgres, reuse -> hos-postgres; Redis -> twins-redis.
# alert_relay_token is GENERATED on the VPS (openssl rand) if absent; it never exists on the Mac. Optional items absent from the Keychain become EMPTY files (= not configured).
# Requires: an SSH key login to the VPS (one connection is reused for all items: ControlMaster).
set -euo pipefail
case "$-" in *x*) echo "refusing to run under xtrace (it would print secrets)" >&2; exit 2;; esac
die() { echo "install-secrets: $*" >&2; exit 1; }
KC="${TWINS_KEYCHAIN_SERVICE:-twins-local}"
HOST=""; MODE=""; DRY=no
while [ "$#" -gt 0 ]; do case "$1" in --host) HOST="${2:-}"; shift 2;; --db-mode) MODE="${2:-}"; shift 2;; --dry-run) DRY=yes; shift;; *) die "usage: --host root@<vps> --db-mode dedicated|reuse [--dry-run]";; esac; done
[[ "$HOST" =~ ^[a-z_][a-z0-9_-]*@[A-Za-z0-9.-]+$ ]] || die "--host must look like root@<host or ip>"
case "$MODE" in dedicated) DBH=twins-postgres;; reuse) DBH=hos-postgres;; *) die "--db-mode must be dedicated or reuse";; esac
[ "$(uname -s)" = Darwin ] && command -v security >/dev/null || die "run this on the Mac that holds the Keychain"

kc_has() { security find-generic-password -s "$KC" -a "$1" >/dev/null 2>&1; }
kc_get() { security find-generic-password -s "$KC" -a "$1" -w 2>/dev/null || die "Keychain item '$1' (service $KC) is missing"; }
for a in pg-owner pg-app pg-auth pg-platform pg-system redis api-service-key telegram-webhook-secret vault-key-ids vault-active; do kc_has "$a" || die "required Keychain item '$a' is missing (service $KC)"; done

CTL="$(mktemp -d "${TMPDIR:-/tmp}/twins-ssh.XXXXXX")/c"
SSH=(ssh -o ControlMaster=auto -o ControlPath="$CTL" -o ControlPersist=120 -o BatchMode=yes "$HOST")
cleanup() { ssh -o ControlPath="$CTL" -O exit "$HOST" >/dev/null 2>&1 || true; rm -rf "$(dirname "$CTL")"; }
trap cleanup EXIT

"${SSH[@]}" 'test "$(id -u)" = 0 && install -d -m 0700 -o root -g root /opt/twins /opt/twins/secrets && echo connected' >/dev/null || die "cannot reach $HOST as root, or cannot create /opt/twins/secrets"

# put <name> <uid>: the value comes on THIS function's stdin. The remote command contains the name and uid only (both validated).
put() {
  local name="$1" uid="$2"
  [[ "$name" =~ ^[a-z0-9_]+$ && "$uid" =~ ^[0-9]+$ ]] || die "bad secret name"
  if [ "$DRY" = yes ]; then local n; n="$(wc -c | tr -d ' ')"; echo "  (dry run) $name: $n bytes, owner uid $uid"; return 0; fi
  local n; n="$("${SSH[@]}" "set -e; umask 077; d=/opt/twins/secrets; t=\$(mktemp \$d/.in.XXXXXX); cat > \$t; chown $uid:$uid \$t; chmod 0400 \$t; mv -f \$t \$d/$name; stat -c %s \$d/$name")" || die "writing $name on the VPS failed"
  echo "  $name: $n bytes (0400, uid $uid)"
}
item() { printf %s "$(kc_get "$2")" | put "$1" "${3:-1000}"; }                                  # one Keychain item -> one file
opt_item() { if kc_has "$2"; then item "$@"; else printf '' | put "$1" "${3:-1000}"; fi; }    # optional: an EMPTY file when the item does not exist
# Cloudflare R2 credentials must have their exact shape (id 32 hex, secret 64 hex): a damaged copy/paste is refused here, before anything reaches the VPS.
# Only the item NAME is printed, never the value or its length.
r2_shape() { local v; v="$(kc_get "$1")"; [[ "$v" =~ ^[0-9a-f]{$2}$ ]] || die "Keychain item '$1' does not have the R2 shape ($2 lowercase hex characters); re-save it without extra characters"; }
if kc_has offhost-s3-access-key-id || kc_has offhost-s3-secret-access-key; then r2_shape offhost-s3-access-key-id 32; r2_shape offhost-s3-secret-access-key 64; fi
db_url() { if [ "$1" = owner ]; then printf 'postgresql://twins_owner:%s@%s:5432/twins' "$(kc_get pg-owner)" "$DBH"; else printf 'postgresql://twins_%s:%s@%s:5432/twins' "$1" "$(kc_get "pg-$1")" "$DBH"; fi; }

echo "Keychain service $KC -> $HOST:/opt/twins/secrets (database mode $MODE, host $DBH)$([ "$DRY" = yes ] && echo '  DRY RUN: nothing is sent')"
item pg_owner_password pg-owner
[ "$MODE" != dedicated ] || item postgres_init_password pg-owner 70
for r in app auth platform system; do item "pg_${r}_password" "pg-$r"; done
for r in owner app auth platform system; do db_url "$r" | put "db_url_$r" 1000; done
# twins_trader_bot (SE-13): from the Keychain when the Mac has it; otherwise generated ON THE VPS below. It is NOT added to the Mac Keychain here: the Mac
# launcher would then point the running :3180 trader bot at a role that instance does not have.
TB_FROM_KC=no; if kc_has pg-trader_bot; then TB_FROM_KC=yes; item pg_trader_bot_password pg-trader_bot; db_url trader_bot | put db_url_trader_bot 1000; fi
item redis_password redis 999
printf 'redis://default:%s@twins-redis:6379' "$(kc_get redis)" | put redis_url 1000
item api_key api-service-key
item webhook_secret telegram-webhook-secret
# the vault key ring, as the launcher's vault_env builds it: {"<id>":"<base64 key>",...}
vault_json() { local ids json="" id; ids="$(kc_get vault-key-ids)"; local IFS=,; for id in $ids; do [[ "$id" =~ ^[A-Za-z0-9-]+$ ]] || die "bad vault key id"; json+="${json:+,}\"$id\":\"$(kc_get "vault-key.$id")\""; done; printf '{%s}' "$json"; }
vault_json | put vault_keys 1000
item vault_active_key vault-active
for p in capture_ingest_token:capture-ingest-token tg_api_id:tg-api-id tg_api_hash:tg-api-hash tg_session_key:tg-session-key \
         smtp_host:smtp-host smtp_port:smtp-port smtp_user:smtp-user smtp_password:smtp-password mail_from:mail-from smtp_security:smtp-security mail_from_name:mail-from-name \
         mail_access_code_in_email:mail-access-code-in-email alert_email_to:alert-email-to offhost_s3_access_key_id:offhost-s3-access-key-id offhost_s3_secret_access_key:offhost-s3-secret-access-key; do
  opt_item "${p%%:*}" "${p#*:}"
done
# Alert destination (optional): the owner's Telegram alerts bot, when both Keychain items exist (shape-checked; values never printed). Otherwise the VPS-only empty files below.
if kc_has alert-telegram-bot-token || kc_has alert-telegram-chat-id; then
  [[ "$(kc_get alert-telegram-bot-token)" =~ ^[0-9]{6,12}:[A-Za-z0-9_-]{30,50}$ ]] || die "Keychain item 'alert-telegram-bot-token' does not have a Telegram bot token's shape"
  [[ "$(kc_get alert-telegram-chat-id)" =~ ^-?[0-9]{5,20}$ ]] || die "Keychain item 'alert-telegram-chat-id' is not a numeric chat id"
  item alert_telegram_bot_token alert-telegram-bot-token; item alert_telegram_chat_id alert-telegram-chat-id
fi
# VPS-only secrets: never overwritten when they already exist (the owner fills the alert destination later, on the VPS)
if [ "$DRY" = no ]; then
  "${SSH[@]}" 'set -e; umask 077; d=/opt/twins/secrets
    if [ ! -s $d/alert_relay_token ]; then t=$(mktemp $d/.in.XXXXXX); openssl rand -hex 24 | tr -d "\n" > $t; chown 1000:1000 $t; chmod 0400 $t; mv -f $t $d/alert_relay_token; echo "  alert_relay_token: generated on the VPS ($(stat -c %s $d/alert_relay_token) bytes)"; else echo "  alert_relay_token: kept"; fi
    if [ ! -s $d/pg_trader_bot_password ]; then t=$(mktemp $d/.in.XXXXXX); openssl rand -hex 24 | tr -d "\n" > $t; chown 1000:1000 $t; chmod 0400 $t; mv -f $t $d/pg_trader_bot_password; echo "  pg_trader_bot_password: generated on the VPS"; else echo "  pg_trader_bot_password: kept"; fi
    if [ ! -s $d/pg_feed_schedule_password ]; then t=$(mktemp $d/.in.XXXXXX); openssl rand -hex 24 | tr -d "\n" > $t; chown 1000:1000 $t; chmod 0400 $t; mv -f $t $d/pg_feed_schedule_password; echo "  pg_feed_schedule_password: generated on the VPS (migration 0108)"; else echo "  pg_feed_schedule_password: kept"; fi
    if [ ! -s $d/db_url_feed_schedule ]; then t=$(mktemp $d/.in.XXXXXX); printf "postgresql://twins_feed_schedule:%s@'"$DBH"':5432/twins" "$(cat $d/pg_feed_schedule_password)" > $t; chown 1000:1000 $t; chmod 0400 $t; mv -f $t $d/db_url_feed_schedule; echo "  db_url_feed_schedule: built on the VPS"; else echo "  db_url_feed_schedule: kept"; fi
    if [ ! -s $d/db_url_trader_bot ]; then t=$(mktemp $d/.in.XXXXXX); printf "postgresql://twins_trader_bot:%s@'"$DBH"':5432/twins" "$(cat $d/pg_trader_bot_password)" > $t; chown 1000:1000 $t; chmod 0400 $t; mv -f $t $d/db_url_trader_bot; echo "  db_url_trader_bot: built on the VPS"; else echo "  db_url_trader_bot: kept"; fi
    for n in alert_webhook_url alert_webhook_secret alert_telegram_bot_token alert_telegram_chat_id fred_api_key; do   # fred_api_key: FRED world data, filled later with set-secret.sh
      if [ ! -e $d/$n ]; then : > $d/$n; chown 1000:1000 $d/$n; chmod 0400 $d/$n; echo "  $n: created EMPTY (not configured)"; else echo "  $n: kept ($(stat -c %s $d/$n) bytes)"; fi
    done'
fi
echo "done. Check on the VPS (names, modes, sizes only): bash /opt/twins/releases/<sha>/infrastructure/vps-hostinger/preflight.sh"
