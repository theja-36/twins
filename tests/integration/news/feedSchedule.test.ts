/**
 * NW-02 (Phase C) against REAL PostgreSQL: the scheduled RSS/Atom collector drives the EXISTING lifecycle (NewsSourceService.collect with trigger SCHEDULE) through
 * the real stores and row-level security. MOCK: the publisher only (a scripted fetch; no network). Proves: due -> exactly one SCHEDULE run; not due -> none; a repeat in
 * the same slot never starts a second run; the publisher's Retry-After is honoured; a connection that is not ENABLED is never collected; and (NW-14, RSS path) an item
 * whose content changed at the SAME address is a duplicate: the first evidence row is kept unchanged, no second version is written.
 */
import { randomBytes, randomUUID } from "node:crypto";
import Fastify from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuthService, hashSessionToken, newSessionToken, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { listCollectionRuns, listIntegrationInstances } from "../../../packages/database/src/index";
import { registerAuthRoutes } from "../../../apps/api/src/authApi";
import { registerIntegrationRoutes } from "../../../apps/api/src/integrationsApi";
import { registerNewsSourceRoutes } from "../../../apps/api/src/newsSourcesApi";
import { buildCatalogue } from "../../../apps/api/src/integrations/catalogue";
import { createNewsFeedAdapter } from "../../../apps/api/src/integrations/adapters/newsFeed";
import { EnvelopeCipher, loadKeyRing } from "../../../apps/api/src/integrations/secretCipher";
import { IntegrationService } from "../../../apps/api/src/integrations/service";
import { NewsSourceService } from "../../../apps/api/src/news/sourceService";
import { runFeedScheduleTick, type FeedScheduleDeps } from "../../../apps/api/src/news/feedSchedule";
import { closeClients, db, owner } from "../support/tradingPipeline";
import { dbAs, dropRoles, roleFromScripts } from "../support/rolePools";
import { runWithSchedulePrincipal } from "../../../packages/database/src/withUser";

