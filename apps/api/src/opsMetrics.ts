import { performance } from "node:perf_hooks";
import type { FastifyInstance } from "fastify";
import type { Pool, PoolClient } from "pg";
import type { Redis } from "ioredis";
import { MetricsRegistry, type Histogram, type Counter } from "@twins/shared";

/**
 * R3: the API's metrics, in-process and bounded (packages/shared/src/ops/metrics.ts). ONE registry per process (pools and Redis clients are process-level too).
 *  - HTTP: requests by ROUTE TEMPLATE (Fastify's matched route, e.g. /decisions/:id - never the raw URL, query or body), method and status class; latency histogram with p50/p95/p99 over a 5-minute window;
 *    auth failures (401 / 403) and rate-limit rejections (429) counted separately. Unmatched routes share ONE label.
 *  - Database, per pool (runtime / auth / platform): connection counts at collection, checkout (acquisition) latency, query latency, failures by SQLSTATE CLASS and the specific deadlock / lock-timeout /
 *    statement-timeout / too-many-connections codes, slow queries (> TWINS_DB_SLOW_QUERY_MS, default 500). No SQL text, parameter or row is ever recorded.
 *  - Redis, per client: connection events (error, reconnecting, ready, end) and the rate limiter's degraded-mode codes.
 */
export interface ApiMetrics {
  registry: MetricsRegistry; startedAt: Date;
  http: { requests: Counter; duration: Histogram; authFailures: Counter; rateLimited: Counter };
  db: { acquire: Histogram; query: Histogram; errors: Counter; slow: Counter; acquireErrors: Counter };
  redis: { events: Counter; rateLimitDegraded: Counter };
  pools: Map<string, Pool>; redisClients: Map<string, Redis>;
}
let singleton: ApiMetrics | null = null;
export function apiMetrics(): ApiMetrics {
  if (singleton) return singleton;
  const r = new MetricsRegistry({ maxSeries: 300, reservoir: 512, windowMs: 300_000 });
  const m: ApiMetrics = {
    registry: r, startedAt: new Date(),
    http: {
      requests: r.counter("twins_http_requests_total", "HTTP requests by route template, method and status class.", ["route", "method", "status_class"]),
      duration: r.histogram("twins_http_request_duration_ms", "HTTP request duration in milliseconds by route template.", ["route"]),
      authFailures: r.counter("twins_http_auth_failures_total", "Requests refused as unauthenticated (401) or forbidden (403), by route template.", ["route", "status"]),
      rateLimited: r.counter("twins_http_rate_limited_total", "Requests refused by the rate limiter (429), by route template.", ["route"]),
    },
    db: {
      acquire: r.histogram("twins_db_pool_acquire_ms", "Time to check a connection out of the pool, by pool.", ["pool"]),
      query: r.histogram("twins_db_query_duration_ms", "Query duration by pool (no SQL text is recorded).", ["pool"]),
      errors: r.counter("twins_db_query_errors_total", "Failed queries by pool and SQLSTATE class; the named codes are also counted on their own.", ["pool", "sqlstate_class", "kind"]),
      slow: r.counter("twins_db_slow_queries_total", "Queries slower than TWINS_DB_SLOW_QUERY_MS, by pool.", ["pool"]),
      acquireErrors: r.counter("twins_db_pool_acquire_errors_total", "Failed connection checkouts (exhaustion timeout, connection refused), by pool.", ["pool", "kind"]),
    },
    redis: {
      events: r.counter("twins_redis_events_total", "Redis client connection events by client and event.", ["client", "event"]),
      rateLimitDegraded: r.counter("twins_rate_limit_degraded_total", "Rate-limiter degraded-mode activations by code.", ["code"]),
    },
    pools: new Map(), redisClients: new Map(),
  };
  const g = r.gauge("twins_db_pool_connections", "Pool connections at collection time by pool and state (total, idle, waiting clients).", ["pool", "state"]);
  g.onCollect(() => { for (const [label, p] of m.pools) { g.set({ pool: label, state: "total" }, p.totalCount); g.set({ pool: label, state: "idle" }, p.idleCount); g.set({ pool: label, state: "waiting" }, p.waitingCount); } });
  const up = r.gauge("twins_process_uptime_seconds", "Seconds since the API process started.");
  up.onCollect(() => up.set(undefined, Math.round((Date.now() - m.startedAt.getTime()) / 1000)));
  singleton = m; return m;
}

