# TWINS on the Hostinger VPS: gate status (3 Dec 2026)

Owner decisions of 3 Dec (binding): TWINS is a NEW, INDEPENDENT product on the VPS; existing products (Caddy, PostgreSQL 17, n8n, Ollama, Hermes, arcatic-web) are not modified; only one additive Caddy site block; DNS `twins.theja.tech` exists and must not be changed; Paper/Live UI with live LOCKED; financial risk policy unchanged. Nothing has been deployed.

**Status at 13:32 UTC 3 Dec 2026 (G3/G4 closed): NOT DEPLOYED. All preparation gates that can pass without an owner action PASS. Deployment, Git push, DNS changes, the hos-caddy restart and the Mac-to-VPS cut-over remain BLOCKED pending the owner's explicit approval of each action (section C).**

## A. Release reconciliation

| Item | Value |
|---|---|
| Branch | `feat/p5-step37-emergency-policy` (worktree `.claude/worktrees/p5-step37`); local only, **nothing pushed** |
| **Release commit (images)** | **`0f57745e1a04`** (`0f57745e1a04128d6b94c9abe01ace854614bb39`) |
| Commits after the release commit | documentation only (this report); `git diff 0f57745 HEAD` touches `docs/` only |
| Required fixes included | `798e41b` Paper/Live with LIVE locked (0107) · `557c076` count pins · `0894fb6` drill structure-verifier directory · `4f8d569` R2 credential shape check + trader-bot DB secret generated on the VPS · `242b284` `TRADER_BOT` switch + cut-over runbook · `0f57745` existing-services snapshot script. All are ancestors of `0f57745` (`git merge-base --is-ancestor`) and present inside the image (checked below) |
| Superseded image sets | `6819e1262d61`, `77409f1612f4` (still on the VPS; unused; can be removed after deploy) |
| Main checkout | `feat/master-build` has unrelated uncommitted work; NOT part of this release |
| The live Mac `:3180` | runs `3a7ebea` (103 migrations); unchanged by this work |

## B. Gate results

