/**
 * Web Intelligence END TO END on real PostgreSQL, under the REAL least-privilege roles (API = app-role.sql, worker = app-role.sql + system-role.sql), with the REAL services and the REAL Crawlee engine crawling a LOCAL
 * fixture website (127.0.0.1; the test egress policy carries production-shaped https URLs to it). No internet access, no paid call. Proves, in order:
 *   1. a website connection cannot be enabled before BOTH the website's terms (existing licence approval) and its extraction rules are approved by an administrator; preview; propose (baseline captured); approve;
 *   2. crawl now -> durable job row -> worker claim -> Crawlee crawl -> evidence in the EXISTING news_evidence ledger with provenance; the run, its links and per-fetch observations;
 *   3. incremental re-crawl (conditional requests, nothing duplicated) and a page that changes after it became evidence (recorded, evidence untouched);
 *   4. a changed site HOLDS the source; the approved rules are never changed; resume needs an administrator;
 *   5. 429 -> retries with backoff -> DEAD_LETTER; retry-now, replay (a new job naming the original), cancel;
 *   6. a dead worker's lease is recovered by the reconciler door; due sources are scheduled by the loop;
 *   7. tenancy: another administrator sees and changes none of it; the doors are the worker's only; rule versions are immutable.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { requireTestDatabaseUrl } from "../targetConfig";
import { dbAs, dropRoles, roleFromScripts } from "../support/rolePools";
import { runWithSessionCredential } from "../../../packages/database/src/withUser";
import { claimCrawlJob, webDueSources } from "../../../packages/database/src/index";
import { buildCatalogue } from "../../../apps/api/src/integrations/catalogue";
import { EnvelopeCipher, loadKeyRing } from "../../../apps/api/src/integrations/secretCipher";
import { IntegrationService } from "../../../apps/api/src/integrations/service";
import { createWebCrawlerAdapter } from "../../../apps/api/src/integrations/adapters/webCrawler";
import { NewsSourceService } from "../../../apps/api/src/news/sourceService";
import { usableRuleVersion, WebIntelService } from "../../../apps/api/src/web/webIntelService";
import { createWebTestGuard } from "../../../apps/api/src/web/fetchEligibility";
import { processWebCrawlJob, webCrawlPass, type WebCrawlDeps } from "../../../services/worker/src/webCrawl";
import { fixtureEgress } from "../../../packages/webintel/src/index";
import { startFixtureSite, type FixtureSite } from "../../support/webFixtureSite";

const sfx = randomBytes(3).toString("hex"), H = `news-${sfx}.fixture.test`, R = { app: `wi_app_${sfx}`, sys: `wi_sys_${sfx}` };
let o: pg.Client, app: ReturnType<typeof dbAs>, sys: ReturnType<typeof dbAs>, site: FixtureSite, integ: IntegrationService, news: NewsSourceService, web: WebIntelService, worker: WebCrawlDeps;
const U: Record<string, string> = {}, tok: Record<string, string> = {}, queued: Array<{ data: Record<string, unknown>; opts: Record<string, unknown> }> = [];
const as = <T>(k: string, fn: () => Promise<T>): Promise<T> => runWithSessionCredential(tok[k] as string, fn);
const q = async <T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> => (await o.query(text, params)).rows as T[];
const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined, child: () => quiet };
let key = 0; const k = (): string => `wi-${sfx}-${++key}`.padEnd(12, "0");
const rules = (start: string, over: Record<string, unknown> = {}) => ({ schema: 1, discovery: { mode: "LISTING", startUrls: [start], linkSelector: "a[href]", articleUrlPattern: "/news/a\\d+\\.html$", maxArticlesPerRun: 20, recheckHours: 24 },
  fetch: { mode: "HTTP" }, extract: { title: [{ from: "meta", selector: "og:title" }, { from: "css", selector: "h1" }], publishedAt: [{ from: "meta", selector: "article:published_time" }], summary: [{ from: "meta", selector: "description" }] },
  metadata: [{ key: "category", rule: [{ from: "css", selector: ".category" }] }], validation: { minTitleChars: 10, minBodyChars: 0, maxAgeDays: null }, politeness: { requestsPerMinute: 60, maxConcurrency: 2 }, ...over });
/** 0081: what the deciding administrator reviewed (the terms text as read on the terms page, its version, when) */
const TERMS_TEXT = "TERMS OF USE (fixture). Automated collection of headlines, links and short excerpts for research is permitted when robots.txt is respected and the rate limits are kept. ".repeat(3);
const EV = () => ({ termsText: TERMS_TEXT, termsVersion: "fixture v1", reviewedAt: new Date(Date.now() - 60_000).toISOString() });
let S1 = "", S2 = "", V1 = "", JOB1 = "";

