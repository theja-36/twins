/**
 * R4 against REAL PostgreSQL, as a REAL runtime role built from the role scripts (app-role.sql), bound by real session tokens: migration 0064 (market_data_checks), the Integration Hub's read-only
 * market-data verification and provider readiness facts. Providers are OFFLINE fakes (no network): every response is SYNTHETIC and shaped to the documentation; nothing here is provider data.
 * Proves: grants and owner-only RLS; append-only rows; secrets never stored; refusals happen before any external call; verdicts AGREE / CONFLICT / NOT_COMPARABLE / VALID / STALE recorded faithfully.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { requireTestDatabaseUrl } from "../targetConfig";
import { dbAs, dropRoles, roleFromScripts } from "../support/rolePools";
import { runWithSessionCredential } from "../../../packages/database/src/withUser";
import { recordMarketDataCheck } from "../../../packages/database/src/stores/marketDataStore";
import { buildCatalogue } from "../../../apps/api/src/integrations/catalogue";
import { EnvelopeCipher, loadKeyRing } from "../../../apps/api/src/integrations/secretCipher";
import { IntegrationService } from "../../../apps/api/src/integrations/service";
import { createKiteAdapter } from "../../../apps/api/src/integrations/adapters/kite";
import { createUpstoxAdapter } from "../../../apps/api/src/integrations/adapters/upstox";
import { createDhanAdapter } from "../../../apps/api/src/integrations/adapters/dhan";

const sfx = randomBytes(3).toString("hex"), R = { app: `r4_app_${sfx}`, auth: `r4_auth_${sfx}`, plat: `r4_plat_${sfx}` };
const NOW = new Date("2026-11-16T05:00:00.000Z");
const KITE_API_KEY = "kiteapikey01" /* R4.1: Kite documents it as "The public API key"; it is configuration now, not a secret */, KITE_SECRET = { access_token: `kite_access_${randomBytes(8).toString("hex")}` }, UP_TOKEN = `upstox.${randomBytes(16).toString("hex")}.token`, DHAN_TOKEN = `dhan_${randomBytes(8).toString("hex")}`;
const state = { kitePrice: 24350.15 as number, kiteTs: "2026-11-16 10:29:58", upPrice: 24351 as number, upLtt: String(NOW.getTime() - 1000), upStatus: 200, calls: 0 };
const jr = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
const kiteFetch = (async (u: string) => { state.calls++; return String(u).includes("/user/profile") ? jr({ status: "success", data: { user_id: "SYN001" } }) : jr({ status: "success", data: { "NSE:NIFTY 50": { last_price: state.kitePrice, timestamp: state.kiteTs } } }); }) as unknown as typeof fetch;
const upFetch = (async (u: string) => { state.calls++; if (state.upStatus !== 200) return jr({ status: "error", errors: [{ errorCode: "UDAPI100050" }] }, state.upStatus); return String(u).includes("/user/profile") ? jr({ status: "success", data: { is_active: true, email: "syn@example.test" } }) : jr({ status: "success", data: { "NSE_INDEX:Nifty 50": { instrument_token: "NSE_INDEX|Nifty 50", last_price: state.upPrice, last_trade_time: state.upLtt } } }); }) as unknown as typeof fetch;
const dhanFetch = (async () => { state.calls++; return jr({}); }) as unknown as typeof fetch;

let o: pg.Client, pool: pg.Pool, svc: IntegrationService;
const U: Record<string, string> = {}, tok: Record<string, string> = {}, inst: Record<string, string> = {};
const as = <T>(k: string, fn: () => Promise<T>): Promise<T> => runWithSessionCredential(tok[k] as string, fn);

