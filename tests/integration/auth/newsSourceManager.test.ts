/**
 * Stage 10.4 against REAL PostgreSQL: the News & Research Source Manager through the session-protected routes with the real stores, real row-level security, the real evidence ledger (news_evidence) and a real key ring.
 * Providers are offline fakes (no network): this proves the platform's behaviour, NOT real Apify or publisher connectivity.
 * Proves: licence gating by an administrator; feed collection into the evidence ledger with provenance and separate publication/ingestion times; rejection of missing/invalid times; duplicates; failed collection never becomes evidence;
 * Apify approval, frozen input, hard caps, budget/daily limits, no retry of paid runs, idempotency, refresh; secrecy; owner isolation; ADMIN/TRADER boundaries; database guards; disable and disconnect.
 */
import { randomBytes, randomUUID } from "node:crypto";
import Fastify from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuthService, hashSessionToken, newSessionToken, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { decideApproval } from "../../../packages/database/src/index";
import { registerAuthRoutes } from "../../../apps/api/src/authApi";
import { registerIntegrationRoutes } from "../../../apps/api/src/integrationsApi";
import { registerNewsSourceRoutes } from "../../../apps/api/src/newsSourcesApi";
import { buildCatalogue } from "../../../apps/api/src/integrations/catalogue";
import { createApifyAdapter } from "../../../apps/api/src/integrations/adapters/apify";
import { createNewsFeedAdapter } from "../../../apps/api/src/integrations/adapters/newsFeed";
import { EnvelopeCipher, loadKeyRing } from "../../../apps/api/src/integrations/secretCipher";
import { IntegrationService } from "../../../apps/api/src/integrations/service";
import { NewsSourceService } from "../../../apps/api/src/news/sourceService";
import { closeClients, db, owner } from "../support/tradingPipeline";

const store = sqlAuthStore(db), auth = new AuthService({ store, audit: sqlAuditSink(db), config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
const cipher = new EnvelopeCipher(loadKeyRing({ TWINS_SECRET_KEYS: JSON.stringify({ k1: randomBytes(32).toString("base64") }), TWINS_SECRET_ACTIVE_KEY: "k1" }));
const TOKEN = `apify_api_${randomBytes(12).toString("hex")}`;
const clock = { t: Date.now() };
const jr = (b: unknown, status = 200, h: Record<string, string> = {}) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json", ...h } });
const asF = (f: unknown) => f as typeof fetch;
const noResolve = async () => undefined;
// fake network: the feed and Apify are routed by URL; every call is recorded
const net = { feedBody: "", feedStatus: 200, apifyCalls: [] as Array<{ method: string; url: string; auth: string | null; body: string | null }>, runStatuses: ["RUNNING", "SUCCEEDED"] as string[], runPost: 200, usage: 0.1234 as number | null, items: [] as unknown[] };
const STORE_IDS = { nse: "NseAnnc0123456789A", mc: "MoneyCtl0123456789" };
const PPE = (price: number) => ({ pricingModel: "PAY_PER_EVENT", pricingPerEvent: { actorChargeEvents: { "result-item": { eventTitle: "Result", eventPriceUsd: price, isPrimaryEvent: true } } } });
const STORE = [
  { id: STORE_IDS.nse, name: "nse-corporate-announcements", username: "data_dev", title: "NSE Corporate Announcements", description: "Corporate announcements from NSE India.", stats: { totalUsers: 9, totalRuns: 120 }, currentPricingInfo: PPE(0.002) },
  { id: STORE_IDS.mc, name: "moneycontrol-news", username: "other_dev", title: "Moneycontrol News Scraper", description: "Latest news from moneycontrol.", stats: { totalUsers: 40, totalRuns: 900 }, currentPricingInfo: PPE(0.001) },
];
const fetchFake = asF(async (url: string, init: RequestInit = {}) => {
  const u = new URL(url), method = init.method ?? "GET", h = (init.headers ?? {}) as Record<string, string>;
  if (u.hostname === "api.apify.com") {
    net.apifyCalls.push({ method, url, auth: h["authorization"] ?? null, body: typeof init.body === "string" ? init.body : null });
    if (u.pathname === "/v2/users/me") return jr({ data: { username: "me" } });
    if (method === "POST" && /\/runs$/.test(u.pathname) && net.runPost === (-1 as number)) throw new TypeError("network down");
    if (method === "POST" && /\/runs$/.test(u.pathname)) return net.runPost === 200 ? jr({ data: { id: "RUN00001", actId: "A", status: "READY", defaultDatasetId: "DSET0001" } }) : jr({}, net.runPost);
    if (u.pathname.startsWith("/v2/actor-runs/")) { const st = net.runStatuses.length > 1 ? net.runStatuses.shift()! : net.runStatuses[0]!; return jr({ data: { id: "RUN00001", actId: "A", status: st, defaultDatasetId: "DSET0001", usageTotalUsd: st === "SUCCEEDED" ? net.usage : null } }); }
    if (u.pathname.startsWith("/v2/datasets/")) return jr(net.items, 200, { "x-apify-pagination-total": String(net.items.length) });
    // 26 Nov 2026: Actor DISCOVERY answers (Apify API v2 /store, /acts/{id}, /acts/{id}/builds/default), GET only
    if (method === "GET" && u.pathname === "/v2/store") return jr({ data: { total: STORE.length, items: STORE } });
    if (method === "GET" && u.pathname === `/v2/acts/${STORE_IDS.nse}`) return jr({ data: { ...STORE[0], isPublic: true, pricingInfos: [STORE[0]!.currentPricingInfo], defaultRunOptions: { timeoutSecs: 300, memoryMbytes: 512 } } });
    if (method === "GET" && u.pathname === `/v2/acts/${STORE_IDS.nse}/builds/default`) return jr({ data: { actorDefinition: { input: { required: ["symbols"], properties: { symbols: { type: "array", title: "Symbols" } } } } } });
    return jr({}, 404);
  }
  return new Response(net.feedBody, { status: net.feedStatus });
});
const catalogue = buildCatalogue({}, [createApifyAdapter({ fetch: fetchFake }), createNewsFeedAdapter({ fetch: fetchFake, resolve: noResolve })]);
let app: Awaited<ReturnType<typeof mount>>, A: { id: string; token: string }, B: { id: string; token: string }, ADM: { id: string; token: string }, TR: { id: string; token: string };
const envBox: Record<string, string> = { TWINS_APIFY_MAX_RUN_USD: "2", TWINS_APIFY_MAX_MONTHLY_USD: "100000" };
const newsDeps: ConstructorParameters<typeof NewsSourceService>[0] = { db: db as never, cipher, now: () => new Date(clock.t), feed: { fetch: fetchFake, resolve: noResolve }, apifyFetch: fetchFake, sleep: async () => undefined, runWaitMs: 1, env: envBox };
const newsSvc = new NewsSourceService(newsDeps);
async function mount() { const a = Fastify(), service = new IntegrationService({ db, catalogue, cipher, now: () => new Date(clock.t), rateLimit: { max: 5000, windowMs: 60_000 }, enableGuard: newsSvc.enableGuard }); registerAuthRoutes(a, { auth }); registerIntegrationRoutes(a, { auth, service, catalogue, cipher }); registerNewsSourceRoutes(a, { auth, service: newsSvc, integrations: service }); await a.ready(); return a; }
const mkUser = async (role: "TRADER" | "ADMIN") => { const id = randomUUID(), o = await owner(); await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)"); await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', $3, true)", [id, `${id}@example.invalid`, role]); await o.query("commit"); const t = newSessionToken(); await store.createSession({ userId: id as never, tokenHash: hashSessionToken(t), createdAt: new Date(), expiresAt: new Date(Date.now() + 3600_000) }); return { id, token: t }; };
const call = (method: "GET" | "POST", url: string, token?: string, payload?: unknown) => app.inject({ method, url, headers: token ? { authorization: `Bearer ${token}` } : {}, ...(payload !== undefined ? { payload: payload as object } : {}) });
const q = async <T,>(sql: string, args: unknown[] = []): Promise<T[]> => ((await (await owner()).query(sql, args)).rows as T[]);
const key = (): string => `idem-${randomUUID()}`;
const RSS = (items: string[]) => `<?xml version="1.0"?><rss version="2.0"><channel><title>t</title>${items.join("")}</channel></rss>`;
const it_ = (title: string, link: string, date?: string) => `<item><title>${title}</title><link>${link}</link>${date ? `<pubDate>${date}</pubDate>` : ""}<description>about ${title}</description></item>`;
const PUB = new Date(Date.now() - 3600_000).toUTCString(); // an hour ago: valid, past
const MIN = 60_000;

