#!/bin/sh
# TWINS VPS: exports secrets from Docker secret FILES (/run/secrets/<name>) into the environment of the ONE process it then execs. Same contract as
# infrastructure/production/with-secrets.sh, plus OPTIONAL secrets:
#   entry.sh VAR=secret_name   (required: missing or empty stops the start, exit 78 EX_CONFIG)
#            VAR?=secret_name  (optional: an empty or missing file leaves VAR unset, exactly as the launcher does when a Keychain item does not exist)
#            ... -- <command> [args...]
# Values never appear in compose, an image layer, `docker inspect` (environment) or a process argument. Never run with `sh -x`.
set -eu
case "$-" in *x*) echo "entry: refusing to run under xtrace" >&2; exit 78;; esac
while [ "$#" -gt 0 ] && [ "$1" != "--" ]; do
  spec="$1"; shift
  var="${spec%%=*}"; name="${spec#*=}"; optional=no
  case "$var" in *\?) optional=yes; var="${var%\?}";; esac
  case "$var" in ''|*[!A-Z0-9_]*) echo "entry: bad variable name" >&2; exit 78;; esac
  case "$name" in ''|*[!a-z0-9_]*) echo "entry: bad secret name" >&2; exit 78;; esac
  f="/run/secrets/$name"
  if [ ! -s "$f" ]; then
    [ "$optional" = yes ] && continue
    echo "entry: secret '$name' is missing or empty" >&2; exit 78
  fi
  val="$(cat "$f")"
  export "$var=$val"
done
[ "${1:-}" = "--" ] || { echo "entry: usage: entry.sh VAR=secret [VAR?=secret] ... -- command" >&2; exit 78; }
shift
unset spec var name optional f val
exec "$@"
