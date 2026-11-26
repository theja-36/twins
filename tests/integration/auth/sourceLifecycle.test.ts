/**
 * RSS / Atom and website lifecycle (21 Nov 2026) against REAL PostgreSQL, through the session-protected routes with the real stores and row-level security. MOCK: the publishers only (a scripted
 * fetch: status, headers and body per request; every request recorded). Proves, stage by stage, that an answer is not data, data seen by a test is not data received, verified is not approved,
 * approved is not active; that a blocked source can never be approved or turned on; that collections record what the publisher answered (status, classification, validators, Retry-After), send
 * conditional requests and honour Retry-After; and that a declared time zone (approved by an administrator) is the only way zone-less times become evidence.
 */
import { randomBytes, randomUUID } from "node:crypto";
import Fastify from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuthService, hashSessionToken, newSessionToken, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { registerAuthRoutes } from "../../../apps/api/src/authApi";
import { registerIntegrationRoutes } from "../../../apps/api/src/integrationsApi";
import { registerNewsSourceRoutes } from "../../../apps/api/src/newsSourcesApi";
import { buildCatalogue } from "../../../apps/api/src/integrations/catalogue";
import { createNewsFeedAdapter } from "../../../apps/api/src/integrations/adapters/newsFeed";
import { createWebCrawlerAdapter } from "../../../apps/api/src/integrations/adapters/webCrawler";
import { EnvelopeCipher, loadKeyRing } from "../../../apps/api/src/integrations/secretCipher";
import { IntegrationService } from "../../../apps/api/src/integrations/service";
import { NewsSourceService } from "../../../apps/api/src/news/sourceService";
import { closeClients, db, owner } from "../support/tradingPipeline";

const store = sqlAuthStore(db), auth = new AuthService({ store, audit: sqlAuditSink(db), config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
const cipher = new EnvelopeCipher(loadKeyRing({ TWINS_SECRET_KEYS: JSON.stringify({ k1: randomBytes(32).toString("base64") }), TWINS_SECRET_ACTIVE_KEY: "k1" }));
const clock = { t: Date.now() }, MIN = 60_000, RUN = randomUUID().slice(0, 8); // item addresses are unique per run: the evidence ledger keeps every earlier run's items
type Answer = { status: number; body?: string; headers?: Record<string, string> };
const net = { next: [] as Answer[], fallback: { status: 200, body: "" } as Answer, seen: [] as Array<{ url: string; headers: Record<string, string>; redirect: string | undefined }> };
const fetchFake = (async (url: string, init: RequestInit = {}) => {
  net.seen.push({ url, headers: { ...(init.headers as Record<string, string>) }, redirect: init.redirect });
  const a = net.next.shift() ?? net.fallback;
  return new Response(a.status === 304 || (a.status >= 300 && a.status < 400) ? null : a.body ?? "", { status: a.status, headers: a.headers ?? {} });
}) as unknown as typeof fetch;
const noResolve = async () => undefined;
const catalogue = buildCatalogue({}, [createNewsFeedAdapter({ fetch: fetchFake, resolve: noResolve }), createWebCrawlerAdapter()]);
const newsSvc = new NewsSourceService({ db: db as never, cipher, now: () => new Date(clock.t), feed: { fetch: fetchFake, resolve: noResolve }, sleep: async () => undefined, runWaitMs: 1, annotate: false });
let app: Awaited<ReturnType<typeof mount>>, A: { id: string; token: string }, ADM: { id: string; token: string };
async function mount() {
  const a = Fastify(), service = new IntegrationService({ db, catalogue, cipher, now: () => new Date(clock.t), rateLimit: { max: 5000, windowMs: 60_000 }, enableGuard: newsSvc.enableGuard, afterConfigure: newsSvc.afterConfigure });
  registerAuthRoutes(a, { auth }); registerIntegrationRoutes(a, { auth, service, catalogue, cipher }); registerNewsSourceRoutes(a, { auth, service: newsSvc, integrations: service }); await a.ready(); return a;
}
const mkUser = async (role: "TRADER" | "ADMIN") => { const id = randomUUID(), o = await owner(); await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)"); await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', $3, true)", [id, `${id}@example.invalid`, role]); await o.query("commit"); const t = newSessionToken(); await store.createSession({ userId: id as never, tokenHash: hashSessionToken(t), createdAt: new Date(), expiresAt: new Date(Date.now() + 3600_000) }); return { id, token: t }; };
const call = (method: "GET" | "POST", url: string, token: string, payload?: unknown) => app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, ...(payload !== undefined ? { payload: payload as object } : {}) });
const q = async <T,>(text: string, args: unknown[] = []): Promise<T[]> => ((await (await owner()).query(text, args)).rows as T[]);
const RSS = (items: string) => `<?xml version="1.0"?><rss version="2.0"><channel><title>t</title>${items}</channel></rss>`;
const item = (title: string, link: string, date?: string) => `<item><title>${title}</title><link>${link}</link>${date ? `<pubDate>${date}</pubDate>` : ""}</item>`;
const pub = (minsAgo: number) => new Date(clock.t - minsAgo * MIN).toUTCString();
const lifecycleOf = async (id: string) => { const r = await call("GET", "/news/sources", A.token); expect(r.statusCode, r.body).toBe(200); for (const s of r.json().sources) for (const c of s.connections) if (c.id === id) return c.lifecycle; return null; };
const mkFeed = async (source: string, url: string) => { const r = await call("POST", "/integrations/instances", A.token, { providerId: "news-feed", name: `${source}-${randomUUID().slice(0, 6)}`, config: { source, feed_url: url, frequency_minutes: 60 } }); expect(r.statusCode, r.body).toBe(201); return r.json().instance.id as string; };
const test = async (id: string) => (await call("POST", `/integrations/instances/${id}/test`, A.token, {})).json();
const collect = async (id: string) => (await call("POST", `/news/connections/${id}/collect`, A.token, { idempotencyKey: `k-${randomUUID()}` })).json().run;

