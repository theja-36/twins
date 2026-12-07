/**
 * R4.1: provider sign-in from the hub, credential metadata and the Upstox index-key gate. OFFLINE: every "provider" here is a fake fetch shaped to the official documentation (read 2026-11-15);
 * every value is SYNTHETIC. Nothing in this file is evidence of real provider connectivity.
 */
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { validateConfig, validateSecret, isLoginCapable, type TestContext } from "../../../apps/api/src/integrations/contract";
import { HINT_MIN_LENGTH, credentialHints, expiryFor, nextDailyCutoffIst } from "../../../apps/api/src/integrations/credentialMeta";
import { KITE_MANIFEST, createKiteAdapter } from "../../../apps/api/src/integrations/adapters/kite";
import { UPSTOX_MANIFEST, createUpstoxAdapter } from "../../../apps/api/src/integrations/adapters/upstox";
import { DHAN_MANIFEST, createDhanAdapter } from "../../../apps/api/src/integrations/adapters/dhan";
import { FRED_MANIFEST } from "../../../apps/api/src/integrations/adapters/fred";
import { TELEGRAM_MANIFEST } from "../../../apps/api/src/integrations/adapters/telegramBot";
import { APIFY_MANIFEST } from "../../../apps/api/src/integrations/adapters/apify";
import { AI_MANIFESTS } from "../../../apps/api/src/integrations/adapters/aiProviders";
import { buildCatalogue } from "../../../apps/api/src/integrations/catalogue";

const NOW = new Date("2026-11-16T05:00:00.000Z"); // 10:30 IST
const jr = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
type Call = { url: string; method: string; body: string; headers: Record<string, string> };
const recorder = (answer: (c: Call) => Response) => { const calls: Call[] = []; const f = (async (u: string, init: RequestInit = {}) => { const c = { url: String(u), method: init.method ?? "GET", body: typeof init.body === "string" ? init.body : "", headers: Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v])) }; calls.push(c); return answer(c); }) as unknown as typeof fetch; return { f, calls }; };
const ctx = (config: Record<string, string>, secret: Record<string, string>): TestContext => ({ config, secret, now: () => NOW, signal: new AbortController().signal });
const STATE = "11111111-1111-4111-8111-111111111111.c3RhdGUtc3ludGhldGljLTAwMDE";

