import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { PlatformError, authorize, ownerScope, toErrorBody, type Permission, requireIntelligenceOperator } from "@twins/types";
import type { AuthService } from "@twins/auth";
import { bearerSessionToken, requireAdmin, requireSession } from "./authApi.js";
import { body, query, uuid } from "./userApi.js";
import type { IntegrationService } from "./integrations/service.js";
import type { NewsSourceService } from "./news/sourceService.js";

/**
 * News & Research Source Manager routes (Stage 10.4). Reads use `integrations:read`; every write uses `integrations:configure` (a TRADER's private permissions). Identity is the verified session; no body or query names a user. Credentials are
 * NOT handled here: they go through the existing write-only credential endpoint of the Integration Control Plane. The two admin routes require an ADMIN session and are the ONLY way an approval is decided; an ADMIN can see a short
 * requester reference and the requested limits, never the requester's data.
 */
export function registerNewsSourceRoutes(app: FastifyInstance, deps: { auth: AuthService; service: NewsSourceService; integrations: IntegrationService }): void {
  const { auth, service } = deps;
  const send = (reply: FastifyReply, e: unknown): FastifyReply => { const { status, body: b } = toErrorBody(e); return reply.code(status).send(b); };
  const who = async (req: FastifyRequest, perm: Permission): Promise<string> => { const a = await auth.authenticate(bearerSessionToken(req.headers.authorization)); const userId = ownerScope(a.principal); authorize(a.principal, perm, userId); requireIntelligenceOperator(a.principal); return userId; }; // D25: administrators only
  type Req<P> = FastifyRequest<{ Params: P; Querystring: Record<string, string>; Body: unknown }>;
  const get = <P = Record<string, string>>(path: string, perm: Permission, h: (u: string, req: Req<P>) => Promise<unknown>): void => { app.get<{ Params: P; Querystring: Record<string, string>; Body: unknown }>(path, async (req, reply) => { try { return reply.code(200).send(await h(await who(req, perm), req)); } catch (e) { return send(reply, e); } }); };
  const post = <P = Record<string, string>>(path: string, perm: Permission, h: (u: string, req: Req<P>, reply: FastifyReply) => Promise<unknown>): void => { app.post<{ Params: P; Querystring: Record<string, string>; Body: unknown }>(path, async (req, reply) => { try { return await h(await who(req, perm), req, reply); } catch (e) { return send(reply, e); } }); };
  type Id = { id: string }; type RunId = { id: string; runId: string }; type ApprId = { id: string; approvalId: string };

  get("/news/sources", "integrations:read", async (u, req) => { query(req, []); const inst = await deps.integrations.list(u); return { sources: await service.sources(u, inst.map((i) => ({ id: i.id, providerId: i.providerId, name: i.name, summary: i.summary, provenance: i.provenance, config: i.config, dimensions: { config: i.dimensions.config, admin: i.dimensions.admin }, disconnected: i.disconnected }))), usage: await service.usage(u) }; });
  get<Id>("/news/connections/:id/runs", "integrations:read", async (u, req) => { query(req, []); return { runs: await service.runs(u, uuid(req.params.id, "id")) }; });
  get<Id>("/news/connections/:id/errors", "integrations:read", async (u, req) => { query(req, []); return { errors: await service.errors(u, uuid(req.params.id, "id")) }; });
  get<Id>("/news/connections/:id/approvals", "integrations:read", async (u, req) => { query(req, []); return { approvals: await service.approvals(u, uuid(req.params.id, "id")) }; });
  // 26 Nov 2026: ACTOR DISCOVERY (GET only; nothing runs). `q` is the search text; `actor` is an Apify Actor id.
  get<Id>("/news/connections/:id/actor-store", "integrations:configure", async (u, req) => { query(req, ["q"]); return await service.discoverActors(u, uuid(req.params.id, "id"), req.query["q"]); });
  get<Id>("/news/connections/:id/actor-store/detail", "integrations:configure", async (u, req) => { query(req, ["actor"]); return await service.actorDetail(u, uuid(req.params.id, "id"), req.query["actor"]); });
  // 0081: the reviewed terms text of one of the connection's website terms approvals, with its approval / revocation / audit references
  get<ApprId>("/news/connections/:id/approvals/:approvalId/evidence", "integrations:read", async (u, req) => { query(req, []); return await service.termsEvidence(u, uuid(req.params.approvalId, "approvalId"), { instanceId: uuid(req.params.id, "id") }); });

  post<Id>("/news/connections/:id/collect", "integrations:configure", async (u, req, reply) => { const b = body(req as never, ["idempotencyKey", "apifyActor"], ["idempotencyKey"]); const r = await service.collect(u, uuid(req.params.id, "id"), { idempotencyKey: b["idempotencyKey"], actorId: b["apifyActor"] }); return reply.code(r.created ? 201 : 200).send({ run: r.run, created: r.created }); });
  post<RunId>("/news/connections/:id/runs/:runId/refresh", "integrations:configure", async (u, req, reply) => { body(req as never, []); return reply.code(200).send({ run: await service.refresh(u, uuid(req.params.id, "id"), uuid(req.params.runId, "runId")) }); });
  post<Id>("/news/connections/:id/licence-request", "integrations:configure", async (u, req, reply) => { const b = body(req as never, ["termsUrl", "dates"], []); const r = await service.requestLicence(u, uuid(req.params.id, "id"), { termsUrl: b["termsUrl"], dates: b["dates"] }); return reply.code(r.created ? 201 : 200).send({ approval: r.approval, created: r.created }); });
  post<Id>("/news/connections/:id/actor-request", "integrations:configure", async (u, req, reply) => {
    const b = body(req as never, ["apifyActor", "input", "outputMap", "maxItems", "maxCostUsd", "timeoutSecs"], ["apifyActor", "input", "outputMap", "maxItems", "maxCostUsd", "timeoutSecs"]);
    const r = await service.requestActor(u, uuid(req.params.id, "id"), { actorId: b["apifyActor"], input: b["input"], outputMap: b["outputMap"], maxItems: b["maxItems"], maxCostUsd: b["maxCostUsd"], timeoutSecs: b["timeoutSecs"] });
    return reply.code(r.created ? 201 : 200).send({ approval: r.approval, created: r.created });
  });
  post<ApprId>("/news/connections/:id/approvals/:approvalId/revoke", "integrations:configure", async (u, req, reply) => { const b = body(req as never, ["reason"]); return reply.code(200).send({ approval: await service.revokeApprovalFor(u, uuid(req.params.approvalId, "approvalId"), uuid(req.params.id, "id"), b["reason"]) }); });

  // ADMIN: the only place an approval is decided.
  app.get("/admin/news-approvals", async (req, reply) => { try { query(req, []); const a = await requireSession(auth, req); const p = requireAdmin(a); if (p.kind !== "user") throw new PlatformError("FORBIDDEN", "not permitted"); return reply.code(200).send({ approvals: await service.pendingForAdmin(p.userId) }); } catch (e) { return send(reply, e); } });
  app.post<{ Params: { approvalId: string }; Body: unknown }>("/admin/news-approvals/:approvalId/decide", async (req, reply) => {
    try {
      const p = requireAdmin(await requireSession(auth, req)); if (p.kind !== "user") throw new PlatformError("FORBIDDEN", "not permitted");
      // 0081: approving a website's terms also carries what was reviewed (termsText, termsVersion, reviewedAt); other approvals ignore them
      const b = body(req as never, ["decision", "note", "termsText", "termsVersion", "reviewedAt"], ["decision"]); if (b["decision"] !== "APPROVED" && b["decision"] !== "REJECTED") throw new PlatformError("VALIDATION", "decision must be APPROVED or REJECTED");
      return reply.code(200).send({ approval: await service.decide(p.userId, uuid(req.params.approvalId, "approvalId"), b["decision"], b["note"], { termsText: b["termsText"], termsVersion: b["termsVersion"], reviewedAt: b["reviewedAt"] }) });
    } catch (e) { return send(reply, e); }
  });
  app.get<{ Params: { approvalId: string } }>("/admin/web-terms/:approvalId/evidence", async (req, reply) => {
    try { query(req, []); const p = requireAdmin(await requireSession(auth, req)); if (p.kind !== "user") throw new PlatformError("FORBIDDEN", "not permitted"); return reply.code(200).send(await service.termsEvidence(p.userId, uuid(req.params.approvalId, "approvalId"), { admin: true })); }
    catch (e) { return send(reply, e); }
  });
}
