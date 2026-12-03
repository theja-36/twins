# TWINS on the Hostinger VPS: gate status (3 Dec 2026)

Owner decisions of 3 Dec (binding): TWINS is a NEW, INDEPENDENT product on the VPS; existing products (Caddy, PostgreSQL 17, n8n, Ollama, Hermes, arcatic-web) are not modified; only one additive Caddy site block; DNS `twins.theja.tech` exists and must not be changed; Paper/Live UI with live LOCKED; financial risk policy unchanged. Nothing has been deployed.

| # | Required evidence | Status |
|---|---|---|
| 1 | Existing VPS services before | RECORDED: `docs/twins/evidence/vps-before-twins-20261203.txt` (containers, image ids, start times, restart counts, health, limits, networks, config hashes: Caddyfile `db29751d…c368e`, compose `332e66f5…`, .env `81b12359…`; ports; ufw; hos-* timers; site checks 200/307/200/404). "After" taken at deploy |
| 2 | Unrelated apps unchanged | So far: TRUE. hermes Caddyfile hash unchanged after validation; nothing on the VPS outside `/opt/twins` was written. Two new anonymous volumes (02:41, 02:42 UTC, home-dir files) belong to another workload, not TWINS |
| 3 | PostgreSQL decision | **ISOLATED TWINS PostgreSQL 16** (`twins-postgres`, 1 GB limit, internal network). Evidence: hos-postgres sits only on `hermes-os_core` and is not published; TWINS can reach it only by (a) connecting hos-postgres to a TWINS network (changes an existing container's networks: forbidden) or (b) joining TWINS to `hermes-os_core` (shares an existing product network: breaks isolation). Also its 2 GB limit is fixed. PG17 itself is compatible (107/107 migrations, 2112/2113 tests; the one failure is pg_dump 16 vs server 17) |
| 4 | TWINS database objects | none created yet (deploy step) |
| 5 | Dedicated Redis | designed (`twins-redis`, AOF, password, 320 MB, internal); not started |
| 6 | Caddy diff | candidate validated (`caddy validate`: "Valid configuration", same image id, throwaway container, no network); diff = 15 added lines only (`/opt/twins/caddy-proposed/`). **Two conflicts, owner decision needed** (below) |
| 7 | DNS | `twins.theja.tech` → Cloudflare proxied (A 104.21.39.188 / 172.67.148.67, AAAA 2606:4700:…); nameservers `vasilii`/`poppy.ns.cloudflare.com`. Origin verified: 6 TLS ClientHellos with SNI `twins.theja.tech` captured on the VPS while requesting the URL. Today returns 525 (no TWINS site yet) |
| 8 | Deployment + health | NOT DEPLOYED. Images built on the VPS from `6819e12` (amd64): twins-app 1.24 GB, twins-frontend 0.57 GB, twins-backup-pg16 1.24 GB; capture image building. Final images will be rebuilt from the release commit (557c076 or later) |
| 9 | R2 off-host backup | **BLOCKED**: Keychain items `offhost-s3-access-key-id` / `offhost-s3-secret-access-key` still absent (checked 02:40 UTC). Key-pair proof, restore drill and failure alerts PASS (see `DEPLOYMENT_GATE_REPORT_2026-12-02.md`, 3 Dec update) |
| 10 | Paper/Live mode | IMPLEMENTED (798e41b): migration 0107 (PAPER-only CHECK; owner-guarded authorisation table nothing writes), `GET/POST /trading-mode` (LIVE → 403 `LIVE_MODE_LOCKED`, audit-logged), BFF refuses a backend claiming LIVE, Capital & Risk card (Paper active, Live locked, 11 gates NOT MET). Tests: unit 5968/5968, frontend 946/946, integration 2119 passed / 0 failed / 58 skipped (after count-pin fix 557c076), e2e trading-mode/auto-rules/roles/telegram 27/27 incl. axe |
| 11 | Live trading disabled | TRUE: LIVE cannot be stored (DB CHECK), API refuses, env LIVE_TRADING=false / TRADING_MODE=paper unchanged, Kite read-only |
| 12 | Financial risk policy | **NO CHANGE** |

## Conflicts that need the owner (rule: stop and report)

1. **Caddy cannot be reloaded.** The hermes Caddyfile has `{ admin off }`, so `caddy reload` is impossible. Applying ANY change needs a **restart of hos-caddy**: Theja's Kingdom (`srv1789481.hstgr.cloud`) is unreachable for ~1-3 s; its certificate stays (stored in `/opt/hermes-os/data/caddy/data`). The alternative (removing `admin off`) changes existing global configuration: not proposed.
2. **TLS behind Cloudflare's proxy.** Caddy cannot obtain a Let's Encrypt certificate for `twins.theja.tech` while Cloudflare proxies it and redirects HTTP to HTTPS. The block therefore uses `tls internal` (Caddy's own certificate). That works only if Cloudflare's SSL/TLS mode for `theja.tech` is **Full**; with **Full (strict)** Cloudflare returns 526 and a Cloudflare Origin Certificate is needed instead (owner creates it in Cloudflare; it must be stored in a path hos-caddy already mounts, i.e. inside hermes's Caddy data directory).