const mkFeed = async (t = A.token, host = `f${randomUUID().slice(0, 8)}.example.org`) => {
  const r = await call("POST", "/integrations/instances", t, { providerId: "news-feed", name: `feed-${host}`.slice(0, 40), config: { source: "rss-generic", feed_url: `https://${host}/feed.xml`, frequency_minutes: 60 } });
  expect(r.statusCode, r.body).toBe(201); return { id: r.json().instance.id as string, host };
};
const approveLicence = async (id: string, t = A.token) => { const r = await call("POST", `/news/connections/${id}/licence-request`, t, {}); expect(r.statusCode, r.body).toBe(201); const d = await call("POST", `/admin/news-approvals/${r.json().approval.id}/decide`, ADM.token, { decision: "APPROVED", note: "terms reviewed" }); expect(d.statusCode, d.body).toBe(200); return r.json().approval.id as string; };
const readyFeed = async (t = A.token) => { const f = await mkFeed(t); net.feedStatus = 200; net.feedBody = RSS([it_("Seed", `https://${f.host}/seed`, PUB)]); expect((await call("POST", `/integrations/instances/${f.id}/test`, t, {})).json().result).toMatchObject({ ok: true }); await approveLicence(f.id, t); expect((await call("POST", `/integrations/instances/${f.id}/enable`, t, {})).statusCode).toBe(200); return f; };
const mkApify = async (t = A.token, cfg: Record<string, unknown> = {}) => {
  const r = await call("POST", "/integrations/instances", t, { providerId: "apify", name: `apify-${randomUUID().slice(0, 8)}`, config: { label: "News", monthly_budget_usd: 1, daily_run_limit: 50, ...cfg } }); expect(r.statusCode, r.body).toBe(201);
  const id = r.json().instance.id as string; expect((await call("POST", `/integrations/instances/${id}/credentials`, t, { secret: { api_token: TOKEN }, idempotencyKey: key() })).statusCode).toBe(200);
  expect((await call("POST", `/integrations/instances/${id}/test`, t, {})).json().result).toMatchObject({ ok: true, authenticated: true }); expect((await call("POST", `/integrations/instances/${id}/enable`, t, {})).statusCode).toBe(200); return id;
};
const ACTOR = { apifyActor: "someuser~news-scraper", input: { startUrls: [{ url: "https://news.example.org/section" }], maxPages: 2 }, outputMap: { title: "headline", url: "link", publishedAt: "published", summary: "text" }, maxItems: 20, maxCostUsd: 0.5, timeoutSecs: 120 };
const approveActor = async (id: string, body: Record<string, unknown> = ACTOR, t = A.token) => { const r = await call("POST", `/news/connections/${id}/actor-request`, t, body); expect(r.statusCode, r.body).toBe(201); const d = await call("POST", `/admin/news-approvals/${r.json().approval.id}/decide`, ADM.token, { decision: "APPROVED" }); expect(d.statusCode, d.body).toBe(200); return r.json().approval.id as string; };
const collect = (id: string, body: Record<string, unknown> = {}, t = A.token) => call("POST", `/news/connections/${id}/collect`, t, { idempotencyKey: key(), ...body });

beforeAll(async () => { app = await mount(); [A, B, ADM, TR] = [await mkUser("ADMIN"), await mkUser("ADMIN"), await mkUser("ADMIN"), await mkUser("TRADER")] /* D25: the owners of intelligence connections are administrators; TR proves a trader is refused */; });
afterAll(async () => { await app.close(); await closeClients(); });

