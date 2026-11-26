/** R1-C: the API's shared rate limit (HTTP 429) through the REAL BFF handlers: a fixed neutral body for sign-in, reads and writes; nothing from the upstream body is forwarded; a limited sign-in is NOT counted as a wrong password. */
import { describe, expect, it } from "vitest";
import { login, relay, relayWrite } from "./handlers";
import { CSRF, ORIGIN, cfgHost, counters, fakeFetch, post, sessionCookie } from "@/test/helpers";

const UP = { status: 429, body: { error: "RATE_LIMITED", message: "too many requests, try again shortly", reasons: ["rate_limited"], policy: "SHOULD-NOT-PASS", key: "twins:rl:v1:SHOULD-NOT-PASS" } };
const ID = "11111111-1111-4111-8111-111111111111";

describe("upstream 429 through the BFF", () => {
  it("sign-in: 429 with the neutral body; five limited attempts do not trip the wrong-password lock", async () => {
    const c = counters(); let status = 429;
    const f = fakeFetch(() => (status === 429 ? UP : { status: 401, body: { error: "UNAUTHENTICATED", message: "invalid credentials", reasons: [] } }));
    const d = { cfg: cfgHost(), fetcher: f.fetcher, ...c }, mk = () => post("/api/auth/login", { email: "a@b.test", password: "x" }, { "x-forwarded-for": "203.0.113.9" });
    for (let i = 0; i < 6; i++) { const r = await login(mk(), d); expect(r.status).toBe(429); const t = await r.text(); expect(JSON.parse(t)).toEqual({ error: "FORBIDDEN", message: "too many attempts, try again later" }); expect(t).not.toContain("SHOULD-NOT-PASS"); }
    status = 401; expect((await login(mk(), d)).status).toBe(401); // still reaches the backend: the six limited answers were not recorded as failures
    expect(f.seen).toHaveLength(7);
  });
  it("reads and writes: 429 with the same neutral body and no upstream detail", async () => {
    const f = fakeFetch(() => UP);
    const r = await relay(new Request(`${ORIGIN}/api/session/accounts`, { headers: { cookie: sessionCookie } }), ["accounts"], { cfg: cfgHost(), fetcher: f.fetcher });
    expect(r.status).toBe(429); expect(await r.text()).not.toContain("SHOULD-NOT-PASS");
    const w = await relayWrite(new Request(`${ORIGIN}/api/session/decisions/${ID}/approve`, { method: "POST", headers: { cookie: sessionCookie, origin: ORIGIN, "content-type": "application/json", "x-csrf-token": CSRF, "sec-fetch-site": "same-origin" }, body: JSON.stringify({ idempotencyKey: "idem-0123456789abcdef" }) }), ["decisions", ID, "approve"], { cfg: cfgHost(), fetcher: f.fetcher, ...counters() });
    expect(w.status).toBe(429); expect(JSON.parse(await w.text())).toEqual({ error: "FORBIDDEN", message: "too many attempts, try again later" });
  });
});