| # | Gate | Result | Evidence |
|---|---|---|---|
| G1 | Release reconciled | **PASS** | section A. Tests at `0f57745`: unit 5973/5973, backup/ops/infra 260/260, typecheck clean |
| G1b | No secret exposure | **PASS** | the secret value (prefix match, never printed) occurs in no commit of any branch, no repo file and no TWINS log. Note for C11: local commit `77409f1` describes the malformed item's length and character class (no value); the text is removed from the current report, the commit itself is unpushed |
| G2 | R2 off-host backup (upload, re-download, checksum, decrypt, isolated restore, integrity) | **PASS** | 10:43-10:45 UTC: `twins-local-3180-20261203T104347Z.tar.age`, 3,288,040 B, sha256 `6b860b12…84ce13`; verify 3/3; drill: 103 migrations, structures verified, 11 tables row counts match, 32 chain heads match, audit chain PASS; second independent download matched. Details in "R2 verification" |
| G3 | R2 Keychain secret correct | **PASS (13:31 UTC)** | the owner re-saved the item (13:27 UTC); it still carried one extra trailing character from the copy source, so at the owner's request it was trimmed to the exact 64-character key via `security -i` on stdin (value never on a command line, screen or log), read back and compared. Now: both items pass the R2 shape check and R2 accepts the stored item as-is (HeadBucket ok). Hardening: the backup tool and `install-secrets-from-mac.sh` refuse a malformed R2 credential before use (`4f8d569`) |
| G4 | Scheduled-path backup with the corrected secret | **PASS (13:31 UTC)** | `twins-local.sh backup-scheduled` (exactly what the timer runs, reading the raw Keychain item): local dump `twins-local-20261203T133131Z.dump` (2,930,809 B), then off-host `daily/local-3180/twins-local-3180-20261203T133133Z.tar.age` (3,297,256 B, sha256 `dd5cf1ac…30f41e`) uploaded and re-verified; `verify` 4 objects / 0 problems; `drill` of this backup: encrypted sha match, decrypt ok, dump sha match, restore ok (postgres:16-alpine), 103 migrations, structures verified, 11 tables match, 32 chains match, audit chain PASS; no drill container or file left. No Mac launchd timer is installed; the VPS `twins-backup.timer` is installed at C9. **Note:** the Mac disk had 7.0 GiB free (3 %, below the WARN threshold) |
| G5 | Backup-failure alert path and destination | **PASS** | path: failing backup → CRITICAL `backup.failed` → alert-relay → signed webhook (loopback), wrong relay token refused. **Destination (owner choice, 3 Dec): Telegram** — dedicated bot `@TWINSalert_bot` (send-only; owner created it), chat = the owner's private chat `7405967934`; Keychain items `alert-telegram-bot-token` / `alert-telegram-chat-id` (shape-checked; validated read-only with getMe/getUpdates/getChat). With the owner's yes, ONE test alert (`alert.test`, CRITICAL, "TEST ALERT - no action required") was sent 3 Dec through the relay: relay result `telegram ok`; **owner confirmed receipt in Telegram**; token absent from logs. `install-secrets-from-mac.sh` copies both items to the relay's secret files (`25a41ed`) |
| G6 | Migration compatibility on real data | **PASS** | the R2 backup (live data, 103) restored into a throwaway PG16, release migrations applied: 5 pending (0103-0107) → 108 of 108; verify-migrations exit 0; audit chain verify ok (protection ok, 0 failures); 218 → 222 tables (+`live_trading_authorisations`, `options_contract_master`, `options_contract_master_imports`, `trader_trading_mode_selections`, all empty); row counts unchanged except `audit_events` +16 and `ops_alerts` +2 (written by the migrations) |
| G7 | Financial risk policy unchanged | **PASS** | content hash (md5 over every row) identical between live `:3180` and the upgraded copy: `user_risk_policies` (0 rows), `trader_policies` (1), `user_capital_profiles` (3), `quant_sizing_terms` (0), `emergency_position_policies` (0), `management_policies` (0), `distribution_auto_release_policies` (0), `risk_control_events` (0), `system_controls` (3). No code in this release changes a risk or execution setting |
| G8 | Images = release commit | **PASS** | built on the VPS 12:2x UTC from archive sha256 `6ff3ea36…`: twins-app `72cd90b0…`, twins-frontend `fd205320…`, twins-backup-pg16 `227ee938…`, twins-capture `fa024c8e…`; all amd64, non-root. Offline checks (`--rm --network none`): journal 108 entries, 0107 present, drill fix and credential check present, pg_dump 16.16, Node 22.23.3, **live guard refuses `LIVE_TRADING=true` (`live_guard.refused`)** |
| G9 | Container isolation | **PASS** | rendered compose (all profiles): 12 services named `twins-*`; only published port `127.0.0.1:3180` (web); 9 networks and 7 volumes all `twins_*`, none external; no host network / privileged / host PID; 11 of 12 read-only root, all `cap_drop: ALL`; no reference to any hermes/hos resource; `LIVE_TRADING=false`, `TRADING_MODE=paper` in every app service; no pre-existing `twins*` container/network/volume |
| G10 | Disk / RAM capacity | **PASS (with risk R1)** | disk 103 GB free; RAM 10.3 GB available of 15.6 GB, swap 7.6 GB free. TWINS limits: 3.8 GB (default services) / 4.9 GB (all profiles). Existing hermes limits total 16.6 GB (already above physical RAM; limits are caps, not reservations) |
| G11 | Existing services before/after | **PASS** | `evidence/vps-before-twins-20261203.txt` (02:44) vs `evidence/vps-existing-20261203-gate.txt` (12:20): identical container ids/start times/restarts for hos-caddy, hos-postgres, hos-n8n, hermes, hos-ollama; identical Caddyfile/compose/.env hashes, networks, volume count, listening ports, ufw, timers, site checks (200/307/200/404). Only `arcatic-web` differs (new image `da6c94cf…`, started 10:58:43), redeployed by hermes-os's own runner, not TWINS. Script: `infrastructure/vps-hostinger/snapshot-existing.sh` (read-only) |
| G12 | Rollback readiness | **PASS** | `rollback.sh` in the release (executable; refuses a target with fewer migrations than the database); Caddy rollback copy `existing.Caddyfile` = live hash `db29751d…`; restore path rehearsed (G2, G6); back-to-Mac path = Mac volumes untouched |
| G13 | Preflight (release `0f57745`) | **PASS: 0 FAIL, 4 WARN (after C1)** | WARN only: SSH-tunnel trial origin, no Caddy block yet, pinned `postgres:16-alpine@sha256:7218…` not pulled, env files rendered at deploy. Config staged: `twins.env` (tag `0f57745e1a04`, dedicated) and `switches.env` with every switch off |
| G14 | Health checks of running TWINS | **NOT RUN (needs deploy)** | deploy.sh runs them (API `tradingMode=paper`, `liveTradingEnabled=false`, `/login` on 127.0.0.1:3180, nothing on 0.0.0.0) |
| G15 | Cut-over procedure | **PASS (procedure) / BLOCKED (execution)** | runbook step 6 revised (below) |
| G16 | DNS | **PASS, no change** | record exists, proxied, reaches the VPS (SNI capture). Cloudflare SSL mode **Full** (owner) |
| G17 | Caddy | **Validated / restart BLOCKED** | candidate re-validated 10:55 UTC: "Valid configuration", 15 added / 0 removed; nothing reloaded or restarted |
| G18 | Live trading | **LOCKED** | DB CHECK (PAPER only), API 403 `LIVE_MODE_LOCKED`, env literals, image live guard, Kite read-only |
| G19 | Paper auto-execution | **UNCHANGED** | Mac: `pipeline-stages` on, `scheduler-ops` on, feed owner `d7cb7484-…`; the VPS reproduces these values at C6 (after the Mac is down) |

