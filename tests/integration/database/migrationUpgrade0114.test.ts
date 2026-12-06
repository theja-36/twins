/**
 * OWNER DECISION 5 Dec 2026, UPGRADE PATH for migration 0114 (auto-release default 75), on REAL PostgreSQL with the REAL drizzle migrator. Two scratch databases are built up to 0113:
 *   A. an instance where the platform owner saved the step 42 rule (version 1: enabled, 85) and one candidate was released under it (an integer strength);
 *   B. an instance with no rule row at all.
 * Upgraded to 0114:
 *   A. version 1 is byte-identical (never edited); a NEW version 2 is appended (enabled, 75, approved_by = the owner who approved version 1, a note naming the decision) with an audit_events row
 *      'auto_release_rule.approved' (source migration_0114); the owner guard is back ON (an unbound insert is refused); the old release reads back as OWNER_POLICY, strength 85.00;
 *      a two-decimal strength (75.5) and a PLATFORM_DEFAULT release without a version can now be stored; an OWNER_POLICY release without a version cannot;
 *   B. no rule row is created (the code's platform default applies).
 * SYNTHETIC people and candidates.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../../../packages/database/src/index";
import { migrateWithRetry } from "../../../packages/database/src/migrateRetry";
import { URL_ } from "../support/tradingPipeline";

const DRIZZLE = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../../packages/database/drizzle");
/** a copy of the migrations folder whose journal stops before `tag` (exclusive) */
const upTo = (tag: string): string => {
  const dir = mkdtempSync(join(tmpdir(), "twins-mig114-")); cpSync(DRIZZLE, dir, { recursive: true });
  const j = JSON.parse(readFileSync(join(dir, "meta/_journal.json"), "utf8")) as { entries: Array<{ tag: string }> };
  j.entries = j.entries.filter((e) => e.tag < tag); writeFileSync(join(dir, "meta/_journal.json"), JSON.stringify(j)); return dir;
};
let admin: pg.Client;
const made: Array<{ name: string; client: pg.Client }> = [], dirs: string[] = [];
async function scratch(): Promise<{ client: pg.Client; migrate: (dir: string) => Promise<void> }> {
  const name = `twins_m114_${randomBytes(4).toString("hex")}`, u = new URL(URL_); u.pathname = `/${name}`;
  await admin.query(`create database ${name}`);
  const migrate = async (dir: string) => { const db = createDb(u.toString()); await migrateWithRetry(db, { migrationsFolder: dir }); await (db as unknown as { $client: { end: () => Promise<void> } }).$client.end(); };
  const client = new pg.Client({ connectionString: u.toString() }); await client.connect(); made.push({ name, client }); return { client, migrate };
}
beforeAll(async () => { admin = new pg.Client({ connectionString: URL_ }); await admin.connect(); dirs.push(upTo("0114"), upTo("0115")); });
afterAll(async () => {
  for (const m of made) { await m.client.end().catch(() => undefined); await admin.query(`drop database if exists ${m.name} with (force)`).catch(() => undefined); }
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  await admin.end();
});

