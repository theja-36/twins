/**
 * Website governance, Phase 2 (migration 0080), END TO END on real PostgreSQL under the REAL runtime roles (API = app-role.sql, worker = app-role.sql + system-role.sql), with the REAL services and the local
 * fixture website (127.0.0.1; no internet). Proves:
 *   1. the owner's policy: a second administrator is required by default; only the platform owner changes it, with a reason; every version is kept; the database writes its own audit row;
 *   2. approvals: a request is born PENDING; a decision and a revocation are never rewritten, not even by direct SQL; revoking keeps who approved; the requester cannot approve their own website's terms
 *      (the database refuses it too) unless the platform owner turned the policy off;
 *   3. extraction rules: a version names its website and cannot be approved by its proposer; a second administrator decides it from the queue; a change of website (or of allowed domains alone)
 *      invalidates the approved and draft versions; stale rules are refused by the API and by the worker, including a job queued before the change;
 *   4. the admin queue shows each request's current website and refuses an outdated request; the history shows who approved and who revoked; the review door shows nothing to anyone but an administrator;
 *   5. the audit chains still verify, and the API role cannot alter them.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { requireTestDatabaseUrl } from "../targetConfig";
import { dbAs, dropRoles, roleFromScripts } from "../support/rolePools";
import { runWithSessionCredential } from "../../../packages/database/src/withUser";
import { verifyAuditChains } from "../../../packages/audit-chain/src/verify";
import { buildCatalogue } from "../../../apps/api/src/integrations/catalogue";
import { EnvelopeCipher, loadKeyRing } from "../../../apps/api/src/integrations/secretCipher";
import { IntegrationService } from "../../../apps/api/src/integrations/service";
import { createWebCrawlerAdapter } from "../../../apps/api/src/integrations/adapters/webCrawler";
import { NewsSourceService } from "../../../apps/api/src/news/sourceService";
import { usableRuleVersion, WebIntelService } from "../../../apps/api/src/web/webIntelService";
import { createWebTestGuard } from "../../../apps/api/src/web/fetchEligibility";
import { processWebCrawlJob, type WebCrawlDeps } from "../../../services/worker/src/webCrawl";
import { fixtureEgress } from "../../../packages/webintel/src/index";
import { startFixtureSite, type FixtureSite } from "../../support/webFixtureSite";

const sfx = randomBytes(3).toString("hex"), H = `news-${sfx}.fixture.test`, R = { app: `wg_app_${sfx}`, sys: `wg_sys_${sfx}` };
let o: pg.Client, app: ReturnType<typeof dbAs>, sys: ReturnType<typeof dbAs>, site: FixtureSite, integ: IntegrationService, news: NewsSourceService, web: WebIntelService, worker: WebCrawlDeps;
const U: Record<string, string> = {}, tok: Record<string, string> = {};
const as = <T>(k: string, fn: () => Promise<T>): Promise<T> => runWithSessionCredential(tok[k] as string, fn);
const q = async <T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> => (await o.query(text, params)).rows as T[];
const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined, child: () => quiet };
let key = 0; const k = (): string => `wg-${sfx}-${++key}`.padEnd(12, "0");
const rules = (start: string) => ({ schema: 1, discovery: { mode: "LISTING", startUrls: [start], linkSelector: "a[href]", articleUrlPattern: "/news/a\\d+\\.html$", maxArticlesPerRun: 20, recheckHours: 24 },
  fetch: { mode: "HTTP" }, extract: { title: [{ from: "meta", selector: "og:title" }, { from: "css", selector: "h1" }], publishedAt: [{ from: "meta", selector: "article:published_time" }] }, metadata: [], validation: { minTitleChars: 10, minBodyChars: 0, maxAgeDays: null }, politeness: { requestsPerMinute: 60, maxConcurrency: 1 } });
const site0 = (name: string, start = `https://${H}/news/`, domains = H) => ({ providerId: "web-crawler", name, config: { start_url: start, allowed_domains: domains, frequency_minutes: 60 } });
const terms = `https://${H}/terms`;
/** One statement through the API's runtime role, bound to a user's session, in its own transaction (rolled back). */
async function asApp(who: string, text: string, params: unknown[] = []): Promise<pg.QueryResult> {
  const c = await app.pool.connect();
  try { await c.query("begin"); await c.query("select twins_bind_session($1)", [tok[who]]); return await c.query(text, params); } finally { await c.query("rollback").catch(() => undefined); c.release(); }
}