beforeAll(async () => {
  o = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await o.connect();
  await roleFromScripts(o, R.app, ["app"]); await roleFromScripts(o, R.sys, ["app", "system"]);
  for (const who of ["a", "b"]) {
    U[who] = randomUUID(); await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)");
    await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', 'ADMIN', true)", [U[who], `wi-${who}-${sfx}@example.com`]); await o.query("commit");
    tok[who] = "tws_" + randomBytes(32).toString("base64url");
    await o.query("insert into user_sessions (id, user_id, token_hash, created_at, expires_at) values (gen_random_uuid(), $1, $2, now(), now() + interval '1 hour')", [U[who], createHash("sha256").update(tok[who] as string).digest("hex")]);
  }
  site = await startFixtureSite({ host: H }); site.scheme = "https";
  app = dbAs(R.app, 4); sys = dbAs(R.sys, 4);
  const egressFor = (domains: readonly string[]) => fixtureEgress(site.hosts, { allowedDomains: domains });
  const cipher = new EnvelopeCipher(loadKeyRing({ TWINS_SECRET_KEYS: JSON.stringify({ k1: randomBytes(32).toString("base64") }), TWINS_SECRET_ACTIVE_KEY: "k1" }));
  news = new NewsSourceService({ db: app.db as never, cipher, webRulesApproved: async (u, id) => (await usableRuleVersion(app.db as never, u, id, egressFor)) !== null });
  integ = new IntegrationService({ db: app.db, catalogue: buildCatalogue({}, [createWebCrawlerAdapter({ egressFor })]), cipher, enableGuard: news.enableGuard, afterConfigure: news.afterConfigure, testGuard: createWebTestGuard(app.db as never), rateLimit: { max: 1000, windowMs: 1000 } });
  web = new WebIntelService({ db: app.db as never, queue: { add: async (_n, data, opts) => { queued.push({ data: data as Record<string, unknown>, opts }); } }, egressFor, previewIntervalMs: 0 });
  worker = { db: sys.db, logger: quiet, egressFor, limits: { jobTimeoutMs: 30_000 }, retryPolicy: { baseMs: 1000, maxMs: 1000 } };
});
afterAll(async () => { await site?.close(); await app?.pool.end(); await sys?.pool.end(); await dropRoles(o, Object.values(R)); await o.end(); });

const runJob = (jobId: string, owner = U.a as string) => processWebCrawlJob({ jobType: "web_crawl", jobId, ownerId: owner }, worker);

describe("1. a website source: terms and rules approved by an administrator before it can run", () => {
  it("create, test, refuse to enable, approve the terms, preview, propose (baseline), approve the rules, enable", async () => {
    const c = await as("a", () => integ.create(U.a as string, { providerId: "web-crawler", name: "RBI notes", config: { start_url: `https://${H}/news/`, allowed_domains: H, frequency_minutes: 60, keywords: "rbi" } }));
    S1 = c.instance.id; expect(c.instance.dimensions.config).toBe("CONFIGURED");
    // Phase 2.1: before its terms are approved TWINS sends the website nothing: the test is recorded as failed without a request, a preview and a proposal are refused, and every refusal is audited
    const hits0 = site.hits.length;
    const t0 = await as("a", () => integ.test(U.a as string, S1)); expect(t0.result).toMatchObject({ ok: false, errorCode: "PERMISSION_DENIED", latencyMs: 0, evidence: { webCheck: "TERMS_NOT_APPROVED" } });
    await expect(as("a", () => web.preview(U.a as string, S1, { rules: rules(`https://${H}/news/`) }))).rejects.toMatchObject({ code: "CONFLICT", reasons: ["terms_not_approved"] });
    await expect(as("a", () => web.propose(U.a as string, S1, { rules: rules(`https://${H}/news/`), note: null, basedOnVersion: null }))).rejects.toMatchObject({ code: "CONFLICT", reasons: ["terms_not_approved"] });
    expect(site.hits.length).toBe(hits0);
    expect((await q("select metadata->>'purpose' p, metadata->>'reason' r from audit_events where event_type = 'WEB_FETCH_REFUSED' and entity_id = $1 order by chain_index", [S1])).map((r) => `${r["p"]}:${r["r"]}`)).toEqual(["test:TERMS_NOT_APPROVED", "preview:TERMS_NOT_APPROVED", "propose:TERMS_NOT_APPROVED"]);
    await expect(as("a", () => integ.enable(U.a as string, S1))).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(as("a", () => news.requestLicence(U.a as string, S1))).rejects.toMatchObject({ code: "VALIDATION" }); // a website's terms request must name the terms page
    const lic = await as("a", () => news.requestLicence(U.a as string, S1, { termsUrl: `https://${H}/terms` })); expect(lic.approval).toMatchObject({ kind: "LICENCE", subject: "web-crawl", status: "PENDING", permittedInput: { startUrl: `https://${H}/news/`, allowedDomains: [H], connectionName: "RBI notes", termsUrl: `https://${H}/terms` } });
    await expect(as("a", () => news.decide(U.a as string, lic.approval.id, "APPROVED", "terms reviewed: automated collection of headlines permitted", EV()))).rejects.toMatchObject({ code: "CONFLICT", reasons: ["second_admin_required"] }); // 0080 default policy
    await as("b", () => news.decide(U.b as string, lic.approval.id, "APPROVED", "terms reviewed: automated collection of headlines permitted", EV()));
    // approved with the reviewed terms on record: now the website may be contacted
    const t = await as("a", () => integ.test(U.a as string, S1)); expect(t.result).toMatchObject({ ok: true, authenticated: true, receivingData: null }); expect(site.hits.length).toBeGreaterThan(hits0);
    await expect(as("a", () => integ.enable(U.a as string, S1))).rejects.toMatchObject({ code: "CONFLICT", reasons: ["RULES_APPROVAL_REQUIRED"] });
    // invalid rules are refused with reasons, never stored
    const badPreview = await as("a", () => web.preview(U.a as string, S1, { rules: rules("https://elsewhere.fixture.test/news/", { politeness: { requestsPerMinute: 500, maxConcurrency: 1 } }) }));
    expect(badPreview.result).toBeNull(); expect(badPreview.issues.map((i) => i.code).sort()).toEqual(["BAD_LIMIT", "URL_HOST_NOT_ALLOWED"]);
    const pv = await as("a", () => web.preview(U.a as string, S1, { rules: rules(`https://${H}/news/`) }));
    expect(pv.issues).toEqual([]); expect(pv.result?.items.map((i) => i.fields["title"]?.value)).toEqual(expect.arrayContaining(["RBI policy note number 1 for markets"]));
    expect(pv.result?.feedHint).toBe(`https://${H}/feed.xml`); // the site offers a feed: the screen recommends the RSS source
    expect(Number((await q("select count(*)::int n from news_evidence e join news_sources s on s.id = e.news_source_id where s.name = $1", [`web:${H}`]))[0]?.["n"])).toBe(0); // a preview writes no evidence
    const p = await as("a", () => web.propose(U.a as string, S1, { rules: rules(`https://${H}/news/`), note: "first rules", basedOnVersion: null }));
    expect(p.version).toMatchObject({ version: 1, status: "DRAFT" }); expect(p.baselineCaptured).toBe(true); V1 = p.version.id;
    expect(p.version.baseline).toMatchObject({ found: { title: true, publishedAt: true } });
    await expect(as("a", () => web.propose(U.a as string, S1, { rules: rules(`https://${H}/news/`), note: null, basedOnVersion: 1 }))).rejects.toMatchObject({ code: "CONFLICT", reasons: ["draft_exists"] });
    await expect(as("a", () => web.decide(U.a as string, S1, V1, "APPROVED", "matches the site"))).rejects.toMatchObject({ code: "CONFLICT", reasons: ["second_admin_required"] });
    const d = await as("b", () => web.adminDecideRules(U.b as string, V1, "APPROVED", "matches the site")); expect(d.version.status).toBe("APPROVED");
    const en = await as("a", () => integ.enable(U.a as string, S1)); expect(en.dimensions.admin).toBe("ENABLED");
    expect((await q("select event_type from audit_events where entity_id = $1 and event_type like 'WEB_%' order by created_at", [S1])).map((r) => r["event_type"])).toEqual(expect.arrayContaining(["WEB_RULES_PREVIEWED", "WEB_RULES_PROPOSED", "WEB_RULES_APPROVED"]));
  });
});