describe("licence gating: UNKNOWN is not approved", () => {
  it("an uncertain-licence feed cannot be enabled until an ADMIN approves; a TRADER cannot decide; revoking stops collection immediately", async () => {
    const f = await mkFeed(); net.feedStatus = 200; net.feedBody = RSS([it_("Alpha", `https://${f.host}/a`, PUB)]);
    expect((await call("POST", `/integrations/instances/${f.id}/test`, A.token, {})).json().result).toMatchObject({ ok: true, authenticated: true });
    const refused = await call("POST", `/integrations/instances/${f.id}/enable`, A.token, {}); expect(refused.statusCode).toBe(409); expect(refused.json().reasons).toContain("LICENCE_APPROVAL_REQUIRED");
    const req = await call("POST", `/news/connections/${f.id}/licence-request`, A.token, {}); expect(req.statusCode).toBe(201); expect(req.json().approval).toMatchObject({ kind: "LICENCE", subject: "rss-generic", status: "PENDING" });
    expect((await call("POST", `/news/connections/${f.id}/licence-request`, A.token, {})).json().created).toBe(false); // one open request
    const aid = req.json().approval.id as string;
    for (const who of [TR.token]) expect([403, 404], "a trader cannot decide").toContain((await call("POST", `/admin/news-approvals/${aid}/decide`, who, { decision: "APPROVED" })).statusCode);
    expect((await call("GET", "/admin/news-approvals", TR.token)).statusCode).toBeGreaterThanOrEqual(403);
    const pending = (await call("GET", "/admin/news-approvals", ADM.token)).json().approvals as Array<{ id: string; requesterRef: string; subject: string }>; const mine = pending.find((p) => p.id === aid)!; expect(mine.requesterRef).toBe(A.id.slice(0, 8)); expect(JSON.stringify(mine)).not.toContain(A.id); // an opaque short reference only
    expect((await call("POST", `/admin/news-approvals/${aid}/decide`, ADM.token, { decision: "MAYBE" })).statusCode).toBe(422);
    expect((await call("POST", `/admin/news-approvals/${aid}/decide`, ADM.token, { decision: "APPROVED", note: "ok" })).json().approval).toMatchObject({ status: "APPROVED" });
    expect((await call("POST", `/admin/news-approvals/${aid}/decide`, ADM.token, { decision: "REJECTED" })).statusCode).toBe(404); // already decided
    expect((await call("POST", `/integrations/instances/${f.id}/enable`, A.token, {})).statusCode).toBe(200);
    const ok = await collect(f.id); expect(ok.statusCode, ok.body).toBe(201); expect(ok.json().run.status).toBe("SUCCEEDED");
    const rv = await call("POST", `/news/connections/${f.id}/approvals/${aid}/revoke`, A.token, {}); expect(rv.json().approval.status).toBe("REVOKED");
    clock.t += 61 * MIN; const blocked = await collect(f.id); expect(blocked.json().run).toMatchObject({ status: "BLOCKED", errorCode: "LICENCE_APPROVAL_REQUIRED", provenance: "UNAVAILABLE" });
    const ev = (await q<{ event_type: string }>("select event_type from audit_events where entity_id = $1 order by created_at", [f.id])).map((r) => r.event_type); expect(ev).toEqual(expect.arrayContaining(["NEWS_LICENCE_APPROVAL_REQUESTED", "NEWS_COLLECTION_STARTED", "NEWS_APPROVAL_REVOKED", "NEWS_COLLECTION_BLOCKED"]));
    expect((await q<{ event_type: string; actor_id: string }>("select event_type, actor_id from audit_events where entity_id = $1 and event_type = 'NEWS_APPROVAL_APPROVED'", [aid]))[0]).toMatchObject({ actor_id: ADM.id });
  });
  it("sources that cannot be licensed are listed but not connectable; the catalogue shows UNKNOWN as UNKNOWN", async () => {
    const r = (await call("GET", "/news/sources", A.token)).json(); const by = (id: string) => r.sources.find((s: { id: string }) => s.id === id);
    expect(by("reuters")).toMatchObject({ collectable: false, licence: { status: "LICENCE_REQUIRED" } }); expect(by("google-news").collectable).toBe(false); expect(by("rss-rbi").licence.status).toBe("UNKNOWN"); expect(r.sources.some((s: { licence: { status: string } }) => s.licence.status === "APPROVED_TERMS")).toBe(false);
  });
});

