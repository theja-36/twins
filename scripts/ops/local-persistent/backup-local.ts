/**
 * Phase C (BE-26, BE-28): the local backup's STATUS file and its RETENTION prune, for tools/local-persistent/twins-local.sh (`backup`, `backup-prune`, `backup-scheduled`).
 *
 *   backup-local status --dir <status dir> (--ok --file <name> --bytes <n> | --failed --step <step>)
 *       Writes <dir>/backup.json atomically (0600): { ok, ts, epoch, last_ok_epoch, kind: "local", step, file?, bytes? }. last_ok_epoch survives a failed run, so the scheduler's
 *       ops.backup.stale rule (services/scheduler/src/opsAlerts.ts reads exactly these keys) still knows when the last GOOD backup was taken, and ops.backup.status_unavailable resolves.
 *   backup-local prune --dir <backups dir> [--apply]
 *       Retention policy local-backup-retention-v1. CONSERVATIVE DEFAULT: keep everything. Only when the owner sets TWINS_BACKUP_KEEP_DAYS (a whole number from 7 to 3650) are dumps older
 *       than that many days candidates, and even then the newest TWINS_BACKUP_KEEP_FLOOR dumps (default 7, at least 3) are NEVER candidates, whatever their age. Without --apply it only
 *       LISTS what it would remove (dry run). With --apply it removes each candidate dump with its .sha256 and .keys.txt. The age is the time in the file NAME (when it was taken), never the
 *       file's modification time (a copy or a touch must not make an old dump look new, or a new one old).
 * Exit codes: 0 done (or nothing to do), 1 a file could not be written or removed, 2 usage or configuration error. Nothing here reads a credential or the database.
 */
import { chmodSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const LOCAL_RETENTION_POLICY = "local-backup-retention-v1";
export const DUMP_RE = /^twins-([a-z0-9]+)-(\d{8}T\d{6}Z)\.dump$/;
const takenAt = (stamp: string): number => Date.parse(`${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T${stamp.slice(9, 11)}:${stamp.slice(11, 13)}:${stamp.slice(13, 15)}Z`);

export interface RetentionConfig { keepDays: number | null; floor: number }
export function retentionFromEnv(env: Record<string, string | undefined>): RetentionConfig {
  const rawDays = env["TWINS_BACKUP_KEEP_DAYS"]?.trim(), rawFloor = env["TWINS_BACKUP_KEEP_FLOOR"]?.trim();
  let keepDays: number | null = null;
  if (rawDays) {
    if (!/^[1-9][0-9]{0,3}$/.test(rawDays) || Number(rawDays) < 7 || Number(rawDays) > 3650) throw new Error("TWINS_BACKUP_KEEP_DAYS must be a whole number from 7 to 3650 (unset = keep everything)");
    keepDays = Number(rawDays);
  }
  let floor = 7;
  if (rawFloor) {
    if (!/^[1-9][0-9]{0,3}$/.test(rawFloor) || Number(rawFloor) < 3) throw new Error("TWINS_BACKUP_KEEP_FLOOR must be a whole number of at least 3");
    floor = Number(rawFloor);
  }
  return { keepDays, floor };
}

export interface PrunePlan { policy: string; keepDays: number | null; dumps: number; keep: string[]; remove: string[]; reason: string }
/** Pure: which dumps to remove. Never the newest `floor` dumps; nothing at all while keepDays is unset. Files not named like a dump are ignored (never removed). */
export function planPrune(files: string[], now: number, cfg: RetentionConfig): PrunePlan {
  const dumps = files.map((f) => ({ f, m: DUMP_RE.exec(f) })).filter((x): x is { f: string; m: RegExpExecArray } => x.m !== null)
    .map((x) => ({ f: x.f, at: takenAt(x.m[2]!) })).filter((x) => Number.isFinite(x.at)).sort((a, b) => b.at - a.at || (a.f < b.f ? 1 : -1));
  if (cfg.keepDays === null) return { policy: LOCAL_RETENTION_POLICY, keepDays: null, dumps: dumps.length, keep: dumps.map((d) => d.f), remove: [], reason: "TWINS_BACKUP_KEEP_DAYS is not set: every backup is kept" };
  const cutoff = now - cfg.keepDays * 86_400_000, keep: string[] = [], remove: string[] = [];
  dumps.forEach((d, i) => { if (i < cfg.floor || d.at >= cutoff) keep.push(d.f); else remove.push(d.f); });
  return { policy: LOCAL_RETENTION_POLICY, keepDays: cfg.keepDays, dumps: dumps.length, keep, remove, reason: `older than ${cfg.keepDays} days, never the newest ${cfg.floor}` };
}

export interface BackupStatus { ok: boolean; ts: string; epoch: number; last_ok_epoch: number | null; kind: "local"; step: string; file?: string; bytes?: number }
export function writeBackupStatus(dir: string, s: { ok: boolean; step: string; file?: string; bytes?: number }, now: Date = new Date()): BackupStatus {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, "backup.json"), epoch = Math.floor(now.getTime() / 1000);
  let previousOk: number | null = null;
  try { const prev = JSON.parse(readFileSync(path, "utf8")) as { last_ok_epoch?: unknown; ok?: unknown; epoch?: unknown }; previousOk = typeof prev.last_ok_epoch === "number" ? prev.last_ok_epoch : prev.ok === true && typeof prev.epoch === "number" ? prev.epoch : null; } catch { /* first run */ }
  const record: BackupStatus = { ok: s.ok, ts: now.toISOString(), epoch, last_ok_epoch: s.ok ? epoch : previousOk, kind: "local", step: s.step.replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 60), ...(s.file ? { file: s.file.replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 120) } : {}), ...(typeof s.bytes === "number" ? { bytes: s.bytes } : {}) };
  const tmp = join(dir, `.backup.json.${process.pid}.tmp`);
  writeFileSync(tmp, `${JSON.stringify(record)}\n`, { mode: 0o600 }); chmodSync(tmp, 0o600); renameSync(tmp, path);
  return record;
}