describe("2. crawl now: durable job -> worker -> Crawlee -> the existing evidence ledger", () => {
  it("the job row is written first and queued; the same key is idempotent; one open job per source", async () => {
    const key1 = k(), r = await as("a", () => web.crawlNow(U.a as string, S1, key1)); JOB1 = r.job.id;
    expect(r).toMatchObject({ created: true, reason: "CREATED", queued: true }); expect(r.job).toMatchObject({ status: "PENDING", trigger: "MANUAL", attemptCount: 0 });
    expect(queued.at(-1)?.data).toEqual({ jobType: "web_crawl", jobId: JOB1, ownerId: U.a });
    expect((await as("a", () => web.crawlNow(U.a as string, S1, key1)))).toMatchObject({ created: false, reason: "SAME_KEY" });
    expect((await as("a", () => web.crawlNow(U.a as string, S1, k())))).toMatchObject({ created: false, reason: "OPEN_JOB", job: { id: JOB1 } });
  });
  it("the worker claims and crawls; evidence carries its provenance; run, links and per-fetch observations are recorded", async () => {
    expect(await runJob(JOB1)).toBe("completed");
    expect(await runJob(JOB1)).toBe("not_claimable"); // a re-delivered queue job is a harmless no-op
    const job = (await as("a", () => web.job(U.a as string, JOB1)));
    expect(job.job).toMatchObject({ status: "COMPLETED", outcome: "SUCCEEDED", attemptCount: 1 }); expect(job.job.stats).toMatchObject({ inserted: 3, duplicates: 0 });
    const ev = await q<{ headline: string; source_url: string; source_timestamp: Date; raw_payload: Record<string, unknown> }>("select e.headline, e.source_url, e.source_timestamp, e.raw_payload from news_evidence e join news_sources s on s.id = e.news_source_id where s.name = $1 order by e.source_url", [`web:${H}`]);
    expect(ev.map((e) => e.source_url)).toEqual([`https://${H}/news/a1.html`, `https://${H}/news/a2.html`, `https://${H}/news/a3.html`]);
    expect(ev[0]?.headline).toBe("RBI policy note number 1 for markets"); expect(new Date(ev[0]!.source_timestamp).toISOString()).toBe("2026-11-20T09:01:00.000Z");
    expect(ev[0]?.raw_payload).toMatchObject({ collector: "twins-web-intel", sourceId: S1, jobId: JOB1, attempt: 1, ruleVersion: 1, extractorVersion: "twins-webintel/1", fetchMode: "HTTP", provenance: "FIXTURE", publishedFrom: "rule:0", httpStatus: 200, metadata: { category: "Monetary policy" } });
    expect(String(ev[0]?.raw_payload["contentSha256"])).toMatch(/^[0-9a-f]{64}$/); expect(String(ev[0]?.raw_payload["bodySha256"])).toMatch(/^[0-9a-f]{64}$/);
    // Phase 3 (Part D): each NEW evidence row was annotated at ingest by the existing entity layer (an event, with the deterministic event type where one applies), by the worker's role
    expect(job.job.stats).toMatchObject({ annotated: 3, annotationFailures: 0 });
    const annotated = await q<{ n: number }>("select count(*)::int n from news_evidence e join news_sources s on s.id = e.news_source_id where s.name = $1 and e.news_event_id is not null", [`web:${H}`]); expect(annotated[0]?.n).toBe(3);
    const run = job.runs[0]!; expect(run).toMatchObject({ status: "SUCCEEDED", inserted: 3, duplicates: 0, provenance: "FIXTURE" });
    expect(Number((await q("select count(*)::int n from news_collection_items where run_id = $1", [run.id]))[0]?.["n"])).toBe(3);
    const st = (s: string) => job.observations.filter((x) => x.status === s).map((x) => new URL(x.url).pathname + (x.reason ? `:${x.reason}` : ""));
    expect(st("LINKS_FOUND")).toEqual(["/news/"]); expect(st("EVIDENCE_NEW").sort()).toEqual(["/news/a1.html", "/news/a2.html", "/news/a3.html"]);
    expect(job.observations.every((x) => x.ruleVersion === 1 && x.extractorVersion === "twins-webintel/1")).toBe(true);
    expect(job.observations.find((x) => x.status === "EVIDENCE_NEW")?.newsEvidenceId).toMatch(/^[0-9a-f-]{36}$/);
    const inst = (await q("select ingestion_state, quality_state from integration_instances where id = $1", [S1]))[0]; expect(inst).toMatchObject({ ingestion_state: "RECEIVING", quality_state: "OK" });
    expect((await q("select kind from integration_events where instance_id = $1 order by created_at desc limit 1", [S1]))[0]?.["kind"]).toBe("WEB_CRAWL_SUCCEEDED");
    const h = (await as("a", () => web.detail(U.a as string, S1))).health; expect(h).toMatchObject({ evidenceNew: 3, successRate: 1 });
  });
});

