#!/usr/bin/env bash
# TWINS VPS clean-up (STORAGE_AND_RESOURCE_AUDIT.md R1-R7; INF-R2, INF-R5, ST-01/03/05, D-14; owner decision OD-08). PREPARED, NOT RUN BY AN AGENT. Runs ON THE VPS as root.
# DEFAULT = A READ-ONLY REPORT. Nothing is removed unless an action flag names the item AND --apply is given; without --apply an action prints what it would do.
# NEVER touched, whatever the flags: any container, image, volume or directory of another product (hermes, hos-*, arcatic-web, /opt/hermes-os, /opt/backups), any
# Docker volume (twins_* volumes hold the live data), /opt/twins/{secrets,config,state}, the CURRENT TWINS release (TWINS_IMAGE_TAG) and the ROLLBACK release
# (the `previous=` of the newest line of /opt/twins/state/releases.log), and any image a container still uses.
#
#   vps-cleanup.sh                                          report (docker system df, TWINS images with KEEP marks, dangling images, build cache, release dirs,
#                                                           backups, memory limits vs RAM)
#   vps-cleanup.sh --remove-old-images <tag>[,<tag>...]     R1: twins-app/-frontend/-capture/-backup images of those superseded releases
#   vps-cleanup.sh --remove-rollback-images <tag> --confirm-no-rollback
#                                                           R2: the rollback release's images (only after a newer release is proven: removes the one-step rollback)
#   vps-cleanup.sh --archive-releases <tag>[,<tag>...]      R4: tar.gz the release directories into /opt/twins/state, then remove them
#   vps-cleanup.sh --remove-dangling-ids <file>             R5: remove the dangling image ids listed in <file> (one per line), after the owner attributed them to TWINS
#   vps-cleanup.sh --prune-build-cache <hours> --confirm-shared-cache
#                                                           R3: `docker builder prune --filter until=<hours>h` (the BuildKit cache is HOST-WIDE: owner check first)
#   add --apply to really do the named actions.
# Exit: 0 ok, 1 an action failed, 2 usage / refused.
set -euo pipefail
case "$-" in *x*) echo "refusing to run under xtrace" >&2; exit 2;; esac
umask 077

TWINS_ROOT="${TWINS_ROOT:-/opt/twins}"
RELEASES="$TWINS_ROOT/releases"; STATE_DIR="$TWINS_ROOT/state"; ENV_FILE="$TWINS_ROOT/config/twins.env"
MEMINFO="${TWINS_MEMINFO:-/proc/meminfo}"
die() { echo "vps-cleanup: $*" >&2; exit 2; }
say() { printf '\n== %s\n' "$*"; }
TAG_RE='^[0-9a-f]{7,40}$'
FOREIGN_RE='hermes|^hos-|arcatic'

OLD_TAGS=""; ROLLBACK_RM=""; ARCHIVE_TAGS=""; DANGLING_FILE=""; CACHE_HOURS=""; CONFIRM_NO_RB=no; CONFIRM_CACHE=no; APPLY=no
while [ "$#" -gt 0 ]; do
  case "$1" in
    --remove-old-images) OLD_TAGS="${2:-}"; shift 2;;
    --remove-rollback-images) ROLLBACK_RM="${2:-}"; shift 2;;
    --archive-releases) ARCHIVE_TAGS="${2:-}"; shift 2;;
    --remove-dangling-ids) DANGLING_FILE="${2:-}"; shift 2;;
    --prune-build-cache) CACHE_HOURS="${2:-}"; shift 2;;
    --confirm-no-rollback) CONFIRM_NO_RB=yes; shift;;
    --confirm-shared-cache) CONFIRM_CACHE=yes; shift;;
    --apply) APPLY=yes; shift;;
    -h|--help) sed -n '2,23p' "$0" | sed 's/^# \{0,1\}//'; exit 0;;
    *) die "unknown option $1 (see --help)";;
  esac
done
command -v docker >/dev/null || die "docker is required"

kv() { [ -f "$1" ] || return 0; sed -n "s/^$2=//p" "$1" | tail -1 | tr -d "\"'"; }
CURRENT="$(kv "$ENV_FILE" TWINS_IMAGE_TAG)"
ROLLBACK=""
if [ -f "$STATE_DIR/releases.log" ]; then ROLLBACK="$(tail -1 "$STATE_DIR/releases.log" | sed -n 's/.*previous=\([0-9a-f]*\).*/\1/p')"; fi
short() { printf %s "$1" | cut -c1-12; }
is_kept() { local t; t="$(short "$1")"; { [ -n "$CURRENT" ] && [ "$t" = "$(short "$CURRENT")" ]; } || { [ -n "$ROLLBACK" ] && [ "$t" = "$(short "$ROLLBACK")" ]; }; }
images_of_tag() { docker images --format '{{.Repository}}:{{.Tag}}' | grep -E "^twins-(app|frontend|capture|backup):$1(-pg1[0-9])?$" || true; }
in_use() { docker ps -a --format '{{.Image}}' | grep -qxF "$1"; }
run() { if [ "$APPLY" = yes ]; then echo "  + $*"; "$@"; else echo "  (would run) $*"; fi; }