### Cut-over safeguards found and closed today (G15)

1. **Trader Telegram bot would run twice.** The API starts the bot automatically whenever the restored database holds an enabled `telegram-signals` connection and a trader-bot pool exists; the VPS bundle had no way to keep it off. Two pollers on one token → Telegram 409, button presses handled in two places. **Fixed:** switch `TRADER_BOT` (default off → `TWINS_TRADER_BOT=off`), turned on only at C6.
2. **Telegram capture keeps running on the Mac after `twins-local.sh down`** (capture containers are separate, restart `unless-stopped`). **Fixed in the runbook:** `telegram-capture stop` is a mandatory freeze step, with process/container checks.
3. **`pg-trader_bot` missing from the Keychain** made `install-secrets-from-mac.sh` stop. Adding it to the Keychain would have pointed the running Mac trader bot at a role that instance lacks. **Fixed:** generated on the VPS (never overwritten).
4. **Data integrity**: frozen-facts file at the freeze, compared after the restore (every count and chain head; risk/policy tables by hash; expected deltas only from migrations, as rehearsed in G6).

## C. Approval package (each action needs its own explicit "yes")

| # | Action | Expected impact | Rollback |
|---|---|---|---|
| C0 | ~~Owner re-saves the R2 secret~~ | DONE 13:31 UTC (G3, G4 PASS) | n/a |
| C1 | ~~Install secrets~~ | **DONE 3 Dec (owner yes)**: dry run, then `install-secrets-from-mac.sh --host root@168.231.114.40 --db-mode dedicated`; `/opt/twins/secrets` root 0700, 38 files all 0400, no temp leftovers; generated on the VPS: `alert_relay_token`, `pg_trader_bot_password`, `db_url_trader_bot`; R2 pair (32/64) and Telegram alert pair installed; SMTP and webhook empty (not configured). **Preflight now 0 FAIL, 4 WARN** (expected: no Caddy block, pinned postgres image not pulled, env rendered at deploy, SSH-tunnel origin). Nothing started. Existing services after C1 (`evidence/vps-existing-20261203-after-c1.txt`): identical except hermes' own `arcatic-web` redeploy at 12:54 and its anonymous volume at 12:55 (both before C1) | `shred -u /opt/twins/secrets/*` |
| C2 | ~~Alert destination~~ | DONE: Telegram `@TWINSalert_bot` → owner chat; test alert delivered (G5). Goes to the VPS with C1 | empty the two secret files |
| C3 | **Cut-over freeze (Mac):** `telegram-capture stop`, `twins-local.sh down`, checks, final dump + frozen facts | `:3180` offline; Telegram capture, paper pipeline, scheduler and trader bot paused until C6/C10 | `twins-local.sh up` + `telegram-capture start` (Mac data untouched) |
| C4 | Restore on the VPS + first deploy with every switch off: `backup-vps.sh --pre-deploy`, `deploy.sh --i-have-owner-approval --skip-backup-first-deploy` | starts twins-postgres, twins-redis, api, worker, web, alert-relay (limits 3.8 GB, 4.75 CPU); applies 0103-0107; nothing acts (all switches off) | `dc down` (volumes kept) → C3 rollback to the Mac |
| C5 | Verification (read-only): verify-db, vault-check, audit-verify, facts comparison, trial over an SSH tunnel | none | n/a |
| C6 | Switch the actors on in one place: `FEED_OWNER`, `PIPELINE=on`, `SCHEDULER=on`, `TRADER_BOT=on`; redeploy | paper pipeline (incl. trader paper auto-execution) and trader bot resume, on the VPS only | set back to off and redeploy |
| C7 | Caddy: re-hash, back up, append the TWINS block, validate, **`docker restart hos-caddy`** | Theja's Kingdom unreachable ~1-3 s; `https://twins.theja.tech` reaches TWINS | restore the backup copy + restart again (~1-3 s) |
| C8 | Public origin: `TWINS_PUBLIC_ORIGIN=https://twins.theja.tech`, `TWINS_COOKIE_MODE=host`, `TWINS_ALLOW_INSECURE_COOKIES=false`; redeploy | sign-in on the public URL; SSH-tunnel trial stops working | previous twins.env + redeploy |
| C9 | Timers: `twins-backup.timer`, `twins-audit-verify.timer` (+ failure hook) | daily encrypted R2 backups from the VPS | `systemctl disable --now` |
| C10 | Telegram capture on the VPS: one interactive login (new session; the Mac session is never copied), `CAPTURE=on` | capture resumes | `CAPTURE=off`; Mac session still valid |
| C11 | Git push of `feat/p5-step37-emergency-policy` | repository is PUBLIC: commits become public (no secrets in them) | n/a (history is not rewritten) |

