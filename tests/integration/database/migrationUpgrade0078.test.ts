/**
 * D50 UPGRADE PATH for migration 0078 (TWINS internal AI budget management), on REAL PostgreSQL with the REAL drizzle migrator. A scratch database is built from the repository's migrations up
 * to 0077 and populated like an instance that already used the D49 gateway: a platform owner and a second administrator, the owner's OpenRouter connection (sealed credential), an approved
 * model, an enabled route, a budget policy the owner already changed once (version 2), finished task runs (one from an agent, one legacy run without one) with settled and released
 * reservations and a usage row. It is then upgraded:
 *   - every pre-existing row of the AI ledger keeps every pre-existing column byte-identical (only the new nullable columns appear); users and integration rows are unchanged; the committed
 *     spend is unchanged; the only audit rows added are the DDL audit trigger's ddl.* records;
 *   - the policy keeps its version and every value the owner set; the new thresholds default to 70 / 90 / 100 %, not paused, no override; the D49 provider-side columns are gone;
 *   - the budget history starts with the current version; the thirteen agents exist, enabled and without a separate cap;
 *   - the new doors are SECURITY DEFINER and owned by the least-privilege door roles; the Stage 10.6 reservation door keeps owner and grants but now always answers DENIED;
 *   - under the runtime role on the upgraded data: an agent's run reserves; a run without an agent is refused (AGENT_UNKNOWN); a direct reservation insert, a direct history insert and a second
 *     administrator's policy or agent change are refused;
 *   - the chain ends at the repository head.
 * SYNTHETIC people, keys and amounts.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { migrateWithRetry } from "../../../packages/database/src/migrateRetry";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../../../packages/database/src/index";
import { describeMigrationMismatch, loadExpectedMigrations } from "../migrationState";
import { URL_ } from "../support/tradingPipeline";

const DRIZZLE = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../../packages/database/drizzle");
const sfx = randomBytes(3).toString("hex"), APP = `twins_app_m78_${sfx}`;
let admin: pg.Client, before: string, name: string, url: string, c: pg.Client;
const P = { owner: randomUUID(), admin2: randomUUID() }, I = randomUUID(), RUNS = { a: randomUUID(), b: randomUUID() }, OR = `deepseek/deepseek-test-${sfx}`;
const NEW_COLS: Record<string, string[]> = { ai_usage_records: ["cached_tokens", "provider_request_id", "agent"], ai_budget_reservations: ["agent"], ai_task_runs: [], ai_task_routes: [], ai_models: [] };
const KEYCOL: Record<string, string> = { ai_task_runs: "id", ai_usage_records: "id", ai_budget_reservations: "run_id", ai_task_routes: "task", ai_models: "provider || model_id", users: "id", integration_instances: "id", integration_credentials: "id" };
const digest = async (t: string, drop: string[] = []) => (await c.query(`select count(*)::int n, md5(coalesce(string_agg((to_jsonb(x) - $1::text[])::text, '|' order by ${KEYCOL[t]}), '')) h from "${t}" x`, [drop])).rows[0];
const committed = async () => (await c.query("select coalesce(sum(public.twins_ai_committed(r)), 0)::text s from ai_budget_reservations r")).rows[0].s as string;
const LEGACY = "twins_ai_reserve(uuid,numeric,numeric,numeric,numeric,numeric)";
const legacyAcl = async () => (await c.query("select pg_get_userbyid(p.proowner) owner, p.prosecdef, coalesce(p.proacl::text, '') acl from pg_proc p where p.oid = $1::regprocedure", [LEGACY])).rows;

beforeAll(async () => {
  admin = new pg.Client({ connectionString: URL_ }); await admin.connect();
  before = mkdtempSync(join(tmpdir(), "twins-mig78-")); cpSync(DRIZZLE, before, { recursive: true });
  const j = JSON.parse(readFileSync(join(before, "meta/_journal.json"), "utf8")) as { entries: Array<{ tag: string }> };
  j.entries = j.entries.filter((e) => e.tag < "0078"); writeFileSync(join(before, "meta/_journal.json"), JSON.stringify(j));
  name = `twins_m78_${randomBytes(4).toString("hex")}`; const u = new URL(URL_); u.pathname = `/${name}`; url = u.toString();
  await admin.query(`create database ${name}`);
  const db = createDb(url); await migrateWithRetry(db, { migrationsFolder: before }); await (db as unknown as { $client: { end: () => Promise<void> } }).$client.end();
  c = new pg.Client({ connectionString: url }); await c.connect();
  expect((await c.query("select count(*)::int n from drizzle.__drizzle_migrations")).rows[0].n).toBe(78);
  await admin.query(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${APP}') then create role ${APP} nologin; end if; end $$`);
  await c.query(readFileSync("infrastructure/staging/app-role.sql", "utf8").replaceAll(':"app_role"', `"${APP}"`).replaceAll(":'app_role'", `'${APP}'`));
  await c.query("begin"); await c.query("select set_config('twins.privilege_door', 'open', true)");
  await c.query("insert into users (id, email, password_hash, display_name, role, is_active) values ($1, $2, 'x', 'Owner', 'ADMIN', true), ($3, $4, 'x', 'Second', 'ADMIN', true)", [P.owner, `m78-o-${sfx}@example.invalid`, P.admin2, `m78-a-${sfx}@example.invalid`]);
  await c.query("insert into platform_super_admins (user_id, granted_by) values ($1, 'migration-test')", [P.owner]); await c.query("commit");
  await c.query("insert into integration_instances (id, user_id, provider_id, name, config, config_state, auth_state, connectivity_state, admin_state, last_test_ok) values ($1, $2, 'openrouter', 'OpenRouter', '{\"label\":\"x\"}', 'CONFIGURED', 'AUTHENTICATED', 'CONNECTED', 'ENABLED', true)", [I, P.owner]);
  await c.query("insert into integration_credentials (user_id, instance_id, version, envelope, key_id, secret_ref, idempotency_key) values ($1, $2, 1, $3, 'k1', $4, 'idem-m78-0001')", [P.owner, I, `v1.${randomBytes(48).toString("base64url")}`, `secretref:integration/${I}/v1`]);
  await c.query("insert into ai_models (provider, model_id, display_name, input_price_per_mtok, output_price_per_mtok, price_source, price_verified_at) values ('openrouter', $1, 'DS', 0.2, 0.8, 'PROVIDER_API', now())", [OR]);
  // the owner approves, routes and changes the policy once (version 2), as on a D49 instance
  await c.query("begin"); await c.query("select public.twins_bind_system_user($1)", [P.owner]);
  await c.query("update ai_models set approval = 'APPROVED' where model_id = $1", [OR]); await c.query("update ai_task_routes set enabled = true, primary_provider = 'openrouter', primary_model = $1 where task = 'SENTIMENT'", [OR]);
  await c.query("update ai_budget_policy set daily_target_usd = 0.25 where id = 1"); await c.query("commit");
  await c.query("insert into ai_task_runs (id, user_id, task, idempotency_key, input_sha256, input_chars, status, provider, model, cost_class, actual_cost_usd, agent) values ($1, $2, 'SENTIMENT', $3, $4, 10, 'SUCCEEDED', 'openrouter', $5, 'ACTUAL', 0.0002, 'sentiment'), ($6, $2, 'SENTIMENT', $7, $4, 10, 'BLOCKED', null, null, null, null, null)",
    [RUNS.a, P.owner, `m78-run-a-${sfx}`, "a".repeat(64), OR, RUNS.b, `m78-run-b-${sfx}`]);
  await c.query("insert into ai_budget_reservations (run_id, user_id, reserved_usd, state, actual_usd, settled_at, task) values ($1, $2, 0.004, 'SETTLED', 0.0002, now(), 'SENTIMENT'), ($3, $2, 0.004, 'RELEASED', null, now(), 'SENTIMENT')", [RUNS.a, P.owner, RUNS.b]);
  await c.query("insert into ai_usage_records (id, user_id, occurred_at, task, provider, model, prompt_id, prompt_version, prompt_sha256, input_tokens, output_tokens, cost_usd, latency_ms, attempt, outcome, request_id, gateway_version, cost_class, provider_cost_usd, run_id, route_role, failure_class) values ($1, $2, now(), 'SENTIMENT', 'openrouter', $3, 'sentiment', '1.1.0', $4, 100, 20, 0.0002, 900, 1, 'OK', $5, 'openrouter-router-v1', 'ACTUAL', 0.0002, $6, 'PRIMARY', 'NONE')",
    [randomUUID(), P.owner, OR, "b".repeat(64), RUNS.a, RUNS.a]);
}, 180_000);
afterAll(async () => {
  await c?.end().catch(() => undefined);
  if (name) await admin.query(`drop database if exists ${name} with (force)`).catch(() => undefined);
  await admin.query(`drop role if exists ${APP}`).catch(() => undefined);
  await admin.end(); if (before) rmSync(before, { recursive: true, force: true });
});

describe("upgrade 0077 -> 0078 (real migrator, a populated scratch database)", () => {
  it("keeps every AI ledger row, the spend and the owner's policy values; adds thresholds, pause, override, history, agent budgets and the reconciliation ledger; the new doors and refusals work on the upgraded data", async () => {
    const tables = Object.keys(NEW_COLS), pre: Record<string, unknown> = {};
    for (const t of tables) pre[t] = await digest(t); for (const t of ["users", "integration_instances", "integration_credentials"]) pre[t] = await digest(t);
    const auditIds = (await c.query("select id from audit_events")).rows.map((r) => r.id as string), preSpend = await committed(), preLegacy = await legacyAcl();
    const prePolicy = (await c.query("select version, monthly_total_usd::text t, weekly_target_usd::text w, daily_target_usd::text d, default_request_usd::text r, complex_request_usd::text x, max_input_tokens i, max_output_tokens o, max_concurrent n, data_collection_deny dd, zero_data_retention z, updated_by from ai_budget_policy")).rows[0];
    expect(prePolicy.version).toBe(2);
    const t0 = Date.now(), db = createDb(url);
    try { await migrateWithRetry(db, { migrationsFolder: DRIZZLE }); } finally { await (db as unknown as { $client: { end: () => Promise<void> } }).$client.end(); }
    const ms = Date.now() - t0;
    for (const t of tables) expect(await digest(t, NEW_COLS[t]), `${t}: every existing row, every existing column`).toEqual(pre[t]);
    for (const t of ["users", "integration_instances", "integration_credentials"]) expect(await digest(t), t).toEqual(pre[t]);
    expect(await committed(), "the committed spend is unchanged").toBe(preSpend);
    expect((await c.query("select event_type from audit_events where not (id = any($1::uuid[]))", [auditIds])).rows.map((r) => r.event_type as string).filter((e) => !e.startsWith("ddl.") && e !== "security.baseline_updated" /* 0081 (later in the chain): the audited reviewed-baseline row */ && e !== "security.privileged_change" /* 0087 (later in the chain): changing the audit trail's own security is recorded as privileged by the 0081 watch, as designed */)).toEqual([]);
    // the policy: same version and values; the D50 defaults; the D49 provider-side columns are gone
    expect((await c.query("select version, monthly_total_usd::text t, weekly_target_usd::text w, daily_target_usd::text d, default_request_usd::text r, complex_request_usd::text x, max_input_tokens i, max_output_tokens o, max_concurrent n, data_collection_deny dd, zero_data_retention z, updated_by from ai_budget_policy")).rows[0]).toEqual(prePolicy);
    expect((await c.query("select warn_pct, critical_pct, hard_limit_pct, reset_period, currency, paused, paused_at, override_usd, override_month from ai_budget_policy")).rows).toEqual([{ warn_pct: 70, critical_pct: 90, hard_limit_pct: 100, reset_period: "CALENDAR_MONTH", currency: "USD", paused: false, paused_at: null, override_usd: null, override_month: null }]);
    expect((await c.query("select column_name from information_schema.columns where table_name = 'ai_budget_policy' and column_name in ('monthly_inference_usd', 'fee_reserve_usd', 'provider_key_limit_usd')")).rows).toEqual([]);
    expect((await c.query("select version, snapshot->>'daily_target_usd' d, snapshot->>'warn_pct' w, snapshot ? 'monthly_inference_usd' old from ai_budget_policy_history")).rows).toEqual([{ version: 2, d: "0.2500", w: "70", old: false }]);
    expect((await c.query("select count(*)::int n, bool_and(enabled) e, count(monthly_budget_usd)::int caps from ai_agent_budgets")).rows[0]).toEqual({ n: 13, e: true, caps: 0 });
    expect((await c.query("select count(*)::int n from ai_cost_reconciliations")).rows[0].n).toBe(0);
    // the doors: SECURITY DEFINER, owned by the least-privilege door roles; the Stage 10.6 reservation door keeps owner and grants
    const owners = (await c.query("select p.oid::regprocedure::text fn, pg_get_userbyid(p.proowner) owner, p.prosecdef from pg_proc p where p.proname in ('twins_ai_agent_budget_spend', 'twins_ai_monthly_history', 'twins_ai_reconcile_candidates', 'twins_ai_reconcile_actual', 'twins_ai_usage_analytics', 'twins_ai_recent_requests', 'twins_ai_reserve_policy') order by 1")).rows;
    expect(owners).toEqual([
      { fn: "twins_ai_agent_budget_spend()", owner: "twins_budget_door", prosecdef: true }, { fn: "twins_ai_monthly_history(integer)", owner: "twins_budget_door", prosecdef: true },
      { fn: "twins_ai_recent_requests(integer,boolean)", owner: "twins_usage_reader", prosecdef: true }, { fn: "twins_ai_reconcile_actual(uuid,text,numeric,integer)", owner: "twins_budget_door", prosecdef: true },
      { fn: "twins_ai_reconcile_candidates(integer)", owner: "twins_budget_door", prosecdef: true }, { fn: "twins_ai_reserve_policy(uuid,numeric,numeric)", owner: "twins_budget_door", prosecdef: true },
      { fn: "twins_ai_usage_analytics(timestamp with time zone,timestamp with time zone,text,text)", owner: "twins_usage_reader", prosecdef: true }]);
    expect(await legacyAcl(), "the retired Stage 10.6 door keeps owner and grants").toEqual(preLegacy);
    // on the upgraded data, under the runtime role (role scripts re-applied after migrating, as the launcher's `up` does)
    await c.query(readFileSync("infrastructure/staging/app-role.sql", "utf8").replaceAll(':"app_role"', `"${APP}"`).replaceAll(":'app_role'", `'${APP}'`));
    // the runtime role has no INSERT on reservations at all (least privilege); grant it HERE, in the scratch database only, to prove the door-only trigger refuses independently (defence in depth)
    expect(await c.query("select has_table_privilege($1, 'ai_budget_reservations', 'INSERT') p", [APP]).then((r) => r.rows[0].p)).toBe(false);
    await c.query(`grant insert on ai_budget_reservations to ${APP}`);
    const asRole = async <T,>(userId: string, fn: () => Promise<T>): Promise<T> => { await c.query("begin"); try { await c.query("select public.twins_bind_system_user($1)", [userId]); await c.query(`set local role ${APP}`); return await fn(); } finally { await c.query("rollback"); } };
    const msg = async (q: string, v: unknown[] = []) => { try { await c.query("savepoint s"); await c.query(q, v); await c.query("release savepoint s"); return "accepted"; } catch (e) { await c.query("rollback to savepoint s"); return (e as Error).message; } };
    const newRun = async (agent: string | null) => { const r = randomUUID(); await c.query("insert into ai_task_runs (id, user_id, task, idempotency_key, input_sha256, input_chars, agent) values ($1, $2, 'SENTIMENT', $3, $4, 3, $5)", [r, P.owner, `m78-new-${randomBytes(4).toString("hex")}`, "c".repeat(64), agent]); return r; };
    const got = await asRole(P.owner, async () => {
      const withAgent = await newRun("sentiment"), without = await newRun(null);
      const reserve = async (r: string) => (await c.query("select twins_ai_reserve_policy($1, 0.001, 0.001) r", [r])).rows[0].r as string;
      return { agent: await reserve(withAgent), none: await reserve(without), legacy: (await c.query("select twins_ai_reserve($1, 0.001, 1, 1, 1, 1) r", [without])).rows[0].r as string,
        direct: await msg("insert into ai_budget_reservations (run_id, user_id, reserved_usd, task, agent) values ($1, $2, 0, 'SENTIMENT', 'sentiment')", [without, P.owner]),
        history: await msg("insert into ai_budget_policy_history (version, snapshot) values (99, '{}')"),
        analytics: (await c.query("select agent, requests::int n from twins_ai_usage_analytics(now() - interval '1 day', now() + interval '1 minute', null, null)")).rows };
    });
    expect(got.agent).toBe("RESERVED"); expect(got.none).toBe("AGENT_UNKNOWN"); expect(got.legacy).toBe("DENIED");
    expect(got.direct).toMatch(/written only through the AI budget door/); expect(got.history).toMatch(/written only by a policy change/);
    expect(got.analytics).toEqual([{ agent: "unattributed", n: 1 }]); // the pre-0078 usage row has no agent: shown, never guessed
    const second = await asRole(P.admin2, async () => ({ policy: await msg("update ai_budget_policy set paused = true, paused_reason = 'test' where id = 1"), agent: await msg("update ai_agent_budgets set enabled = false where agent = 'sentiment'") }));
    expect(second.policy).toMatch(/only the platform owner changes the AI budget policy/); expect(second.agent).toMatch(/only the platform owner changes agent budgets/);
    const rec = (await c.query("select hash, created_at from drizzle.__drizzle_migrations order by created_at")).rows as Array<{ hash: string; created_at: string }>;
    expect(rec).toHaveLength(loadExpectedMigrations().length); expect(describeMigrationMismatch(loadExpectedMigrations(), rec)).toBeNull();
    expect(ms).toBeLessThan(30_000);
    process.stdout.write(`[d50] 0077 -> 0078 upgrade on a populated scratch database: ${ms} ms (migrator run incl. connect)\n`);
  });
});
