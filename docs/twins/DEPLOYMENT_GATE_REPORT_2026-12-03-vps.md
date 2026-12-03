# TWINS on the Hostinger VPS: gate status (3 Dec 2026)

Owner decisions of 3 Dec (binding): TWINS is a NEW, INDEPENDENT product on the VPS; existing products (Caddy, PostgreSQL 17, n8n, Ollama, Hermes, arcatic-web) are not modified; only one additive Caddy site block; DNS `twins.theja.tech` exists and must not be changed; Paper/Live UI with live LOCKED; financial risk policy unchanged. Nothing has been deployed.

| # | Required evidence | Status |
|---|---|---|
| 1 | Existing VPS services before | RECORDED: `docs/twins/evidence/vps-before-twins-20261203.txt` (containers, image ids, start times, restart counts, health, limits, networks, config hashes: Caddyfile `db29751d…c368e`, compose `332e66f5…`, .env `81b12359…`; ports; ufw; hos-* timers; site checks 200/307/200/404). "After" taken at deploy |
| 2 | Unrelated apps unchanged | So far: TRUE. hermes Caddyfile hash unchanged after validation; nothing on the VPS outside `/opt/twins` was written. Two new anonymous volumes (02:41, 02:42 UTC, home-dir files) belong to another workload, not TWINS. `arcatic-web` was recreated at 02:26 and 10:58 UTC 3 Dec by the hermes-os compose project itself (its `hos-claude-runner` job runner); TWINS issues only `docker build`/`run --rm` for validation. After the 11:04 build: all six hermes containers healthy, restart counts 0 |
| 3 | PostgreSQL decision | **ISOLATED TWINS PostgreSQL 16** (`twins-postgres`, 1 GB limit, internal network). Evidence: hos-postgres sits only on `hermes-os_core` and is not published; TWINS can reach it only by (a) connecting hos-postgres to a TWINS network (changes an existing container's networks: forbidden) or (b) joining TWINS to `hermes-os_core` (shares an existing product network: breaks isolation). Also its 2 GB limit is fixed. PG17 itself is compatible (107/107 migrations, 2112/2113 tests; the one failure is pg_dump 16 vs server 17) |
| 4 | TWINS database objects | none created yet (deploy step) |
| 5 | Dedicated Redis | designed (`twins-redis`, AOF, password, 320 MB, internal); not started |
| 6 | Caddy diff | candidate validated (`caddy validate`: "Valid configuration", same image id, throwaway container, no network); diff = 15 added lines only (`/opt/twins/caddy-proposed/`). Cloudflare SSL mode confirmed **Full** by the owner (3 Dec) → `tls internal` is correct; conflict 2 closed. Restart of hos-caddy still needs explicit approval (owner: DO NOT restart/reload now). Re-validation at 10:47 UTC not possible: VPS unreachable (below) |
| 7 | DNS | `twins.theja.tech` → Cloudflare proxied (A 104.21.39.188 / 172.67.148.67, AAAA 2606:4700:…); nameservers `vasilii`/`poppy.ns.cloudflare.com`. Origin verified: 6 TLS ClientHellos with SNI `twins.theja.tech` captured on the VPS while requesting the URL. Today returns 525 (no TWINS site yet) |
| 8 | Deployment + health | NOT DEPLOYED (no TWINS container exists). Release images built on the VPS 10:57-11:04 UTC 3 Dec from `77409f1612f4` (amd64): twins-app `eeb46c17…` 1.24 GB, twins-frontend `1f71d3f4…` 0.57 GB, twins-backup-pg16 `e4d5f1ff…` 1.24 GB, twins-capture `860db2ab…` 1.40 GB; archive sha256 `ba6b8ade…`. Disk 86 G used / 107 G free. Later commits are docs only |
| 9 | R2 off-host backup | **PASS (10:45 UTC 3 Dec)**: real encrypted backup `twins-local-3180-20261203T104347Z.tar.age` (3,288,040 B, sha256 `6b860b12…84ce13`) uploaded to private `twins-backups` (daily/weekly/monthly `local-3180/`), re-downloaded and re-hashed; independent second download matched; decrypted; restored into a throwaway postgres:16-alpine: 103 migrations, structures verified, 11 tables row counts match, 32 chain heads match, audit chain PASS; scratch removed. See "R2 verification" below |
| 10 | Paper/Live mode | IMPLEMENTED (798e41b): migration 0107 (PAPER-only CHECK; owner-guarded authorisation table nothing writes), `GET/POST /trading-mode` (LIVE → 403 `LIVE_MODE_LOCKED`, audit-logged), BFF refuses a backend claiming LIVE, Capital & Risk card (Paper active, Live locked, 11 gates NOT MET). Tests: unit 5968/5968, frontend 946/946, integration 2119 passed / 0 failed / 58 skipped (after count-pin fix 557c076), e2e trading-mode/auto-rules/roles/telegram 27/27 incl. axe |
| 11 | Live trading disabled | TRUE: LIVE cannot be stored (DB CHECK), API refuses, env LIVE_TRADING=false / TRADING_MODE=paper unchanged, Kite read-only |
| 12 | Financial risk policy | **NO CHANGE** |

## Conflicts that need the owner (rule: stop and report)

1. **Caddy cannot be reloaded.** The hermes Caddyfile has `{ admin off }`, so `caddy reload` is impossible. Applying ANY change needs a **restart of hos-caddy**: Theja's Kingdom (`srv1789481.hstgr.cloud`) is unreachable for ~1-3 s; its certificate stays (stored in `/opt/hermes-os/data/caddy/data`). The alternative (removing `admin off`) changes existing global configuration: not proposed.
2. **TLS behind Cloudflare's proxy.** Caddy cannot obtain a Let's Encrypt certificate for `twins.theja.tech` while Cloudflare proxies it and redirects HTTP to HTTPS. The block therefore uses `tls internal` (Caddy's own certificate). That works only if Cloudflare's SSL/TLS mode for `theja.tech` is **Full**; with **Full (strict)** Cloudflare returns 526 and a Cloudflare Origin Certificate is needed instead (owner creates it in Cloudflare; it must be stored in a path hos-caddy already mounts, i.e. inside hermes's Caddy data directory).

## R2 verification (3 Dec, 10:43-10:45 UTC)

- Keychain items present (service `twins-local`); values never printed. Access key id: 32 hex. **Secret item holds 65 characters: a valid 64-hex secret plus one trailing punctuation character.** R2 answers 403 to the raw value and accepts the first 64 characters. The run passed the 64-character value in the process environment only; the Keychain item was NOT changed. **Owner action:** re-save the item without the trailing character, otherwise the launcher's scheduled off-host copy fails with 403 (it reads the raw item).
- Bucket already held 12 objects from 29-31 Oct (`drill/`, `staging/` prefixes): untouched. Uploads use `If-None-Match: *` (no overwrite); prune was not run.
- `backup`: snapshot of the live :3180 database (read-only), age-encrypted to `age1yvjz…r63an6`, uploaded, re-downloaded, sha256 matched x3.
- `verify`: 3 objects checked, 0 problems.
- `drill` (runner `mac-recovery-host`): encrypted_sha256 match, decrypt ok, dump_sha256 match, restore ok (postgres:16-alpine), migrations 103, row_counts 11 tables match, chain_heads 32 match, verify_migrations "103 migrations; structures verified", audit_chain PASS. No drill containers or files left.
- Defects found and fixed: (a) the drill defaults its work dir to `/var/lib/twins-backup/drill` (server path); on a workstation set `TWINS_BACKUP_DRILL_WORK_DIR`; (b) the structure verifier ran from the caller's directory instead of `TWINS_BACKUP_REPO_DIR`, reporting a false failure when the checkout is at a different migration level: fixed in `0894fb6` (backup unit 44/44, typecheck clean).
- Failure alerts: PASS earlier (exit 1 unreachable endpoint / exit 2 missing config, CRITICAL `backup.failed` webhooks). **Gap:** no real alert destination configured.
- Not yet tested: the scheduled run (launcher / VPS systemd timer); blocked by the Keychain item above and the VPS outage below.

## VPS unreachable (observed 10:47 UTC 3 Dec; not caused by TWINS)

From 10:47 UTC the VPS answers ping but SSH (22) and HTTPS (443) time out, from this workstation and from an external fetcher; the hermes site `srv1789481.hstgr.cloud` is down for everyone. Hostinger: state `running`, uptime continuous (no reboot), no platform action since the 02:25 UTC weekly backup; metrics at ~10:47: CPU 49 %, RAM 3.7 → 7.3 GB. TWINS ran NOTHING on the VPS this session (the first SSH attempt at 10:46 timed out). No recovery attempted: existing products are out of scope. **Recovered 10:55 UTC** (about 8 min). Afterwards: all six hermes containers healthy, restart counts 0, start times unchanged; no OOM in the kernel log; load 0.56. Network-level interruption, not a container failure.

## Caddy re-validation (10:55 UTC, no reload)

Live hermes Caddyfile sha `db29751d0c92f00b` = saved copy (unchanged). Candidate (hermes Caddyfile + TWINS block) validated with hos-caddy's own image in a throwaway container without network: "Valid configuration"; diff 15 added / 0 removed. hos-caddy not touched (Up 47 h, restarts 0).
