/**
 * UPGRADE PATH for migration 0081 (Phase 2.1: terms evidence, decided_by_source, privileged-change detection), on REAL PostgreSQL with the REAL drizzle migrator. A scratch database is built from the
 * repository's migrations BEFORE 0080 and populated with the historical cases: website-terms approvals revoked under the 0051 guard (which wrote the revoker over the approver), one WITH the API's approval
 * audit row and one WITHOUT. 0080 then 0081 are applied and the test proves: the approver comes only from the audit trail and is never guessed (no audit row -> NOT_RECORDED, the revoker removed from
 * decided_by and kept in revoked_by, the correction audited with the previous value); every earlier audit row is byte-identical and the chains verify; the reviewed baseline matches the catalogue; the
 * event triggers fire ALWAYS; and on the upgraded data the new guards and detection hold.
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
import { verifyAuditChains } from "../../../packages/audit-chain/src/index";
import { URL_ } from "../support/tradingPipeline";

const DRIZZLE = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../../packages/database/drizzle");
const sfx = randomBytes(3).toString("hex"), APP = `twins_app_m81_${sfx}`;
let admin: pg.Client, before: string, upto80: string, name: string, url: string, c: pg.Client;
const P = { a: randomUUID(), b: randomUUID(), t: randomUUID() }, W1 = randomUUID(), W2 = randomUUID(), W3 = randomUUID(), FEED = randomUUID();
const R1 = randomUUID(), R2 = randomUUID(), PEND = randomUUID(); let feedAppr = "", rejected = "", approvedAuditAt = "", revokedR2At = "";
const TERMS = "https://www.example.org/terms", TEXT = "TERMS OF USE. 1. You may read this site. 2. Automated collection of headlines, links and short excerpts for research is permitted when robots.txt is respected. ".repeat(3);
const sha = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");
const site = (n: string) => JSON.stringify({ start_url: `https://www.example.org/${n}/`, allowed_domains: "www.example.org", frequency_minutes: 60 });
const snap = (n: string) => JSON.stringify({ startUrl: `https://www.example.org/${n}/`, allowedDomains: ["www.example.org"], connectionName: n, termsUrl: TERMS });
const folder = (tag: string, prefix: string): string => {
  const d = mkdtempSync(join(tmpdir(), prefix)); cpSync(DRIZZLE, d, { recursive: true });
  const j = JSON.parse(readFileSync(join(d, "meta/_journal.json"), "utf8")) as { entries: Array<{ tag: string }> }; j.entries = j.entries.filter((e) => e.tag < tag); writeFileSync(join(d, "meta/_journal.json"), JSON.stringify(j)); return d;
};
const run = async (dir: string) => { const db = createDb(url); await migrateWithRetry(db, { migrationsFolder: dir }); await (db as unknown as { $client: { end: () => Promise<void> } }).$client.end(); };
const bind = async (u: string) => { await c.query("begin"); await c.query("select public.twins_bind_system_user($1)", [u]); };
const bound = async <T>(u: string, fn: () => Promise<T>): Promise<T> => { await bind(u); try { return await fn(); } finally { await c.query("rollback"); } };
const asApp = async <T>(u: string, fn: () => Promise<T>): Promise<T> => { await bind(u); await c.query(`set local role ${APP}`); try { return await fn(); } finally { await c.query("rollback"); } };

beforeAll(async () => {
  admin = new pg.Client({ connectionString: URL_ }); await admin.connect();
  before = folder("0080", "twins-mig81b-"); upto80 = folder("0081", "twins-mig81u-");
  name = `twins_m81_${randomBytes(4).toString("hex")}`; const u = new URL(URL_); u.pathname = `/${name}`; url = u.toString();
  await admin.query(`create database ${name}`); await run(before);
  c = new pg.Client({ connectionString: url }); await c.connect();
  await admin.query(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${APP}') then create role ${APP} nologin; end if; end $$`);
  await c.query("begin"); await c.query("select set_config('twins.privilege_door', 'open', true)");
  await c.query("insert into users (id, email, password_hash, display_name, role, is_active) values ($1, $2, 'x', 'A', 'ADMIN', true), ($3, $4, 'x', 'B', 'ADMIN', true), ($5, $6, 'x', 'T', 'TRADER', true)",
    [P.a, `m81-a-${sfx}@example.invalid`, P.b, `m81-b-${sfx}@example.invalid`, P.t, `m81-t-${sfx}@example.invalid`]); await c.query("commit");
  await c.query("insert into integration_instances (id, user_id, provider_id, name, config, config_state, admin_state) values ($1, $4, 'web-crawler', 'one', $5, 'CONFIGURED', 'DISABLED'), ($2, $4, 'web-crawler', 'two', $6, 'CONFIGURED', 'DISABLED'), ($3, $4, 'web-crawler', 'three', $7, 'CONFIGURED', 'DISABLED'), ($8, $4, 'news-feed', 'RBI feed', $9, 'CONFIGURED', 'ENABLED')",
    [W1, W2, W3, P.a, site("one"), site("two"), site("three"), FEED, JSON.stringify({ source: "rss-rbi", feed_url: "https://www.rbi.org.in/feed.xml", frequency_minutes: 60 })]);
  // requests by A; B approves (R1 with the API's approval audit row, R2 WITHOUT one); A revokes both under the 0051 guard, which writes A over the approver
  await bind(P.a);
  await c.query("insert into news_source_approvals (id, user_id, instance_id, kind, subject, permitted_input) values ($1, $4, $5, 'LICENCE', 'web-crawl', $6), ($2, $4, $7, 'LICENCE', 'web-crawl', $8), ($3, $4, $9, 'LICENCE', 'web-crawl', $10)", [R1, R2, PEND, P.a, W1, snap("one"), W2, snap("two"), W3, snap("three")]);
  feedAppr = (await c.query("insert into news_source_approvals (user_id, instance_id, kind, subject) values ($1, $2, 'LICENCE', 'rss-rbi') returning id", [P.a, FEED])).rows[0].id as string; await c.query("commit");
  await bind(P.b);
  await c.query("update news_source_approvals set status = 'APPROVED', note = 'section 4 allows headlines' where id = any($1::uuid[])", [[R1, R2]]);
  approvedAuditAt = (await c.query("insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) values (gen_random_uuid(), 'NEWS_APPROVAL_APPROVED', 'news_source_approval', $1, 'user', $2, '{}') returning created_at", [R1, P.b])).rows[0].created_at.toISOString();
  await c.query("commit");
  await bind(P.a); rejected = (await c.query("insert into news_source_approvals (user_id, instance_id, kind, subject) values ($1, $2, 'LICENCE', 'rss-sebi') returning id", [P.a, FEED])).rows[0].id as string; await c.query("commit");
  await bind(P.b); await c.query("update news_source_approvals set status = 'APPROVED' where id = $1", [feedAppr]); await c.query("update news_source_approvals set status = 'REJECTED' where id = $1", [rejected]); await c.query("commit");
  await new Promise((r) => setTimeout(r, 20));
  await bind(P.a); await c.query("update news_source_approvals set status = 'REVOKED' where id = $1", [R1]); revokedR2At = (await c.query("update news_source_approvals set status = 'REVOKED' where id = $1 returning decided_at", [R2])).rows[0].decided_at.toISOString(); await c.query("commit");
  expect((await c.query("select count(*)::int n from news_source_approvals where status = 'REVOKED' and decided_by = $1", [P.a])).rows[0].n).toBe(2); // the 0051 behaviour
}, 240_000);
afterAll(async () => {
  await c?.end().catch(() => undefined);
  if (name) await admin.query(`drop database if exists ${name} with (force)`).catch(() => undefined);
  await admin.query(`drop role if exists ${APP}`).catch(() => undefined);
  await admin.end(); for (const d of [before, upto80]) if (d) rmSync(d, { recursive: true, force: true });
});

describe("upgrade -> 0080 -> 0081 (real migrator; historical revocations)", () => {
  it("restores an approver only from the audit trail, never guesses one, keeps every earlier audit row and the chains intact, and installs the reviewed baseline", async () => {
    await run(upto80);
    // 0080 restored R1's approver from the audit row, and (its fallback) kept the REVOKER as R2's approver
    expect((await c.query("select decided_by from news_source_approvals where id = $1", [R1])).rows[0].decided_by).toBe(P.b);
    expect((await c.query("select decided_by from news_source_approvals where id = $1", [R2])).rows[0].decided_by).toBe(P.a);
    const auditIds = (await c.query("select id from audit_events")).rows.map((r) => r.id as string);
    const preAudit = (await c.query("select count(*)::int n, md5(coalesce(string_agg(to_jsonb(x)::text, '|' order by id), '')) h from audit_events x")).rows[0];
    const preFeed = (await c.query("select to_jsonb(a) j from news_source_approvals a where id = $1", [feedAppr])).rows[0].j as Record<string, unknown>;
    const t0 = Date.now(); await run(DRIZZLE); const ms = Date.now() - t0;
    const row = async (id: string) => (await c.query("select status, decided_by, decided_at, decided_by_source, note, revoked_by, revoked_at, revocation_reason from news_source_approvals where id = $1", [id])).rows[0];
    const r1 = await row(R1), r2 = await row(R2);
    expect(r1).toMatchObject({ status: "REVOKED", decided_by: P.b, decided_by_source: "AUDIT_TRAIL", note: "section 4 allows headlines", revoked_by: P.a, revocation_reason: "revoked before migration 0080" });
    expect(r1.decided_at.toISOString()).toBe(approvedAuditAt);
    // no approval audit row: the approver was never recorded. Nothing is guessed: decided_* is empty, the revoker stays in revoked_by
    expect(r2).toMatchObject({ status: "REVOKED", decided_by: null, decided_at: null, decided_by_source: "NOT_RECORDED", note: "section 4 allows headlines", revoked_by: P.a, revocation_reason: "revoked before migration 0080" });
    expect(r2.revoked_at.toISOString()).toBe(revokedR2At);
    expect(await row(feedAppr)).toMatchObject({ status: "APPROVED", decided_by: P.b, decided_by_source: "RECORDED" });
    expect(await row(rejected)).toMatchObject({ status: "REJECTED", decided_by: P.b, decided_by_source: "RECORDED" });
    expect(await row(PEND)).toMatchObject({ status: "PENDING", decided_by: null, decided_by_source: null });
    expect((await c.query("select to_jsonb(a) j from news_source_approvals a where id = $1", [feedAppr])).rows[0].j).toEqual({ ...preFeed, decided_by_source: "RECORDED" });
    // the corrections are audited (with the previous value); every earlier audit row is byte-identical; only migration-written rows are added; the chains verify
    const corr = (await c.query("select entity_id, actor_id, metadata from audit_events where event_type = 'db.approval.history_corrected' order by entity_id")).rows as Array<{ entity_id: string; actor_id: string; metadata: Record<string, unknown> }>;
    expect(corr.map((x) => x.entity_id).sort()).toEqual([R1, R2].sort());
    const c2 = corr.find((x) => x.entity_id === R2)!;
    expect(c2).toMatchObject({ actor_id: "migration_0081", metadata: { decidedBySource: "NOT_RECORDED", previousDecidedBy: P.a, decidedBy: null } });
    expect(corr.find((x) => x.entity_id === R1)?.metadata).toMatchObject({ decidedBySource: "AUDIT_TRAIL", decidedBy: P.b });
    expect((await c.query("select count(*)::int n, md5(coalesce(string_agg(to_jsonb(x)::text, '|' order by id), '')) h from audit_events x where id = any($1::uuid[])", [auditIds])).rows[0]).toEqual(preAudit);
    const added = new Set((await c.query("select event_type from audit_events where not (id = any($1::uuid[]))", [auditIds])).rows.map((r) => r.event_type as string));
    for (const t of added) expect(t.startsWith("ddl.") || t === "db.approval.history_corrected" || t === "security.baseline_updated" || t === "security.privileged_change" /* 0087 (later in the chain): the audit trail's own security change, recorded by the watch */, t).toBe(true);
    expect(added.has("security.baseline_updated")).toBe(true);
    const chains = await verifyAuditChains(c); expect(chains.ok, JSON.stringify(chains.firstFailure ?? null)).toBe(true);
    // the reviewed baseline matches the catalogue; all three event triggers fire ALWAYS; no security alert is open after a clean deployment
    const integ = (await c.query("select check_name, ok, detail from twins_security_integrity()")).rows as Array<{ check_name: string; ok: boolean; detail: string }>;
    expect(integ.filter((x) => !x.ok)).toEqual([]); expect(integ.length).toBeGreaterThan(50);
    expect((await c.query("select evtname, evtenabled from pg_event_trigger order by 1")).rows).toEqual([{ evtname: "twins_audit_ddl_watch", evtenabled: "A" }, { evtname: "twins_security_drop_watch", evtenabled: "A" }, { evtname: "twins_security_watch", evtenabled: "A" }]);
    expect((await c.query("select count(*)::int n from ops_alerts where rule_id like 'security.%' and state = 'OPEN'")).rows[0].n).toBe(0);
    expect((await c.query("select relrowsecurity, relforcerowsecurity from pg_class where oid = 'public.web_terms_evidence'::regclass")).rows[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
    await c.query(readFileSync("infrastructure/staging/app-role.sql", "utf8").replaceAll(':"app_role"', `"${APP}"`).replaceAll(":'app_role'", `'${APP}'`));
    const g = (await c.query("select table_name, string_agg(privilege_type, ',' order by privilege_type) p from information_schema.role_table_grants where grantee = $1 and table_name in ('web_terms_evidence', 'security_governed_objects') group by 1 order by 1", [APP])).rows;
    expect(g).toEqual([{ table_name: "security_governed_objects", p: "SELECT" }, { table_name: "web_terms_evidence", p: "INSERT,SELECT" }]);
    expect(ms).toBeLessThan(30_000);
    process.stdout.write(`[web] 0080 -> 0081 upgrade on a populated scratch database: ${ms} ms (migrator run incl. connect)\n`);
  }, 180_000);

  it("on the upgraded data: a decision (or its absence) is never rewritten; a website's terms are approved only with the decider's evidence; evidence is verified and append-only", async () => {
    await expect(bound(P.b, () => c.query("update news_source_approvals set decided_by = $2, decided_at = now() where id = $1", [R2, P.b]))).rejects.toThrow(/decision is never rewritten/);
    await expect(bound(P.b, () => c.query("update news_source_approvals set decided_by_source = 'RECORDED' where id = $1", [R1]))).rejects.toThrow(/decision is never rewritten/);
    // approval without evidence: refused; with the decider's evidence: allowed (rolled back)
    await expect(bound(P.b, () => c.query("update news_source_approvals set status = 'APPROVED', note = 'terms allow it' where id = $1", [PEND]))).rejects.toThrow(/needs the reviewed terms text/);
    const ev = (by: string, o: { text?: string; sha?: string; url?: string } = {}) => c.query("insert into web_terms_evidence (approval_id, user_id, instance_id, source_url, terms_text, terms_sha256, terms_version, reviewed_at, recorded_by) values ($1, $2, $3, $4, $5, $6, 'not stated', now() - interval '1 hour', $2) returning recorded_by, recorded_at", [PEND, by, W3, o.url ?? TERMS, o.text ?? TEXT, o.sha ?? sha(o.text ?? TEXT)]);
    await expect(bound(P.t, () => ev(P.t))).rejects.toThrow(/only an administrator records terms evidence/);
    await expect(bound(P.b, () => ev(P.b, { sha: "0".repeat(64) }))).rejects.toThrow(/SHA-256 does not match/);
    await expect(bound(P.b, () => ev(P.b, { url: "https://www.example.org/other-terms" }))).rejects.toThrow(/terms page the request names/);
    await expect(bound(P.b, () => ev(P.b, { text: "too short" }))).rejects.toThrow(/web_terms_text_check/);
    const ok = await bound(P.b, async () => { await ev(P.b); return (await c.query("update news_source_approvals set status = 'APPROVED', note = 'terms allow it' where id = $1 returning status, decided_by, decided_by_source", [PEND])).rows[0]; });
    expect(ok).toEqual({ status: "APPROVED", decided_by: P.b, decided_by_source: "RECORDED" });
    // the requester's own approval is still the second-administrator rule's business; another administrator's evidence does not count for the decider
    await expect(bound(P.a, async () => { await ev(P.a); return c.query("update news_source_approvals set status = 'APPROVED', note = 'own review' where id = $1", [PEND]); })).rejects.toThrow(/second administrator/);
    // append-only, also through the runtime role
    await bind(P.b); await ev(P.b); await c.query("update news_source_approvals set status = 'APPROVED', note = 'terms allow it' where id = $1", [PEND]); await c.query("commit");
    await expect(bound(P.b, () => c.query("update web_terms_evidence set terms_version = 'v2' where approval_id = $1", [PEND]))).rejects.toThrow();
    await expect(bound(P.b, () => c.query("delete from web_terms_evidence where approval_id = $1", [PEND]))).rejects.toThrow();
    await expect(asApp(P.b, () => c.query("update web_terms_evidence set terms_version = 'v2'"))).rejects.toThrow(/permission denied/);
    await expect(asApp(P.b, () => c.query("delete from web_terms_evidence"))).rejects.toThrow(/permission denied/);
    // evidence once the request is decided: refused
    await expect(bound(P.b, () => ev(P.b))).rejects.toThrow(/while the request is waiting|web_terms_evidence_one/);
    // who reads it: the connection's owner and administrators; nobody else
    expect(await asApp(P.a, async () => (await c.query("select terms_sha256 from web_terms_evidence")).rows)).toEqual([{ terms_sha256: sha(TEXT) }]);
    expect(await asApp(P.t, async () => (await c.query("select count(*)::int n from web_terms_evidence")).rows[0].n)).toBe(0);
  });

  it("privileged changes to governed objects are recorded in the hash-chained trail and alert, also in replica mode; the integrity check sees what event triggers cannot", async () => {
    const inTx = async <T>(fn: () => Promise<T>): Promise<T> => { await c.query("begin"); try { return await fn(); } finally { await c.query("rollback"); } };
    const last = async () => (await c.query("select event_type, metadata from audit_events where event_type like 'security.%' order by chain_index desc limit 1")).rows[0] as { event_type: string; metadata: Record<string, unknown> };
    const fails = async () => (await c.query("select check_name from twins_security_integrity() where not ok order by 1")).rows.map((r) => r.check_name as string);
    const alerts = async () => (await c.query("select rule_id, severity from ops_alerts where rule_id like 'security.%' and state = 'OPEN' order by 1")).rows;
    await inTx(async () => {
      await c.query("set local session_replication_role = replica");
      await c.query("alter table news_source_approvals disable trigger news_approvals_guard");
      const e = await last(); expect(e.event_type).toBe("security.privileged_change"); expect(e.metadata).toMatchObject({ replicationRole: "replica" });
      expect(JSON.stringify(e.metadata["integrityFailures"])).toContain("news_approvals_guard");
      expect(await fails()).toEqual(expect.arrayContaining(["always:news_source_approvals.news_approvals_guard", "trigger:news_source_approvals.news_approvals_guard"]));
      expect(await alerts()).toEqual([{ rule_id: "security.integrity_failed", severity: "CRITICAL" }, { rule_id: "security.privileged_change", severity: "WARNING" }]);
    });
    await inTx(async () => {
      await c.query("drop policy web_terms_ev_read on web_terms_evidence");
      expect((await last()).metadata).toMatchObject({ changes: [{ tag: "DROP", type: "policy", object: "web_terms_ev_read on public.web_terms_evidence" }] });
      expect(await fails()).toContain("policy:web_terms_evidence.web_terms_ev_read");
    });
    await inTx(async () => {
      await c.query("create or replace function public.twins_web_bound_admin() returns boolean language sql stable security definer set search_path = pg_catalog, pg_temp as $$ select true $$");
      expect((await last()).metadata).toMatchObject({ changes: [{ tag: "CREATE FUNCTION", object: "public.twins_web_bound_admin()" }] });
      expect(await fails()).toContain("function:public.twins_web_bound_admin()");
    });
    await inTx(async () => { // not observable by an event trigger: the integrity check reports it
      await c.query("alter event trigger twins_security_watch disable");
      expect(await fails()).toEqual(expect.arrayContaining(["event_trigger:twins_security_watch", "always:twins_security_watch"]));
    });
    await inTx(async () => { // the baseline is changed only through the rebaseline function, which audits it
      await expect(c.query("update security_governed_objects set expected = '{}'::jsonb")).rejects.toThrow(/only through twins_security_rebaseline/);
    });
    expect(await fails()).toEqual([]); expect(await alerts()).toEqual([]); // all of the above was rolled back
    const chains = await verifyAuditChains(c); expect(chains.ok).toBe(true);
  });
});
