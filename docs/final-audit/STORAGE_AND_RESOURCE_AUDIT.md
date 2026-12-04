# TWINS storage and resource audit (4 Dec 2026)

Measured 01:05–01:40 UTC 4 Dec 2026. **Measure only: nothing was deleted, pruned, moved, compressed or restarted.** No secret value, session file or credential was opened or printed.

Sizes: `du -sk` on the Mac (KiB, shown as MiB/GiB, 1 GiB = 1024 MiB), Hostinger API metrics for the VPS. "Estimated saving" uses measured sizes only. Where a number could not be measured today it is marked **NOT MEASURED** and any older figure is labelled with its source; such figures are never added into a total.

## Measurement limits (read first)

| Limit | Effect |
|---|---|
| **VPS unreachable by SSH from this Mac.** `ssh root@168.231.114.40` timed out (port 22), and so did ICMP ping and direct TCP 80/443 to the VPS address. `https://twins.theja.tech/login` through Cloudflare returned **200**, and the Hostinger API reports the VM `running`. | Every in-host VPS command (`df`, `docker system df -v`, `docker ps -s`, `docker stats`, `journalctl --disk-usage`, `free -m`, database size, `/opt/twins/*` sizes) **could not be run**. The traffic pattern (all ports and ICMP dropped from one source, site healthy through Cloudflare) is a CrowdSec ban of the Mac address after failed SSH attempts (confirmed by the coordinator). SSH attempts were stopped; every VPS in-host measurement is BLOCKED and is to be done by the main session. The Hostinger hPanel firewall is not in use (`firewall_group_id: null`). |
| **Docker Desktop on the Mac is not running** (the Mac rebooted about 12 minutes before the audit). | `docker system df -v` and per-volume sizes could not be read. Starting Docker was not done: it auto-starts the frozen instance's containers (incl. Telegram capture) and other projects' stacks, which is a state change. Only the size of Docker's disk image on the host file system was measured. |
| **APFS clones.** On 1 Dec, deleting worktree `node_modules` freed far less than `du` reported because the copies were APFS clones. | Mac savings below are an upper bound; real freed space can be lower for copied trees (`node_modules`, pinned backend copies). |

## Machine summary

| Machine | Measured now | Source |
|---|---|---|
| Mac (16 GB RAM) | Data volume 228 GiB, 181 GiB used, **24 GiB available (89 %)**; swap 0 MB (fresh boot); `/private/var/vm/sleepimage` 2.0 GiB (system) | `df -h`, `sysctl vm.swapusage` |
| VPS (Hostinger KVM 4: 4 vCPU, 16 GiB RAM, 200 GiB disk, Ubuntu 24.04) | Disk used **109.5 GB (102.0 GiB) at 00:48 UTC 4 Dec**, up from 75.9 GB at 00:17 UTC 3 Dec (**+33.6 GB in 24.5 h**); RAM in use 4.15 GB at 00:48 UTC (peaks 7.85 GB at 02:48 UTC 3 Dec); CPU 11–12 % steady overnight, peaks 78 % during image builds; uptime 47 days | Hostinger API `vps_virtual-machines_metrics` (30-min samples) |

The VPS disk jumps line up with TWINS release image builds on the VPS (3 Dec 02:48, 11:18, 12:49, 16:45; 4 Dec 00:48 = release `222955dd5cd7`, +4.6 GB in one step).

---

## 1. Mac: git worktrees of `/Users/sara/twins`

