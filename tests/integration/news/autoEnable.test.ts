/**
 * T4 (5 Dec 2026, news-auto-enable-v1) against REAL PostgreSQL: an administrator's licence approval in the app starts collection by itself, within the existing RSS schedule.
 * Real stores, row-level security and the Hub's own enable path; MOCK: the publisher only. Proves: approved + passing test -> the schedule turns the connection on (audited as
 * the schedule, not as a person) and the NEXT tick collects; no approval -> stays off; a connection a person turned off is never turned back on; no test yet -> the schedule runs
 * the connection's own test once, then turns it on.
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
import { autoEnableAfterApproval, type AutoTestMemory } from "../../../apps/api/src/news/autoEnable";
import { closeClients, db, owner } from "../support/tradingPipeline";

const store = sqlAuthStore(db), auth = new AuthService({ store, audit: sqlAuditSink(db), config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
const cipher = new EnvelopeCipher(loadKeyRing({ TWINS_SECRET_KEYS: JSON.stringify({ k1: randomBytes(32).toString("base64") }), TWINS_SECRET_ACTIVE_KEY: "k1" }));
const clock = { t: Date.now() }, MIN = 60_000, RUN = randomUUID().slice(0, 8);
type Answer = { status: number; body?: string; headers?: Record<string, string> };
const net = { next: [] as Answer[], fallback: { status: 200, body: "" } as Answer, seen: 0 };
const fetchFake = (async () => { net.seen++; const a = net.next.shift() ?? net.fallback; return new Response(a.status === 304 ? null : a.body ?? "", { status: a.status, headers: a.headers ?? {} }); }) as unknown as typeof fetch;
const noResolve = async () => undefined;
const catalogue = buildCatalogue({}, [createNewsFeedAdapter({ fetch: fetchFake, resolve: noResolve })]);
const newsSvc = new NewsSourceService({ db: db as never, cipher, now: () => new Date(clock.t), feed: { fetch: fetchFake, resolve: noResolve }, sleep: async () => undefined, runWaitMs: 1, annotate: false });
let service: IntegrationService;
let app: Awaited<ReturnType<typeof mount>>, A: { id: string; token: string }, ADM: { id: string; token: string };
async function mount() {
  const a = Fastify(); service = new IntegrationService({ db, catalogue, cipher, now: () => new Date(clock.t), rateLimit: { max: 5000, windowMs: 60_000 }, enableGuard: newsSvc.enableGuard, afterConfigure: newsSvc.afterConfigure });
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

const memory: AutoTestMemory = new Map();
const autoDeps = (): FeedScheduleDeps => ({ ...deps(), autoEnable: (o, id) => autoEnableAfterApproval({ facts: (u, i) => newsSvc.autoEnableFacts(u, i), test: async (u, i) => (await service.test(u, i)).result.ok,
  enable: async (u, i) => { await service.enable(u, i, { actor: "system:news-feed-schedule", reason: "enabled_automatically_after_licence_approval" }); }, now: () => new Date(clock.t) }, o, id, memory) });
const mkFeed = async (name: string) => { const r = await call("POST", "/integrations/instances", A.token, { providerId: "news-feed", name: `${name}-${RUN}`, config: { source: "rss-fed", feed_url: "https://www.federalreserve.gov/feeds/press_all.xml", frequency_minutes: 60 } }); expect(r.statusCode, r.body).toBe(201); return r.json().instance.id as string; };
const approve = async (id: string) => { const req = await call("POST", `/news/connections/${id}/licence-request`, A.token, {}); expect(req.statusCode, req.body).toBe(201); expect((await call("POST", `/admin/news-approvals/${req.json().approval.id}/decide`, ADM.token, { decision: "APPROVED", note: "Fed disclaimer reviewed" })).statusCode).toBe(200); };
const adminState = async (id: string) => (await q<{ admin_state: string }>("select admin_state from integration_instances where id = $1", [id]))[0]!.admin_state;

beforeAll(async () => { app = await mount(); [A, ADM] = [await mkUser("ADMIN"), await mkUser("ADMIN")]; });
afterAll(async () => { await app.close(); await closeClients(); });

describe("news-auto-enable-v1: approval in the app -> collection starts within the schedule", () => {
  it("not approved: the schedule leaves it off and fetches nothing", async () => {
    const id = await mkFeed("noappr");
    net.next.push({ status: 200, body: RSS(item("A", `https://www.federalreserve.gov/na-${RUN}`)) });
    await call("POST", `/integrations/instances/${id}/test`, A.token, {});
    net.seen = 0;
    const s = await runFeedScheduleTick(autoDeps());
    expect(s.autoEnabled ?? 0).toBe(0); expect(net.seen).toBe(0); expect(await adminState(id)).toBe("DISABLED");
    await call("POST", `/integrations/instances/${id}/disconnect`, A.token, {}); // keep the next cases to one candidate
  });

  it("approved with a passing test: turned on by the schedule (audited as the schedule), collected on the next tick", async () => {
    const id = await mkFeed("appr");
    net.next.push({ status: 200, body: RSS(item("A", `https://www.federalreserve.gov/ap-${RUN}`)) });
    await call("POST", `/integrations/instances/${id}/test`, A.token, {});
    await approve(id);
    net.seen = 0;
    expect(await runFeedScheduleTick(autoDeps())).toMatchObject({ autoEnabled: 1, started: 0 });
    expect(net.seen).toBe(0); expect(await adminState(id)).toBe("ENABLED");
    const ev = await q<{ actor: string; detail: { reason: string } }>("select actor, detail from integration_events where instance_id = $1 and kind = 'ENABLED'", [id]);
    expect(ev).toEqual([{ actor: "system:news-feed-schedule", detail: expect.objectContaining({ reason: "enabled_automatically_after_licence_approval" }) }]);
    net.next.push({ status: 200, body: RSS(item("B", `https://www.federalreserve.gov/bp-${RUN}`)) });
    expect(await runFeedScheduleTick(autoDeps())).toMatchObject({ started: 1, failed: 0 });
    const runs = await q<{ trigger: string; status: string }>("select trigger, status from news_collection_runs where instance_id = $1", [id]);
    expect(runs).toEqual([{ trigger: "SCHEDULE", status: "SUCCEEDED" }]);
    // a person turns it off: the approval is NOT a reason to turn it back on
    expect((await call("POST", `/integrations/instances/${id}/disable`, A.token, {})).statusCode).toBe(200);
    clock.t += 61 * MIN; net.seen = 0;
    const s = await runFeedScheduleTick(autoDeps());
    expect(s.autoEnabled ?? 0).toBe(0); expect(s.refused).toMatchObject({ NOT_ENABLED: 1 }); expect(net.seen).toBe(0); expect(await adminState(id)).toBe("DISABLED");
    await call("POST", `/integrations/instances/${id}/disconnect`, A.token, {});
  });

  it("approved but never tested: the schedule runs the connection's own test once, then turns it on; a failing test is retried at most hourly", async () => {
    const id = await mkFeed("untested");
    await approve(id);
    net.seen = 0; net.next.push({ status: 500 });
    expect((await runFeedScheduleTick(autoDeps())).autoEnabled ?? 0).toBe(0);
    expect(net.seen).toBe(1); expect(await adminState(id)).toBe("DISABLED");
    net.seen = 0; clock.t += 5 * MIN;
    await runFeedScheduleTick(autoDeps()); expect(net.seen).toBe(0); // TEST_LATER: not every tick
    clock.t += 60 * MIN; net.next.push({ status: 200, body: RSS(item("C", `https://www.federalreserve.gov/cu-${RUN}`)) });
    expect(await runFeedScheduleTick(autoDeps())).toMatchObject({ autoEnabled: 1 });
    expect(await adminState(id)).toBe("ENABLED");
  });
});
