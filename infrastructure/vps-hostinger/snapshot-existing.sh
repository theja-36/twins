#!/usr/bin/env bash
# TWINS VPS: READ-ONLY snapshot of the EXISTING (non-TWINS) services, for the before/after comparison the owner requires around every TWINS change.
# Prints: containers (image id, start time, restarts, health, limits), networks, volume count, hermes-os config hashes, listening TCP, ufw, hos-* timers, site checks.
# It writes nothing, restarts nothing and prints no secret value (config files are hashed, never shown).
#   ssh root@<vps> 'bash -s' < infrastructure/vps-hostinger/snapshot-existing.sh > evidence.txt
set -uo pipefail
echo "# VPS existing services — $(date -u +%FT%TZ) (read-only; no secret values)"
echo "## containers (name | image id | started | restarts | health | limits)"
for c in $(docker ps -a --format '{{.Names}}' | grep -v '^twins' | sort); do
  docker inspect "$c" --format '/{{.Name}} | {{slice .Image 7 19}} | {{.State.StartedAt}} | {{.RestartCount}} | {{with index .State "Health"}}{{index . "Status"}}{{else}}no-healthcheck{{end}} | mem={{.HostConfig.Memory}} cpus={{.HostConfig.NanoCpus}}' | sed 's#^//#/#'
done
echo "## networks (non-TWINS)"; docker network ls --format '{{.ID}} {{.Name}} {{.Driver}}' | grep -v ' twins' | sort -k2
echo "## volumes (count, non-TWINS)"; docker volume ls -q | grep -vc '^twins'
echo "## config hashes"; sha256sum /opt/hermes-os/caddy/Caddyfile /opt/hermes-os/compose.yaml /opt/hermes-os/.env 2>/dev/null
echo "## listening TCP"; ss -Hltn | awk '{print $4}' | sort -u
echo "## ufw"; ufw status numbered 2>/dev/null
echo "## timers (hos-*)"; systemctl list-timers --all --no-legend 2>/dev/null | grep -o 'hos-[a-z-]*\.timer' | sort -u
echo "## site checks"
printf 'https://srv1789481.hstgr.cloud/login -> %s\n' "$(curl -s -o /dev/null -m 15 -w '%{http_code}' --resolve srv1789481.hstgr.cloud:443:127.0.0.1 https://srv1789481.hstgr.cloud/login)"
for p in 3000 5678 8642; do printf '127.0.0.1:%s -> %s\n' "$p" "$(curl -s -o /dev/null -m 10 -w '%{http_code}' "http://127.0.0.1:$p/")"; done
