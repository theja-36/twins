/**
 * D49 UPGRADE PATH for migration 0077 (OpenRouter central AI gateway), on REAL PostgreSQL with the REAL drizzle migrator. A scratch database is built from the repository's migrations up to 0076
 * and populated like an instance that already used the Stage 10.6 AI ledger: a platform owner and a second administrator, an OpenRouter connection of the owner (sealed credential), catalogue
 * rows of three providers (one approved OpenRouter model, one approved OpenAI model), an enabled route, finished task runs with settled and released reservations and usage rows.
 * It is then upgraded:
 *   - every pre-existing row of the AI ledger keeps every pre-existing column byte-identical (only the new nullable / defaulted columns appear), users and integration rows are unchanged,
 *     and the committed spend is unchanged; the only audit rows added are the DDL audit trigger's ddl.* records;
 *   - the six new task categories exist DISABLED and without models; the directive's policy and allowances are seeded; the existing route keeps its models and stays enabled;
 *   - the Stage 10.6 doors keep their owners and grants; the new door role is NOLOGIN, NOBYPASSRLS, without members;
 *   - the gateway door finds the owner's connection on the upgraded data, the policy reservation works on it, and a second administrator still cannot change the policy;
 *   - the chain ends at 0077 (D50's 0078 is proven separately by migrationUpgrade0078.test.ts).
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
const sfx = randomBytes(3).toString("hex"), APP = `twins_app_m77_${sfx}`;
let admin: pg.Client, before: string, upto: string, name: string, url: string, c: pg.Client;
const P = { owner: randomUUID(), admin2: randomUUID() }, I = randomUUID(), RUNS = { a: randomUUID(), b: randomUUID() }, OR = `deepseek/deepseek-test-${sfx}`, OA = `gpt-test-${sfx}`;
const NEW_COLS: Record<string, string[]> = { ai_task_runs: ["agent", "route_role", "parent_run_id", "quality", "upstream_provider"], ai_usage_records: ["failure_class", "route_role", "actual_model", "upstream_provider"], ai_budget_reservations: ["task"], ai_task_routes: ["escalation_provider", "escalation_model", "monthly_budget_usd", "complex", "max_input_tokens", "quality_min"], ai_models: [] };
const KEYCOL: Record<string, string> = { ai_task_runs: "id", ai_usage_records: "id", ai_budget_reservations: "run_id", ai_task_routes: "task", ai_models: "provider || model_id", users: "id", integration_instances: "id", integration_credentials: "id" };
const digest = async (t: string, drop: string[] = []) => (await c.query(`select count(*)::int n, md5(coalesce(string_agg((to_jsonb(x) - $1::text[])::text, '|' order by ${KEYCOL[t]}), '')) h from "${t}" x`, [drop])).rows[0];
const doors = ["twins_ai_reserve(uuid,numeric,numeric,numeric,numeric,numeric)", "twins_ai_settle(uuid,numeric,numeric,numeric,boolean)", "twins_ai_budget_usage()", "twins_ai_platform_breakdown()"];
const acl = async () => (await c.query("select p.oid::regprocedure::text fn, pg_get_userbyid(p.proowner) owner, p.prosecdef, coalesce(p.proacl::text, '') acl from pg_proc p where p.oid = any($1::regprocedure[]) order by 1", [doors])).rows;
const committed = async () => (await c.query("select coalesce(sum(public.twins_ai_committed(r)), 0)::text s from ai_budget_reservations r")).rows[0].s as string;

beforeAll(async () => {
  admin = new pg.Client({ connectionString: URL_ }); await admin.connect();
  before = mkdtempSync(join(tmpdir(), "twins-mig77-")); cpSync(DRIZZLE, before, { recursive: true });
  const j = JSON.parse(readFileSync(join(before, "meta/_journal.json"), "utf8")) as { entries: Array<{ tag: string }> };
  j.entries = j.entries.filter((e) => e.tag < "0077"); writeFileSync(join(before, "meta/_journal.json"), JSON.stringify(j));
  upto = mkdtempSync(join(tmpdir(), "twins-mig77to-")); cpSync(DRIZZLE, upto, { recursive: true }); // the chain up to and including 0077 (D50's 0078 is proven by migrationUpgrade0078.test.ts)
  const j2 = JSON.parse(readFileSync(join(upto, "meta/_journal.json"), "utf8")) as { entries: Array<{ tag: string }> };
  j2.entries = j2.entries.filter((e) => e.tag < "0078"); writeFileSync(join(upto, "meta/_journal.json"), JSON.stringify(j2));
  name = `twins_m77_${randomBytes(4).toString("hex")}`; const u = new URL(URL_); u.pathname = `/${name}`; url = u.toString();
  await admin.query(`create database ${name}`);
  const db = createDb(url); await migrateWithRetry(db, { migrationsFolder: before }); await (db as unknown as { $client: { end: () => Promise<void> } }).$client.end();
  c = new pg.Client({ connectionString: url }); await c.connect();
  expect((await c.query("select count(*)::int n from drizzle.__drizzle_migrations")).rows[0].n).toBe(77);
  await admin.query(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${APP}') then create role ${APP} nologin; end if; end $$`);
  await c.query(readFileSync("infrastructure/staging/app-role.sql", "utf8").replaceAll(':"app_role"', `"${APP}"`).replaceAll(":'app_role'", `'${APP}'`)); // the grants the live instance has
  await c.query("begin"); await c.query("select set_config('twins.privilege_door', 'open', true)");
  await c.query("insert into users (id, email, password_hash, display_name, role, is_active) values ($1, $2, 'x', 'Owner', 'ADMIN', true), ($3, $4, 'x', 'Second', 'ADMIN', true)", [P.owner, `m77-o-${sfx}@example.invalid`, P.admin2, `m77-a-${sfx}@example.invalid`]);
  await c.query("insert into platform_super_admins (user_id, granted_by) values ($1, 'migration-test')", [P.owner]); await c.query("commit");
  // the owner's OpenRouter connection with a sealed credential (synthetic envelope), switched on
  await c.query("insert into integration_instances (id, user_id, provider_id, name, config, config_state, auth_state, connectivity_state, admin_state, last_test_ok) values ($1, $2, 'openrouter', 'OpenRouter', '{\"label\":\"x\"}', 'CONFIGURED', 'AUTHENTICATED', 'CONNECTED', 'ENABLED', true)", [I, P.owner]);
  await c.query("insert into integration_credentials (user_id, instance_id, version, envelope, key_id, secret_ref, idempotency_key) values ($1, $2, 1, $3, 'k1', $4, 'idem-m77-0001')", [P.owner, I, `v1.${randomBytes(48).toString("base64url")}`, `secretref:integration/${I}/v1`]);
  // the Stage 10.6 ledger as it was used: catalogue rows, an approval, a route, finished runs, reservations and usage
  await c.query("insert into ai_models (provider, model_id, display_name, input_price_per_mtok, output_price_per_mtok, price_source, price_verified_at) values ('openrouter', $1, 'DS', 0.2, 0.8, 'PROVIDER_API', now()), ('openai', $2, 'GPT', null, null, null, null), ('anthropic', $3, 'C', null, null, null, null)", [OR, OA, `claude-test-${sfx}`]);
  await c.query("begin"); await c.query("select public.twins_bind_system_user($1)", [P.owner]);
  await c.query("update ai_models set approval = 'APPROVED' where model_id = any($1)", [[OR, OA]]); await c.query("update ai_task_routes set enabled = true, primary_provider = 'openrouter', primary_model = $1 where task = 'SENTIMENT'", [OR]); await c.query("commit");
  for (const [id, k] of [[RUNS.a, "m77-run-a-0001"], [RUNS.b, "m77-run-b-0001"]] as const) await c.query("insert into ai_task_runs (id, user_id, task, idempotency_key, input_sha256, input_chars, status, provider, model, cost_class, actual_cost_usd) values ($1, $2, 'SENTIMENT', $3, $4, 10, 'SUCCEEDED', 'openrouter', $5, 'ACTUAL', 0.0002)", [id, P.owner, k, "a".repeat(64), OR]);
  await c.query("insert into ai_budget_reservations (run_id, user_id, reserved_usd, state, actual_usd, settled_at) values ($1, $2, 0.004, 'SETTLED', 0.0002, now()), ($3, $2, 0.004, 'RELEASED', null, now())", [RUNS.a, P.owner, RUNS.b]);
  await c.query("insert into ai_usage_records (id, user_id, occurred_at, task, provider, model, prompt_id, prompt_version, prompt_sha256, input_tokens, output_tokens, cost_usd, latency_ms, attempt, outcome, request_id, gateway_version, cost_class, provider_cost_usd, run_id) values ($1, $2, now(), 'SENTIMENT', 'openrouter', $3, 'twins.ai.sentiment', '1.0.0', $4, 100, 20, 0.0001, 900, 1, 'OK', $5, 'ai-router-v1', 'ACTUAL', 0.0002, $6::uuid)", [randomUUID(), P.owner, OR, "b".repeat(64), RUNS.a, RUNS.a]);
}, 180_000);
afterAll(async () => {
  await c?.end().catch(() => undefined);
  if (name) await admin.query(`drop database if exists ${name} with (force)`).catch(() => undefined);
  await admin.query(`drop role if exists ${APP}`).catch(() => undefined);
  await admin.end(); if (before) rmSync(before, { recursive: true, force: true }); if (upto) rmSync(upto, { recursive: true, force: true });
});

describe("upgrade 0076 -> 0077 (real migrator, a populated scratch database)", () => {
  it("keeps every existing AI ledger row and spend; seeds the directive's policy, allowances and the six new agents; the gateway door, the policy reservation and the owner rule work on the upgraded data", async () => {
    const tables = Object.keys(NEW_COLS), pre: Record<string, unknown> = {};
    for (const t of tables) pre[t] = await digest(t); for (const t of ["users", "integration_instances", "integration_credentials"]) pre[t] = await digest(t);
    const auditIds = (await c.query("select id from audit_events")).rows.map((r) => r.id as string), preAcl = await acl(), preSpend = await committed();
    const t0 = Date.now(), db = createDb(url);
    try { await migrateWithRetry(db, { migrationsFolder: upto }); } finally { await (db as unknown as { $client: { end: () => Promise<void> } }).$client.end(); }
    const ms = Date.now() - t0;
    for (const t of tables) { if (t === "ai_task_routes") continue; expect(await digest(t, NEW_COLS[t]), `${t}: every existing row, every existing column`).toEqual(pre[t]); }
    for (const t of ["users", "integration_instances", "integration_credentials"]) expect(await digest(t), t).toEqual(pre[t]);
    expect((await c.query("select count(*)::int n, md5(coalesce(string_agg((to_jsonb(x) - $1::text[])::text, '|' order by task), '')) h from ai_task_routes x where task <> all($2)", [NEW_COLS["ai_task_routes"], ["TELEGRAM_EXTRACTION", "SIGNAL_CLASSIFICATION", "NEWS_SUMMARY", "CHALLENGER_EXPLANATION", "OPTIONS_EXPLANATION", "LEARNING_EXPLANATION"]])).rows[0], "the nine existing routes keep every existing column").toEqual(pre["ai_task_routes"]);
    expect(await committed(), "the committed spend is unchanged").toBe(preSpend);
    expect((await c.query("select event_type from audit_events where not (id = any($1::uuid[]))", [auditIds])).rows.map((r) => r.event_type as string).filter((e) => !e.startsWith("ddl."))).toEqual([]);
    expect(await acl(), "the Stage 10.6 doors keep owner and grants").toEqual(preAcl);
    // what 0077 adds
    expect((await c.query("select task, enabled, primary_model from ai_task_routes where task in ('TELEGRAM_EXTRACTION', 'SIGNAL_CLASSIFICATION', 'NEWS_SUMMARY', 'CHALLENGER_EXPLANATION', 'OPTIONS_EXPLANATION', 'LEARNING_EXPLANATION') order by task")).rows.every((r) => r.enabled === false && r.primary_model === null)).toBe(true);
    expect((await c.query("select enabled, primary_model, route_role from ai_task_routes r, ai_task_runs x where r.task = 'SENTIMENT' and x.id = $1", [RUNS.a])).rows[0]).toEqual({ enabled: true, primary_model: OR, route_role: "PRIMARY" });
    expect((await c.query("select sum(monthly_budget_usd)::text s from ai_task_routes where task in ('TELEGRAM_EXTRACTION','SIGNAL_CLASSIFICATION','NEWS_CLASSIFICATION','SENTIMENT','RESEARCH_SUMMARY','CHALLENGER_EXPLANATION','OPTIONS_EXPLANATION','LEARNING_EXPLANATION','GENERAL_ASSISTANT')")).rows[0].s).toBe("9.0000");
    expect((await c.query("select monthly_total_usd::text t, monthly_inference_usd::text i, fee_reserve_usd::text f, weekly_target_usd::text w, daily_target_usd::text d, default_request_usd::text r, complex_request_usd::text x, version from ai_budget_policy")).rows).toEqual([{ t: "10.0000", i: "9.0000", f: "1.0000", w: "2.2500", d: "0.3000", r: "0.0200", x: "0.0500", version: 1 }]);
    expect((await c.query("select rolcanlogin, rolbypassrls, rolsuper, (select count(*)::int from pg_auth_members m where m.roleid = r.oid) members from pg_roles r where rolname = 'twins_ai_gateway_door'")).rows).toEqual([{ rolcanlogin: false, rolbypassrls: false, rolsuper: false, members: 0 }]);
    // on the upgraded data, under the runtime role
    await c.query(readFileSync("infrastructure/staging/app-role.sql", "utf8").replaceAll(':"app_role"', `"${APP}"`).replaceAll(":'app_role'", `'${APP}'`)); // re-applied after migrating, as the launcher's `up` does
    const asRole = async <T,>(userId: string, fn: () => Promise<T>): Promise<T> => { await c.query("begin"); try { await c.query("select public.twins_bind_system_user($1)", [userId]); await c.query(`set local role ${APP}`); return await fn(); } finally { await c.query("rollback"); } };
    const g = await asRole(P.admin2, async () => (await c.query("select instance_id, owner_id, admin_state, credential_version, key_id from twins_ai_gateway()")).rows); expect(g).toEqual([{ instance_id: I, owner_id: P.owner, admin_state: "ENABLED", credential_version: 1, key_id: "k1" }]);
    const reserve = await asRole(P.owner, async () => { const r = randomUUID(); await c.query("insert into ai_task_runs (id, user_id, task, idempotency_key, input_sha256, input_chars) values ($1, $2, 'SENTIMENT', $3, $4, 3)", [r, P.owner, `m77-new-${sfx}`, "c".repeat(64)]); return (await c.query("select twins_ai_reserve_policy($1, 0.001, 0.001) r", [r])).rows[0].r; }); expect(reserve).toBe("RESERVED");
    const refused = await asRole(P.admin2, async () => { try { await c.query("update ai_budget_policy set daily_target_usd = 0.2 where id = 1"); return "changed"; } catch (e) { return (e as Error).message; } }); expect(refused).toMatch(/only the platform owner changes the AI budget policy/);
    const rec = (await c.query("select hash, created_at from drizzle.__drizzle_migrations order by created_at")).rows as Array<{ hash: string; created_at: string }>;
    expect(rec).toHaveLength(78); expect(describeMigrationMismatch(loadExpectedMigrations().slice(0, 78), rec)).toBeNull();
    expect(ms).toBeLessThan(30_000);
    process.stdout.write(`[d49] 0076 -> 0077 upgrade on a populated scratch database: ${ms} ms (migrator run incl. connect)\n`);
  });
});
