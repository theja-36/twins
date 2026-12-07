/**
 * D34-D38 and D43-D45 BFF handlers: the public onboarding and recovery calls (setup, trader sign-in with three values, account requests, the e-mail code, forgot, reset) and "sign out everywhere
 * else". Each is same-origin, throttled per source and strict about its body BEFORE the backend is contacted; a body can never carry a role; what comes back is re-validated; refusals pass through
 * as bounded fields. The backend decides everything that matters (tests/integration/auth/onboarding.test.ts, accountRequests.test.ts).
 */
import { describe, expect, it } from "vitest";
import { CSRF, TOKEN, cfgHost, counters, fakeFetch, get, post, sessionCookie, setCookies } from "@/test/helpers";
import { authAdminRequest, authAdminRequestResend, authAdminRequestVerify, authCapabilities, authForgot, authReset, authSetup, authTraderRequest, revokeOtherSessions, serverCapabilities, traderLogin } from "./handlers";

const TREQ = { adminId: "ADM-4K7Q-9ZXM", displayName: "New Trader", email: "new.trader@example.com" }, AREQ = { displayName: "New Admin", email: "new.admin@example.com", password: "a long passphrase of mine" };
const TLOGIN = { adminId: "ADM-4K7Q-9ZXM", traderId: "TRD-4K7Q-9ZXM", accessCode: "ABCD-EFGH-JKMN-PQRS-TVWX-YZ23" };
const USER = { id: "6f1d3e2a-9b8c-4d7e-a1b2-c3d4e5f60719", email: "new.trader@example.com", displayName: "New Trader", role: "TRADER", isActive: true };
const ID = "6f1d3e2a-9b8c-4d7e-a1b2-c3d4e5f60718", TOKEN_R = `twr_${"A".repeat(43)}`;
const deps = (f: ReturnType<typeof fakeFetch>, c = counters()) => ({ cfg: cfgHost(), fetcher: f.fetcher, ...c });
const f0 = (f: ReturnType<typeof fakeFetch>) => f.seen[0]!;

