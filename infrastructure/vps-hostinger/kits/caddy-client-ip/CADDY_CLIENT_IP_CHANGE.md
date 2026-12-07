# Caddy visitor-IP change (SA-01, with SA-19 in the same window): prepared, not applied

Owner decision OD-03. Financial risk policy impact: NO CHANGE (only the sign-in and write throttles' bucket key changes).

## The problem

`twins-web` throttles sign-in (30 tries / 10 min), onboarding (40 / 10 min) and browser writes (30 / min) **per source address** (`frontend/src/bff/throttle.ts`, `clientKey`). It learns the address only from the header named by `TWINS_TRUST_PROXY_HEADER`. Today hos-caddy sends no such header and the variable is unset, so every visitor is the one bucket `shared`: 30 sign-in attempts by anyone block sign-in for everyone, and one script can use up the write bucket that also carries position exit/stop.

## The change (three parts, one window)

| Part | File in this kit | What |
|---|---|---|
| A. TWINS site block | `caddy-client-ip.diff` → `Caddyfile.twins-site.client-ip.proposed` | `header_up X-Twins-Client-Ip {client_ip}` inside the TWINS `reverse_proxy`. `header_up` **replaces** any value a visitor sends. |
| B. Global option (only if Cloudflare proxies the name) | `caddy-global-servers.snippet` | `servers { trusted_proxies static <Cloudflare ranges>; client_ip_headers CF-Connecting-IP }`, so `{client_ip}` is the visitor, not a Cloudflare edge. Without B, behind Cloudflare, visitors share one bucket per Cloudflare edge address: better than today, not per visitor. |
| C. twins-web | `web-trust-proxy.diff` | `TWINS_TRUST_PROXY_HEADER: x-twins-client-ip` in the `web` service. **Only after A is live**, never before (a visitor could then pick their own bucket). |

SA-19 (same edit, optional): the live TWINS block uses `tls internal`, which Cloudflare accepts only in "Full" (not strict). With a Cloudflare origin certificate (created by the owner in the Cloudflare dashboard, saved on the VPS as `/opt/hermes-os/caddy/certs/twins-origin.pem` and `twins-origin-key.pem`, mode 0600, path as mounted inside hos-caddy), replace `tls internal` in the TWINS block with `tls /etc/caddy/certs/twins-origin.pem /etc/caddy/certs/twins-origin-key.pem` (check the mount path first) and set Cloudflare SSL to "Full (strict)" **after** the reload succeeds.

Exempting exit/stop from the shared write bucket (the second half of the SA-01 resolution) is frontend work (`frontend/src/bff/handlers.ts`), outside this kit.

## Pre-checks (read-only)

1. `docker exec hos-caddy caddy version` is 2.7 or newer (`trusted_proxies static` and `client_ip_headers` in `servers`).
2. Find the config path inside the container: `docker inspect hos-caddy --format '{{json .Mounts}}'` (expected `/opt/hermes-os/caddy/Caddyfile` → `/etc/caddy/Caddyfile`).
3. Is the name proxied by Cloudflare? `dig +short <TWINS_HOSTNAME>` returns Cloudflare addresses → yes, apply B.
4. For B: `grep -nE 'client_ip|trusted_proxies|servers' /opt/hermes-os/caddy/Caddyfile`. If another site already uses a `client_ip` matcher or a `servers` block, stop and merge by hand with the owner (another product's behaviour is not ours to change silently).
5. Cloudflare's current ranges: `curl -s https://www.cloudflare.com/ips-v4; curl -s https://www.cloudflare.com/ips-v6` and compare with the snippet.
6. Quiet window: outside 09:00–15:45 IST on a trading day. A `caddy reload` is graceful (no restart), but a config error would affect every site on hos-caddy.

## Apply

```
TS=$(date -u +%Y%m%dT%H%M%SZ)
cp -p /opt/hermes-os/caddy/Caddyfile /opt/hermes-os/caddy/Caddyfile.before-client-ip-$TS
# A: in the TWINS site block, after `header_up X-Forwarded-Proto https`, add:   header_up X-Twins-Client-Ip {client_ip}
# B (Cloudflare only): add the `servers { ... }` block of caddy-global-servers.snippet inside the global options block at the top
docker exec hos-caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile     # must say "Valid configuration"
docker exec hos-caddy caddy reload   --config /etc/caddy/Caddyfile --adapter caddyfile     # graceful; NOT `docker restart hos-caddy`
# C: only now. Apply web-trust-proxy.diff to the release's docker-compose.vps.yml (or deploy a release that contains it), then recreate ONLY the web container:
#    (cd /opt/twins/current/infrastructure/vps-hostinger && . ./lib.sh && load_config && dc up -d --no-deps --no-build web)
```

If `validate` fails: stop, restore the copy (rollback below), nothing was loaded.

## Verify

1. Every other site behind hos-caddy still answers as before (`curl -sI https://<each host>`).
2. `curl -sI https://<TWINS_HOSTNAME>/login` → 200.
3. Spoofing is refused: repeat step 4's 31 failed attempts from address A while sending a different `-H 'X-Twins-Client-Ip: 1.2.3.<n>'` each time. The 31st must still be refused: Caddy replaced the header with A's real address every time.
4. Separate buckets (the point of the change): from address A make 31 failed sign-in attempts within 10 minutes (a test account, e.g. a wrong password for a non-existent e-mail); the 31st gets "too many attempts". From a second address B (phone on mobile data), sign-in still works at once. Before the change, B would also have been refused.
5. Within 10 minutes the bucket of A clears by itself; nothing to reset.

## Rollback (exact)

```
cp -p /opt/hermes-os/caddy/Caddyfile.before-client-ip-$TS /opt/hermes-os/caddy/Caddyfile
docker exec hos-caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
docker exec hos-caddy caddy reload   --config /etc/caddy/Caddyfile --adapter caddyfile
# C first if it was applied: remove TWINS_TRUST_PROXY_HEADER from the web service again and `dc up -d --no-deps --no-build web`
#   (order on rollback: C off BEFORE Caddy's header goes away, so the web app never trusts a header Caddy no longer sets)
# SA-19: if Cloudflare was switched to "Full (strict)", switch it back to "Full" BEFORE restoring `tls internal`.
```

Correct order summary: apply A(+B) → reload → C. Roll back C → A(+B) → reload.
