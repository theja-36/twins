import type { FastifyInstance } from "fastify";

/**
 * Phase C (IN item 5 / readiness): GET /health/ready, distinct from the liveness probe GET /health.
 *
 *   /health        LIVENESS: the process answers. Never touches a dependency, so a database outage does not make a supervisor kill a process that will recover by itself.
 *   /health/ready  READINESS: the database answers, Redis answers, and the database's applied migrations are exactly this code's journal head (count and newest file hash).
 *
 * Unauthenticated (a load balancer or supervisor has no credential) and it reveals NO detail: 200 {"status":"ready"} or 503 {"status":"not_ready"}; which check failed is logged
 * (fixed codes only) for the operator, never sent. Each check is bounded (2 s); the verdict is cached for a few seconds so the route cannot be used to load the database.
 * The migration check reads drizzle.__drizzle_migrations, which the runtime role may read only after infrastructure/staging/readiness-role.sql was applied; without that grant
 * the check fails CLOSED (not ready), never "probably at head".
 */
export interface ReadinessDeps {
  pingDatabase: () => Promise<void>;
  /** Absent: this process owns no Redis client (an injected queue in tests); the check is then skipped, not passed by guess. */
  pingRedis?: (() => Promise<void>) | undefined;
  /** The applied migrations: count and the hash of the newest row. */
  appliedMigrations: () => Promise<{ count: number; lastHash: string | null }>;
  head: { count: number; lastHash: string | null };
  now?: () => number;
  cacheMs?: number;
  timeoutMs?: number;
  log?: (event: string, fields: Record<string, string | number | boolean>) => void;
}
export type ReadinessCode = "DATABASE_UNREACHABLE" | "REDIS_UNREACHABLE" | "MIGRATIONS_UNREADABLE" | "MIGRATIONS_BEHIND" | "MIGRATIONS_AHEAD" | "MIGRATIONS_DIFFERENT";

const within = <T>(p: Promise<T>, ms: number): Promise<T> => new Promise<T>((resolve, reject) => {
  const t = setTimeout(() => reject(new Error("timeout")), ms); t.unref?.();
  p.then((v) => { clearTimeout(t); resolve(v); }, (e: unknown) => { clearTimeout(t); reject(e); });
});

export async function evaluateReadiness(d: ReadinessDeps): Promise<{ ready: boolean; failures: ReadinessCode[] }> {
  const ms = d.timeoutMs ?? 2000, failures: ReadinessCode[] = [];
  const [dbOk, redisOk, applied] = await Promise.all([
    within(d.pingDatabase(), ms).then(() => true, () => false),
    d.pingRedis ? within(d.pingRedis(), ms).then(() => true, () => false) : Promise.resolve(true),
    within(d.appliedMigrations(), ms).then((v) => v, () => null),
  ]);
  if (!dbOk) failures.push("DATABASE_UNREACHABLE");
  if (!redisOk) failures.push("REDIS_UNREACHABLE");
  if (applied === null) failures.push("MIGRATIONS_UNREADABLE");
  else if (applied.count < d.head.count) failures.push("MIGRATIONS_BEHIND");
  else if (applied.count > d.head.count) failures.push("MIGRATIONS_AHEAD");
  else if (applied.lastHash !== d.head.lastHash) failures.push("MIGRATIONS_DIFFERENT");
  return { ready: failures.length === 0, failures };
}

export function registerReadinessRoute(app: FastifyInstance, d: ReadinessDeps): void {
  const now = d.now ?? Date.now, cacheMs = d.cacheMs ?? 3000;
  let cached: { at: number; ready: boolean } | null = null, inFlight: Promise<boolean> | null = null, lastLogged = "";
  const check = async (): Promise<boolean> => {
    if (cached && now() - cached.at < cacheMs) return cached.ready;
    inFlight ??= evaluateReadiness(d).then((r) => {
      const key = r.failures.join(",");
      if (key !== lastLogged) { lastLogged = key; try { d.log?.(r.ready ? "health.ready.ok" : "health.ready.failed", { failures: key || "none" }); } catch { /* logging never decides readiness */ } }
      cached = { at: now(), ready: r.ready };
      return r.ready;
    }).finally(() => { inFlight = null; });
    return inFlight;
  };
  app.get("/health/ready", async (_request, reply) => {
    const ready = await check().catch(() => false);
    return reply.code(ready ? 200 : 503).header("cache-control", "no-store").send({ status: ready ? "ready" : "not_ready" });
  });
}
