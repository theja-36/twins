/**
 * R1-D API hostile-input regression. Part 1 drives the REAL API bootstrap (buildApp: the real JSON parser, error boundary, body limit, request-id rule, webhook pre-parse authentication and the
 * rate-limit hook) on Fastify 5. Part 2 sweeps EVERY session route of the contract catalogue (real route modules, in-memory auth, stub services) with the shared corpus. The invariant everywhere:
 * hostile input is refused with a 4xx, never causes a 5xx, never grants access and never echoes itself into a response or a log.
 */
import { describe, expect, it } from "vitest";
import { buildApp } from "../../../apps/api/src/index";
import { PRIVATE_ROUTES, ADMIN_ROUTES, ADMIN_INTELLIGENCE_ROUTES, TRADING_PRIVATE_ROUTES, isAdministratorIntelligenceRoute } from "../../../packages/api-contracts/src/index";
/** D25: the administrator's session drives ADMIN-role routes and the intelligence routes; a trader's drives everything else. */
const asAdmin = (e: { scope: string; path: string; permission: string | null }): boolean => e.scope === "ADMIN_ROLE" || isAdministratorIntelligenceRoute(e as never);
import { BAD_IDS, HOSTILE_HEADERS, IDENTITY_FIELDS, MALFORMED_JSON, PROTO_POLLUTION_JSON, SQL_INJECTION, TYPE_CONFUSION, UNICODE_EDGE, XSS } from "../../support/hostileCorpus";
import { build } from "../../support/contractHarness";

const API_KEY = "hostile-test-api-key-0000000000000000", SECRET = "hostile-test-webhook-secret-000000000000";
const UUID = "00000000-0000-4000-8000-000000000071";
const fill = (path: string, v = UUID): string => path.replace(/:[A-Za-z]+/g, v);
const enc = (s: string): string => { try { return encodeURIComponent(s); } catch { return "%ED%A0%80"; } }; // a lone surrogate cannot be URI-encoded by JS: send its raw (invalid UTF-8) percent form instead
type H = Awaited<ReturnType<typeof build>>;
/** The catalogue routes this harness really registers (the six admin READ views need a database-backed dependency the harness does not mount; they are covered by the integration and browser suites). */
const routesOf = (h: H) => [...PRIVATE_ROUTES, ...ADMIN_ROUTES].filter((e) => h.app.hasRoute({ method: e.method as "GET" | "POST", url: e.path }));

