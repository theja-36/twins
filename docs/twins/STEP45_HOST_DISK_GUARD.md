# Step 45: the host disk guard (runbook, 2 December 2026)

**Status:** repository only. Nothing here is committed, pushed or deployed. `:3180` still runs the pinned backend from before this step, so it has **no** disk check until the owner approves a `build-backend` and an `up`. No migration is needed.

## 1. Why this exists: two outages in 24 hours

| When (UTC) | What happened |
|---|---|
| 30 Nov 2026, 21:44 | The host disk filled up. Docker's virtual machine stopped. PostgreSQL and Redis went with it. The API process ended on a promise rejection nobody handled (ioredis `MaxRetriesPerRequestError`, after `ECONNREFUSED` / `EPIPE`). Nothing warned anybody. |
| 1 Dec 2026, 07:49 | The same again: the disk was still nearly full. |
| 2 Dec 2026, start of this work | `df` showed 3.4 GiB free of 228 GiB (99% used). Later the same morning it showed about 16 GiB free. |

The cause in the code base: nothing measured free disk space. The operational alert rules covered heartbeats, queues, schedules, budgets, backups, the canary, the feeds and Telegram capture, but not the disk they all stand on.

## 2. The thresholds (`host-disk-policy-v1`)

Measured: the file system that holds the TWINS data and backups directory (`~/.twins-local/<instance>`). On this Mac, Docker's disk image is on the same volume, so the one number covers PostgreSQL and Redis too.

| Level | Rule (either condition is enough; "below" is strict) | Operations state |
|---|---|---|
| OK | neither | HEALTHY |
| WARN | free space below **10 GiB** (or below a percentage, if one is set) | DEGRADED |
| CRITICAL | free space below **5 GiB** (or below a percentage, if one is set) | FAILED |
| UNKNOWN | the reading could not be taken, timed out (2 s) or was not usable | UNKNOWN (never OK) |

A size is in GiB (2^30 bytes), which is what `df -h` shows on macOS. Free space is what an ordinary process may use (`statfs` `bavail`, the "Available" column of `df`).

**The percentage rule is OFF by default (0)** (changed 2 Dec 2026 by the coordinator): on this 228 GiB disk 10% / 5% would have warned below 22.8 GiB and refused a deploy below 11.4 GiB, far above the point where PostgreSQL actually failed. On a small disk, set `TWINS_DISK_WARN_FREE_PERCENT` / `TWINS_DISK_CRITICAL_FREE_PERCENT`.

The four numbers are named constants in one place in the TypeScript code (`packages/shared/src/ops/hostDisk.ts`, `HOST_DISK_DEFAULTS`). The launcher carries the same four defaults and passes **its** values to the API and the scheduler, so the preflight and the alert always use one set of numbers.

| Environment variable | Default | Accepted |
|---|---|---|
| `TWINS_DISK_WARN_FREE_GB` | 10 | whole number, 1 to 100000 |
| `TWINS_DISK_WARN_FREE_PERCENT` | 10 | whole number, 0 to 90 |
| `TWINS_DISK_CRITICAL_FREE_GB` | 5 | whole number, 1 to 100000, not above the warning one |
| `TWINS_DISK_CRITICAL_FREE_PERCENT` | 5 | whole number, 0 to 90, not above the warning one |
| `TWINS_HOST_DISK_PATH` | set by the launcher to `~/.twins-local/<instance>` | an absolute path; without it the services measure `TWINS_STATUS_DIR`, else their working directory |
| `TWINS_DISK_GUARD_OVERRIDE` | unset | `yes` (launcher only; see section 5) |

An invalid value is refused: the launcher stops with a message, and the API and the scheduler refuse to start, like every other setting. Set the variables in the shell that runs the launcher; they take effect at the next `up`.

## 3. Where it shows

- **Operations, Overview:** a "Host disk" tile with the free space and its state. It counts toward the overall state. It appears only once the API runs this step's code.
- **Operations, Alerts:** `ops.host.disk_low` (subject `disk`). This needs the scheduler to be on (`scheduler status`); it evaluates every minute.
- **Launcher:** `status` prints one line under "host"; `disk` prints the same line and nothing else.

## 4. What the alerts mean

`ops.host.disk_low` is **one** alert row, not one per reading:

- WARN opens it as a WARNING. Each later evaluation that still finds low space counts on the same row (`occurrences`).
- CRITICAL raises the same row to CRITICAL (an escalation, which is audited and owes a new delivery).
- The row keeps its highest severity until it resolves. It resolves when free space is back above the WARN threshold. Reopening inside 30 minutes reuses the row.

`ops.host.disk_unreadable` (WARNING) means the probe could not read the disk. The disk is then UNKNOWN. An already open `ops.host.disk_low` stays open while the probe is unreadable: an unreadable disk is not evidence that space came back.

## 5. What to do

**WARN.** Nothing is broken yet. Look at what is using the space before it becomes urgent:

1. `df -h /System/Volumes/Data` for the volume, and `docker system df` for Docker's share (both read only).
2. The usual large items on this machine: old dumps in `~/.twins-local/<instance>/backups`; the rollback copies `~/.twins-local/backend.prev` and `~/.twins-local/frontend.before-*`; Docker images and build cache; `node_modules` and `.next` folders in old worktrees.
3. Nothing is ever deleted automatically. Every deletion is the owner's decision. Before removing a dump, keep the newest one and a copy off this machine (a dump is useless without the vault key in the Keychain).

