import { createHash } from "node:crypto";

/**
 * Distributed rate limiting (R1-C, audit SEC-04). One small contract with two implementations:
 *  - LocalRateLimiter: a fixed-window counter in this process (tests, development, and the FALLBACK of the Redis limiter);
 *  - RedisRateLimiter: the same fixed window held in Redis, so every API process shares one count. The increment and the expiry are ONE atomic Lua script (no check-then-set race). Every call is bounded
 *    in time; when Redis is slow, down or returns nonsense the limiter never answers "allowed" on its own authority: the POLICY decides between failing CLOSED (the request is refused as unavailable)
 *    and LOCAL enforcement of the same limit in this process. Rate limiting is therefore never silently off.
 * Keys are `twins:rl:v1:<policy>:<sha256(subject) prefix>`: no e-mail address, user id, webhook reference or token ever appears in Redis.
 * A fixed window can admit up to twice the limit across a window boundary; the limits in policies.ts are sized with that in mind.
 */
export type FailureMode = "closed" | "local";
export interface RatePolicy { id: string; max: number; windowSeconds: number; onUnavailable: FailureMode }
export type Decision =
  | { outcome: "allowed"; remaining: number; source: "redis" | "local" }
  | { outcome: "limited"; retryAfterSeconds: number; source: "redis" | "local" }
  | { outcome: "unavailable" }; // fail-closed policy and the shared store could not answer
export interface RateLimiter { consume(policy: RatePolicy, subject: string): Promise<Decision>; close?(): Promise<void> }

const keyOf = (policy: RatePolicy, subject: string): string => `twins:rl:v1:${policy.id}:${createHash("sha256").update(subject).digest("hex").slice(0, 32)}`;

export class LocalRateLimiter implements RateLimiter {
  private readonly hits = new Map<string, { n: number; resetAt: number }>(); private lastSweep = 0;
  constructor(private readonly now: () => number = Date.now, private readonly maxKeys = 50_000) {}
  async consume(policy: RatePolicy, subject: string): Promise<Decision> { return this.consumeSync(policy, subject); }
  consumeSync(policy: RatePolicy, subject: string): Decision {
    const t = this.now(), k = keyOf(policy, subject); this.sweep(t);
    let e = this.hits.get(k); if (!e || e.resetAt <= t) { e = { n: 0, resetAt: t + policy.windowSeconds * 1000 }; this.hits.set(k, e); }
    e.n++;
    return e.n > policy.max ? { outcome: "limited", retryAfterSeconds: Math.max(1, Math.ceil((e.resetAt - t) / 1000)), source: "local" } : { outcome: "allowed", remaining: policy.max - e.n, source: "local" };
  }
  /** Bounded memory: expired windows are dropped; if the map is still over its cap the oldest windows go first (an attacker cannot grow it without limit). */
  private sweep(t: number): void {
    if (t - this.lastSweep < 5_000 && this.hits.size < this.maxKeys) return; this.lastSweep = t;
    for (const [k, e] of this.hits) if (e.resetAt <= t) this.hits.delete(k);
    if (this.hits.size >= this.maxKeys) { const drop = this.hits.size - Math.floor(this.maxKeys * 0.9); let i = 0; for (const k of this.hits.keys()) { if (i++ >= drop) break; this.hits.delete(k); } }
  }
}

/** The one Redis command the limiter needs (ioredis `eval` has this shape); injected so tests can use a fake or a real client. */
export interface RedisEval { eval(script: string, numKeys: number, ...args: Array<string | number>): Promise<unknown> }
export const RATE_LIMIT_SCRIPT = `
local c = redis.call('INCR', KEYS[1])
if c == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
local t = redis.call('PTTL', KEYS[1])
if t < 0 then redis.call('PEXPIRE', KEYS[1], ARGV[1]); t = tonumber(ARGV[1]) end
return {c, t}`;
export interface RedisLimiterOptions { timeoutMs?: number; breakerMs?: number; now?: () => number; onDegraded?: (code: string) => void; fallback?: LocalRateLimiter }

export class RedisRateLimiter implements RateLimiter {
  private readonly timeoutMs: number; private readonly breakerMs: number; private readonly now: () => number; private readonly fallback: LocalRateLimiter;
  private openUntil = 0;
  constructor(private readonly redis: RedisEval, private readonly o: RedisLimiterOptions = {}) {
    this.timeoutMs = o.timeoutMs ?? 150; this.breakerMs = o.breakerMs ?? 2_000; this.now = o.now ?? Date.now; this.fallback = o.fallback ?? new LocalRateLimiter(this.now);
  }
  /** Whether the shared store is currently being skipped after a failure (diagnostics only). */
  get degraded(): boolean { return this.now() < this.openUntil; }
  async consume(policy: RatePolicy, subject: string): Promise<Decision> {
    if (this.now() >= this.openUntil) {
      try {
        const r = await this.bounded(this.redis.eval(RATE_LIMIT_SCRIPT, 1, keyOf(policy, subject), policy.windowSeconds * 1000));
        const count = Array.isArray(r) ? Number(r[0]) : NaN, ttl = Array.isArray(r) ? Number(r[1]) : NaN;
        if (!Number.isInteger(count) || count < 1 || !Number.isFinite(ttl)) throw new Error("malformed reply");
        return count > policy.max ? { outcome: "limited", retryAfterSeconds: Math.max(1, Math.ceil(Math.max(ttl, 0) / 1000)), source: "redis" } : { outcome: "allowed", remaining: policy.max - count, source: "redis" };
      } catch (e) {
        // skip the shared store briefly so an outage does not add the timeout to every request; the next call after the pause tries again (automatic recovery)
        this.openUntil = this.now() + this.breakerMs;
        this.o.onDegraded?.(e instanceof Error && e.message === "rate limit store timeout" ? "TIMEOUT" : "UNAVAILABLE");
      }
    }
    return policy.onUnavailable === "closed" ? { outcome: "unavailable" } : this.fallback.consumeSync(policy, subject);
  }
  private bounded<T>(p: Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("rate limit store timeout")), this.timeoutMs); timer.unref?.();
      p.then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e instanceof Error ? e : new Error("rate limit store error")); });
    });
  }
}
