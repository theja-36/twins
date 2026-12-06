# VPS clean-up plan (prepared, not run)

Owner decision OD-08; gaps ST-01, ST-03, ST-05, INF-R2, INF-R5, D-14. Source: `docs/final-audit/STORAGE_AND_RESOURCE_AUDIT.md` (rows R1–R7 are the VPS rows; R8–R14 are the Mac and are not in this kit). Financial risk policy impact: NO CHANGE.

## Never touched

- Anything of another product: `hermes`, `hos-*` (including `hos-caddy`, `hos-postgres`), `arcatic-web`, `/opt/hermes-os`, `/opt/backups`. The script only builds image references of the form `twins-(app|frontend|capture|backup):<tag>` and skips any name matching `hermes|^hos-|arcatic`.
- Every Docker volume (`twins_pgdata`, `twins_redisdata`, `twins_tg_session`, …). The script has no volume command at all.
- `/opt/twins/secrets`, `/opt/twins/config`, `/opt/twins/state` (except that an R4 archive is written into `state`).
- The **current** release (`TWINS_IMAGE_TAG` in `/opt/twins/config/twins.env`) and the **rollback** release (`previous=` on the newest line of `/opt/twins/state/releases.log`). If either cannot be read, every removal is refused.
- Any image a container (running or stopped) still uses.

## Step 1: report (read-only, safe any time)

```
sudo bash /opt/twins/current/infrastructure/vps-hostinger/kits/vps-cleanup/vps-cleanup.sh | tee /opt/twins/state/cleanup-report-$(date -u +%Y%m%d).txt
```

Shows `docker system df`, each TWINS image with KEEP / REMOVABLE / IN USE, the dangling images with their labels, the build cache, the release directories, the local backups and `TWINS_BACKUP_KEEP_DAYS`, and the container memory limits (TWINS by name, other products as one total) against RAM, plus a `docker stats` snapshot of the TWINS containers.

## Step 2: actions, one owner yes per row

Every action is a dry run unless `--apply` is added. Run it once without `--apply`, read the lines, then repeat with `--apply`.

| Row | Command | Reclaims | Risk | Precondition |
|---|---|---|---|---|
| R1 | `--remove-old-images 0f57745e1a04,6819e1262d61,77409f1612f4,c58331926bd0,c6106d744606` | up to ≈ 22 GB virtual; real figure lower (shared layers) | Low | Owner yes |
| R4 | `--archive-releases 95e7d2e1dcd9,0f57745e1a04,6819e1262d61,77409f1612f4,c58331926bd0,c6106d744606` | ≈ 558 MB | Low (the archive keeps them) | After R1 |
| R6 | set `TWINS_BACKUP_KEEP_DAYS=14` in `/opt/twins/config/twins.env` (no deletion today; `backup-vps.sh` applies it, always keeping the newest 7) | growth bounded | Low | Owner yes |
| R5 | `--remove-dangling-ids /root/twins-dangling.txt` | unknown | Medium (host-wide) | Owner attributes each id to TWINS first (`docker image inspect <id>`: build labels, creation time matching a TWINS build) and writes only those ids to the file |
| R3 | `--prune-build-cache 168 --confirm-shared-cache` | up to 26 GB private cache | Medium (cache is host-wide; the next TWINS build is slower) | Owner confirms no other product builds on this host rely on the cache |
| R2 | `--remove-rollback-images 56541db649da --confirm-no-rollback` | ≈ 4.45 GB virtual | Medium (removes the one-step rollback) | Only after a newer release is deployed and proven; the tag is then no longer the rollback target anyway |
| R7 | apply `memory-limits.diff` | — | Medium (OOM if set too low) | See below |

Tag lists above are from the 4 Dec audit. Re-read the report first: a deploy since then changes which tags are current and rollback, and the script re-derives both each time.

## R7: memory limits

Measured 4 Dec: limits of all 15 containers add up to 21 312 MiB against 15 992 MiB of RAM; actual use was about 2.8 GiB in total. The TWINS share of the limits is about 4.6 GiB for the always-on services (4.9 GiB with capture and ledger-export).

`memory-limits.diff` proposes, for TWINS only: worker 1 GiB → 768 MiB, web 512 → 384 MiB, capture 512 → 384 MiB, backup (one-shot) 768 → 512 MiB. That lowers the TWINS always-on total by about 0.5 GiB (about 0.75 GiB while a backup runs). The database (1 GiB), API (768 MiB) and Redis (320 MiB, with `maxmemory 256mb`) stay as they are.

**This cannot make the host total fit the RAM on its own.** About 16.7 GiB of the 21.3 GiB are limits of the other product, which is out of scope. Even with every TWINS limit at zero, the host would remain over-committed. What TWINS can do is not add to the risk and leave headroom; the rest is a decision for the owner of the other product.

Precondition for applying the diff: the report's `docker stats` snapshot, taken on at least three trading days during market hours, shows each of those four containers below 60 % of its new limit. Then deploy a release containing the change (or edit the release's compose file and `dc up -d --no-deps --no-build worker web`). Rollback: revert the four lines and recreate the same containers.

## After each step

Re-run the report, compare `docker system df` with the saved one, and record the reclaimed space in the gap register (ST-01, ST-05).

## Tested here

`test-vps-cleanup.sh` runs the script against a stub `docker` (no Docker, no VPS): report mode changes nothing, current and rollback are refused, a dry run removes nothing, `--apply` removes exactly the superseded set, archiving works, and only listed ids that are really dangling are removed. Result on 5 Dec 2026: 11 of 11 passed.
