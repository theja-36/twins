/**
 * R1-C against a REAL Redis (the loopback test instance) and REAL separate processes. Proves: the Lua counter is atomic under concurrency; two API instances and three OS processes share one limit;
 * users are isolated; a stalled Redis (CLIENT PAUSE) is bounded by the timeout; an unreachable Redis fails closed or enforces locally per policy (never unlimited); recovery is automatic;
 * no subject appears in a Redis key. The API hook is the real one on real Fastify instances.
 */
import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RedisRateLimiter, type RatePolicy } from "../../../apps/api/src/rateLimit/limiter";
import { registerRateLimitHook } from "../../../apps/api/src/rateLimit/hook";
import { POLICIES } from "../../../apps/api/src/rateLimit/policies";
import { REDIS_URL } from "./harness";

const CHILD = fileURLToPath(new URL("./rateLimit/consumeChild.ts", import.meta.url));
const fast = () => new Redis(REDIS_URL, { enableOfflineQueue: false, maxRetriesPerRequest: 1, connectTimeout: 1000, commandTimeout: 150, retryStrategy: (n) => Math.min(500, 50 * n) });
const P = (max: number, onUnavailable: RatePolicy["onUnavailable"] = "closed"): RatePolicy => ({ id: `it.${randomUUID().slice(0, 8)}`, max, windowSeconds: 60, onUnavailable });
let r1: Redis, r2: Redis, admin: Redis;
const ready = (r: Redis) => (r.status === "ready" ? Promise.resolve() : new Promise<void>((res) => r.once("ready", () => res())));
beforeAll(async () => { r1 = fast(); r2 = fast(); admin = new Redis(REDIS_URL, { maxRetriesPerRequest: 2 }); for (const r of [r1, r2]) r.on("error", () => undefined); await Promise.all([ready(r1), ready(r2), ready(admin)]); });
afterAll(async () => { for (const k of await admin.keys("twins:rl:v1:it.*")) await admin.del(k); await Promise.all([r1.quit(), r2.quit(), admin.quit()].map((p) => p.catch(() => undefined))); });