describe("feed collection into the evidence ledger", () => {
  it("stores publication time and ingestion time separately with provenance; rejects missing/invalid/future times and bad URLs with reasons; dedupes; and links the run to its evidence", async () => {
    clock.t = Date.now(); // the run timestamps come from the database clock, so the fake clock starts from real time for the "too soon" rule
    const f = await readyFeed(), h = f.host, FUTURE = new Date(Date.now() + 86400_000).toUTCString();
    net.feedBody = RSS([it_("Good one", `https://${h}/good`, PUB), it_("No time", `https://${h}/notime`), it_("Bad time", `https://${h}/badtime`, "yesterday-ish"), it_("From the future", `https://${h}/future`, FUTURE), it_("Insecure", `http://${h}/insecure`, PUB), it_("Good one again", `https://${h}/good/`, PUB), it_("Private", "https://10.0.0.5/x", PUB)]);
    const r = await collect(f.id); expect(r.statusCode, r.body).toBe(201); const run = r.json().run;
    expect(run).toMatchObject({ status: "PARTIAL", fetched: 7, inserted: 1, duplicates: 1, rejected: 5, provenance: "LIVE", errorCode: null, sourceId: "rss-generic" });
    const ev = await q<{ headline: string; source_timestamp: Date; received_at: Date; dedupe_hash: string; source_url: string; name: string }>("select e.headline, e.source_timestamp, e.received_at, e.dedupe_hash, e.source_url, s.name from news_evidence e join news_sources s on s.id = e.news_source_id where s.name = $1", [`feed:${h}`]);
    expect(ev).toHaveLength(1); expect(ev[0]).toMatchObject({ headline: "Good one", source_url: `https://${h}/good` }); expect(Math.abs(ev[0]!.source_timestamp.getTime() - Date.parse(PUB))).toBeLessThan(1000); expect(ev[0]!.received_at.getTime()).toBeGreaterThan(ev[0]!.source_timestamp.getTime()); // two different times
    const errs = (await call("GET", `/news/connections/${f.id}/errors`, A.token)).json().errors as Array<{ reason: string }>; expect(errs.map((e) => e.reason).sort()).toEqual(["BAD_URL", "BAD_URL", "DUPLICATE_IN_BATCH", "FUTURE_TIMESTAMP", "INVALID_TIMESTAMP", "MISSING_TIMESTAMP"].sort());
    expect((await q<{ n: string }>("select count(*)::text n from news_collection_items where run_id = $1", [run.id]))[0]!.n).toBe("1");
    const inst = (await call("GET", `/integrations/instances/${f.id}`, A.token)).json().instance; expect(inst.dimensions).toMatchObject({ ingestion: "RECEIVING", quality: "DEGRADED" }); expect(inst.summary).toBe("DEGRADED"); // 5 of 7 items were rejected: receiving, but honestly reported as degraded
    // same request again: the SAME run, nothing re-executed
    const again = await call("POST", `/news/connections/${f.id}/collect`, A.token, { idempotencyKey: (await q<{ idempotency_key: string }>("select idempotency_key from news_collection_runs where id = $1", [run.id]))[0]!.idempotency_key }); expect(again.statusCode).toBe(200); expect(again.json()).toMatchObject({ created: false, run: { id: run.id } });
    // a new request too soon is blocked; later, the same article is a DUPLICATE (no second evidence row)
    expect((await collect(f.id)).json().run).toMatchObject({ status: "BLOCKED", errorCode: "TOO_SOON" });
    clock.t += 61 * MIN; net.feedBody = RSS([it_("Good one", `https://${h}/good`, PUB), it_("Fresh", `https://${h}/fresh`, PUB)]);
    const second = (await collect(f.id)).json().run; expect(second).toMatchObject({ status: "SUCCEEDED", inserted: 1, duplicates: 1 });
    expect((await q<{ n: string }>("select count(*)::text n from news_evidence e join news_sources s on s.id = e.news_source_id where s.name = $1", [`feed:${h}`]))[0]!.n).toBe("2");
  });
  it("Phase 3.1: a failed annotation never loses or delays evidence, never changes the run's status, and is recorded with the run's errors as ANNOTATION_FAILED (a fixed code, never the error text)", async () => {
    clock.t = Date.now();
    const f = await readyFeed(), h = f.host; net.feedBody = RSS([it_("Annotated later", `https://${h}/later`, PUB)]);
    newsDeps.annotate = async () => { throw new Error("entity layer down: secret-looking detail"); };
    try {
      const run = (await collect(f.id)).json().run; expect(run).toMatchObject({ status: "SUCCEEDED", inserted: 1, rejected: 0 });
      expect((await q<{ n: string }>("select count(*)::text n from news_evidence where source_url = $1", [`https://${h}/later`]))[0]!.n).toBe("1");
      const errs = (await call("GET", `/news/connections/${f.id}/errors`, A.token)).json().errors as Array<{ reason: string; ref: string | null }>;
      expect(errs).toEqual([expect.objectContaining({ reason: "ANNOTATION_FAILED", ref: `https://${h}/later` })]); expect(JSON.stringify(errs)).not.toMatch(/secret-looking/);
    } finally { delete newsDeps.annotate; }
  });
  it("a failed fetch or a feed whose every item is invalid is FAILED and never becomes evidence", async () => {
    const f = await readyFeed(), h = f.host; net.feedStatus = 500; net.feedBody = "";
    const bad = (await collect(f.id)).json().run; expect(bad).toMatchObject({ status: "FAILED", errorCode: "HTTP_500", provenance: "UNAVAILABLE", inserted: 0 }); net.feedStatus = 200;
    clock.t += 61 * MIN; net.feedBody = RSS([it_("No time 1", `https://${h}/1`), it_("No time 2", `https://${h}/2`)]);
    const allBad = (await collect(f.id)).json().run; expect(allBad).toMatchObject({ status: "FAILED", errorCode: "ALL_ITEMS_REJECTED", inserted: 0, rejected: 2 });
    clock.t += 61 * MIN; net.feedBody = "<html>login</html>"; expect((await collect(f.id)).json().run).toMatchObject({ status: "FAILED", errorCode: "NOT_A_FEED_HTML", httpStatus: 200, responseClass: "NOT_A_FEED" }); // a web page, not a feed (21 Nov 2026)
    expect((await q<{ n: string }>("select count(*)::text n from news_evidence e join news_sources s on s.id = e.news_source_id where s.name = $1", [`feed:${h}`]))[0]!.n).toBe("0");
    const inst = (await call("GET", `/integrations/instances/${f.id}`, A.token)).json().instance; expect(inst.dimensions.ingestion).not.toBe("RECEIVING"); expect(inst.provenance).not.toBe("LIVE"); expect(inst.dimensions.quality).toBe("INVALID");
  });
  it("disable and disconnect stop collection at once", async () => {
    const f = await readyFeed(); net.feedBody = RSS([it_("X", `https://${f.host}/x`, PUB)]);
    await call("POST", `/integrations/instances/${f.id}/disable`, A.token, {}); const d = await collect(f.id); expect(d.statusCode).toBe(409); expect(d.json().reasons).toContain("disabled");
    await call("POST", `/integrations/instances/${f.id}/enable`, A.token, {}); await call("POST", `/integrations/instances/${f.id}/disconnect`, A.token, {}); const x = await collect(f.id); expect(x.statusCode).toBe(409); expect(x.json().reasons).toContain("disconnected");
    expect((await q<{ n: string }>("select count(*)::text n from news_collection_runs where instance_id = $1", [f.id]))[0]!.n).toBe("0"); // refused before any run was recorded
  });
});