beforeAll(async () => {
  o = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await o.connect();
  await roleFromScripts(o, R.app, ["app"]); await roleFromScripts(o, R.sys, ["app", "system"]);
  for (const [who, role] of [["a", "ADMIN"], ["b", "ADMIN"], ["t", "TRADER"]] as const) {
    U[who] = randomUUID(); await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)");
    await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', $3, true)", [U[who], `wg-${who}-${sfx}@example.com`, role]);
    if (who === "a") await o.query("insert into platform_super_admins (user_id, granted_by) values ($1, 'webGovernance.test')", [U[who]]); // the platform owner (the only one who changes the policy)
    await o.query("commit");
    tok[who] = "tws_" + randomBytes(32).toString("base64url");
    await o.query("insert into user_sessions (id, user_id, token_hash, created_at, expires_at) values (gen_random_uuid(), $1, $2, now(), now() + interval '1 hour')", [U[who], createHash("sha256").update(tok[who] as string).digest("hex")]);
  }
  site = await startFixtureSite({ host: H }); site.scheme = "https";
  app = dbAs(R.app, 4); sys = dbAs(R.sys, 4);
  const egressFor = (domains: readonly string[]) => fixtureEgress(site.hosts, { allowedDomains: domains });
  const cipher = new EnvelopeCipher(loadKeyRing({ TWINS_SECRET_KEYS: JSON.stringify({ k1: randomBytes(32).toString("base64") }), TWINS_SECRET_ACTIVE_KEY: "k1" }));
  news = new NewsSourceService({ db: app.db as never, cipher, webRulesApproved: async (u, id) => (await usableRuleVersion(app.db as never, u, id, egressFor)) !== null });
  integ = new IntegrationService({ db: app.db, catalogue: buildCatalogue({}, [createWebCrawlerAdapter({ egressFor })]), cipher, enableGuard: news.enableGuard, afterConfigure: news.afterConfigure, testGuard: createWebTestGuard(app.db as never), rateLimit: { max: 1000, windowMs: 1000 } });
  web = new WebIntelService({ db: app.db as never, queue: { add: async () => undefined }, egressFor, previewIntervalMs: 0 });
  worker = { db: sys.db, logger: quiet, egressFor, limits: { jobTimeoutMs: 30_000 }, retryPolicy: { baseMs: 1000, maxMs: 1000 } };
});
afterAll(async () => {
  // the policy is shared by the whole database: whatever a test did, leave the safe default
  if (U.a && !(await as("a", () => web.governance(U.a as string))).policy.requireSecondAdmin) await as("a", () => web.setGovernance(U.a as string, true, "restored by webGovernance.test cleanup"));
  await site?.close(); await app?.pool.end(); await sys?.pool.end(); await dropRoles(o, Object.values(R)); await o.end();
});
/** 0081: what the deciding administrator reviewed (the terms text as read on the terms page, its version, when) */
const TERMS_TEXT = "TERMS OF USE (fixture). Automated collection of headlines, links and short excerpts for research is permitted when robots.txt is respected. ".repeat(3);
const EV = () => ({ termsText: TERMS_TEXT, termsVersion: "fixture v1", reviewedAt: new Date(Date.now() - 60_000).toISOString() });
const runJob = (jobId: string) => processWebCrawlJob({ jobType: "web_crawl", jobId, ownerId: U.a as string }, worker);
const approveTerms = async (instanceId: string, termsUrl = terms) => { const r = await as("a", () => news.requestLicence(U.a as string, instanceId, { termsUrl })); await as("b", () => news.decide(U.b as string, r.approval.id, "APPROVED", "terms allow headline collection", EV())); return r.approval.id; };
const approveRules = async (instanceId: string, start = `https://${H}/news/`) => { const p = await as("a", () => web.propose(U.a as string, instanceId, { rules: rules(start), note: null, basedOnVersion: null })); await as("b", () => web.adminDecideRules(U.b as string, p.version.id, "APPROVED", "matches the site")); return p.version.id; };

