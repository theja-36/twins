/**
 * R1-C unit tests (offline; the Redis store is a FAKE here, the real one is exercised in tests/integration/runtime/rateLimitRedis.test.ts). Covers the limiter contract, failure modes, the policy
 * table, and the API hook: identity only from the server-resolved session, cross-user isolation, spoofing attempts, anonymous routes, fixed response bodies with no key or subject.
 */
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { LocalRateLimiter, RATE_LIMIT_SCRIPT, RedisRateLimiter, type RatePolicy, type RedisEval } from "../../../apps/api/src/rateLimit/limiter";
import { POLICIES, anonymousRules, userRule } from "../../../apps/api/src/rateLimit/policies";
import { registerRateLimitHook } from "../../../apps/api/src/rateLimit/hook";

const P = (max: number, onUnavailable: RatePolicy["onUnavailable"] = "local", windowSeconds = 60): RatePolicy => ({ id: "test.policy", max, windowSeconds, onUnavailable });
/** A faithful in-memory stand-in for the Lua script (INCR + PEXPIRE + PTTL), with switchable faults. */
function fakeRedis() {
  const data = new Map<string, { n: number; until: number }>(), calls: Array<{ key: string; ms: number }> = []; let t = 0;
  const state = { mode: "ok" as "ok" | "down" | "hang" | "garbage", calls, advance: (ms: number) => { t += ms; }, now: () => t };
  const redis: RedisEval = { eval: async (script, _n, key, ms) => {
    expect(script).toBe(RATE_LIMIT_SCRIPT); calls.push({ key: String(key), ms: Number(ms) });
    if (state.mode === "down") throw new Error("ECONNREFUSED 10.0.0.1:6379 secret-host");
    if (state.mode === "hang") return new Promise(() => undefined);
    if (state.mode === "garbage") return "OK";
    let e = data.get(String(key)); if (!e || e.until <= t) { e = { n: 0, until: t + Number(ms) }; data.set(String(key), e); }
    e.n++; return [e.n, e.until - t];
  } };
  return { redis, state };
}

describe("local limiter", () => {
  it("allows up to the limit per window and subject, reports retry-after, and resets when the window ends", async () => {
    let t = 1_000; const l = new LocalRateLimiter(() => t), p = P(3);
    for (const want of [2, 1, 0]) expect(await l.consume(p, "a")).toEqual({ outcome: "allowed", remaining: want, source: "local" });
    expect(await l.consume(p, "a")).toEqual({ outcome: "limited", retryAfterSeconds: 60, source: "local" });
    expect((await l.consume(p, "b")).outcome).toBe("allowed"); // another subject has its own count
    t += 59_000; expect(await l.consume(p, "a")).toMatchObject({ outcome: "limited", retryAfterSeconds: 1 }); t += 1_001; expect((await l.consume(p, "a")).outcome).toBe("allowed");
  });
  it("memory is bounded: a flood of distinct subjects cannot grow the map without limit", async () => {
    const l = new LocalRateLimiter(() => 0, 1_000); for (let i = 0; i < 5_000; i++) await l.consume(P(1), `s${i}`);
    expect((l as unknown as { hits: Map<string, unknown> }).hits.size).toBeLessThanOrEqual(1_000);
  });
});