describe("credential metadata (pure)", () => {
  it("hints: the last four characters ONLY for a field the manifest marks and ONLY when the value has at least 24 characters; nothing else about a value is kept", () => {
    const long = "syntheticsecretvalue0000ABCD", short = "shortsecret12";
    expect(HINT_MIN_LENGTH).toBe(24);
    expect(credentialHints(KITE_MANIFEST, { api_secret: long, access_token: short })).toEqual({ api_secret: "ABCD", access_token: "" });
    expect(credentialHints({ fields: [{ key: "k", label: "k", type: "string", required: true, secret: true }] }, { k: long })).toEqual({ k: "" }); // not marked: nothing kept
    expect(credentialHints(KITE_MANIFEST, { access_token: long, unknown_field: long })).toEqual({ access_token: "ABCD" }); // a field the manifest does not declare is ignored
    const all = JSON.stringify(credentialHints(KITE_MANIFEST, { api_secret: long, access_token: long }));
    expect(all).not.toContain(long.slice(0, 20)); expect(all.length).toBeLessThan(60);
  });
  it("the daily cutoff is the FIRST one strictly after the given instant, in IST, on any server time zone", () => {
    const at = (iso: string, hhmm: string) => nextDailyCutoffIst(new Date(iso), hhmm)?.toISOString();
    expect(at("2026-11-16T05:00:00.000Z", "06:00")).toBe("2026-11-17T00:30:00.000Z"); // 10:30 IST Monday -> 06:00 IST Tuesday
    expect(at("2026-11-16T00:00:00.000Z", "06:00")).toBe("2026-11-16T00:30:00.000Z"); // 05:30 IST -> 06:00 IST the same day (the earliest plausible)
    expect(at("2026-11-16T00:30:00.000Z", "06:00")).toBe("2026-11-17T00:30:00.000Z"); // exactly at the cutoff -> the next one
    expect(at("2026-11-17T21:00:00.000Z", "03:30")).toBe("2026-11-17T22:00:00.000Z"); // Upstox's own example: created 02:30 IST Wednesday -> 03:30 IST the SAME Wednesday
    expect(at("2026-11-16T22:00:00.000Z", "03:30")).toBe("2026-11-17T22:00:00.000Z");
    for (const bad of ["6:00", "24:00", "06:60", "", "0600"]) expect(nextDailyCutoffIst(NOW, bad)).toBeNull();
    expect(nextDailyCutoffIst(new Date(NaN), "06:00")).toBeNull();
  });
  it("expiry has exactly two bases: the provider's own statement wins; a documented daily cutoff applies only when the token field is stored; otherwise nothing is claimed", () => {
    expect(expiryFor(KITE_MANIFEST, { access_token: "" }, NOW)).toEqual({ at: new Date("2026-11-17T00:30:00.000Z"), basis: "DOCUMENTED_DAILY_CUTOFF" });
    expect(expiryFor(UPSTOX_MANIFEST, { access_token: "" }, NOW)).toEqual({ at: new Date("2026-11-16T22:00:00.000Z"), basis: "DOCUMENTED_DAILY_CUTOFF" });
    expect(expiryFor(KITE_MANIFEST, { api_secret: "" }, NOW)).toBeNull(); // only the app secret is stored: there is no token to expire
    expect(expiryFor(DHAN_MANIFEST, { access_token: "" }, NOW)).toBeNull(); // Dhan documents no fixed daily time
    expect(expiryFor(DHAN_MANIFEST, { access_token: "" }, NOW, { credentialExpiresAt: "2026-11-17T10:07:00.000Z" })).toEqual({ at: new Date("2026-11-17T10:07:00.000Z"), basis: "PROVIDER_REPORTED" });
    expect(expiryFor(FRED_MANIFEST, { api_key: "" }, NOW)).toBeNull(); expect(expiryFor(DHAN_MANIFEST, {}, NOW, { credentialExpiresAt: "not a time" })).toBeNull();
    expect(KITE_MANIFEST.tokenExpiry).toMatchObject({ field: "access_token", dailyCutoffIst: "06:00" }); expect(UPSTOX_MANIFEST.tokenExpiry).toMatchObject({ field: "access_token", dailyCutoffIst: "03:30" });
  });
  it("every long-lived key or token field of a real provider is hint-marked, and no NON-secret field ever is", () => {
    for (const m of [KITE_MANIFEST, UPSTOX_MANIFEST, DHAN_MANIFEST, FRED_MANIFEST, TELEGRAM_MANIFEST, APIFY_MANIFEST, ...Object.values(AI_MANIFESTS)]) {
      for (const f of m.fields) { if (!f.secret) expect(f.hint, `${m.id}.${f.key}`).toBeUndefined(); else expect(f.hint, `${m.id}.${f.key}`).toBe("LAST4"); }
    }
  });
});

