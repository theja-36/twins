# TWINS storage and resource audit (4 Dec 2026)

First pass measured 01:05–01:40 UTC 4 Dec 2026 (Mac only; VPS unreachable). **Second pass, read-only, 4 Dec 2026: VPS at 07:54 UTC (in-host commands over SSH, collected by the main session) and Mac at 08:00 UTC.** **Measure and recommend only: nothing was deleted, pruned, moved, compressed or restarted on either machine.** No secret value, session file or credential was opened or printed.

Financial risk policy impact: NO CHANGE

Sizes: `du -sk`/`du -sh` and `df -h` (GiB on the Mac, the `G`/`GB` units as printed by `df`/`docker` on the VPS). "Estimated saving" uses measured sizes only. Docker image sizes are per-tag *virtual* sizes: tags share layers, so they must never be summed into a reclaim figure (see §6).

Status vocabulary: VERIFIED, PARTIALLY VERIFIED, UNVERIFIED, NOT IMPLEMENTED, BLOCKED, BROKEN, REDUNDANT.

## Measurement limits (read first)

| Limit | Effect | Status now |
|---|---|---|
| **VPS SSH was blocked during the first pass** (CrowdSec ban of the Mac address after failed SSH attempts; site healthy through Cloudflare). | The first pass used the Hostinger API metrics only. | **Resolved for this report**: the in-host measurements in §6 were collected read-only at 07:54 UTC 4 Dec and are VERIFIED. |
| **Docker Desktop on the Mac was not running** at 01:05 UTC. | `docker system df` could not be read in the first pass. | **Resolved**: measured at 08:00 UTC (§3). |
| **APFS clones** on the Mac: deleting copied trees can free less than `du` reports. | Mac savings are an upper bound. | Unchanged. |
| **Shared VPS**: the host also runs another product (`hermes`, `hos-*`, `arcatic-web` containers, `/opt/hermes-os`) and CrowdSec. | These were measured only where a host-wide command includes them (`docker system df`, `docker stats`). | **Out of scope: nothing belonging to another product may be touched or recommended for removal.** |

## Machine summary (second pass)

| Machine | Measured | Source | Status |
|---|---|---|---|
| Mac (16 GB RAM) | Data volume 228 GiB, 184 GiB used, **21 GiB free (90 % full)** at 08:00 UTC 4 Dec (01:05 UTC: 181 GiB used, 24 GiB available) | `df -h` | VERIFIED |
| VPS (Hostinger KVM 4: 4 vCPU, 16 GiB RAM, 200 GB disk, Ubuntu 24.04) | Disk `/` **193G size, 102G used, 92G free (53 %)**, inodes 13 %; RAM 15992 MiB total, 3098 used, 12893 available; swap 8 GiB, 0 used; load 1.13 / 0.71 / 0.62; uptime 6 h 58 min at 07:54 UTC (the host restarted shortly before the TWINS containers started at 00:55:42 UTC 4 Dec) | `df -h`, `df -i`, `free -m`, `uptime` | VERIFIED |

The Hostinger API series (first pass) showed +33.6 GB in 24.5 h on 3–4 Dec, lining up with TWINS release image builds on the VPS (3 Dec 02:48, 11:18, 12:49, 16:45; 4 Dec 00:48 = release `222955dd5cd7`). The in-host measurement confirms where it went: the build cache (47.47 GB) and seven release image sets (§6).

---

## 1. Mac: git worktrees of `/Users/sara/twins`

**Second pass (08:00 UTC 4 Dec), VERIFIED:** `/Users/sara/twins` 8.5G in total; `.claude/worktrees` 5.9G (27 worktrees: p5-step37 3.4G including `frontend/test-results` 1.6G and `frontend/.next` 604M; the others about 103M each); main checkout `frontend/.next` 1.0G, `frontend/node_modules` 539M, root `node_modules` 286M. The detailed table below is from the first pass (01:05 UTC) and is unchanged in substance.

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

