/**
 * PHASE C security audit (docs/twins/audit/AUDIT_SECURITY.md) on REAL PostgreSQL under REAL roles built from infrastructure/staging (migration 0106):
 *  - SE-29: the platform tables event_blackout_windows, agent_definitions, news_sources, strategy_playbooks and learning_versions are written only by a SYSTEM-class role (the worker / scheduler role
 *    built from app-role.sql + system-role.sql, or the owner) or by a transaction bound to an ACTIVE ADMIN (the blackout calendar: the PLATFORM OWNER). The API role, unbound or bound as a trader,
 *    is refused; nothing else changes for the system role.
 *  - SE-08: the three platform-wide policy tables accept a version only from the platform owner bound to the transaction, under their own id (the API role is the real path).
 *  - SE-13: the API role holds none of the trader bot's doors; the trader-bot role holds them and cannot bind a session or name a user, or read a stored credential.
 * Every write is rolled back. Synthetic users only.
 */
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { requireTestDatabaseUrl } from "../targetConfig";
import { dbAs, dropRoles, roleFromScripts } from "../support/rolePools";
import { mintSessionToken } from "../support/boundSession";
import { checkApiRoleBoundary } from "../../../packages/audit-chain/src/index";

const sfx = randomBytes(3).toString("hex");
const R = { app: `phc_app_${sfx}`, sys: `phc_sys_${sfx}`, bot: `phc_bot_${sfx}` };
const U = { trader: randomUUID(), admin: randomUUID(), owner: randomUUID() };
let o: pg.Client;
const pools: Record<keyof typeof R, pg.Pool> = {} as never;

/** Runs `fn` as `role` in one transaction that is always rolled back; `token` binds the session's user first (the API path). Returns the SQLSTATE of a refusal, or "ok". */
async function attempt(role: keyof typeof R, sql: string, o2: { token?: string; params?: unknown[] } = {}): Promise<string> {
  const c = await pools[role].connect();
  try {
    await c.query("begin");
    if (o2.token) await c.query("select twins_bind_session($1)", [o2.token]);
    await c.query(sql, o2.params ?? []);
    return "ok";
  } catch (e) { return String((e as { code?: string }).code ?? "error") + ":" + String((e as Error).message).slice(0, 80); } finally { await c.query("rollback").catch(() => undefined); c.release(); }
}
const WRITES: Record<string, string> = {
  news_sources: "insert into news_sources (id, name, tier) values (gen_random_uuid(), 'phc-sec-' || gen_random_uuid(), 'C')",
  strategy_playbooks: "insert into strategy_playbooks (id, source_kind, name) values (gen_random_uuid(), 'INDEPENDENT', 'phc-sec probe')",
  learning_versions: "insert into learning_versions (id, kind, subject_id, version, state) values (gen_random_uuid(), 'PLAYBOOK', gen_random_uuid(), 1, 'PROPOSED')",
  agent_definitions: "insert into agent_definitions (agent_id, agent_version, contract_version, contract, contract_sha256, created_by) values ('phc-sec-probe', '1.0.0', 'agent-contract-v1', '{}'::jsonb, md5(random()::text) || md5(random()::text), 'service:phc-sec-test')",
  event_blackout_windows: "insert into event_blackout_windows (entry_type, market, scope, severity, starts_at, ends_at, reason_code, idempotency_key, created_by) values ('WINDOW', 'NSE', 'MARKET', 'WARNING', '1961-01-01', '1961-01-02', 'phc_sec_probe', 'phc-sec:' || gen_random_uuid(), 'operator:phc-sec')",
};
const tokens: Record<keyof typeof U, string> = {} as never;

