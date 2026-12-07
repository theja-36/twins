import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { PlatformError, authorize, ownerScope, toErrorBody, type Permission, requireIntelligenceOperator } from "@twins/types";
import type { AuthService } from "@twins/auth";
import { bearerSessionToken, requireAdmin, requireSession } from "./authApi.js";
import { body, query } from "./userApi.js";
import type { MarketplaceService } from "./marketplace/service.js";

/**
 * Open-source marketplace routes (Stage 10.8). Trader routes are private and owner-scoped (an ADMIN gets 404). Reading needs `integrations:read`; every change needs `integrations:configure`.
 * No route accepts a command, package name, path, URL, image, digest or permission grant: requests name catalogue ids/versions, the caller's own installation id, a declared operation and typed numbers.
 * The API only writes job rows; the separate marketplace runner performs them. The two admin routes review the catalogue and decide approvals of exact artifacts.
 */
export function registerMarketplaceRoutes(app: FastifyInstance, deps: { auth: AuthService; marketplace: MarketplaceService }): void {
  const { auth, marketplace } = deps;
  const send = (reply: FastifyReply, e: unknown): FastifyReply => { const { status, body: b } = toErrorBody(e); return reply.code(status).send(b); };
  const who = async (req: FastifyRequest, perm: Permission): Promise<string> => { const a = await auth.authenticate(bearerSessionToken(req.headers.authorization)); const userId = ownerScope(a.principal); authorize(a.principal, perm, userId); requireIntelligenceOperator(a.principal); return userId; }; // D25: administrators only
  type Req = FastifyRequest<{ Querystring: Record<string, string>; Params: Record<string, string>; Body: unknown }>;
  const route = (method: "get" | "post", path: string, perm: Permission, h: (u: string, req: Req, reply: FastifyReply) => Promise<unknown>): void => {
    app[method]<{ Querystring: Record<string, string>; Params: Record<string, string>; Body: unknown }>(path, async (req, reply) => { try { return await h(await who(req, perm), req, reply); } catch (e) { return send(reply, e); } });
  };
  const get = (path: string, perm: Permission, h: (u: string, req: Req, reply: FastifyReply) => Promise<unknown>): void => route("get", path, perm, h);
  const post = (path: string, perm: Permission, h: (u: string, req: Req, reply: FastifyReply) => Promise<unknown>): void => route("post", path, perm, h);
  get("/marketplace/modules", "integrations:read", async (u, req, reply) => { query(req, []); return reply.code(200).send(await marketplace.catalogue(u)); });
  get("/marketplace/installations/:id", "integrations:read", async (u, req, reply) => { query(req, []); return reply.code(200).send(await marketplace.detail(u, req.params["id"])); });
  get("/marketplace/jobs/:id", "integrations:read", async (u, req, reply) => { query(req, []); return reply.code(200).send(await marketplace.getJob(u, req.params["id"])); });
  post("/marketplace/installations", "integrations:configure", async (u, req, reply) => { const b = body(req as never, ["moduleId", "version", "idempotencyKey"], ["moduleId", "version", "idempotencyKey"]); const r = await marketplace.install(u, { moduleId: b["moduleId"], version: b["version"], idempotencyKey: b["idempotencyKey"] }); return reply.code(r.created ? 202 : 200).send(r); });
  post("/marketplace/installations/:id/state", "integrations:configure", async (u, req, reply) => { const b = body(req as never, ["enabled"], ["enabled"]); return reply.code(200).send(await marketplace.setEnabled(u, req.params["id"], b["enabled"])); });
  post("/marketplace/jobs/:id/cancel", "integrations:configure", async (u, req, reply) => { body(req as never, [], []); return reply.code(200).send(await marketplace.cancel(u, req.params["id"])); });
  post("/marketplace/installations/:id/jobs", "integrations:configure", async (u, req, reply) => { const b = body(req as never, ["kind", "idempotencyKey", "version", "operation", "input"], ["kind", "idempotencyKey"]); const r = await marketplace.job(u, req.params["id"], { kind: b["kind"], idempotencyKey: b["idempotencyKey"], version: b["version"], operation: b["operation"], input: b["input"] }); return reply.code(r.created ? 202 : 200).send(r); });

  const admin = (method: "get" | "post", path: string, h: (a: string, req: Req, reply: FastifyReply) => Promise<unknown>): void => { app[method]<{ Querystring: Record<string, string>; Params: Record<string, string>; Body: unknown }>(path, async (req, reply) => { try { const p = requireAdmin(await requireSession(auth, req)); if (p.kind !== "user") throw new PlatformError("FORBIDDEN", "not permitted"); return await h(p.userId, req, reply); } catch (e) { return send(reply, e); } }); };
  admin("get", "/admin/marketplace", async (a, req, reply) => { query(req, []); return reply.code(200).send(await marketplace.adminView(a)); });
  admin("post", "/admin/marketplace/decisions", async (a, req, reply) => { const b = body(req as never, ["moduleId", "version", "decision", "note"], ["moduleId", "version", "decision"]); return reply.code(200).send(await marketplace.decide(a, { moduleId: b["moduleId"], version: b["version"], decision: b["decision"], note: b["note"] })); });
}
