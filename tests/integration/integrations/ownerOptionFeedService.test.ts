/**
 * Master roadmap WS-11 (owner decision D15) against REAL PostgreSQL, as a REAL runtime role bound by real session tokens: the option-data source the owner feed reads through ONE of the caller's own
 * connections, its eligibility checks, its audit trail, and the price-bar source beside it (both now share one eligibility routine). Kite is the OFFLINE fake in tests/support/kiteOptionFixture.ts;
 * every credential here is SYNTHETIC and random per run. Nothing in this file is real provider evidence.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { requireTestDatabaseUrl } from "../targetConfig";
import { dbAs, dropRoles, roleFromScripts } from "../support/rolePools";
import { runWithSchedulePrincipal, runWithSessionCredential } from "../../../packages/database/src/withUser";
import { runOptionDataRefresh } from "../../../apps/api/src/integrations/ownerFeedRun";
import { buildCatalogue } from "../../../apps/api/src/integrations/catalogue";
import { EnvelopeCipher, loadKeyRing } from "../../../apps/api/src/integrations/secretCipher";
import { IntegrationService } from "../../../apps/api/src/integrations/service";
import { createKiteAdapter } from "../../../apps/api/src/integrations/adapters/kite";
import { createDhanAdapter } from "../../../apps/api/src/integrations/adapters/dhan";
import { OPTION_SNAPSHOT_FILES, atomicOptionSnapshotWriter, refreshOwnerOptionFeed } from "../../../apps/api/src/integrations/ownerOptionFeed";
import { optionFeedQuery } from "../../../apps/api/src/integrationsApi";
import { fakeKiteFetch, type FakeKiteOptions } from "../../support/kiteOptionFixture";

const sfx = randomBytes(3).toString("hex"), R = { app: `ws11_app_${sfx}`, sched: `ws11_sched_${sfx}` };
const clock = { t: Date.parse("2026-11-02T05:00:00.000Z") }, now = () => new Date(clock.t); // Monday 10:30 IST
const ist = (ms: number) => new Date(ms + 330 * 60_000).toISOString().slice(0, 19).replace("T", " ");
const KITE_KEY = "kitepublickey01", TOKEN = `kat${randomBytes(14).toString("hex")}ABCD`, SECRET = `ks${randomBytes(14).toString("hex")}WXYZ`, DHAN_TOKEN = `dh.${randomBytes(20).toString("hex")}.QRST`, Q = optionFeedQuery({});
const knobs: Partial<FakeKiteOptions> = {}; // per-test changes to the fake provider
const K = fakeKiteFetch({ stamp: () => ist(clock.t - 10_000), edit: (key, q, n) => (knobs.edit ? knobs.edit(key, q, n) : q), fail: new Proxy({}, { get: (_t, p) => (knobs.fail as Record<string, unknown> | undefined)?.[String(Number(p) - base.n)] }) as never });
const base = { n: 0 }, mark = (): void => { base.n = K.calls.length; }, since = () => K.calls.slice(base.n); // `fail` indexes are counted from the last mark
const dhanFetch = (async () => new Response(JSON.stringify({ dhanClientId: "1000000001", tokenValidity: "17/11/2026 15:37", dataPlan: "Active" }), { status: 200, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;

let o: pg.Client, pool: pg.Pool, svc: IntegrationService, cipher: EnvelopeCipher, db: ReturnType<typeof dbAs>["db"];
const U: Record<string, string> = {}, tok: Record<string, string> = {}, inst: Record<string, string> = {};
const as = <T>(k: string, fn: () => Promise<T>): Promise<T> => runWithSessionCredential(tok[k] as string, fn);
const reasons = async (p: Promise<unknown>): Promise<string[]> => p.then(() => ["(resolved)"], (e: { reasons?: string[]; code?: string }) => (e.reasons?.length ? e.reasons : [String(e.code)]));
const adapters = () => [createKiteAdapter({ fetch: K.fetch }), createDhanAdapter({ fetch: dhanFetch })];
const idem = () => `k-${randomUUID()}`;
const events = async (id: string, prefix: string) => ((await o.query("select kind, dimension, detail, actor from integration_events where instance_id = $1 order by created_at, kind", [id])).rows as Array<{ kind: string; dimension: string | null; detail: Record<string, unknown>; actor: string }>).filter((e) => e.kind.startsWith(prefix));
const audits = async (id: string, type: string) => (await o.query("select metadata from audit_events where event_type = $2 and entity_id = $1 order by chain_index", [id, type])).rows.map((r) => (r as { metadata: Record<string, unknown> }).metadata);

beforeAll(async () => {
  o = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await o.connect();
  await roleFromScripts(o, R.app, ["app"]);
  for (const k of ["a", "b"]) {
    const id = randomUUID(); U[k] = id;
    await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)"); await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', 'TRADER', true)", [id, `${k}-${sfx}@ws11.example`]); await o.query("commit");
    const t = "tws_" + randomBytes(32).toString("base64url"); tok[k] = t;
    await o.query("insert into user_sessions (id, user_id, token_hash, created_at, expires_at) values (gen_random_uuid(), $1, $2, now(), now() + interval '1 hour')", [id, createHash("sha256").update(t).digest("hex")]);
  }
  const d = dbAs(R.app); pool = d.pool; db = d.db;
  cipher = new EnvelopeCipher(loadKeyRing({ TWINS_SECRET_KEYS: JSON.stringify({ k1: randomBytes(32).toString("base64") }), TWINS_SECRET_ACTIVE_KEY: "k1" }));
  svc = new IntegrationService({ db, catalogue: buildCatalogue({}, adapters()), cipher, now, rateLimit: { max: 1000, windowMs: 60_000 }, testTimeoutMs: 2000 });
});
afterAll(async () => { await pool?.end(); await dropRoles(o, Object.values(R)); await o.end(); });

describe("the feed's sources over a user's own connection", () => {
  it("every eligibility check passes BEFORE any external call: capability, configured, switched on, a stored credential, the owner", async () => {
    await as("a", async () => {
      inst["kite"] = (await svc.create(U.a as string, { providerId: "kite", name: "kite", config: { plan: "connect", api_key: KITE_KEY } })).instance.id;
      inst["dhan"] = (await svc.create(U.a as string, { providerId: "dhan", name: "dhan", config: { client_id: "1000000001" } })).instance.id;
      await svc.putCredential(U.a as string, inst["dhan"] as string, { secret: { access_token: DHAN_TOKEN }, idempotencyKey: idem() });
      mark();
      // a provider with no option data, and one with no price bars for the feed
      expect(await reasons(svc.optionFeedSource(U.a as string, inst["dhan"] as string))).toEqual(["no_option_data"]); expect(await reasons(svc.feedSource(U.a as string, inst["dhan"] as string))).toEqual(["no_price_bars"]);
      // not switched on yet; then no credential; then both
      for (const call of [() => svc.optionFeedSource(U.a as string, inst["kite"] as string), () => svc.feedSource(U.a as string, inst["kite"] as string)]) expect(await reasons(call())).toEqual(["not_enabled"]);
      await svc.putCredential(U.a as string, inst["kite"] as string, { secret: { api_secret: SECRET, access_token: TOKEN }, idempotencyKey: idem() });
      expect(since()).toEqual([]); // nothing above reached the provider
      expect((await svc.test(U.a as string, inst["kite"] as string)).instance).toMatchObject({ dimensions: { auth: "AUTHENTICATED" } });
      await svc.enable(U.a as string, inst["kite"] as string);
    });
    mark();
    for (const call of [() => svc.optionFeedSource(U.b as string, inst["kite"] as string), () => svc.feedSource(U.b as string, inst["kite"] as string)]) expect(await as("b", () => reasons(call()))).toEqual(["NOT_FOUND"]); // another user's connection does not exist for them
    expect(since()).toEqual([]);
  });

  it("the option source opens the stored credential for ONE read (three requests), and the feed writes the four files from it", async () => {
    mark();
    const source = await as("a", () => svc.optionFeedSource(U.a as string, inst["kite"] as string));
    expect(source.provider).toBe("kite"); expect(since()).toEqual([]); // building the source contacts nobody
    const dir = join(mkdtempSync(join(tmpdir(), "twins-ws11-")), "feed");
    const out = await as("a", () => refreshOwnerOptionFeed({ scope: { mode: "OWNER_ONLY", ownerUserId: U.a as string }, userId: U.a as string, source, query: Q, now: now(), write: atomicOptionSnapshotWriter(dir) }));
    expect(out).toMatchObject({ status: "WRITTEN", provider: "kite", requests: 3, written: ["instrument-reference", "quotes", "option-quotes", "option-chain"] });
    expect(since().map((c) => [c.method, c.path])).toEqual([["GET", "/instruments"], ["GET", "/quote"], ["GET", "/quote"]]);
    for (const c of since()) expect(c.auth).toBe(`token ${KITE_KEY}:${TOKEN}`); // the user's own stored token, decrypted for this read
    expect(readdirSync(dir).sort()).toEqual(Object.values(OPTION_SNAPSHOT_FILES).sort()); expect(JSON.stringify(out)).not.toContain(TOKEN);
    // the other user, although the gate names THEM as the owner, still cannot read through a connection that is not theirs
    expect(await as("b", () => reasons(svc.optionFeedSource(U.b as string, inst["kite"] as string)))).toEqual(["NOT_FOUND"]);
  });

  it("SCHEDULE (migration 0108): the owner-feed schedule's OWN role runs the real option refresh for the allow-listed owner, with no session; the API role cannot; another user is refused", async () => {
    await roleFromScripts(o, R.sched, ["app", "feedSchedule"], { owner_feed_users: U.a as string, news_feed_users: "" });
    const s = dbAs(R.sched);
    try {
      const schedSvc = new IntegrationService({ db: s.db, catalogue: buildCatalogue({}, adapters()), cipher, now, rateLimit: { max: 1000, windowMs: 60_000 }, testTimeoutMs: 2000, connectGuard: async () => "SCHEDULE_CANNOT_CONNECT" });
      const cfg = { scope: { mode: "OWNER_ONLY" as const, ownerUserId: U.a as string }, dir: join(mkdtempSync(join(tmpdir(), "twins-0108-")), "feed"), now, optionQuery: () => Q };
      // its own connection (the owner signs it in through the Hub, with a session), so the later audit tests of inst.kite are not disturbed
      const own = await as("a", async () => {
        const id = (await svc.create(U.a as string, { providerId: "kite", name: "kite-0108", config: { plan: "connect", api_key: KITE_KEY } })).instance.id;
        await svc.putCredential(U.a as string, id, { secret: { api_secret: SECRET, access_token: TOKEN }, idempotencyKey: idem() });
        await svc.test(U.a as string, id); await svc.enable(U.a as string, id); return id;
      });
      // what production did on every tick before 0108: the API role, outside any request, refused before any provider call
      mark();
      await expect(svc.optionFeedSource(U.a as string, own)).rejects.toMatchObject({ cause: { code: "42501" } });
      expect(since()).toEqual([]);
      // the schedule's own role, bound through the allow-list: the same refresh the Hub button runs (audited before, recorded after)
      mark();
      const out = await runWithSchedulePrincipal("OWNER_FEED", () => runOptionDataRefresh(schedSvc, cfg, U.a as string, own));
      expect(out).toMatchObject({ status: "WRITTEN", provider: "kite", requests: 3 });
      expect(since()).toHaveLength(3);
      expect(readdirSync(cfg.dir).sort()).toEqual(Object.values(OPTION_SNAPSHOT_FILES).sort());
      const actors = (await o.query("select distinct actor_id from audit_events where entity_id = $1 and created_at > now() - interval '1 minute'", [own])).rows.map((r) => (r as { actor_id: string }).actor_id);
      expect(actors).toEqual([U.a]); // every audit row of the scheduled refresh is attributed to the owner it acted for
      // the allow-list names U.a only: the same proof cannot act for U.b, and the schedule role cannot create a connection
      mark();
      await expect(runWithSchedulePrincipal("OWNER_FEED", () => schedSvc.optionFeedSource(U.b as string, own))).rejects.toThrow();
      expect(await runWithSchedulePrincipal("OWNER_FEED", () => reasons(schedSvc.create(U.a as string, { providerId: "kite", name: "second", config: { plan: "connect", api_key: KITE_KEY } })))).toEqual(["SCHEDULE_CANNOT_CONNECT"]);
      expect(since()).toEqual([]);
    } finally { await s.pool.end(); }
  });

  it("a provider failure, a hung provider and the per-user rate limit are fixed codes; the price-bar source still works through the shared checks", async () => {
    const source = await as("a", () => svc.optionFeedSource(U.a as string, inst["kite"] as string));
    mark(); knobs.fail = { 1: new Response(JSON.stringify({ status: "error", error_type: "NetworkException", message: `SECRET ${TOKEN}` }), { status: 429, headers: { "content-type": "application/json" } }) };
    const failed = await source.read(Q); knobs.fail = undefined;
    expect(failed).toMatchObject({ ok: false, errorCode: "RATE_LIMITED", stage: "INDEX_QUOTES" }); expect(since()).toHaveLength(2); expect(JSON.stringify(failed)).not.toContain(TOKEN);
    const slow = new IntegrationService({ db, catalogue: buildCatalogue({}, adapters()), cipher, now, rateLimit: { max: 1000, windowMs: 60_000 }, optionReadTimeoutMs: 60 });
    mark(); knobs.fail = { 0: () => new Promise<Response>(() => undefined) };
    const hung = await (await as("a", () => slow.optionFeedSource(U.a as string, inst["kite"] as string))).read(Q); knobs.fail = undefined;
    expect(hung).toMatchObject({ ok: false, errorCode: "TIMEOUT", stage: "REQUEST" });
    const tight = new IntegrationService({ db, catalogue: buildCatalogue({}, adapters()), cipher, now, rateLimit: { max: 1, windowMs: 60_000 } }), src = await as("a", () => tight.optionFeedSource(U.a as string, inst["kite"] as string));
    mark(); expect((await src.read(Q)).ok).toBe(true); const n = since().length;
    expect(await src.read(Q)).toMatchObject({ ok: false, errorCode: "RATE_LIMITED", stage: "REQUEST" }); expect(since()).toHaveLength(n); // refused before anything was sent
    mark(); const bars = await as("a", () => svc.feedSource(U.a as string, inst["kite"] as string));
    expect(await bars.bars({ instrument: "NSE:NIFTY", intervalSeconds: 900, from: new Date(clock.t - 86_400_000), to: now() })).toEqual([]);
    expect(since().map((c) => c.path)).toEqual(["/instruments/historical/256265/15minute"]);
    await expect(bars.bars({ instrument: "NSE:RELIANCE", intervalSeconds: 900, from: new Date(clock.t - 86_400_000), to: now() })).rejects.toThrow("NOT_SUPPORTED");
  });

  it("OPTION REFRESH AUDIT: audited before the read and recorded after it on the connection's own history (requests, per-document outcome, document hashes); 'last data' moves only when something was written; a failure is recorded; another user records nothing", async () => {
    const id = inst["kite"] as string, before = (await as("a", () => svc.get(U.a as string, id))).lastDataAt, h = (c: string) => c.repeat(64);
    await as("a", () => svc.optionRefreshStarting(U.a as string, id)); expect(await audits(id, "INTEGRATION_OPTION_REFRESH")).toEqual([{ stage: "started" }]);
    await as("a", () => svc.optionRefreshFinished(U.a as string, id, { status: "PROVIDER_ERROR", asOf: "2026-11-02T05:00:00.000Z", stage: "INSTRUMENTS", errorCode: "TIMEOUT", written: [] }));
    await as("a", () => svc.optionRefreshFinished(U.a as string, id, { status: "NOTHING_USABLE", asOf: "2026-11-02T05:01:00.000Z", requests: 2, referenceAsOf: "2026-11-02T05:00:59.000Z", kinds: [{ kind: "instrument-reference", status: "omitted", requested: 900, included: 0 }], underlyings: [{ underlying: "NIFTY", status: "NO_INDEX_QUOTE", contracts: 0 }], written: [], snapshots: {} }));
    expect((await as("a", () => svc.get(U.a as string, id))).lastDataAt).toBe(before); // nothing written: "last data" does not move
    await as("a", () => svc.optionRefreshFinished(U.a as string, id, { status: "WRITTEN", asOf: "2026-11-02T05:02:00.000Z", requests: 3, referenceAsOf: "2026-11-02T05:01:58.000Z", instruments: { inScope: 905, rejected: 2 },
      kinds: [{ kind: "instrument-reference", status: "included", requested: 900, included: 900 }, { kind: "quotes", status: "included", requested: 252, included: 250 }, { kind: "option-quotes", status: "included", requested: 248, included: 246 }, { kind: "option-chain", status: "omitted", requested: 4, included: 0 }],
      underlyings: [{ underlying: "NIFTY", status: "OK", contracts: 124 }, { underlying: "BANKNIFTY", status: "OK", contracts: 124 }], written: ["instrument-reference", "quotes", "option-quotes"], snapshots: { "instrument-reference": h("a"), quotes: h("b"), "option-quotes": h("c") } }));
    expect((await as("a", () => svc.get(U.a as string, id))).lastDataAt).toBe("2026-11-02T05:02:00.000Z");
    const ev = await events(id, "OPTION_DATA_");
    expect(ev.map((e) => [e.kind, e.dimension])).toEqual([["OPTION_DATA_REFRESH_FAILED", "INGESTION"], ["OPTION_DATA_REFRESH_EMPTY", "INGESTION"], ["OPTION_DATA_REFRESHED", "INGESTION"]]);
    expect(ev[0]?.detail).toMatchObject({ stage: "INSTRUMENTS", errorCode: "TIMEOUT", reason: "owner_option_refresh_provider_error", evidence: "audit:INTEGRATION_OPTION_REFRESH" });
    expect(ev[2]?.detail).toMatchObject({ asOf: "2026-11-02T05:02:00.000Z", requests: 3, referenceAsOf: "2026-11-02T05:01:58.000Z", documents: "instrument-reference=included:900/900; quotes=included:250/252; option-quotes=included:246/248; option-chain=omitted:0/4",
      underlyings: "NIFTY=OK:124; BANKNIFTY=OK:124", listRowsInScope: 905, listRowsRefused: 2, instrumentReferenceSha256: h("a"), quotesSha256: h("b"), optionQuotesSha256: h("c"), reason: "owner_refreshed_option_data" });
    expect(ev[2]?.detail["optionChainSha256"]).toBeUndefined(); // no hash for a document that was not written
    const a = await audits(id, "INTEGRATION_OPTION_REFRESH");
    expect(a.map((m) => [m["stage"], m["status"] ?? null])).toEqual([["started", null], ["finished", "PROVIDER_ERROR"], ["finished", "NOTHING_USABLE"], ["finished", "WRITTEN"]]); expect(a[3]).toMatchObject({ written: 3, requests: 3 }); expect(a[1]).toMatchObject({ errorCode: "TIMEOUT" });
    await expect(as("b", () => svc.optionRefreshFinished(U.b as string, id, { status: "WRITTEN", asOf: "2026-11-02T05:03:00.000Z", written: [] }))).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await events(id, "OPTION_DATA_")).toHaveLength(3);
    const stored = JSON.stringify((await o.query("select detail from integration_events where instance_id = $1", [id])).rows) + JSON.stringify(await audits(id, "INTEGRATION_OPTION_REFRESH"));
    expect(stored).not.toContain(TOKEN); expect(stored).not.toContain(SECRET);
  });

  it("a credential that has lapsed (Kite's daily 06:00 IST cut-off) refuses BOTH sources before any call, and a revoked one too", async () => {
    clock.t = Date.parse("2026-11-03T01:00:00.000Z"); mark(); // 06:30 IST the next morning
    // the lapse is noticed when the connection is loaded: it is marked expired AND switched off, so the first refusal a person sees is "turn it on" (after signing in again)
    for (const call of [() => svc.optionFeedSource(U.a as string, inst["kite"] as string), () => svc.feedSource(U.a as string, inst["kite"] as string)]) expect(await as("a", () => reasons(call()))).toEqual(["not_enabled"]);
    expect((await as("a", () => svc.get(U.a as string, inst["kite"] as string))).dimensions).toMatchObject({ auth: "EXPIRED" });
    await as("a", () => svc.revokeCredentials(U.a as string, inst["kite"] as string));
    expect((await as("a", () => reasons(svc.optionFeedSource(U.a as string, inst["kite"] as string))))[0]).toMatch(/^(credential_revoked|no_credential|not_enabled)$/);
    expect(since()).toEqual([]);
  });
});