beforeAll(async () => {
  o = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await o.connect();
  await roleFromScripts(o, R.app, ["app"]);
  await roleFromScripts(o, R.sys, ["app", "system"]);
  await roleFromScripts(o, R.bot, ["app", "traderBot"]);
  await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)");
  for (const [k, role] of [["trader", "TRADER"], ["admin", "ADMIN"], ["owner", "ADMIN"]] as const) await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', $3, true)", [U[k], `phc-sec-${k}-${U[k]}@example.invalid`, role]);
  await o.query("insert into platform_super_admins (user_id, granted_by) values ($1, 'phaseCSecurityGuards.test')", [U.owner]);
  await o.query("commit");
  for (const k of Object.keys(U) as Array<keyof typeof U>) tokens[k] = await mintSessionToken(o, U[k]);
  for (const k of Object.keys(R) as Array<keyof typeof R>) pools[k] = dbAs(R[k]).pool;
}, 120_000);
afterAll(async () => { for (const p of Object.values(pools)) await p.end().catch(() => undefined); await dropRoles(o, Object.values(R)); await o.end(); });

describe("SE-29: platform tables need a system-class role or a bound administrator (0106)", () => {
  it("the API role, unbound or bound as a trader, writes none of them", async () => {
    for (const [t, s] of Object.entries(WRITES)) {
      expect(await attempt("app", s), `${t} unbound`).toMatch(/^42501:only (an active administrator|the platform owner)/);
      expect(await attempt("app", s, { token: tokens.trader }), `${t} as a trader`).toMatch(/^42501:only (an active administrator|the platform owner)/);
    }
  });
  it("bound as an ACTIVE ADMIN the API role writes the four registries, not the blackout calendar; the platform owner writes it too", async () => {
    for (const [t, s] of Object.entries(WRITES)) { const r = await attempt("app", s, { token: tokens.admin }); if (t === "event_blackout_windows") expect(r, t).toMatch(/^42501:only the platform owner/); else expect(r, t).toBe("ok"); }
    for (const [t, s] of Object.entries(WRITES)) expect(await attempt("app", s, { token: tokens.owner }), t).toBe("ok");
  });
  it("the system role (worker / scheduler) keeps writing them unbound, as its ingestion and agent engine do; the trader-bot role does not", async () => {
    for (const [t, s] of Object.entries(WRITES)) expect(await attempt("sys", s), t).toBe("ok");
    for (const [t, s] of Object.entries(WRITES)) expect(await attempt("bot", s), t).toMatch(/^42501:/);
  });
  it("an update is held to the same rule (the registries the API role may UPDATE)", async () => {
    for (const t of ["news_sources", "strategy_playbooks", "learning_versions"]) {
      // a row made by the owner, then an update as the unbound API role, in one rolled-back transaction
      await o.query("begin");
      try {
        const id = (await o.query(`${WRITES[t]} returning id`)).rows[0].id as string;
        await o.query(`set local role ${R.app}`);
        await expect(o.query(`update ${t} set created_at = created_at where id = $1`, [id]), t).rejects.toThrow(/only an active administrator/);
      } finally { await o.query("rollback"); }
    }
  });
});