beforeAll(async () => {
  o = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await o.connect();
  await roleFromScripts(o, R.app, ["app"]); await roleFromScripts(o, R.auth, ["auth"]); await roleFromScripts(o, R.plat, ["platform"]);
  for (const k of ["a", "b"]) {
    const id = randomUUID(); U[k] = id;
    await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)"); await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', 'TRADER', true)", [id, `${k}-${sfx}@r4.example`]); await o.query("commit");
    const t = "tws_" + randomBytes(32).toString("base64url"); tok[k] = t;
    await o.query("insert into user_sessions (id, user_id, token_hash, created_at, expires_at) values (gen_random_uuid(), $1, $2, now(), now() + interval '1 hour')", [id, createHash("sha256").update(t).digest("hex")]);
  }
  const d = dbAs(R.app); pool = d.pool;
  const cipher = new EnvelopeCipher(loadKeyRing({ TWINS_SECRET_KEYS: JSON.stringify({ k1: randomBytes(32).toString("base64") }), TWINS_SECRET_ACTIVE_KEY: "k1" }));
  svc = new IntegrationService({ db: d.db, catalogue: buildCatalogue({}, [createKiteAdapter({ fetch: kiteFetch }), createUpstoxAdapter({ fetch: upFetch, indexKeysConfirmed: true }), createDhanAdapter({ fetch: dhanFetch })]), cipher, now: () => NOW, rateLimit: { max: 1000, windowMs: 60_000 }, instrumentVerified: () => true /* R4.1: these R4 reconciliation tests run as they will once the Upstox keys are confirmed; the default refusal is tested in r41CredentialLifecycle.test.ts */ });
  await as("a", async () => {
    inst["kite"] = (await svc.create(U.a as string, { providerId: "kite", name: "kite", config: { plan: "connect", api_key: KITE_API_KEY } })).instance.id;
    await svc.putCredential(U.a as string, inst["kite"] as string, { secret: KITE_SECRET, idempotencyKey: `k-${randomUUID()}` });
    inst["upstox"] = (await svc.create(U.a as string, { providerId: "upstox", name: "upstox", config: { label: "up" } })).instance.id;
    await svc.putCredential(U.a as string, inst["upstox"] as string, { secret: { access_token: UP_TOKEN }, idempotencyKey: `k-${randomUUID()}` });
    inst["dhan"] = (await svc.create(U.a as string, { providerId: "dhan", name: "dhan", config: { client_id: "1000000001" } })).instance.id;
    await svc.putCredential(U.a as string, inst["dhan"] as string, { secret: { access_token: DHAN_TOKEN }, idempotencyKey: `k-${randomUUID()}` });
  });
});
afterAll(async () => { await pool?.end(); await dropRoles(o, Object.values(R)); await o.end(); });

describe("migration 0064: market_data_checks", () => {
  it("owner-only FORCE RLS, append-only trigger, and narrow grants for the real roles", async () => {
    const t = (await o.query("select relrowsecurity, relforcerowsecurity from pg_class where oid = 'public.market_data_checks'::regclass")).rows[0];
    expect(t).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
    expect((await o.query("select polname, polcmd from pg_policy where polrelid = 'public.market_data_checks'::regclass")).rows).toEqual([{ polname: "market_data_checks_owner_only", polcmd: "*" }]);
    expect((await o.query("select tgname from pg_trigger where tgrelid = 'public.market_data_checks'::regclass and not tgisinternal")).rows.map((r) => r.tgname)).toEqual(["market_data_checks_no_update_delete"]);
    const priv = async (role: string, p: string) => (await o.query("select has_table_privilege($1, 'public.market_data_checks', $2) as v", [role, p])).rows[0].v;
    expect([await priv(R.app, "SELECT"), await priv(R.app, "INSERT"), await priv(R.app, "UPDATE"), await priv(R.app, "DELETE"), await priv(R.app, "TRUNCATE")]).toEqual([true, true, false, false, false]);
    for (const r of [R.auth, R.plat]) for (const p of ["SELECT", "INSERT", "UPDATE", "DELETE"]) expect(await priv(r, p), `${r} ${p}`).toBe(false);
  });
});

