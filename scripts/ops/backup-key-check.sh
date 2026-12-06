#!/usr/bin/env bash
# TWINS backup-key storage check (gaps SA-15, D-15; owner decision OD-05). Verifies, WITHOUT printing or copying any secret, that the keys needed to read a backup
# exist where they must and match each other. Three steps, each run by a person (never by an agent; nothing here connects anywhere):
#
#   1. ON THE MAC:  bash scripts/ops/backup-key-check.sh mac --identity <path to the age identity file> [--out mac-keys.txt]
#        - derives the PUBLIC recipient from the identity (`age-keygen -y`): the identity itself is never read into a variable or printed;
#        - reads the vault key ring from the Keychain (service twins-local: vault-key-ids, vault-key.<id>, vault-active) and prints, per key id, a fingerprint
#          (the first 16 hex of SHA-256 of the key) - one-way, so it reveals nothing usable.
#   2. ON THE VPS:  sudo bash scripts/ops/backup-key-check.sh vps [--out vps-keys.txt]
#        - TWINS_BACKUP_AGE_RECIPIENT from /opt/twins/config/twins.env, and the same fingerprints of /opt/twins/secrets/vault_keys + vault_active_key;
#        - scans /opt/twins, /root, /home, /etc and /var/lib/twins* for a PRIVATE age identity (AGE-SECRET-KEY-1) and lists only the FILE NAMES found (must be none).
#   3. ANYWHERE:    bash scripts/ops/backup-key-check.sh compare mac-keys.txt vps-keys.txt
#        - PASS only when the recipients are equal, the key-id sets and every fingerprint are equal, the active key id is equal and no private identity is on the VPS;
#        - prints the escrow checklist the owner must answer (OD-05).
# The two report files hold only public data (a public age key, key ids, one-way fingerprints) and may be copied between machines.
# Exit: 0 PASS (compare) / report written (mac, vps), 1 FAIL, 2 usage or a tool is missing.
set -euo pipefail
case "$-" in *x*) echo "refusing to run under xtrace (it could print secrets)" >&2; exit 2;; esac
umask 077
die() { echo "backup-key-check: $*" >&2; exit 2; }
KC="${TWINS_KEYCHAIN_SERVICE:-twins-local}"
TWINS_ROOT="${TWINS_ROOT:-/opt/twins}"
SCAN_PATHS="${TWINS_KEYCHECK_SCAN:-$TWINS_ROOT /root /home /etc /var/lib/twins /var/lib/twins-monitor /var/lib/twins-kite}"
RECIPIENT_RE='^age1[023456789acdefghjklmnpqrstuvwxyz]{58}$'
fp() { shasum -a 256 2>/dev/null | cut -c1-16 || sha256sum | cut -c1-16; }   # stdin -> 16 hex

cmd="${1:-}"; shift || true
OUT=""; IDENTITY=""
case "$cmd" in
  mac|vps) while [ "$#" -gt 0 ]; do case "$1" in --identity) IDENTITY="${2:-}"; shift 2;; --out) OUT="${2:-}"; shift 2;; *) die "unknown option $1";; esac; done;;
  compare) [ "$#" -eq 2 ] || die "usage: compare <mac-report> <vps-report>";;
  *) sed -n '2,19p' "$0" | sed 's/^# \{0,1\}//'; exit 2;;
esac

emit() { if [ -n "$OUT" ]; then cat >"$OUT"; chmod 600 "$OUT"; echo "report written to $OUT (public data only)"; else cat; fi; }

