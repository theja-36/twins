import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { evaluateReadiness, registerReadinessRoute, type ReadinessDeps } from "../../../apps/api/src/readiness";
import { migrationHead } from "../../../packages/database/src/migrateGuard";

const head = { count: 3, lastHash: "h3" };
const base = (o: Partial<ReadinessDeps> = {}): ReadinessDeps => ({ pingDatabase: async () => undefined, pingRedis: async () => undefined, appliedMigrations: async () => ({ ...head }), head, ...o });
const fail = async (): Promise<never> => { throw Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:5432 password=secret"), { code: "ECONNREFUSED" }); };

describe("readiness (Phase C): distinct from liveness, unauthenticated, detail-free", () => {
  it("is ready only when the database and Redis answer and the migrations are exactly at this code's head", async () => {
    expect(await evaluateReadiness(base())).toEqual({ ready: true, failures: [] });
    expect((await evaluateReadiness(base({ pingDatabase: fail }))).failures).toEqual(["DATABASE_UNREACHABLE"]);
    expect((await evaluateReadiness(base({ pingRedis: fail }))).failures).toEqual(["REDIS_UNREACHABLE"]);
    expect((await evaluateReadiness(base({ appliedMigrations: fail }))).failures).toEqual(["MIGRATIONS_UNREADABLE"]); // e.g. the readiness grant is missing: fail closed
    expect((await evaluateReadiness(base({ appliedMigrations: async () => ({ count: 2, lastHash: "h2" }) }))).failures).toEqual(["MIGRATIONS_BEHIND"]);
    expect((await evaluateReadiness(base({ appliedMigrations: async () => ({ count: 4, lastHash: "h4" }) }))).failures).toEqual(["MIGRATIONS_AHEAD"]);
    expect((await evaluateReadiness(base({ appliedMigrations: async () => ({ count: 3, lastHash: "other" }) }))).failures).toEqual(["MIGRATIONS_DIFFERENT"]);
  });
  it("a hanging dependency is a bounded failure, not a hanging probe", async () => {
    const r = await evaluateReadiness(base({ timeoutMs: 50, pingDatabase: () => new Promise<void>(() => undefined) }));
    expect(r.failures).toEqual(["DATABASE_UNREACHABLE"]);
  });
  it("answers 200 ready / 503 not_ready with no detail, and caches the verdict briefly", async () => {
    let t = 0, calls = 0, dbUp = true;
    const logs: Array<[string, Record<string, unknown>]> = [];
    const app = Fastify();
    registerReadinessRoute(app, base({ now: () => t, cacheMs: 1000, pingDatabase: async () => { calls += 1; if (!dbUp) await fail(); }, log: (e, f) => logs.push([e, f]) }));
    const r1 = await app.inject({ method: "GET", url: "/health/ready" });
    expect(r1.statusCode).toBe(200); expect(r1.json()).toEqual({ status: "ready" }); expect(r1.headers["cache-control"]).toBe("no-store");
    dbUp = false;
    expect((await app.inject({ method: "GET", url: "/health/ready" })).statusCode).toBe(200); // cached
    expect(calls).toBe(1);
    t = 1500;
    const r2 = await app.inject({ method: "GET", url: "/health/ready" });
    expect(r2.statusCode).toBe(503); expect(r2.json()).toEqual({ status: "not_ready" });
    expect(r2.body).not.toMatch(/DATABASE|ECONNREFUSED|5432|secret/);
    expect(logs.at(-1)).toEqual(["health.ready.failed", { failures: "DATABASE_UNREACHABLE" }]); // the operator sees which check, as a fixed code
    expect((await app.inject({ method: "POST", url: "/health/ready" })).statusCode).toBe(404);
    await app.close();
  });
  it("the head is read from the repository's own journal", () => {
    const h = migrationHead();
    expect(h.count).toBeGreaterThan(100);
    expect(h.lastHash).toMatch(/^[0-9a-f]{64}$/);
  });
});
