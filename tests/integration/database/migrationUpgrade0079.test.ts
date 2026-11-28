/**
 * UPGRADE PATH for migration 0079 (Web Intelligence), on REAL PostgreSQL with the REAL drizzle migrator. A scratch database is built from the repository's migrations up to 0078 and populated like an instance
 * that already uses the Integration Hub and the news source manager: two administrators, a news-feed connection with an approved licence, a collection run with an evidence row and its link, an ingest error,
 * an integration event and audit rows. It is then upgraded:
 *   - every pre-existing row of users, integration_instances, integration_events, news_sources, news_evidence, news_collection_runs, news_collection_items, news_ingest_errors and news_source_approvals is
 *     byte-identical; the only audit rows added are the DDL audit trigger's ddl.* records; no existing grant on those tables changes;
 *   - the four new tables are empty, owner-only with FORCE row-level security; observations are append-only;
 *   - the door role is NOLOGIN, NOBYPASSRLS, without members; both doors are SECURITY DEFINER, owned by it, with a fixed search path, and not executable by PUBLIC or the runtime (API) role;
 *   - on the upgraded data, under the runtime role: an administrator's web source, rule version (DRAFT -> APPROVED) and job work; a version cannot be inserted APPROVED or edited after it is written;
 *   - the chain ends at the repository head.
 * SYNTHETIC people and content.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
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
const sfx = randomBytes(3).toString("hex"), APP = `twins_app_m79_${sfx}`;
let admin: pg.Client, before: string, upto: string, name: string, url: string, c: pg.Client;
const P = { a: randomUUID(), b: randomUUID() }, FEED = randomUUID(), RUN = randomUUID(), EV = randomUUID(), SRC = randomUUID();
const TABLES: Record<string, string> = { users: "id", integration_instances: "id", integration_events: "id", news_sources: "id", news_evidence: "id", news_collection_runs: "id", news_collection_items: "run_id::text || news_evidence_id::text", news_ingest_errors: "id", news_source_approvals: "id" };
const digest = async (t: string) => (await c.query(`select count(*)::int n, md5(coalesce(string_agg(to_jsonb(x)::text, '|' order by ${TABLES[t]}), '')) h from "${t}" x`)).rows[0];
const grants = async () => (await c.query("select table_name, grantee, privilege_type from information_schema.role_table_grants where table_schema = 'public' and table_name = any($1) order by 1, 2, 3", [Object.keys(TABLES)])).rows;

beforeAll(async () => {
  admin = new pg.Client({ connectionString: URL_ }); await admin.connect();
  before = mkdtempSync(join(tmpdir(), "twins-mig79-")); cpSync(DRIZZLE, before, { recursive: true });
  const j = JSON.parse(readFileSync(join(before, "meta/_journal.json"), "utf8")) as { entries: Array<{ tag: string }> };
  j.entries = j.entries.filter((e) => e.tag < "0079"); writeFileSync(join(before, "meta/_journal.json"), JSON.stringify(j));
  // the comparison below is about 0079 alone: a copy of the chain that stops at 0079 (later migrations, e.g. 0080, have their own upgrade test)
  upto = mkdtempSync(join(tmpdir(), "twins-mig79u-")); cpSync(DRIZZLE, upto, { recursive: true });
  const ju = JSON.parse(readFileSync(join(upto, "meta/_journal.json"), "utf8")) as { entries: Array<{ tag: string }> }; ju.entries = ju.entries.filter((e) => e.tag < "0080"); writeFileSync(join(upto, "meta/_journal.json"), JSON.stringify(ju));
  name = `twins_m79_${randomBytes(4).toString("hex")}`; const u = new URL(URL_); u.pathname = `/${name}`; url = u.toString();
  await admin.query(`create database ${name}`);
  const db = createDb(url); await migrateWithRetry(db, { migrationsFolder: before }); await (db as unknown as { $client: { end: () => Promise<void> } }).$client.end();
  c = new pg.Client({ connectionString: url }); await c.connect();
  expect((await c.query("select count(*)::int n from drizzle.__drizzle_migrations")).rows[0].n).toBe(79);
  await admin.query(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${APP}') then create role ${APP} nologin; end if; end $$`);
  await c.query(readFileSync("infrastructure/staging/app-role.sql", "utf8").replaceAll(':"app_role"', `"${APP}"`).replaceAll(":'app_role'", `'${APP}'`));
  await c.query("begin"); await c.query("select set_config('twins.privilege_door', 'open', true)");
  await c.query("insert into users (id, email, password_hash, display_name, role, is_active) values ($1, $2, 'x', 'A', 'ADMIN', true), ($3, $4, 'x', 'B', 'ADMIN', true)", [P.a, `m79-a-${sfx}@example.invalid`, P.b, `m79-b-${sfx}@example.invalid`]); await c.query("commit");
  await c.query("insert into integration_instances (id, user_id, provider_id, name, config, config_state, admin_state, ingestion_state, quality_state) values ($1, $2, 'news-feed', 'RBI feed', $3, 'CONFIGURED', 'ENABLED', 'RECEIVING', 'OK')", [FEED, P.a, JSON.stringify({ source: "rss-rbi", feed_url: "https://www.rbi.org.in/feed.xml", frequency_minutes: 60 })]);
  await c.query("begin"); await c.query("select public.twins_bind_system_user($1)", [P.a]);
  await c.query("insert into integration_events (id, user_id, instance_id, kind, dimension, from_state, to_state, detail, actor) values (gen_random_uuid(), $1, $2, 'COLLECTION_SUCCEEDED', 'INGESTION', 'NONE', 'RECEIVING', '{}', 'user:m79')", [P.a, FEED]);
  const appr = (await c.query("insert into news_source_approvals (user_id, instance_id, kind, subject) values ($1, $2, 'LICENCE', 'rss-rbi') returning id", [P.a, FEED])).rows[0].id as string;
  await c.query("update news_source_approvals set status = 'APPROVED' where id = $1", [appr]);
  await c.query("insert into news_collection_runs (id, user_id, instance_id, source_id, idempotency_key, status) values ($1, $2, $3, 'rss-rbi', 'm79-run-0001', 'RUNNING')", [RUN, P.a, FEED]);
  await c.query("commit");
  await c.query("insert into news_sources (id, name, tier) values ($1, $2, 'A')", [SRC, `RBI m79 ${sfx}`]);
  await c.query("insert into news_evidence (id, news_source_id, source_url, headline, source_timestamp, dedupe_hash, raw_payload) values ($1, $2, $3, 'Policy note', now() - interval '1 hour', $4, '{\"collector\":\"twins-news-source-manager\"}')", [EV, SRC, `https://www.rbi.org.in/n/${sfx}`, createHash("sha256").update(sfx).digest("hex")]);
  await c.query("begin"); await c.query("select public.twins_bind_system_user($1)", [P.a]);
  await c.query("insert into news_collection_items (run_id, user_id, news_evidence_id, outcome) values ($1, $2, $3, 'INSERTED')", [RUN, P.a, EV]);
  await c.query("insert into news_ingest_errors (user_id, run_id, item_ref, reason) values ($1, $2, '#2', 'MISSING_TIMESTAMP')", [P.a, RUN]);
  await c.query("update news_collection_runs set status = 'SUCCEEDED', finished_at = now(), fetched = 2, inserted = 1, rejected = 1, provenance = 'LIVE' where id = $1", [RUN]);
  await c.query("commit");
  await c.query("insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) values (gen_random_uuid(), 'NEWS_COLLECTION_FINISHED', 'integration_instance', $1, 'user', $2, '{}')", [FEED, P.a]);
}, 180_000);
afterAll(async () => {
  await c?.end().catch(() => undefined);
  if (name) await admin.query(`drop database if exists ${name} with (force)`).catch(() => undefined);
  await admin.query(`drop role if exists ${APP}`).catch(() => undefined);
  await admin.end(); if (before) rmSync(before, { recursive: true, force: true }); if (upto) rmSync(upto, { recursive: true, force: true });
});

describe("upgrade 0078 -> 0079 (real migrator, a populated scratch database)", () => {
  it("changes nothing that existed; adds four empty owner-only tables, the door role and two worker-only doors; the new rules hold on the upgraded data", async () => {
    const pre: Record<string, unknown> = {}; for (const t of Object.keys(TABLES)) pre[t] = await digest(t);
    const preGrants = await grants(), auditIds = (await c.query("select id from audit_events")).rows.map((r) => r.id as string);
    const t0 = Date.now(), db = createDb(url); await migrateWithRetry(db, { migrationsFolder: upto }); await (db as unknown as { $client: { end: () => Promise<void> } }).$client.end(); const ms = Date.now() - t0;
    for (const t of Object.keys(TABLES)) expect(await digest(t), t).toEqual(pre[t]);
    expect(await grants()).toEqual(preGrants);
    expect((await c.query("select event_type from audit_events where not (id = any($1::uuid[]))", [auditIds])).rows.map((r) => r.event_type as string).filter((e) => !e.startsWith("ddl."))).toEqual([]);
    for (const t of ["web_source_rule_versions", "web_crawl_jobs", "web_page_observations", "web_source_state"]) {
      const r = (await c.query("select relrowsecurity, relforcerowsecurity from pg_class where oid = $1::regclass", [t])).rows[0]; expect(r, t).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
      expect((await c.query(`select count(*)::int n from ${t}`)).rows[0].n, t).toBe(0);
      const owner = (await c.query("select qual, with_check from pg_policies where tablename = $1 and roles = '{public}'", [t])).rows; expect(owner, t).toEqual([{ qual: "(user_id = ( SELECT twins_bound_user_id() AS twins_bound_user_id))", with_check: "(user_id = ( SELECT twins_bound_user_id() AS twins_bound_user_id))" }]);
    }
    expect((await c.query("select rolcanlogin, rolbypassrls, rolsuper, (select count(*)::int from pg_auth_members m where m.roleid = r.oid) members from pg_roles r where rolname = 'twins_web_door'")).rows).toEqual([{ rolcanlogin: false, rolbypassrls: false, rolsuper: false, members: 0 }]);
    for (const fn of ["twins_web_reconcile(integer,integer)", "twins_web_due_sources(integer)"]) {
      const f = (await c.query("select pg_get_userbyid(p.proowner) owner, p.prosecdef, p.proconfig, has_function_privilege('public', p.oid, 'EXECUTE') pub, has_function_privilege($2, p.oid, 'EXECUTE') app from pg_proc p where p.oid = $1::regprocedure", [fn, APP])).rows[0];
      expect(f, fn).toEqual({ owner: "twins_web_door", prosecdef: true, proconfig: ["search_path=pg_catalog, pg_temp"], pub: false, app: false });
    }
    expect(ms).toBeLessThan(30_000);
    process.stdout.write(`[web] 0078 -> 0079 upgrade on a populated scratch database: ${ms} ms (migrator run incl. connect)\n`);
  }, 120_000);
  it("on the upgraded data, the runtime path works and refuses what it must", async () => {
    const db2 = createDb(url); await migrateWithRetry(db2, { migrationsFolder: DRIZZLE }); await (db2 as unknown as { $client: { end: () => Promise<void> } }).$client.end(); // to the repository head (0080 included)
    const W = randomUUID();
    await c.query("insert into integration_instances (id, user_id, provider_id, name, config, config_state, admin_state) values ($1, $2, 'web-crawler', 'Site', $3, 'CONFIGURED', 'ENABLED')", [W, P.a, JSON.stringify({ start_url: "https://example.org/news/", allowed_domains: "example.org", frequency_minutes: 60 })]);
    // the head now includes 0080 (website governance): a version names its website, and a second administrator approves it (the policy's default)
    await c.query("begin"); await c.query("select public.twins_bind_system_user($1)", [P.a]);
    const v = (await c.query("insert into web_source_rule_versions (user_id, instance_id, version, rules, rules_sha256, site_start_url, site_allowed_domains) values ($1, $2, 1, '{\"schema\":1}', $3, 'https://example.org/news/', '{example.org}') returning id, status, created_by", [P.a, W, "a".repeat(64)])).rows[0];
    expect(v).toMatchObject({ status: "DRAFT", created_by: P.a });
    await c.query("commit"); await c.query("begin"); await c.query("select public.twins_bind_system_user($1)", [P.b]);
    await c.query("update web_source_rule_versions set status = 'APPROVED' where id = $1", [v.id]);
    await c.query("commit"); await c.query("begin"); await c.query("select public.twins_bind_system_user($1)", [P.a]);
    const job = (await c.query("insert into web_crawl_jobs (user_id, instance_id, rule_version_id, trigger, idempotency_key) values ($1, $2, $3, 'MANUAL', 'm79-job-0001') returning id, status", [P.a, W, v.id])).rows[0]; expect(job.status).toBe("PENDING");
    await c.query("savepoint s"); await expect(c.query("update web_source_rule_versions set rules = '{}'::jsonb where id = $1", [v.id])).rejects.toThrow(/never changes/); await c.query("rollback to savepoint s");
    await expect(c.query("insert into web_source_rule_versions (user_id, instance_id, version, status, rules, rules_sha256) values ($1, $2, 2, 'APPROVED', '{}'::jsonb, $3)", [P.a, W, "b".repeat(64)])).rejects.toThrow(/created as DRAFT/);
    await c.query("rollback");
    const rec = (await c.query("select hash, created_at from drizzle.__drizzle_migrations order by created_at")).rows as Array<{ hash: string; created_at: string }>;
    expect(rec).toHaveLength(loadExpectedMigrations().length); expect(describeMigrationMismatch(loadExpectedMigrations(), rec)).toBeNull();
  });
});