if [ "$cmd" = mac ]; then
  [ "$(uname -s)" = Darwin ] && command -v security >/dev/null || die "run the mac step on the Mac that holds the Keychain"
  command -v age-keygen >/dev/null || die "age-keygen is required (brew install age)"
  [ -n "$IDENTITY" ] && [ -f "$IDENTITY" ] || die "--identity <age identity file> is required"
  mode="$(stat -f %Lp "$IDENTITY")"; [ $((8#$mode & 8#077)) -eq 0 ] || echo "backup-key-check: WARNING: $IDENTITY is readable by group or others (chmod 400 it)" >&2
  recipient="$(age-keygen -y "$IDENTITY" 2>/dev/null)" || die "the file is not an age identity"
  [[ "$recipient" =~ $RECIPIENT_RE ]] || die "age-keygen did not return a recipient"
  kc() { security find-generic-password -s "$KC" -a "$1" -w 2>/dev/null; }
  ids="$(kc vault-key-ids || true)"; active="$(kc vault-active || true)"
  {
    echo "side=mac"
    echo "age_recipient=$recipient"
    echo "vault_active=${active:-MISSING}"
    echo "vault_ids=${ids:-MISSING}"
    IFS=, read -r -a list <<<"$ids"
    for id in "${list[@]}"; do
      [[ "$id" =~ ^[A-Za-z0-9-]+$ ]] || { echo "vault_fp.invalid_id=1"; continue; }
      if kc "vault-key.$id" >/dev/null; then echo "vault_fp.$id=$(kc "vault-key.$id" | tr -d '\n' | fp)"; else echo "vault_fp.$id=MISSING"; fi
    done
  } | emit
  exit 0
fi

if [ "$cmd" = vps ]; then
  [ "$(id -u)" = 0 ] || die "run the vps step as root (it reads /opt/twins/secrets)"
  command -v python3 >/dev/null || die "python3 is required"
  recipient="$(sed -n 's/^TWINS_BACKUP_AGE_RECIPIENT=//p' "$TWINS_ROOT/config/twins.env" 2>/dev/null | tail -1 | tr -d "\"'")"
  found=""
  for p in $SCAN_PATHS; do [ -e "$p" ] || continue
    while IFS= read -r f; do found="${found:+$found,}$f"; done < <(grep -rlsI --exclude-dir=releases --exclude-dir=proc 'AGE-SECRET-KEY-1' "$p" 2>/dev/null | head -20 || true)
  done
  {
    echo "side=vps"
    echo "age_recipient=${recipient:-MISSING}"
    echo "vault_active=$(tr -d '\n' <"$TWINS_ROOT/secrets/vault_active_key" 2>/dev/null || echo MISSING)"
    # the ring is JSON {"<id>":"<base64 key>"}: python prints ids and fingerprints only; the values stay inside python
    python3 -I - "$TWINS_ROOT/secrets/vault_keys" <<'PY' || echo "vault_ids=UNREADABLE"
import hashlib, json, sys
try:
    ring = json.load(open(sys.argv[1]))
except Exception:
    print("vault_ids=UNREADABLE"); sys.exit(0)
ids = [k for k in ring if all(c.isalnum() or c == "-" for c in k)]
print("vault_ids=" + ",".join(ids))
for k in ids:
    print("vault_fp.%s=%s" % (k, hashlib.sha256(str(ring[k]).encode()).hexdigest()[:16]))
PY
    echo "private_identity_files=${found:-none}"
  } | emit
  exit 0
fi

# compare
M="$1"; V="$2"; [ -f "$M" ] && [ -f "$V" ] || die "both report files must exist"
get() { sed -n "s/^$2=//p" "$1" | tail -1; }
fails=0; row() { if [ "$2" = ok ]; then printf 'PASS  %s\n' "$1"; else printf 'FAIL  %s (%s)\n' "$1" "$2"; fails=$((fails + 1)); fi; }
[ "$(get "$M" side)" = mac ] && [ "$(get "$V" side)" = vps ] || die "the first file must be the mac report, the second the vps report"
mr="$(get "$M" age_recipient)"; vr="$(get "$V" age_recipient)"
if [[ ! "$vr" =~ $RECIPIENT_RE ]]; then row "the VPS has a public age recipient" "missing or malformed"; else row "the VPS has a public age recipient" ok; fi
if [ "$mr" = "$vr" ] && [ -n "$mr" ]; then row "the owner's identity decrypts what the VPS encrypts (recipients equal)" ok; else row "the owner's identity decrypts what the VPS encrypts" "recipients differ: backups made now CANNOT be read with this identity"; fi
mi="$(get "$M" vault_ids | tr ',' '\n' | sort | paste -sd, -)"; vi="$(get "$V" vault_ids | tr ',' '\n' | sort | paste -sd, -)"
if [ -n "$mi" ] && [ "$mi" = "$vi" ] && [ "$mi" != MISSING ]; then row "vault key ids equal on both sides" ok; else row "vault key ids equal on both sides" "mac=[$mi] vps=[$vi]"; fi
bad=""; for id in ${vi//,/ }; do [ "$(get "$M" "vault_fp.$id")" = "$(get "$V" "vault_fp.$id")" ] && [ "$(get "$M" "vault_fp.$id")" != MISSING ] || bad="$bad $id"; done
if [ -z "$bad" ] && [ -n "$vi" ]; then row "every vault key is the same key on both sides (fingerprints)" ok; else row "every vault key is the same key on both sides" "differs or missing:${bad:- none listed}"; fi
if [ "$(get "$M" vault_active)" = "$(get "$V" vault_active)" ]; then row "the active vault key id is the same" ok; else row "the active vault key id is the same" "differs"; fi
pf="$(get "$V" private_identity_files)"
if [ "$pf" = none ]; then row "no private age identity is stored on the VPS" ok; else row "no private age identity is stored on the VPS" "found in: $pf (move it off the server)"; fi
cat <<'EOF'

Escrow checklist (OD-05) - the owner answers each; the script cannot see these places:
  [ ] The age identity (the file given to the mac step) has a copy in a password manager entry, AND an offline copy (printed or on an encrypted USB key) kept apart from the Mac.
  [ ] Each vault key (Keychain items vault-key.<id> and vault-active) has the same two copies. Without them the credentials in a restored database cannot be opened.
  [ ] Someone other than the Mac can reach those copies if the Mac is lost (who: ______).
  [ ] The last restore drill passed with THIS identity (kits/restore-drill: /opt/twins/state/monitor/restore-drill.json ok=true, date: ______).
  [ ] The audit anchor (state/monitor/audit-anchor.json) is copied off the host with the backups (SA-04).
EOF
[ "$fails" = 0 ] && { echo; echo "RESULT: PASS"; exit 0; }
echo; echo "RESULT: FAIL ($fails)"; exit 1
