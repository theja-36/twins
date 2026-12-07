/** Phase C (BE-26, BE-28): the local backup status file and the retention prune, on a scratch directory only. */
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main, planPrune, retentionFromEnv } from "../../../scripts/ops/local-persistent/backup-local";

const at = (iso: string) => new Date(iso);
const dumpName = (iso: string) => `twins-local-${iso.replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z")}.dump`;
const run = (argv: string[], env: Record<string, string | undefined> = {}, now = at("2026-12-02T10:00:00Z")) => { const out: string[] = [], err: string[] = []; const rc = main(argv, env, (l) => out.push(l), (l) => err.push(l), () => now); return { rc, out: out.join("\n"), err: err.join("\n") }; };

describe("backup status file (the format services/scheduler/src/opsAlerts.ts reads)", () => {
  it("writes ok/epoch/last_ok_epoch atomically with mode 0600; a failure keeps the last good time", () => {
    const dir = join(mkdtempSync(join(tmpdir(), "phc-infra-")), "status");
    expect(run(["status", "--dir", dir, "--ok", "--file", "twins-local-20261202T090000Z.dump", "--bytes", "2600000"], {}, at("2026-12-02T09:00:00Z")).rc).toBe(0);
    const first = JSON.parse(readFileSync(join(dir, "backup.json"), "utf8"));
    expect(first).toEqual({ ok: true, ts: "2026-12-02T09:00:00.000Z", epoch: 1796202000, last_ok_epoch: 1796202000, kind: "local", step: "done", file: "twins-local-20261202T090000Z.dump", bytes: 2600000 });
    expect(statSync(join(dir, "backup.json")).mode & 0o777).toBe(0o600);
    expect(run(["status", "--dir", dir, "--failed", "--step", "pg_dump"], {}, at("2026-12-03T09:00:00Z")).rc).toBe(0);
    expect(JSON.parse(readFileSync(join(dir, "backup.json"), "utf8"))).toMatchObject({ ok: false, step: "pg_dump", last_ok_epoch: 1796202000, epoch: 1796288400 });
    expect(readdirSync(dir)).toEqual(["backup.json"]); // no temporary file left
  });
  it("refuses an ambiguous call", () => {
    expect(run(["status", "--dir", "/nonexistent-x", "--ok", "--failed"]).rc).toBe(2);
    expect(run(["status"]).rc).toBe(2);
  });
});

describe("retention prune (local-backup-retention-v1)", () => {
  const names = ["2026-11-16T10:00:00Z", "2026-11-20T10:00:00Z", "2026-11-24T10:00:00Z", "2026-11-26T10:00:00Z", "2026-11-28T10:00:00Z", "2026-11-29T10:00:00Z", "2026-11-30T10:00:00Z", "2026-12-01T10:00:00Z", "2026-12-02T06:49:00Z"].map(dumpName);
  it("keeps EVERYTHING while TWINS_BACKUP_KEEP_DAYS is unset (the default)", () => {
    const p = planPrune(names, Date.parse("2026-12-02T10:00:00Z"), retentionFromEnv({}));
    expect(p.remove).toEqual([]); expect(p.keep).toHaveLength(9); expect(p.reason).toMatch(/not set/);
  });
  it("with a window, removes only dumps older than it and never the newest FLOOR dumps (by the time in the name)", () => {
    const p = planPrune([...names, "notes.txt", "twins-local-x.dump"], Date.parse("2026-12-02T10:00:00Z"), retentionFromEnv({ TWINS_BACKUP_KEEP_DAYS: "7", TWINS_BACKUP_KEEP_FLOOR: "3" }));
    expect(p.remove).toEqual([dumpName("2026-11-24T10:00:00Z"), dumpName("2026-11-20T10:00:00Z"), dumpName("2026-11-16T10:00:00Z")]);
    expect(p.keep[0]).toBe(dumpName("2026-12-02T06:49:00Z"));
    // a long outage: every dump is old, the floor still keeps the newest ones
    const late = planPrune(names, Date.parse("2027-06-01T00:00:00Z"), retentionFromEnv({ TWINS_BACKUP_KEEP_DAYS: "7" }));
    expect(late.keep).toHaveLength(7); expect(late.remove).toHaveLength(2);
  });
  it("rejects a window or floor below the conservative minimums", () => {
    expect(() => retentionFromEnv({ TWINS_BACKUP_KEEP_DAYS: "3" })).toThrow(/7 to 3650/);
    expect(() => retentionFromEnv({ TWINS_BACKUP_KEEP_DAYS: "07" })).toThrow();
    expect(() => retentionFromEnv({ TWINS_BACKUP_KEEP_FLOOR: "1" })).toThrow(/at least 3/);
    expect(run(["prune", "--dir", "/tmp"], { TWINS_BACKUP_KEEP_DAYS: "abc" }).rc).toBe(2);
  });
  it("is a DRY RUN by default; --apply removes the dump with its .sha256 and .keys.txt, and nothing else", () => {
    const dir = mkdtempSync(join(tmpdir(), "phc-infra-"));
    for (const n of names) for (const s of ["", ".sha256", ".keys.txt"]) writeFileSync(join(dir, n + s), "x");
    writeFileSync(join(dir, "unrelated.dump"), "keep me");
    const env = { TWINS_BACKUP_KEEP_DAYS: "7", TWINS_BACKUP_KEEP_FLOOR: "3" };
    const dry = run(["prune", "--dir", dir], env);
    expect(dry.rc).toBe(0); expect(dry.out).toMatch(/would remove .*20261116T100000Z\.dump/); expect(dry.out).toMatch(/DRY RUN/);
    expect(readdirSync(dir)).toHaveLength(28);
    const real = run(["prune", "--dir", dir, "--apply"], env);
    expect(real.rc).toBe(0); expect(real.out).toMatch(/removed 3 dump\(s\); kept 6/);
    expect(readdirSync(dir)).toHaveLength(28 - 9);
    expect(existsSync(join(dir, "unrelated.dump"))).toBe(true);
    expect(existsSync(join(dir, dumpName("2026-12-02T06:49:00Z")))).toBe(true);
  });
});
