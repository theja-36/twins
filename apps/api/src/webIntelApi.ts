import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { authorize, ownerScope, requireIntelligenceOperator, toErrorBody, type Permission } from "@twins/types";
import type { AuthService } from "@twins/auth";
import { bearerSessionToken, requireAdmin, requireSession } from "./authApi.js";
import { PlatformError } from "@twins/types";
import type { NewsSourceService } from "./news/sourceService.js";
import { body, query, uuid } from "./userApi.js";
import type { WebIntelService } from "./web/webIntelService.js";

/**
 * Web Intelligence routes (Integration Hub → Advanced → Web intelligence). ADMINISTRATORS only (D25, `requireIntelligenceOperator`; anyone else gets NOT_FOUND). Reads use `integrations:read`, writes
 * `integrations:configure`. Identity is the verified session; no body or query names a user; every id in a path is a UUID; ids that belong to someone else are NOT_FOUND. A website connection itself is created,
 * configured, tested, enabled and disconnected through the existing Integration Control Plane routes; its licence (website terms) approval through the existing news-approval routes.
 */
export function registerWebIntelRoutes(app: FastifyInstance, deps: { auth: AuthService; service: WebIntelService; news?: NewsSourceService }): void {
  const { auth, service } = deps;
  const send = (reply: FastifyReply, e: unknown): FastifyReply => { const { status, body: b } = toErrorBody(e); return reply.code(status).send(b); };
  const who = async (req: FastifyRequest, perm: Permission): Promise<string> => { const a = await auth.authenticate(bearerSessionToken(req.headers.authorization)); const userId = ownerScope(a.principal); authorize(a.principal, perm, userId); requireIntelligenceOperator(a.principal); return userId; };
  type Req<P> = FastifyRequest<{ Params: P; Querystring: Record<string, string>; Body: unknown }>;
  const get = <P>(path: string, perm: Permission, h: (u: string, req: Req<P>) => Promise<unknown>): void => { app.get<{ Params: P; Querystring: Record<string, string>; Body: unknown }>(path, async (req, reply) => { try { query(req, []); return reply.code(200).send(await h(await who(req, perm), req)); } catch (e) { return send(reply, e); } }); };
  const post = <P>(path: string, perm: Permission, fields: readonly string[], required: readonly string[], h: (u: string, req: Req<P>, b: Record<string, unknown>) => Promise<{ status?: number; body: unknown }>): void => {
    app.post<{ Params: P; Querystring: Record<string, string>; Body: unknown }>(path, async (req, reply) => { try { query(req, []); const u = await who(req, perm); const r = await h(u, req, body(req as never, fields, required)); return reply.code(r.status ?? 200).send(r.body); } catch (e) { return send(reply, e); } });
  };
  type Id = { id: string }; type Ver = { id: string; versionId: string };

  get("/web/sources", "integrations:read", async (u) => service.list(u));
  get<Id>("/web/sources/:id", "integrations:read", async (u, req) => service.detail(u, uuid(req.params.id, "id")));
  get<Id>("/web/sources/:id/versions", "integrations:read", async (u, req) => service.versions(u, uuid(req.params.id, "id")));
  get<Id>("/web/sources/:id/jobs", "integrations:read", async (u, req) => service.jobs(u, uuid(req.params.id, "id")));
  get<Id>("/web/jobs/:id", "integrations:read", async (u, req) => service.job(u, uuid(req.params.id, "id")));
  get("/web/queue", "integrations:read", async (u) => service.queue(u));

  post<Id>("/web/sources/:id/preview", "integrations:configure", ["rules", "versionId"], [], async (u, req, b) => ({ body: await service.preview(u, uuid(req.params.id, "id"), { rules: b["rules"], versionId: b["versionId"] }) }));
  post<Id>("/web/sources/:id/versions", "integrations:configure", ["rules", "note", "basedOnVersion"], ["rules"], async (u, req, b) => ({ body: await service.propose(u, uuid(req.params.id, "id"), { rules: b["rules"], note: b["note"], basedOnVersion: b["basedOnVersion"] }) }));
  post<Ver>("/web/sources/:id/versions/:versionId/decide", "integrations:configure", ["decision", "note"], ["decision"], async (u, req, b) => ({ body: await service.decide(u, uuid(req.params.id, "id"), uuid(req.params.versionId, "versionId"), b["decision"], b["note"]) }));
  post<Id>("/web/sources/:id/crawl", "integrations:configure", ["idempotencyKey"], ["idempotencyKey"], async (u, req, b) => { const r = await service.crawlNow(u, uuid(req.params.id, "id"), b["idempotencyKey"]); return { status: r.created ? 201 : 200, body: r }; });
  post<Id>("/web/sources/:id/resume", "integrations:configure", ["note"], ["note"], async (u, req, b) => ({ body: await service.resume(u, uuid(req.params.id, "id"), b["note"]) }));
  post<Id>("/web/jobs/:id/retry", "integrations:configure", [], [], async (u, req) => ({ body: await service.retry(u, uuid(req.params.id, "id")) }));
  post<Id>("/web/jobs/:id/cancel", "integrations:configure", [], [], async (u, req) => ({ body: await service.cancel(u, uuid(req.params.id, "id")) }));
  post<Id>("/web/jobs/:id/replay", "integrations:configure", ["idempotencyKey"], ["idempotencyKey"], async (u, req, b) => { const r = await service.replay(u, uuid(req.params.id, "id"), b["idempotencyKey"]); return { status: r.created ? 201 : 200, body: r }; });

  // ---------- 0080 website governance: ADMINISTRATOR session routes (any active administrator reads and decides; only the platform owner changes the policy, which the database enforces too) ----------
  const admin = async (req: FastifyRequest): Promise<string> => { const p = requireAdmin(await requireSession(auth, req)); if (p.kind !== "user") throw new PlatformError("FORBIDDEN", "not permitted"); return p.userId; };
  app.get("/admin/web-governance", async (req, reply) => { try { query(req, []); return reply.code(200).send(await service.governance(await admin(req))); } catch (e) { return send(reply, e); } });
  app.post<{ Body: unknown }>("/admin/web-governance", async (req, reply) => { try { query(req, []); const u = await admin(req); const b = body(req as never, ["requireSecondAdmin", "reason"], ["requireSecondAdmin", "reason"]); return reply.code(200).send(await service.setGovernance(u, b["requireSecondAdmin"], b["reason"])); } catch (e) { return send(reply, e); } });
  app.get("/admin/web-rules", async (req, reply) => { try { query(req, []); return reply.code(200).send(await service.adminRules(await admin(req))); } catch (e) { return send(reply, e); } });
  app.post<{ Params: { versionId: string }; Body: unknown }>("/admin/web-rules/:versionId/decide", async (req, reply) => { try { query(req, []); const u = await admin(req); const b = body(req as never, ["decision", "note"], ["decision"]); return reply.code(200).send(await service.adminDecideRules(u, uuid(req.params.versionId, "versionId"), b["decision"], b["note"])); } catch (e) { return send(reply, e); } });
  app.get("/admin/web-terms/history", async (req, reply) => { try { query(req, []); const u = await admin(req); if (!deps.news) throw new PlatformError("NOT_FOUND", "not found"); return reply.code(200).send({ approvals: await deps.news.webTermsHistory(u) }); } catch (e) { return send(reply, e); } });
}