describe("public onboarding calls", () => {
  it("a trader request relays exactly Admin ID, name and e-mail, re-validates the answer, and signs nobody in", async () => {
    const f = fakeFetch(() => ({ status: 202, body: { status: "PENDING_APPROVAL", next: "Your request was sent.", extra: "dropped" } }));
    const res = await authTraderRequest(post("/api/auth/account-requests/trader", TREQ), deps(f));
    expect(res.status).toBe(202); expect(await res.json()).toEqual({ status: "PENDING_APPROVAL", next: "Your request was sent." });
    expect(f.seen[0]!.url).toMatch(/\/auth\/account-requests\/trader$/); expect(JSON.parse(f.seen[0]!.body!)).toEqual(TREQ); expect(f.seen[0]!.headers["authorization"]).toBeUndefined();
    expect(setCookies(res)).toEqual([]);
    const unknown = fakeFetch(() => ({ status: 404, body: { error: "NOT_FOUND", message: "this Admin ID is not recognised", reasons: ["admin_id_unknown"] } }));
    const u = await authTraderRequest(post("/api/auth/account-requests/trader", TREQ), deps(unknown)); expect(u.status).toBe(404); expect((await u.json()).reasons).toEqual(["admin_id_unknown"]);
  });
  it("refuses a role field, a password or Trader ID on a trader request, any unknown field, a malformed body and another origin, before the backend is contacted", async () => {
    for (const [body, headers] of [[{ ...TREQ, role: "ADMIN" }, {}], [{ ...TREQ, isAdmin: true }, {}], [{ ...TREQ, password: "x".repeat(20) }, {}], [{ ...TREQ, traderId: "TRD-4K7Q-9ZXM" }, {}], [{ ...TREQ, displayName: "" }, {}], [{ ...TREQ, adminId: "x" }, {}], [TREQ, { origin: "https://evil.example" }]] as Array<[unknown, Record<string, string>]>) {
      const f = fakeFetch(() => ({ status: 202, body: {} })); expect([403, 422]).toContain((await authTraderRequest(post("/api/auth/account-requests/trader", body, headers), deps(f))).status); expect(f.seen).toHaveLength(0);
    }
    for (const body of [{ ...AREQ, role: "ADMIN" }, { ...AREQ, superAdmin: true }, { displayName: "x", email: "a@example.com" }]) {
      const f = fakeFetch(() => ({ status: 202, body: {} })); expect((await authAdminRequest(post("/api/auth/account-requests/admin", body), deps(f))).status).toBe(422); expect(f.seen).toHaveLength(0);
    }
    const f = fakeFetch(() => ({ status: 201, body: {} }));
    expect((await authSetup(post("/api/auth/setup", { setupCode: "ABCD-EFGH-JKMN-PQRS", email: "o@example.com", password: "x", role: "ADMIN" }), deps(f))).status).toBe(422); expect(f.seen).toHaveLength(0);
  });
  it("an administrator request: the e-mail code is six digits, the request id a UUID; an unexpected status or a malformed Admin ID from upstream is not relayed", async () => {
    const start = fakeFetch(() => ({ status: 202, body: { requestId: ID, emailHint: "n***@example.com", expiresAt: "2031-01-01T00:10:00Z", next: "Enter the code." } }));
    expect(await (await authAdminRequest(post("/api/auth/account-requests/admin", AREQ), deps(start))).json()).toEqual({ requestId: ID, emailHint: "n***@example.com", expiresAt: "2031-01-01T00:10:00Z", next: "Enter the code." });
    const f = fakeFetch(() => ({ status: 422, body: { error: "VALIDATION", message: "that code is not correct", reasons: ["code:WRONG"] } }));
    for (const code of ["12345", "1234567", "12a456"]) expect((await authAdminRequestVerify(post("/x", { code }), ID, deps(f))).status).toBe(422);
    expect(f.seen).toHaveLength(0);
    expect((await authAdminRequestVerify(post("/x", { code: "123456" }), "not-an-id", deps(f))).status).toBe(404); expect(f.seen).toHaveLength(0);
    const r = await authAdminRequestVerify(post("/x", { code: "123456" }), ID, deps(f)); expect(r.status).toBe(422); expect((await r.json()).reasons).toEqual(["code:WRONG"]);
    expect(f.seen[0]!.url).toMatch(new RegExp(`/auth/account-requests/admin/${ID}/verify$`));
    const done = fakeFetch(() => ({ status: 200, body: { status: "ACTIVE", adminId: "ADM-4K7Q-9ZXM", next: "Sign in." } }));
    expect(await (await authAdminRequestVerify(post("/x", { code: "123456" }), ID, deps(done))).json()).toEqual({ status: "ACTIVE", adminId: "ADM-4K7Q-9ZXM", next: "Sign in." });
    for (const body of [{ status: "SUPER_ADMIN", adminId: null, next: "x" }, { status: "ACTIVE", adminId: "TRD-4K7Q-9ZXM", next: "x" }]) expect((await authAdminRequestVerify(post("/x", { code: "123456" }), ID, deps(fakeFetch(() => ({ status: 200, body }))))).status).toBe(502);
    const resend = fakeFetch(() => ({ status: 202, body: { expiresAt: "2031-01-01T00:10:00Z" } }));
    expect((await authAdminRequestResend(post("/x", undefined as never), ID, deps(resend))).status).toBe(202);
    expect((await authAdminRequestResend(post("/x", { extra: 1 }), ID, deps(resend))).status).toBe(422);
  });
  it("trader sign-in: all three values required; a success sets the HttpOnly session and a fresh CSRF cookie and never relays the token; every refusal is the same 401", async () => {
    for (const body of [{ ...TLOGIN, adminId: undefined }, { ...TLOGIN, traderId: "" }, { ...TLOGIN, accessCode: "short" }, { ...TLOGIN, role: "ADMIN" }, { email: "a@example.com", password: "x" }]) {
      const f = fakeFetch(() => ({ status: 200, body: {} })); expect((await traderLogin(post("/api/auth/trader-login", body), deps(f))).status).toBe(422); expect(f.seen).toHaveLength(0);
    }
    const ok = fakeFetch(() => ({ status: 200, body: { token: TOKEN, expiresAt: "2031-01-01T08:00:00Z", user: USER } }));
    const res = await traderLogin(post("/api/auth/trader-login", TLOGIN), deps(ok));
    expect(res.status).toBe(200); const j = await res.json(); expect(j).toEqual({ user: USER }); expect(JSON.stringify(j)).not.toContain(TOKEN);
    expect(f0(ok).url).toMatch(/\/auth\/trader-login$/); expect(JSON.parse(f0(ok).body!)).toEqual(TLOGIN);
    const cookies = setCookies(res).join("\n"); expect(cookies).toMatch(/HttpOnly/i); expect(cookies).toContain(TOKEN);
    for (const status of [401, 403]) { const r = await traderLogin(post("/api/auth/trader-login", TLOGIN), deps(fakeFetch(() => ({ status, body: { error: "UNAUTHENTICATED", message: "invalid credentials" } })))); expect(r.status).toBe(401); expect(await r.json()).toEqual({ error: "UNAUTHENTICATED", message: "sign-in failed" }); expect(setCookies(r)).toEqual([]); }
    expect((await traderLogin(post("/api/auth/trader-login", TLOGIN, { origin: "https://evil.example" }), deps(ok))).status).toBe(403);
  });
  it("forgot and reset: the token's shape is checked; the same neutral body for every address comes from the backend; throttled per source", async () => {
    const f = fakeFetch(() => ({ status: 202, body: { message: "If an active account uses that address, a reset link is on its way." } }));
    expect((await authForgot(post("/api/auth/password/forgot", { email: "a@example.com" }), deps(f))).status).toBe(202);
    const r = fakeFetch(() => ({ status: 204 }));
    expect((await authReset(post("/api/auth/password/reset", { token: "twr_short", password: "x" }), deps(r))).status).toBe(422); expect(r.seen).toHaveLength(0);
    expect((await authReset(post("/api/auth/password/reset", { token: TOKEN_R, password: "a long new passphrase" }), deps(r))).status).toBe(204);
    const c = counters(); let last = 0; for (let i = 0; i < 45; i++) last = (await authForgot(post("/api/auth/password/forgot", { email: "a@example.com" }), deps(f, c))).status; expect(last).toBe(429);
  });
  it("capabilities: relayed as three booleans (nothing else); a server component falls back to 'nothing offered' when the backend cannot answer", async () => {
    const f = fakeFetch(() => ({ status: 200, body: { setupOpen: true, emailDelivery: false, secret: "x" } }));
    expect(await (await authCapabilities(get("/api/auth/capabilities"), deps(f))).json(), "an older backend without emailOutbox: false").toEqual({ setupOpen: true, emailDelivery: false, emailOutbox: false });
    const o = fakeFetch(() => ({ status: 200, body: { setupOpen: false, emailDelivery: true, emailOutbox: true, transport: "x" } }));
    expect(await (await authCapabilities(get("/api/auth/capabilities"), deps(o))).json()).toEqual({ setupOpen: false, emailDelivery: true, emailOutbox: true }); // D48
    expect(await serverCapabilities({ cfg: cfgHost(), fetcher: o.fetcher })).toEqual({ setupOpen: false, emailDelivery: true, emailOutbox: true, available: true });
    expect(await serverCapabilities({ cfg: cfgHost(), fetcher: fakeFetch(() => ({ status: 500, body: {} })).fetcher })).toEqual({ setupOpen: false, emailDelivery: false, emailOutbox: false, available: false });
  });
});

describe("POST /api/auth/sessions/revoke-others", () => {
  it("needs same origin, CSRF and a session; relays with the server-held token only", async () => {
    const f = fakeFetch(() => ({ status: 200, body: { revoked: 2 } })), H = { cookie: sessionCookie, "x-csrf-token": CSRF };
    const res = await revokeOtherSessions(post("/api/auth/sessions/revoke-others", {}, H), deps(f));
    expect(res.status).toBe(200); expect(await res.json()).toEqual({ revoked: 2 }); expect(f.seen[0]!.headers["authorization"]).toBe(`Bearer ${TOKEN}`);
    for (const h of [{ cookie: sessionCookie }, { "x-csrf-token": CSRF }, { ...H, origin: "https://evil.example" }] as Array<Record<string, string>>) { const g = fakeFetch(() => ({ status: 200, body: { revoked: 0 } })); expect([401, 403]).toContain((await revokeOtherSessions(post("/x", {}, h), deps(g))).status); expect(g.seen).toHaveLength(0); }
  });
});
