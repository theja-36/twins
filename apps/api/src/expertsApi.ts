import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { PlatformError, authorize, ownerScope, toErrorBody, type Permission, requireIntelligenceOperator } from "@twins/types";
import type { AuthService } from "@twins/auth";
import { bearerSessionToken, requireAdmin, requireSession } from "./authApi.js";
import { body, query } from "./userApi.js";
import type { ExpertService } from "./experts/service.js";

/**
 * Integration Expert routes (Stage 10.7). Trader routes are private and owner-scoped; an ADMIN gets 404. Diagnosing spends AI budget, so it needs `integrations:configure`; reading needs `integrations:read`.
 * There is no route through which an expert changes anything: experts only read (typed tools) and write their own diagnosis record. The two admin routes switch a specialist on/off and read aggregate usage.
 */
export function registerExpertRoutes(app: FastifyInstance, deps: { auth: AuthService; experts: ExpertService }): void {
  const { auth, experts } = deps;
  const send = (reply: FastifyReply, e: unknown): FastifyReply => { const { status, body: b } = toErrorBody(e); return reply.code(status).send(b); };
  const who = async (req: FastifyRequest, perm: Permission): Promise<string> => { const a = await auth.authenticate(bearerSessionToken(req.headers.authorization)); const userId = ownerScope(a.principal); authorize(a.principal, perm, userId); requireIntelligenceOperator(a.principal); return userId; }; // D25: administrators only
  type Req = FastifyRequest<{ Querystring: Record<string, string>; Body: unknown }>;
  const get = (path: string, perm: Permission, h: (u: string, req: Req) => Promise<unknown>): void => { app.get<{ Querystring: Record<string, string>; Body: unknown }>(path, async (req, reply) => { try { return reply.code(200).send(await h(await who(req, perm), req)); } catch (e) { return send(reply, e); } }); };
  const post = (path: string, perm: Permission, h: (u: string, req: Req, reply: FastifyReply) => Promise<unknown>): void => { app.post<{ Querystring: Record<string, string>; Body: unknown }>(path, async (req, reply) => { try { return await h(await who(req, perm), req, reply); } catch (e) { return send(reply, e); } }); };

  get("/experts", "integrations:read", async (u, req) => { query(req, []); return experts.catalogue(u); });
  get("/experts/context", "integrations:read", async (u, req) => { const q = query(req, ["agent", "connection"]); return experts.preview(u, q["agent"], q["connection"]); });
  get("/experts/diagnoses", "integrations:read", async (u, req) => { query(req, []); return { diagnoses: await experts.history(u) }; });
  post("/experts/diagnose", "integrations:configure", async (u, req, reply) => { const b = body(req as never, ["agentId", "question", "idempotencyKey", "connectionId"], ["agentId", "question", "idempotencyKey"]); const r = await experts.diagnose(u, { agentId: b["agentId"], question: b["question"], idempotencyKey: b["idempotencyKey"], connectionId: b["connectionId"] }); return reply.code(r.created ? 201 : 200).send(r); });

  const admin = (method: "get" | "post", path: string, h: (a: string, req: Req, reply: FastifyReply) => Promise<unknown>): void => { app[method]<{ Querystring: Record<string, string>; Body: unknown }>(path, async (req, reply) => { try { const p = requireAdmin(await requireSession(auth, req)); if (p.kind !== "user") throw new PlatformError("FORBIDDEN", "not permitted"); return await h(p.userId, req, reply); } catch (e) { return send(reply, e); } }); };
  admin("get", "/admin/experts", async (a, req, reply) => { query(req, []); return reply.code(200).send(await experts.adminCatalogue(a)); });
  admin("post", "/admin/experts/settings", async (a, req, reply) => { const b = body(req as never, ["agentId", "enabled", "note"], ["agentId", "enabled"]); return reply.code(200).send({ agent: await experts.setEnabled(a, b["agentId"], b["enabled"], b["note"]) }); });
}