describe("1. the owner's governance policy", () => {
  it("defaults to a second administrator; only the platform owner changes it, with a reason; every version is kept and audited by the database", async () => {
    const g = await as("a", () => web.governance(U.a as string)); expect(g.policy.requireSecondAdmin).toBe(true); expect(g.isPlatformOwner).toBe(true); expect(g.history.length).toBeGreaterThanOrEqual(1);
    expect((await as("b", () => web.governance(U.b as string))).isPlatformOwner).toBe(false);
    await expect(as("b", () => web.setGovernance(U.b as string, false, "another administrator tries"))).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect((await asApp("b", "update web_governance_policy set require_second_admin = false, change_reason = 'direct attempt by an administrator' where id = 1")).rowCount).toBe(0); // invisible for update: nothing changes
    await expect(asApp("t", "update web_governance_policy set require_second_admin = false, change_reason = 'direct attempt by a trader' where id = 1")).resolves.toMatchObject({ rowCount: 0 });
    await expect(as("a", () => web.setGovernance(U.a as string, false, "short"))).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(as("a", () => web.setGovernance(U.a as string, true, "no change requested here"))).rejects.toMatchObject({ code: "CONFLICT", reasons: ["unchanged"] });
    const before = g.policy.version, off = await as("a", () => web.setGovernance(U.a as string, false, "single-operator test run: the owner approves"));
    expect(off.policy).toMatchObject({ requireSecondAdmin: false, version: before + 1, updatedBySelf: true, changeReason: "single-operator test run: the owner approves" });
    expect(off.history[0]).toMatchObject({ version: before + 1, requireSecondAdmin: false, changedBySelf: true });
    const ev = (await q<{ actor_id: string; metadata: Record<string, unknown> }>("select actor_id, metadata from audit_events where event_type = 'db.web_governance.policy_changed' order by created_at desc, id desc limit 1"))[0];
    expect(ev?.actor_id).toBe(U.a); expect(ev?.metadata).toMatchObject({ version: before + 1, requireSecondAdmin: false, previous: true });
    const on = await as("a", () => web.setGovernance(U.a as string, true, "restored: a second administrator approves again")); expect(on.policy).toMatchObject({ requireSecondAdmin: true, version: before + 2 });
    // the history is append-only: written only by a policy change, never rewritten (not even by the database owner)
    await expect(o.query("update web_governance_policy_history set require_second_admin = false where version = $1", [before + 1])).rejects.toThrow();
    await expect(o.query("delete from web_governance_policy_history where version = $1", [before + 1])).rejects.toThrow();
    await expect(asApp("a", "insert into web_governance_policy_history (version, require_second_admin, changed_at) values (99999, false, now())")).rejects.toThrow(/written only by a policy change/);
    await expect(o.query("delete from web_governance_policy where id = 1")).rejects.toThrow(/never deleted/);
  });
});

