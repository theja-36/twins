#!/usr/bin/env bash
# TWINS VPS backup (run by the systemd timer twins-backup.timer nightly, and by deploy.sh before every migration). Runs ON THE VPS as root:
#   bash /opt/twins/current/infrastructure/vps-hostinger/backup-vps.sh [--pre-deploy]
# 1. LOCAL: pg_dump -Fc of the `twins` database ONLY (as twins_owner, with the server's own major version), proved readable (pg_restore --list), ENCRYPTED to the PUBLIC age
#    recipient (TWINS_BACKUP_AGE_RECIPIENT; the private key is never on the VPS), plaintext deleted -> /opt/twins/state/backups/local/twins-vps-<stamp>.dump.age (+ .sha256).
#    Status: /opt/twins/state/monitor/backup.json (scripts/ops/local-persistent/backup-local.ts, the keys the scheduler's ops.backup.* rules read).
# 2. OFF-HOST (only when TWINS_BACKUP_S3_ENDPOINT + _BUCKET are set and both S3 secret files are non-empty): scripts/ops/offhost-backup.ts backup (its own snapshot dump, bundle,
#    age encryption, upload, re-download, re-checksum). Status: monitor/offhost-backup.json. Never in --pre-deploy (a deploy must not wait on the network).
# 3. Retention of local copies: everything is kept unless TWINS_BACKUP_KEEP_DAYS (>= 7) is set; then older copies are removed, the newest 7 always kept.
# Failure: a CRITICAL alert through the host alert hook (/usr/local/sbin/twins-alert.sh) and a non-zero exit (systemd OnFailure raises one too). Exit 0 ok, 1 local failed, 4 off-host failed.
# The vault key ring is NOT in the backup (as on the Mac): keep the Keychain's vault-key.* items escrowed, or the credentials in a restored copy cannot be opened.
# shellcheck source=infrastructure/vps-hostinger/lib.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"
PRE=no; for a in "$@"; do case "$a" in --pre-deploy) PRE=yes;; *) die "usage: backup-vps.sh [--pre-deploy]";; esac; done
[ "$(id -u)" = 0 ] || die "run as root"
load_config
# backups always run with the compose files of the release they belong to (the env file names its tag)
[[ "$(kv "$ENV_FILE" TWINS_BACKUP_AGE_RECIPIENT)" =~ ^age1[023456789acdefghjklmnpqrstuvwxyz]{58}$ ]] || { alert_hook backup.failed CRITICAL backup config_error "VPS backup: no PUBLIC age recipient configured; nothing was backed up."; die "TWINS_BACKUP_AGE_RECIPIENT is not a public age key: refusing (no unencrypted backups)"; }
install -d -m 0700 -o 1000 -g 1000 "$STATE_DIR/monitor" "$STATE_DIR/backups" "$STATE_DIR/backups/local" "$STATE_DIR/backups/spool"
[ -f "$GEN_DIR/common.env" ] || { install -d -m 0700 "$GEN_DIR"; : >"$GEN_DIR/common.env"; : >"$GEN_DIR/api.env"; : >"$GEN_DIR/worker.env"; chmod 600 "$GEN_DIR"/*.env; }
# disk guard (the launcher's CRITICAL threshold: 5 GiB): a dump on a nearly full disk can stop PostgreSQL itself
avail_kb="$(df -Pk "$STATE_DIR" | awk 'NR==2 {print $4}')"
[ "${avail_kb:-0}" -ge $((5 * 1048576)) ] || { alert_hook backup.failed CRITICAL backup disk_guard "VPS backup refused: less than 5 GiB free."; die "less than 5 GiB free: backup refused"; }

run_backup() { dc --profile backup run --rm --no-deps -T backup "$@"; }
status() { run_backup node --import tsx scripts/ops/local-persistent/backup-local.ts status --dir /monitor "$@" >/dev/null || echo "twins-vps: WARNING: backup status file not written" >&2; }

say "$(date -u +%FT%TZ) local encrypted backup ($([ "$PRE" = yes ] && echo pre-deploy || echo scheduled))"
line="$(run_backup node --import tsx /opt/twins/local-encrypted-dump.mjs | tail -1)" || true
echo "  $line"
if [[ "$line" =~ \"ok\":true,\"file\":\"(twins-vps-[0-9TZ]+\.dump\.age)\",\"bytes\":([0-9]+) ]]; then
  file="${BASH_REMATCH[1]}"; bytes="${BASH_REMATCH[2]}"
  status --ok --file "$file" --bytes "$bytes"
  [ "$PRE" = no ] || printf '%s %s %s\n' "$(date -u +%FT%TZ)" "$IMAGE_TAG" "$file" >>"$STATE_DIR/pre-deploy-backups.log"
else
  step="$(sed -n 's/.*"step":"\([a-z_]*\)".*/\1/p' <<<"$line")"
  status --failed --step "${step:-unknown}"
  alert_hook --detail "step=${step:-unknown}" backup.failed CRITICAL backup local_backup_failed "VPS local encrypted backup failed."
  die "local backup FAILED (step ${step:-unknown})"
fi

keep="$(kv "$ENV_FILE" TWINS_BACKUP_KEEP_DAYS)"
if [ -n "$keep" ]; then
  [[ "$keep" =~ ^[0-9]+$ ]] && [ "$keep" -ge 7 ] || die "TWINS_BACKUP_KEEP_DAYS must be a whole number >= 7"
  mapfile -t all < <(find "$STATE_DIR/backups/local" -maxdepth 1 -name 'twins-vps-*.dump.age' -printf '%f\n' | sort -r)
  i=0; for f in "${all[@]}"; do i=$((i + 1)); [ "$i" -gt 7 ] || continue
    if [ -n "$(find "$STATE_DIR/backups/local/$f" -mtime +"$keep" 2>/dev/null)" ]; then rm -f "$STATE_DIR/backups/local/$f" "$STATE_DIR/backups/local/$f.sha256"; echo "  retention: removed $f"; fi; done
fi

[ "$PRE" = no ] || exit 0
if [ -n "$(kv "$ENV_FILE" TWINS_BACKUP_S3_ENDPOINT)" ] && [ -n "$(kv "$ENV_FILE" TWINS_BACKUP_S3_BUCKET)" ] && [ -s "$SECRETS_DIR/offhost_s3_access_key_id" ] && [ -s "$SECRETS_DIR/offhost_s3_secret_access_key" ]; then
  say "off-host copy (scripts/ops/offhost-backup.ts)"
  if ! run_backup node --import tsx scripts/ops/offhost-backup.ts backup; then
    alert_hook backup.failed CRITICAL backup offhost_failed "VPS off-host backup failed; the local encrypted copy exists."
    echo "twins-vps: off-host copy FAILED; status in $STATE_DIR/monitor/offhost-backup.json" >&2; exit 4
  fi
else echo "  off-host copy: NOT CONFIGURED (owner decision; local encrypted copy only). Nothing was sent."; fi