| Resource | Current size | Purpose | Owner | Status | Classification | Recommendation | Est. saving |
|---|---|---|---|---|---|---|---|
| `~/Library/Containers/com.docker.docker/Data/vms/0/data/Docker.raw` | **22G** VM disk (08:00 UTC 4 Dec) | Docker VM disk for TWINS (frozen Mac instance: `twins_local_*` volumes, Telegram session/state, capture images) **and** the owner's other projects | shared | running at 08:00 UTC | VERIFIED (measured) | See rows below | — |
| Images | 12.57GB total, 1.53GB reclaimable | mixed TWINS / other projects | shared | measured | VERIFIED | Only dangling/unused images could be pruned, and only after the owner's yes | ≤ 1.53GB |
| Containers | **78 stopped** | mixed; includes the frozen TWINS fallback stack | shared | measured | VERIFIED | Do not prune globally: the frozen TWINS containers are the cut-over fallback. Owner decides per stack | not counted |
| Volumes | 7.38GB total, 4.9GB reclaimable (not referenced by any container) | mixed; **`twins_local_*` volumes hold the frozen database and Telegram session** | shared | measured | VERIFIED | **Never** `docker volume prune` here: "reclaimable" only means "not attached right now" and can include volumes whose stack was removed but whose data is still wanted (the TWINS fallback must be checked volume by volume) | not counted |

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
| `~/Library/Caches` (all apps, second pass) | 1.1G | application caches | — | user | unknown | KEEP | Not TWINS-specific | not counted |
| `/private/tmp` | 208 MiB (207 MiB `claude-501/bash-edit-diff`, Claude tooling) | session scratch | 4 Dec | Claude Code | active | KEEP | Not TWINS; cleared by reboot/tooling | not counted |

---

## 6. VPS (168.231.114.40), measured 07:54 UTC 4 Dec 2026

All rows VERIFIED by in-host read-only commands (`df`, `free`, `docker system df`, `docker images`, `docker ps`, `docker builder du`, `docker stats --no-stream`, `du -sh`, `journalctl --disk-usage`, `psql` size query) unless marked otherwise.

### 6.1 Host-wide Docker (includes another product; shown for context only)

| Type | Total | Active | Size | Reclaimable (as reported by Docker) |
|---|---|---|---|---|
| Images | 84 | 13 | 39.66GB | 14.42GB (36 %) |
| Containers | 15 | 15 | 49.74MB | 0B |
| Local volumes | 41 | 7 | 127.8MB | 154.8kB |
| **Build cache** | **485 entries** | 0 | **47.47GB** | 26.19GB (`docker builder du`: Private 26.19GB, Reclaimable 47.47GB) |

43 dangling images (`docker images -f dangling=true`). Container json logs: none over 10 MiB. journald: 96.8M.

### 6.2 TWINS resources