describe("Apify: approval, frozen input, hard caps, budgets, no paid retries", () => {
  it("nothing runs without an approved actor; the request validates actor id, input URLs, caps and mapping", async () => {
    const id = await mkApify(); expect((await collect(id, { apifyActor: "someuser~news-scraper" })).json().run).toMatchObject({ status: "BLOCKED", errorCode: "ACTOR_NOT_APPROVED" });
    const bad = (o: Record<string, unknown>) => call("POST", `/news/connections/${id}/actor-request`, A.token, { ...ACTOR, ...o });
    expect((await bad({ apifyActor: "../etc" })).statusCode).toBe(422); expect((await bad({ input: { startUrls: [{ url: "http://news.example.org" }] } })).statusCode).toBe(422); expect((await bad({ input: { startUrls: [{ url: "https://169.254.169.254/x" }] } })).statusCode).toBe(422);
    expect((await bad({ maxCostUsd: 3 })).statusCode).toBe(422); expect((await bad({ maxItems: 5000 })).statusCode).toBe(422); expect((await bad({ outputMap: { title: "t", url: "u" } })).statusCode).toBe(422); expect((await bad({ outputMap: { title: "t", url: "u", publishedAt: "p; drop" } })).statusCode).toBe(422);
    expect(net.apifyCalls.filter((c) => c.method === "POST")).toHaveLength(0);
  });
  it("an approved run sends the FROZEN input with timeout, item cap and cost cap; records provider-reported cost separately; ingests with provenance; and a repeated request never starts a second run", async () => {
    const id = await mkApify(); const aid = await approveActor(id); net.apifyCalls.length = 0; net.runStatuses = ["RUNNING", "SUCCEEDED"]; net.usage = 0.1234; net.runPost = 200;
    const h = `n${randomUUID().slice(0, 8)}.example.org`; net.items = [{ headline: "Actor story", link: `https://${h}/s1`, published: PUB, text: "body" }, { headline: "No date", link: `https://${h}/s2` }, { headline: "Actor story", link: `https://${h}/s1` }];
    const k = key(); const r = await call("POST", `/news/connections/${id}/collect`, A.token, { idempotencyKey: k, apifyActor: ACTOR.apifyActor }); expect(r.statusCode, r.body).toBe(201); const run = r.json().run;
    expect(run).toMatchObject({ status: "PARTIAL", actorId: ACTOR.apifyActor, costCapUsd: 0.5, actualCostUsd: 0.1234, estimatedCostUsd: null, externalRunId: "RUN00001", inserted: 1, rejected: 2, provenance: "LIVE" }); // nothing is estimated: actual is the provider's figure
    const post = net.apifyCalls.find((c) => c.method === "POST")!; const u = new URL(post.url); expect(u.pathname).toBe(`/v2/acts/${ACTOR.apifyActor}/runs`); expect(Object.fromEntries(u.searchParams)).toMatchObject({ timeout: "120", maxItems: "20", maxTotalChargeUsd: "0.5" }); expect(JSON.parse(post.body!)).toEqual(ACTOR.input); expect(post.auth).toBe(`Bearer ${TOKEN}`);
    const sp = (await q<{ name: string }>("select s.name from news_evidence e join news_sources s on s.id = e.news_source_id where e.source_url = $1", [`https://${h}/s1`]))[0]; expect(sp!.name).toBe(`apify:${ACTOR.apifyActor}`);
    const posts = () => net.apifyCalls.filter((c) => c.method === "POST").length; expect(posts()).toBe(1);
    const again = await call("POST", `/news/connections/${id}/collect`, A.token, { idempotencyKey: k, apifyActor: ACTOR.apifyActor }); expect(again.json()).toMatchObject({ created: false, run: { id: run.id } }); expect(posts()).toBe(1);
    const u2 = (await call("GET", "/news/sources", A.token)).json().usage; expect(u2.monthActualUsd).toBeGreaterThanOrEqual(0.1234);
    // the approval is a frozen record: the owner cannot change what was approved, and cannot approve it themselves
    await expect(q("update news_source_approvals set max_cost_usd = 99 where id = $1", [aid])).rejects.toThrow(/never changes/); await expect(q("update news_source_approvals set permitted_input = '{}'::jsonb where id = $1", [aid])).rejects.toThrow();
  });
  it("a failed start is FAILED with a fixed code and is attempted exactly once; a credential rejection is reported, never retried", async () => {
    const id = await mkApify(A.token, { monthly_budget_usd: 10 }); await approveActor(id); net.apifyCalls.length = 0; net.runPost = 500;
    expect((await collect(id, { apifyActor: ACTOR.apifyActor })).json().run).toMatchObject({ status: "FAILED", errorCode: "SERVER_ERROR", inserted: 0 }); expect(net.apifyCalls.filter((c) => c.method === "POST")).toHaveLength(1);
    clock.t += 7 * 60 * MIN; net.runPost = 401; net.apifyCalls.length = 0; expect((await collect(id, { apifyActor: ACTOR.apifyActor })).json().run).toMatchObject({ status: "FAILED", errorCode: "AUTH_FAILED" }); expect(net.apifyCalls.filter((c) => c.method === "POST")).toHaveLength(1); net.runPost = 200;
  });
  it("the monthly budget counts provider-reported spend plus the hard cap of the next run; a zero daily limit blocks; neither starts a run", async () => {
    const C = await mkUser("ADMIN"); // the monthly budget is PER USER, so this test needs a user with no earlier spend
    const id = await mkApify(C.token, { monthly_budget_usd: 0.6 }); await approveActor(id, ACTOR, C.token); net.apifyCalls.length = 0; net.runStatuses = ["SUCCEEDED"]; net.usage = 0.12; const h = `b${randomUUID().slice(0, 8)}.example.org`; net.items = [{ headline: "Budget story", link: `https://${h}/s`, published: PUB }];
    expect((await collect(id, { apifyActor: ACTOR.apifyActor }, C.token)).json().run).toMatchObject({ status: "SUCCEEDED", actualCostUsd: 0.12 });
    clock.t += 7 * 60 * MIN; net.apifyCalls.length = 0; const second = (await collect(id, { apifyActor: ACTOR.apifyActor }, C.token)).json().run; expect(second).toMatchObject({ status: "BLOCKED", errorCode: "BUDGET_EXCEEDED", actualCostUsd: null }); expect(net.apifyCalls.filter((c) => c.method === "POST")).toHaveLength(0); // 0.12 spent + 0.50 cap > 0.60
    const zero = await mkApify(C.token, { daily_run_limit: 0, monthly_budget_usd: 5 }); await approveActor(zero, ACTOR, C.token); expect((await collect(zero, { apifyActor: ACTOR.apifyActor }, C.token)).json().run).toMatchObject({ status: "BLOCKED", errorCode: "DAILY_RUN_LIMIT" });
  });
  it("a run still in progress stays RUNNING (never reported done) and a later refresh ingests it exactly once", async () => {
    const id = await mkApify(A.token, { monthly_budget_usd: 10 }); await approveActor(id); net.runStatuses = ["RUNNING"]; net.runPost = 200; net.apifyCalls.length = 0;
    const r = (await collect(id, { apifyActor: ACTOR.apifyActor })).json().run; expect(r).toMatchObject({ status: "RUNNING", externalRunId: "RUN00001", inserted: 0 });
    expect((await call("POST", `/news/connections/${id}/runs/${r.id}/refresh`, A.token, {})).json().run.status).toBe("RUNNING");
    const h = `r${randomUUID().slice(0, 8)}.example.org`; net.runStatuses = ["SUCCEEDED"]; net.usage = 0.2; net.items = [{ headline: "Late story", link: `https://${h}/s`, published: PUB }];
    const done = (await call("POST", `/news/connections/${id}/runs/${r.id}/refresh`, A.token, {})).json().run; expect(done).toMatchObject({ status: "SUCCEEDED", inserted: 1, actualCostUsd: 0.2 });
    const again = (await call("POST", `/news/connections/${id}/runs/${r.id}/refresh`, A.token, {})).json().run; expect(again).toMatchObject({ status: "SUCCEEDED", inserted: 1 });
    expect(net.apifyCalls.filter((c) => c.method === "POST")).toHaveLength(1);
  });
  it("a revoked actor approval stops runs; a terminal provider failure is FAILED with the provider's status", async () => {
    const id = await mkApify(A.token, { monthly_budget_usd: 10 }); const aid = await approveActor(id); net.runStatuses = ["FAILED"]; net.runPost = 200;
    expect((await collect(id, { apifyActor: ACTOR.apifyActor })).json().run).toMatchObject({ status: "FAILED", errorCode: "ACTOR_FAILED" });
    await call("POST", `/news/connections/${id}/approvals/${aid}/revoke`, A.token, {}); clock.t += 7 * 60 * MIN; net.apifyCalls.length = 0;
    expect((await collect(id, { apifyActor: ACTOR.apifyActor })).json().run).toMatchObject({ status: "BLOCKED", errorCode: "ACTOR_NOT_APPROVED" }); expect(net.apifyCalls.filter((c) => c.method === "POST")).toHaveLength(0);
  });
});

