import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { PlatformError, authorize, ownerScope, toErrorBody, type Permission, requireIntelligenceOperator } from "@twins/types";
import type { AuthService } from "@twins/auth";
import { bearerSessionToken, requireAdmin, requireSession } from "./authApi.js";
import { body, query, uuid } from "./userApi.js";
import type { AiService } from "./ai/aiService.js";
import type { AgentService } from "./ai/agents.js";
import { AI_TASKS } from "./ai/tasks.js";

/**
 * AI governance routes (Stage 10.6). Trader routes are private (`integrations:read` / `integrations:configure`) and owner-scoped; an ADMIN gets 404 on them. Administrator routes require an ADMIN session and are the
 * ONLY way to approve or disable a model, record a verified price or change task routing. No route accepts or returns a credential (keys use the control plane's write-only endpoint), and no route has any effect on
 * orders, risk limits, sizing, approvals or circuit breakers.
 */
export function registerAiRoutes(app: FastifyInstance, deps: { auth: AuthService; ai: AiService; agents?: AgentService }): void {
  const { auth, ai } = deps;
  const send = (reply: FastifyReply, e: unknown): FastifyReply => { const { status, body: b } = toErrorBody(e); return reply.code(status).send(b); };
  const who = async (req: FastifyRequest, perm: Permission): Promise<string> => { const a = await auth.authenticate(bearerSessionToken(req.headers.authorization)); const userId = ownerScope(a.principal); authorize(a.principal, perm, userId); requireIntelligenceOperator(a.principal); return userId; }; // D25: administrators only
  type Req = FastifyRequest<{ Params: { id: string }; Querystring: Record<string, string>; Body: unknown }>;
  const get = (path: string, perm: Permission, h: (u: string, req: Req) => Promise<unknown>): void => { app.get<{ Params: { id: string }; Querystring: Record<string, string>; Body: unknown }>(path, async (req, reply) => { try { return reply.code(200).send(await h(await who(req, perm), req)); } catch (e) { return send(reply, e); } }); };
  const post = (path: string, perm: Permission, h: (u: string, req: Req, reply: FastifyReply) => Promise<unknown>): void => { app.post<{ Params: { id: string }; Querystring: Record<string, string>; Body: unknown }>(path, async (req, reply) => { try { return await h(await who(req, perm), req, reply); } catch (e) { return send(reply, e); } }); };
  const admin = (method: "get" | "post", path: string, h: (adminId: string, req: Req, reply: FastifyReply) => Promise<unknown>): void => {
    app[method]<{ Params: { id: string }; Querystring: Record<string, string>; Body: unknown }>(path, async (req, reply) => { try { const p = requireAdmin(await requireSession(auth, req)); if (p.kind !== "user") throw new PlatformError("FORBIDDEN", "not permitted"); return await h(p.userId, req, reply); } catch (e) { return send(reply, e); } });
  };

  get("/ai/models", "integrations:read", async (u, req) => { query(req, []); return { models: await ai.models(u), tasks: AI_TASKS }; });
  get("/ai/routes", "integrations:read", async (u, req) => { query(req, []); return { routes: await ai.routes(u) }; });
  get("/ai/usage", "integrations:read", async (u, req) => { query(req, []); return ai.usage(u); });
  get("/ai/runs", "integrations:read", async (u, req) => { query(req, []); return { runs: await ai.runs(u) }; });
  post("/ai/connections/:id/catalogue/refresh", "integrations:configure", async (u, req, reply) => { body(req as never, []); return reply.code(200).send(await ai.refreshCatalogue(u, uuid(req.params.id, "id"))); });
  post("/ai/run", "integrations:configure", async (u, req, reply) => {
    const b = body(req as never, ["task", "idempotencyKey", "input", "evidence", "model"], ["task", "idempotencyKey", "input"]);
    const r = await ai.run(u, b["task"], { idempotencyKey: b["idempotencyKey"], input: b["input"], evidence: b["evidence"], model: b["model"] }); return reply.code(r.created ? 201 : 200).send({ run: r.run, created: r.created, escalation: r.escalation ?? null });
  });

  admin("get", "/admin/ai/models", async (a, req, reply) => { query(req, []); return reply.code(200).send({ models: await ai.models(a), tasks: AI_TASKS }); });
  admin("get", "/admin/ai/routes", async (a, req, reply) => { query(req, []); return reply.code(200).send({ routes: await ai.routes(a) }); });
  admin("get", "/admin/ai/usage", async (a, req, reply) => { query(req, []); const u = await ai.usage(a); return reply.code(200).send({ limits: u.limits, budget: { platformDayUsd: u.budget["platformDayUsd"], platformMonthUsd: u.budget["platformMonthUsd"], platformActualMonthUsd: u.budget["platformActualMonthUsd"], platformEstimatedMonthUsd: u.budget["platformEstimatedMonthUsd"], platformUncertainMonthUsd: u.budget["platformUncertainMonthUsd"], platformReservedMonthUsd: u.budget["platformReservedMonthUsd"] }, platform: u.platform, note: u.note }); });
  admin("post", "/admin/ai/models/approval", async (a, req, reply) => { const b = body(req as never, ["provider", "model", "approval", "note"], ["provider", "model", "approval"]); return reply.code(200).send({ model: await ai.setApproval(a, b["provider"], b["model"], b["approval"], b["note"]) }); });
  admin("post", "/admin/ai/models/price", async (a, req, reply) => { const b = body(req as never, ["provider", "model", "inputPerMTok", "outputPerMTok", "reference", "clear"], ["provider", "model"]); return reply.code(200).send({ model: await ai.setPrice(a, b["provider"], b["model"], b["inputPerMTok"], b["outputPerMTok"], b["reference"], b["clear"]) }); });
  // ---- D49: THE OpenRouter gateway, budget policy, model registry, routing recommendations, analytics, monitoring and the TWINS agents (administrators; changes need the platform owner) ----
  admin("get", "/admin/ai/overview", async (a, req, reply) => { query(req, []); return reply.code(200).send(await ai.overview(a)); });
  admin("get", "/admin/ai/policy", async (a, req, reply) => { query(req, []); return reply.code(200).send({ policy: await ai.policy(a) }); });
  admin("post", "/admin/ai/policy", async (a, req, reply) => { const b = body(req as never, ["version", "monthlyTotalUsd", "warnPct", "criticalPct", "hardLimitPct", "weeklyTargetUsd", "dailyTargetUsd", "defaultRequestUsd", "complexRequestUsd", "maxInputTokens", "maxOutputTokens", "maxConcurrent", "dataCollectionDeny", "zeroDataRetention"], ["version"]); return reply.code(200).send({ policy: await ai.setPolicy(a, b) }); });
  // ---- D50: TWINS owns the AI budget: pause / resume, a month-scoped override, per-agent budgets, budget history and the estimate -> actual reconciliation (changes need the platform owner) ----
  admin("post", "/admin/ai/pause", async (a, req, reply) => { const b = body(req as never, ["version", "paused", "reason"], ["version", "paused"]); return reply.code(200).send({ policy: await ai.setPaused(a, b) }); });
  admin("post", "/admin/ai/override", async (a, req, reply) => { const b = body(req as never, ["version", "usd", "reason", "clear"], ["version"]); return reply.code(200).send({ policy: await ai.setOverride(a, b) }); });
  admin("get", "/admin/ai/agent-budgets", async (a, req, reply) => { query(req, []); return reply.code(200).send(await ai.agentBudgets(a)); });
  admin("post", "/admin/ai/agent-budgets", async (a, req, reply) => { const b = body(req as never, ["agent", "enabled", "monthlyBudgetUsd"], ["agent", "enabled"]); return reply.code(200).send({ agent: await ai.setAgentBudget(a, b) }); });
  admin("get", "/admin/ai/history", async (a, req, reply) => { const q = query(req, ["months"]) as Record<string, string>; return reply.code(200).send(await ai.history(a, q)); });
  admin("post", "/admin/ai/reconcile", async (a, req, reply) => { const b = body(req as never, ["limit"], []); return reply.code(200).send(await ai.reconcile(a, b)); });
  admin("post", "/admin/ai/catalogue/refresh", async (a, req, reply) => { body(req as never, []); return reply.code(200).send(await ai.refreshPlatformCatalogue(a)); });
  admin("post", "/admin/ai/gateway/check-key", async (a, req, reply) => { body(req as never, []); return reply.code(200).send({ key: await ai.checkKey(a) }); });
  admin("get", "/admin/ai/health", async (a, req, reply) => { query(req, []); return reply.code(200).send({ models: await ai.modelHealth(a) }); });
  admin("get", "/admin/ai/recommendations", async (a, req, reply) => { query(req, []); return reply.code(200).send({ tasks: await ai.recommendations(a) }); });
  admin("post", "/admin/ai/routes/apply-recommended", async (a, req, reply) => { const b = body(req as never, ["tasks", "enable"], ["tasks", "enable"]); return reply.code(200).send(await ai.applyRecommended(a, { tasks: b["tasks"], enable: b["enable"] })); });
  admin("get", "/admin/ai/analytics", async (a, req, reply) => { const q = query(req, ["since", "until", "model", "task"]) as Record<string, string>; return reply.code(200).send(await ai.analytics(a, q)); });
  admin("get", "/admin/ai/requests", async (a, req, reply) => { const q = query(req, ["limit", "failures"]) as Record<string, string>; return reply.code(200).send(await ai.requests(a, q)); });
  admin("get", "/admin/ai/runs", async (a, req, reply) => { query(req, []); return reply.code(200).send({ runs: await ai.runs(a) }); });
  admin("get", "/admin/ai/agents", async (_a, req, reply) => { query(req, []); if (!deps.agents) throw new PlatformError("NOT_FOUND", "not found"); return reply.code(200).send({ agents: deps.agents.list() }); });
  admin("post", "/admin/ai/agents/run", async (a, req, reply) => {
    const b = body(req as never, ["agent", "idempotencyKey", "text", "newsIds", "packageId", "outcomeId"], ["agent", "idempotencyKey"]); // the request is validated first, whatever is wired
    if (!deps.agents) throw new PlatformError("NOT_FOUND", "not found");
    const r = await deps.agents.run(a, b["agent"], b); return reply.code(r.created ? 201 : 200).send(r);
  });
  admin("post", "/admin/ai/routes", async (a, req, reply) => { const b = body(req as never, ["task", "enabled", "primary", "fallback", "escalation", "maxOutputTokens", "timeoutMs", "monthlyBudgetUsd", "complex", "maxInputTokens", "qualityMin"], ["task", "enabled"]); return reply.code(200).send({ route: await ai.setRoute(a, b["task"], b) }); });
}