| Resource | Measured | Purpose | Status | Classification | Note |
|---|---|---|---|---|---|
| Release `222955dd5cd7` images: `twins-app` 1.24GB, `twins-backup:…-pg16` 1.24GB, `twins-capture` 1.4GB, `twins-frontend` 569MB | ≈ 4.45GB virtual per set | **current release**; used by all 7 TWINS app containers | VERIFIED | KEEP | `twins-scheduler`, `twins-worker`, `twins-api`, `twins-alert-relay` → `twins-app:222955dd5cd7`; `twins-web` → `twins-frontend:222955dd5cd7`; `twins-capture`, `twins-capture-egress` → `twins-capture:222955dd5cd7` |
| Release `56541db649da` image set | ≈ 4.45GB virtual | previous release = the `rollback.sh` target | VERIFIED | KEEP (rollback) | superseded, but needed for a one-step rollback |
| Release image sets `0f57745e1a04`, `6819e1262d61`, `77409f1612f4`, `c58331926bd0`, `c6106d744606` | 5 × ≈ 4.45GB virtual | older releases from 3 Dec (created 19–29 h before the measurement) | VERIFIED | REDUNDANT (owner approval to remove) | Together with `56541db649da` these are the **6 superseded sets, ≈ 26.7GB virtual**. **Layers are shared between tags**, so the real reclaim is lower than the sum: Docker reports 14.42GB reclaimable across *all* images on the host |
| Dangling images | 43 | untagged leftovers of rebuilds (owner product not attributed per image) | VERIFIED (count) / UNVERIFIED (which product) | UNVERIFIED | Not attributed to TWINS image by image; do not prune host-wide |
| Docker build cache | 47.47GB (26.19GB private) | BuildKit cache. TWINS builds on the VPS (`build-on-vps.sh`) are the main recent writer, but **the cache is host-wide and may hold another product's build layers** | VERIFIED (size) / UNVERIFIED (share that is TWINS) | largest single item; owner check first | 0 of 485 entries in use at measurement time |
| Volumes | `twins_pgdata` 113M, `twins_redisdata` 2.5M, `twins_tg_session` 6.9M, `twins_tg_state` 8.0K, `twins_feed` 4.0K, `twins_news_ledger` 4.0K, `twins_outbox` 4.0K | live data and Telegram session | VERIFIED | KEEP — MUST NEVER BE REMOVED | Database `twins` = 42 MB (`pg_database_size`) |
| `/opt/twins` | 817M in total | releases, state, config, secrets | VERIFIED | — | — |
| `/opt/twins/releases` | 8 directories × 93M (744M): `0f57745e1a04`, `222955dd5cd7`, `56541db649da`, `6819e1262d61`, `77409f1612f4`, `95e7d2e1dcd9`, `c58331926bd0`, `c6106d744606` | release sources; `rollback.sh` needs the target's directory | VERIFIED | KEEP current + previous; 6 others REDUNDANT (owner approval) | `95e7d2e1dcd9` has **no image set** left on the host, so it cannot be a rollback target as it stands |
| `/opt/twins/state/backups` | 3 entries, 30M (the `local` folder and the off-host manifest) | encrypted local dumps | VERIFIED | KEEP | `local/` holds 6 `twins-vps-*.dump.age` files from 3 Dec 15:16 to 4 Dec 00:25 UTC (3.02–3.35 MB each) plus `.sha256` files. Off-host: last `backup.completed` 3 Dec 18:14:18 UTC (daily/weekly/monthly keys, 3308520 bytes). Timer next run 13:36 UTC 4 Dec |
| Memory limits vs use | Sum of container memory **limits 21312 MiB** (all 15 containers, 0 unlimited) vs **15992 MiB** physical RAM; actual use about 2.8 GiB across all containers | over-commit risk under load | VERIFIED | — | TWINS limits: api 768MiB, worker 1GiB, postgres 1GiB, capture 512MiB, web 512MiB, redis 320MiB, scheduler 256MiB, alert-relay 128MiB, capture-egress 128MiB (= 4.6 GiB). The rest of the 21312 MiB belongs to the other product (out of scope) |

### 6.3 Out of scope (another product, must not be touched)

`hermes`, `hos-caddy`, `hos-n8n`, `hos-ollama`, `hos-postgres`, `arcatic-web` containers, `/opt/hermes-os`, `/opt/backups/hermes-os`, CrowdSec, and any volume or image that is not named `twins*`. They appear above only because host-wide commands include them. **Nothing in this report recommends any action on them.**

---

## Cleanup RECOMMENDATIONS (not executed)

**Nothing was deleted, pruned, moved or restarted during this audit.** Every command below is written for an owner to run later, after an explicit yes typed in the working session. Commands are scoped to TWINS names only; none is a host-wide prune.