describe("manifests for sign-in providers", () => {
  it("Kite: the API key is CONFIGURATION (Zerodha documents it as public); the app secret and the token are secrets; a credential needs at least one of them", () => {
    expect(validateConfig(KITE_MANIFEST, { plan: "connect", api_key: "kiteapikey01" })).toMatchObject({ ok: true, complete: true });
    expect(validateConfig(KITE_MANIFEST, { plan: "connect" })).toMatchObject({ ok: true, complete: false });
    expect(validateConfig(KITE_MANIFEST, { plan: "connect", api_secret: "x" })).toMatchObject({ ok: false }); // a secret field is refused in configuration
    expect(validateSecret(KITE_MANIFEST, { api_secret: "kitesecret0000000001" })).toMatchObject({ ok: true });
    expect(validateSecret(KITE_MANIFEST, { access_token: "kiteaccesstoken0000001" })).toMatchObject({ ok: true });
    expect(validateSecret(KITE_MANIFEST, {})).toEqual({ ok: false, reasons: ["missing: credential"] });
    expect(validateSecret(KITE_MANIFEST, { api_key: "kiteapikey01" })).toMatchObject({ ok: false }); // no longer a secret field
    expect(KITE_MANIFEST.login).toMatchObject({ codeParam: "request_token", requires: { config: ["api_key"], secret: ["api_secret"] }, produces: "access_token" });
  });
  it("Upstox: client id and redirect address are configuration; the redirect must be https (or a local development address); the secrets are optional but one is needed", () => {
    expect(validateConfig(UPSTOX_MANIFEST, { label: "up", client_id: "abcd1234-ef56", redirect_uri: "https://twins.example.com/integrations" })).toMatchObject({ ok: true, complete: true });
    expect(validateConfig(UPSTOX_MANIFEST, { label: "up", redirect_uri: "http://localhost:3000/integrations" })).toMatchObject({ ok: true });
    for (const bad of ["http://evil.example.com/x", "https://user:pw@host.example/x", "javascript:alert(1)", "https://host.example/x?next=y", "ftp://host.example/x"]) expect(validateConfig(UPSTOX_MANIFEST, { label: "up", redirect_uri: bad }), bad).toMatchObject({ ok: false });
    expect(validateSecret(UPSTOX_MANIFEST, {})).toEqual({ ok: false, reasons: ["missing: credential"] });
    expect(validateSecret(UPSTOX_MANIFEST, { client_secret: "upsecret01" })).toMatchObject({ ok: true });
    expect(UPSTOX_MANIFEST.login).toMatchObject({ codeParam: "code", requires: { config: ["client_id", "redirect_uri"], secret: ["client_secret"] } });
  });
  it("only Kite and Upstox offer a sign-in; a registry (deployment-level) entry never does", () => {
    const cat = buildCatalogue({}, [createKiteAdapter(), createUpstoxAdapter(), createDhanAdapter()]);
    expect([...cat.adapters.values()].filter(isLoginCapable).map((a) => a.manifest.id).sort()).toEqual(["kite", "upstox"]);
    expect(cat.manifests.filter((m) => m.login).map((m) => m.id).sort()).toEqual(["kite", "upstox"]);
    expect(cat.manifests.filter((m) => m.hubSupport === "STATUS_ONLY").every((m) => m.login === undefined)).toBe(true);
  });
});

