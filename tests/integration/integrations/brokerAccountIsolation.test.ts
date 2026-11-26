/**
 * 26 Nov 2026, admin/trader integration correction: MY ZERODHA ACCOUNT on REAL PostgreSQL, as the REAL API role bound by real session tokens. Two traders and an administrator each have
 * their OWN Kite connection (Kite Connect apps are single-user: one app per Zerodha client). Proves: a trader reads only their own account, with their own token; another trader and an
 * administrator get NOT_FOUND for it and cause no request to Kite; an expired token is refused before any request; a token Kite rejects is reported, not retried. Kite is an OFFLINE fake;
 * every credential is SYNTHETIC and random per run. Nothing here is real provider evidence.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { requireTestDatabaseUrl } from "../targetConfig";
import { dbAs, dropRoles, roleFromScripts } from "../support/rolePools";
import { runWithSessionCredential } from "../../../packages/database/src/withUser";
import { buildCatalogue } from "../../../apps/api/src/integrations/catalogue";
import { EnvelopeCipher, loadKeyRing } from "../../../apps/api/src/integrations/secretCipher";
import { IntegrationService } from "../../../apps/api/src/integrations/service";
import { createKiteAdapter } from "../../../apps/api/src/integrations/adapters/kite";

const sfx = randomBytes(3).toString("hex"), R = { app: `ba_app_${sfx}` };
const clock = { t: Date.parse("2026-11-26T04:00:00.000Z") }, now = () => new Date(clock.t);
const KEY = { a: "kiteappkeyaaa1", b: "kiteappkeybbb2", admin: "kiteappkeyadm3" } as Record<string, string>;
const TOKEN: Record<string, string> = { a: `kta${randomBytes(12).toString("hex")}AAAA`, b: `ktb${randomBytes(12).toString("hex")}BBBB`, admin: `ktc${randomBytes(12).toString("hex")}CCCC` };
const calls: Array<{ path: string; method: string; auth: string }> = [], rejectToken = new Set<string>();
const ok = (data: unknown) => new Response(JSON.stringify({ status: "success", data }), { status: 200, headers: { "content-type": "application/json" } });
const kiteFetch = (async (url: string, init: RequestInit = {}) => {
  const u = new URL(url), auth = String((init.headers as Record<string, string> | undefined)?.["Authorization"] ?? (init.headers as Record<string, string> | undefined)?.["authorization"] ?? "");
  calls.push({ path: u.pathname, method: init.method ?? "GET", auth });
  if ([...rejectToken].some((t) => auth.endsWith(`:${t}`))) return new Response(JSON.stringify({ status: "error", error_type: "TokenException", message: "Incorrect `api_key` or `access_token`." }), { status: 403, headers: { "content-type": "application/json" } });
  const who = Object.keys(TOKEN).find((k) => auth.endsWith(`:${TOKEN[k]}`)) ?? "unknown";
  if (u.pathname === "/user/profile") return ok({ user_id: `ID${who.toUpperCase()}01`, user_type: "individual", email: `${who}@example.invalid`, user_name: `Person ${who}`, user_shortname: who, broker: "ZERODHA", exchanges: ["NSE", "NFO"], products: ["CNC"], order_types: ["LIMIT"], avatar_url: null, meta: { demat_consent: "consent" } });
  if (u.pathname === "/user/margins") return ok({ equity: { enabled: true, net: who === "a" ? 1111.5 : 2222.5, available: { cash: 1, opening_balance: 1, live_balance: 1, intraday_payin: 0, adhoc_margin: 0, collateral: 0 }, utilised: { debits: 0 } } });
  if (u.pathname === "/portfolio/holdings") return ok([{ tradingsymbol: `HOLD${who.toUpperCase()}`, exchange: "NSE", instrument_token: 779521, quantity: 3, average_price: 100.5 }]);
  if (u.pathname === "/portfolio/positions") return ok({ net: [], day: [] });
  return new Response("not found", { status: 404 });
}) as unknown as typeof fetch;

let o: pg.Client, pool: pg.Pool, svc: IntegrationService;
const U: Record<string, string> = {}, tok: Record<string, string> = {}, inst: Record<string, string> = {};
const as = <T>(k: string, fn: () => Promise<T>): Promise<T> => runWithSessionCredential(tok[k] as string, fn);
const reasons = async (p: Promise<unknown>): Promise<string[]> => p.then(() => ["(resolved)"], (e: { reasons?: string[]; code?: string }) => (e.reasons?.length ? e.reasons : [String(e.code)]));
const mark = (): number => calls.length;

beforeAll(async () => {
  o = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await o.connect();
  await roleFromScripts(o, R.app, ["app"]);
  for (const [k, role] of [["a", "TRADER"], ["b", "TRADER"], ["admin", "ADMIN"]] as const) {
    const id = randomUUID(); U[k] = id;
    await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)");
    await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', $3, true)", [id, `${k}-${sfx}@ba.example`, role]); await o.query("commit");
    const t = "tws_" + randomBytes(32).toString("base64url"); tok[k] = t;
    await o.query("insert into user_sessions (id, user_id, token_hash, created_at, expires_at) values (gen_random_uuid(), $1, $2, now(), now() + interval '1 hour')", [id, createHash("sha256").update(t).digest("hex")]);
  }
  const d = dbAs(R.app); pool = d.pool;
  const cipher = new EnvelopeCipher(loadKeyRing({ TWINS_SECRET_KEYS: JSON.stringify({ k1: randomBytes(32).toString("base64") }), TWINS_SECRET_ACTIVE_KEY: "k1" }));
  svc = new IntegrationService({ db: d.db, catalogue: buildCatalogue({}, [createKiteAdapter({ fetch: kiteFetch })]), cipher, now, rateLimit: { max: 1000, windowMs: 60_000 }, testTimeoutMs: 2000 });
  // each person connects THEIR OWN Kite app and token (personal plan: account reads need no market-data plan)
  for (const k of ["a", "b", "admin"]) await as(k, async () => {
    const id = (await svc.create(U[k] as string, { providerId: "kite", name: "my zerodha", config: { plan: "personal", api_key: KEY[k] as string } })).instance.id; inst[k] = id;
    await svc.putCredential(U[k] as string, id, { secret: { access_token: TOKEN[k] as string }, idempotencyKey: `k-${randomUUID()}` });
    expect((await svc.test(U[k] as string, id)).instance).toMatchObject({ dimensions: { auth: "AUTHENTICATED" } });
    await svc.enable(U[k] as string, id);
  });
});
afterAll(async () => { await pool?.end(); await dropRoles(o, Object.values(R)); await o.end(); });

describe("My Zerodha account: each person's own, read-only", () => {
  it("trader A reads their own account: four GETs, A's own key and token only; personal fields dropped; no credential in the answer; audited without data", async () => {
    const m = mark(), r = await as("a", () => svc.brokerAccount(U.a as string, inst.a as string));
    expect(calls.slice(m).map((c) => `${c.method} ${c.path}`)).toEqual(["GET /user/profile", "GET /user/margins", "GET /portfolio/holdings", "GET /portfolio/positions"]);
    expect(calls.slice(m).every((c) => c.auth === `token ${KEY.a}:${TOKEN.a}`)).toBe(true);
    expect(r).toMatchObject({ errorCode: null, account: { provenance: "BROKER_ACCOUNT_READ", profile: { ok: true }, margins: { ok: true, value: { equity: { net: "1111.5" } } }, holdings: { ok: true, value: { holdings: [{ tradingSymbol: "HOLDA", quantity: 3, averagePrice: "100.5" }] } }, positions: { ok: true } } });
    const text = JSON.stringify(r);
    for (const secret of [TOKEN.a, "a@example.invalid", "Person a", "IDA01"]) expect(text).not.toContain(secret);
    const audit = (await o.query("select metadata from audit_events where event_type = 'INTEGRATION_ACCOUNT_READ' and entity_id = $1", [inst.a])).rows as Array<{ metadata: Record<string, unknown> }>;
    expect(audit).toHaveLength(1);
    expect(audit[0]?.metadata).toEqual({ providerId: "kite" });
  });
  it("trader B and an administrator cannot read trader A's account: NOT_FOUND, and Kite is never called", async () => {
    const m = mark();
    expect(await as("b", () => reasons(svc.brokerAccount(U.b as string, inst.a as string)))).toEqual(["NOT_FOUND"]);
    expect(await as("admin", () => reasons(svc.brokerAccount(U.admin as string, inst.a as string)))).toEqual(["NOT_FOUND"]);
    // a forged identity cannot help: the session binds the user; naming A while bound as B still finds nothing
    expect(await as("b", () => reasons(svc.brokerAccount(U.a as string, inst.a as string)))).not.toEqual(["(resolved)"]);
    expect(calls.slice(m)).toEqual([]);
  });
  it("trader B reads only their own account, with B's own token; the administrator's own connection is separate too", async () => {
    let m = mark(); const r = await as("b", () => svc.brokerAccount(U.b as string, inst.b as string));
    expect(r.account?.margins).toMatchObject({ ok: true, value: { equity: { net: "2222.5" } } });
    expect(calls.slice(m).every((c) => c.auth === `token ${KEY.b}:${TOKEN.b}`)).toBe(true);
    m = mark(); await as("admin", () => svc.brokerAccount(U.admin as string, inst.admin as string));
    expect(calls.slice(m).every((c) => c.auth === `token ${KEY.admin}:${TOKEN.admin}`)).toBe(true);
    // listing: everyone sees only their own connection
    for (const k of ["a", "b", "admin"]) expect((await as(k, () => svc.list(U[k] as string))).map((i) => i.id)).toEqual([inst[k]]);
  });
  it("a token Kite rejects is reported as CREDENTIAL_EXPIRED after ONE request (nothing more is sent)", async () => {
    rejectToken.add(TOKEN.b as string);
    try { const m = mark(), r = await as("b", () => svc.brokerAccount(U.b as string, inst.b as string)); expect(r).toMatchObject({ account: null, errorCode: "CREDENTIAL_EXPIRED" }); expect(calls.slice(m)).toHaveLength(1); }
    finally { rejectToken.delete(TOKEN.b as string); }
  });
  it("past the documented daily expiry (06:00 IST), the read is refused BEFORE any request to Kite", async () => {
    const saved = clock.t; clock.t += 2 * 86_400_000;
    try { const m = mark(); expect(await as("a", () => reasons(svc.brokerAccount(U.a as string, inst.a as string)))).toEqual(["credential_expired"]); expect(calls.slice(m)).toEqual([]); }
    finally { clock.t = saved; }
  });
});