beforeAll(async () => { app = await mount(); [A, ADM] = [await mkUser("ADMIN"), await mkUser("ADMIN")]; });
afterAll(async () => { await app.close(); await closeClients(); });

describe("a feed, stage by stage: answer → verified → approval → active → data received", () => {
  it("each stage is earned separately, the refusal says exactly why, and the collection records what the publisher answered", async () => {
    const url = "https://www.federalreserve.gov/feeds/press_all.xml", id = await mkFeed("rss-fed", url);
    expect(await lifecycleOf(id)).toMatchObject({ state: "CONFIGURED", reason: "NOT_TESTED", next: "RUN_TEST" });
    // the test sees 2 usable entries: verified, but NOTHING is recorded as data received
    net.next.push({ status: 200, body: RSS(item("A", `https://www.federalreserve.gov/a-${RUN}`, pub(60)) + item("B", `https://www.federalreserve.gov/b-${RUN}`, pub(30))), headers: { etag: '"v1"' } });
    const t = await test(id);
    expect(t.result).toMatchObject({ ok: true, receivingData: true, evidence: { feedCheck: "FEED_OK", feedHttp: "2XX", feedItems: 2, feedUsable: 2 } });
    expect(t.instance).toMatchObject({ lastDataAt: null, dimensions: { ingestion: "NONE", quality: "UNKNOWN" } });
    expect((await q<{ reason: string }>("select detail->>'reason' reason from integration_events where instance_id = $1 and kind = 'TEST_PASSED'", [id]))[0]!.reason).toBe("provider_reached_no_credential_needed");
    expect(await lifecycleOf(id)).toMatchObject({ state: "WAITING_FOR_LICENCE_APPROVAL", reason: "LICENCE_NOT_REQUESTED", next: "REQUEST_APPROVAL", stages: { reached: true, authentication: "NOT_REQUIRED", data: { items: 2, usable: 2 }, verified: true, approval: "NOT_REQUESTED", active: false, dataReceived: false } });
    // verified is not approved: turning on is refused with the exact reason
    const refused = await call("POST", `/integrations/instances/${id}/enable`, A.token, {}); expect(refused.statusCode).toBe(409); expect(refused.json().reasons).toEqual(["LICENCE_APPROVAL_REQUIRED"]);
    const req = await call("POST", `/news/connections/${id}/licence-request`, A.token, {}); expect(req.statusCode).toBe(201);
    expect(await lifecycleOf(id)).toMatchObject({ state: "WAITING_FOR_LICENCE_APPROVAL", reason: "LICENCE_PENDING", next: "WAIT_FOR_ADMIN", stages: { approval: "PENDING" } });
    expect((await call("POST", `/admin/news-approvals/${req.json().approval.id}/decide`, ADM.token, { decision: "APPROVED", note: "Fed disclaimer reviewed" })).statusCode).toBe(200);
    // approved is not active
    expect(await lifecycleOf(id)).toMatchObject({ state: "VERIFIED", reason: "READY_TO_TURN_ON", next: "TURN_ON", stages: { approval: "APPROVED", active: false } });
    expect((await call("POST", `/integrations/instances/${id}/enable`, A.token, {})).statusCode).toBe(200);
    expect(await lifecycleOf(id)).toMatchObject({ state: "ACTIVE", reason: "NO_COLLECTION_YET", next: "COLLECT", stages: { active: true, dataReceived: false } });
    // the first collection stores evidence and records the publisher's answer and its validators
    net.next.push({ status: 200, body: RSS(item("A", `https://www.federalreserve.gov/a-${RUN}`, pub(60)) + item("B", `https://www.federalreserve.gov/b-${RUN}`, pub(30))), headers: { etag: '"v1"', "last-modified": "Fri, 21 Nov 2026 09:00:00 GMT" } });
    const r1 = await collect(id);
    expect(r1).toMatchObject({ status: "SUCCEEDED", inserted: 2, httpStatus: 200, responseClass: "FEED_OK" });
    expect((await q<{ etag: string; last_modified: string }>("select etag, last_modified from news_collection_runs where id = $1", [r1.id]))[0]).toEqual({ etag: '"v1"', last_modified: "Fri, 21 Nov 2026 09:00:00 GMT" });
    expect(await lifecycleOf(id)).toMatchObject({ state: "ACTIVE", reason: "DATA_RECEIVED", stages: { dataReceived: true }, collection: { lastHttpStatus: 200, lastResponseClass: "FEED_OK", lastInserted: 2 } });
    // the next collection is conditional; an unchanged feed answers 304 and nothing is fetched or stored
    clock.t += 61 * MIN; net.seen.length = 0; net.next.push({ status: 304, headers: { etag: '"v1"' } });
    const r2 = await collect(id);
    expect(net.seen[0]?.headers).toMatchObject({ "if-none-match": '"v1"', "if-modified-since": "Fri, 21 Nov 2026 09:00:00 GMT" }); expect(net.seen[0]?.redirect).toBe("manual");
    expect(r2).toMatchObject({ status: "SUCCEEDED", fetched: 0, inserted: 0, httpStatus: 304, responseClass: "NOT_MODIFIED" });
    // 429 with Retry-After: recorded; no request is made before it has passed (the frequency gate alone would allow one)
    clock.t += 61 * MIN; net.next.push({ status: 429, headers: { "retry-after": "86400" } }); // one day (the test clock runs ahead of the database clock that stamps finished_at)
    expect(await collect(id)).toMatchObject({ status: "FAILED", errorCode: "HTTP_429", httpStatus: 429, responseClass: "RATE_LIMITED", retryAfterSeconds: 86_400 });
    expect(await lifecycleOf(id)).toMatchObject({ state: "CONNECTION_FAILED", reason: "LAST_COLLECTION_RATE_LIMITED", next: "RETRY_LATER" });
    clock.t += 61 * MIN; net.seen.length = 0;
    expect(await collect(id)).toMatchObject({ status: "BLOCKED", errorCode: "RETRY_AFTER" }); expect(net.seen).toHaveLength(0);
    clock.t += 25 * 60 * MIN; net.next.push({ status: 200, body: RSS(item("C", `https://www.federalreserve.gov/c-${RUN}`, pub(5))) });
    expect(await collect(id)).toMatchObject({ status: "SUCCEEDED", inserted: 1 });
    // turned off after being on: paused (and its history is kept)
    expect((await call("POST", `/integrations/instances/${id}/disable`, A.token, {})).statusCode).toBe(200);
    expect(await lifecycleOf(id)).toMatchObject({ state: "PAUSED", reason: "TURNED_OFF", next: "TURN_ON", stages: { dataReceived: true } });
  });
});