describe("redis limiter (fake store)", () => {
  it("counts in the shared store; keys carry a hash, never the subject; two limiter instances share one count", async () => {
    const f = fakeRedis(), a = new RedisRateLimiter(f.redis, { now: f.state.now }), b = new RedisRateLimiter(f.redis, { now: f.state.now }), p = P(4);
    const out = []; for (let i = 0; i < 6; i++) out.push((await (i % 2 ? a : b).consume(p, "user-1@example.com")).outcome);
    expect(out).toEqual(["allowed", "allowed", "allowed", "allowed", "limited", "limited"]);
    expect(f.state.calls.every((c) => /^twins:rl:v1:test\.policy:[0-9a-f]{32}$/.test(c.key) && c.ms === 60_000)).toBe(true); expect(JSON.stringify(f.state.calls)).not.toContain("user-1");
  });
  it("store DOWN: a fail-closed policy is refused as unavailable; a local policy still enforces the SAME limit in-process (never unlimited); the outage is reported without the store's message", async () => {
    const f = fakeRedis(), codes: string[] = []; f.state.mode = "down";
    const l = new RedisRateLimiter(f.redis, { now: f.state.now, onDegraded: (c) => codes.push(c) });
    expect(await l.consume(P(2, "closed"), "u")).toEqual({ outcome: "unavailable" });
    const outs = []; for (let i = 0; i < 4; i++) outs.push(await l.consume(P(2, "local"), "u"));
    expect(outs.map((o) => o.outcome)).toEqual(["allowed", "allowed", "limited", "limited"]); expect(outs.every((o) => o.outcome === "unavailable" || o.source === "local")).toBe(true);
    expect(codes).toEqual(["UNAVAILABLE"]); expect(JSON.stringify(codes)).not.toContain("secret-host");
  });
  it("store HANGS: the call is bounded by the timeout, then the breaker skips the store briefly; a garbage reply is treated as a failure, not as permission", async () => {
    const f = fakeRedis(), codes: string[] = []; f.state.mode = "hang";
    const l = new RedisRateLimiter(f.redis, { timeoutMs: 30, breakerMs: 1_000, now: f.state.now, onDegraded: (c) => codes.push(c) });
    const t0 = Date.now(); expect(await l.consume(P(5, "closed"), "u")).toEqual({ outcome: "unavailable" }); expect(Date.now() - t0).toBeLessThan(500); expect(codes).toEqual(["TIMEOUT"]);
    const before = f.state.calls.length; expect(await l.consume(P(5, "closed"), "u")).toEqual({ outcome: "unavailable" }); expect(f.state.calls.length).toBe(before); expect(l.degraded).toBe(true); // breaker open: no store call, no extra delay
    f.state.mode = "garbage"; f.state.advance(1_001); expect(await l.consume(P(5, "closed"), "u")).toEqual({ outcome: "unavailable" });
  });
  it("recovers by itself: after the pause the store is tried again and shared counting resumes", async () => {
    const f = fakeRedis(); f.state.mode = "down"; const l = new RedisRateLimiter(f.redis, { breakerMs: 1_000, now: f.state.now });
    expect((await l.consume(P(1, "local"), "u")).outcome).toBe("allowed"); f.state.mode = "ok"; f.state.advance(1_001);
    expect(await l.consume(P(1, "local"), "u")).toEqual({ outcome: "allowed", remaining: 0, source: "redis" }); expect(l.degraded).toBe(false);
    expect(await l.consume(P(1, "local"), "u")).toMatchObject({ outcome: "limited", source: "redis" });
  });
  it("concurrent consumers never exceed the limit (the increment is the decision)", async () => {
    const f = fakeRedis(), l = new RedisRateLimiter(f.redis, { now: f.state.now });
    const rs = await Promise.all(Array.from({ length: 50 }, () => l.consume(P(7), "burst"))); expect(rs.filter((r) => r.outcome === "allowed")).toHaveLength(7);
  });
});

describe("policy table", () => {
  it("anonymous routes: sign-in is limited per account AND platform-wide; webhooks per connection; everything is the registered pattern, not the raw URL", () => {
    expect(anonymousRules("POST", "/auth/login")?.map((r) => [r.policy.id, r.subject])).toEqual([["auth.login.account", "login-email"], ["auth.login.global", "global"]]);
    expect(anonymousRules("POST", "/webhooks/telegram/c/:ref")?.[0]).toMatchObject({ subject: "webhook-ref", policy: { onUnavailable: "local" } });
    expect(anonymousRules("POST", "/auth/register")?.[0]?.policy.onUnavailable).toBe("closed"); expect(anonymousRules("GET", "/decisions")).toBeNull();
    // D43-D45: trader sign-in per Trader ID; requests per e-mail, per addressed Admin ID and platform-wide; the e-mail code per request; the retired registration routes have no rule left
    expect(anonymousRules("POST", "/auth/trader-login")?.map((r) => [r.policy.id, r.subject])).toEqual([["auth.traderlogin.trader", "trader-id"], ["auth.traderlogin.global", "global"]]);
    expect(anonymousRules("POST", "/auth/account-requests/trader")?.map((r) => r.subject)).toEqual(["login-email", "admin-id", "global"]);
    expect(anonymousRules("POST", "/auth/account-requests/admin")?.map((r) => r.subject)).toEqual(["login-email", "global"]);
    for (const p of ["/auth/account-requests/admin/:id/verify", "/auth/account-requests/admin/:id/resend"]) expect(anonymousRules("POST", p)?.map((r) => r.subject)).toEqual(["path-id", "global"]);
    for (const p of ["/auth/registrations", "/auth/registrations/:id/verify"]) expect(anonymousRules("POST", p)).toBeNull();
  });
  it("paid, external and platform-state operations fail CLOSED; sign-in, trade actions and ordinary traffic fall back to local enforcement", () => {
    const of = (m: string, u: string) => userRule(m, u).policy;
    for (const [m, u, id] of [["POST", "/ai/run", "ai.run"], ["POST", "/experts/diagnose", "experts.diagnose"], ["GET", "/experts/context", "experts.context"], ["POST", "/integrations/instances/:id/test", "integrations.probe"], ["POST", "/integrations/instances/:id/credentials", "integrations.probe"],
      ["POST", "/news/connections/:id/collect", "collection.run"], ["POST", "/fred-connections/:id/collect", "collection.run"], ["POST", "/telegram-connections/:id/register", "collection.run"], ["POST", "/marketplace/installations", "marketplace.write"], ["POST", "/marketplace/installations/:id/jobs", "marketplace.write"],
      ["POST", "/admin/marketplace/decisions", "admin.write"], ["POST", "/admin/users/:id/role", "admin.write"], ["POST", "/admin/ai/routes", "admin.write"]] as const) { expect(of(m, u).id, `${m} ${u}`).toBe(id); expect(of(m, u).onUnavailable, `${m} ${u}`).toBe("closed"); }
    for (const [m, u, id] of [["POST", "/decisions/:id/approve", "trade.action"], ["POST", "/execution/positions/:id/exit", "trade.action"], ["POST", "/execution/positions/:id/stop", "trade.action"], ["POST", "/auth/change-password", "auth.password.change"], ["GET", "/decisions", "user.read"], ["POST", "/anything/else", "user.write"]] as const) { expect(of(m, u).id).toBe(id); expect(of(m, u).onUnavailable).toBe("local"); }
    for (const p of Object.values(POLICIES)) { expect(p.max).toBeGreaterThan(0); expect(p.windowSeconds).toBeGreaterThanOrEqual(60); expect(p.id).toMatch(/^[a-z.]+$/); }
    expect(new Set(Object.values(POLICIES).map((p) => p.id)).size).toBe(Object.values(POLICIES).length);
  });
});