describe("Kite sign-in (documented login + POST /session/token)", () => {
  const SECRET = "testkitesecret000000000001", KEY = "testkitekey01", RT = "syntheticrequesttoken0001", ACCESS = "synthetickiteaccesstoken0001";
  it("the sign-in address holds only the public API key and the state (as redirect_params), on Zerodha's own host", () => {
    const u = new URL(createKiteAdapter().loginUrl({ plan: "connect", api_key: KEY }, STATE) as string);
    expect(`${u.origin}${u.pathname}`).toBe("https://kite.zerodha.com/connect/login");
    expect(Object.fromEntries(u.searchParams)).toEqual({ v: "3", api_key: KEY, redirect_params: `state=${STATE}` });
    expect(createKiteAdapter().loginUrl({ plan: "connect" }, STATE)).toBeNull(); expect(createKiteAdapter().loginUrl({ api_key: KEY }, "bad state!")).toBeNull();
  });
  it("exchanges the one-time token ONCE with the documented checksum and returns ONLY the access token (never the e-mail, user id, refresh or public token)", async () => {
    const { f, calls } = recorder(() => jr({ status: "success", data: { access_token: ACCESS, api_key: KEY, user_id: "SYN001", email: "syn@example.test", user_name: "Synthetic Person", refresh_token: "synrefresh", public_token: "synpublic", enctoken: "synenc" } }));
    const r = await createKiteAdapter({ fetch: f }).exchange(ctx({ plan: "connect", api_key: KEY }, { api_secret: SECRET }), RT);
    expect(r).toMatchObject({ ok: true, secret: { access_token: ACCESS } }); expect(Object.keys((r as { secret: object }).secret)).toEqual(["access_token"]);
    expect(calls).toHaveLength(1); const c = calls[0] as Call, form = new URLSearchParams(c.body);
    expect([c.method, new URL(c.url).pathname]).toEqual(["POST", "/session/token"]);
    expect(Object.fromEntries(form)).toEqual({ api_key: KEY, request_token: RT, checksum: createHash("sha256").update(KEY + RT + SECRET).digest("hex") });
    expect(c.body).not.toContain(SECRET); // the app secret is never sent: only its checksum
    for (const leak of ["syn@example.test", "Synthetic Person", "synrefresh", "synpublic", "synenc", "SYN001"]) expect(JSON.stringify(r)).not.toContain(leak);
  });
  it("a refused, malformed or foreign answer never yields a token, and nothing is retried", async () => {
    const run = async (answer: () => Response, code = RT, secret: Record<string, string> = { api_secret: SECRET }) => { const { f, calls } = recorder(answer); const r = await createKiteAdapter({ fetch: f }).exchange(ctx({ plan: "connect", api_key: KEY }, secret), code); return { r, n: calls.length }; };
    const refused = await run(() => jr({ status: "error", error_type: "TokenException", message: "Token is invalid or has expired." }, 403));
    expect(refused.r.ok).toBe(false); expect(refused.n).toBe(1);
    expect((await run(() => jr({ status: "success", data: { access_token: ACCESS, api_key: "someoneelseskey" } }))).r.ok).toBe(false); // a token for another app is refused
    expect((await run(() => jr({ status: "success", data: {} }))).r.ok).toBe(false);
    expect(await run(() => jr({}), "bad token!")).toMatchObject({ r: { ok: false, errorCode: "BAD_RESPONSE" }, n: 0 }); // refused before any request
    expect(await run(() => jr({}), RT, {})).toMatchObject({ r: { ok: false, errorCode: "AUTH_FAILED" }, n: 0 }); // no app secret stored
    const server = await run(() => jr({ status: "error" }, 503)); expect(server.r).toMatchObject({ ok: false }); expect(server.n).toBe(1); // a single-use code is never resent
  });
  it("a connection stored before R4.1 (API key inside the credential) still authenticates", async () => {
    const { f, calls } = recorder(() => jr({ status: "success", data: { user_id: "SYN001" } }));
    const r = await createKiteAdapter({ fetch: f }).test(ctx({ plan: "personal" }, { api_key: KEY, access_token: ACCESS }));
    expect(r).toMatchObject({ ok: true, authenticated: true, receivingData: null }); expect(calls[0]?.headers["authorization"]).toBe(`token ${KEY}:${ACCESS}`);
  });
});