function arg(argv: string[], name: string): string | undefined { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; }

export function main(argv: string[], env: Record<string, string | undefined>, out: (l: string) => void, err: (l: string) => void, now: () => Date = () => new Date()): number {
  const [cmd] = argv, dir = arg(argv, "--dir");
  if (!dir) { err("usage: backup-local status --dir <status dir> (--ok --file <name> --bytes <n> | --failed --step <step>) | prune --dir <backups dir> [--apply]"); return 2; }
  if (cmd === "status") {
    const ok = argv.includes("--ok"), failed = argv.includes("--failed");
    if (ok === failed) { err("status needs exactly one of --ok or --failed"); return 2; }
    const bytes = arg(argv, "--bytes");
    try {
      const r = writeBackupStatus(dir, { ok, step: arg(argv, "--step") ?? (ok ? "done" : "unknown"), ...(arg(argv, "--file") ? { file: arg(argv, "--file")! } : {}), ...(bytes && /^[0-9]{1,15}$/.test(bytes) ? { bytes: Number(bytes) } : {}) }, now());
      out(`backup status written: ok=${r.ok} step=${r.step} (${join(dir, "backup.json")})`); return 0;
    } catch (e) { err(`could not write the backup status: ${e instanceof Error ? e.name : "error"}`); return 1; }
  }
  if (cmd === "prune") {
    let cfg: RetentionConfig;
    try { cfg = retentionFromEnv(env); } catch (e) { err(e instanceof Error ? e.message : String(e)); return 2; }
    let files: string[];
    try { files = readdirSync(dir); } catch { err(`cannot read the backups directory ${dir}`); return 1; }
    const plan = planPrune(files, now().getTime(), cfg), apply = argv.includes("--apply");
    out(`retention ${plan.policy}: ${plan.dumps} dump(s); ${plan.reason}`);
    if (plan.remove.length === 0) { out("nothing to remove"); return 0; }
    let rc = 0;
    for (const f of plan.remove) {
      const parts = [f, `${f}.sha256`, `${f}.keys.txt`];
      if (!apply) { out(`  would remove ${f} (${(() => { try { return statSync(join(dir, f)).size; } catch { return "?"; } })()} bytes) with its .sha256 and .keys.txt`); continue; }
      for (const p of parts) { try { rmSync(join(dir, p), { force: true }); } catch { err(`  could not remove ${p}`); rc = 1; } }
      out(`  removed ${f}`);
    }
    out(apply ? `removed ${plan.remove.length} dump(s); kept ${plan.keep.length}` : `DRY RUN: nothing was removed. To remove these, run: backup-prune --apply (TWINS_BACKUP_KEEP_DAYS=${plan.keepDays})`);
    return rc;
  }
  err(`unknown command ${JSON.stringify(String(cmd).slice(0, 20))}`); return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main(process.argv.slice(2), process.env, (l) => console.log(l), (l) => console.error(l)));
}
