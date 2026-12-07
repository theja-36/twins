#!/usr/bin/env bash
# Offline test of vps-cleanup.sh with a stub `docker` (no Docker, no VPS): report mode changes nothing; the current and rollback releases are refused;
# --apply removes only the named superseded TWINS images; release archiving; dangling ids are checked. Run: bash test-vps-cleanup.sh
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; V="$HERE/vps-cleanup.sh"
T="$(mktemp -d "${TMPDIR:-/tmp}/vps-cleanup-test.XXXXXX")"; trap 'rm -rf "$T"' EXIT
mkdir -p "$T/bin" "$T/root/config" "$T/root/state" "$T/root/releases/222955dd5cd7" "$T/root/releases/56541db649da" "$T/root/releases/0f57745e1a04"
echo "TWINS_IMAGE_TAG=222955dd5cd7" >"$T/root/config/twins.env"
echo "2026-12-04T00:48:00Z 222955dd5cd7 dedicated previous=56541db649da" >"$T/root/state/releases.log"
printf 'MemTotal:       16375808 kB\n' >"$T/meminfo"
cat >"$T/bin/docker" <<'EOF'
#!/usr/bin/env bash
echo "docker $*" >>"$STUB_LOG"
case "$1 $2" in
  "images -qf") echo "abcdef123456";;
  "images -f") printf 'abcdef123456\t1GB\t2 days ago\t\n';;
  "images --format") case "$3" in *Size*) printf 'twins-app:222955dd5cd7\tid1\t1GB\tx\ntwins-app:56541db649da\tid2\t1GB\tx\ntwins-app:0f57745e1a04\tid3\t1GB\tx\nhermes:latest\tid5\t1GB\tx\n';;
                     *) printf 'twins-app:222955dd5cd7\ntwins-app:56541db649da\ntwins-app:0f57745e1a04\ntwins-backup:0f57745e1a04-pg16\nhermes:latest\n';; esac;;
  "ps -a") echo "twins-app:222955dd5cd7";;
  "ps -q") echo c1;;
  "inspect --format") echo "twins-api 805306368";;
  *) :;;
esac
EOF
chmod +x "$T/bin/docker"
export STUB_LOG="$T/log" PATH="$T/bin:$PATH" TWINS_ROOT="$T/root" TWINS_MEMINFO="$T/meminfo"
fails=0; check() { if eval "$2"; then echo "ok   $1"; else echo "FAIL $1"; fails=$((fails + 1)); fi; }
: >"$STUB_LOG"; out="$(bash "$V")"
check "report mode removes nothing" '! grep -qE "image rm|builder prune" "$STUB_LOG"'
check "report marks current and rollback KEEP" 'grep -q "twins-app:222955dd5cd7.*KEEP" <<<"$out" && grep -q "twins-app:56541db649da.*KEEP" <<<"$out"'
check "report never lists another product" '! grep -q hermes <<<"$out"'
check "current release refused" '! bash "$V" --remove-old-images 222955dd5cd7 --apply >/dev/null 2>&1'
check "rollback release refused by R1" '! bash "$V" --remove-old-images 56541db649da --apply >/dev/null 2>&1'
check "R2 needs --confirm-no-rollback" '! bash "$V" --remove-rollback-images 56541db649da --apply >/dev/null 2>&1'
check "R3 needs --confirm-shared-cache" '! bash "$V" --prune-build-cache 168 --apply >/dev/null 2>&1'
: >"$STUB_LOG"; bash "$V" --remove-old-images 0f57745e1a04 >/dev/null
check "dry run removes nothing" '! grep -q "image rm" "$STUB_LOG"'
bash "$V" --remove-old-images 0f57745e1a04 --apply >/dev/null
check "apply removes exactly the superseded set" '[ "$(grep -c "image rm" "$STUB_LOG")" = 2 ] && grep -q "image rm twins-backup:0f57745e1a04-pg16" "$STUB_LOG"'
bash "$V" --archive-releases 0f57745e1a04 --apply >/dev/null
check "release archived then removed" '[ ! -d "$T/root/releases/0f57745e1a04" ] && ls "$T/root/state"/releases-archive-*.tgz >/dev/null && [ -d "$T/root/releases/222955dd5cd7" ]'
printf 'abcdef123456\n999999999999\n' >"$T/ids"; : >"$STUB_LOG"; bash "$V" --remove-dangling-ids "$T/ids" --apply >/dev/null
check "only listed ids that are really dangling" '[ "$(grep -c "image rm" "$STUB_LOG")" = 1 ]'
[ "$fails" = 0 ] && echo "all passed" || { echo "$fails failed"; exit 1; }