describe("R1-C distributed rate limiting (real Redis)", () => {
  it("300 concurrent requests through two limiter instances on two connections admit EXACTLY the limit", async () => {
    const a = new RedisRateLimiter(r1, { timeoutMs: 2_000 }), b = new RedisRateLimiter(r2, { timeoutMs: 2_000 }), p = P(25);
    const rs = await Promise.all(Array.from({ length: 300 }, (_, i) => (i % 2 ? a : b).consume(p, "user-1")));
    expect(rs.filter((r) => r.outcome === "allowed")).toHaveLength(25); expect(rs.filter((r) => r.outcome === "limited")).toHaveLength(275);
    const limited = rs.find((r) => r.outcome === "limited"); expect(limited && limited.outcome === "limited" && limited.retryAfterSeconds).toBeGreaterThan(0);
    expect((await a.consume(p, "user-2")).outcome).toBe("allowed"); // another subject is untouched
  });
  it("three separate OS processes share one limit: together they admit exactly the limit", async () => {
    const policy = `it.${randomUUID().slice(0, 8)}`, subject = `subject-${randomUUID()}`;
    const kids = [0, 1, 2].map(() => fork(CHILD, [`--policy=${policy}`, "--max=40", "--n=60", `--subject=${subject}`], { execArgv: ["--import", "tsx"], silent: true, env: { ...process.env, REDIS_URL, TWINS_CI: "1" } }));
    const results = kids.map((k) => new Promise<{ allowed: number; limited: number; unavailable: number; pid: number }>((res, rej) => { k.on("message", (m) => { if (typeof m === "object" && m !== null) res(m as never); }); k.on("error", rej); k.on("exit", (c) => { if (c !== 0) rej(new Error(`child exit ${c}`)); }); }));
    await Promise.all(kids.map((k) => new Promise<void>((res) => k.on("message", (m) => { if (m === "ready") res(); }))));
    for (const k of kids) k.send("go"); // start together
    const out = await Promise.all(results);
    expect(new Set(out.map((o) => o.pid)).size).toBe(3); expect(out.reduce((a, o) => a + o.unavailable, 0)).toBe(0);
    expect(out.reduce((a, o) => a + o.allowed, 0)).toBe(40); expect(out.reduce((a, o) => a + o.limited, 0)).toBe(140);
  }, 60_000);
  it("the window is real: the key expires and the count starts again; keys hold a hash, never the subject", async () => {
    const l = new RedisRateLimiter(r1, { timeoutMs: 2_000 }), p: RatePolicy = { id: `it.${randomUUID().slice(0, 8)}`, max: 2, windowSeconds: 1, onUnavailable: "closed" }, subject = "asha@twins.local";
    expect((await l.consume(p, subject)).outcome).toBe("allowed"); expect((await l.consume(p, subject)).outcome).toBe("allowed"); expect((await l.consume(p, subject)).outcome).toBe("limited");
    const keys = await admin.keys(`twins:rl:v1:${p.id}:*`); expect(keys).toHaveLength(1); expect(keys[0]).toMatch(/:[0-9a-f]{32}$/); expect(keys[0]).not.toContain("asha"); expect(await admin.pttl(keys[0] as string)).toBeGreaterThan(0);
    await new Promise((r) => setTimeout(r, 1_150)); expect((await l.consume(p, subject)).outcome).toBe("allowed");
  });
  it("a STALLED Redis is bounded by the timeout: fail-closed answers unavailable, local-fallback keeps the limit; after the stall shared counting resumes", async () => {
    const codes: string[] = [], l = new RedisRateLimiter(r1, { timeoutMs: 100, breakerMs: 300, onDegraded: (c) => codes.push(c) }), closed = P(5, "closed"), local = P(2, "local");
    await admin.call("CLIENT", "PAUSE", "900", "ALL");
    const t0 = Date.now(), d = await l.consume(closed, "u"); expect(d).toEqual({ outcome: "unavailable" }); expect(Date.now() - t0).toBeLessThan(600); expect(codes.length).toBe(1);
    const outs = []; for (let i = 0; i < 4; i++) outs.push(await l.consume(local, "u")); expect(outs.map((o) => o.outcome)).toEqual(["allowed", "allowed", "limited", "limited"]);
    await new Promise((r) => setTimeout(r, 1_300)); // the pause ends and the breaker pause elapses
    expect(await l.consume(closed, "u")).toMatchObject({ outcome: "allowed", source: "redis" });
  }, 20_000);
  it("an UNREACHABLE Redis never means unlimited: closed -> unavailable at once, local -> the same limit in-process", async () => {
    const dead = new Redis("redis://127.0.0.1:1", { enableOfflineQueue: false, maxRetriesPerRequest: 1, connectTimeout: 300, commandTimeout: 150, retryStrategy: () => 200 }); dead.on("error", () => undefined);
    const l = new RedisRateLimiter(dead, { timeoutMs: 150 });
    const t0 = Date.now(); expect(await l.consume(P(3, "closed"), "u")).toEqual({ outcome: "unavailable" }); expect(Date.now() - t0).toBeLessThan(500);
    const lp = P(3, "local"), outs = []; for (let i = 0; i < 5; i++) outs.push((await l.consume(lp, "u")).outcome); expect(outs).toEqual(["allowed", "allowed", "allowed", "limited", "limited"]);
    dead.disconnect();
  });
  it("two API instances (real Fastify, real hook) share a user's quota; a second user and a spoofed identity do not change it", async () => {
    const policyMax = POLICIES.expertDiagnose.max, A = `tws_${"a".repeat(43)}`, B = `tws_${"b".repeat(43)}`, ua = `user-${randomUUID()}`, ub = `user-${randomUUID()}`;
    const mk = async (redis: Redis) => { const app = Fastify(); registerRateLimitHook(app, { limiter: new RedisRateLimiter(redis, { timeoutMs: 2_000 }), resolveUser: async (t) => (t === A ? ua : t === B ? ub : null) }); app.post("/experts/diagnose", async () => ({ ok: true })); await app.ready(); return app; };
    const api1 = await mk(r1), api2 = await mk(r2), hit = (app: typeof api1, token: string, payload: object = {}) => app.inject({ method: "POST", url: "/experts/diagnose", headers: { authorization: `Bearer ${token}`, "x-user-id": ub }, payload });
    const rs = await Promise.all(Array.from({ length: policyMax * 3 }, (_, i) => hit(i % 2 ? api1 : api2, A, { userId: ub })));
    expect(rs.filter((r) => r.statusCode === 200)).toHaveLength(policyMax); expect(rs.filter((r) => r.statusCode === 429)).toHaveLength(policyMax * 2);
    expect((await hit(api1, B)).statusCode).toBe(200); // B's quota is intact although A sent B's id in the body and a header
    await api1.close(); await api2.close();
    for (const k of await admin.keys(`twins:rl:v1:${POLICIES.expertDiagnose.id}:*`)) await admin.del(k);
  });
});
