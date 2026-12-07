import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Decision, RateLimiter, RatePolicy } from "./limiter.js";
import { anonymousRules, userRule, type RouteRule } from "./policies.js";

/**
 * The API-wide rate-limit gate (R1-C). Runs as a preHandler (after authentication material and the body are available, before any handler work).
 *  - Identity comes ONLY from the presented session token, resolved by the server (`resolveUser`); nothing in the body, query or headers can name a user or move a request into another user's quota.
 *    A request without a valid session is not counted against anyone (the handler answers 401 as before): unauthenticated floods are the BFF's / reverse proxy's per-address limit.
 *  - It never replaces a permission check: an allowed request continues into the unchanged handler, which authenticates and authorises exactly as before.
 *  - Limited -> 429 with Retry-After; shared store unavailable on a fail-closed policy -> 503. Both bodies are fixed and name no key, policy internals or subject.
 */
export interface RateLimitHookDeps {
  limiter: RateLimiter;
  /** Resolves a bearer session token to its user id, or null. Must be the same authentication the handlers use. */
  resolveUser: (token: string) => Promise<string | null>;
  log?: (event: string, fields: Record<string, string | number | boolean>) => void;
  now?: () => number;
}
const SESSION = /^Bearer (tws_[A-Za-z0-9_-]{20,128})$/;
const LIMITED = { error: "RATE_LIMITED", message: "too many requests, try again shortly", reasons: ["rate_limited"] };
const UNAVAILABLE = { error: "DEPENDENCY_UNAVAILABLE", message: "service temporarily unavailable", reasons: ["rate_limit_unavailable"] };

export function registerRateLimitHook(app: FastifyInstance, d: RateLimitHookDeps): void {
  const now = d.now ?? Date.now;
  // token-hash -> user id, for KEYING only (30 s, bounded). The handler still authenticates every request in full; a session revoked within the window is refused there as before.
  const seen = new Map<string, { userId: string; until: number }>();
  const userOf = async (token: string): Promise<string | null> => {
    const h = createHash("sha256").update(token).digest("hex"), t = now(), c = seen.get(h);
    if (c && c.until > t) return c.userId;
    const userId = await d.resolveUser(token).catch(() => null);
    if (userId) { if (seen.size >= 5_000) seen.clear(); seen.set(h, { userId, until: t + 30_000 }); } else seen.delete(h);
    return userId;
  };
  const refuse = (reply: FastifyReply, policy: RatePolicy, dec: Decision): FastifyReply => {
    if (dec.outcome === "limited") { d.log?.("api.rate_limited", { policy: policy.id, source: dec.source }); return reply.code(429).header("retry-after", String(dec.retryAfterSeconds)).send(LIMITED); }
    d.log?.("api.rate_limit_unavailable", { policy: policy.id }); return reply.code(503).header("retry-after", "5").send(UNAVAILABLE);
  };
  const subjectOf = (rule: RouteRule, request: FastifyRequest): string | null => {
    if (rule.subject === "global") return "*";
    if (rule.subject === "webhook-ref") { const ref = (request.params as Record<string, unknown> | undefined)?.["ref"]; return typeof ref === "string" && /^[0-9a-f]{32}$/.test(ref) ? ref : "invalid"; } // every malformed reference shares ONE bucket
    if (rule.subject === "path-id") { const id = (request.params as Record<string, unknown> | undefined)?.["id"]; return typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id) ? id.toLowerCase() : "invalid"; } // every malformed id shares ONE bucket
    if (rule.subject === "trader-id" || rule.subject === "admin-id") { const v = (request.body as Record<string, unknown> | null | undefined)?.[rule.subject === "trader-id" ? "traderId" : "adminId"]; return typeof v === "string" && v.length <= 32 ? v.replace(/[\s-]/g, "").toUpperCase() : "invalid"; } // every malformed value shares ONE bucket
    if (rule.subject === "login-email") { const e = (request.body as Record<string, unknown> | null | undefined)?.["email"]; return typeof e === "string" && e.length <= 320 ? e.trim().toLowerCase() : "invalid"; }
    return null;
  };

  app.addHook("preHandler", async (request, reply) => {
    const method = request.method, routeUrl = request.routeOptions?.url;
    if (!routeUrl || method === "OPTIONS") return; // unknown route: Fastify answers 404 itself
    const anon = anonymousRules(method, routeUrl);
    if (anon) {
      for (const rule of anon) { const subject = subjectOf(rule, request); if (subject === null) continue; const dec = await d.limiter.consume(rule.policy, subject); if (dec.outcome !== "allowed") return refuse(reply, rule.policy, dec); }
      return;
    }
    const m = SESSION.exec(request.headers.authorization ?? ""); if (!m) return; // service-key and unauthenticated requests: not a user quota (see the header)
    const userId = await userOf(m[1] as string); if (!userId) return;
    const rule = userRule(method, routeUrl), dec = await d.limiter.consume(rule.policy, userId);
    if (dec.outcome !== "allowed") return refuse(reply, rule.policy, dec);
  });
}