describe("real API bootstrap (Fastify 5): parser, limits, error boundary", () => {
  const lines: string[] = [];
  const mk = () => buildApp({ apiKey: API_KEY, telegramWebhookSecret: SECRET, db: {} as never, telegramQueue: { add: async () => ({}) } as never, intakeOutbox: { insert: async () => ({ id: UUID, created: true, attemptCount: 0 }) } as never,
    logger: { level: "trace", stream: { write: (l: string) => { lines.push(l); } } } as never });
  const hook = (app: Awaited<ReturnType<typeof mk>>, payload: string | Buffer, headers: Record<string, string> = {}) => app.inject({ method: "POST", url: "/webhooks/telegram", headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": SECRET, ...headers }, payload });

  it("runs on a supported Fastify major with no proxy trust", async () => {
    const app = await mk(); expect(Number(app.version.split(".")[0])).toBeGreaterThanOrEqual(5);
    expect((app.initialConfig as { trustProxy?: unknown }).trustProxy ?? false).toBe(false); await app.close();
  });
  it("malformed JSON is a fixed 400: no fragment of the body in the response or in any log line", async () => {
    const app = await mk();
    for (const bad of MALFORMED_JSON) { const r = await hook(app, bad); expect(r.statusCode, JSON.stringify(bad)).toBe(400); expect(r.json().message).toBe("Malformed or unsupported JSON body"); }
    expect(lines.join("\n")).not.toContain("secret-fragment-7f3a"); await app.close();
  });
  it("prototype / constructor pollution in JSON is refused and pollutes nothing", async () => {
    const app = await mk();
    for (const bad of PROTO_POLLUTION_JSON.slice(0, 3)) expect((await hook(app, bad)).statusCode, bad).toBe(400);
    for (const bad of PROTO_POLLUTION_JSON.slice(3)) expect((await hook(app, bad)).statusCode, bad).toBeGreaterThanOrEqual(400);
    expect(({} as Record<string, unknown>)["isAdmin"]).toBeUndefined(); expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined(); await app.close();
  });
  it("an oversized body is refused with 413 before any handler work", async () => {
    const app = await mk(); const r = await hook(app, JSON.stringify({ update_id: 1, pad: "x".repeat(1024 * 1024 + 10) })); expect(r.statusCode).toBe(413); await app.close();
  });
  it("Content-Type tricks cannot skip body validation (CVE-2026-25223: tab in the header) or change the parser", async () => {
    const app = await mk(), invalid = JSON.stringify({ not_update_id: true });
    for (const ct of ["application/json", "application/json\t; charset=utf-8", "application/json\t", "application/json ;x=1", "APPLICATION/JSON", "application/json; charset=utf-8"]) { const r = await hook(app, invalid, { "content-type": ct }); expect([400, 415], JSON.stringify(ct)).toContain(r.statusCode); }
    for (const ct of ["text/plain", "application/x-www-form-urlencoded", "application/xml", "multipart/form-data; boundary=x", "application/jsonp", "application/json+evil"]) expect((await hook(app, invalid, { "content-type": ct })).statusCode, ct).toBeGreaterThanOrEqual(400);
    await app.close();
  });
  it("the webhook is authenticated BEFORE the body is parsed: without the secret even a malformed or oversized body gets the same refusal", async () => {
    const app = await mk();
    const a = await app.inject({ method: "POST", url: "/webhooks/telegram", headers: { "content-type": "application/json" }, payload: "{" });
    const b = await app.inject({ method: "POST", url: "/webhooks/telegram", headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": "wrong" }, payload: "x".repeat(2 * 1024 * 1024) });
    expect(a.statusCode).toBe(b.statusCode); expect([401, 403, 404]).toContain(a.statusCode); await app.close();
  });
  it("request ids are server-generated: a client-supplied id is never adopted; forwarded-address and override headers change nothing", async () => {
    const app = await mk();
    for (const h of HOSTILE_HEADERS) { const r = await app.inject({ method: "GET", url: "/health", headers: h }); expect(r.statusCode, JSON.stringify(h)).toBeLessThan(500); expect(r.body).not.toContain("attacker-chosen-id"); }
    expect(lines.join("\n")).not.toContain("attacker-chosen-id");
    expect((await app.inject({ method: "GET", url: "/admin/users", headers: { "x-original-url": "/health", "x-role": "ADMIN", "x-user-id": UUID } })).statusCode).toBe(401); await app.close();
  });
  it("unknown routes and methods are 404, and hostile paths never reach a handler or produce a 5xx", async () => {
    const app = await mk();
    for (const p of ["/..%2f..%2fetc%2fpasswd", "/health/../admin/users", "/%00", "/admin/../../", "//health", "/health%0d%0aX-Injected: 1", "/decisions/" + encodeURIComponent(SQL_INJECTION[1]), "/" + "a".repeat(5000)]) { const r = await app.inject({ method: "GET", url: p }); expect(r.statusCode, p).toBeGreaterThanOrEqual(400); expect(r.statusCode, p).toBeLessThan(500); expect(r.headers["x-injected"]).toBeUndefined(); }
    for (const m of ["PUT", "DELETE", "PATCH"] as const) expect((await app.inject({ method: m, url: "/health" })).statusCode).toBe(404);
    await app.close();
  });
});

describe("every session route against the corpus (real route modules)", () => {
  it("no session, a malformed token, the service key or another scheme never authenticates a private or admin route", async () => {
    const h = await build(); expect(routesOf(h).length).toBeGreaterThanOrEqual(PRIVATE_ROUTES.length + 8);
    for (const e of routesOf(h)) for (const auth of [undefined, "Bearer", "Bearer tws_short", `Bearer tws_${"z".repeat(43)}`, `Bearer ${API_KEY}`, "Basic YWRtaW46YWRtaW4=", `tws_${"z".repeat(43)}`, "Bearer null", "Bearer undefined"]) {
      const r = await h.app.inject({ method: e.method as "GET" | "POST", url: fill(e.path), headers: auth ? { authorization: auth } : {}, ...(e.method === "POST" ? { payload: {} } : {}) });
      expect(r.statusCode, `${e.method} ${e.path} with ${String(auth)}`).toBe(401);
    }
  });
  it("role boundaries hold on every route: a trader is refused on admin and intelligence routes, an administrator has no trader data routes", async () => {
    const h = await build(), t = await h.trader(), a = await h.admin();
    for (const e of routesOf(h).filter((x) => x.scope === "ADMIN_ROLE")) { const r = await h.call(e.method as "GET" | "POST", fill(e.path), t.token, e.method === "POST" ? {} : undefined); expect([403, 404], `${e.method} ${e.path}`).toContain(r.statusCode); }
    for (const e of TRADING_PRIVATE_ROUTES) { const r = await h.call(e.method as "GET" | "POST", fill(e.path), a.token, e.method === "POST" ? {} : undefined); expect([403, 404], `${e.method} ${e.path}`).toContain(r.statusCode); }
    for (const e of ADMIN_INTELLIGENCE_ROUTES) { const r = await h.call(e.method as "GET" | "POST", fill(e.path), t.token, e.method === "POST" ? {} : undefined); expect([403, 404], `TRADER ${e.method} ${e.path}`).toContain(r.statusCode); } // D25
  });
  it("revoked and logged-out sessions stop working at once on every kind of route", async () => {
    const h = await build(), t = await h.trader();
    expect((await h.call("GET", "/decisions", t.token)).statusCode).toBe(200); await h.auth.logout(t.token);
    for (const [m, u] of [["GET", "/decisions"], ["GET", "/marketplace/modules"], ["POST", "/experts/diagnose"], ["GET", "/ai/usage"]] as const) expect((await h.call(m, u, t.token, m === "POST" ? {} : undefined)).statusCode).toBe(401);
  });
  it("identity injection is refused on every POST route and every GET route: a client can never name the acting user", async () => {
    const h = await build(), t = await h.trader(), a = await h.admin();
    for (const e of routesOf(h)) {
      const token = asAdmin(e) ? a.token : t.token;
      for (const f of IDENTITY_FIELDS) {
        const r = e.method === "POST" ? await h.call("POST", fill(e.path), token, { [f]: UUID }) : await h.call("GET", `${fill(e.path)}?${f}=${UUID}`, token);
        expect(r.statusCode, `${e.method} ${e.path} ${f}`).toBe(422);
      }
    }
  });
  it("undeclared properties, prototype keys and type confusion never produce a 5xx or leak a stack; undeclared properties are always 422", async () => {
    const h = await build(), t = await h.trader(), a = await h.admin();
    for (const e of routesOf(h).filter((x) => x.method === "POST")) {
      const token = asAdmin(e) ? a.token : t.token, url = fill(e.path), keys = [...(e.body?.required ?? []), ...(e.body?.optional ?? [])];
      for (const extra of ["isAdmin", "role", "sha256", "command", "__proto__x", "constructor", "prototype", "$where"]) expect((await h.call("POST", url, token, { [extra]: true })).statusCode, `${e.path} +${extra}`).toBe(422);
      for (const v of TYPE_CONFUSION) { const r = await h.call("POST", url, token, Object.fromEntries(keys.map((k) => [k, v]))); expect(r.statusCode, `${e.path} <- ${JSON.stringify(v)}`).toBeLessThan(500); expect(r.body).not.toMatch(/\bat .*\.ts:\d+|node_modules|Error:/); }
      for (const raw of ["[]", "\"x\"", "42", "null"]) expect((await h.app.inject({ method: "POST", url, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, payload: raw })).statusCode, `${e.path} raw ${raw}`).toBeLessThan(500);
    }
  });
  it("hostile identifiers in the path never produce a 5xx, never echo themselves, and are refused wherever the ROUTE validates the id (services are stubs here: their own id checks are proven on real PostgreSQL in tests/integration/auth/hostileIdentifiers.test.ts)", async () => {
    const h = await build(), t = await h.trader(), a = await h.admin(); let refused = 0, total = 0;
    for (const e of routesOf(h).filter((x) => x.path.includes(":"))) {
      const token = asAdmin(e) ? a.token : t.token;
      for (const id of BAD_IDS) { const r = await h.call(e.method as "GET" | "POST", fill(e.path, enc(id)), token, e.method === "POST" ? {} : undefined); total++; if (r.statusCode >= 400) refused++;
        expect(r.statusCode, `${e.method} ${e.path} id=${JSON.stringify(id).slice(0, 40)}`).toBeLessThan(500); if (/<script|onerror=/.test(id)) expect(r.body).not.toContain(id); }
    }
    expect(total).toBeGreaterThan(500); expect(refused / total).toBeGreaterThan(0.5);
  });
  it("hostile query values (injection, script, unicode, bad pagination) on every GET route are refused or ignored, never a 5xx, never reflected", async () => {
    const h = await build(), t = await h.trader(), a = await h.admin(), payloads = [...SQL_INJECTION, ...XSS, ...UNICODE_EDGE.slice(0, 8), "-1", "0", "999999999999", "1e9", "NaN", "0x10", "1;2", "1,2"];
    for (const e of routesOf(h).filter((x) => x.method === "GET")) {
      const token = asAdmin(e) ? a.token : t.token, q = e.query as { required?: readonly string[]; optional?: readonly string[] } | undefined, names = [...(q?.required ?? []), ...(q?.optional ?? []), "limit", "offset", "evil"];
      for (const n of names) for (const p of payloads) {
        const r = await h.call("GET", `${fill(e.path)}?${enc(n)}=${enc(p)}`, token);
        expect(r.statusCode, `${e.path}?${n}=${p.slice(0, 30)}`).toBeLessThan(500);
        if (/<script|onerror=|<svg|<iframe/i.test(p)) expect(r.body, `${e.path}?${n}`).not.toContain(p);
      }
    }
  }, 120_000);
});