## D. Outstanding risks

- **R1 Memory.** Hermes limits (16.6 GB) already exceed RAM; TWINS adds up to 4.9 GB of limits. Typical use leaves ~10 GB free, but a large Ollama load at the same time as TWINS peaks could push the host into swap. Mitigation: TWINS limits are hard caps; watch at C4/C6; capture and ledger-export stay off until needed.
- **R2 Capture gap.** Telegram messages posted between C3 and C10 are captured only if the new VPS session backfills them; assume a gap and keep C3→C10 short.
- **R3 Shared host.** Another agent (`hos-claude-runner`) redeploys hermes services (arcatic-web twice today) and could edit the Caddyfile: C7 re-hashes first. A network-level outage (10:47-10:55 UTC) happened today unrelated to TWINS.
- **R4 Feed.** The feed owner's Kite token is expired (since 19 Nov); unchanged by this move.
- **R5 Superseded images** occupy ~9 GB until removed (after a successful deploy, with approval).
- **R6 Bucket contents.** `twins-backups` also holds Oct `drill/` and `staging/` objects; retention prune is never run automatically from a workstation.

Financial risk policy impact: **NO CHANGE**. Live trading: **LOCKED**. Paper auto-execution: **UNCHANGED**.

## E. Evidence log (chronological)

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

- Keychain items present (service `twins-local`); values never printed. The access key id has the R2 shape. **The stored secret does not have the R2 shape (it carries an extra character from copying).** R2 refuses it (403). For this run only, the tool was given the correctly shaped value in its process environment, derived in memory; nothing was displayed, logged or written, and the Keychain item was NOT changed. **Owner action:** re-save the item with the exact secret; until then the launcher's scheduled off-host copy fails (it reads the stored item). Since `4f8d569` such an item is refused up front with a clear message.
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