describe("migration 0114 upgrade", () => {
  it("A: an owner rule at 85 gets a NEW version at 75 (version 1 untouched, audited, guard back on); the release table takes two decimals and the platform default", async () => {
    const [before, after] = dirs as [string, string], { client: c, migrate } = await scratch();
    await migrate(before);
    expect((await c.query("select count(*)::int n from drizzle.__drizzle_migrations")).rows[0].n).toBe(114);
    const owner = randomUUID(), cand = randomUUID();
    await c.query("begin"); await c.query("select set_config('twins.privilege_door', 'open', true)");
    await c.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', 'ADMIN', true)", [owner, `m114-${owner}@example.invalid`]);
    await c.query("insert into platform_super_admins (user_id, granted_by) values ($1, 'm114-test')", [owner]); await c.query("commit");
    await c.query("begin"); await c.query("select public.twins_bind_system_user($1)", [owner]);
    await c.query("insert into distribution_auto_release_policies (version, enabled, min_strength, approved_by, note) values (1, true, 85, $1, 'release at 85 and above (step 42)')", [owner]); await c.query("commit");
    const v1 = (await c.query("select to_jsonb(p) j from distribution_auto_release_policies p where version = 1")).rows[0].j;
    await c.query("begin"); await c.query("set local session_replication_role = replica"); // a released candidate of the step 42 era (bulk load: its scan and research rows are not needed here)
    await c.query("insert into opportunity_candidates (id, scan_id, source, underlying, exchange, side, entry_kind, stop_loss, targets, data_source, correlation_id, created_at, expires_at, state) values ($1, gen_random_uuid(), 'INDEPENDENT', 'ACME', 'NSE', 'BUY', 'at', 98, '[104]'::jsonb, 'LIVE', $2, now(), now() + interval '1 day', 'READY_FOR_DECISION')", [cand, randomUUID()]);
    await c.query("commit");
    await c.query("insert into candidate_auto_releases (candidate_id, policy_version, strength, min_strength, confidence_model) values ($1, 1, 85, 85, 'confidence-strength-v1')", [cand]);

    await migrate(after);
    expect((await c.query("select count(*)::int n from drizzle.__drizzle_migrations")).rows[0].n).toBe(115);
    expect((await c.query("select to_jsonb(p) j from distribution_auto_release_policies p where version = 1")).rows[0].j).toEqual(v1); // never edited
    const v2 = (await c.query("select id, version, enabled, min_strength, approved_by, note from distribution_auto_release_policies where version = 2")).rows[0];
    expect(v2).toMatchObject({ version: 2, enabled: true, min_strength: 75, approved_by: owner, note: expect.stringMatching(/^Owner decision 5 Dec 2026: signals scoring 75 or more/) });
    expect((await c.query("select count(*)::int n from distribution_auto_release_policies")).rows[0].n).toBe(2);
    expect((await c.query("select actor_type, actor_id, metadata from audit_events where event_type = 'auto_release_rule.approved' and entity_id = $1", [v2.id])).rows).toEqual([{ actor_type: "system", actor_id: "migration:0114",
      metadata: { version: 2, previousVersion: 1, enabled: true, minStrength: 75, previousEnabled: true, previousMinStrength: 85, source: "migration_0114_owner_decision_2026_12_05", attributedTo: owner } }]);
    expect((await c.query("select tgenabled from pg_trigger where tgname = 'distribution_auto_release_policies_owner_guard'")).rows).toEqual([{ tgenabled: "A" }]); // ENABLE ALWAYS again
    await expect(c.query("insert into distribution_auto_release_policies (version, enabled, min_strength, approved_by, note) values (3, true, 50, $1, 'an unbound direct insert')", [owner])).rejects.toThrow(/only the platform owner/);
    expect((await c.query("select rule_source, policy_version, strength::text s from candidate_auto_releases where candidate_id = $1", [cand])).rows).toEqual([{ rule_source: "OWNER_POLICY", policy_version: 1, s: "85.00" }]);

    // the new shape: two decimals; the platform default has no version; an owner release must name one (the owner connection is a system-class role for the platform-table guard)
    const c2 = randomUUID(), c3 = randomUUID();
    await c.query("begin"); await c.query("set local session_replication_role = replica");
    for (const id of [c2, c3]) await c.query("insert into opportunity_candidates (id, scan_id, source, underlying, exchange, side, entry_kind, stop_loss, targets, data_source, correlation_id, created_at, expires_at, state) values ($1, gen_random_uuid(), 'INDEPENDENT', 'ACME', 'NSE', 'BUY', 'at', 98, '[104]'::jsonb, 'LIVE', $2, now(), now() + interval '1 day', 'READY_FOR_DECISION')", [id, randomUUID()]);
    await c.query("commit");
    await c.query("insert into candidate_auto_releases (candidate_id, rule_source, policy_version, strength, min_strength, confidence_model) values ($1, 'PLATFORM_DEFAULT', null, 75.5, 75, 'confidence-strength-v1')", [c2]);
    expect((await c.query("select strength::text s from candidate_auto_releases where candidate_id = $1", [c2])).rows[0].s).toBe("75.50");
    await expect(c.query("insert into candidate_auto_releases (candidate_id, rule_source, policy_version, strength, min_strength, confidence_model) values ($1, 'OWNER_POLICY', null, 80, 75, 'confidence-strength-v1')", [c3])).rejects.toThrow(/rule_version_check/);
    await expect(c.query("insert into candidate_auto_releases (candidate_id, rule_source, policy_version, strength, min_strength, confidence_model) values ($1, 'PLATFORM_DEFAULT', null, 74.9, 75, 'confidence-strength-v1')", [c3])).rejects.toThrow(/min_check/); // below the threshold is never a release
    await expect(c.query("insert into candidate_release_screenings (candidate_id, outcome, strength, min_strength, rule_source, confidence_model, reason) values ($1, 'HELD_BELOW_THRESHOLD', 75, 75, 'PLATFORM_DEFAULT', 'confidence-strength-v1', 'not below')", [c3])).rejects.toThrow(/below_check/);
  }, 300_000);

  it("B: with no rule row the migration creates none (the platform default applies in code)", async () => {
    const [before, after] = dirs as [string, string], { client: c, migrate } = await scratch();
    await migrate(before); await migrate(after);
    expect((await c.query("select count(*)::int n from distribution_auto_release_policies")).rows[0].n).toBe(0);
    expect((await c.query("select count(*)::int n from audit_events where event_type = 'auto_release_rule.approved'")).rows[0].n).toBe(0);
  }, 300_000);
});