describe("3. incremental crawling", () => {
  it("a second crawl sends conditional requests: nothing new, nothing duplicated; a page edited after it became evidence is recorded, never re-ingested", async () => {
    const r = await as("a", () => web.crawlNow(U.a as string, S1, k())); expect(await runJob(r.job.id)).toBe("completed");
    const j = await as("a", () => web.job(U.a as string, r.job.id)); expect(j.job.outcome).toBe("NO_NEW_ITEMS");
    expect(j.observations.filter((x) => x.status === "NOT_MODIFIED").map((x) => new URL(x.url).pathname).sort()).toEqual(["/news/a1.html", "/news/a2.html", "/news/a3.html"]); // the three articles answered 304 (the listing has no validator, so it is fetched again)
    expect(j.observations.filter((x) => x.kind === "ARTICLE" && x.status === "NOT_MODIFIED").every((x) => x.newsEvidenceId !== null)).toBe(true);
    site.edition = 2;
    const r2 = await as("a", () => web.crawlNow(U.a as string, S1, k())); expect(await runJob(r2.job.id)).toBe("completed");
    const j2 = await as("a", () => web.job(U.a as string, r2.job.id)), changed = j2.observations.find((x) => x.status === "CHANGED_AFTER_EVIDENCE");
    expect(new URL(changed!.url).pathname).toBe("/news/a1.html"); expect(changed!.newsEvidenceId).not.toBeNull();
    expect(Number((await q("select count(*)::int n from news_evidence e join news_sources s on s.id = e.news_source_id where s.name = $1", [`web:${H}`]))[0]?.["n"])).toBe(3);
    expect(String((await q("select headline from news_evidence where id = $1", [changed!.newsEvidenceId]))[0]?.["headline"])).toBe("RBI policy note number 1 for markets"); // evidence untouched
    site.edition = 1;
  });
});

describe("4. a changed site holds the source", () => {
  it("STRUCTURE_CHANGED: no guessing, the approved rules are unchanged, crawling and scheduling stop until an administrator resumes", async () => {
    site.layout = "v2";
    const r = await as("a", () => web.crawlNow(U.a as string, S1, k())); expect(await runJob(r.job.id)).toBe("completed");
    const j = await as("a", () => web.job(U.a as string, r.job.id)); expect(j.job).toMatchObject({ status: "COMPLETED", outcome: "STRUCTURE_CHANGED" });
    const st = (await as("a", () => web.detail(U.a as string, S1))).state; expect(st).toMatchObject({ hold: "STRUCTURE_CHANGED", holdDetail: "LISTING_HAS_NO_LINKS", holdJobId: r.job.id });
    expect((await q("select quality_state from integration_instances where id = $1", [S1]))[0]?.["quality_state"]).toBe("INVALID");
    expect((await q("select status, version from web_source_rule_versions where instance_id = $1", [S1]))).toEqual([{ status: "APPROVED", version: 1 }]);
    await expect(as("a", () => web.crawlNow(U.a as string, S1, k()))).rejects.toMatchObject({ code: "CONFLICT", reasons: ["source_on_hold"] });
    await o.query("update web_source_state set next_due_at = now() - interval '1 minute' where instance_id = $1", [S1]);
    expect((await webDueSources(sys.db, 50)).map((d) => d.instanceId)).not.toContain(S1);
    expect((await q("select count(*)::int n from audit_events where entity_id = $1 and event_type = 'WEB_SOURCE_HELD'", [S1]))[0]?.["n"]).toBe(1);
    site.layout = "v1";
    // Phase 3.1: a hold is lifted only with a written review (what was checked); without one the source stays on hold
    for (const n of [null, "", "ok", "  short   "]) await expect(as("a", () => web.resume(U.a as string, S1, n))).rejects.toMatchObject({ code: "VALIDATION" });
    const res = await as("a", () => web.resume(U.a as string, S1, "site restored its layout")); expect(res).toEqual({ resumed: true, previousHold: "STRUCTURE_CHANGED" });
    await expect(as("a", () => web.resume(U.a as string, S1, "checked the site again"))).rejects.toMatchObject({ reasons: ["not_on_hold"] });
  });
});