const NAMED: Record<string, string> = { "40P01": "deadlock", "40001": "serialization", "55P03": "lock_timeout", "57014": "statement_timeout", "53300": "too_many_connections", "42501": "privilege" };
const kindOf = (code: unknown): { cls: string; kind: string } => {
  const c = typeof code === "string" && /^[0-9A-Z]{5}$/.test(code) ? code : null;
  return c ? { cls: c.slice(0, 2), kind: NAMED[c] ?? "other" } : { cls: "none", kind: "client" };
};
const WRAPPED = Symbol.for("twins.r3.instrumented");

/** Instruments one pg Pool once: checkout latency and failures, and the query latency / failures of every client it hands out (promise-style queries; drizzle uses only those). */
export function instrumentPool(pool: Pool | undefined | null, label: string, slowMs = Number(process.env["TWINS_DB_SLOW_QUERY_MS"] ?? "500")): void {
  if (!pool || typeof pool.connect !== "function" || (pool as unknown as Record<symbol, boolean>)[WRAPPED]) return;
  const m = apiMetrics(); m.pools.set(label, pool);
  (pool as unknown as Record<symbol, boolean>)[WRAPPED] = true;
  const slow = Number.isFinite(slowMs) && slowMs > 0 ? slowMs : 500;
  const wrapClient = (client: PoolClient): PoolClient => {
    const c = client as unknown as Record<symbol, boolean> & { query: (...a: unknown[]) => unknown };
    if (c[WRAPPED]) return client;
    c[WRAPPED] = true;
    const orig = c.query.bind(client);
    c.query = (...args: unknown[]) => {
      if (typeof args[args.length - 1] === "function") return orig(...args); // callback style: untouched
      const t0 = performance.now(); const res = orig(...args) as Promise<unknown>;
      if (!res || typeof (res as Promise<unknown>).then !== "function") return res;
      return res.then((v) => { const ms = performance.now() - t0; m.db.query.observe({ pool: label }, ms); if (ms > slow) m.db.slow.inc({ pool: label }); return v; },
        (e: unknown) => { const k = kindOf((e as { code?: unknown })?.code); m.db.errors.inc({ pool: label, sqlstate_class: k.cls, kind: k.kind }); throw e; });
    };
    return client;
  };
  const origConnect = pool.connect.bind(pool) as (cb?: (err: Error | undefined, client: PoolClient | undefined, done: (release?: unknown) => void) => void) => Promise<PoolClient> | void;
  (pool as unknown as { connect: unknown }).connect = (cb?: (err: Error | undefined, client: PoolClient | undefined, done: (release?: unknown) => void) => void) => {
    const t0 = performance.now();
    const fail = (e: unknown): void => { m.db.acquireErrors.inc({ pool: label, kind: /timeout/i.test(String((e as Error)?.message ?? "")) ? "timeout" : "connect" }); };
    if (typeof cb === "function") return origConnect((err, client, done) => { if (err) fail(err); else { m.db.acquire.observe({ pool: label }, performance.now() - t0); if (client) wrapClient(client); } cb(err, client, done); });
    return (origConnect() as Promise<PoolClient>).then((client) => { m.db.acquire.observe({ pool: label }, performance.now() - t0); return wrapClient(client); }, (e: unknown) => { fail(e); throw e; });
  };
}

/** Counts a Redis client's connection events (never the error message). */
export function instrumentRedis(client: Redis | null | undefined, label: string): void {
  if (!client || (client as unknown as Record<symbol, boolean>)[WRAPPED]) return;
  (client as unknown as Record<symbol, boolean>)[WRAPPED] = true;
  const m = apiMetrics(); m.redisClients.set(label, client);
  for (const ev of ["error", "reconnecting", "ready", "end", "close"] as const) client.on(ev, () => m.redis.events.inc({ client: label, event: ev }));
}

/** Records every response by its route TEMPLATE. Registered before the routes so it covers all of them. */
export function registerHttpMetrics(app: FastifyInstance): void {
  const m = apiMetrics();
  app.addHook("onResponse", async (request, reply) => {
    const route = (request.routeOptions?.url as string | undefined) ?? "unmatched";
    const status = reply.statusCode; const cls = `${Math.floor(status / 100)}xx`;
    m.http.requests.inc({ route, method: request.method, status_class: cls });
    const ms = typeof reply.elapsedTime === "number" ? reply.elapsedTime : 0;
    m.http.duration.observe({ route }, ms);
    if (status === 401 || status === 403) m.http.authFailures.inc({ route, status });
    if (status === 429) m.http.rateLimited.inc({ route });
  });
}