describe("what a failed or empty answer means, in the source's own words", () => {
  it("a redirect to another host, a web page, an empty feed and zone-less times are each reported as what they are", async () => {
    const nse = await mkFeed("rss-nse", "https://www.nseindia.com/static/rss-feed");
    net.next.push({ status: 301, headers: { location: "https://www.nseindia.in/static/rss-feed" } }); net.seen.length = 0;
    expect((await test(nse)).result).toMatchObject({ ok: false, errorCode: "BAD_RESPONSE", evidence: { feedCheck: "REDIRECTED", feedHttp: "3XX", feedRedirectHost: "www.nseindia.in", feedRedirectAllowed: false } });
    expect(net.seen).toHaveLength(1); // never followed
    expect(await lifecycleOf(nse)).toMatchObject({ state: "CONNECTION_FAILED", reason: "REDIRECT_TO_OTHER_HOST", next: "FIX_ADDRESS", test: { redirectHost: "www.nseindia.in" } });
    const empty = await mkFeed("rss-bse", "https://www.bseindia.com/data/xml/notices.xml");
    net.next.push({ status: 200, body: RSS("") }); expect((await test(empty)).result).toMatchObject({ ok: true, receivingData: false, evidence: { feedCheck: "FEED_EMPTY", feedItems: 0 } });
    expect(await lifecycleOf(empty)).toMatchObject({ state: "WAITING_FOR_DATA", reason: "FEED_EMPTY", next: "WAIT_FOR_PUBLISHER" });
    const page = await mkFeed("rss-generic", "https://news.example.org/rss");
    net.next.push({ status: 200, body: "<!DOCTYPE html><html><body>index</body></html>" }); expect((await test(page)).result).toMatchObject({ ok: false, evidence: { feedCheck: "NOT_A_FEED", feedHttp: "2XX" } });
    expect(await lifecycleOf(page)).toMatchObject({ state: "CONNECTION_FAILED", reason: "NOT_A_FEED", next: "FIX_ADDRESS" });
  });
  it("zone-less times: never guessed; a declared format and offset, approved by an administrator, is the only way they become evidence", async () => {
    const id = await mkFeed("rss-nse", "https://nsearchives.nseindia.com/content/RSS/Online_announcements.xml");
    const body = RSS(item("Acme results", `https://nsearchives.nseindia.com/corporate/acme-1.pdf?r=${RUN}`, "21 Nov 2026 10:30:00") + item("Beta board meeting", `https://nsearchives.nseindia.com/corporate/beta-1.pdf?r=${RUN}`, "21 Nov 2026 09:15:00"));
    clock.t = Date.parse("2026-11-21T12:00:00Z");
    net.next.push({ status: 200, body }); expect((await test(id)).result).toMatchObject({ ok: true, receivingData: false, evidence: { feedItems: 2, feedUsable: 0, feedNoZone: 2 } });
    expect(await lifecycleOf(id)).toMatchObject({ state: "WAITING_FOR_DATA", reason: "TIMES_WITHOUT_ZONE", next: "REQUEST_APPROVAL_WITH_TIME_ZONE", stages: { data: { noZone: 2, usable: 0 }, verified: false } });
    const bad = await call("POST", `/news/connections/${id}/licence-request`, A.token, { dates: { format: "nonsense", utcOffset: "+05:30" } }); expect(bad.statusCode).toBe(422);
    const req = await call("POST", `/news/connections/${id}/licence-request`, A.token, { dates: { format: "DD MMM YYYY HH:mm:ss", utcOffset: "+05:30" } }); expect(req.statusCode, req.body).toBe(201);
    expect(req.json().approval.permittedInput).toEqual({ dates: { format: "DD MMM YYYY HH:mm:ss", utcOffset: "+05:30" } });
    expect(await lifecycleOf(id)).toMatchObject({ state: "WAITING_FOR_LICENCE_APPROVAL", reason: "LICENCE_PENDING" });
    expect((await call("POST", `/admin/news-approvals/${req.json().approval.id}/decide`, ADM.token, { decision: "APPROVED", note: "NSE terms and IST times reviewed" })).statusCode).toBe(200);
    expect((await call("POST", `/integrations/instances/${id}/enable`, A.token, {})).statusCode).toBe(200);
    net.next.push({ status: 200, body });
    expect(await collect(id)).toMatchObject({ status: "SUCCEEDED", inserted: 2, rejected: 0 });
    const times = await q<{ t: Date }>("select e.source_timestamp t from news_evidence e where e.source_url = any($1::text[]) order by 1", [[`https://nsearchives.nseindia.com/corporate/acme-1.pdf?r=${RUN}`, `https://nsearchives.nseindia.com/corporate/beta-1.pdf?r=${RUN}`]]);
    expect(times.map((x) => x.t.toISOString())).toEqual(["2026-11-21T03:45:00.000Z", "2026-11-21T05:00:00.000Z"]); // IST as DECLARED and approved, never assumed
    clock.t = Date.now();
  });
});