describe("5. failures, retries, dead letter, replay", () => {
  it("HTTP 429 is retried with backoff and dead-lettered after max attempts; retry-now; replay is a new job naming the original; cancel", async () => {
    const c = await as("a", () => integ.create(U.a as string, { providerId: "web-crawler", name: "Busy site", config: { start_url: `https://${H}/limited/`, allowed_domains: H, frequency_minutes: 60 } })); S2 = c.instance.id;
    const lic = await as("a", () => news.requestLicence(U.a as string, S2, { termsUrl: `https://${H}/terms` })); await as("b", () => news.decide(U.b as string, lic.approval.id, "APPROVED", "terms allow headline collection", EV()));
    const p = await as("a", () => web.propose(U.a as string, S2, { rules: rules(`https://${H}/limited/`), note: null, basedOnVersion: null })); expect(p.baselineCaptured).toBe(false); expect(p.previewStop).toBe("RATE_LIMITED");
    await as("b", () => web.adminDecideRules(U.b as string, p.version.id, "APPROVED", null)); await as("a", () => integ.test(U.a as string, S2)).catch(() => undefined);
    await o.query("update integration_instances set admin_state = 'ENABLED' where id = $1", [S2]); // enabling needs a passing test, which a 429 site cannot give: the switch is set directly for this failure scenario only
    const r = await as("a", () => web.crawlNow(U.a as string, S2, k())); const id = r.job.id;
    const results: string[] = [];
    for (let i = 0; i < 4; i++) { results.push(await runJob(id)); if (i < 3) { const rn = await as("a", () => web.retry(U.a as string, id)); expect(rn.job.status).toBe("FAILED"); } }
    expect(results).toEqual(["retry_scheduled", "retry_scheduled", "retry_scheduled", "dead_lettered"]);
    const j = await as("a", () => web.job(U.a as string, id)); expect(j.job).toMatchObject({ status: "DEAD_LETTER", attemptCount: 4, lastError: "RATE_LIMITED" }); expect(j.runs).toHaveLength(4); expect(j.runs.every((x) => x.status === "FAILED" && x.errorCode === "RATE_LIMITED")).toBe(true);
    await expect(as("a", () => web.retry(U.a as string, id))).rejects.toMatchObject({ reasons: ["not_retryable"] });
    const rp = await as("a", () => web.replay(U.a as string, id, k())); expect(rp).toMatchObject({ created: true, sameRules: true }); expect(rp.job).toMatchObject({ trigger: "REPLAY", replayOf: id, status: "PENDING" });
    const cn = await as("a", () => web.cancel(U.a as string, rp.job.id)); expect(cn.job).toMatchObject({ status: "CANCELLED", outcome: "CANCELLED" });
    await expect(as("a", () => web.cancel(U.a as string, rp.job.id))).rejects.toMatchObject({ reasons: ["not_cancellable"] });
    expect((await as("a", () => web.list(U.a as string))).queue.byStatus).toMatchObject({ DEAD_LETTER: 1, CANCELLED: 1 });
  });
});

describe("6. recovery and scheduling (the worker loop)", () => {
  it("a job whose worker died is recovered by the reconciler door and re-offered; a due source is scheduled", async () => {
    const r = await as("a", () => web.crawlNow(U.a as string, S1, k()));
    expect(await claimCrawlJob(sys.db, U.a as string, r.job.id, "dead-worker:1", 1)).not.toBeNull(); // claimed by a worker that then dies
    await new Promise((res) => setTimeout(res, 1300));
    const add: Array<Record<string, unknown>> = [], queue = { add: async (_n: string, data: unknown) => { add.push(data as Record<string, unknown>); } };
    const p1 = await webCrawlPass({ db: sys.db, logger: quiet, queue: queue as never }); expect(p1.leasesRecovered).toBeGreaterThanOrEqual(1);
    expect((await q("select status, last_error from web_crawl_jobs where id = $1", [r.job.id]))[0]).toEqual({ status: "FAILED", last_error: "lease_expired" });
    await o.query("update web_crawl_jobs set available_at = now() - interval '10 seconds' where id = $1", [r.job.id]); // skip the 5 s grace the loop leaves for the API's own enqueue
    const p2 = await webCrawlPass({ db: sys.db, logger: quiet, queue: queue as never }); expect(add.some((d) => d["jobId"] === r.job.id)).toBe(true); expect(p2.enqueued).toBeGreaterThanOrEqual(1);
    expect(await runJob(r.job.id)).toBe("completed"); expect((await q("select attempt_count from web_crawl_jobs where id = $1", [r.job.id]))[0]?.["attempt_count"]).toBe(2);
    await o.query("update web_source_state set next_due_at = now() - interval '1 minute' where instance_id = $1", [S1]);
    const p3 = await webCrawlPass({ db: sys.db, logger: quiet, queue: queue as never }); expect(p3.scheduled).toBe(1);
    const sched = (await q("select trigger, status from web_crawl_jobs where instance_id = $1 order by created_at desc limit 1", [S1]))[0]; expect(sched).toEqual({ trigger: "SCHEDULE", status: "PENDING" });
  });
});