| # | Item | Size (measured) | Risk | Command an owner could run later | Requires approval |
|---|---|---|---|---|---|
| R1 | VPS: 5 oldest superseded TWINS image sets (`0f57745e1a04`, `6819e1262d61`, `77409f1612f4`, `c58331926bd0`, `c6106d744606`); keep `222955dd5cd7` (current) and `56541db649da` (rollback) | 5 × ≈ 4.45GB virtual; real reclaim lower (shared layers; Docker reports 14.42GB reclaimable across all images) | Low: removes old rollback points; `docker image rm` refuses an image in use. Rebuild with `build-on-vps.sh --commit <tag>` | `for t in 0f57745e1a04 6819e1262d61 77409f1612f4 c58331926bd0 c6106d744606; do docker image rm twins-app:$t twins-frontend:$t twins-capture:$t twins-backup:$t-pg16; done` | yes |
| R2 | VPS: 6th superseded set `56541db649da` (only after a newer release is deployed and proven, so it stops being the rollback target) | ≈ 4.45GB virtual | Medium: removes the one-step rollback | `docker image rm twins-app:56541db649da twins-frontend:56541db649da twins-capture:56541db649da twins-backup:56541db649da-pg16` | yes |
| R3 | VPS: Docker build cache | 47.47GB (26.19GB private) | **Medium/unknown: the BuildKit cache is shared by every product on the host**; a prune slows the next TWINS build and may remove another product's cache | Needs owner check first that no other product's builds rely on it; then a time-filtered prune, e.g. `docker builder prune --filter until=72h` (dry look first: `docker builder du --verbose`). Never `docker system prune` | yes (owner check of other product first) |
| R4 | VPS: release directories with no matching kept image set (`95e7d2e1dcd9`, then the 5 tags in R1) | 6 × 93M (558M) | Low: `rollback.sh` cannot use a tag whose images are gone anyway | `cd /opt/twins/releases && tar -czf /opt/twins/state/releases-archive-$(date -u +%Y%m%dT%H%M%SZ).tgz 95e7d2e1dcd9 0f57745e1a04 6819e1262d61 77409f1612f4 c58331926bd0 c6106d744606 && rm -rf 95e7d2e1dcd9 0f57745e1a04 6819e1262d61 77409f1612f4 c58331926bd0 c6106d744606` (or copy the archive off-host first) | yes |
| R5 | VPS: 43 dangling images | not attributed per image | Medium: host-wide; may belong to the other product | Attribute first: `docker images -f dangling=true --format '{{.ID}} {{.CreatedSince}}'` and `docker image inspect` labels; remove only TWINS-built ones by ID | yes |
| R6 | VPS: local backup retention (`TWINS_BACKUP_KEEP_DAYS` not confirmed set) | 30M today, grows ~3.3 MB per dump | Low now; unbounded growth later | Set `TWINS_BACKUP_KEEP_DAYS=14` (≥ 7) in the backup environment; no deletion needed today | yes |
| R7 | VPS: container memory limits over-commit (21312 MiB limits vs 15992 MiB RAM) | — | Medium under load (OOM of whichever container hits pressure first) | No command now: a TWINS-only limit review (TWINS share is 4.6 GiB); the other product's limits are out of scope | yes |
| R8 | Mac: `p5-step37/frontend/test-results` | 1.6G | Low (test output) — **but p5-step37 is the active worktree used by other agents; run only when no e2e run is in progress** | `rm -rf ~/twins/.claude/worktrees/p5-step37/frontend/test-results/.playwright-artifacts-0` | yes |
| R9 | Mac: main checkout `frontend/.next` cache and `.next-preview` | 1.0G + 257 MiB | Low (regenerable) | `rm -rf ~/twins/frontend/.next/cache ~/twins/frontend/.next-preview` | yes |
| R10 | Mac: 7 clean merged worktrees p5-step29–33, 35, 36 | 721 MiB | Low (branches kept) | `for n in 29 30 31 32 33 35 36; do git -C ~/twins worktree remove .claude/worktrees/p5-step$n; done` | yes |
| R11 | Mac: 16 worktrees p5-step10–14, 17–27 with one identical 3-file docs diff | 1.60 GiB | Low after the patch is archived | `git -C ~/twins/.claude/worktrees/p5-step10 diff > ~/twins-archive/p5-docs-uncommitted.patch`, then `git worktree remove --force` for each | yes |
| R12 | Mac: `~/.twins-local/backend-fb0e576`, two old `frontend.before-*` copies, raw volume tars of 1 Dec | 589 + 139 + 124 MiB | Low (superseded rollback copies) | tar to `~/twins-archive/` then remove (see C2–C4 in the first-pass proposal below) | yes |
| R13 | Mac: `~/Twins1` scratch copy, old copy's build folders, third-party frameworks | 1.16 + 1.15 + 1.11 GiB | Low (not referenced by TWINS) | see C5–C7 below | yes |
| R14 | Mac: Docker Desktop dangling images | ≤ 1.53GB | Low/medium (shared with other projects) | `docker image prune` only after listing; **never** `docker volume prune` or `docker container prune` (frozen TWINS fallback) | yes |

