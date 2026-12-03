#!/usr/bin/env bash
# TWINS: build the images ON THE VPS (amd64) from ONE committed state. RUNS ON THE MAC:
#   bash infrastructure/vps-hostinger/build-on-vps.sh --host root@<vps> [--commit <rev>] [--db-mode dedicated|reuse] [--with-capture]
# 1. refuses a dirty working tree (tracked changes) on the Mac, so the tag always names exactly what was built;
# 2. `git archive` of the commit (committed files only) -> a tarball in a private temp dir -> scp to /opt/twins/incoming/ -> extracted to /opt/twins/releases/<sha>/ (read-only);
# 3. on the VPS, with BuildKit, at low CPU and I/O priority (nice 10, ionice idle), so hermes-os keeps its share:
#      twins-app:<sha>                  infrastructure/staging/Dockerfile
#      twins-frontend:<sha>             infrastructure/production/Dockerfile.frontend
#      twins-backup:<sha>-pg<major>     infrastructure/vps-hostinger/Dockerfile.backup (pg_dump of the database server's major: 16 dedicated, 17 reuse)
#      twins-capture:<sha>              infrastructure/staging/Dockerfile.capture (only with --with-capture: compiles TDLib, ~20-40 min on 2 jobs)
# Builds images only: nothing is started, stopped or deployed (deploy.sh does that, with the owner's approval). Base images are pulled by their pinned digests.
set -euo pipefail
case "$-" in *x*) echo "refusing to run under xtrace" >&2; exit 2;; esac
die() { echo "build-on-vps: $*" >&2; exit 1; }
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
HOST=""; REV=HEAD; MODE=dedicated; CAPTURE=no
while [ "$#" -gt 0 ]; do case "$1" in --host) HOST="${2:-}"; shift 2;; --commit) REV="${2:-}"; shift 2;; --db-mode) MODE="${2:-}"; shift 2;; --with-capture) CAPTURE=yes; shift;; *) die "usage: --host root@<vps> [--commit <rev>] [--db-mode dedicated|reuse] [--with-capture]";; esac; done
[[ "$HOST" =~ ^[a-z_][a-z0-9_-]*@[A-Za-z0-9.-]+$ ]] || die "--host must look like root@<host or ip>"
case "$MODE" in dedicated) PGM=16;; reuse) PGM=17;; *) die "--db-mode must be dedicated or reuse";; esac

dirty="$(git -C "$ROOT" status --porcelain --untracked-files=no)"
[ -z "$dirty" ] || die "the working tree has uncommitted changes ($(printf '%s\n' "$dirty" | wc -l | tr -d ' ') files): commit first; an image tag must name one commit"
SHA="$(git -C "$ROOT" rev-parse --short=12 "$REV^{commit}")" || die "unknown commit '$REV'"
[[ "$SHA" =~ ^[0-9a-f]{12}$ ]] || die "unexpected commit id"
echo "commit $SHA: $(git -C "$ROOT" log -1 --format=%s "$SHA" | cut -c1-90)"

TMP="$(mktemp -d "${TMPDIR:-/tmp}/twins-build.XXXXXX")"; trap 'rm -rf "$TMP"' EXIT
git -C "$ROOT" archive --format=tar.gz -o "$TMP/twins-$SHA.tar.gz" "$SHA"
echo "archive: $(wc -c <"$TMP/twins-$SHA.tar.gz" | tr -d ' ') bytes, sha256 $(shasum -a 256 "$TMP/twins-$SHA.tar.gz" | cut -c1-16)"

CTL="$TMP/ssh"; SSHO=(-o ControlMaster=auto -o ControlPath="$CTL" -o ControlPersist=120 -o BatchMode=yes)
ssh "${SSHO[@]}" "$HOST" 'test "$(uname -m)" = x86_64 && test "$(id -u)" = 0 && install -d -m 0700 /opt/twins /opt/twins/incoming /opt/twins/releases' || die "the VPS is not amd64, not reachable as root, or /opt/twins cannot be created"
scp "${SSHO[@]}" -q "$TMP/twins-$SHA.tar.gz" "$HOST:/opt/twins/incoming/twins-$SHA.tar.gz"
LOCAL_SUM="$(shasum -a 256 "$TMP/twins-$SHA.tar.gz" | cut -d' ' -f1)"

# The remote script receives only the commit id, the PostgreSQL major and the capture choice (all validated above).
ssh "${SSHO[@]}" "$HOST" "bash -s -- $SHA $PGM $CAPTURE $LOCAL_SUM" <<'REMOTE'
set -euo pipefail
SHA="$1"; PGM="$2"; CAPTURE="$3"; SUM="$4"
TB="/opt/twins/incoming/twins-$SHA.tar.gz"; REL="/opt/twins/releases/$SHA"
[ "$(sha256sum "$TB" | cut -d' ' -f1)" = "$SUM" ] || { echo "archive checksum mismatch after copy" >&2; exit 1; }
if [ -f "$REL/.extracted" ]; then echo "release $REL already extracted"; else
  rm -rf "$REL.tmp"; mkdir -p "$REL.tmp"; tar -xzf "$TB" -C "$REL.tmp"; chmod -R go-w "$REL.tmp"; touch "$REL.tmp/.extracted"; mv "$REL.tmp" "$REL"; fi
cd "$REL"; mkdir -p /opt/twins/build-logs; chmod 700 /opt/twins/build-logs
export DOCKER_BUILDKIT=1
b() { echo "── building $1"; nice -n 10 ionice -c3 docker build --progress=plain "${@:2}" -t "$1" . >"/opt/twins/build-logs/$(echo "$1" | tr ":/" "__").log" 2>&1 || { echo "   FAILED: tail of the build log:"; tail -25 "/opt/twins/build-logs/$(echo "$1" | tr ":/" "__").log"; exit 1; }; docker image inspect -f "   $1  {{.Id}}  {{.Size}} bytes  {{.Architecture}}" "$1"; }
b "twins-app:$SHA" -f infrastructure/staging/Dockerfile
b "twins-frontend:$SHA" -f infrastructure/production/Dockerfile.frontend
b "twins-backup:$SHA-pg$PGM" -f infrastructure/vps-hostinger/Dockerfile.backup --build-arg "APP_IMAGE=twins-app:$SHA" --build-arg "PG_IMAGE=postgres:$PGM-bookworm"
[ "$CAPTURE" != yes ] || b "twins-capture:$SHA" -f infrastructure/staging/Dockerfile.capture --build-arg TD_JOBS=2
rm -f "$TB"
echo "built on $(hostname) for commit $SHA. Next (owner-approved): set TWINS_IMAGE_TAG=$SHA in /opt/twins/config/twins.env, then $REL/infrastructure/vps-hostinger/preflight.sh and deploy.sh"
REMOTE
