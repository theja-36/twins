/** The migration runner retries ONLY a deadlock (40P01), a bounded number of times, and says so; anything else is thrown unchanged. The real deadlock is reproduced in tests/integration/database/migrateDeadlockRetry.test.ts. */
import { describe, expect, it } from "vitest";
import { MIGRATION_RETRY_CODES, migrateWithRetry } from "../../../packages/database/src/migrateRetry";

const err = (code: string, nested = false): Error => (nested ? Object.assign(new Error("Failed query"), { cause: { code } }) : Object.assign(new Error("db"), { code }));
const run = (failures: Error[]) => { let n = 0; const fn = async (): Promise<void> => { const e = failures[n++]; if (e) throw e; }; return { fn, calls: () => n }; };
const db = {} as never, cfg = { migrationsFolder: "unused" };

describe("migrateWithRetry", () => {
  it("retries a deadlock (also when drizzle wraps it as the cause), reports each retry, and succeeds", async () => {
    const r = run([err("40P01", true), err("40P01")]), seen: Array<[number, string]> = [];
    expect(await migrateWithRetry(db, cfg, { migrateFn: r.fn, delayMs: () => 0, onRetry: (a, c) => seen.push([a, c]) })).toEqual({ attempts: 3 });
    expect(r.calls()).toBe(3); expect(seen).toEqual([[1, "40P01"], [2, "40P01"]]);
  });
  it("gives up after the last attempt with the deadlock itself; never retries any other error", async () => {
    const r = run([err("40P01"), err("40P01"), err("40P01")]);
    await expect(migrateWithRetry(db, cfg, { migrateFn: r.fn, delayMs: () => 0 })).rejects.toMatchObject({ code: "40P01" }); expect(r.calls()).toBe(3);
    for (const code of ["P0001", "42P07", "23505", "57014", "40001"]) { const x = run([err(code)]); await expect(migrateWithRetry(db, cfg, { migrateFn: x.fn, delayMs: () => 0 })).rejects.toMatchObject({ code }); expect(x.calls(), code).toBe(1); }
    const plain = run([new Error("no code")]); await expect(migrateWithRetry(db, cfg, { migrateFn: plain.fn })).rejects.toThrow("no code"); expect(plain.calls()).toBe(1);
    expect([...MIGRATION_RETRY_CODES]).toEqual(["40P01"]);
  });
  it("the number of attempts is bounded (1 to 5)", async () => {
    const many = run(Array.from({ length: 9 }, () => err("40P01")));
    await expect(migrateWithRetry(db, cfg, { migrateFn: many.fn, attempts: 50, delayMs: () => 0 })).rejects.toMatchObject({ code: "40P01" }); expect(many.calls()).toBe(5);
    const once = run([err("40P01")]); await expect(migrateWithRetry(db, cfg, { migrateFn: once.fn, attempts: 0, delayMs: () => 0 })).rejects.toMatchObject({ code: "40P01" }); expect(once.calls()).toBe(1);
  });
});