describe("2. approvals: immutable decisions, revocation kept apart", () => {
  let S = "", A1 = "";
  it("direct SQL through the API role: no approved-at-birth row, no self-approval of a website's terms, no rewrite of a decision or a revocation, no delete", async () => {
    S = (await as("a", () => integ.create(U.a as string, site0("Immutable site")))).instance.id;
    A1 = (await as("a", () => news.requestLicence(U.a as string, S, { termsUrl: terms }))).approval.id;
    await expect(asApp("a", "insert into news_source_approvals (user_id, instance_id, kind, subject, status, decided_at, decided_by) values ($1, $2, 'LICENCE', 'web-crawl', 'APPROVED', now(), $1)", [U.a, S])).rejects.toThrow(/created PENDING and undecided/);
    await expect(asApp("a", "update news_source_approvals set status = 'APPROVED', note = 'approving my own' where id = $1", [A1])).rejects.toThrow(/second administrator must approve/); // the database itself
    await expect(as("a", () => news.decide(U.a as string, A1, "APPROVED", "approving my own request", EV()))).rejects.toMatchObject({ code: "CONFLICT", reasons: ["second_admin_required"] });
    await as("b", () => news.decide(U.b as string, A1, "APPROVED", "section 4 allows headline aggregation", EV()));
    for (const who of ["a", "b"]) {
      await expect(asApp(who, "update news_source_approvals set decided_by = $2 where id = $1", [A1, U.a])).rejects.toThrow(/decision is never rewritten/);
      await expect(asApp(who, "update news_source_approvals set note = 'rewritten note' where id = $1", [A1])).rejects.toThrow(/decision is never rewritten/);
      await expect(asApp(who, "update news_source_approvals set decided_at = now() - interval '1 day' where id = $1", [A1])).rejects.toThrow(/decision is never rewritten/);
      await expect(asApp(who, "update news_source_approvals set status = 'REJECTED' where id = $1", [A1])).rejects.toThrow(/illegal approval status change/);
    }
    await expect(o.query("update news_source_approvals set decided_by = $2 where id = $1", [A1, U.a])).rejects.toThrow(/decision is never rewritten/); // not even the database owner
    await expect(asApp("a", "delete from news_source_approvals where id = $1", [A1])).rejects.toThrow();
    // revocation: by the owner, with a reason; who approved is kept
    const rv = await as("a", () => news.revokeApprovalFor(U.a as string, A1, S, "the terms page changed"));
    expect(rv).toMatchObject({ status: "REVOKED", decidedBySelf: false, decidedByRef: (U.b as string).slice(0, 8), revokedBySelf: true, revokedByRef: (U.a as string).slice(0, 8), revocationReason: "the terms page changed", note: "section 4 allows headline aggregation" });
    expect(rv).not.toHaveProperty("revokedBy"); expect(rv).not.toHaveProperty("decidedBy");
    const row = (await q<{ decided_by: string; revoked_by: string; revocation_reason: string; decided_at: Date; revoked_at: Date }>("select decided_by, revoked_by, revocation_reason, decided_at, revoked_at from news_source_approvals where id = $1", [A1]))[0];
    expect(row).toMatchObject({ decided_by: U.b, revoked_by: U.a, revocation_reason: "the terms page changed" }); expect(row && row.revoked_at >= row.decided_at).toBe(true);
    await expect(asApp("a", "update news_source_approvals set revocation_reason = 'another reason' where id = $1", [A1])).rejects.toThrow(/revocation is never rewritten/);
    await expect(asApp("b", "update news_source_approvals set revoked_by = $2 where id = $1", [A1, U.b])).rejects.toThrow(/revocation is never rewritten/);
    await expect(asApp("a", "update news_source_approvals set status = 'APPROVED' where id = $1", [A1])).rejects.toThrow(/illegal approval status change/);
    const db = await q<{ event_type: string; actor_id: string }>("select event_type, actor_id from audit_events where entity_id = $1 and event_type like 'db.approval.%' order by created_at, id", [A1]);
    expect(db.map((e) => [e.event_type, e.actor_id])).toEqual([["db.approval.approved", U.b], ["db.approval.revoked", U.a]]);
  });
  it("with the policy turned off by the platform owner the requester may approve their own website's terms, recorded as their own; turned on again, it is refused again", async () => {
    const S2 = (await as("a", () => integ.create(U.a as string, site0("Owner-only site")))).instance.id, r = await as("a", () => news.requestLicence(U.a as string, S2, { termsUrl: terms }));
    await as("a", () => web.setGovernance(U.a as string, false, "single operator: the owner may approve"));
    try {
      expect(await as("a", () => news.decide(U.a as string, r.approval.id, "APPROVED", "own review of the terms page", EV()))).toMatchObject({ status: "APPROVED", decidedBySelf: true });
      expect((await q("select metadata from audit_events where event_type = 'NEWS_APPROVAL_APPROVED' and entity_id = $1", [r.approval.id]))[0]?.["metadata"]).toMatchObject({ ownRequest: true });
      expect((await q("select metadata from audit_events where event_type = 'db.approval.approved' and entity_id = $1", [r.approval.id]))[0]?.["metadata"]).toMatchObject({ ownRequest: true });
    } finally { await as("a", () => web.setGovernance(U.a as string, true, "second administrator required again")); }
    const S3 = (await as("a", () => integ.create(U.a as string, site0("Owner-only site 2")))).instance.id, r3 = await as("a", () => news.requestLicence(U.a as string, S3, { termsUrl: terms }));
    await expect(as("a", () => news.decide(U.a as string, r3.approval.id, "APPROVED", "own review of the terms page", EV()))).rejects.toMatchObject({ code: "CONFLICT", reasons: ["second_admin_required"] });
  });
});