**CRITICAL.** Treat it as an outage about to happen. Free space first. `up`, `backup`, `build-frontend`, `build-backend` and `restore-check` refuse to run (exit code 3) and say so; nothing is started or changed by a refused command.

**After the disk has filled.** Docker's virtual machine will have stopped. Free space, start Docker Desktop, then run `up` (it needs the owner's yes as always). The containers have `restart=unless-stopped`, but the API, the worker, the scheduler and the web app are started only by the launcher.

**Emergency restore on a nearly full disk.** `restore-check` restores into a scratch database, which needs about as much space as the database itself. If it must run below CRITICAL:

```
TWINS_DISK_GUARD_OVERRIDE=yes bash tools/local-persistent/twins-local.sh restore-check <file.dump>
```

The override must be exactly `yes`. It is honoured by every guarded command, prints a warning, and changes nothing else. It is not a setting to leave on.

## 6. What changed so an outage no longer ends a service

The reading of the code did **not** find the one promise that ended the API. The Redis and PostgreSQL paths read (`apps/api`, `services/worker`, `services/scheduler`) already catch their failures, and the PostgreSQL pools already have `error` listeners. The API's log from the two outages (`~/.twins-local/<instance>/logs/api.log` and `api.log.prev`) was not read for this step; its stack trace names the exact line, and it is the next thing to look at.

What was added, all in the existing logging style (a safe code and class name, never an error message, at most one line per 10 seconds):

- **A last resort in each process** (`installOutageGuard`, `packages/shared/src/ops/outageGuard.ts`; API, worker, scheduler). An unhandled rejection that is recognisably a lost Redis, PostgreSQL or network connection is logged as `ops.outage.unhandled_rejection` and the process keeps running. Any other unhandled rejection is logged as `ops.unhandled_rejection.fatal` and ends the process exactly as before, so a programming error stays loud. `uncaughtException` is not touched.
- **`error` listeners that were missing:** the scheduler's Redis client and its two queues; every worker Redis client, BullMQ worker and queue; the API's web-crawl queue; the short-lived queue handles the API and the scheduler open to read counts. Without a listener ioredis and BullMQ printed every reconnect error themselves.
- **Retry with back-off** is ioredis's own: it reconnects by itself, waiting 50 ms more per attempt, at most 2 s. A PostgreSQL pool opens a fresh connection at the next query. Nothing here retries an operation: the request or tick that failed stays failed.

## 7. What is NOT covered

- **No alert destination is configured.** The alert relay (webhook, Telegram) exists, but no destination is set, so delivery is `NOT_CONFIGURED`. The alert is visible in Operations only. Nobody is told unless they look.
- **The scheduler must be on.** With `scheduler off` no alert rule runs at all. The Overview tile still works, because the API reads the disk itself.
- **A full disk stops the messenger too.** The alert row lives in PostgreSQL. Once the disk is full and Docker has stopped, no new alert can be written. The guard is useful only as early warning, which is why WARN starts well before the disk is full.
- **The Mac sleeping.** A sleeping Mac runs nothing and warns about nothing.
- **Docker Desktop does not restart the TWINS services.** It restarts the two containers. The API, worker, scheduler and web app come back only with `up`.
- **The launcher's services are not supervised.** If one ends, nothing restarts it. The outage guard makes one kind of ending less likely; it is not a supervisor.
- **Only one file system is measured.** If Docker's disk image is ever moved to another volume, that volume is not watched. Docker's own virtual disk filling up inside its image is not watched either.
- **The launcher's preflight is a point-in-time check.** A command that starts with enough space can still fill the disk while it runs.

## 8. Verification

Run on 2 December 2026, unit level only:

- `npx vitest run tests/unit/ops/hostDisk.test.ts tests/unit/ops/outageGuard.test.ts` and the existing ops and alerting unit files beside them.
- `npx vitest run src/components/ops/ops.test.tsx` in `frontend/`.
- `bash -n tools/local-persistent/twins-local.sh` (also with the system `/bin/bash` 3.2). The launcher itself was **not** run. Its disk functions were exercised alone, copied into a scratch file, against made-up and real `df` readings.

Not run, and therefore not verified: the type check, the integration suite (including the new `tests/integration/ops/hostDiskAlerts.test.ts`, which proves the alert lifecycle on a real database), the frontend build, the end-to-end tests, and any real Redis or PostgreSQL outage against the running services.

## What actually ended the API on 1 Dec 07:49 UTC (read from `api.log.prev` by the coordinator)

The last lines are an ioredis `EPIPE`, a `MaxRetriesPerRequestError`, three raw `connect ECONNREFUSED 127.0.0.1:56470` errors with no handler context, an `ops.heartbeat.write_failed` warning, and then Node's exit banner (`Node.js v26.13.0`) with no "Unhandled 'error' event" line: the process ended on an UNHANDLED REJECTION carrying a Redis `ECONNREFUSED`. That is exactly the connection-class rejection `installOutageGuard` now logs and survives. The floating promise itself was not identified (the stack has no application frame), so the guard is the fix, not a root-cause fix.