describe("market-data verification through the service (real role, real RLS)", () => {
  it("a connection test records only enum evidence, and proves data flow from the exchange timestamp", async () => {
    const r = await as("a", () => svc.test(U.a as string, inst["kite"] as string));
    expect(r.result).toMatchObject({ ok: true, authenticated: true, receivingData: true, evidence: { plan: "connect", quoteTimestamp: "EXCHANGE" } });
    const ev = (await o.query("select detail from integration_events where instance_id = $1 and kind = 'TEST_PASSED' order by created_at desc limit 1", [inst["kite"]])).rows[0].detail;
    expect(ev).toMatchObject({ ev_plan: "connect", ev_quoteTimestamp: "EXCHANGE", receivingData: true });
  });
  it("two providers within tolerance AGREE; beyond it CONFLICT with both observations kept and no winner", async () => {
    const agree = await as("a", () => svc.checkMarketData(U.a as string, { instrument: "NSE:NIFTY 50", instanceIds: [inst["kite"], inst["upstox"]] }));
    expect(agree.check).toMatchObject({ verdict: "AGREE", providers: ["kite", "upstox"], toleranceBps: 50, observationType: "QUOTE" });
    expect(agree.check.observations).toHaveLength(2);
    state.upPrice = 24600;
    const c = await as("a", () => svc.checkMarketData(U.a as string, { instrument: "NSE:NIFTY 50", instanceIds: [inst["kite"], inst["upstox"]] }));
    expect(c.check.verdict).toBe("CONFLICT");
    expect(c.check.differenceBps).toBe("102.6071"); // |24600 - 24350.15| / 24350.15 * 10000 = 102.60717..., rounded down to 4 places
    expect((c.check.observations as Array<{ observation: { values: { last: string } } }>).map((x) => x.observation.values.last)).toEqual(["24350.15", "24600"]);
    expect(c.check).not.toHaveProperty("chosen");
    state.upPrice = 24351;
  });
  it("a single provider gives its own quality: VALID when fresh, STALE when old", async () => {
    expect((await as("a", () => svc.checkMarketData(U.a as string, { instrument: "NSE:NIFTY 50", instanceIds: [inst["kite"]] }))).check.verdict).toBe("VALID");
    state.kiteTs = "2026-11-13 15:29:59";
    expect((await as("a", () => svc.checkMarketData(U.a as string, { instrument: "NSE:NIFTY 50", instanceIds: [inst["kite"]] }))).check.verdict).toBe("STALE");
    state.kiteTs = "2026-11-16 10:29:58";
  });
  it("one provider failing makes the pair NOT_COMPARABLE with the provider's fixed error code", async () => {
    state.upStatus = 401;
    const r = await as("a", () => svc.checkMarketData(U.a as string, { instrument: "NSE:NIFTY 50", instanceIds: [inst["kite"], inst["upstox"]] }));
    expect(r.check.verdict).toBe("NOT_COMPARABLE");
    expect(r.check.issues).toEqual(expect.arrayContaining([{ code: "PROVIDER_ERROR", provider: "upstox", detail: "CREDENTIAL_EXPIRED" }]));
    state.upStatus = 200;
  });
  it("refusals happen BEFORE any external call: unsupported instrument, same provider, a provider without market data, someone else's connection", async () => {
    const before = state.calls;
    await expect(as("a", () => svc.checkMarketData(U.a as string, { instrument: "NSE:RELIANCE", instanceIds: [inst["kite"]] }))).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(as("a", () => svc.checkMarketData(U.a as string, { instrument: "NSE:NIFTY 50", instanceIds: [inst["kite"], inst["kite"]] }))).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(as("a", () => svc.checkMarketData(U.a as string, { instrument: "NSE:NIFTY 50", instanceIds: [inst["dhan"]] }))).rejects.toMatchObject({ code: "CONFLICT", reasons: ["not_market_data"] });
    await expect(as("b", () => svc.checkMarketData(U.b as string, { instrument: "NSE:NIFTY 50", instanceIds: [inst["kite"]] }))).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(state.calls).toBe(before);
  });
  it("owner isolation: another user sees none of the checks; the database rows hold no credential", async () => {
    expect((await as("b", () => svc.marketDataChecks(U.b as string))).length).toBe(0);
    const mine = await as("a", () => svc.marketDataChecks(U.a as string));
    expect(mine.length).toBeGreaterThanOrEqual(5);
    const dump = JSON.stringify((await o.query("select * from market_data_checks where user_id = $1", [U.a])).rows) + JSON.stringify((await o.query("select * from integration_events where user_id = $1", [U.a])).rows) + JSON.stringify((await o.query("select * from audit_events where actor_id = $1", [U.a])).rows);
    for (const s of [KITE_SECRET.access_token, UP_TOKEN, DHAN_TOKEN, "syn@example.test", "SYN001"]) expect(dump).not.toContain(s);
    expect((await o.query("select count(*)::int as n from audit_events where actor_id = $1 and event_type = 'MARKET_DATA_CHECK'", [U.a])).rows[0].n).toBe(mine.length);
    expect((await o.query("select count(*)::int as n from integration_events where user_id = $1 and kind = 'MARKET_DATA_CHECKED'", [U.a])).rows[0].n).toBeGreaterThanOrEqual(mine.length);
  });
  it("rows are append-only for the owner too, and a row for another user is refused by RLS", async () => {
    const c = pool; const client = await c.connect();
    try {
      await expect(as("a", () => recordMarketDataCheck(dbAs(R.app).db, U.b as string, { instrument: "NSE:NIFTY 50", observationType: "QUOTE", providers: ["kite"], verdict: "VALID", observations: [], issues: [], toleranceBps: null, differenceBps: null }))).rejects.toThrow();
      await client.query("begin"); await client.query("select public.twins_bind_session($1)", [tok["a"]]);
      await expect(client.query("update market_data_checks set verdict = 'AGREE' where user_id = $1", [U.a])).rejects.toThrow(/permission denied|append-only/);
      await client.query("rollback");
      await client.query("begin"); await client.query("select public.twins_bind_session($1)", [tok["a"]]);
      await expect(client.query("delete from market_data_checks where user_id = $1", [U.a])).rejects.toThrow(/permission denied|append-only/);
      await client.query("rollback");
    } finally { client.release(); }
    await expect(o.query("update market_data_checks set verdict = 'AGREE' where user_id = $1", [U.a])).rejects.toThrow(/append-only/); // even the owner role
  });
  it("readiness facts are derived from the user's own records", async () => {
    const rows = await as("a", () => svc.readiness(U.a as string));
    const kite = rows.find((r) => r.id === "kite")?.you, up = rows.find((r) => r.id === "upstox")?.you, dhan = rows.find((r) => r.id === "dhan")?.you;
    expect(kite).toMatchObject({ connections: 1, evidence: { plan: "connect", quoteTimestamp: "EXCHANGE" }, lastCheckVerdict: expect.any(String) });
    expect(kite?.lastSuccessfulTestAt).not.toBeNull(); expect(kite?.lastDataAt).not.toBeNull();
    expect(up).toMatchObject({ connections: 1, lastSuccessfulTestAt: null, lastDataAt: null, dataFreshness: "NEVER" }); // never tested: nothing claimed
    expect(dhan).toMatchObject({ connections: 1, lastCheckVerdict: null });
    expect((await as("b", () => svc.readiness(U.b as string))).every((r) => r.you.connections === 0)).toBe(true);
    if (process.env["R4_CAPTURE"] === "1") { // the e2e stub serves the REAL service output (synthetic provider values), so the browser test exercises the strict relay schemas against it
      const checks = await as("a", () => svc.marketDataChecks(U.a as string));
      writeFileSync("frontend/e2e/fixtures/r4.sample.json", `${JSON.stringify({ _note: "Captured from IntegrationService (real PostgreSQL, real runtime role) by tests/integration/integrations/r4MarketDataChecks.test.ts with R4_CAPTURE=1. Providers were OFFLINE fakes: every price and time is SYNTHETIC, not market data.", readiness: rows, checks, conflict: checks.find((c) => c.verdict === "CONFLICT") }, null, 1)}\n`);
    }
  });
});