describe("secrecy, isolation and boundaries", () => {
  it("the Apify token appears in no response, event, audit row, run, error or approval; only an envelope is stored", async () => {
    const id = await mkApify(); const bodies = [(await call("GET", `/integrations/instances/${id}`, A.token)).body, (await call("GET", `/integrations/instances/${id}/history`, A.token)).body, (await call("GET", "/news/sources", A.token)).body, (await call("GET", `/news/connections/${id}/runs`, A.token)).body, (await call("GET", `/news/connections/${id}/errors`, A.token)).body, (await call("GET", `/news/connections/${id}/approvals`, A.token)).body, (await call("GET", "/admin/news-approvals", ADM.token)).body];
    for (const b of bodies) expect(b).not.toContain(TOKEN);
    for (const t of ["audit_events", "integration_events", "integration_test_runs", "news_collection_runs", "news_ingest_errors", "news_source_approvals"]) expect(JSON.stringify(await q(`select * from ${t}`)), t).not.toContain(TOKEN);
    expect((await q<{ envelope: string }>("select envelope from integration_credentials where instance_id = $1", [id]))[0]!.envelope).not.toContain(TOKEN);
  });
  it("another user sees nothing of A's connections, runs, errors or approvals, and cannot collect or revoke on them", async () => {
    const f = await readyFeed(); net.feedBody = RSS([it_("Mine", `https://${f.host}/m`, PUB)]); const r = (await collect(f.id)).json().run; const appr = (await call("GET", `/news/connections/${f.id}/approvals`, A.token)).json().approvals[0].id;
    for (const [m, u, p] of [["GET", `/news/connections/${f.id}/runs`], ["GET", `/news/connections/${f.id}/errors`], ["GET", `/news/connections/${f.id}/approvals`], ["POST", `/news/connections/${f.id}/collect`, { idempotencyKey: key() }], ["POST", `/news/connections/${f.id}/licence-request`, {}], ["POST", `/news/connections/${f.id}/approvals/${appr}/revoke`, {}], ["POST", `/news/connections/${f.id}/runs/${r.id}/refresh`, {}]] as Array<[string, string, unknown]>) expect((await call(m as "GET", u, B.token, p)).statusCode, `${m} ${u}`).toBe(404);
    expect(JSON.stringify((await call("GET", "/news/sources", B.token)).json().sources.flatMap((s: { connections: unknown[] }) => s.connections))).not.toContain(f.id);
    const pg = await q<{ n: string }>("select count(*)::text n from news_collection_runs where user_id = $1", [B.id]); expect(pg[0]!.n).toBe("0");
  });
  it("a TRADER gets 404 on the news routes (D25); only an ADMIN decides; unauthenticated requests get 401; the database refuses a trader-bound approval", async () => {
    for (const u of ["/news/sources"]) expect((await call("GET", u, TR.token)).statusCode).toBe(404); // D25: news sources are an administrator tool expect((await call("GET", "/news/sources")).statusCode).toBe(401); expect((await call("GET", "/admin/news-approvals")).statusCode).toBe(401);
    const f = await mkFeed(); const r = await call("POST", `/news/connections/${f.id}/licence-request`, A.token, {}); const aid = r.json().approval.id as string;
    await expect(decideApproval(db, TR.id, aid, "APPROVED", null)).rejects.toThrow(); // the trigger: only an active ADMIN may decide
    expect((await q<{ status: string }>("select status from news_source_approvals where id = $1", [aid]))[0]!.status).toBe("PENDING");
    expect((await call("POST", `/admin/news-approvals/${aid}/decide`, ADM.token, { decision: "REJECTED", note: "not permitted" })).json().approval).toMatchObject({ status: "REJECTED" });
    expect((await call("POST", `/integrations/instances/${f.id}/enable`, A.token, {})).statusCode).toBe(409);
  });
  it("body validation: unknown fields, identity fields and bad keys are refused", async () => {
    const f = await readyFeed(); expect((await call("POST", `/news/connections/${f.id}/collect`, A.token, { idempotencyKey: "short" })).statusCode).toBe(422); expect((await call("POST", `/news/connections/${f.id}/collect`, A.token, { idempotencyKey: key(), userId: B.id })).statusCode).toBe(422);
    expect((await call("POST", `/news/connections/${f.id}/collect`, A.token, { idempotencyKey: key(), extra: 1 })).statusCode).toBe(422); expect((await call("GET", `/news/connections/not-a-uuid/runs`, A.token)).statusCode).toBe(422);
  });
});

const platformNow = async (t: string): Promise<{ actual: number; reserved: number }> => { const u = (await call("GET", "/news/sources", t)).json().usage; return { actual: u.platformActualUsd, reserved: u.platformReservedUsd }; };
const resv = async (runId: string) => (await q<{ state: string; actual_usd: string | null; reserved_usd: string }>("select state, actual_usd, reserved_usd from news_budget_reservations where run_id = $1", [runId]))[0] ?? null;
const r4 = (n: number): number => Math.round(n * 1e4) / 1e4;

