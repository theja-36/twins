/**
 * 27 Nov 2026, against REAL PostgreSQL with the REAL drizzle migrator: the deadlock that aborted `migrationUpgrade0058` in a full-suite run, reproduced on purpose, and the runner's answer.
 * A scratch database gets a two-step migration folder:
 *   - migration 1 creates a table;
 *   - migration 2 GRANTs on it (rewriting its catalog row, without a table lock), waits two seconds, then ALTERs it (an exclusive lock).
 * While migration 2's transaction waits, a second session ANALYZEs the table (what autovacuum does on its own schedule). The ANALYZE holds its lock and waits for the transaction; the
 * ALTER waits for the ANALYZE. PostgreSQL aborts the migration (40P01); its whole transaction rolls back and nothing of migration 2 is applied.
 * migrateWithRetry then runs it again, cleanly. Plain drizzle `migrate` on the same set-up fails.
 */
import { randomBytes } from "node:crypto";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../../../packages/database/src/index";
import { migrateWithRetry } from "../../../packages/database/src/migrateRetry";
import { requireTestDatabaseUrl } from "../targetConfig";

const BASE = requireTestDatabaseUrl();
const admin = new pg.Client({ connectionString: BASE });
const made: string[] = [], dirs: string[] = [];
beforeAll(async () => { await admin.connect(); });
afterAll(async () => { for (const n of made) await admin.query(`drop database if exists ${n} with (force)`).catch(() => undefined); await admin.end(); for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const M1 = 'CREATE TABLE "dl_t" ("id" integer PRIMARY KEY, "v" text);\n--> statement-breakpoint\nINSERT INTO "dl_t" SELECT g, \'x\' FROM generate_series(1, 2000) g;';
const M2 = 'GRANT SELECT ON "dl_t" TO PUBLIC;\n--> statement-breakpoint\nSELECT pg_sleep(2);\n--> statement-breakpoint\nALTER TABLE "dl_t" ENABLE ROW LEVEL SECURITY;';
function folder(entries: Array<[string, string]>): string {
  const d = mkdtempSync(join(tmpdir(), "twins-dl-")); dirs.push(d); mkdirSync(join(d, "meta"));
  entries.forEach(([tag, sql]) => writeFileSync(join(d, `${tag}.sql`), sql));
  writeFileSync(join(d, "meta/_journal.json"), JSON.stringify({ version: "7", dialect: "postgresql", entries: entries.map(([tag], i) => ({ idx: i, version: "7", when: 1_700_000_000_000 + i, tag, breakpoints: true })) }));
  return d;
}
async function scratch(): Promise<{ url: string; db: ReturnType<typeof createDb>; end: () => Promise<void> }> {
  const name = `twins_dl_${randomBytes(4).toString("hex")}`, u = new URL(BASE); u.pathname = `/${name}`;
  await admin.query(`create database ${name}`); made.push(name);
  const db = createDb(u.toString());
  await migrateWithRetry(db, { migrationsFolder: folder([["0000_dl_table", M1]]) });
  return { url: u.toString(), db, end: async () => { await (db as unknown as { $client?: { end: () => Promise<void> } }).$client?.end?.().catch(() => undefined); } };
}
/** ANALYZE the table 700 ms after the migration starts, from a second session, as autovacuum would. */
async function analyzeDuring(url: string): Promise<void> {
  await new Promise((r) => setTimeout(r, 700));
  const c = new pg.Client({ connectionString: url }); await c.connect();
  try { await c.query("analyze dl_t"); } finally { await c.end(); }
}

describe("a migration deadlocked by a concurrent ANALYZE", () => {
  it("plain drizzle migrate fails with 40P01 and applies nothing of the migration", async () => {
    const s = await scratch();
    try {
      const both = folder([["0000_dl_table", M1], ["0001_dl_grant_alter", M2]]);
      const [res] = await Promise.allSettled([migrate(s.db, { migrationsFolder: both }), analyzeDuring(s.url)]);
      expect(res.status).toBe("rejected");
      expect(((res as PromiseRejectedResult).reason as { cause?: { code?: string } }).cause?.code ?? ((res as PromiseRejectedResult).reason as { code?: string }).code).toBe("40P01");
      const c = new pg.Client({ connectionString: s.url }); await c.connect();
      try {
        expect((await c.query("select relrowsecurity rls from pg_class where relname = 'dl_t'")).rows).toEqual([{ rls: false }]); // rolled back whole
        expect((await c.query("select count(*)::int n from drizzle.__drizzle_migrations")).rows).toEqual([{ n: 1 }]);
      } finally { await c.end(); }
    } finally { await s.end(); }
  }, 60_000);
  it("migrateWithRetry reports the deadlock, runs the migration again and completes it exactly once", async () => {
    const s = await scratch();
    try {
      const both = folder([["0000_dl_table", M1], ["0001_dl_grant_alter", M2]]), seen: Array<[number, string]> = [];
      const [res] = await Promise.allSettled([migrateWithRetry(s.db, { migrationsFolder: both }, { delayMs: () => 200, onRetry: (a, code) => seen.push([a, code]) }), analyzeDuring(s.url)]);
      expect(res).toEqual({ status: "fulfilled", value: { attempts: 2 } });
      expect(seen).toEqual([[1, "40P01"]]);
      const c = new pg.Client({ connectionString: s.url }); await c.connect();
      try {
        expect((await c.query("select relrowsecurity rls from pg_class where relname = 'dl_t'")).rows).toEqual([{ rls: true }]);
        expect((await c.query("select count(*)::int n from drizzle.__drizzle_migrations")).rows).toEqual([{ n: 2 }]);
        expect((await c.query("select count(*)::int n from dl_t")).rows).toEqual([{ n: 2000 }]);
      } finally { await c.end(); }
    } finally { await s.end(); }
  }, 60_000);
});
