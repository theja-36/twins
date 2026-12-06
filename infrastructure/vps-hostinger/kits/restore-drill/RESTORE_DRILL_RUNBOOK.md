# Restore drill runbook (prepared, not run)

Closes, once run and recorded: D-15 (restore drill not evidenced), D-16 (no restore-drill timer), the drill half of SA-10, and the evidence step of OD-05 (key escrow). Financial risk policy impact: NO CHANGE.

## What it proves

That the newest nightly backup `/opt/twins/state/backups/local/twins-vps-<UTC>.dump.age` (made by `backup-vps.sh`, encrypted to the public age recipient `TWINS_BACKUP_AGE_RECIPIENT`) can be:

1. checked against its `.sha256`;
2. decrypted with the age identity **the owner holds off the server**;
3. restored into a throwaway `postgres:16-alpine` container on its own internal Docker network (no published port, nothing shared with the live stack);
4. checked: migration level against the release journal, row counts of `users`, `audit_events`, `telegram_messages`, `integration_instances`, `ops_schedule_runs`, `paper_orders`, and the audit-chain verifier (`scripts/ops/verify-audit-chain.ts`, from the release's `twins-app` image) on the restored copy.

The result goes to `/opt/twins/state/monitor/restore-drill.json` (`ok`, `ts`, `epoch`, `last_ok_epoch`, `failed_step`, counts). The container, network and decrypted dump are always removed.

The off-host copy has its own drill (`scripts/ops/offhost-backup.ts drill`, `infrastructure/staging/twins-offhost-drill.*`) for a recovery host. This kit covers the local copy and can run on the VPS.

## Before the drill

- [ ] The owner approves the drill (it starts one extra container of about 768 MiB for a few minutes).
- [ ] At least 3 GiB free on the VPS (`df -h /var/tmp /var/lib/docker`).
- [ ] `age` is installed on the host (`age --version`), and `postgres:16-alpine` is present or may be pulled.
- [ ] The release image `twins-app:<TWINS_IMAGE_TAG>` exists (`docker image ls twins-app`).
- [ ] The owner copies the age identity to a tmpfs path for the run, mode 0400:
  `install -d -m 0700 /run/twins-drill && install -m 0400 /dev/stdin /run/twins-drill/age-identity.txt` (paste, then Ctrl-D). The identity never goes into `/opt/twins`.

## Run

```
sudo bash /opt/twins/current/infrastructure/vps-hostinger/kits/restore-drill/restore-drill.sh --dry-run
sudo bash /opt/twins/current/infrastructure/vps-hostinger/kits/restore-drill/restore-drill.sh --identity /run/twins-drill/age-identity.txt
sudo cat /opt/twins/state/monitor/restore-drill.json
sudo rm -f /run/twins-drill/age-identity.txt
```

Exit codes: 0 passed, 1 a step failed (`failed_step` names it: `checksum`, `decrypt`, `scratch_start`, `restore`, `migrations`, `row_counts`, `audit_verify`), 2 usage or configuration.

## Reading a failure

| failed_step | Meaning | Action |
|---|---|---|
| checksum | The file changed after the backup, or the `.sha256` is missing | Use the previous file (`--file`), investigate the disk |
| decrypt | The identity does not match the recipient | **Escrow problem (OD-05):** run `scripts/ops/backup-key-check.sh` and fix before anything else |
| restore | `pg_restore` refused (the stderr tail is in the console) | Keep the evidence, do not delete backups, escalate |
| migrations | The backup is newer than the release journal | Run the drill from the newest release directory (`--release-dir`) |
| audit_verify | The audit chain of the restored copy does not verify | Compare with the live verifier's last result; treat as an integrity incident |

## Monthly timer (after the first manual pass)

`twins-restore-drill.service` + `twins-restore-drill.timer` (3rd of the month, 22:30 UTC = 04:00 IST). The service reads the identity from `/run/twins-drill/age-identity.txt`, so it only passes on a month where the owner placed the identity; otherwise it fails at `decrypt`/usage and the `OnFailure` alert says so. That is deliberate: the private key never lives on the server. The better long-term home is a recovery host with a copy of the backups (see the off-host drill).

Install: `install -m 0644 twins-restore-drill.service twins-restore-drill.timer /etc/systemd/system/ && systemctl daemon-reload && systemctl enable --now twins-restore-drill.timer`.
Remove: `systemctl disable --now twins-restore-drill.timer && rm /etc/systemd/system/twins-restore-drill.*`.

## Not tested here

The script was checked with `bash -n`, `--dry-run`, and its failure paths (checksum mismatch, wrong identity, identity readable by others) on a Mac, without Docker. The restore and audit-verify steps need Docker and a real backup, so they are first exercised in the owner-approved drill.