describe("Upstox sign-in (OAuth 2.0 authorization code)", () => {
  const CFG = { label: "up", client_id: "abcd1234-ef56", redirect_uri: "https://twins.example.com/integrations" }, SEC = "upsecret01", TOKEN = `synthetic.${"a".repeat(40)}.token`;
  it("the dialog address holds only client id, redirect address, response_type=code and the state, on Upstox's own host", () => {
    const u = new URL(createUpstoxAdapter().loginUrl(CFG, STATE) as string);
    expect(`${u.origin}${u.pathname}`).toBe("https://api.upstox.com/v2/login/authorization/dialog");
    expect(Object.fromEntries(u.searchParams)).toEqual({ response_type: "code", client_id: CFG.client_id, redirect_uri: CFG.redirect_uri, state: STATE });
    expect(createUpstoxAdapter().loginUrl({ label: "up", client_id: CFG.client_id }, STATE)).toBeNull(); expect(createUpstoxAdapter().loginUrl(CFG, "x")).toBeNull();
  });
  it("posts the documented form ONCE to the fixed token path and returns ONLY the access token (never the extended token, e-mail, name or user id)", async () => {
    const { f, calls } = recorder(() => jr({ access_token: TOKEN, extended_token: "synextended", email: "syn@example.test", user_name: "Synthetic Person", user_id: "SYN002", is_active: true }));
    const r = await createUpstoxAdapter({ fetch: f }).exchange(ctx(CFG, { client_secret: SEC }), "syncode1");
    expect(r).toMatchObject({ ok: true, secret: { access_token: TOKEN } }); expect(Object.keys((r as { secret: object }).secret)).toEqual(["access_token"]);
    expect(calls).toHaveLength(1); const c = calls[0] as Call;
    expect([c.method, c.url, c.headers["content-type"]]).toEqual(["POST", "https://api.upstox.com/v2/login/authorization/token", "application/x-www-form-urlencoded"]);
    expect(Object.fromEntries(new URLSearchParams(c.body))).toEqual({ code: "syncode1", client_id: CFG.client_id, client_secret: SEC, redirect_uri: CFG.redirect_uri, grant_type: "authorization_code" });
    for (const leak of ["synextended", "syn@example.test", "Synthetic Person", "SYN002"]) expect(JSON.stringify(r)).not.toContain(leak);
  });
  it("maps refusals to fixed codes without echoing the provider's text, refuses an oversized or malformed answer, and never retries the single-use code", async () => {
    const run = async (answer: () => Response, code = "syncode1", secret: Record<string, string> = { client_secret: SEC }, cfg: Record<string, string> = CFG) => { const { f, calls } = recorder(answer); const r = await createUpstoxAdapter({ fetch: f }).exchange(ctx(cfg, secret), code); return { r, n: calls.length }; };
    expect(await run(() => jr({ status: "error", errors: [{ errorCode: "UDAPI100069", message: "Check your 'client_id' and 'client_secret'" }] }, 401))).toMatchObject({ r: { ok: false, errorCode: "AUTH_FAILED" }, n: 1 });
    expect(await run(() => jr({ status: "error", errors: [{ errorCode: "UDAPI100057", message: "Invalid Auth code" }] }, 401))).toMatchObject({ r: { ok: false, errorCode: "AUTH_FAILED" }, n: 1 });
    expect(await run(() => jr({ errors: [{ errorCode: "UDAPI100099" }] }, 400))).toMatchObject({ r: { ok: false, errorCode: "RATE_LIMITED" }, n: 1 });
    expect(await run(() => jr({}, 429))).toMatchObject({ r: { ok: false, errorCode: "RATE_LIMITED" }, n: 1 });
    expect(await run(() => jr({}, 502))).toMatchObject({ r: { ok: false, errorCode: "SERVER_ERROR" }, n: 1 });
    expect(await run(() => jr({ access_token: "short" }))).toMatchObject({ r: { ok: false, errorCode: "BAD_RESPONSE" }, n: 1 });
    expect(await run(() => new Response("x".repeat(70_000), { status: 200 }))).toMatchObject({ r: { ok: false, errorCode: "BAD_RESPONSE" }, n: 1 });
    expect(await run(() => jr({}), "bad code!")).toMatchObject({ r: { ok: false, errorCode: "BAD_RESPONSE" }, n: 0 });
    expect(await run(() => jr({}), "syncode1", {})).toMatchObject({ r: { ok: false, errorCode: "AUTH_FAILED" }, n: 0 });
    expect(await run(() => jr({}), "syncode1", { client_secret: SEC }, { label: "up" })).toMatchObject({ r: { ok: false, errorCode: "AUTH_FAILED" }, n: 0 });
    const thrown = recorder(() => { throw new Error(`connect failed ${SEC}`); }); const t = await createUpstoxAdapter({ fetch: thrown.f }).exchange(ctx(CFG, { client_secret: SEC }), "syncode1");
    expect(t).toMatchObject({ ok: false, errorCode: "NETWORK" }); expect(JSON.stringify(t)).not.toContain(SEC);
  });
});

