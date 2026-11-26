/** POST /api/auth/change-password: same-origin + CSRF + session, throttled, body checked first, other devices signed out by the backend, a wrong current password told apart from an ended session. */
import { describe, expect, it } from "vitest";
import { CSRF, ORIGIN, TOKEN, cfgHost, counters, fakeFetch, post, sessionCookie, setCookies } from "@/test/helpers";
import { changePassword } from "./handlers";

const H = { cookie: sessionCookie, "x-csrf-token": CSRF }, BODY = { currentPassword: "old password one", newPassword: "a brand new long password 2" };
const call = (f: ReturnType<typeof fakeFetch>, body: unknown = BODY, headers: Record<string, string> = H, c = counters()) => changePassword(post("/api/auth/change-password", body, headers), { cfg: cfgHost(), fetcher: f.fetcher, ...c });
describe("POST /api/auth/change-password", () => {
  it("relays exactly the two passwords with the server-held session token and answers 204 without touching the cookies", async () => {
    const f = fakeFetch(() => ({ status: 204 })), res = await call(f);
    expect(res.status).toBe(204); expect(setCookies(res)).toEqual([]);
    expect(f.seen[0]!.url).toMatch(/\/auth\/change-password$/); expect(f.seen[0]!.headers["authorization"]).toBe(`Bearer ${TOKEN}`); expect(JSON.parse(f.seen[0]!.body!)).toEqual(BODY);
  });
  it("refuses without CSRF, from another origin, without a session, or with any other field, before the backend is contacted", async () => {
    for (const [body, headers] of [[BODY, { cookie: sessionCookie }], [BODY, { ...H, origin: "https://evil.example" }], [BODY, { "x-csrf-token": CSRF }], [{ ...BODY, userId: "someone" }, H], [{ newPassword: "x" }, H]] as Array<[unknown, Record<string, string>]>) {
      const f = fakeFetch(() => ({ status: 204 })); expect([400, 401, 403, 422]).toContain((await call(f, body, headers)).status); expect(f.seen).toHaveLength(0);
    }
  });
  it("a wrong current password keeps the session (the probe says it is valid); an ended session is cleared", async () => {
    const wrong = fakeFetch((u) => (u.url.endsWith("/auth/me") ? { status: 200, body: { user: {} } } : { status: 401, body: { error: "UNAUTHENTICATED", message: "invalid credentials", reasons: [] } }));
    const r1 = await call(wrong); expect(r1.status).toBe(400); expect((await r1.json()).error).toBe("WRONG_CURRENT_PASSWORD"); expect(setCookies(r1)).toEqual([]);
    const ended = fakeFetch(() => ({ status: 401, body: { error: "UNAUTHENTICATED", message: "x", reasons: [] } })), r2 = await call(ended);
    expect(r2.status).toBe(401); expect(setCookies(r2).join(";")).toMatch(/Max-Age=0/);
  });
  it("passes the password-policy reasons on, and is throttled per source", async () => {
    const r = await call(fakeFetch(() => ({ status: 422, body: { error: "VALIDATION", message: "x", reasons: ["at least 12 characters"] } }))); expect(r.status).toBe(422); expect((await r.json()).reasons).toEqual(["at least 12 characters"]);
    const c = counters(), f = fakeFetch(() => ({ status: 204 })); let last = 0; for (let i = 0; i < 40; i++) last = (await call(f, BODY, H, c)).status; expect(last).toBe(429);
  });
});
void ORIGIN;