Reference branches: `main` = 507c6f5 (7 Nov); `feat/p5-step37-emergency-policy` = `feat/final-audit-ui` = 2cde28e (4 Dec, the deployed `222955dd5cd7` plus docs). Every `p5-step*` branch is merged into `feat/p5-step37-emergency-policy` (0 commits ahead); none is merged into `main`. No worktree except p5-step37 has `node_modules` or `.next` (removed on 1 Dec with the owner's yes).

| Resource | Branch | Merged into p37 / main | Last commit | Size | node_modules | Uncommitted | Status | Classification | Recommendation | Est. saving |
|---|---|---|---|---|---|---|---|---|---|---|
| `/Users/sara/twins` (main checkout) | feat/master-build | yes / no | 2026-11-26 | 8.3 GiB incl. 5.8 GiB of `.claude/worktrees`; own: `frontend/.next` 1014 MiB, `frontend/node_modules` 539 MiB, root `node_modules` 286 MiB, `.next-preview` 257 MiB | 825 MiB | **104** (65 modified, 39 untracked incl. 90.7 MiB `docs/twins/screenshots`) | unknown (no process uses it) | KEEP checkout; OPTIMISE caches | Keep the checkout (uncommitted work). Its `.next/cache` (936 MiB, build of 27 Nov) and ignored `.next-preview` (257 MiB) are regenerable | 1193 MiB |
| p5-step37 | feat/final-audit-ui | yes / no | 2026-12-04 | 3.26 GiB | 571 MiB root + 539 MiB frontend | 1 (`docs/final-audit/`) | **active** (`next dev` on 127.0.0.1:3170 and preview stub on :4070 run from here; it is also the TIP launcher used for the Mac instance) | KEEP; OPTIMISE one folder | Keep. `frontend/test-results/.playwright-artifacts-0` = **1.57 GiB** of orphaned Playwright traces/screenshots (12,551 files, all written 3 Dec 03:00–03:06 UTC, ignored by git) | 1.57 GiB |
| p5-step29, 30, 31, 32, 33, 35, 36 (7) | feat/p5-step29…36 | yes / no | 2026-11-28 | 103–103.2 MiB each, **721 MiB** total | 0 | **0** | unused since 28 Nov | CANDIDATE FOR REMOVAL | Clean and fully merged; the branch refs stay, so `git worktree add` recreates them | 721 MiB |
| p5-step10…14, 17…27 (16) | feat/p5-step10…27 | yes / no | 2026-11-28 | 101.8–102.7 MiB each, **1.60 GiB** total | 0 | **3 each** (the same 3 docs files, identical diff in every one: COMPLETION_MATRIX, PHASE5_STABILISATION_REPORT, RESTORE_AFTER_REBOOT_2026-11-27) | unused since 28 Nov | ARCHIVE (never "remove" while uncommitted) | Owner decides: export one patch (the diffs are identical) and keep it, then the worktrees can go | 1.60 GiB (after archive) |
| p5-step15 | feat/p5-step15-regime-rules | yes / no | 2026-11-28 | 102.1 MiB | 0 | **15** (execution code, tests, 2 new files: deterministic test clock) | unused | KEEP (uncommitted code) | Owner/developer decides whether the deterministic-clock work is wanted | 0 |
| p5-step6 | feat/p5-step6-paper-realism | yes / no | 2026-11-28 | 101.1 MiB | 0 | **74** (56 M, 18 D) | unused | KEEP (uncommitted) | Investigate: looks like an old tree state vs its branch tip; keep until reviewed | 0 |
| p5-step9 | feat/p5-step9-opportunity | yes / no | 2026-11-28 | 101.4 MiB | 0 | **73** (55 M, 18 D) | unused | KEEP (uncommitted) | As p5-step6 | 0 |
| `build95` worktree record (scratchpad, detached 6819e12) | — | — | — | 0 (directory gone; `prunable`) | — | — | stale metadata | CANDIDATE FOR REMOVAL | `git worktree prune` removes only the dangling record | ~0 |

Other repo items: `.git` 65.5 MiB (KEEP); `data/options-snapshots` 38.8 MiB (ignored data, KEEP); untracked screenshot folders under `docs/frontend/*` and `docs/integrations/hub-screens*` (≈ 150 MiB, owner's uncommitted evidence, KEEP).

## 2. Mac: `~/.twins-local` (frozen local instance, 1.57 GiB)

The Mac instance has been **frozen/down since 14:41 UTC 3 Dec**; the VPS is the live TWINS. The Mac copy is the cut-over fallback (never start it while the VPS runs).

| Resource | Current size | Purpose | Last used | Owner | Status | Classification | Recommendation | Est. saving |
|---|---|---|---|---|---|---|---|---|
| `backend` (pinned code, BUILD_INFO 3a7ebea) | 590 MiB | code the frozen API/worker run from | 29 Nov (deployed), stopped 3 Dec | TWINS Mac instance | unused while frozen | KEEP | The Mac fallback path depends on it | 0 |
| `backend-fb0e576` | 589 MiB | rollback code for the 29 Nov step-44 deploy | 28 Nov | TWINS Mac instance | unused | ARCHIVE | Superseded twice (3a7ebea, then the VPS). Rebuildable from git commit fb0e576. Owner approval | 589 MiB |
| `frontend` | 70 MiB | current web build of the frozen instance | 29 Nov | TWINS Mac instance | unused while frozen | KEEP | — | 0 |
| `frontend.before-p42-20261128T193416Z`, `frontend.before-p44-20261129T061147Z` | 70 MiB each, 139 MiB | rollback web builds | 28–29 Nov | TWINS Mac instance | unused | ARCHIVE | Rebuildable from git; owner approval | 139 MiB |
| `local/backups`: 52 `twins-local-*.dump` (+ .sha256, .keys.txt) | 84.5 MiB | DB dumps (with checksum and key-id files) 16 Nov–3 Dec, incl. the cut-over source | 3 Dec 14:42 | TWINS | archive | KEEP | Small; the 3 Dec dumps are the cut-over evidence | 0 |
| `local/backups/pgdata-raw-before-recreate-20261201T030759Z.tar` + `redisdata-raw-…tar` | 124.3 MiB | raw volume tars taken during the 1 Dec disk-full recovery | 1 Dec | TWINS | unused | ARCHIVE | Superseded by later verified dumps and by R2; owner approval | 124 MiB |
| `local/logs` | 4.2 MiB | API/worker/scheduler logs (last write 3 Dec 14:41) | 3 Dec | TWINS | frozen | KEEP | Incident evidence | 0 |
| `local/offhost-spool`, `feed`, `outbox`, `status`, `cutover`, manifests | 7.8 MiB | off-host backup spool, feed state, cut-over records | 3 Dec | TWINS | frozen | KEEP | — | 0 |

## 3. Mac: Docker Desktop

| Resource | Current size | Purpose | Last used | Owner | Status | Classification | Recommendation | Est. saving |
|---|---|---|---|---|---|---|---|---|
| `~/Library/Containers/com.docker.docker/Data/vms/0/data/Docker.raw` | **22.2 GiB allocated** (sparse, 228 GiB apparent) | Docker VM disk: images, containers, volumes for TWINS (`twins_local_pgdata`, `twins_local_redisdata`, Telegram session/state volumes, capture images) **and** the owner's other projects (arcatic-inventory / arcatic-verify Supabase stacks, ~3 GB per the 1 Dec notes) | written 4 Dec 00:58 UTC | shared | Docker not running | UNKNOWN — INVESTIGATE | `docker system df -v` NOT MEASURED (daemon off). Measure the next time Docker is running for another reason. Never touch `twins_local_*` volumes: they hold the frozen database and the Telegram session (fallback) | not counted |

## 4. Mac: `/Users/sara/Twins1` (3.66 GiB, not a git repository)

Nothing in the TWINS code (apps, packages, services, adapters, tools, scripts, infrastructure, frontend/src) references `Twins1`.

| Resource | Current size | Purpose | Last used (newest file) | Owner | Status | Classification | Recommendation | Est. saving |
|---|---|---|---|---|---|---|---|---|
| `twins orginal ` (trailing space) | 1.38 GiB, of which `node_modules` 262 MiB, `frontend/node_modules` 478 MiB, `frontend/.next` 436 MiB | an older full TWINS copy; **contains its own `.git`** (HEAD ef028ec, 12 Nov) with **474 uncommitted entries** | 17 Nov | owner | unused | ARCHIVE (uncommitted) | Keep the source; its three build/dependency folders (1.15 GiB) are regenerable | 1.15 GiB (caches only) |
| `twins addons /.verify-workspace` | 1.16 GiB | scratch verification copy used to test the addons pack (has its own node_modules + frontend) | 17 Nov | owner | unused | CANDIDATE FOR REMOVAL (owner approval) | The addons deliverable itself (payload, patches, scripts, logs: 9.6 MiB) stays | 1.16 GiB |
| `twins addons ` (rest) | 9.6 MiB | addons pack: manifest, payload, patches, verification logs | 17 Nov | owner | unused | KEEP | — | 0 |
| 11 third-party frameworks (lumibot-dev 386 MiB, Lean-master 289 MiB, vectorbt-master 169 MiB, jesse-master 94 MiB, OctoBot-master 90 MiB, tensortrade 37 MiB, freqtrade 36 MiB, FinRL 19 MiB, qlib 10 MiB, backtrader 7 MiB, TradingAgents 5 MiB) | 1.11 GiB | downloaded open-source reference code | 2023-04 … 17 Nov | owner | unused | ARCHIVE | All are re-downloadable upstream; archive or delete only with the owner's yes (licence review material may be wanted) | 1.11 GiB |

## 5. Mac: caches and scratch

| Resource | Current size | Purpose | Last used | Owner | Status | Classification | Recommendation | Est. saving |
|---|---|---|---|---|---|---|---|---|
| `~/.npm` | 8 KiB | npm cache (already empty) | — | user | — | KEEP | — | 0 |
| Playwright browser cache (`~/Library/Caches/ms-playwright`) | absent | e2e uses installed Chrome (`PW_CHANNEL=chrome`) | — | — | — | KEEP | — | 0 |
| `~/.cache/node/corepack` | 74 MiB | corepack package-manager shims | 29 Nov | user | unknown | KEEP | Small | 0 |
| `~/Library/Caches/com.anthropic.claudefordesktop.ShipIt` | 670 MiB | Claude desktop app updater (not TWINS) | — | Claude app | unknown | UNKNOWN — INVESTIGATE | Not TWINS; listed for completeness only | not counted |
| `/private/tmp` | 208 MiB (207 MiB `claude-501/bash-edit-diff`, Claude tooling) | session scratch | 4 Dec | Claude Code | active | KEEP | Not TWINS; cleared by reboot/tooling | not counted |

---

## 6. VPS (168.231.114.40) — what could and could not be measured

| Resource | Current size | Purpose | Last used | Owner | Status | Classification | Recommendation | Est. saving |
|---|---|---|---|---|---|---|---|---|
| Root disk | **109.5 GB used of 200 GB** (00:48 UTC 4 Dec) | everything | — | shared | active | KEEP / watch | Growth of +33.6 GB in 24.5 h is mostly TWINS image builds (see risks) | — |
| RAM | 4.15 GB used of 16 GB now; 7.85 GB peak in 24 h | — | — | shared | active | KEEP | Headroom is fine today; limits over-commit (see INFRASTRUCTURE_AUDIT) | — |
| Running TWINS images `twins-app`, `twins-frontend`, `twins-capture`, `twins-backup:*-pg16` at `:222955dd5cd7` | BLOCKED (VPS unreachable from audit host; to be measured by the main session) (on 3 Dec a set was 1.24 + 0.57 + 1.40 + 1.24 GB per the gate report) | current release | now | TWINS | active | KEEP | — | — |
| Previous release images `:56541db649da` | BLOCKED (VPS unreachable from audit host; to be measured by the main session) | `rollback.sh` needs `twins-app`, `twins-frontend`, `twins-backup:<tag>-pg16` of the target to exist | 3 Dec 18:24–4 Dec 00:25 | TWINS | rollback target | KEEP | Keep at least one previous release | — |
| Superseded image tags `:6819e1262d61`, `:77409f1612f4`, `:0f57745e1a04`, `:c58331926bd0`, `:c6106d744606` | BLOCKED (VPS unreachable from audit host; to be measured by the main session) (gate report R5 put two superseded sets at ~9 GB; layers are shared between tags, so the real unique size is lower) | older releases | 3 Dec | TWINS | unused | CANDIDATE FOR REMOVAL (owner approval) | Remove after the owner's yes, keeping `222955dd5cd7` + `56541db649da` | not counted (unmeasured) |
| Docker build cache | BLOCKED (VPS unreachable from audit host; to be measured by the main session) (26.2 GB, 21 GB reclaimable on 3 Dec before any TWINS build, per VPS_HOSTINGER_PLAN) | BuildKit cache, **shared with Hermes OS builds** | — | shared | unknown | UNKNOWN — INVESTIGATE | Do not prune globally: it is shared with hermes/arcatic-web builds | not counted |
| Volumes `twins_pgdata`, `twins_redisdata`, `twins_tg_session`, `twins_tg_state`, `twins_feed`, `twins_news_ledger`, `twins_outbox` | BLOCKED (VPS unreachable from audit host; to be measured by the main session) (database 40 MB on the Mac before the cut-over) | live data, Telegram session | now | TWINS | active | KEEP — MUST NEVER BE REMOVED | — | 0 |
| Database `twins` size / largest tables | BLOCKED (VPS unreachable from audit host; to be measured by the main session). Largest by rows in the 3 Dec cut-over facts: `ops_schedule_runs` 16,871, `learning_job_runs` 3,071, `audit_events` 1,061 | — | now | TWINS | active | KEEP | Measure with the size query in the proposal below | 0 |
| Container writable layers (`docker ps -s`), `docker stats` | BLOCKED (VPS unreachable from audit host; to be measured by the main session) | — | — | TWINS | active | — | — | — |
| `/opt/twins/releases/*` (6+ release trees), `/opt/twins/state` (local encrypted backups, deploy logs, monitor), `/opt/twins/incoming`, `/opt/twins/build-logs` | BLOCKED (VPS unreachable from audit host; to be measured by the main session) | release sources (needed by rollback), backups, logs | 3–4 Dec | TWINS | mixed | KEEP current + previous release; others ARCHIVE; incoming/build-logs UNKNOWN — INVESTIGATE | Measure first (commands below) | not counted |
| journald | BLOCKED (VPS unreachable from audit host; to be measured by the main session) | system logs | — | shared | — | UNKNOWN — INVESTIGATE | — | — |
| Anonymous dangling volumes (incl. several uid-10000 home-dir volumes) | BLOCKED (VPS unreachable from audit host; to be measured by the main session) | **another workload, not TWINS** | — | not TWINS | — | must never be recommended by TWINS | — | 0 |
| Hermes OS (`hos-*`, `hermes`, `arcatic-web`, `/opt/hermes-os`, `/opt/backups/hermes-os`), CrowdSec | not inspected by design | another product | — | not TWINS | active | KEEP — MUST NEVER BE REMOVED | Out of scope | 0 |

---

## Safe cleanup proposal (NOT executed)

Every command below is written out for review only. None was run. "Owner approval" items need the owner's explicit yes typed in the working session.

### A. Safe optimisation (regenerable, nothing depends on them; still ask before running)

| # | Command (Mac) | Frees (measured) | Dependencies | Rollback |
|---|---|---|---|---|
| A1 | `rm -rf /Users/sara/twins/.claude/worktrees/p5-step37/frontend/test-results/.playwright-artifacts-0` | 1.57 GiB | Orphaned traces from a 3 Dec 03:00 run; no Playwright process running. Do not run while an e2e run is in progress | none needed (test output; re-run the suite) |
| A2 | `rm -rf /Users/sara/twins/frontend/.next/cache` | 936 MiB | No `next build`/`next dev` runs from the main checkout (the dev server runs from p5-step37) | next build recreates it (slower first build) |
| A3 | `rm -rf /Users/sara/twins/frontend/.next-preview` | 257 MiB | Used only by the stub preview script from the main checkout (not running) | rebuild with `frontend/scripts/preview.sh` |
| A4 | `git -C /Users/sara/twins worktree prune --dry-run` then `git -C /Users/sara/twins worktree prune` | ~0 (removes the dangling `build95` record) | none | `git worktree add` |

Mac subtotal: **2.74 GiB**.

### B. Confirmed unused (clean, merged, no uncommitted changes)

| # | Command (Mac) | Frees | Dependencies | Rollback |
|---|---|---|---|---|
| B1 | `for n in 29 30 31 32 33 35 36; do git -C /Users/sara/twins worktree remove .claude/worktrees/p5-step$n; done` (`git worktree remove` refuses if anything is uncommitted) | 721 MiB | Branches stay; all merged into `feat/p5-step37-emergency-policy`. Use the p5-step37 launcher, never these | `git -C /Users/sara/twins worktree add .claude/worktrees/p5-step$n feat/p5-step$n-…` |

Mac subtotal: **721 MiB**.

### C. Archive candidates (owner approval; archive first, then remove)

| # | Command (Mac) | Frees | Dependencies | Rollback |
|---|---|---|---|---|
| C1 | `git -C /Users/sara/twins/.claude/worktrees/p5-step10 diff > ~/twins-archive/p5-docs-uncommitted.patch` (identical diff in all 16), then `git worktree remove --force` for p5-step10–14, 17–27 | 1.60 GiB | The 3 docs edits exist only in these worktrees | `git worktree add …` + `git apply` the patch |
| C2 | `tar -czf ~/twins-archive/backend-fb0e576.tgz -C ~/.twins-local backend-fb0e576 && rm -rf ~/.twins-local/backend-fb0e576` | ≤ 589 MiB (APFS clones may free less) | Not referenced by the frozen instance (it runs `~/.twins-local/backend`) | untar, or `git worktree add --detach … fb0e576` + build-backend |
| C3 | same pattern for `~/.twins-local/frontend.before-p42-20261128T193416Z` and `frontend.before-p44-20261129T061147Z` | 139 MiB | Rollback copies for superseded Mac deploys | untar |
| C4 | move `~/.twins-local/local/backups/{pgdata,redisdata}-raw-before-recreate-20261201T030759Z.tar*` to external/off-host storage | 124 MiB | Later verified dumps (3 Dec) and R2 copies exist | move back |
| C5 | `rm -rf "/Users/sara/Twins1/twins addons /.verify-workspace"` | 1.16 GiB | Scratch verification copy; the addons pack itself is kept | re-run the addons verification |
| C6 | `rm -rf "/Users/sara/Twins1/twins orginal /node_modules" "/Users/sara/Twins1/twins orginal /frontend/node_modules" "/Users/sara/Twins1/twins orginal /frontend/.next"` (source and its `.git` with 474 uncommitted entries are kept) | 1.15 GiB | none (not referenced by TWINS) | `npm ci` / `next build` inside it |
| C7 | archive the 11 third-party frameworks in `/Users/sara/Twins1` to external storage | 1.11 GiB | none in TWINS code | restore from archive or upstream |

Mac subtotal: **5.85 GiB** (upper bound).

VPS (owner approval, and only after measuring; commands for when SSH works again):

```sh
# measure first (read-only)
df -h /; docker system df -v; docker ps -s --filter name=twins-; docker stats --no-stream
journalctl --disk-usage; free -m; du -sh /opt/twins/releases/* /opt/twins/state/* /opt/twins/incoming /opt/twins/build-logs
ls /opt/twins/state/backups/local | wc -l; du -sh /opt/twins/state/backups/local
docker exec twins-postgres psql -U twins_owner -d twins -Atc "select pg_size_pretty(pg_database_size('twins'))"
docker exec twins-postgres psql -U twins_owner -d twins -Atc "select relname, pg_size_pretty(pg_total_relation_size(relid)) from pg_statio_user_tables order by pg_total_relation_size(relid) desc limit 10"
# C8 superseded TWINS image tags (keep 222955dd5cd7 = current and 56541db649da = previous; rollback.sh needs the previous set)
for t in 6819e1262d61 77409f1612f4 0f57745e1a04 c58331926bd0 c6106d744606; do
  docker image rm twins-app:$t twins-frontend:$t twins-capture:$t twins-backup:$t-pg16; done   # 'rm' refuses images in use
# C9 release trees of the same five tags (after C8): archive /opt/twins/releases/<tag> to R2 or the Mac, then remove
```

Dependencies: `rollback.sh` refuses if the target's images or `/opt/twins/releases/<tag>` are missing, so never remove the current or previous release. Rollback for C8: `build-on-vps.sh --commit <tag>` rebuilds a removed set. VPS subtotal: **not counted** (no measured size today).

### D. Needs owner approval / investigation before any proposal

- VPS Docker build cache: shared with Hermes OS; any prune must be filtered to TWINS-only builds or skipped. Do not run `docker builder prune` / `docker system prune` on this host.
- VPS `/opt/twins/incoming`, `/opt/twins/build-logs`, journald: measure first.
- VPS local backup retention: `TWINS_BACKUP_KEEP_DAYS` unset means every nightly encrypted dump is kept forever on the same disk; set it (≥ 7) only with the owner's yes.
- Mac Docker VM (22.2 GiB): measure with `docker system df -v` when Docker next runs; the other projects' Supabase stacks are not TWINS.
- p5-step6, p5-step9, p5-step15: uncommitted code; owner/developer decision.
- Main checkout `/Users/sara/twins`: 104 uncommitted entries; keep.

### E. Must never be removed

- Mac: Docker volumes `twins_local_*` (frozen database, Redis, Telegram session/state), `~/.twins-local/backend`, `~/.twins-local/frontend`, `~/.twins-local/local` (backups, logs, state, off-host spool), the Keychain items, the main checkout, worktree p5-step37, any worktree with uncommitted changes.
- VPS: volumes `twins_pgdata`, `twins_redisdata`, `twins_tg_session`, `twins_tg_state`, `twins_feed`, `twins_news_ledger`, `twins_outbox`; `/opt/twins/secrets`, `/opt/twins/config`, `/opt/twins/state` (backups, releases.log, pre-deploy-backups.log, monitor), the current and previous release.
- Everything that is not TWINS: Hermes OS (`hos-*`, `hermes`, `arcatic-web`, `/opt/hermes-os`, `/opt/backups/hermes-os`), CrowdSec, the uid-10000 home-dir volumes, other projects' Docker stacks on the Mac.

## Totals of potential savings (measured sizes only)

| Machine | Safe optimisation | Confirmed unused | Archive / owner approval | Total |
|---|---|---|---|---|
| Mac | 2.74 GiB | 0.70 GiB | 5.85 GiB | **9.29 GiB** (upper bound: APFS clones may free less) |
| VPS | 0 measured | 0 measured | 0 measured | **0 measured** (superseded images, build cache and release trees are real but could not be measured today) |
