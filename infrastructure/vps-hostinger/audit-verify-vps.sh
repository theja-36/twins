#!/usr/bin/env bash
# TWINS VPS: read-only audit-chain verification (the launcher's `audit-verify`), run daily by twins-audit-verify.timer. ON THE VPS as root.
# Anchor + status: /opt/twins/state/monitor/{audit-anchor.json,audit-verify.json} (read by the scheduler's ops.audit.* rules and Operations). Writes nothing in the database.
# shellcheck source=infrastructure/vps-hostinger/lib.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"
[ "$(id -u)" = 0 ] || die "run as root"
load_config
install -d -m 0700 -o 1000 -g 1000 "$STATE_DIR/monitor"
[ -f "$GEN_DIR/common.env" ] || die "no deploy has rendered $GEN_DIR yet"
dc --profile ops run --rm --no-deps -T audit-verify || { alert_hook audit.verification_failed CRITICAL audit-verify verify_failed "VPS audit-chain verification failed."; die "audit-chain verification FAILED (status in $STATE_DIR/monitor/audit-verify.json)"; }
