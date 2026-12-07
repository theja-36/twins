import { describe, expect, it } from "vitest";
import { checkMigrationPlan, checkMigrationResult, readMigrationsFolder, type JournalEntry } from "../../../packages/database/src/migrateGuard";

const j = (...whens: number[]): JournalEntry[] => whens.map((when, idx) => ({ idx, when, tag: `000${idx}_m` }));
const files = (n: number) => Array.from({ length: n }, (_, i) => `000${i}_m.sql`);
const hashOf = (tag: string) => `h-${tag}`;
const applied = (journal: JournalEntry[], n: number) => journal.slice(0, n).map((e) => ({ hash: hashOf(e.tag), createdAt: e.when }));

describe("migration guard (Phase C, BE finding 5 / AR-12): a silent skip is refused", () => {
  it("accepts a clean journal with pending entries newer than the newest applied one", () => {
    const journal = j(100, 200, 300);
    const v = checkMigrationPlan({ journal, files: files(3), applied: applied(journal, 1), hashOf });
    expect(v).toMatchObject({ ok: true, problems: [], pending: ["0001_m", "0002_m"] });
  });
  it("refuses a pending entry whose 'when' is not greater than the newest applied created_at (drizzle would skip it)", () => {
    const journal = j(100, 200, 300);
    const rows = [{ hash: hashOf("0000_m"), createdAt: 100 }, { hash: hashOf("0001_m"), createdAt: 500 }]; // the database applied a future-dated entry earlier
    const v = checkMigrationPlan({ journal, files: files(3), applied: rows, hashOf });
    expect(v.ok).toBe(false);
    expect(v.problems.join("\n")).toMatch(/0002_m: 'when' 300 is not greater than the newest applied migration's created_at \(500\).*SKIP/);
  });
  it("refuses a journal whose 'when' values are not strictly increasing, or whose idx values are not 0..n-1", () => {
    expect(checkMigrationPlan({ journal: j(100, 100, 300), files: files(3), applied: [], hashOf }).problems.join()).toMatch(/0001_m: 'when' 100 is not greater/);
    expect(checkMigrationPlan({ journal: j(100, 50), files: files(2), applied: [], hashOf }).ok).toBe(false);
    const bad = j(100, 200); bad[1]!.idx = 5;
    expect(checkMigrationPlan({ journal: bad, files: files(2), applied: [], hashOf }).problems.join()).toMatch(/idx 5, expected 1/);
  });
  it("refuses when the journal and the files disagree, in either direction", () => {
    expect(checkMigrationPlan({ journal: j(1, 2, 3), files: files(2), applied: [], hashOf }).problems.join()).toMatch(/0002_m has no file/);
    expect(checkMigrationPlan({ journal: j(1, 2), files: [...files(2), "0099_stray.sql"], applied: [], hashOf }).problems.join()).toMatch(/0099_stray.sql has no journal entry/);
  });
  it("refuses a database that is ahead of the code", () => {
    const journal = j(1, 2);
    const v = checkMigrationPlan({ journal, files: files(2), applied: [...applied(journal, 2), { hash: "x", createdAt: 3 }], hashOf });
    expect(v.problems.join()).toMatch(/records 3 applied migrations but this code's journal holds 2/);
  });
  it("only WARNS when an applied file was edited afterwards", () => {
    const journal = j(1, 2);
    const v = checkMigrationPlan({ journal, files: files(2), applied: [{ hash: "different", createdAt: 1 }], hashOf });
    expect(v.ok).toBe(true);
    expect(v.warnings.join()).toMatch(/0000_m: the recorded hash differs/);
  });
  it("after the run: exactly one row per journal entry and the newest is the last journal file", () => {
    const journal = j(1, 2, 3);
    expect(checkMigrationResult(journal, applied(journal, 3), hashOf).ok).toBe(true);
    expect(checkMigrationResult(journal, applied(journal, 2), hashOf).problems.join()).toMatch(/2 migrations are recorded but the journal holds 3: a migration was skipped/);
  });
  it("the repository's own journal and files pass, both on a fresh database and fully applied", () => {
    const folder = readMigrationsFolder(new URL("../../../packages/database/drizzle", import.meta.url).pathname);
    expect(folder.journal.length).toBe(folder.files.length);
    expect(checkMigrationPlan({ ...folder, applied: [] })).toMatchObject({ ok: true, problems: [] });
    const all = folder.journal.map((e) => ({ hash: folder.hashOf(e.tag), createdAt: e.when }));
    expect(checkMigrationPlan({ ...folder, applied: all })).toMatchObject({ ok: true, problems: [], warnings: [], pending: [] });
    expect(checkMigrationResult(folder.journal, all, folder.hashOf).ok).toBe(true);
  });
});
