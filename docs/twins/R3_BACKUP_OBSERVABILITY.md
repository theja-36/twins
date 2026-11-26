# R3 backup and disaster-recovery observability (R3-H)

**Implementation:**
- `apps/api/src/opsApi.ts`: `backupsView`, served at `/admin/operations/backups`.
- `services/scheduler/src/opsAlerts.ts`: `readBackup`, used by the alert rules.
- The Operations Centre's "Recovery & reconciliation" section.

**No backup, restore or drill was run in R3.** No production or staging restore was performed.

## 1. Evidence read (only files the host exports; never a guess)

| File (in `TWINS_STATUS_DIR`) | Written by | Fields used |
|---|---|---|
| `backup.json` | `twins-backup.sh` (local encrypted backup) | ok, epoch, detail |
| `backup-verify.json` | `twins-backup-verify.sh` (checksums of every retained backup + a decrypt test of the newest) | ok, epoch, checked, problems, detail |
| `offhost-backup.json` | off-host pipeline, `backup` step (`packages/backup/src/pipeline.ts`) | ok, epoch, step, failure, bytes, provider |
| `offhost-verify.json` | off-host pipeline, `verify` | ok, epoch, step, checked, problemCount |
| `offhost-drill.json` | off-host restore drill | ok, epoch, step, failure, crossHost, provider |
| `audit-verify.json` | audit-chain verification | ok, epoch |

**Reading rules:**
- A file that is absent or unreadable is **NOT_EXPORTED**.
- Only fixed-format values pass a character allow-list, so no path, host or error text is relayed.

## 2. Claims, derived only from verified evidence

| Claim | Requires | Otherwise |
|---|---|---|
| Last backup OK, with age | `backup.json` ok | FAILED / NOT_EXPORTED |
| Integrity verified | `backup-verify.json` ok (checksums match, newest decrypts) | VERIFICATION_FAILED / NOT_EXPORTED |
| Encryption | `ENCRYPTED_AND_DECRYPT_VERIFIED` only from a passing verification (the decrypt test proves it is encrypted and decryptable) | VERIFICATION_FAILED / NOT_EXPORTED |
| **Off-host success** | `offhost-backup.json` ok **and** `offhost-verify.json` ok → `VERIFIED_OFFHOST` | an upload without a passing verification is `UPLOADED_UNVERIFIED`, **never success** |
| **DR readiness** | `offhost-drill.json` ok **and** `crossHost: true` → `CROSS_HOST_RESTORE_VERIFIED` | a drill on the same host is `SAME_HOST_RESTORE_ONLY`, **never DR readiness**; a failed drill is FAILED |
| Audit chain verified | `audit-verify.json` ok | FAILED / NOT_EXPORTED |

**Tested on the real API** (`r3OpsApi.test.ts`, `r3OpsShapes.test.ts`):
- a local backup plus a passing verification → OK and `ENCRYPTED_AND_DECRYPT_VERIFIED`;
- an upload without verification → `UPLOADED_UNVERIFIED`;
- a same-host drill → `SAME_HOST_RESTORE_ONLY`;
- a failed drill → FAILED;
- no audit file → NOT_EXPORTED.

## 3. Alerts

| Rule | Fires when | Delivery |
|---|---|---|
| `ops.backup.stale` (CRITICAL) | the last successful backup is older than 26 h or the last attempt failed | external |
| `ops.backup.status_unavailable` (WARNING) | the scheduler cannot read the status file | in-app only, because its absence is a configuration matter |

## 4. Current deployment reality (not changed in R3)

`twins-health-check.sh` exports only `backup.json` and `audit-verify.json` to the monitor directory, and that directory is mounted into the API only. Today, on staging:
- integrity, encryption, off-host and drill evidence read **NOT_EXPORTED**;
- the scheduler's backup rule reads **status_unavailable**.

That is the truthful state. Making the other files visible needs two changes:
1. the health-check script copies `backup-verify.json`, `offhost-backup.json`, `offhost-verify.json` and `offhost-drill.json`;
2. the scheduler gets the same read-only mount.

Both are listed in `R3_DEPLOYMENT_REQUIREMENTS.md`. Neither was applied: R3 does not modify staging configuration.