describe("API hook", () => {
  const TOKEN = (c: string) => `tws_${c.repeat(43)}`, USERS: Record<string, string> = { [TOKEN("a")]: "user-A", [TOKEN("b")]: "user-B" };
  async function mount(limiter = new LocalRateLimiter()) {
    const app = Fastify(), logs: Array<{ event: string; fields: Record<string, unknown> }> = []; let resolves = 0;
    registerRateLimitHook(app, { limiter, resolveUser: async (t) => { resolves++; return USERS[t] ?? null; }, log: (event, fields) => logs.push({ event, fields }) });
    app.post("/ai/run", async () => ({ ok: true })); app.get("/decisions", async () => ({ ok: true })); app.post("/auth/login", async () => ({ ok: true })); app.post("/webhooks/telegram/c/:ref", async () => ({ ok: true }));
    app.post("/auth/trader-login", async () => ({ ok: true })); app.post("/auth/account-requests/trader", async () => ({ ok: true }));
    await app.ready(); return { app, logs, resolves: () => resolves };
  }
  const call = (app: Awaited<ReturnType<typeof mount>>["app"], method: "GET" | "POST", url: string, token?: string, extra: { headers?: Record<string, string>; payload?: unknown } = {}) =>
    app.inject({ method, url, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(extra.headers ?? {}) }, ...(method === "POST" ? { payload: (extra.payload ?? {}) as object } : {}) });

  it("limits per authenticated user with 429 + Retry-After and a fixed body; another user is unaffected; the limit is on the user, not the session", async () => {
    const { app, logs } = await mount();
    for (let i = 0; i < 20; i++) expect((await call(app, "POST", "/ai/run", TOKEN("a"))).statusCode).toBe(200);
    const r = await call(app, "POST", "/ai/run", TOKEN("a")); expect(r.statusCode).toBe(429); expect(Number(r.headers["retry-after"])).toBeGreaterThan(0);
    expect(r.json()).toEqual({ error: "RATE_LIMITED", message: "too many requests, try again shortly", reasons: ["rate_limited"] }); expect(r.body).not.toMatch(/user-A|twins:rl|ai\.run/);
    expect((await call(app, "POST", "/ai/run", TOKEN("b"))).statusCode).toBe(200); // cross-user isolation
    USERS[TOKEN("c")] = "user-A"; expect((await call(app, "POST", "/ai/run", TOKEN("c"))).statusCode).toBe(429); delete USERS[TOKEN("c")]; // a second session of the same user shares the quota
    expect(logs.at(-1)).toMatchObject({ event: "api.rate_limited", fields: { policy: "ai.run" } }); expect(JSON.stringify(logs)).not.toMatch(/tws_|user-A/);
  });
  it("identity cannot be supplied or moved by the client: body, query and header user ids are ignored; an invalid or absent session is nobody's quota", async () => {
    const { app } = await mount();
    for (let i = 0; i < 20; i++) await call(app, "POST", "/ai/run", TOKEN("a"));
    for (const extra of [{ payload: { userId: "user-B" } }, { headers: { "x-user-id": "user-B", "x-forwarded-for": "198.51.100.7", "x-real-ip": "198.51.100.8" } }]) expect((await call(app, "POST", "/ai/run", TOKEN("a"), extra)).statusCode).toBe(429);
    expect((await call(app, "POST", "/ai/run?userId=user-B&user_id=user-B", TOKEN("a"))).statusCode).toBe(429);
    expect((await call(app, "POST", "/ai/run", TOKEN("b"))).statusCode).toBe(200); // B's quota was not consumed by A's spoofing attempts
    for (const bad of [undefined, TOKEN("z"), "tws_short", "Bearer"]) expect((await call(app, "POST", "/ai/run", bad)).statusCode).toBe(200); // reaches the handler (which authenticates and answers 401 in the real app); no quota is touched
  });
  it("sign-in is limited per ACCOUNT (the e-mail in the body, normalised) without affecting another account; malformed e-mails share one bucket", async () => {
    const { app } = await mount(); const login = (email: unknown) => call(app, "POST", "/auth/login", undefined, { payload: { email, password: "x" } });
    for (let i = 0; i < 10; i++) expect((await login(i % 2 ? " Victim@Example.com " : "victim@example.com")).statusCode).toBe(200);
    expect((await login("VICTIM@example.com")).statusCode).toBe(429); expect((await login("someone-else@example.com")).statusCode).toBe(200);
    for (let i = 0; i < 10; i++) await login({ $ne: i }); expect((await login(["x"])).statusCode).toBe(429);
  });
  it("D43-D44: trader sign-in is limited per TRADER ID (normalised) without affecting another trader; trader requests per e-mail AND per addressed Admin ID", async () => {
    const { app } = await mount(); const tl = (traderId: unknown) => call(app, "POST", "/auth/trader-login", undefined, { payload: { adminId: "ADM-7K2Q-9ZXM", traderId, accessCode: "x" } });
    for (let i = 0; i < 10; i++) expect((await tl(i % 2 ? "trd-4k7q-9zxm" : "TRD-4K7Q-9ZXM")).statusCode).toBe(200);
    expect((await tl("TRD 4K7Q 9ZXM")).statusCode).toBe(429); expect((await tl("TRD-AAAA-BBBB")).statusCode).toBe(200);
    for (let i = 0; i < 10; i++) await tl({ $ne: i }); expect((await tl(["x"])).statusCode).toBe(429); // malformed values share one bucket
    const rq = (email: string, adminId: string) => call(app, "POST", "/auth/account-requests/trader", undefined, { payload: { adminId, displayName: "x", email } });
    for (let i = 0; i < 5; i++) expect((await rq("asker@example.com", `ADM-0000-000${i}`)).statusCode).toBe(200);
    expect((await rq("Asker@Example.com", "ADM-9999-9999")).statusCode).toBe(429); // per e-mail
    for (let i = 0; i < 30; i++) await rq(`flood${i}@example.com`, "ADM-7K2Q-9ZXM"); expect((await rq("new@example.com", "adm-7k2q-9zxm")).statusCode).toBe(429); // one administrator's queue cannot be flooded
    expect((await rq("new@example.com", "ADM-1111-2222")).statusCode).toBe(200);
  });
  it("webhooks are limited per connection reference; every malformed reference shares one bucket (no unbounded key space)", async () => {
    const { app } = await mount(); const ref = "a".repeat(32), hit = (r: string) => call(app, "POST", `/webhooks/telegram/c/${r}`);
    for (let i = 0; i < 120; i++) await hit(ref); expect((await hit(ref)).statusCode).toBe(429); expect((await hit("b".repeat(32))).statusCode).toBe(200);
    for (let i = 0; i < 120; i++) await hit(`junk${i}`); expect((await hit("another-junk")).statusCode).toBe(429);
  });
  it("store unavailable: a fail-closed route answers 503 with a fixed body; a local-fallback route keeps working and keeps its limit", async () => {
    const f = fakeRedis(); f.state.mode = "down"; const { app, logs } = await mount(new RedisRateLimiter(f.redis, { now: f.state.now }) as never);
    const r = await call(app, "POST", "/ai/run", TOKEN("a")); expect(r.statusCode).toBe(503); expect(r.json()).toEqual({ error: "DEPENDENCY_UNAVAILABLE", message: "service temporarily unavailable", reasons: ["rate_limit_unavailable"] }); expect(r.headers["retry-after"]).toBe("5");
    expect((await call(app, "GET", "/decisions", TOKEN("a"))).statusCode).toBe(200); expect(logs.some((l) => l.event === "api.rate_limit_unavailable")).toBe(true);
    f.state.mode = "ok"; f.state.advance(2_001); expect((await call(app, "POST", "/ai/run", TOKEN("a"))).statusCode).toBe(200); // recovery
  });
  it("the session is resolved at most once per 30 s per token for keying (no extra database load per request)", async () => {
    const { app, resolves } = await mount(); for (let i = 0; i < 25; i++) await call(app, "GET", "/decisions", TOKEN("a")); expect(resolves()).toBe(1);
  });
});