describe("3. extraction rules bound to the website", () => {
  it("a version names its website and cannot be approved by its proposer; a second administrator decides it from the queue; what it names never changes", async () => {
    const S = (await as("a", () => integ.create(U.a as string, site0("Rules site")))).instance.id;
    await approveTerms(S); // Phase 2.1: proposing rules previews the live site, which waits for the terms
    await expect(asApp("a", "insert into web_source_rule_versions (user_id, instance_id, version, rules, rules_sha256) values ($1, $2, 1, '{}'::jsonb, $3)", [U.a, S, "a".repeat(64)])).rejects.toThrow(/names the website/);
    const p = await as("a", () => web.propose(U.a as string, S, { rules: rules(`https://${H}/news/`), note: "first rules", basedOnVersion: null }));
    expect(p.version).toMatchObject({ status: "DRAFT", siteStartUrl: `https://${H}/news/`, siteAllowedDomains: [H], createdBySelf: true, stale: false });
    await expect(asApp("a", "update web_source_rule_versions set status = 'APPROVED' where id = $1", [p.version.id])).rejects.toThrow(/second administrator must approve/);
    await expect(as("a", () => web.decide(U.a as string, S, p.version.id, "APPROVED", null))).rejects.toMatchObject({ code: "CONFLICT", reasons: ["second_admin_required"] });
    const mine = (await as("a", () => web.adminRules(U.a as string))).versions.find((v) => v.id === p.version.id), theirs = (await as("b", () => web.adminRules(U.b as string))).versions.find((v) => v.id === p.version.id);
    expect(mine).toMatchObject({ ownProposal: true, approvable: false, blockedReason: "SECOND_ADMIN_REQUIRED" });
    expect(theirs).toMatchObject({ ownProposal: false, ownConnection: false, approvable: true, blockedReason: null, stale: false, connection: { id: S, name: "Rules site", startUrl: `https://${H}/news/`, allowedDomains: [H] } });
    await expect(as("a", () => web.adminDecideRules(U.a as string, p.version.id, "APPROVED", null))).rejects.toMatchObject({ code: "CONFLICT", reasons: ["second_admin_required"] });
    expect((await as("b", () => web.adminDecideRules(U.b as string, p.version.id, "APPROVED", "matches the site"))).version).toMatchObject({ status: "APPROVED" });
    expect(await as("a", () => usableRuleVersion(app.db as never, U.a as string, S))).not.toBeNull();
    const v = (await q<{ decided_by: string; created_by: string }>("select decided_by, created_by from web_source_rule_versions where id = $1", [p.version.id]))[0]; expect(v).toEqual({ decided_by: U.b, created_by: U.a });
    for (const sqlText of ["update web_source_rule_versions set site_start_url = 'https://evil.example/' where id = $1", "update web_source_rule_versions set site_allowed_domains = '{evil.example}' where id = $1"])
      await expect(asApp("a", sqlText, [p.version.id])).rejects.toThrow(/never changes/);
    await expect(asApp("b", "update web_source_rule_versions set decided_by = $2 where id = $1", [p.version.id, U.a])).rejects.toThrow(/recorded once/);
    expect((await q("select event_type, actor_id from audit_events where entity_id = $1 and event_type = 'db.web_rules.approved'", [p.version.id]))[0]).toMatchObject({ actor_id: U.b });
  });
  it("a change of allowed domains invalidates the approved and draft versions (kept, with who and why); a job queued before the change does not run; the API refuses the stale rules", async () => {
    const S = (await as("a", () => integ.create(U.a as string, site0("Queued site")))).instance.id;
    await approveTerms(S); const V = await approveRules(S); expect((await as("a", () => integ.test(U.a as string, S))).result.ok).toBe(true);
    expect((await as("a", () => integ.enable(U.a as string, S))).dimensions.admin).toBe("ENABLED");
    const job = await as("a", () => web.crawlNow(U.a as string, S, k())); expect(job.created).toBe(true); // queued, not run yet
    const d2 = await as("a", () => web.propose(U.a as string, S, { rules: rules(`https://${H}/news/`), note: "a second draft", basedOnVersion: 1 }));
    await as("a", () => integ.configure(U.a as string, S, { start_url: `https://${H}/news/`, allowed_domains: `${H}, extra-${sfx}.fixture.test`, frequency_minutes: 60 }));
    const vs = (await as("a", () => web.versions(U.a as string, S))).versions;
    for (const id of [V, d2.version.id]) expect(vs.find((x) => x.id === id)).toMatchObject({ status: "INVALIDATED", invalidatedBySelf: true, invalidationReason: expect.stringMatching(/^website changed: .*extra-/) });
    expect(vs.find((x) => x.id === V)).toMatchObject({ decidedByRef: (U.b as string).slice(0, 8) }); // who approved is kept
    expect(await as("a", () => usableRuleVersion(app.db as never, U.a as string, S))).toBeNull();
    await o.query("update integration_instances set admin_state = 'ENABLED' where id = $1", [S]); // the settings change switched it off; switched on directly so the worker reaches the rules check
    expect(await runJob(job.job.id)).toBe("completed"); expect((await q("select outcome from web_crawl_jobs where id = $1", [job.job.id]))[0]?.["outcome"]).toBe("RULES_NOT_APPROVED");
    await o.query("update integration_instances set admin_state = 'DISABLED' where id = $1", [S]);
    await expect(as("a", () => web.crawlNow(U.a as string, S, k()))).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(asApp("a", "update web_source_rule_versions set invalidation_reason = 'rewritten' where id = $1", [V])).rejects.toThrow(/recorded once/);
    await expect(asApp("b", "update web_source_rule_versions set status = 'APPROVED' where id = $1", [V])).rejects.toThrow(/not allowed/);
    expect((await q("select metadata from audit_events where event_type = 'WEB_RULES_INVALIDATED' and entity_id = $1", [S]))[0]?.["metadata"]).toMatchObject({ reason: "website_changed" });
    expect((await q<{ actor_id: string }>("select actor_id from audit_events where entity_id = any($1::uuid[]) and event_type = 'db.web_rules.invalidated'", [[V, d2.version.id]])).map((r) => r.actor_id)).toEqual([U.a, U.a]);
    await as("a", () => integ.test(U.a as string, S)).catch(() => undefined);
    await expect(as("a", () => integ.enable(U.a as string, S))).rejects.toMatchObject({ code: "CONFLICT" }); // neither the terms nor the rules count for the new allowlist
  });
  it("a draft written for another website is refused by every decision path and flagged in the queue; the worker refuses rules whose website no longer matches", async () => {
    const S = (await as("a", () => integ.create(U.a as string, site0("Moved site")))).instance.id;
    await approveTerms(S); const V = await approveRules(S); await o.query("update integration_instances set admin_state = 'ENABLED' where id = $1", [S]);
    const job = await as("a", () => web.crawlNow(U.a as string, S, k()));
    const d = await as("a", () => web.propose(U.a as string, S, { rules: rules(`https://${H}/news/`), note: "draft", basedOnVersion: 1 }));
    await o.query("update integration_instances set config = jsonb_set(config, '{start_url}', to_jsonb($2::text)) where id = $1", [S, `https://${H}/markets/`]); // changed past the hook, for this check only
    await expect(as("a", () => web.decide(U.a as string, S, d.version.id, "APPROVED", null))).rejects.toMatchObject({ code: "CONFLICT", reasons: ["stale_rules"] });
    await expect(as("b", () => web.adminDecideRules(U.b as string, d.version.id, "APPROVED", null))).rejects.toMatchObject({ code: "CONFLICT", reasons: ["stale_rules"] });
    expect((await as("b", () => web.adminRules(U.b as string))).versions.find((v) => v.id === d.version.id)).toMatchObject({ stale: true, approvable: false, blockedReason: "OUTDATED" });
    expect((await as("a", () => web.versions(U.a as string, S))).versions.find((v) => v.id === V)).toMatchObject({ status: "APPROVED", stale: true });
    expect(await runJob(job.job.id)).toBe("completed"); expect((await q("select outcome from web_crawl_jobs where id = $1", [job.job.id]))[0]?.["outcome"]).toBe("RULES_STALE");
    await expect(as("b", () => web.adminDecideRules(U.b as string, d.version.id, "REJECTED", "written for the old start page"))).resolves.toMatchObject({ version: { status: "REJECTED" } }); // rejecting is always possible
  });
});