describe("SE-08: platform-wide policy versions come only from the bound platform owner (0106)", () => {
  const ins: Record<string, string> = {
    emergency_position_policies: "insert into emergency_position_policies (version, policy_version, kill_switch, daily_loss_halt, drawdown_halt, approved_by, note) values ((select coalesce(max(version), 0) + 1 from emergency_position_policies), 'emergency-position-policy-v1', 'LEAVE_PROTECTION', 'LEAVE_PROTECTION', 'LEAVE_PROTECTION', $1, 'phase C guard probe')",
    management_policies: "insert into management_policies (version, policy_version, on_review_pass, lock_r, on_review_fail, on_invalidation, min_minutes_left, approved_by, note) values ((select coalesce(max(version), 0) + 1 from management_policies), 'management-policy-v1', 'NONE', null, 'HOLD_UNDER_RULES', 'ALERT_ONLY', null, $1, 'phase C guard probe')",
    distribution_auto_release_policies: "insert into distribution_auto_release_policies (version, enabled, min_strength, approved_by, note) values ((select coalesce(max(version), 0) + 1 from distribution_auto_release_policies), false, 85, $1, 'phase C guard probe')",
  };
  it("unbound, as a trader or a plain administrator, or naming another approver: refused; the bound platform owner under their own id: accepted", async () => {
    for (const [t, s] of Object.entries(ins)) {
      expect(await attempt("app", s, { params: [U.owner] }), `${t} unbound`).toMatch(/^42501:only the platform owner/);
      expect(await attempt("app", s, { params: [U.trader], token: tokens.trader }), `${t} trader`).toMatch(/^42501:only the platform owner/);
      expect(await attempt("app", s, { params: [U.admin], token: tokens.admin }), `${t} plain admin`).toMatch(/^42501:only the platform owner/);
      expect(await attempt("app", s, { params: [U.admin], token: tokens.owner }), `${t} owner naming another`).toMatch(/^42501:approved_by must be the platform owner/);
      expect(await attempt("app", s, { params: [U.owner], token: tokens.owner }), `${t} owner`).toBe("ok");
      expect(await attempt("sys", s, { params: [U.owner] }), `${t} system role unbound`).toMatch(/^42501:only the platform owner/); // no system-role exemption for these
    }
  });
});

describe("SE-13: the trader bot's doors belong to the trader-bot role only (0106)", () => {
  const DOORS = ["select twins_bind_telegram_link(1, 1)", "select * from twins_telegram_active_link_identities()", "select * from twins_trader_bot_credential()", "select * from twins_telegram_link_for_chat(1, 1)", "select * from twins_telegram_link_redeem(repeat('0', 64), 1, 1, null)"];
  it("the API role and the system role cannot execute any of them (permission denied)", async () => {
    for (const s of DOORS) { expect(await attempt("app", s), s).toMatch(/^42501:permission denied/); expect(await attempt("sys", s), s).toMatch(/^42501:permission denied/); }
  });
  it("the trader-bot role holds them, and cannot bind a session, name a user, read stored credentials or reach another sealed credential", async () => {
    expect(await attempt("bot", "select * from twins_telegram_active_link_identities()")).toBe("ok");
    expect(await attempt("bot", "select * from twins_trader_bot_credential()")).toBe("ok");
    expect(await attempt("bot", "select twins_bind_telegram_link(1, 1)")).toMatch(/^42501:twins_bind_telegram_link: not linked/); // executable, binds nobody for an unlinked pair
    expect(await attempt("bot", "select twins_bind_session($1)", { params: [tokens.trader] })).toMatch(/^42501:permission denied/);
    expect(await attempt("bot", "select twins_bind_system_user($1::uuid)", { params: [U.trader] })).toMatch(/^42501:permission denied/);
    expect(await attempt("bot", "select count(*) from integration_credentials")).toMatch(/^42501:permission denied/);
    expect(await attempt("bot", "select * from twins_ai_gateway()")).toMatch(/^42501:permission denied/);
    expect(await attempt("bot", "select * from twins_telegram_webhook_lookup(repeat('0', 32))")).toMatch(/^42501:permission denied/);
  });
  it("the start-up boundary checker agrees: api_runtime holds no bot door; trader_bot holds exactly its boundary", async () => {
    const asPool = (k: keyof typeof R) => ({ query: (t: string, p?: unknown[]) => pools[k].query(t, p) });
    expect(await checkApiRoleBoundary(asPool("app"), "api_runtime")).toEqual([]);
    expect(await checkApiRoleBoundary(asPool("bot"), "trader_bot")).toEqual([]);
    expect(await checkApiRoleBoundary(asPool("app"), "trader_bot")).toEqual(expect.arrayContaining(["cannot_execute:twins_bind_telegram_link", "can_execute:twins_bind_session"]));
    expect(await checkApiRoleBoundary(asPool("bot"), "api_runtime")).toEqual(expect.arrayContaining(["can_execute:twins_bind_telegram_link"]));
  });
});