Not recommended (must stay): the current and previous TWINS release; all `twins_*` volumes on both machines; `/opt/twins/secrets`, `/opt/twins/config`, `/opt/twins/state`; `~/.twins-local/{backend,frontend,local}`; any worktree with uncommitted changes (p5-step6, p5-step9, p5-step15, main checkout); every resource of another product.

### First-pass Mac command detail (still valid, not executed)

| # | Command (Mac) | Frees (measured 01:05 UTC) | Dependencies | Rollback |
|---|---|---|---|---|
| A4 | `git -C /Users/sara/twins worktree prune --dry-run` then `git -C /Users/sara/twins worktree prune` | ~0 (dangling `build95` record) | none | `git worktree add` |
| C2 | `tar -czf ~/twins-archive/backend-fb0e576.tgz -C ~/.twins-local backend-fb0e576 && rm -rf ~/.twins-local/backend-fb0e576` | ≤ 589 MiB | Not referenced by the frozen instance | untar, or rebuild from commit fb0e576 |
| C3 | same pattern for `~/.twins-local/frontend.before-p42-20261128T193416Z` and `frontend.before-p44-20261129T061147Z` | 139 MiB | superseded Mac deploys | untar |
| C4 | move `~/.twins-local/local/backups/{pgdata,redisdata}-raw-before-recreate-20261201T030759Z.tar*` to external/off-host storage | 124 MiB | later verified dumps and off-host copies exist | move back |
| C5 | `rm -rf "/Users/sara/Twins1/twins addons /.verify-workspace"` | 1.16 GiB | scratch copy | re-run the addons verification |
| C6 | `rm -rf "/Users/sara/Twins1/twins orginal /node_modules" "/Users/sara/Twins1/twins orginal /frontend/node_modules" "/Users/sara/Twins1/twins orginal /frontend/.next"` | 1.15 GiB | none | `npm ci` / `next build` |
| C7 | archive the 11 third-party frameworks in `/Users/sara/Twins1` | 1.11 GiB | none | restore from archive or upstream |

## Totals of potential savings (measured sizes only)

| Machine | Low-risk (R1, R4, R6, R8–R11) | Owner check / archive first (R2, R3, R5, R12–R14) | Note |
|---|---|---|---|
| Mac | ≈ 5.2 GiB (1.6G + 1.26 GiB + 0.70 GiB + 1.60 GiB) | ≈ 4.3 GiB + ≤ 1.53GB Docker images | upper bound (APFS clones) |
| VPS | R4 558M certain; R1 real reclaim **unknown but below the ≈ 22GB virtual sum** (shared layers) | build cache up to 47.47GB (26.19GB private) after the owner's check; R2 ≈ 4.45GB virtual | Docker reports 14.42GB reclaimable across all images today |

The VPS is at 53 % disk with 92G free, so no cleanup is urgent there; the Mac (90 % full, 21 GiB free) is the tighter machine.
