/**
 * G-19 (migration 0087, 26 Nov 2026 Phase 2): database-level tenant restrictions on the audit trail, tested under the REAL API role built from infrastructure/staging/app-role.sql
 * (NOSUPERUSER, NOBYPASSRLS) and bound exactly as the API binds (twins_bind_session with each person's own session token). SYNTHETIC users and events on a throwaway database.
 * Positive: the platform owner (an active administrator before 0105) reads every row; a trader reads the rows they acted in; the system (unbound) reads every row; a trader-bound write still chains to the TRUE head.
 * Negative: a trader reads no other person's row, not even by id; a deactivated administrator is a non-administrator; nobody updates or deletes a row.
 * Step 45 (migration 0105): finding 3 (D42): the platform owner reads every row; another administrator reads the rows they acted in and those by or about the traders they own, never another
 * administrator's trader's. Finding 9: a transaction bound through a person's own session appends only rows naming that person as actor; unbound and SYSTEM-role bindings are unchanged.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { requireTestDatabaseUrl } from "../targetConfig";
import { mintSessionToken } from "../support/boundSession";

const APP = "twins_app_audit";
let o: pg.Client, c: pg.Client;
const ids = { admin: randomUUID(), adminOff: randomUUID(), t1: randomUUID(), t2: randomUUID(), plain: randomUUID() };
const tok: Record<string, string> = {};
const ev: Record<string, string> = {};

async function asApi<R>(token: string | null, fn: () => Promise<R>): Promise<R> {
  await c.query("begin");
  try { await c.query(`set local session authorization ${APP}`); if (token) await c.query("select twins_bind_session($1)", [token]); return await fn(); } finally { await c.query("rollback"); }
}
const n = async (sql: string, args: unknown[] = []) => Number((await c.query(sql, args)).rows[0]?.n ?? 0);

beforeAll(async () => {
  o = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await o.connect();
  c = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await c.connect();
  await c.query(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${APP}') then create role ${APP} nologin; end if; end $$`);
  await c.query(readFileSync("infrastructure/staging/app-role.sql", "utf8").replaceAll(':"app_role"', `"${APP}"`).replaceAll(":'app_role'", `'${APP}'`));
  await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)");
  for (const [k, role, active] of [["admin", "ADMIN", true], ["adminOff", "ADMIN", false], ["plain", "ADMIN", true], ["t1", "TRADER", true], ["t2", "TRADER", true]] as const)
    await o.query("insert into users (id, email, password_hash, display_name, role, is_active) values ($1, $2, 'x', $3, $4, $5)", [ids[k], `audit-${k}-${ids[k]}@example.invalid`, `Audit ${k}`, role, active]);
  await o.query("insert into platform_super_admins (user_id, granted_by) values ($1, 'auditTenancy.test')", [ids.admin]); // step 45: "admin" is a platform owner; "plain" is another administrator
  await o.query("update users set owner_admin_id = $1 where id = $2", [ids.plain, ids.t1]); // t1 belongs to the plain administrator; t2 to nobody they manage
  await o.query("commit");
  for (const k of ["admin", "t1", "t2", "plain"] as const) tok[k] = await mintSessionToken(o, ids[k]);
  for (const k of ["admin", "t1", "t2", "plain"] as const) { const id = randomUUID(); ev[k] = id; await o.query("insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id) values ($1, 'test.audit_tenancy', 'user', $2, 'user', $3)", [id, ids[k], ids[k]]); }
});
afterAll(async () => { await c?.end(); await o?.end(); });

describe("G-19: audit trail tenancy under the real API role", () => {
  it("row-level security is enabled (not forced: the owner's chain trigger and doors see the whole chain); the chain trigger runs as its owner", async () => {
    expect((await o.query("select relrowsecurity, relforcerowsecurity from pg_class where relname = 'audit_events'")).rows[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: false });
    expect((await o.query("select prosecdef from pg_proc where proname = 'twins_audit_chain_before_insert'")).rows[0]).toEqual({ prosecdef: true });
    expect((await o.query("select rolbypassrls, rolsuper from pg_roles where rolname = $1", [APP])).rows[0]).toEqual({ rolbypassrls: false, rolsuper: false });
  });
  it("the migration recorded its own privileged changes (only the audit table and its chain trigger) and re-recorded the reviewed baseline, so the integrity check is clean", async () => {
    const changes = (await o.query("select metadata->'changes'->0->>'object' obj from audit_events where event_type = 'security.privileged_change' and metadata->>'statement' ~ '(audit_events|twins_audit_chain_before_insert)'")).rows.map((r) => r.obj as string);
    expect(new Set(changes)).toEqual(new Set(["public.twins_audit_chain_before_insert()", "public.audit_events", "audit_events_insert on public.audit_events", "audit_events_read on public.audit_events"]));
    expect((await o.query("select count(*)::int n from audit_events where event_type = 'security.baseline_updated' and metadata->>'reason' like 'migration 0087%'")).rows[0].n).toBe(1);
    expect((await o.query("select check_name, detail from twins_security_integrity() where not ok")).rows).toEqual([]);
    // the alerts the migration itself raised are resolved with a note naming it; none stays open after a clean deployment
    expect((await o.query("select count(*)::int n from ops_alerts where rule_id like 'security.%' and state = 'OPEN'")).rows[0].n).toBe(0);
    expect((await o.query("select count(*)::int n from ops_alerts where rule_id like 'security.%' and state = 'RESOLVED' and details->>'resolvedBy' like 'migration 0087%'")).rows[0].n).toBeGreaterThanOrEqual(1);
  });
  it("a trader reads only the rows they acted in: their own event, not another trader's, not the administrator's, not even by id", async () => {
    await asApi(tok["t1"]!, async () => {
      expect(await n("select count(*)::int n from audit_events where id = $1", [ev["t1"]])).toBe(1);
      expect(await n("select count(*)::int n from audit_events where id = any($1::uuid[])", [[ev["t2"], ev["admin"]]])).toBe(0);
      expect(await n("select count(*)::int n from audit_events where actor_id is distinct from $1", [ids.t1])).toBe(0);
    });
  });
  it("the platform owner reads every row; a deactivated administrator's session does not even bind", async () => {
    await asApi(tok["admin"]!, async () => { expect(await n("select count(*)::int n from audit_events where id = any($1::uuid[])", [[ev["t1"], ev["t2"], ev["admin"], ev["plain"]]])).toBe(4); });
    await expect(mintSessionToken(o, ids.adminOff).then((t) => asApi(t, async () => n("select count(*)::int n from audit_events")))).rejects.toThrow();
  });
  it("step 45 (D42): another administrator reads their own rows and those by or about their own trader, never another trader's or the platform owner's", async () => {
    await asApi(tok["plain"]!, async () => {
      expect(await n("select count(*)::int n from audit_events where id = any($1::uuid[])", [[ev["plain"], ev["t1"]]])).toBe(2);
      expect(await n("select count(*)::int n from audit_events where id = any($1::uuid[])", [[ev["t2"], ev["admin"]]])).toBe(0);
      expect(await n("select count(*)::int n from audit_events where actor_id = $1::text or (entity_type = 'user' and entity_id = $1::uuid)", [ids.t2])).toBe(0);
    });
  });
  it("step 45 (finding 9): a session-bound append must name the bound person as actor; unbound and SYSTEM-role bindings are unchanged; a refusal leaves the chain without a gap", async () => {
    await asApi(tok["t1"]!, async () => {
      await c.query("savepoint s");
      await expect(c.query("insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id) values ($1, 'test.audit_forged', 'user', $2, 'user', $3)", [randomUUID(), ids.t1, ids.t2])).rejects.toThrow(/row-level security/);
      await c.query("rollback to savepoint s");
      await expect(c.query("insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id) values ($1, 'test.audit_forged', 'user', $2, 'system', 'scheduler')", [randomUUID(), ids.t1])).rejects.toThrow(/row-level security/);
    });
    // unbound under the API role: a system row is accepted (rolled back by asApi)
    await asApi(null, async () => { await c.query("insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id) values ($1, 'test.audit_unbound', 'user', $2, 'system', 'scheduler')", [randomUUID(), ids.t1]); });
    // a SYSTEM-role binding (the worker acting for a user, the owner-run correction CLI) may still name another actor: the owner runs the system door; the policy is checked as the API role
    await c.query("begin");
    try {
      await c.query("select twins_bind_system_user($1)", [ids.t1]); await c.query(`set local session authorization ${APP}`);
      await c.query("insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id) values ($1, 'test.audit_system_bound', 'user', $2, 'user', 'operator')", [randomUUID(), ids.t1]);
    } finally { await c.query("rollback"); }
    const gaps = await o.query("select count(*)::int n from (select chain_index, lag(chain_index) over (order by chain_index) p from audit_events) x where p is not null and chain_index <> p + 1");
    expect(gaps.rows[0].n).toBe(0);
  });
  it("an unbound system transaction reads every row, as before (the worker's security monitor and alerts)", async () => {
    await asApi(null, async () => { expect(await n("select count(*)::int n from audit_events where id = any($1::uuid[])", [[ev["t1"], ev["t2"], ev["admin"]]])).toBe(3); });
  });
  it("a trader-bound append chains to the TRUE head of the chain (the trigger sees every row), and the chain still verifies", async () => {
    const head = (await o.query("select max(chain_index)::bigint m from audit_events")).rows[0].m as string;
    await c.query("begin"); await c.query(`set local session authorization ${APP}`); await c.query("select twins_bind_session($1)", [tok["t2"]]);
    await c.query("insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id) values ($1, 'test.audit_tenancy_append', 'user', $2, 'user', $3)", [randomUUID(), ids.t2, ids.t2]);
    await c.query("commit");
    const last = (await o.query("select chain_index, previous_hash from audit_events order by chain_index desc limit 1")).rows[0];
    const prev = (await o.query("select event_hash from audit_events where chain_index = $1", [head])).rows[0].event_hash;
    expect(String(last.chain_index)).toBe(String(BigInt(head) + 1n)); expect(last.previous_hash).toBe(prev);
    const gaps = await o.query("select count(*)::int n from (select chain_index, lag(chain_index) over (order by chain_index) p from audit_events) x where p is not null and chain_index <> p + 1");
    expect(gaps.rows[0].n).toBe(0);
  });
  it("nobody changes or deletes an audit row: not a trader, not an administrator", async () => {
    for (const who of ["t1", "admin"] as const) await asApi(tok[who]!, async () => {
      await c.query("savepoint s"); await expect(c.query("update audit_events set event_type = 'x.y' where id = $1", [ev[who]])).rejects.toThrow(); await c.query("rollback to savepoint s");
      await c.query("savepoint s"); await expect(c.query("delete from audit_events where id = $1", [ev[who]])).rejects.toThrow(); await c.query("rollback to savepoint s");
    });
  });
});
