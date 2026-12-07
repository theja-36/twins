#!/usr/bin/env bash
# TWINS VPS: sets ONE optional secret file in /opt/twins/secrets from a HIDDEN prompt. Runs ON THE VPS as root, e.g. (from the owner's Mac, nothing is pasted into a chat or a command line):
#   ssh -t root@<vps> 'bash /opt/twins/current/infrastructure/vps-hostinger/set-secret.sh fred_api_key'
# then restart only the container that reads it (docker restart twins-providers for fred_api_key; see docs/twins/VPS_DEPLOYMENT_RUNBOOK.md, "FRED world data").
#   - the value is read with `read -rs` (not echoed, never an argument, never logged); an EMPTY answer writes an empty file = "not configured" (entry.sh then leaves the variable unset)
#   - the file is written next to the target, set to owner 1000:1000 (the app user) and mode 0400, then moved into place atomically; only its name and size are printed
#   - only the names below are accepted (the optional secrets the owner fills in later); every required secret is installed by install-secrets-from-mac.sh
# Tests only: TWINS_SET_SECRET_DIR overrides the folder and TWINS_SET_SECRET_OWNER the owner (default 1000:1000).
set -euo pipefail
case "$-" in *x*) echo "refusing to run under xtrace (it could print the secret)" >&2; exit 2;; esac
set +x
umask 077
DIR="${TWINS_SET_SECRET_DIR:-/opt/twins/secrets}"
OWNER="${TWINS_SET_SECRET_OWNER:-1000:1000}"
ALLOWED=(fred_api_key smtp_host smtp_port smtp_user smtp_password smtp_security mail_from mail_from_name alert_email_to)

[ "$#" -eq 1 ] || { echo "usage: set-secret.sh <name>   (one of: ${ALLOWED[*]}); the value is asked for, hidden" >&2; exit 2; }
NAME="$1"
ok=no; for n in "${ALLOWED[@]}"; do [ "$n" = "$NAME" ] && ok=yes; done
[ "$ok" = yes ] || { echo "set-secret.sh: '$NAME' is not one of: ${ALLOWED[*]} (nothing changed)" >&2; exit 2; }
[ -d "$DIR" ] || { echo "set-secret.sh: the secrets folder does not exist (nothing changed)" >&2; exit 4; }

VALUE=""
if [ -t 0 ]; then IFS= read -rs -p "$NAME (hidden; empty = not configured): " VALUE || true; echo >&2
else IFS= read -rs VALUE || true; fi
VALUE="${VALUE%$'\r'}"

# shape checks (the bad value is never echoed)
bad() { echo "set-secret.sh: $1 (nothing changed)" >&2; exit 3; }
if [ -n "$VALUE" ]; then
  [ "${#VALUE}" -le 512 ] || bad "the value is too long"
  [[ "$VALUE" != *[[:cntrl:]]* ]] || bad "the value contains control characters"
  case "$NAME" in
    fred_api_key) [[ "$VALUE" =~ ^[A-Za-z0-9]{16,64}$ ]] || bad "that does not look like a FRED API key (about 32 letters and digits, no spaces)";;
    smtp_port) [[ "$VALUE" =~ ^[0-9]{1,5}$ ]] && [ "$VALUE" -ge 1 ] && [ "$VALUE" -le 65535 ] || bad "smtp_port must be a port number";;
    smtp_security) [ "$VALUE" = tls ] || [ "$VALUE" = starttls ] || bad "smtp_security must be tls or starttls";;
    smtp_host) [[ "$VALUE" =~ ^[A-Za-z0-9.-]{1,253}$ ]] || bad "smtp_host must be a host name";;
    mail_from|alert_email_to) [[ "$VALUE" =~ ^[^[:space:]@]+@[^[:space:]@]+$ ]] || bad "$NAME must be an e-mail address";;
  esac
fi

tmp="$(mktemp "$DIR/.set-secret.XXXXXX")"
trap 'rm -f "$tmp"' EXIT
printf '%s' "$VALUE" >"$tmp"   # printf is a shell builtin: the value is in no process argument
len="${#VALUE}"; unset VALUE
chown "$OWNER" "$tmp"
chmod 0400 "$tmp"
mv -f "$tmp" "$DIR/$NAME"
trap - EXIT
if [ "$len" -gt 0 ]; then echo "OK: $NAME saved ($len characters, mode 0400, owner $OWNER)."; else echo "OK: $NAME saved EMPTY (not configured; mode 0400, owner $OWNER)."; fi
case "$NAME" in
  fred_api_key) echo "Next: docker restart twins-providers   (only that container reads it)";;
  alert_email_to) echo "Next: docker restart twins-alert-relay";;
  *) echo "Next: docker restart twins-api twins-alert-relay   (the mail settings are read at start)";;
esac