describe("nothing about a sign-in is logged", () => {
  it("a successful, a refused and a failed exchange write nothing to the console or the process streams", async () => {
    const written: string[] = [], sinks = [vi.spyOn(console, "log"), vi.spyOn(console, "info"), vi.spyOn(console, "warn"), vi.spyOn(console, "error"), vi.spyOn(console, "debug")].map((s) => s.mockImplementation((...a: unknown[]) => { written.push(a.map(String).join(" ")); }));
    const out = vi.spyOn(process.stdout, "write").mockImplementation(((c: unknown) => { written.push(String(c)); return true; }) as never), err = vi.spyOn(process.stderr, "write").mockImplementation(((c: unknown) => { written.push(String(c)); return true; }) as never);
    const KS = "testkitesecret000000000002", RT = "syntheticrequesttoken0002", AT = "synthetickiteaccesstoken0002", US = "upsecret02", UT = `synthetic.${"c".repeat(40)}.token`, UCFG = { label: "up", client_id: "abcd1234-ef56", redirect_uri: "https://twins.example.com/integrations" };
    try {
      for (const answer of [() => jr({ status: "success", data: { access_token: AT, api_key: "testkitekey02" } }), () => jr({ status: "error", error_type: "TokenException", message: `bad ${RT}` }, 403), () => { throw new Error(`socket closed while sending ${KS}`); }]) await createKiteAdapter({ fetch: recorder(answer).f }).exchange(ctx({ plan: "connect", api_key: "testkitekey02" }, { api_secret: KS }), RT);
      for (const answer of [() => jr({ access_token: UT }), () => jr({ errors: [{ errorCode: "UDAPI100069", message: `wrong ${US}` }] }, 401), () => { throw new Error(`socket closed while sending ${US}`); }]) await createUpstoxAdapter({ fetch: recorder(answer).f }).exchange(ctx(UCFG, { client_secret: US }), "syncode2");
    } finally { for (const s of sinks) s.mockRestore(); out.mockRestore(); err.mockRestore(); }
    const all = written.join("\n"); for (const secret of [KS, RT, AT, US, UT, "syncode2"]) expect(all.includes(secret), "a sign-in value was written to a log").toBe(false);
    expect(written).toEqual([]); // the adapters log nothing at all
  });
});

describe("Upstox index instruments stay OFF until the keys are confirmed", () => {
  const TOKEN = `synthetic.${"b".repeat(40)}.token`;
  it("an unconfirmed key (SENSEX, 7 Dec 2026) is never requested: observe is NOT_SUPPORTED with no request; the confirmed NIFTY 50 key is quoted by the connection test", async () => {
    const { f, calls } = recorder((c) => (c.url.includes("/user/profile") ? jr({ status: "success", data: { is_active: true, email: "syn@example.test" } }) : jr({ status: "success", data: {} })));
    const a = createUpstoxAdapter({ fetch: f });
    expect(await a.observe(ctx({ label: "up" }, { access_token: TOKEN }), "BSE:SENSEX")).toMatchObject({ ok: false, errorCode: "NOT_SUPPORTED" }); expect(calls).toHaveLength(0);
    const t = await a.test(ctx({ label: "up" }, { access_token: TOKEN }));
    expect(t).toMatchObject({ ok: true, authenticated: true, receivingData: null, evidence: { accountActive: true, quoteTimestamp: "ABSENT" } });
    expect(calls.map((c) => new URL(c.url).pathname)).toEqual(["/v2/user/profile", "/v2/market-quote/quotes"]); // the profile, then ONE quote for the confirmed NIFTY 50 key
  });
});

describe("Dhan reports its own token validity", () => {
  it("the provider's tokenValidity (read as IST) is returned as the credential's expiry; an unreadable one claims nothing", async () => {
    const body = (v: unknown) => ({ dhanClientId: "1000000001", tokenValidity: v, dataPlan: "Active" });
    const run = async (v: unknown) => createDhanAdapter({ fetch: recorder(() => jr(body(v))).f }).test(ctx({ client_id: "1000000001" }, { access_token: "syntheticdhantoken" }));
    expect((await run("17/11/2026 15:37")).credentialExpiresAt).toBe("2026-11-17T10:07:00.000Z");
    expect((await run("soon")).credentialExpiresAt).toBeUndefined(); expect((await run(undefined)).credentialExpiresAt).toBeUndefined();
  });
});