describe("7. isolation and immutability", () => {
  it("another administrator sees, approves, crawls and reads none of it", async () => {
    expect((await as("b", () => web.list(U.b as string))).sources).toEqual([]);
    await expect(as("b", () => web.detail(U.b as string, S1))).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(as("b", () => web.job(U.b as string, JOB1))).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(as("b", () => web.crawlNow(U.b as string, S1, k()))).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(as("b", () => web.resume(U.b as string, S1, "checked the site again"))).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
  it("the doors are the worker's only; the API role cannot execute them; a stored rule version never changes", async () => {
    const c = await app.pool.connect();
    try {
      await expect(c.query("select * from twins_web_reconcile(60, 10)")).rejects.toMatchObject({ code: "42501" });
      await expect(c.query("select * from twins_web_due_sources(10)")).rejects.toMatchObject({ code: "42501" });
      await c.query("begin"); await c.query("select twins_bind_session($1)", [tok.a]);
      await expect(c.query("update web_source_rule_versions set rules = '{}'::jsonb where id = $1", [V1])).rejects.toThrow(/never changes/); await c.query("rollback");
      await c.query("begin"); await c.query("select twins_bind_session($1)", [tok.a]);
      await expect(c.query("insert into web_source_rule_versions (user_id, instance_id, version, status, rules, rules_sha256) values ($1, $2, 99, 'APPROVED', '{}'::jsonb, $3)", [U.a, S1, "0".repeat(64)])).rejects.toThrow(/created as DRAFT/); await c.query("rollback");
      await c.query("begin"); await c.query("select twins_bind_session($1)", [tok.a]);
      await expect(c.query("delete from web_page_observations")).rejects.toMatchObject({ code: "42501" }); await c.query("rollback");
      await c.query("begin"); await c.query("select twins_bind_session($1)", [tok.b]);
      expect((await c.query("select count(*)::int n from web_crawl_jobs")).rows[0].n).toBe(0); expect((await c.query("select count(*)::int n from web_page_observations")).rows[0].n).toBe(0); await c.query("rollback");
    } finally { c.release(); }
  });
});

describe("8. website terms (Phase 1, 21 Nov 2026): the request names the website; the approval counts only for it", () => {
  it("snapshot and decision rules: a note is required to approve; a decided request shows the administrator only as you / a short reference; the audit names the website and the terms page", async () => {
    const c = await as("a", () => integ.create(U.a as string, { providerId: "web-crawler", name: "Terms site", config: { start_url: `https://${H}/news/`, allowed_domains: H, frequency_minutes: 60 } })); const S3 = c.instance.id;
    await expect(as("a", () => news.requestLicence(U.a as string, S3, { termsUrl: "http://plain.example/terms" }))).rejects.toMatchObject({ code: "VALIDATION" }); // https only
    const lic = await as("a", () => news.requestLicence(U.a as string, S3, { termsUrl: `https://${H}/legal/terms` }));
    expect((await as("a", () => news.requestLicence(U.a as string, S3, { termsUrl: `https://${H}/other` }))).created).toBe(false); // one open request per connection
    const queue = await as("b", () => news.pendingForAdmin(U.b as string)), mine = await as("a", () => news.pendingForAdmin(U.a as string));
    expect(queue.find((x) => x.id === lic.approval.id)).toMatchObject({ requestedBySelf: false, permittedInput: { termsUrl: `https://${H}/legal/terms` } }); expect(mine.find((x) => x.id === lic.approval.id)?.requestedBySelf).toBe(true);
    await expect(as("b", () => news.decide(U.b as string, lic.approval.id, "APPROVED", null, EV()))).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(as("b", () => news.decide(U.b as string, lic.approval.id, "APPROVED", "ok", EV()))).rejects.toMatchObject({ code: "VALIDATION" }); // too short to say what was checked
    const d = await as("b", () => news.decide(U.b as string, lic.approval.id, "APPROVED", "section 4 permits headline aggregation", EV()));
    expect(d).toMatchObject({ status: "APPROVED", decidedBySelf: true }); expect(d).not.toHaveProperty("decidedBy");
    const [seen] = await as("a", () => news.approvals(U.a as string, S3)); expect(seen).toMatchObject({ status: "APPROVED", decidedBySelf: false, decidedByRef: (U.b as string).slice(0, 8) }); expect(seen).not.toHaveProperty("decidedBy");
    const row = (await q("select decided_by from news_source_approvals where id = $1", [lic.approval.id]))[0]; expect(row?.["decided_by"]).toBe(U.b); // the database records the full identity
    const audit = (await q("select actor_id, metadata from audit_events where event_type = 'NEWS_APPROVAL_APPROVED' and entity_id = $1", [lic.approval.id]))[0];
    expect(audit?.["actor_id"]).toBe(U.b); expect(audit?.["metadata"]).toMatchObject({ instanceId: S3, startUrl: `https://${H}/news/`, termsUrl: `https://${H}/legal/terms`, ownRequest: false });
    const t = await as("a", () => web.detail(U.a as string, S3)); expect(t.terms).toMatchObject({ status: "APPROVED", approved: true, matchesCurrent: true, decidedBySelf: false, termsUrl: `https://${H}/legal/terms` }); expect(t.licenceApproved).toBe(true);
    // 0080: under the owner's default policy the requester cannot approve their own website's terms (the API refuses; webGovernance.test.ts proves the database does too)
    const c2 = await as("a", () => integ.create(U.a as string, { providerId: "web-crawler", name: "Own site", config: { start_url: `https://${H}/news/`, allowed_domains: H, frequency_minutes: 60 } }));
    const own = await as("a", () => news.requestLicence(U.a as string, c2.instance.id, { termsUrl: `https://${H}/terms` }));
    await expect(as("a", () => news.decide(U.a as string, own.approval.id, "APPROVED", "own review of the terms page", EV()))).rejects.toMatchObject({ code: "CONFLICT", reasons: ["second_admin_required"] });
  });
  it("pointing the connection at another website revokes the approval; enable, Crawl now and the worker all refuse an approval that names another website", async () => {
    const c = await as("a", () => integ.create(U.a as string, { providerId: "web-crawler", name: "Moving site", config: { start_url: `https://${H}/news/`, allowed_domains: H, frequency_minutes: 60 } })); const S4 = c.instance.id;
    const lic = await as("a", () => news.requestLicence(U.a as string, S4, { termsUrl: `https://${H}/terms` })); await as("b", () => news.decide(U.b as string, lic.approval.id, "APPROVED", "terms allow headline collection", EV()));
    const p = await as("a", () => web.propose(U.a as string, S4, { rules: rules(`https://${H}/news/`), note: null, basedOnVersion: null })); await as("b", () => web.adminDecideRules(U.b as string, p.version.id, "APPROVED", null));
    expect((await as("a", () => web.detail(U.a as string, S4))).licenceApproved).toBe(true);
    // the same website (same start page, same allowlist) with another crawl frequency keeps the approval
    await as("a", () => integ.configure(U.a as string, S4, { start_url: `https://${H}/news/`, allowed_domains: H, frequency_minutes: 120 }));
    expect((await as("a", () => web.detail(U.a as string, S4))).terms).toMatchObject({ status: "APPROVED", approved: true });
    // another start page: the approval is revoked by its owner, with the reason in the audit trail
    await as("a", () => integ.configure(U.a as string, S4, { start_url: `https://${H}/markets/`, allowed_domains: H, frequency_minutes: 120 }));
    const after = await as("a", () => web.detail(U.a as string, S4)); expect(after.terms).toMatchObject({ status: "REVOKED", approved: false, matchesCurrent: false }); expect(after.licenceApproved).toBe(false);
    expect((await q("select metadata from audit_events where event_type = 'NEWS_APPROVAL_REVOKED' and entity_id = $1", [S4]))[0]?.["metadata"]).toMatchObject({ reason: "website_changed", subject: "web-crawl" });
    // 0080: the rules written for the old start page are invalidated too (kept, with who and why)
    expect((await as("a", () => web.versions(U.a as string, S4))).versions.find((v) => v.id === p.version.id)).toMatchObject({ status: "INVALIDATED", invalidatedBySelf: true, invalidationReason: expect.stringMatching(/^website changed: /) });
    await expect(as("a", () => web.crawlNow(U.a as string, S4, k()))).rejects.toMatchObject({ code: "CONFLICT" });
    // a NEW request names the new website; until it is decided nothing can run
    const again = await as("a", () => news.requestLicence(U.a as string, S4, { termsUrl: `https://${H}/terms` })); expect(again.approval.permittedInput).toMatchObject({ startUrl: `https://${H}/markets/` });
    // the worker re-checks at run time: a job queued while the approval matched is refused once the settings name another website (changed directly in the database, past the hook, for this check only)
    await as("b", () => news.decide(U.b as string, again.approval.id, "APPROVED", "terms allow headline collection", EV()));
    await expect(as("a", () => web.crawlNow(U.a as string, S4, k()))).rejects.toMatchObject({ code: "CONFLICT" }); // the invalidated rules do not count
    const p2 = await as("a", () => web.propose(U.a as string, S4, { rules: rules(`https://${H}/markets/`), note: "for the new start page", basedOnVersion: null })); await as("b", () => web.adminDecideRules(U.b as string, p2.version.id, "APPROVED", null));
    await o.query("update integration_instances set admin_state = 'ENABLED' where id = $1", [S4]); // a passing test is not the point here: the switch is set directly, as in section 5
    const j = await as("a", () => web.crawlNow(U.a as string, S4, k())); expect(j.created).toBe(true);
    await o.query("update integration_instances set config = jsonb_set(config, '{start_url}', to_jsonb($2::text)) where id = $1", [S4, `https://${H}/news/`]);
    expect(await runJob(j.job.id)).toBe("completed");
    expect((await q("select outcome from web_crawl_jobs where id = $1", [j.job.id]))[0]?.["outcome"]).toBe("RULES_STALE"); // the worker's own check of the rules' website comes first; the terms check would refuse it too
  });
  it("both approvals are needed whatever their order; a change of allowed domains alone also withdraws the terms; the history keeps every request, decision and revocation with who did it", async () => {
    const c = await as("a", () => integ.create(U.a as string, { providerId: "web-crawler", name: "Order site", config: { start_url: `https://${H}/news/`, allowed_domains: H, frequency_minutes: 60 } })); const S5 = c.instance.id;
    // Phase 2.1: the terms come first. Before them no test and no rules (proposing rules previews the live site)
    expect((await as("a", () => integ.test(U.a as string, S5))).result).toMatchObject({ ok: false, evidence: { webCheck: "TERMS_NOT_APPROVED" } });
    await expect(as("a", () => web.propose(U.a as string, S5, { rules: rules(`https://${H}/news/`), note: null, basedOnVersion: null }))).rejects.toMatchObject({ code: "CONFLICT", reasons: ["terms_not_approved"] });
    // a pending terms request is not an approval
    const r1 = await as("a", () => news.requestLicence(U.a as string, S5, { termsUrl: `https://${H}/terms` }));
    await expect(as("a", () => integ.enable(U.a as string, S5))).rejects.toMatchObject({ code: "CONFLICT", reasons: ["LICENCE_APPROVAL_REQUIRED"] });
    expect((await as("a", () => integ.test(U.a as string, S5))).result.ok).toBe(false);
    await as("b", () => news.decide(U.b as string, r1.approval.id, "APPROVED", "terms allow headline collection", EV()));
    expect((await as("a", () => integ.test(U.a as string, S5))).result.ok).toBe(true);
    // terms alone never enable it: the rules are needed too
    await expect(as("a", () => integ.enable(U.a as string, S5))).rejects.toMatchObject({ code: "CONFLICT", reasons: ["RULES_APPROVAL_REQUIRED"] });
    const p = await as("a", () => web.propose(U.a as string, S5, { rules: rules(`https://${H}/news/`), note: null, basedOnVersion: null })); await as("b", () => web.adminDecideRules(U.b as string, p.version.id, "APPROVED", null));
    expect((await as("a", () => integ.enable(U.a as string, S5))).dimensions.admin).toBe("ENABLED");
    // only the allowed domains change (same start page): the connection is switched off and the approval withdrawn; it cannot be switched on again
    await as("a", () => integ.configure(U.a as string, S5, { start_url: `https://${H}/news/`, allowed_domains: `${H}, other-${sfx}.fixture.test`, frequency_minutes: 60 }));
    const d = await as("a", () => web.detail(U.a as string, S5)); expect(d.source.adminState).toBe("DISABLED"); expect(d.terms).toMatchObject({ status: "REVOKED", approved: false }); expect(d.licenceApproved).toBe(false);
    await as("a", () => integ.test(U.a as string, S5));
    await expect(as("a", () => integ.enable(U.a as string, S5))).rejects.toMatchObject({ code: "CONFLICT", reasons: ["LICENCE_APPROVAL_REQUIRED"] });
    // a new request for the new allowlist, rejected (bare), then requested and approved again: every row is kept
    const r2 = await as("a", () => news.requestLicence(U.a as string, S5, { termsUrl: `https://${H}/terms` })); expect(r2.approval.permittedInput["allowedDomains"]).toEqual([H, `other-${sfx}.fixture.test`].sort());
    expect(await as("b", () => news.decide(U.b as string, r2.approval.id, "REJECTED", null))).toMatchObject({ status: "REJECTED", decidedBySelf: true });
    const r3 = await as("a", () => news.requestLicence(U.a as string, S5, { termsUrl: `https://${H}/terms-v2` })); await as("b", () => news.decide(U.b as string, r3.approval.id, "APPROVED", "review of the updated terms page", EV()));
    const hist = await q<{ status: string; decided_by: string | null; decided_at: Date | null; revoked_by: string | null; terms: string }>("select status, decided_by, decided_at, revoked_by, permitted_input->>'termsUrl' as terms from news_source_approvals where instance_id = $1 order by requested_at", [S5]);
    expect(hist.map((h) => [h.status, h.decided_by, h.revoked_by, h.terms])).toEqual([["REVOKED", U.b, U.a, `https://${H}/terms`], ["REJECTED", U.b, null, `https://${H}/terms`], ["APPROVED", U.b, null, `https://${H}/terms-v2`]]); // 0080: who approved is kept; who revoked (the owner, through the settings change) is recorded apart
    expect(hist.every((h) => h.decided_at !== null)).toBe(true);
    const ids = [r1, r2, r3].map((r) => r.approval.id);
    const trail = await q<{ event_type: string; actor_id: string; entity_id: string; reason: string | null }>("select event_type, actor_id, entity_id::text, metadata->>'reason' as reason from audit_events where (entity_id = $1 and event_type in ('NEWS_LICENCE_APPROVAL_REQUESTED', 'NEWS_APPROVAL_REVOKED')) or (entity_id = any($2::uuid[]) and event_type not like 'db.%') order by created_at, id", [S5, ids]);
    expect(trail.map((t) => [t.event_type, t.actor_id, t.reason])).toEqual([["NEWS_LICENCE_APPROVAL_REQUESTED", U.a, null], ["NEWS_APPROVAL_APPROVED", U.b, null], ["NEWS_APPROVAL_REVOKED", U.a, "website_changed"], ["NEWS_LICENCE_APPROVAL_REQUESTED", U.a, null], ["NEWS_APPROVAL_REJECTED", U.b, null], ["NEWS_LICENCE_APPROVAL_REQUESTED", U.a, null], ["NEWS_APPROVAL_APPROVED", U.b, null]]);
    // 0080: the database writes its own row for every decision and revocation, whatever path made it (actor = the bound identity)
    const dbTrail = await q<{ event_type: string; actor_id: string }>("select event_type, actor_id from audit_events where entity_id = any($1::uuid[]) and event_type like 'db.approval.%' order by created_at, id", [ids]);
    expect(dbTrail.map((t) => [t.event_type, t.actor_id])).toEqual([["db.approval.approved", U.b], ["db.approval.revoked", U.a], ["db.approval.rejected", U.b], ["db.approval.approved", U.b]]);
    // the request rows are never removed and what was requested never changes; the audit trail (append-only, hash-chained) cannot be altered by the API role
    const cl = await app.pool.connect();
    try {
      await cl.query("begin"); await cl.query("select twins_bind_session($1)", [tok.a]);
      await expect(cl.query("delete from news_source_approvals where id = $1", [r1.approval.id])).rejects.toThrow(); await cl.query("rollback");
      await cl.query("begin"); await cl.query("select twins_bind_session($1)", [tok.a]);
      await expect(cl.query("update news_source_approvals set permitted_input = '{}'::jsonb where id = $1", [r3.approval.id])).rejects.toThrow(/never changes/); await cl.query("rollback");
      await cl.query("begin"); await cl.query("select twins_bind_session($1)", [tok.a]);
      await expect(cl.query("update news_source_approvals set status = 'PENDING' where id = $1", [r2.approval.id])).rejects.toThrow(/illegal approval status change/); await cl.query("rollback");
      await cl.query("begin"); await cl.query("select twins_bind_session($1)", [tok.a]);
      await expect(cl.query("update audit_events set actor_id = $2 where event_type = 'NEWS_APPROVAL_APPROVED' and entity_id = $1", [r1.approval.id, U.a])).rejects.toThrow(); await cl.query("rollback");
    } finally { cl.release(); }
  });
});
