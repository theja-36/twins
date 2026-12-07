#!/bin/sh
# Phase C (production compose): exports secrets from Docker secret FILES (/run/secrets/<name>, mounted 0400 by compose from root-only host files) into the environment of the ONE process
# it then execs. The values never appear in the compose file, an image layer, `docker inspect` (environment section) or a process argument.
#   with-secrets.sh VAR=secret_name [VAR=secret_name ...] -- <command> [args...]
# A named secret file that is missing or empty stops the start (exit 78, EX_CONFIG): a service never starts without a credential it was configured to have.
set -eu
while [ "$#" -gt 0 ] && [ "$1" != "--" ]; do
  var="${1%%=*}"; name="${1#*=}"; shift
  case "$var" in ''|*[!A-Z0-9_]*) echo "with-secrets: bad variable name" >&2; exit 78;; esac
  case "$name" in ''|*[!a-z0-9_]*) echo "with-secrets: bad secret name" >&2; exit 78;; esac
  f="/run/secrets/$name"
  [ -s "$f" ] || { echo "with-secrets: secret '$name' is missing or empty" >&2; exit 78; }
  val="$(cat "$f")"
  export "$var=$val"
done
[ "${1:-}" = "--" ] || { echo "with-secrets: usage: with-secrets.sh VAR=secret ... -- command" >&2; exit 78; }
shift
exec "$@"