const store = sqlAuthStore(db), auth = new AuthService({ store, audit: sqlAuditSink(db), config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
const cipher = new EnvelopeCipher(loadKeyRing({ TWINS_SECRET_KEYS: JSON.stringify({ k1: randomBytes(32).toString("base64") }), TWINS_SECRET_ACTIVE_KEY: "k1" }));
const clock = { t: Date.now() }, MIN = 60_000, RUN = randomUUID().slice(0, 8);
type Answer = { status: number; body?: string; headers?: Record<string, string> };
const net = { next: [] as Answer[], fallback: { status: 200, body: "" } as Answer, seen: 0 };
const fetchFake = (async () => { net.seen++; const a = net.next.shift() ?? net.fallback; return new Response(a.status === 304 ? null : a.body ?? "", { status: a.status, headers: a.headers ?? {} }); }) as unknown as typeof fetch;
const noResolve = async () => undefined;
const catalogue = buildCatalogue({}, [createNewsFeedAdapter({ fetch: fetchFake, resolve: noResolve })]);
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
const item = (title: string, link: string) => `<item><title>${title}</title><link>${link}</link><pubDate>${new Date(clock.t - 30 * MIN).toUTCString()}</pubDate></item>`;
const deps = (): FeedScheduleDeps => ({
  owners: [A.id], now: () => new Date(clock.t),
  listInstances: (o) => listIntegrationInstances(db as never, o), listRuns: (o, id) => listCollectionRuns(db as never, o, id, 10),
  collect: (o, id, key) => newsSvc.collect(o, id, { idempotencyKey: key, trigger: "SCHEDULE" }),
});

beforeAll(async () => { app = await mount(); [A, ADM] = [await mkUser("ADMIN"), await mkUser("ADMIN")]; });
afterAll(async () => { await app.close(); await closeClients(); });

describe("NW-02 scheduled feed collection through the existing lifecycle", () => {
  let id = "";
  it("a configured but NOT enabled feed is never collected", async () => {
    const r = await call("POST", "/integrations/instances", A.token, { providerId: "news-feed", name: `fed-${RUN}`, config: { source: "rss-fed", feed_url: "https://www.federalreserve.gov/feeds/press_all.xml", frequency_minutes: 60 } });
    expect(r.statusCode, r.body).toBe(201); id = r.json().instance.id;
    net.seen = 0;
    const s = await runFeedScheduleTick(deps());
    expect(s).toMatchObject({ considered: 1, started: 0, refused: { NOT_ENABLED: 1 } });
    expect(net.seen).toBe(0);
    expect(await q("select id from news_collection_runs where instance_id = $1", [id])).toEqual([]);
  });

  it("enabled by an administrator after the licence approval: due -> exactly one SCHEDULE run; again at once -> none", async () => {
    net.next.push({ status: 200, body: RSS(item("A", `https://www.federalreserve.gov/a-${RUN}`)) });
    await call("POST", `/integrations/instances/${id}/test`, A.token, {});
    const req = await call("POST", `/news/connections/${id}/licence-request`, A.token, {}); expect(req.statusCode, req.body).toBe(201);
    expect((await call("POST", `/admin/news-approvals/${req.json().approval.id}/decide`, ADM.token, { decision: "APPROVED", note: "Fed disclaimer reviewed" })).statusCode).toBe(200);
    expect((await call("POST", `/integrations/instances/${id}/enable`, A.token, {})).statusCode).toBe(200);
    net.seen = 0; net.next.push({ status: 200, body: RSS(item("A", `https://www.federalreserve.gov/a-${RUN}`) + item("B", `https://www.federalreserve.gov/b-${RUN}`)), headers: { etag: '"v1"' } });
    expect(await runFeedScheduleTick(deps())).toMatchObject({ considered: 1, started: 1, failed: 0 });
    expect(net.seen).toBe(1);
    const runs = await q<{ trigger: string; status: string; inserted: number; idempotency_key: string }>("select trigger, status, inserted, idempotency_key from news_collection_runs where instance_id = $1", [id]);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ trigger: "SCHEDULE", status: "SUCCEEDED", inserted: 2 });
    expect(runs[0]!.idempotency_key).toMatch(new RegExp(`^feed-sched:${id}:\\d+$`));
    net.seen = 0;
    expect(await runFeedScheduleTick(deps())).toMatchObject({ started: 0, notDue: { NOT_DUE: 1 } });
    expect(net.seen).toBe(0);
  });

  it("the same slot key from a second process returns the existing run; nothing is fetched twice", async () => {
    const key = (await q<{ idempotency_key: string }>("select idempotency_key from news_collection_runs where instance_id = $1", [id]))[0]!.idempotency_key;
    net.seen = 0;
    const again = await newsSvc.collect(A.id, id, { idempotencyKey: key, trigger: "SCHEDULE" });
    expect(again.created).toBe(false);
    expect(net.seen).toBe(0);
  });

  it("NW-14 (RSS path): the same address with changed content is a duplicate; the first evidence row is unchanged", async () => {
    clock.t += 61 * MIN; net.seen = 0;
    net.next.push({ status: 200, body: RSS(item("A rewritten headline", `https://www.federalreserve.gov/a-${RUN}`)) });
    expect(await runFeedScheduleTick(deps())).toMatchObject({ started: 1 });
    const last = (await q<{ status: string; inserted: number; duplicates: number }>("select status, inserted, duplicates from news_collection_runs where instance_id = $1 order by started_at desc limit 1", [id]))[0];
    expect(last).toMatchObject({ inserted: 0, duplicates: 1 });
    const ev = await q<{ headline: string }>("select headline from news_evidence where source_url = $1", [`https://www.federalreserve.gov/a-${RUN}`]);
    expect(ev).toEqual([{ headline: "A" }]); // kept, never overwritten; no second version is written by the RSS path
  });

  it("0108: the same tick on the schedule's OWN role (no session, no owner connection) collects for the allow-listed owner; the API role is refused (42501), as in production on 4 Dec", async () => {
    const role = `nw02_sched_${RUN.replace(/-/g, "")}`, app = `nw02_app_${RUN.replace(/-/g, "")}`, o = await owner();
    await roleFromScripts(o as never, role, ["app", "feedSchedule"], { owner_feed_users: "", news_feed_users: A.id });
    await roleFromScripts(o as never, app, ["app"]);
    const s = dbAs(role), a = dbAs(app);
    try {
      const svc = new NewsSourceService({ db: s.db as never, cipher, now: () => new Date(clock.t), feed: { fetch: fetchFake, resolve: noResolve }, sleep: async () => undefined, runWaitMs: 1, annotate: false });
      const bound = <T,>(fn: () => Promise<T>) => runWithSchedulePrincipal("NEWS_FEED", fn);
      clock.t += 61 * MIN; net.seen = 0;
      const refused = await runFeedScheduleTick({ ...deps(), listInstances: (u) => listIntegrationInstances(a.db as never, u) });
      expect(refused).toMatchObject({ failed: 1, started: 0, lastError: "42501" }); expect(net.seen).toBe(0);
      net.next.push({ status: 200, body: RSS(item("C", `https://www.federalreserve.gov/c-${RUN}`)) });
      const ok = await runFeedScheduleTick({ owners: [A.id, ADM.id], now: () => new Date(clock.t),
        listInstances: (u) => bound(() => listIntegrationInstances(s.db as never, u)), listRuns: (u, id) => bound(() => listCollectionRuns(s.db as never, u, id, 10)),
        collect: (u, id, key) => bound(() => svc.collect(u, id, { idempotencyKey: key, trigger: "SCHEDULE" })) });
      expect(ok).toMatchObject({ started: 1, failed: 1, lastError: "42501" }); // A's feed collected; ADM is not on the allow-list, so the door refuses their listing (insufficient_privilege)
      expect(net.seen).toBe(1);
      const last = (await q<{ trigger: string; status: string; inserted: number }>("select trigger, status, inserted from news_collection_runs where instance_id = $1 order by started_at desc limit 1", [id]))[0];
      expect(last).toMatchObject({ trigger: "SCHEDULE", status: "SUCCEEDED", inserted: 1 });
    } finally { await s.pool.end(); await a.pool.end(); await dropRoles(o as never, [role, app]); }
  });

  it("the publisher's Retry-After is honoured by the schedule: no request before it has passed", async () => {
    clock.t += 61 * MIN; net.next.push({ status: 429, headers: { "retry-after": "86400" } });
    expect(await runFeedScheduleTick(deps())).toMatchObject({ started: 1 });
    clock.t += 61 * MIN; net.seen = 0;
    expect(await runFeedScheduleTick(deps())).toMatchObject({ started: 0, notDue: { RETRY_AFTER: 1 } });
    expect(net.seen).toBe(0);
    const scheduled = await q<{ n: number }>("select count(*)::int n from news_collection_runs where instance_id = $1 and trigger = 'SCHEDULE'", [id]);
    expect(scheduled[0]!.n).toBe(4); // three SCHEDULE runs from the owner connection above, and one from the 0108 schedule role
  });
});
