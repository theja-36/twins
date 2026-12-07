/**
 * R4.1 against REAL PostgreSQL, as a REAL runtime role built from the role scripts (app-role.sql), bound by real session tokens: the whole frontend-to-backend credential lifecycle the Integration
 * Hub drives (configure, store the app secret, PROVIDER SIGN-IN, test, enable, expiry, sign in again, rotate, revoke, disconnect), migration 0065, tenant isolation and "no plaintext anywhere".
 * Providers are OFFLINE fakes shaped to the official documentation; every credential, token and code here is SYNTHETIC and random per run. Nothing in this file is real provider evidence.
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
import { createUpstoxAdapter } from "../../../apps/api/src/integrations/adapters/upstox";
import { createDhanAdapter } from "../../../apps/api/src/integrations/adapters/dhan";

const sfx = randomBytes(3).toString("hex"), R = { app: `r41_app_${sfx}`, auth: `r41_auth_${sfx}`, plat: `r41_plat_${sfx}` };
const T0 = Date.parse("2026-11-16T05:00:00.000Z"); // 10:30 IST, Monday
const clock = { t: T0 }, now = () => new Date(clock.t);
const hex = (n: number) => randomBytes(n).toString("hex");
const KITE_KEY = "kitepublickey01", KITE_SECRET = `ks${hex(14)}WXYZ`, KITE_TOKENS = [`kat${hex(14)}ABCD`, `kat${hex(14)}EFGH`, `kat${hex(14)}IJKL`], KITE_CODES = [`rt${hex(12)}`, `rt${hex(12)}`, `rt${hex(12)}`, `rt${hex(12)}`, `rt${hex(12)}`];
const UP_SECRET = `us${hex(6)}`, UP_TOKEN = `up.${hex(20)}.MNOP`, UP_CODE = `uc${hex(4)}`, DHAN_TOKEN = `dh.${hex(20)}.QRST`, PASTED = `kat${hex(14)}UVWX`;
const SECRETS = [KITE_SECRET, ...KITE_TOKENS, ...KITE_CODES, UP_SECRET, UP_TOKEN, UP_CODE, DHAN_TOKEN, PASTED];
const ist = (ms: number) => new Date(ms + 330 * 60_000).toISOString().slice(0, 19).replace("T", " ");
const jr = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
const P = { kiteExchange: 0, kiteRead: 0, upExchange: 0, upRead: 0, dhan: 0, issued: 0, refuse: false, hang: false };
const total = () => P.kiteExchange + P.kiteRead + P.upExchange + P.upRead + P.dhan;
const kiteFetch = (async (u: string, init: RequestInit = {}) => {
  const path = new URL(String(u)).pathname;
  if (path === "/session/token") { P.kiteExchange++; if (P.hang) return new Promise<Response>(() => undefined); if (P.refuse) return jr({ status: "error", error_type: "TokenException", message: "Token is invalid or has expired." }, 403);
    return jr({ status: "success", data: { access_token: KITE_TOKENS[P.issued++], api_key: KITE_KEY, user_id: "SYN001", email: "syn@example.test", refresh_token: "synrefresh0001", public_token: "synpublic0001" } }); }
  P.kiteRead++; void init;
  return path === "/user/profile" ? jr({ status: "success", data: { user_id: "SYN001" } }) : jr({ status: "success", data: { "NSE:NIFTY 50": { last_price: 24350.15, timestamp: ist(clock.t - 2000) } } });
}) as unknown as typeof fetch;
const upFetch = (async (u: string) => {
  const path = new URL(String(u)).pathname;
  if (path === "/v2/login/authorization/token") { P.upExchange++; return jr({ access_token: UP_TOKEN, extended_token: "synextended0001", email: "syn@example.test", user_id: "SYN002" }); }
  P.upRead++; return jr({ status: "success", data: { is_active: true, email: "syn@example.test" } });
}) as unknown as typeof fetch;
const dhanFetch = (async () => { P.dhan++; return jr({ dhanClientId: "1000000001", tokenValidity: "17/11/2026 15:37", dataPlan: "Active" }); }) as unknown as typeof fetch;

let o: pg.Client, pool: pg.Pool, svc: IntegrationService, cipher: EnvelopeCipher, db: ReturnType<typeof dbAs>["db"];
const U: Record<string, string> = {}, tok: Record<string, string> = {}, inst: Record<string, string> = {};
const as = <T>(k: string, fn: () => Promise<T>): Promise<T> => runWithSessionCredential(tok[k] as string, fn);
const reasons = async (p: Promise<unknown>): Promise<string[]> => p.then(() => ["(resolved)"], (e: { reasons?: string[]; code?: string }) => (e.reasons?.length ? e.reasons : [String(e.code)]));
const adapters = () => [createKiteAdapter({ fetch: kiteFetch }), createUpstoxAdapter({ fetch: upFetch }), createDhanAdapter({ fetch: dhanFetch })];
const idem = () => `k-${randomUUID()}`;
const events = async (id: string) => (await o.query("select kind, dimension, from_state, to_state, detail, actor from integration_events where instance_id = $1 order by created_at, kind", [id])).rows as Array<{ kind: string; dimension: string | null; from_state: string | null; to_state: string | null; detail: Record<string, unknown>; actor: string }>;

beforeAll(async () => {
  o = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await o.connect();
  await roleFromScripts(o, R.app, ["app"]); await roleFromScripts(o, R.auth, ["auth"]); await roleFromScripts(o, R.plat, ["platform"]);
  for (const k of ["a", "b"]) {
    const id = randomUUID(); U[k] = id;
    await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)"); await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', 'TRADER', true)", [id, `${k}-${sfx}@r41.example`]); await o.query("commit");
    const t = "tws_" + randomBytes(32).toString("base64url"); tok[k] = t;
    await o.query("insert into user_sessions (id, user_id, token_hash, created_at, expires_at) values (gen_random_uuid(), $1, $2, now(), now() + interval '1 hour')", [id, createHash("sha256").update(t).digest("hex")]);
  }
  const d = dbAs(R.app); pool = d.pool; db = d.db;
  cipher = new EnvelopeCipher(loadKeyRing({ TWINS_SECRET_KEYS: JSON.stringify({ k1: randomBytes(32).toString("base64") }), TWINS_SECRET_ACTIVE_KEY: "k1" }));
  svc = new IntegrationService({ db, catalogue: buildCatalogue({}, adapters()), cipher, now, rateLimit: { max: 1000, windowMs: 60_000 }, testTimeoutMs: 400 });
});
afterAll(async () => { await pool?.end(); await dropRoles(o, Object.values(R)); await o.end(); });

describe("migration 0065: credential metadata columns", () => {
  it("adds five columns to integration_instances with their checks, and no table, policy, trigger or grant", async () => {
    const cols = (await o.query("select column_name, data_type, is_nullable from information_schema.columns where table_schema = 'public' and table_name = 'integration_instances' and column_name in ('credential_fields', 'credential_expires_at', 'credential_expiry_basis', 'last_verified_at', 'last_data_at') order by column_name")).rows;
    expect(cols).toEqual([{ column_name: "credential_expires_at", data_type: "timestamp with time zone", is_nullable: "YES" }, { column_name: "credential_expiry_basis", data_type: "text", is_nullable: "YES" }, { column_name: "credential_fields", data_type: "jsonb", is_nullable: "NO" }, { column_name: "last_data_at", data_type: "timestamp with time zone", is_nullable: "YES" }, { column_name: "last_verified_at", data_type: "timestamp with time zone", is_nullable: "YES" }]);
    expect((await o.query("select relrowsecurity, relforcerowsecurity from pg_class where oid = 'public.integration_instances'::regclass")).rows[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
    expect((await o.query("select tgname from pg_trigger where tgrelid = 'public.integration_instances'::regclass and not tgisinternal")).rows.map((r) => r.tgname)).toEqual(["integration_instances_guard"]);
    expect((await o.query("select polname from pg_policy where polrelid = 'public.integration_instances'::regclass order by polname")).rows.map((r) => r.polname)).toEqual(["integration_instances_ai_gateway_door", "integration_instances_owner_only", "integration_instances_telegram_door", "integration_instances_usage_reader", "integration_instances_web_door"]); // exactly the pre-R4.1 policies (0050, 0057), plus D49's gateway door (0077: a platform owner's OpenRouter instance only) and the Web Intelligence door (0079: web-crawler instances only, SELECT)
    const priv = async (role: string, p: string) => (await o.query("select has_table_privilege($1, 'public.integration_instances', $2) as v", [role, p])).rows[0].v;
    expect([await priv(R.app, "DELETE"), await priv(R.app, "TRUNCATE")]).toEqual([false, false]);
    for (const r of [R.auth, R.plat]) for (const p of ["SELECT", "INSERT", "UPDATE", "DELETE"]) expect(await priv(r, p), `${r} ${p}`).toBe(false);
    // the NOLOGIN door roles read none of the new metadata: the Telegram door keeps exactly its eighteen pre-0065 columns (its table-wide grant of 0057 is now a column grant), the usage reader its nine
    const NEW = ["credential_fields", "credential_expires_at", "credential_expiry_basis", "last_verified_at", "last_data_at"], col = async (role: string, c: string) => (await o.query("select has_column_privilege($1, 'public.integration_instances', $2, 'SELECT') as v", [role, c])).rows[0].v;
    for (const role of ["twins_telegram_door", "twins_usage_reader", "twins_ops_door", "twins_marketplace_door", "twins_budget_door"]) { expect(await priv(role, "SELECT"), `${role} table-wide`).toBe(false); for (const c of NEW) expect(await col(role, c), `${role}.${c}`).toBe(false); }
    expect((await o.query("select column_name from information_schema.column_privileges where table_schema = 'public' and table_name = 'integration_instances' and grantee = 'twins_telegram_door' and privilege_type = 'SELECT' order by 1")).rows.map((r) => r.column_name)).toEqual(["admin_state", "auth_state", "config", "config_state", "connectivity_state", "created_at", "disconnected_at", "id", "ingestion_state", "last_error_code", "last_test_at", "last_test_ok", "name", "provider_id", "quality_state", "scope", "updated_at", "user_id"]);
    for (const c of ["config", "admin_state", "disconnected_at", "id", "user_id"]) expect(await col("twins_telegram_door", c), c).toBe(true); // what its webhook lookup reads
    // the checks hold for every role, including the owner path
    const id = randomUUID(); await o.query("insert into integration_instances (id, user_id, provider_id, name) values ($1, $2, 'mock-test', $3)", [id, U.a, `chk-${sfx}`]);
    await expect(o.query("update integration_instances set credential_expires_at = now() where id = $1", [id])).rejects.toThrow(/integration_instances_expiry_pair_check/);
    await expect(o.query("update integration_instances set credential_expires_at = now(), credential_expiry_basis = 'GUESSED' where id = $1", [id])).rejects.toThrow(/integration_instances_expiry_basis_check/);
    await expect(o.query("update integration_instances set credential_fields = '[]'::jsonb where id = $1", [id])).rejects.toThrow(/integration_instances_credential_fields_check/);
    await expect(o.query("update integration_instances set credential_fields = $2::jsonb where id = $1", [id, JSON.stringify({ k: "x".repeat(2000) })])).rejects.toThrow(/integration_instances_credential_fields_check/);
  });
});

describe("Kite, entirely from the hub: configure -> store the app secret -> sign in -> test -> enable", () => {
  let state1 = "";
  it("configure, then store ONLY the app secret: authentication is pending, the stored field is named with its last four characters, and a test is refused (sign-in first) before any external call", async () => {
    await as("a", async () => {
      const c = await svc.create(U.a as string, { providerId: "kite", name: "kite", config: { plan: "connect", api_key: KITE_KEY } }); inst["kite"] = c.instance.id;
      expect(c.instance).toMatchObject({ summary: "CONFIGURED", credential: { state: "NONE", fields: [], expiry: null, storedAt: null }, login: { codeParam: "request_token", ready: false, missing: ["secret:api_secret"], tokenStored: false }, lastVerifiedAt: null, lastDataAt: null });
      const p = await svc.putCredential(U.a as string, inst["kite"] as string, { secret: { api_secret: KITE_SECRET }, idempotencyKey: idem() });
      expect(p.instance).toMatchObject({ summary: "AUTHENTICATION_PENDING", credential: { state: "ACTIVE", activeVersion: 1, fields: [{ key: "api_secret", hint: "WXYZ" }], expiry: null }, login: { ready: true, missing: [], tokenStored: false } });
      expect(await reasons(svc.test(U.a as string, inst["kite"] as string))).toEqual(["login_required"]);
    });
    expect(total()).toBe(0);
  });
  it("sign-in start returns Zerodha's own address with only the public key and a state; only the state's hash is recorded", async () => {
    const s = await as("a", () => svc.loginStart(U.a as string, inst["kite"] as string)); state1 = s.state;
    const u = new URL(s.url); expect(`${u.origin}${u.pathname}`).toBe("https://kite.zerodha.com/connect/login");
    expect(Object.fromEntries(u.searchParams)).toEqual({ v: "3", api_key: KITE_KEY, redirect_params: `state=${s.state}` });
    expect(s).toMatchObject({ codeParam: "request_token", expiresAt: new Date(T0 + 600_000).toISOString() }); expect(s.state.startsWith(`${inst["kite"]}.`)).toBe(true);
    const ev = (await events(inst["kite"] as string)).filter((e) => e.kind === "LOGIN_STARTED"); expect(ev).toHaveLength(1);
    expect(ev[0]?.detail).toMatchObject({ stateHash: createHash("sha256").update(s.state).digest("hex").slice(0, 48), reason: "user_started_provider_sign_in" }); expect(JSON.stringify(ev)).not.toContain(s.state.split(".")[1] as string);
    expect(total()).toBe(0);
  });
  it("a wrong, foreign or malformed state is refused before any external call, and does not spend the real sign-in", async () => {
    await as("a", async () => {
      expect(await reasons(svc.loginComplete(U.a as string, inst["kite"] as string, { code: KITE_CODES[0], state: `${inst["kite"]}.${randomBytes(24).toString("base64url")}` }))).toEqual(["login_state_invalid"]);
      expect(await reasons(svc.loginComplete(U.a as string, inst["kite"] as string, { code: KITE_CODES[0], state: `${randomUUID()}.${randomBytes(24).toString("base64url")}` }))).toEqual(["login_state_invalid"]);
      expect(await reasons(svc.loginComplete(U.a as string, inst["kite"] as string, { code: "bad code!", state: state1 }))).toEqual(["VALIDATION"]);
    });
    expect(total()).toBe(0);
  });
  it("completing the sign-in stores the token encrypted as a new version with the documented 06:00 IST expiry; the state works ONCE", async () => {
    await as("a", async () => {
      const s = { state: state1 }, r = await svc.loginComplete(U.a as string, inst["kite"] as string, { code: KITE_CODES[0], state: s.state });
      expect(r.result).toEqual({ ok: true, errorCode: null, version: 2 });
      expect(r.instance).toMatchObject({ summary: "AUTHENTICATION_PENDING", dimensions: { auth: "PENDING", admin: "DISABLED" }, credential: { state: "ACTIVE", activeVersion: 2, versions: 2, expiry: { at: "2026-11-17T00:30:00.000Z", basis: "DOCUMENTED_DAILY_CUTOFF", passed: false } }, login: { ready: true, tokenStored: true } });
      expect([...r.instance.credential.fields].sort((x, y) => x.key.localeCompare(y.key))).toEqual([{ key: "access_token", hint: "ABCD" }, { key: "api_secret", hint: "WXYZ" }]);
      expect(await reasons(svc.loginComplete(U.a as string, inst["kite"] as string, { code: KITE_CODES[1], state: s.state }))).toEqual(["login_state_invalid"]); // the same state again: refused
    });
    expect([P.kiteExchange, P.kiteRead]).toEqual([1, 0]); // exactly ONE exchange; a sign-in alone proves nothing else
  });
  it("the test proves authentication, connectivity and data separately; enabling is possible only after it; every transition cites a reason and its evidence", async () => {
    await as("a", async () => {
      expect(await reasons(svc.enable(U.a as string, inst["kite"] as string))).toEqual(["test_required"]);
      const t = await svc.test(U.a as string, inst["kite"] as string);
      expect(t.result).toMatchObject({ ok: true, authenticated: true, receivingData: true });
      expect(t.instance).toMatchObject({ summary: "DISABLED", dimensions: { auth: "AUTHENTICATED", connectivity: "CONNECTED", ingestion: "RECEIVING" }, lastVerifiedAt: now().toISOString(), lastDataAt: now().toISOString(), credential: { expiry: { at: "2026-11-17T00:30:00.000Z", basis: "DOCUMENTED_DAILY_CUTOFF" } } });
      expect(await svc.enable(U.a as string, inst["kite"] as string)).toMatchObject({ summary: "RECEIVING_DATA", provenance: "LIVE", dimensions: { admin: "ENABLED" } });
    });
    const ev = await events(inst["kite"] as string);
    for (const e of ev) { expect(typeof e.detail["reason"], `${e.kind} reason`).toBe("string"); expect(typeof e.detail["evidence"], `${e.kind} evidence`).toBe("string"); }
    const passed = ev.find((e) => e.kind === "TEST_PASSED"), run = String(passed?.detail["evidence"]);
    expect(run).toMatch(/^testrun:[0-9a-f-]{36}$/);
    expect((await o.query("select ok from integration_test_runs where id = $1 and instance_id = $2", [run.slice(8), inst["kite"]])).rows).toEqual([{ ok: true }]);
    expect(ev.map((e) => e.kind)).toEqual(["CREATED", "CREDENTIAL_ADDED", "AUTH_PENDING", "LOGIN_STARTED", "LOGIN_ATTEMPTED", "CREDENTIAL_ROTATED", "LOGIN_COMPLETED", "AUTH_CHANGED", "TEST_PASSED", "ENABLED"]);
    expect(ev.find((e) => e.kind === "AUTH_CHANGED")).toMatchObject({ dimension: "AUTH", from_state: "PENDING", to_state: "AUTHENTICATED" });
  });
});

describe("expiry: a token past its documented cutoff is no longer treated as authenticated", () => {
  it("at 06:00 IST the next read marks it EXPIRED and switches it off, once, with a system event and no external call; signing in again and a passing test restore it", async () => {
    const before = total(); clock.t = Date.parse("2026-11-17T00:30:00.000Z"); // exactly the cutoff
    await as("a", async () => {
      const l1 = (await svc.list(U.a as string)).find((i) => i.id === inst["kite"]);
      expect(l1).toMatchObject({ summary: "EXPIRED", provenance: "UNAVAILABLE", dimensions: { auth: "EXPIRED", connectivity: "UNKNOWN", ingestion: "NONE", admin: "DISABLED" }, credential: { state: "ACTIVE", expiry: { passed: true, at: "2026-11-17T00:30:00.000Z" } } });
      await svc.list(U.a as string); await svc.get(U.a as string, inst["kite"] as string);
      expect(await reasons(svc.enable(U.a as string, inst["kite"] as string))).toEqual(["test_required"]);
    });
    expect(total()).toBe(before);
    const ex = (await events(inst["kite"] as string)).filter((e) => e.kind === "AUTH_EXPIRED");
    expect(ex).toHaveLength(1); expect(ex[0]).toMatchObject({ actor: "system:expiry", from_state: "AUTHENTICATED", to_state: "EXPIRED", detail: { reason: "validity_window_passed", evidence: "expiry:DOCUMENTED_DAILY_CUTOFF", expiredAt: "2026-11-17T00:30:00.000Z" } });
    await as("a", async () => {
      const s = await svc.loginStart(U.a as string, inst["kite"] as string), r = await svc.loginComplete(U.a as string, inst["kite"] as string, { code: KITE_CODES[1], state: s.state });
      expect(r).toMatchObject({ result: { ok: true, version: 3 }, instance: { summary: "AUTHENTICATION_PENDING", credential: { activeVersion: 3, expiry: { at: "2026-11-18T00:30:00.000Z", passed: false } } } });
      expect((await svc.test(U.a as string, inst["kite"] as string)).instance).toMatchObject({ dimensions: { auth: "AUTHENTICATED", connectivity: "CONNECTED" }, lastVerifiedAt: now().toISOString() });
    });
    expect((await o.query("select version, status from integration_credentials where instance_id = $1 order by version", [inst["kite"]])).rows).toEqual([{ version: 1, status: "ROTATED" }, { version: 2, status: "ROTATED" }, { version: 3, status: "ACTIVE" }]);
  });
  it("a sign-in that takes longer than 10 minutes is refused, a provider refusal stores nothing, and a hung provider is cut off: each without changing the stored credential", async () => {
    await as("a", async () => {
      const s = await svc.loginStart(U.a as string, inst["kite"] as string), n = P.kiteExchange; clock.t += 601_000;
      expect(await reasons(svc.loginComplete(U.a as string, inst["kite"] as string, { code: KITE_CODES[2], state: s.state }))).toEqual(["login_state_expired"]); expect(P.kiteExchange).toBe(n);
      P.refuse = true; const s2 = await svc.loginStart(U.a as string, inst["kite"] as string), r2 = await svc.loginComplete(U.a as string, inst["kite"] as string, { code: KITE_CODES[2], state: s2.state }); P.refuse = false;
      expect(r2.result.ok).toBe(false); expect(r2.result.version).toBeNull(); expect(r2.instance.credential).toMatchObject({ activeVersion: 3, versions: 3 }); expect(P.kiteExchange).toBe(n + 1);
      P.hang = true; const s3 = await svc.loginStart(U.a as string, inst["kite"] as string), r3 = await svc.loginComplete(U.a as string, inst["kite"] as string, { code: KITE_CODES[3], state: s3.state }); P.hang = false;
      expect(r3.result).toEqual({ ok: false, errorCode: "TIMEOUT", version: null }); expect(r3.instance.credential.activeVersion).toBe(3);
    });
    const failed = (await events(inst["kite"] as string)).filter((e) => e.kind === "LOGIN_FAILED"); expect(failed).toHaveLength(2); expect(failed[1]?.detail).toMatchObject({ errorCode: "TIMEOUT", reason: "provider_refused_the_sign_in_code_timeout" });
  });
  it("two simultaneous completions of ONE sign-in reach the provider once: the state is consumed under the row lock", async () => {
    const n = P.kiteExchange, s = await as("a", () => svc.loginStart(U.a as string, inst["kite"] as string));
    const out = await Promise.all([0, 1].map(() => as("a", () => svc.loginComplete(U.a as string, inst["kite"] as string, { code: KITE_CODES[4], state: s.state }).then((r) => (r.result.ok ? "ok" : "failed"), (e: { reasons?: string[] }) => e.reasons?.[0] ?? "error"))));
    expect([...out].sort()).toEqual(["login_state_invalid", "ok"]); expect(P.kiteExchange).toBe(n + 1);
  });
});

describe("Upstox (OAuth 2.0) and Dhan", () => {
  it("Upstox: sign-in needs the client id, the redirect address and the app secret; the token gets the 03:30 IST expiry; an UNCONFIRMED index key (SENSEX; NIFTY 50 and NIFTY BANK were confirmed on 7 Dec 2026) stays OFF (verification refused before any call)", async () => {
    clock.t = T0;
    await as("a", async () => {
      inst["up"] = (await svc.create(U.a as string, { providerId: "upstox", name: "upstox", config: { label: "up" } })).instance.id;
      expect((await svc.get(U.a as string, inst["up"] as string)).login).toMatchObject({ ready: false, missing: ["config:client_id", "config:redirect_uri", "secret:client_secret"] });
      expect(await reasons(svc.loginStart(U.a as string, inst["up"] as string))).toEqual(["login_config_missing"]);
      await svc.configure(U.a as string, inst["up"] as string, { label: "up", client_id: "abcd1234-ef56", redirect_uri: "https://twins.example.com/integrations" });
      expect(await reasons(svc.loginStart(U.a as string, inst["up"] as string))).toEqual(["login_secret_missing"]);
      await svc.putCredential(U.a as string, inst["up"] as string, { secret: { client_secret: UP_SECRET }, idempotencyKey: idem() });
      const s = await svc.loginStart(U.a as string, inst["up"] as string), u = new URL(s.url);
      expect(`${u.origin}${u.pathname}`).toBe("https://api.upstox.com/v2/login/authorization/dialog"); expect(Object.fromEntries(u.searchParams)).toEqual({ response_type: "code", client_id: "abcd1234-ef56", redirect_uri: "https://twins.example.com/integrations", state: s.state });
      const r = await svc.loginComplete(U.a as string, inst["up"] as string, { code: UP_CODE, state: s.state });
      expect(r).toMatchObject({ result: { ok: true, version: 2 }, instance: { credential: { expiry: { at: "2026-11-16T22:00:00.000Z", basis: "DOCUMENTED_DAILY_CUTOFF" } }, marketData: { instruments: [{ id: "NSE:NIFTY 50", verified: true }, { id: "NSE:NIFTY BANK", verified: true }, { id: "BSE:SENSEX", verified: false }] } } });
      expect([...r.instance.credential.fields].sort((x, y) => x.key.localeCompare(y.key))).toEqual([{ key: "access_token", hint: "MNOP" }, { key: "client_secret", hint: null }]); // a short secret gets no hint
      const before = P.upRead, t = await svc.test(U.a as string, inst["up"] as string);
      expect(t.result).toMatchObject({ ok: true, authenticated: true, receivingData: null, evidence: { accountActive: true, quoteTimestamp: "ABSENT" } }); expect(P.upRead).toBe(before + 2); // the profile, then ONE quote for the confirmed NIFTY 50 key (this fake answers it with no entry)
      expect(t.instance).toMatchObject({ summary: "DISABLED", dimensions: { auth: "AUTHENTICATED", connectivity: "CONNECTED", ingestion: "NONE" }, lastDataAt: null, provenance: "UNAVAILABLE" });
      const calls = total();
      expect(await reasons(svc.checkMarketData(U.a as string, { instrument: "BSE:SENSEX", instanceIds: [inst["up"]] }))).toEqual(["instrument_unverified"]);
      expect(await reasons(svc.checkMarketData(U.a as string, { instrument: "BSE:SENSEX", instanceIds: [inst["kite"], inst["up"]] }))).toEqual(["instrument_unverified"]);
      expect(total()).toBe(calls);
      expect((await svc.get(U.a as string, inst["kite"] as string)).marketData).toEqual({ instruments: [{ id: "NSE:NIFTY 50", verified: true }, { id: "NSE:NIFTY BANK", verified: true }, { id: "BSE:SENSEX", verified: true }] });
    });
    expect(P.upExchange).toBe(1);
  });
  it("Dhan: the provider's own token validity becomes the recorded expiry (PROVIDER_REPORTED); it has no sign-in and its data flow stays unmeasured", async () => {
    await as("a", async () => {
      inst["dhan"] = (await svc.create(U.a as string, { providerId: "dhan", name: "dhan", config: { client_id: "1000000001" } })).instance.id;
      const p = await svc.putCredential(U.a as string, inst["dhan"] as string, { secret: { access_token: DHAN_TOKEN }, idempotencyKey: idem() });
      expect(p.instance).toMatchObject({ login: null, marketData: null, credential: { fields: [{ key: "access_token", hint: "QRST" }], expiry: null } });
      expect(await reasons(svc.loginStart(U.a as string, inst["dhan"] as string))).toEqual(["login_not_supported"]);
      const t = await svc.test(U.a as string, inst["dhan"] as string);
      expect(t).toMatchObject({ result: { ok: true, authenticated: true, receivingData: null }, instance: { lastDataAt: null, credential: { expiry: { at: "2026-11-17T10:07:00.000Z", basis: "PROVIDER_REPORTED", passed: false } } } });
    });
  });
});

describe("rotation, revocation and disconnection clear what was known", () => {
  it("a pasted token replaces every stored field; revoke and disconnect leave no field, no hint and no expiry; reconnect starts clean", async () => {
    await as("a", async () => {
      const p = await svc.putCredential(U.a as string, inst["kite"] as string, { secret: { access_token: PASTED }, idempotencyKey: idem() });
      expect(p.instance).toMatchObject({ summary: "AUTHENTICATION_PENDING", dimensions: { admin: "DISABLED" }, credential: { fields: [{ key: "access_token", hint: "UVWX" }] }, login: { ready: false, missing: ["secret:api_secret"], tokenStored: true } });
      const rv = await svc.revokeCredentials(U.a as string, inst["kite"] as string);
      expect(rv).toMatchObject({ credential: { state: "REVOKED", fields: [], expiry: null, storedAt: null }, dimensions: { auth: "NONE" } });
      expect(await reasons(svc.test(U.a as string, inst["kite"] as string))).toEqual(["no_credential"]);
      await svc.putCredential(U.a as string, inst["up"] as string, { secret: { access_token: UP_TOKEN }, idempotencyKey: idem() });
      const dc = await svc.disconnect(U.a as string, inst["up"] as string);
      expect(dc).toMatchObject({ summary: "DISCONNECTED", credential: { state: "REVOKED", fields: [], expiry: null }, login: { ready: false } });
      expect(await reasons(svc.loginStart(U.a as string, inst["up"] as string))).toEqual(["disconnected"]);
      expect(await svc.reconnect(U.a as string, inst["up"] as string)).toMatchObject({ summary: "CONFIGURED", credential: { fields: [], expiry: null } });
    });
    expect((await o.query("select credential_fields, credential_expires_at, credential_expiry_basis from integration_instances where id = any($1::uuid[])", [[inst["kite"], inst["up"]]])).rows).toEqual([{ credential_fields: {}, credential_expires_at: null, credential_expiry_basis: null }, { credential_fields: {}, credential_expires_at: null, credential_expiry_basis: null }]);
  });
});

describe("no plaintext anywhere, and strict owner isolation", () => {
  it("no secret, token, one-time code or sign-in state is in any row of any integration table, any audit row or any view the API returns; the metadata holds at most four characters per field", async () => {
    const ids = [inst["kite"], inst["up"], inst["dhan"]];
    const dump = JSON.stringify([
      (await o.query("select * from integration_instances where id = any($1::uuid[])", [ids])).rows, (await o.query("select * from integration_credentials where instance_id = any($1::uuid[])", [ids])).rows,
      (await o.query("select * from integration_events where instance_id = any($1::uuid[])", [ids])).rows, (await o.query("select * from integration_test_runs where instance_id = any($1::uuid[])", [ids])).rows,
      (await o.query("select * from audit_events where actor_id = $1", [U.a])).rows,
      await as("a", async () => [await svc.list(U.a as string), await svc.history(U.a as string, inst["kite"] as string), await svc.readiness(U.a as string)]),
    ]);
    for (const s of SECRETS) expect(dump.includes(s), "a synthetic secret was found in stored or returned data").toBe(false);
    for (const leak of ["syn@example.test", "synrefresh0001", "synpublic0001", "synextended0001", "SYN001", "SYN002"]) expect(dump).not.toContain(leak);
    const fields = (await o.query("select credential_fields from integration_instances where user_id = $1", [U.a])).rows.flatMap((r) => Object.values(r.credential_fields as Record<string, string>));
    for (const v of fields) expect(v.length === 0 || v.length === 4).toBe(true);
    const audits = (await o.query("select event_type, metadata from audit_events where actor_id = $1 and event_type like 'INTEGRATION_LOGIN%'", [U.a])).rows;
    expect(new Set(audits.map((a) => a.event_type))).toEqual(new Set(["INTEGRATION_LOGIN_START", "INTEGRATION_LOGIN_COMPLETE"])); for (const a of audits) expect(Object.keys(a.metadata)).toEqual(["providerId"]);
  });
  it("another user cannot see, sign in to, test or complete a sign-in for the connection, even holding a state issued for it; the database shows them no row", async () => {
    await as("a", async () => { await svc.putCredential(U.a as string, inst["kite"] as string, { secret: { api_secret: KITE_SECRET }, idempotencyKey: idem() }); });
    const s = await as("a", () => svc.loginStart(U.a as string, inst["kite"] as string)), calls = total();
    await as("b", async () => {
      for (const call of [() => svc.get(U.b as string, inst["kite"] as string), () => svc.loginStart(U.b as string, inst["kite"] as string), () => svc.loginComplete(U.b as string, inst["kite"] as string, { code: KITE_CODES[4], state: s.state }), () => svc.test(U.b as string, inst["kite"] as string), () => svc.history(U.b as string, inst["kite"] as string)]) expect(await reasons(call())).toEqual(["NOT_FOUND"]);
      expect(await svc.list(U.b as string)).toEqual([]);
    });
    expect(total()).toBe(calls);
    // a session bound to B, claiming to be A, is refused by the database itself; bound to B it reads nothing of A's rows
    const c = await pool.connect();
    try { await c.query("begin"); await c.query("select twins_bind_session($1)", [tok["b"]]); await c.query("select set_config('twins.user_id', $1, true)", [U.b]);
      expect((await c.query("select count(*)::int as n from integration_instances where id = $1", [inst["kite"]])).rows[0].n).toBe(0);
      expect((await c.query("select count(*)::int as n from integration_credentials where instance_id = $1", [inst["kite"]])).rows[0].n).toBe(0);
      expect((await c.query("update integration_instances set credential_fields = '{}'::jsonb where id = $1", [inst["kite"]])).rowCount).toBe(0);
    } finally { await c.query("rollback"); c.release(); }
  });
  it("fails closed without a key ring: nothing is stored and a sign-in cannot be completed (refused before the state is used or the provider is called)", async () => {
    const closed = new IntegrationService({ db, catalogue: buildCatalogue({}, adapters()), cipher: new EnvelopeCipher(null), now, rateLimit: { max: 1000, windowMs: 60_000 } });
    const s = await as("a", () => svc.loginStart(U.a as string, inst["kite"] as string)), calls = total();
    await as("a", async () => {
      expect(await reasons(closed.putCredential(U.a as string, inst["kite"] as string, { secret: { api_secret: KITE_SECRET }, idempotencyKey: idem() }))).toEqual(["secret_store_not_configured"]);
      expect(await reasons(closed.loginComplete(U.a as string, inst["kite"] as string, { code: KITE_CODES[4], state: s.state }))).toEqual(["secret_store_not_configured"]);
    });
    expect(total()).toBe(calls);
    expect((await events(inst["kite"] as string)).at(-1)?.kind).toBe("LOGIN_STARTED"); // the state was NOT consumed by the refused attempt
  });
  it("PRE-LOGIN HEALTH CHECK: with a callback receiver that is not answering, a sign-in is refused before a state is issued or anything is recorded; when it answers, the sign-in starts and the view names the one address to save at the provider", async () => {
    let answer: { ok: true } | { ok: false; reason: string } = { ok: false, reason: "port_in_use" }, asked = 0;
    const gated = new IntegrationService({ db, catalogue: buildCatalogue({}, adapters()), cipher, now, rateLimit: { max: 1000, windowMs: 60_000 }, testTimeoutMs: 400, loginCallback: { url: "http://127.0.0.1:8765/callback", ready: async () => { asked++; return answer; } } });
    const before = (await events(inst["kite"] as string)).length, calls = total(), K = inst["kite"] as string;
    await as("a", async () => {
      expect(await reasons(gated.loginStart(U.a as string, K))).toEqual(["callback_receiver_not_ready", "port_in_use"]);
      answer = { ok: false, reason: "<script>" }; expect(await reasons(gated.loginStart(U.a as string, K))).toEqual(["callback_receiver_not_ready", "not_ready"]); // a reason is a fixed code or nothing
      expect((await gated.get(U.a as string, K)).login).toMatchObject({ returnUrl: "http://127.0.0.1:8765/callback" });
      expect((await svc.get(U.a as string, K)).login).toMatchObject({ returnUrl: null }); // no receiver configured: the hub's own return page is the address
    });
    expect((await events(K)).length).toBe(before); expect(total()).toBe(calls); expect(asked).toBe(2);
    answer = { ok: true };
    const s = await as("a", () => gated.loginStart(U.a as string, K)); expect(s.state.startsWith(`${K}.`)).toBe(true); expect(asked).toBe(3);
    expect((await events(K)).length).toBe(before + 1); expect(total()).toBe(calls); // starting a sign-in still contacts nobody
    expect(await as("b", () => reasons(gated.loginStart(U.b as string, K)))).not.toContain("callback_receiver_not_ready"); // another user is refused for their own reason (not found) before the receiver is even asked
    expect(asked).toBe(3);
  });
  it("OWNER FEED AUDIT: a refresh is audited before the read and recorded after it on the connection's own history (outcome per instrument, newest bar, document hashes); 'last data' moves only when something usable arrived; another user records nothing", async () => {
    const K = inst["kite"] as string, audits = async () => (await o.query("select metadata from audit_events where event_type = 'INTEGRATION_FEED_REFRESH' and entity_id = $1 order by chain_index", [K])).rows.map((r) => (r as { metadata: Record<string, unknown> }).metadata);
    const before = (await as("a", () => svc.get(U.a as string, K))).lastDataAt, sha = "a".repeat(64);
    await as("a", () => svc.feedRefreshStarting(U.a as string, K)); expect(await audits()).toEqual([{ stage: "started" }]);
    await as("a", () => svc.feedRefreshFinished(U.a as string, K, { status: "NOTHING_USABLE", asOf: "2026-11-02T04:00:00.000Z", instruments: [{ instrument: "NSE:NIFTY", status: "PROVIDER_ERROR", bars: 0, lastBarAt: null }] }));
    expect((await as("a", () => svc.get(U.a as string, K))).lastDataAt).toBe(before); // nothing usable: "last data" does not move
    await as("a", () => svc.feedRefreshFinished(U.a as string, K, { status: "WRITTEN", asOf: "2026-11-02T04:05:00.000Z", instruments: [{ instrument: "NSE:NIFTY", status: "OK", bars: 329, lastBarAt: "2026-11-02T03:45:00.000Z" }, { instrument: "BSE:SENSEX", status: "NO_DATA", bars: 0, lastBarAt: null }], snapshots: { ohlc: sha, "last-price": "b".repeat(64) } }));
    expect((await as("a", () => svc.get(U.a as string, K))).lastDataAt).toBe("2026-11-02T04:05:00.000Z");
    const ev = (await events(K)).filter((e) => e.kind.startsWith("FEED_"));
    expect(ev.map((e) => [e.kind, e.dimension])).toEqual([["FEED_REFRESH_EMPTY", "INGESTION"], ["FEED_REFRESHED", "INGESTION"]]);
    expect(ev[1]?.detail).toMatchObject({ asOf: "2026-11-02T04:05:00.000Z", instruments: "NSE:NIFTY=OK:329; BSE:SENSEX=NO_DATA:0", newestBarAt: "2026-11-02T03:45:00.000Z", ohlcSha256: sha, reason: "owner_refreshed_market_feed", evidence: "audit:INTEGRATION_FEED_REFRESH" });
    expect((await audits()).map((m) => m["stage"])).toEqual(["started", "finished", "finished"]); expect((await audits())[2]).toMatchObject({ status: "WRITTEN", usable: 1, instruments: 2 });
    await expect(as("b", () => svc.feedRefreshFinished(U.b as string, K, { status: "WRITTEN", asOf: "2026-11-02T04:06:00.000Z", instruments: [] }))).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await events(K)).filter((e) => e.kind.startsWith("FEED_"))).toHaveLength(2);
  });
  it("sign-in is rate limited per user before anything else happens", async () => {
    const tight = new IntegrationService({ db, catalogue: buildCatalogue({}, adapters()), cipher, now, rateLimit: { max: 2, windowMs: 60_000 } }), calls = total();
    await as("a", async () => {
      const out: string[][] = []; for (let i = 0; i < 4; i++) out.push(await reasons(tight.loginComplete(U.a as string, inst["kite"] as string, { code: KITE_CODES[4], state: `${inst["kite"]}.${randomBytes(24).toString("base64url")}` })));
      expect(out).toEqual([["login_state_invalid"], ["login_state_invalid"], ["rate_limited"], ["rate_limited"]]);
    });
    expect(total()).toBe(calls);
  });
});