describe("a blocked source can never be approved or turned on, whatever its test shows", () => {
  it("SEBI (written permission required) and RBI (refuses automated readers): request refused, turning on refused, the lifecycle says what is needed", async () => {
    const sebi = await mkFeed("rss-sebi", "https://www.sebi.gov.in/sebirss.xml");
    net.next.push({ status: 200, body: RSS(item("Circular", `https://www.sebi.gov.in/c1-${RUN}`, pub(10))) }); expect((await test(sebi)).result).toMatchObject({ ok: true, receivingData: true });
    const req = await call("POST", `/news/connections/${sebi}/licence-request`, A.token, {}); expect(req.statusCode).toBe(409); expect(req.json().reasons).toEqual(["source_access_blocked", "permission_required"]);
    const on = await call("POST", `/integrations/instances/${sebi}/enable`, A.token, {}); expect(on.statusCode).toBe(409); expect(on.json().reasons).toEqual(["SOURCE_ACCESS_PERMISSION_REQUIRED"]);
    expect(await lifecycleOf(sebi)).toMatchObject({ state: "BLOCKED", reason: "ACCESS_PERMISSION_REQUIRED", next: "OBTAIN_PERMISSION", stages: { verified: true, approval: "NOT_AVAILABLE" } });
    // a request made before the access gate existed (as on the live instance) can only be rejected
    const rbi = await mkFeed("rss-rbi", "https://rbi.org.in/pressreleases_rss.xml"), o = await owner();
    const legacy = (await o.query("insert into news_source_approvals (id, user_id, instance_id, kind, subject) values (gen_random_uuid(), $1, $2, 'LICENCE', 'rss-rbi') returning id", [A.id, rbi])).rows[0].id as string;
    const approve = await call("POST", `/admin/news-approvals/${legacy}/decide`, ADM.token, { decision: "APPROVED", note: "should not pass" }); expect(approve.statusCode).toBe(409); expect(approve.json().reasons).toEqual(["source_access_blocked", "access_denied"]);
    expect((await call("POST", `/admin/news-approvals/${legacy}/decide`, ADM.token, { decision: "REJECTED", note: "written permission needed" })).statusCode).toBe(200);
    expect(await lifecycleOf(rbi)).toMatchObject({ state: "BLOCKED", reason: "ACCESS_ACCESS_DENIED", stages: { approval: "NOT_AVAILABLE" } });
  });
  it("a website on Moneycontrol is blocked: no terms request, no approval, never turned on, and nothing is fetched", async () => {
    const r = await call("POST", "/integrations/instances", A.token, { providerId: "web-crawler", name: `mc-${randomUUID().slice(0, 6)}`, config: { start_url: "https://www.moneycontrol.com/news/", allowed_domains: "www.moneycontrol.com", frequency_minutes: 60 } });
    expect(r.statusCode, r.body).toBe(201); const id = r.json().instance.id as string;
    net.seen.length = 0;
    const req = await call("POST", `/news/connections/${id}/licence-request`, A.token, { termsUrl: "https://www.moneycontrol.com/terms-conditions/" });
    expect(req.statusCode).toBe(409); expect(req.json().reasons).toEqual(["source_access_blocked", "terms_prohibit"]);
    expect(await lifecycleOf(id)).toMatchObject({ state: "BLOCKED", reason: "ACCESS_TERMS_PROHIBIT", next: "OBTAIN_PERMISSION", access: { status: "TERMS_PROHIBIT" } });
    expect(net.seen).toHaveLength(0);
  });
});
