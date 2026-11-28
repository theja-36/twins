/**
 * UPGRADE PATH for migration 0080 (website governance, Phase 2), on REAL PostgreSQL with the REAL drizzle migrator. A scratch database is built from the repository's migrations up to 0079 and populated like a
 * running instance would have it, including the case 0080 repairs: a website-terms approval REVOKED under the 0051 guard, which wrote the revoker over the approver. Then the real migrator applies 0080 and the
 * test proves: nothing that existed changes except the documented backfills (the revoked row: revoker moved to its own columns, approver restored from the audit trail; rule versions: the website they were
 * written for); table grants are unchanged; only DDL audit rows are added; the new guards hold on the upgraded data; the migration is fast.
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
const sfx = randomBytes(3).toString("hex"), APP = `twins_app_m80_${sfx}`;
let admin: pg.Client, before: string, upto: string, name: string, url: string, c: pg.Client;
const P = { a: randomUUID(), b: randomUUID() }, W = randomUUID(), FEED = randomUUID(), REVOKED = randomUUID(), V1 = randomUUID(), V2 = randomUUID();
let revokedAt = "", approvedAuditAt = "", feedAppr = "";
const UNCHANGED: Record<string, string> = { users: "id", integration_instances: "id", integration_events: "id", news_collection_runs: "id", web_crawl_jobs: "id", web_source_state: "instance_id" };
const digest = async (t: string, key: string) => (await c.query(`select count(*)::int n, md5(coalesce(string_agg(to_jsonb(x)::text, '|' order by ${key}), '')) h from "${t}" x`)).rows[0];
const grants = async () => (await c.query("select table_name, grantee, privilege_type from information_schema.role_table_grants where table_schema = 'public' and table_name = any($1) order by 1, 2, 3", [[...Object.keys(UNCHANGED), "news_source_approvals", "web_source_rule_versions", "audit_events"]])).rows;

beforeAll(async () => {
  admin = new pg.Client({ connectionString: URL_ }); await admin.connect();
  before = mkdtempSync(join(tmpdir(), "twins-mig80-")); cpSync(DRIZZLE, before, { recursive: true });
  const j = JSON.parse(readFileSync(join(before, "meta/_journal.json"), "utf8")) as { entries: Array<{ tag: string }> };
  j.entries = j.entries.filter((e) => e.tag < "0080"); writeFileSync(join(before, "meta/_journal.json"), JSON.stringify(j));
  // the upgrade under test stops at 0080 (later migrations, e.g. 0081, have their own upgrade test)
  upto = mkdtempSync(join(tmpdir(), "twins-mig80u-")); cpSync(DRIZZLE, upto, { recursive: true });
  const ju = JSON.parse(readFileSync(join(upto, "meta/_journal.json"), "utf8")) as { entries: Array<{ tag: string }> }; ju.entries = ju.entries.filter((e) => e.tag < "0081"); writeFileSync(join(upto, "meta/_journal.json"), JSON.stringify(ju));
  name = `twins_m80_${randomBytes(4).toString("hex")}`; const u = new URL(URL_); u.pathname = `/${name}`; url = u.toString();
  await admin.query(`create database ${name}`);
  const db = createDb(url); await migrateWithRetry(db, { migrationsFolder: before }); await (db as unknown as { $client: { end: () => Promise<void> } }).$client.end();
  c = new pg.Client({ connectionString: url }); await c.connect();
  expect((await c.query("select count(*)::int n from drizzle.__drizzle_migrations")).rows[0].n).toBe(80);
  await admin.query(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${APP}') then create role ${APP} nologin; end if; end $$`);
  await c.query(readFileSync("infrastructure/staging/app-role.sql", "utf8").replaceAll(':"app_role"', `"${APP}"`).replaceAll(":'app_role'", `'${APP}'`));
  await c.query("begin"); await c.query("select set_config('twins.privilege_door', 'open', true)");
  await c.query("insert into users (id, email, password_hash, display_name, role, is_active) values ($1, $2, 'x', 'A', 'ADMIN', true), ($3, $4, 'x', 'B', 'ADMIN', true)", [P.a, `m80-a-${sfx}@example.invalid`, P.b, `m80-b-${sfx}@example.invalid`]); await c.query("commit");
  await c.query("insert into integration_instances (id, user_id, provider_id, name, config, config_state, admin_state) values ($1, $2, 'web-crawler', 'Site', $3, 'CONFIGURED', 'DISABLED'), ($4, $2, 'news-feed', 'RBI feed', $5, 'CONFIGURED', 'ENABLED')",
    [W, P.a, JSON.stringify({ start_url: "https://www.example.org/news/", allowed_domains: "www.example.org, News.Example.org", frequency_minutes: 60 }), FEED, JSON.stringify({ source: "rss-rbi", feed_url: "https://www.rbi.org.in/feed.xml", frequency_minutes: 60 })]);
  // a website's terms: requested by A, approved by B (with the API's audit row), revoked by A under the 0051 guard (which writes A over B)
  const bind = async (u: string) => { await c.query("begin"); await c.query("select public.twins_bind_system_user($1)", [u]); };
  await bind(P.a); await c.query("insert into news_source_approvals (id, user_id, instance_id, kind, subject, permitted_input) values ($1, $2, $3, 'LICENCE', 'web-crawl', $4)", [REVOKED, P.a, W, JSON.stringify({ startUrl: "https://www.example.org/news/", allowedDomains: ["news.example.org", "www.example.org"], connectionName: "Site", termsUrl: "https://www.example.org/terms" })]);
  feedAppr = (await c.query("insert into news_source_approvals (user_id, instance_id, kind, subject) values ($1, $2, 'LICENCE', 'rss-rbi') returning id", [P.a, FEED])).rows[0].id as string; await c.query("commit");
  await bind(P.b); await c.query("update news_source_approvals set status = 'APPROVED', note = 'section 4 allows headlines' where id = any($1::uuid[])", [[REVOKED, feedAppr]]);
  approvedAuditAt = (await c.query("insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) values (gen_random_uuid(), 'NEWS_APPROVAL_APPROVED', 'news_source_approval', $1, 'user', $2, '{}') returning created_at", [REVOKED, P.b])).rows[0].created_at.toISOString(); await c.query("commit");
  await new Promise((r) => setTimeout(r, 20));
  await bind(P.a); revokedAt = (await c.query("update news_source_approvals set status = 'REVOKED' where id = $1 returning decided_at", [REVOKED])).rows[0].decided_at.toISOString(); await c.query("commit");
  expect((await c.query("select decided_by from news_source_approvals where id = $1", [REVOKED])).rows[0].decided_by).toBe(P.a); // the 0051 behaviour 0080 repairs
  // rule versions written before 0080: one approved (by its own proposer, allowed then), one draft
  await bind(P.a);
  await c.query("insert into web_source_rule_versions (id, user_id, instance_id, version, rules, rules_sha256) values ($1, $2, $3, 1, '{\"schema\":1}', $4)", [V1, P.a, W, "a".repeat(64)]);
  await c.query("update web_source_rule_versions set status = 'APPROVED' where id = $1", [V1]);
  await c.query("insert into web_source_rule_versions (id, user_id, instance_id, version, rules, rules_sha256) values ($1, $2, $3, 2, '{\"schema\":1}', $4)", [V2, P.a, W, "b".repeat(64)]); await c.query("commit");
  await c.query("insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) values (gen_random_uuid(), 'WEB_RULES_APPROVED', 'integration_instance', $1, 'user', $2, '{}')", [W, P.a]);
}, 180_000);
afterAll(async () => {
  await c?.end().catch(() => undefined);
  if (name) await admin.query(`drop database if exists ${name} with (force)`).catch(() => undefined);
  await admin.query(`drop role if exists ${APP}`).catch(() => undefined);
  await admin.end(); if (before) rmSync(before, { recursive: true, force: true }); if (upto) rmSync(upto, { recursive: true, force: true });
});

describe("upgrade 0079 -> 0080 (real migrator, a populated scratch database)", () => {
  it("changes nothing that existed except the documented backfills; grants unchanged; only DDL audit rows added; the policy starts at 'second administrator required'", async () => {
    const pre: Record<string, unknown> = {}; for (const [t, k] of Object.entries(UNCHANGED)) pre[t] = await digest(t, k);
    const preFeed = (await c.query("select to_jsonb(a) j from news_source_approvals a where id = $1", [feedAppr])).rows[0].j, preRules = (await c.query("select id, status, decided_by, decided_at, created_by, rules_sha256 from web_source_rule_versions order by version")).rows;
    const preGrants = await grants(), auditIds = (await c.query("select id from audit_events")).rows.map((r) => r.id as string), preAudit = await digest("audit_events", "id");
    const t0 = Date.now(), db = createDb(url); await migrateWithRetry(db, { migrationsFolder: upto }); await (db as unknown as { $client: { end: () => Promise<void> } }).$client.end(); const ms = Date.now() - t0;
    for (const [t, k] of Object.entries(UNCHANGED)) expect(await digest(t, k), t).toEqual(pre[t]);
    expect(await grants()).toEqual(preGrants);
    const added = (await c.query("select event_type from audit_events where not (id = any($1::uuid[]))", [auditIds])).rows.map((r) => r.event_type as string); expect(added.filter((e) => !e.startsWith("ddl."))).toEqual([]);
    expect((await c.query("select count(*)::int n, md5(coalesce(string_agg(to_jsonb(x)::text, '|' order by id), '')) h from audit_events x where id = any($1::uuid[])", [auditIds])).rows[0]).toEqual(preAudit); // every earlier audit row byte-identical
    // the feed approval: unchanged apart from the three new (empty) columns
    const feed = (await c.query("select to_jsonb(a) j from news_source_approvals a where id = $1", [feedAppr])).rows[0].j as Record<string, unknown>;
    expect(feed).toEqual({ ...(preFeed as Record<string, unknown>), revoked_at: null, revoked_by: null, revocation_reason: null });
    // the revoked website approval: approver restored from the audit trail, revoker in its own columns
    const r = (await c.query("select status, decided_by, decided_at, note, revoked_by, revoked_at, revocation_reason from news_source_approvals where id = $1", [REVOKED])).rows[0];
    expect(r).toMatchObject({ status: "REVOKED", decided_by: P.b, note: "section 4 allows headlines", revoked_by: P.a, revocation_reason: "revoked before migration 0080" });
    expect(r.decided_at.toISOString()).toBe(approvedAuditAt); expect(r.revoked_at.toISOString()).toBe(revokedAt);
    // rule versions: bound to the website their connection points at (domains normalised), nothing else changed
    const rules = (await c.query("select id, status, decided_by, decided_at, created_by, rules_sha256, site_start_url, site_allowed_domains, invalidated_at from web_source_rule_versions order by version")).rows;
    expect(rules.map(({ site_start_url: _s, site_allowed_domains: _d, invalidated_at: _i, ...rest }) => rest)).toEqual(preRules);
    for (const v of rules) expect(v).toMatchObject({ site_start_url: "https://www.example.org/news/", site_allowed_domains: ["news.example.org", "www.example.org"], invalidated_at: null });
    // new tables and objects
    expect((await c.query("select require_second_admin, version from web_governance_policy")).rows).toEqual([{ require_second_admin: true, version: 1 }]);
    expect((await c.query("select count(*)::int n from web_governance_policy_history")).rows[0].n).toBe(1);
    for (const t of ["web_governance_policy", "web_governance_policy_history"]) expect((await c.query("select relrowsecurity, relforcerowsecurity from pg_class where oid = $1::regclass", [t])).rows[0], t).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
    const door = (await c.query("select pg_get_userbyid(p.proowner) owner, p.prosecdef, p.proconfig, has_function_privilege('public', p.oid, 'EXECUTE') pub from pg_proc p where p.oid = 'public.twins_web_review_sites()'::regprocedure")).rows[0];
    expect(door).toEqual({ owner: "twins_web_door", prosecdef: true, proconfig: ["search_path=pg_catalog, pg_temp"], pub: false });
    const helper = (await c.query("select p.prosecdef, has_function_privilege('public', p.oid, 'EXECUTE') pub, has_function_privilege($1, p.oid, 'EXECUTE') app, has_function_privilege('twins_web_door', p.oid, 'EXECUTE') door from pg_proc p where p.oid = 'public.twins_web_bound_admin()'::regprocedure", [APP])).rows[0];
    expect(helper).toEqual({ prosecdef: true, pub: false, app: true, door: true });
    // every guard and database-written audit row fires ALWAYS (also under session_replication_role = replica)
    const trig = (await c.query("select c.relname || '.' || t.tgname n, t.tgenabled::text e from pg_trigger t join pg_class c on c.oid = t.tgrelid where not t.tgisinternal and c.relname in ('news_source_approvals', 'web_source_rule_versions', 'web_governance_policy', 'web_governance_policy_history') and t.tgname in ('news_approvals_guard', 'news_approvals_audit', 'web_rules_guard', 'web_rules_audit', 'web_rules_no_truncate', 'web_governance_policy_guard', 'web_governance_policy_no_truncate', 'web_governance_policy_record', 'web_governance_history_guard', 'web_governance_policy_history_no_update_delete', 'web_governance_policy_history_no_truncate') order by 1")).rows as Array<{ n: string; e: string }>;
    expect(trig).toHaveLength(11); for (const t of trig) expect(t.e, t.n).toBe("A");
    expect(ms).toBeLessThan(30_000);
    process.stdout.write(`[web] 0079 -> 0080 upgrade on a populated scratch database: ${ms} ms (migrator run incl. connect)\n`);
  }, 120_000);
  it("on the upgraded data the new guards hold: no rewrite of a decision or a revocation, no approved-at-birth row, no unbound rule version, no self-approval of a website's rules", async () => {
    const bound = async <T>(u: string, fn: () => Promise<T>): Promise<T> => { await c.query("begin"); await c.query("select public.twins_bind_system_user($1)", [u]); try { return await fn(); } finally { await c.query("rollback"); } };
    await expect(bound(P.a, () => c.query("update news_source_approvals set decided_by = $2 where id = $1", [REVOKED, P.a]))).rejects.toThrow(/decision is never rewritten/);
    await expect(bound(P.b, () => c.query("update news_source_approvals set revoked_by = $2 where id = $1", [REVOKED, P.b]))).rejects.toThrow(/revocation is never rewritten/);
    await expect(bound(P.a, () => c.query("insert into news_source_approvals (user_id, instance_id, kind, subject, status, decided_at, decided_by) values ($1, $2, 'LICENCE', 'web-crawl', 'APPROVED', now(), $1)", [P.a, W]))).rejects.toThrow(/created PENDING/);
    await expect(bound(P.a, () => c.query("insert into web_source_rule_versions (user_id, instance_id, version, rules, rules_sha256) values ($1, $2, 3, '{}'::jsonb, $3)", [P.a, W, "c".repeat(64)]))).rejects.toThrow(/names the website/);
    await expect(bound(P.a, () => c.query("update web_source_rule_versions set status = 'APPROVED' where id = $1", [V2]))).rejects.toThrow(/second administrator must approve/);
    await expect(bound(P.a, () => c.query("update web_source_rule_versions set decided_by = $2 where id = $1", [V1, P.b]))).rejects.toThrow(/recorded once/);
    const ok = await bound(P.b, async () => (await c.query("update web_source_rule_versions set status = 'SUPERSEDED' where id = $1 returning status", [V1])).rows); expect(ok).toEqual([{ status: "SUPERSEDED" }]); // a second administrator may still decide (rolled back)
    const at80 = (await c.query("select hash, created_at from drizzle.__drizzle_migrations order by created_at")).rows as Array<{ hash: string; created_at: string }>;
    expect(createHash("sha256").update(readFileSync(join(DRIZZLE, "0080_web_governance.sql"))).digest("hex")).toBe(at80.at(-1)?.hash);
    // and on to the repository head (0081 and later): every migration recorded exactly as in the repository, the 0080 guards still hold
    const db = createDb(url); await migrateWithRetry(db, { migrationsFolder: DRIZZLE }); await (db as unknown as { $client: { end: () => Promise<void> } }).$client.end();
    const rec = (await c.query("select hash, created_at from drizzle.__drizzle_migrations order by created_at")).rows as Array<{ hash: string; created_at: string }>;
    expect(rec).toHaveLength(loadExpectedMigrations().length); expect(describeMigrationMismatch(loadExpectedMigrations(), rec)).toBeNull();
    await expect(bound(P.a, () => c.query("update news_source_approvals set decided_by = $2 where id = $1", [REVOKED, P.a]))).rejects.toThrow(/decision is never rewritten/);
    await expect(bound(P.b, () => c.query("update news_source_approvals set revoked_by = $2 where id = $1", [REVOKED, P.b]))).rejects.toThrow(/revocation is never rewritten/);
  });
});