describe("4. the admin queue", () => {
  it("shows each request's current website; an outdated request cannot be approved; the history shows who approved and who revoked; the review door shows nothing to a non-administrator", async () => {
    const S = (await as("a", () => integ.create(U.a as string, site0("Queue site")))).instance.id, r = await as("a", () => news.requestLicence(U.a as string, S, { termsUrl: terms }));
    const forB = (await as("b", () => news.pendingForAdmin(U.b as string))).find((x) => x.id === r.approval.id), forA = (await as("a", () => news.pendingForAdmin(U.a as string))).find((x) => x.id === r.approval.id);
    expect(forB).toMatchObject({ outdated: false, approvable: true, blockedReason: null, requestedBySelf: false, site: { name: "Queue site", startUrl: `https://${H}/news/`, allowedDomains: [H], adminState: "DISABLED" } });
    expect(forA).toMatchObject({ approvable: false, blockedReason: "SECOND_ADMIN_REQUIRED", requestedBySelf: true });
    await o.query("update integration_instances set config = jsonb_set(config, '{start_url}', to_jsonb($2::text)) where id = $1", [S, `https://${H}/markets/`]); // changed past the hook
    expect((await as("b", () => news.pendingForAdmin(U.b as string))).find((x) => x.id === r.approval.id)).toMatchObject({ outdated: true, approvable: false, blockedReason: "OUTDATED", site: { startUrl: `https://${H}/markets/` } });
    await expect(as("b", () => news.decide(U.b as string, r.approval.id, "APPROVED", "terms allow headline collection", EV()))).rejects.toMatchObject({ code: "CONFLICT", reasons: ["outdated_request"] });
    expect(await as("b", () => news.decide(U.b as string, r.approval.id, "REJECTED", "made for an older start page"))).toMatchObject({ status: "REJECTED" });
    const hist = await as("b", () => news.webTermsHistory(U.b as string));
    const revoked = hist.find((x) => x.status === "REVOKED" && x.revocationReason === "the terms page changed");
    expect(revoked).toMatchObject({ decidedBySelf: true, revokedBySelf: false, revokedByRef: (U.a as string).slice(0, 8), note: "section 4 allows headline aggregation" });
    expect(hist.find((x) => x.id === r.approval.id)).toMatchObject({ status: "REJECTED", decidedBySelf: true, note: "made for an older start page" });
    // the review door: an active administrator sees the website connections; a trader and an unbound session see nothing
    expect((await asApp("b", "select * from twins_web_review_sites() where instance_id = $1", [S])).rowCount).toBe(1);
    expect((await asApp("t", "select * from twins_web_review_sites()")).rowCount).toBe(0);
    const c = await app.pool.connect(); try { expect((await c.query("select * from twins_web_review_sites()")).rowCount).toBe(0); } finally { c.release(); }
    const ex = await q<{ g: boolean }>("select has_function_privilege($1, 'public.twins_web_review_sites()', 'EXECUTE') as g", ["twins_auth"]).catch(() => [{ g: false }]); expect(ex[0]?.g ?? false).toBe(false);
  });
});

describe("5. audit integrity", () => {
  it("every audit chain still verifies after the governance writes; the API role cannot alter or delete an audit row", async () => {
    const report = await verifyAuditChains(o); expect(report.failures).toEqual([]); expect(report.ok).toBe(true);
    await expect(asApp("a", "update audit_events set actor_id = 'someone else' where event_type like 'db.approval.%'")).rejects.toThrow(/permission denied/);
    await expect(asApp("a", "delete from audit_events where event_type like 'db.approval.%'")).rejects.toThrow(/permission denied/);
    await expect(o.query("update audit_events set actor_id = 'someone else' where id = (select id from audit_events where event_type like 'db.approval.%' limit 1)")).rejects.toThrow(); // not even the database owner
  });
});