report() {
  say "TWINS releases: current=${CURRENT:-unknown} rollback=${ROLLBACK:-unknown} (both KEPT)"
  [ -n "$CURRENT" ] || echo "  WARNING: $ENV_FILE has no TWINS_IMAGE_TAG; every action is refused until it does"
  say "docker system df (host-wide: includes other products, which this script never touches)"
  docker system df || true
  say "TWINS images"
  docker images --format '{{.Repository}}:{{.Tag}}\t{{.ID}}\t{{.Size}}\t{{.CreatedSince}}' | grep -E '^twins-' | sort | while IFS=$'\t' read -r ref id size age; do
    tag="${ref#*:}"; tag="${tag%-pg1[0-9]}"; mark="REMOVABLE (R1, owner approval)"
    if is_kept "$tag"; then mark="KEEP"; fi
    if in_use "$ref"; then mark="$mark, IN USE"; fi
    printf '  %-48s %s %8s %-16s %s\n' "$ref" "$id" "$size" "$age" "$mark"
  done
  say "dangling images (NOT attributed: R5 needs the owner to attribute each id first)"
  docker images -f dangling=true --format '{{.ID}}\t{{.Size}}\t{{.CreatedSince}}\t{{.Labels}}' | head -100 | while IFS=$'\t' read -r id size age labels; do
    printf '  %s %8s %-16s labels: %s\n' "$id" "$size" "$age" "$(printf %s "${labels:-none}" | cut -c1-80)"; done
  echo "  count: $(docker images -qf dangling=true | wc -l | tr -d ' ')"
  say "build cache (host-wide BuildKit cache: R3)"
  docker buildx du 2>/dev/null | tail -3 || docker system df | grep -i 'build cache' || true
  say "release directories ($RELEASES)"
  if [ -d "$RELEASES" ]; then
    for d in "$RELEASES"/*/; do [ -d "$d" ] || continue; t="$(basename "$d")"
      mark="REMOVABLE (R4, archive first)"; if is_kept "$t"; then mark="KEEP"; fi
      [ -n "$(images_of_tag "$(short "$t")")" ] && mark="$mark; images present"
      printf '  %-14s %6s  %s\n' "$t" "$(du -sh "$d" 2>/dev/null | cut -f1)" "$mark"; done
  else echo "  none"; fi
  say "backups ($STATE_DIR/backups/local)"
  if [ -d "$STATE_DIR/backups/local" ]; then
    echo "  $(find "$STATE_DIR/backups/local" -maxdepth 1 -name 'twins-vps-*.dump.age' | wc -l | tr -d ' ') encrypted dumps, $(du -sh "$STATE_DIR/backups/local" | cut -f1)"
  fi
  keep="$(kv "$ENV_FILE" TWINS_BACKUP_KEEP_DAYS)"; echo "  TWINS_BACKUP_KEEP_DAYS=${keep:-unset (everything kept: R6 proposes 14)}"
  say "memory: container limits vs RAM"
  ram_kb="$(awk '/^MemTotal:/ {print $2}' "$MEMINFO" 2>/dev/null || echo 0)"
  twins=0; other=0; unlimited=0
  while read -r name mem; do
    [ -n "$name" ] || continue
    if [ "$mem" = 0 ]; then unlimited=$((unlimited + 1)); continue; fi
    case "$name" in twins*) twins=$((twins + mem / 1048576)); printf '  %-24s limit %6s MiB\n' "$name" "$((mem / 1048576))";; *) other=$((other + mem / 1048576));; esac
  done < <(docker ps -q | xargs -r docker inspect --format '{{.Name}} {{.HostConfig.Memory}}' | sed 's#^/##')
  echo "  TWINS running containers: $twins MiB; other products (aggregate only, not ours to change): $other MiB; without a limit: $unlimited"
  echo "  RAM: $((ram_kb / 1024)) MiB. Sum of limits: $((twins + other)) MiB$([ $((twins + other)) -gt $((ram_kb / 1024)) ] && echo " (OVER-COMMITTED: R7)")"
  say "TWINS memory use now (docker stats snapshot; repeat on several days before applying memory-limits.diff)"
  docker stats --no-stream --format '{{.Name}}\t{{.MemUsage}}\t{{.MemPerc}}' 2>/dev/null | grep -E '^twins' | sed 's/^/  /' || true
  say "nothing was changed (report only)"
}

refuse_tag() {   # refuse_tag <tag> <allow-rollback yes|no>
  [[ "$1" =~ $TAG_RE ]] || die "'$1' is not a release tag"
  [ -n "$CURRENT" ] || die "the current release is unknown ($ENV_FILE): refusing every removal"
  [ "$(short "$1")" != "$(short "$CURRENT")" ] || die "$1 is the CURRENT release: never removed"
  if [ "$2" = no ] && [ -n "$ROLLBACK" ] && [ "$(short "$1")" = "$(short "$ROLLBACK")" ]; then die "$1 is the ROLLBACK release: use --remove-rollback-images with --confirm-no-rollback"; fi
  if [ "$2" = no ] && [ -z "$ROLLBACK" ]; then die "the rollback release is unknown ($STATE_DIR/releases.log): refusing, so the rollback target cannot be removed by mistake"; fi
}
remove_images() {   # remove_images <tag>
  local ref rc=0
  for ref in $(images_of_tag "$(short "$1")"); do
    if printf %s "$ref" | grep -Eq "$FOREIGN_RE"; then echo "  skip $ref (not a TWINS image)"; continue; fi
    if in_use "$ref"; then echo "  skip $ref (a container uses it)"; continue; fi
    run docker image rm "$ref" || rc=1
  done
  return "$rc"
}

acted=no; rc=0
if [ -n "$OLD_TAGS" ]; then acted=yes; say "R1: remove superseded TWINS image sets: $OLD_TAGS"
  for t in ${OLD_TAGS//,/ }; do refuse_tag "$t" no; remove_images "$t" || rc=1; done; fi
if [ -n "$ROLLBACK_RM" ]; then acted=yes; say "R2: remove the rollback release's images: $ROLLBACK_RM"
  [ "$CONFIRM_NO_RB" = yes ] || die "--remove-rollback-images needs --confirm-no-rollback (it removes the one-step rollback)"
  refuse_tag "$ROLLBACK_RM" yes; remove_images "$ROLLBACK_RM" || rc=1; fi
if [ -n "$ARCHIVE_TAGS" ]; then acted=yes; say "R4: archive and remove release directories: $ARCHIVE_TAGS"
  list=(); for t in ${ARCHIVE_TAGS//,/ }; do refuse_tag "$t" no; [ -d "$RELEASES/$t" ] || die "no release directory $RELEASES/$t"; list+=("$t"); done
  archive="$STATE_DIR/releases-archive-$(date -u +%Y%m%dT%H%M%SZ).tgz"
  run tar -C "$RELEASES" -czf "$archive" "${list[@]}"
  if [ "$APPLY" = yes ]; then tar -tzf "$archive" >/dev/null || die "the archive cannot be read back: nothing removed"; fi
  for t in "${list[@]}"; do run rm -rf -- "${RELEASES:?}/$t"; done; fi
if [ -n "$DANGLING_FILE" ]; then acted=yes; say "R5: remove attributed dangling images listed in $DANGLING_FILE"
  [ -f "$DANGLING_FILE" ] || die "no such file $DANGLING_FILE"
  dangling="$(docker images -qf dangling=true --no-trunc | sed 's/^sha256://' | cut -c1-12)"
  while IFS= read -r id || [ -n "$id" ]; do
    id="${id%%#*}"; id="$(printf %s "$id" | tr -d '[:space:]')"; [ -n "$id" ] || continue
    [[ "$id" =~ ^[0-9a-f]{12,64}$ ]] || die "'$id' is not an image id"
    if ! printf '%s\n' "$dangling" | grep -qx "$(printf %s "$id" | cut -c1-12)"; then echo "  skip $id (not a dangling image)"; continue; fi
    run docker image rm "$id" || rc=1
  done <"$DANGLING_FILE"; fi
if [ -n "$CACHE_HOURS" ]; then acted=yes; say "R3: prune build cache older than ${CACHE_HOURS}h (HOST-WIDE)"
  [[ "$CACHE_HOURS" =~ ^[0-9]{2,5}$ ]] && [ "$CACHE_HOURS" -ge 24 ] || die "--prune-build-cache needs a whole number of hours, at least 24"
  [ "$CONFIRM_CACHE" = yes ] || die "--prune-build-cache needs --confirm-shared-cache (the owner checked that no other product relies on the cache)"
  run docker builder prune -f --filter "until=${CACHE_HOURS}h" || rc=1; fi

if [ "$acted" = no ]; then report; elif [ "$APPLY" = no ]; then echo; echo "dry run: add --apply to do the actions above"; fi
exit "$rc"