describe("platform-wide Apify budget through the service (Stage 10.5)", () => {
  it("two users racing for a platform ceiling that fits ONE run: exactly one runs, the other is blocked and nothing is started for it; reservations reconcile to the provider-reported cost; every step is audited", async () => {
    const C = await mkUser("ADMIN"), D = await mkUser("ADMIN"); const ids = [await mkApify(C.token, { monthly_budget_usd: 5 }), await mkApify(D.token, { monthly_budget_usd: 5 })];
    await approveActor(ids[0]!, ACTOR, C.token); await approveActor(ids[1]!, ACTOR, D.token);
    const b = await platformNow(C.token); envBox["TWINS_APIFY_MAX_MONTHLY_USD"] = String(r4(b.actual + b.reserved + 0.7)); net.runStatuses = ["RUNNING"]; net.usage = 0.12; net.runPost = 200; net.apifyCalls.length = 0; net.items = [];
    // the winner's run stays RUNNING (its reservation is held), so the race outcome does not depend on how fast a run finishes
    const out = await Promise.all([collect(ids[0]!, { apifyActor: ACTOR.apifyActor }, C.token), collect(ids[1]!, { apifyActor: ACTOR.apifyActor }, D.token)]); envBox["TWINS_APIFY_MAX_MONTHLY_USD"] = "100000";
    const runs = out.map((r) => r.json().run), blocked = runs.filter((r) => r.status === "BLOCKED"), done = runs.filter((r) => r.status === "RUNNING");
    expect(blocked).toHaveLength(1); expect(done).toHaveLength(1); expect(blocked[0].errorCode).toBe("PLATFORM_BUDGET_EXCEEDED"); expect(net.apifyCalls.filter((c) => c.method === "POST")).toHaveLength(1); // the loser never reached Apify
    expect(await resv(blocked[0].id)).toBeNull(); expect(await resv(done[0].id)).toMatchObject({ state: "RESERVED", actual_usd: null, reserved_usd: "0.5000" });
    const held = await platformNow(C.token); expect(r4(held.reserved - b.reserved)).toBe(0.5); expect(r4(held.actual - b.actual)).toBe(0);
    // the run finishes: the reservation is reconciled to what the provider reported, and only that
    const winnerToken = done[0].instanceId === ids[0] ? C.token : D.token; net.runStatuses = ["SUCCEEDED"]; const fin = (await call("POST", `/news/connections/${done[0].instanceId}/runs/${done[0].id}/refresh`, winnerToken, {})).json().run; expect(fin).toMatchObject({ status: "SUCCEEDED", actualCostUsd: 0.12 });
    expect(await resv(done[0].id)).toMatchObject({ state: "SETTLED", actual_usd: "0.1200" }); const a = await platformNow(C.token); expect(r4(a.actual - b.actual)).toBe(0.12); expect(r4(a.reserved - b.reserved)).toBe(0);
    const ev = await q<{ event_type: string }>("select event_type from audit_events where entity_id = any($1::uuid[]) and event_type like 'NEWS_BUDGET_%' order by created_at", [ids]); expect(ev.map((e) => e.event_type).sort()).toEqual(["NEWS_BUDGET_REJECTED", "NEWS_BUDGET_RESERVED", "NEWS_BUDGET_SETTLED"]);
  });
  it("a repeated request reserves once; an unreported cost stays reserved at the cap; a provable non-start is released; an uncertain start stays reserved", async () => {
    const E = await mkUser("ADMIN"), id = await mkApify(E.token, { monthly_budget_usd: 50 }); await approveActor(id, ACTOR, E.token); net.runStatuses = ["SUCCEEDED"]; net.runPost = 200; net.items = [];
    const base = await platformNow(E.token), k = key(); net.usage = null;
    const first = (await call("POST", `/news/connections/${id}/collect`, E.token, { idempotencyKey: k, apifyActor: ACTOR.apifyActor })).json().run; const again = (await call("POST", `/news/connections/${id}/collect`, E.token, { idempotencyKey: k, apifyActor: ACTOR.apifyActor })).json();
    expect(again).toMatchObject({ created: false, run: { id: first.id } }); expect((await q<{ n: string }>("select count(*)::text n from news_budget_reservations where run_id = $1", [first.id]))[0]!.n).toBe("1");
    expect(first.actualCostUsd).toBeNull(); expect(await resv(first.id)).toMatchObject({ state: "SETTLED", actual_usd: null }); const a1 = await platformNow(E.token); expect(r4(a1.reserved - base.reserved)).toBe(0.5); expect(r4(a1.actual - base.actual)).toBe(0); // uncertain cost: counted at the cap, nothing invented
    clock.t += 7 * 60 * MIN; net.runPost = 401; const rejected = (await collect(id, { apifyActor: ACTOR.apifyActor }, E.token)).json().run; expect(rejected).toMatchObject({ status: "FAILED", errorCode: "AUTH_FAILED" }); expect(await resv(rejected.id)).toMatchObject({ state: "RELEASED" }); expect(r4((await platformNow(E.token)).reserved - a1.reserved)).toBe(0);
    clock.t += 7 * 60 * MIN; net.runPost = -1; const uncertain = (await collect(id, { apifyActor: ACTOR.apifyActor }, E.token)).json().run; expect(uncertain).toMatchObject({ status: "FAILED", errorCode: "NETWORK" }); expect(await resv(uncertain.id)).toMatchObject({ state: "RESERVED" }); expect(r4((await platformNow(E.token)).reserved - a1.reserved)).toBe(0.5); // the provider may have started it: stays reserved
    net.runPost = 200; net.usage = 0.1234;
    const ev = await q<{ event_type: string }>("select event_type from audit_events where entity_id = $1 and event_type like 'NEWS_BUDGET_%'", [id]); expect(ev.map((e) => e.event_type)).toEqual(expect.arrayContaining(["NEWS_BUDGET_RESERVED", "NEWS_BUDGET_SETTLED", "NEWS_BUDGET_RELEASED"]));
  });
  it("the usage view exposes only aggregates (no other user's run, id or amount per user)", async () => {
    const u = (await call("GET", "/news/sources", A.token)).json().usage; expect(Object.keys(u).sort()).toEqual(["monthActualUsd", "monthCommittedUsd", "monthReservedUsd", "note", "platformActualUsd", "platformMonthlyCeilingUsd", "platformReservedUsd", "platformRunCapUsd", "runsToday"]);
  });
});

describe("the exchanges' own feeds (NSE, BSE): same gates, their own hosts only", () => {
  it("an NSE feed is tested, refused until an administrator approves its terms, then collected into the evidence ledger; a BSE source cannot point at NSE's host", async () => {
    const url = "https://nsearchives.nseindia.com/content/RSS/Financial_Results.xml";
    const r = await call("POST", "/integrations/instances", A.token, { providerId: "news-feed", name: "NSE results", config: { source: "rss-nse", feed_url: url, frequency_minutes: 30 } }); expect(r.statusCode, r.body).toBe(201); const id = r.json().instance.id as string;
    net.feedStatus = 200; net.feedBody = RSS([it_("RBI policy: Acme Bank Ltd announces financial results", "https://nsearchives.nseindia.com/corporate/acme-results.pdf", PUB)]);
    expect((await call("POST", `/integrations/instances/${id}/test`, A.token, {})).json().result).toMatchObject({ ok: true });
    const refused = await call("POST", `/integrations/instances/${id}/enable`, A.token, {}); expect(refused.statusCode).toBe(409); expect(refused.json().reasons).toContain("LICENCE_APPROVAL_REQUIRED");
    const req = await call("POST", `/news/connections/${id}/licence-request`, A.token, {}); expect(req.json().approval).toMatchObject({ subject: "rss-nse", status: "PENDING" });
    expect((await call("POST", `/admin/news-approvals/${req.json().approval.id}/decide`, ADM.token, { decision: "APPROVED", note: "NSE feed terms reviewed" })).statusCode).toBe(200);
    expect((await call("POST", `/integrations/instances/${id}/enable`, A.token, {})).statusCode).toBe(200);
    const run = (await collect(id)).json().run; expect(run).toMatchObject({ status: "SUCCEEDED", inserted: 1 });
    const bse = await call("POST", "/integrations/instances", A.token, { providerId: "news-feed", name: "BSE notices", config: { source: "rss-bse", feed_url: url, frequency_minutes: 60 } });
    if (bse.statusCode === 201) expect((await call("POST", `/integrations/instances/${bse.json().instance.id}/test`, A.token, {})).json().result).toMatchObject({ ok: false, errorCode: "PERMISSION_DENIED" }); else expect(bse.statusCode).toBe(422);
  });
});

