import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { PlatformError, authorize, ownerScope, toErrorBody, type Permission, requireIntelligenceOperator } from "@twins/types";
import type { AuthService } from "@twins/auth";
import { bearerSessionToken } from "./authApi.js";
import { body, query, uuid } from "./userApi.js";
import type { TelegramConnectionService } from "./telegram/connectionService.js";
import type { FredService } from "./fred/fredService.js";

/**
 * Provider panels of the Integration Hub (Stage 10.5): Telegram webhook management and FRED catalogue/collection. Session-protected and owner-scoped like every private route (reads `integrations:read`, writes
 * `integrations:configure`); identity is the verified session. Credentials are NOT handled here (they use the control plane's write-only endpoint). The PUBLIC Telegram webhook is registered separately
 * (`registerTelegramWebhookRoute`) because it has no session: it is authenticated by the per-connection secret.
 */
export function registerProviderPanelRoutes(app: FastifyInstance, deps: { auth: AuthService; telegram: TelegramConnectionService; fred: FredService }): void {
  const { auth, telegram, fred } = deps;
  const send = (reply: FastifyReply, e: unknown): FastifyReply => { const { status, body: b } = toErrorBody(e); return reply.code(status).send(b); };
  const who = async (req: FastifyRequest, perm: Permission): Promise<string> => { const a = await auth.authenticate(bearerSessionToken(req.headers.authorization)); const userId = ownerScope(a.principal); authorize(a.principal, perm, userId); requireIntelligenceOperator(a.principal); return userId; }; // D25: administrators only
  type Req = FastifyRequest<{ Params: { id: string }; Querystring: Record<string, string>; Body: unknown }>;
  const get = (path: string, perm: Permission, h: (u: string, req: Req) => Promise<unknown>): void => { app.get<{ Params: { id: string }; Querystring: Record<string, string>; Body: unknown }>(path, async (req, reply) => { try { return reply.code(200).send(await h(await who(req, perm), req)); } catch (e) { return send(reply, e); } }); };
  const post = (path: string, perm: Permission, h: (u: string, req: Req, reply: FastifyReply) => Promise<unknown>): void => { app.post<{ Params: { id: string }; Querystring: Record<string, string>; Body: unknown }>(path, async (req, reply) => { try { return await h(await who(req, perm), req, reply); } catch (e) { return send(reply, e); } }); };

  get("/telegram-connections/:id/status", "integrations:read", async (u, req) => { const q = query(req, ["live"]); if (q["live"] !== undefined && q["live"] !== "0" && q["live"] !== "1") throw new PlatformError("VALIDATION", "invalid parameter", ["invalid: live"]); return telegram.status(u, uuid(req.params.id, "id"), { live: q["live"] === "1" }); });
  post("/telegram-connections/:id/webhook/register", "integrations:configure", async (u, req, reply) => { body(req as never, []); return reply.code(200).send(await telegram.register(u, uuid(req.params.id, "id"))); });
  post("/telegram-connections/:id/webhook/remove", "integrations:configure", async (u, req, reply) => { body(req as never, []); return reply.code(200).send(await telegram.remove(u, uuid(req.params.id, "id"))); });

  get("/fred-connections/:id/search", "integrations:read", async (u, req) => { const q = query(req, ["q", "limit"]); return fred.search(u, uuid(req.params.id, "id"), q["q"], q["limit"]); });
  get("/fred-connections/:id/series", "integrations:read", async (u, req) => { const q = query(req, ["series"]); return fred.series(u, uuid(req.params.id, "id"), q["series"]); });
  get("/fred-connections/:id/observations", "integrations:read", async (u, req) => { const q = query(req, ["series", "limit"]); return fred.history(u, uuid(req.params.id, "id"), q["series"], q["limit"]); });
  get("/fred-connections/:id/runs", "integrations:read", async (u, req) => { query(req, []); return { runs: await fred.runs(u, uuid(req.params.id, "id")) }; });
  get("/fred-connections/:id/errors", "integrations:read", async (u, req) => { query(req, []); return { errors: await fred.errors(u, uuid(req.params.id, "id")) }; });
  post("/fred-connections/:id/collect", "integrations:configure", async (u, req, reply) => { const b = body(req as never, ["idempotencyKey"], ["idempotencyKey"]); const r = await fred.collect(u, uuid(req.params.id, "id"), b["idempotencyKey"]); return reply.code(r.created ? 201 : 200).send({ run: r.run, created: r.created }); });
}

/** PUBLIC webhook (no session). The secret is verified FIRST (in onRequest, before the body is read); the handler repeats nothing it does not need. Replies are fixed small bodies. */
export function registerTelegramWebhookRoute(app: FastifyInstance, deps: { telegram: TelegramConnectionService }): void {
  app.post<{ Params: { ref: string }; Body: unknown }>("/webhooks/telegram/c/:ref", { bodyLimit: 1024 * 1024, onRequest: async (req, reply) => { if (!(await deps.telegram.verifyEarly(req.params.ref, req.headers))) return reply.code(403).send({ error: "Forbidden" }); return undefined; } }, async (req, reply) => {
    const r = await deps.telegram.handleWebhook(req.params.ref, req.headers, req.body);
    if (r.retryAfter) reply.header("Retry-After", String(r.retryAfter));
    return reply.code(r.status).send(r.body);
  });
}
