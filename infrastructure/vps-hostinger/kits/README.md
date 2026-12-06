# TWINS deploy-time kits (prepared 5 Dec 2026, track T4)

Everything here is **prepared, reviewed, not applied**. No agent ran any of it on a server: each kit is applied by the owner, or by the main session with the owner's yes, on the VPS. Financial risk policy impact of every kit: NO CHANGE.

| Kit | Gaps | Files | Applied by |
|---|---|---|---|
| Restore drill | D-15, D-16, SA-10 (drill), OD-05 | `restore-drill/` | owner yes; owner brings the age identity |
| Caddy visitor IP | SA-01, SA-19 (OD-03) | `caddy-client-ip/` | owner yes; quiet window; shared hos-caddy |
| VPS clean-up | ST-01, ST-03, ST-05, INF-R2, INF-R5, D-14 (OD-08) | `vps-cleanup/` | owner yes per row |
| Backup-key check | SA-15, D-15 (OD-05) | `scripts/ops/backup-key-check.sh` | owner on the Mac + root on the VPS |
| Background-job monitoring | INF-R6 (host side), INF-R10, B-13 | `scripts/ops/health-check.ts`, `monitoring/` | owner yes to install the timer |

## 1. Restore drill (`restore-drill/`)

`restore-drill.sh` restores the newest local encrypted backup (`/opt/twins/state/backups/local/twins-vps-<UTC>.dump.age`) into a throwaway `postgres:16-alpine` container on an internal Docker network, after checking its `.sha256` and decrypting it with the owner's age identity (given by path; never kept on the server). It checks the migration level against the release journal, counts key tables, runs the audit-chain verifier from the release image on the copy, writes `state/monitor/restore-drill.json` (`ok`, `ts`, `epoch`, `last_ok_epoch`, `failed_step`) and always removes the container, network and plaintext. `--dry-run` prints the plan. Runbook: `restore-drill/RESTORE_DRILL_RUNBOOK.md`. Monthly timer prepared: `twins-restore-drill.{service,timer}`.

## 2. Caddy visitor IP (`caddy-client-ip/`)

`caddy-client-ip.diff` adds `header_up X-Twins-Client-Ip {client_ip}` to the TWINS site block (result: `Caddyfile.twins-site.client-ip.proposed`). `caddy-global-servers.snippet` makes `{client_ip}` the visitor behind Cloudflare (trusted Cloudflare ranges + `CF-Connecting-IP`); it is a global option of the shared hos-caddy, so it has its own pre-check. `web-trust-proxy.diff` sets `TWINS_TRUST_PROXY_HEADER=x-twins-client-ip` on `twins-web`, applied only after Caddy sets the header. Steps, verification (two addresses, two throttle buckets) and the exact rollback order: `caddy-client-ip/CADDY_CLIENT_IP_CHANGE.md`. SA-19 (Cloudflare origin certificate instead of `tls internal`) is described there as an optional part of the same window.

## 3. VPS clean-up (`vps-cleanup/`)

`vps-cleanup.sh` prints a read-only report by default (Docker usage, TWINS images marked KEEP / REMOVABLE / IN USE, dangling images, build cache, release directories, backups, memory limits vs RAM). Each action (R1 old images, R2 rollback images, R3 build cache, R4 release archive, R5 attributed dangling ids) needs its own flag, is a dry run without `--apply`, and refuses the current and rollback releases, other products' resources and any volume. `memory-limits.diff` proposes lower TWINS limits (worker, web, capture, backup) with the precondition to apply them. Plan and the honest limit of what TWINS alone can fix: `vps-cleanup/VPS_CLEANUP_PLAN.md`. Offline test: `bash vps-cleanup/test-vps-cleanup.sh`.

## 4. Backup-key check (`scripts/ops/backup-key-check.sh`)

Three steps: `mac --identity <file>` on the Mac (public age recipient derived with `age-keygen -y`; one-way fingerprints of the Keychain vault keys), `vps` as root on the VPS (the configured recipient, fingerprints of `secrets/vault_keys`, and the file names of any private age identity found under `/opt/twins`, `/root`, `/home`, `/etc`, `/var/lib/twins*`), then `compare mac.txt vps.txt` anywhere: PASS only when both sides match and no private identity is on the server, followed by the escrow checklist the owner answers (OD-05). The report files carry public data only. No secret is printed, written or passed as an argument.

## 5. Background-job monitoring (`scripts/ops/health-check.ts`, `monitoring/`)

`health-check.ts` reads `ops_process_heartbeats`, `ops_schedule_runs`, the newest `INTEGRATION_FEED_REFRESH` audit row and the newest scheduled `news_collection_runs` (read-only session) and prints one line per item with the identifiers of the admin "What's running" page (`frontend/src/screens/admin/systemCatalogue.ts`):

- processes `worker`, `scheduler`, `api`;
- worker loops `outbox_reconciler`, `telegram_candidates`, `telegram_follow_ups`, `pipeline`, `management`, `option_snapshots`, `outcome_learning`, `counterfactuals`, `quant_backtests`, `quant_learning`, `web_crawl_loop`;
- schedules `opportunity_cycle_enqueue`, `risk_decision_expiry`, `circuit_breaker_evaluation`, `market_bars_enqueue`, `ops_alert_evaluation`, `ops_retention_prune`;
- queues `signal_queue`, `opportunity_queue`, `market_queue` (progress from the worker heartbeat; waiting counts need Redis and stay on the admin page);
- API-side schedules `owner_feed_schedule`, `news_feed_schedule` (only judged when `--expect owner_feed,news_feed` says they are switched on).

Verdicts `working | attention | failing | off | unknown`; exit 0 all working or off, 1 attention or unknown, 2 failing, 3 database unreadable; `--json` for machines. The pure logic (`evaluateHealth`, `exitCode`, `staleAfterMs`) is unit-tested in `tests/unit/ops/healthCheck.test.ts`, which also checks that every identifier still exists in `systemCatalogue.ts`.

On the VPS, `monitoring/health-check-vps.sh` runs it every 5 minutes in the release's `ops` container (`twins-health-check.{service,timer}`), reads which API schedules to expect from `switches.env`, writes `state/monitor/health-check.json`, and alerts through `/usr/local/sbin/twins-alert.sh` (CRITICAL on failing or unreadable, WARNING on attention, throttled). It complements the scheduler's own ops alerts and keeps working when the scheduler is down. Exchange holidays are not known to it: on a holiday the owner-feed line reads "attention", never healthy.

Install (after a release that contains `scripts/ops/health-check.ts` is deployed):
`install -m 0644 monitoring/twins-health-check.service monitoring/twins-health-check.timer /etc/systemd/system/ && systemctl daemon-reload && systemctl enable --now twins-health-check.timer`.

## Not covered by these kits

- An **external** uptime probe of the whole host (INF-R6 proper, OD-15): it must run off the VPS (for example a hosted monitor polling `https://<TWINS_HOSTNAME>/login`); the owner chooses the service.
- Exempting position exit/stop from the shared write throttle (second half of SA-01): frontend BFF code.
- Mac clean-up rows R8–R14 of the storage audit.