describe("Actor DISCOVERY (26 Nov 2026): search and inspect, GET only; nothing runs, nothing is approved", () => {
  const countRuns = async (id: string) => Number((await q<{ n: string }>("select count(*)::text n from news_collection_runs where instance_id = $1", [id]))[0]!.n);
  const countResv = async () => Number((await q<{ n: string }>("select count(*)::text n from news_budget_reservations"))[0]!.n);
  it("search: ONE GET /v2/store with the connection's own token; results annotated with TWINS's site register; no run, no POST, no budget reservation; audited (search text and count only)", async () => {
    const id = await mkApify(), m = net.apifyCalls.length, runs = await countRuns(id), resv = await countResv();
    const r = await call("GET", `/news/connections/${id}/actor-store?q=${encodeURIComponent("NSE announcements")}`, A.token); expect(r.statusCode, r.body).toBe(200);
    const body = r.json() as { total: number; actors: Array<{ id: string; verdict: string; approval: string | null; concerns: Array<{ site: string; permission: string }> }> };
    expect(net.apifyCalls.slice(m).map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual(["GET /v2/store"]);
    expect(net.apifyCalls.slice(m).every((c) => c.auth === `Bearer ${TOKEN}`)).toBe(true);
    const nse = body.actors.find((a) => a.id === STORE_IDS.nse)!, mc = body.actors.find((a) => a.id === STORE_IDS.mc)!;
    expect(nse).toMatchObject({ verdict: "NEEDS_TERMS_REVIEW", approval: null, concerns: [{ site: "nseindia.com", permission: "NOT_REVIEWED" }] });
    expect(mc).toMatchObject({ verdict: "BLOCKED_BY_SOURCE_TERMS", concerns: [{ site: "moneycontrol.com", permission: "PROHIBITED" }] });
    expect(r.body).not.toContain(TOKEN);
    expect(await countRuns(id)).toBe(runs); expect(await countResv()).toBe(resv);
    const audit = await q<{ metadata: Record<string, unknown> }>("select metadata from audit_events where event_type = 'NEWS_ACTOR_DISCOVERY' and entity_id = $1", [id]);
    expect(audit.map((a) => a.metadata)).toEqual([{ search: "NSE announcements", results: 2 }]);
  });
  it("details: two GETs (the Actor and its default build); input schema and default limits returned; audited by id; still nothing runs", async () => {
    const id = await mkApify(), m = net.apifyCalls.length;
    const r = await call("GET", `/news/connections/${id}/actor-store/detail?actor=${STORE_IDS.nse}`, A.token); expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ isPublic: true, defaultRunOptions: { timeoutSecs: 300, memoryMbytes: 512 }, input: { fields: [{ name: "symbols", required: true }] }, verdict: "NEEDS_TERMS_REVIEW" });
    expect(net.apifyCalls.slice(m).map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual([`GET /v2/acts/${STORE_IDS.nse}`, `GET /v2/acts/${STORE_IDS.nse}/builds/default`]);
    expect((await q("select 1 from audit_events where event_type = 'NEWS_ACTOR_INSPECTED' and entity_id = $1 and metadata = $2::jsonb", [id, JSON.stringify({ actorId: STORE_IDS.nse })])).length).toBe(1);
    expect(await countRuns(id)).toBe(0);
  });
  it("a discovered Actor cannot be collected until an administrator approves it: BLOCKED ACTOR_NOT_APPROVED, no POST; a pending request shows as PENDING in discovery and is still refused", async () => {
    const id = await mkApify(), ref = "data_dev~nse-corporate-announcements", m = net.apifyCalls.length;
    expect((await collect(id, { apifyActor: ref })).json().run).toMatchObject({ status: "BLOCKED", errorCode: "ACTOR_NOT_APPROVED" });
    const req = await call("POST", `/news/connections/${id}/actor-request`, A.token, { ...ACTOR, apifyActor: ref, input: { symbols: ["RELIANCE"] } }); expect(req.statusCode, req.body).toBe(201);
    const again = (await call("GET", `/news/connections/${id}/actor-store?q=NSE`, A.token)).json() as { actors: Array<{ id: string; approval: string | null }> };
    expect(again.actors.find((a) => a.id === STORE_IDS.nse)?.approval).toBe("PENDING");
    expect((await collect(id, { apifyActor: ref })).json().run).toMatchObject({ status: "BLOCKED", errorCode: "ACTOR_NOT_APPROVED" });
    expect(net.apifyCalls.slice(m).filter((c) => c.method !== "GET")).toEqual([]);
  });
  it("boundaries: another administrator gets 404 on A's connection; a TRADER gets 404 (D25); no session is 401; a bad search or id is refused before any request", async () => {
    const id = await mkApify(), m = net.apifyCalls.length;
    expect((await call("GET", `/news/connections/${id}/actor-store?q=NSE`, B.token)).statusCode).toBe(404);
    expect((await call("GET", `/news/connections/${id}/actor-store?q=NSE`, TR.token)).statusCode).toBe(404);
    expect((await call("GET", `/news/connections/${id}/actor-store?q=NSE`)).statusCode).toBe(401);
    for (const bad of ["q=a", `q=${encodeURIComponent("<script>")}`, "q=NSE&limit=99", "q=NSE&q=BSE", ""]) expect((await call("GET", `/news/connections/${id}/actor-store?${bad}`, A.token)).statusCode, bad).toBeGreaterThanOrEqual(400);
    for (const bad of ["data_dev~nse", "../users/me", "short"]) expect((await call("GET", `/news/connections/${id}/actor-store/detail?actor=${encodeURIComponent(bad)}`, A.token)).statusCode, bad).toBeGreaterThanOrEqual(400);
    expect(net.apifyCalls.slice(m)).toEqual([]);
  });
});
