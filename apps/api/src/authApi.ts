import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { PlatformError, ROLES, toErrorBody, type Principal, type Role } from "@twins/types";
import { maskEmail, type AuthService, type Authenticated } from "@twins/auth";

/**
 * Account and session API (Stage 01). These routes use SESSION tokens (`Authorization: Bearer tws_...`), never the shared service API key; the service key cannot log in, cannot act as a user and is not accepted here.
 *  - Bodies are strict: an unknown field is a validation error. In particular a `role`, `isAdmin` or `isActive` field on registration, login, profile or password calls is REFUSED, not ignored (G-13).
 *  - Privileged actions (create a user, change a role, activate/deactivate) require an ADMIN session and are re-checked in the database doors (migration 0040).
 *  - Errors are fixed codes and fixed messages (no driver text, no value echo); a failed login is always the same answer.
 */
export function bearerSessionToken(header: string | undefined): string | null {
  if (!header) return null;
  const [scheme, token, extra] = header.split(" ");
  return scheme?.toLowerCase() === "bearer" && token && extra === undefined ? token : null;
}
/** The one way a route turns a request into a user principal. Throws UNAUTHENTICATED. Other user-scoped routes call this, then `ownerScope(principal)`. */
export async function requireSession(auth: AuthService, request: FastifyRequest): Promise<Authenticated> {
  return auth.authenticate(bearerSessionToken(request.headers.authorization));
}
export const requireAdmin = (a: Authenticated): Principal => {
  if (!a.principal || a.principal.kind !== "user" || !a.principal.roles.includes("ADMIN")) throw new PlatformError("FORBIDDEN", "not permitted");
  return a.principal;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function strict(body: unknown, allowed: readonly string[], required: readonly string[]): Record<string, unknown> {
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw new PlatformError("VALIDATION", "a JSON object is required");
  const b = body as Record<string, unknown>, extra = Object.keys(b).filter((k) => !allowed.includes(k));
  if (extra.length) throw new PlatformError("VALIDATION", "unknown field", extra.map((k) => `not allowed: ${k.slice(0, 40)}`));
  for (const k of required) if (b[k] === undefined) throw new PlatformError("VALIDATION", "missing field", [`required: ${k}`]);
  return b;
}
const str = (v: unknown, name: string, max = 256): string => { if (typeof v !== "string" || v.length === 0 || v.length > max) throw new PlatformError("VALIDATION", "invalid field", [`invalid: ${name}`]); return v; };

export function registerAuthRoutes(app: FastifyInstance, deps: { auth: AuthService; /** Read-only administrator views (Stage 09.5). Absent = the two routes are not registered. */ admin?: { /** step 45 (finding 3): scoped to the calling administrator (the platform owner sees every account) */ listUsers(adminId: string): Promise<{ users: unknown[]; total: number }>; status(): Promise<unknown>; /** Stage 09.6 read-only observability views; each route is registered only when its reader is supplied. */ notifications?(limit: number): Promise<unknown>; observability?(): Promise<unknown>; audit?(limit: number, adminId: string): Promise<unknown>; dataSources?(): Promise<unknown>; /** Phase 6 step 8: freshness, quality, lineage and reconciliation of the owner feed files (read-only). */ dataQuality?(): Promise<unknown> } }): void {
  const { auth } = deps;
  const send = (reply: FastifyReply, e: unknown): FastifyReply => { const { status, body } = toErrorBody(e); return reply.code(status).send(body); };
  const route = <B = unknown, P = Record<string, string>>(method: "get" | "post", path: string, h: (req: FastifyRequest<{ Body: B; Params: P }>, reply: FastifyReply) => Promise<unknown>): void => {
    const wrapped = async (req: FastifyRequest<{ Body: B; Params: P }>, reply: FastifyReply): Promise<unknown> => { try { return await h(req, reply); } catch (e) { return send(reply, e); } };
    if (method === "get") app.get<{ Body: B; Params: P }>(path, wrapped); else app.post<{ Body: B; Params: P }>(path, wrapped);
  };

  route("post", "/auth/register", async (req, reply) => {
    const b = strict(req.body, ["email", "password", "displayName"], ["email", "password"]);
    const user = await auth.register({ email: str(b["email"], "email", 254), password: str(b["password"], "password"), displayName: typeof b["displayName"] === "string" ? b["displayName"] : null });
    return reply.code(201).send({ user });
  });
  route("post", "/auth/login", async (req) => {
    const b = strict(req.body, ["email", "password"], ["email", "password"]);
    const r = await auth.login({ email: str(b["email"], "email", 254), password: str(b["password"], "password") });
    return { token: r.token, expiresAt: r.expiresAt.toISOString(), user: r.user };
  });
  route("post", "/auth/logout", async (req, reply) => { await auth.logout(bearerSessionToken(req.headers.authorization)); return reply.code(204).send(); });
  route("get", "/auth/me", async (req) => { const a = await requireSession(auth, req); return { user: a.user, profile: await auth.accountProfile(a) }; });

  // ── D34-D38: onboarding and recovery (no session; each is rate limited in rateLimit/policies.ts and checked again by its database door) ──
  // What the sign-in page may offer: the one-time setup while it is open, and whether e-mail (registration, recovery) is available. Names no account.
  route("get", "/auth/capabilities", async () => auth.capabilities());
  route("post", "/auth/setup", async (req, reply) => {
    const b = strict(req.body, ["setupCode", "email", "password", "displayName"], ["setupCode", "email", "password"]);
    const r = await auth.completeSetup({ setupCode: str(b["setupCode"], "setupCode", 64), email: str(b["email"], "email", 254), password: str(b["password"], "password"), displayName: typeof b["displayName"] === "string" ? b["displayName"] : null });
    return reply.code(201).send({ email: r.email, next: "TWINS is set up and you are its platform owner. Sign in with this e-mail and the password you chose." });
  });
  // D43: TRADER sign-in with all three: Admin ID, Trader ID and Access Code (checked together in the database; one generic refusal; the same lockout as password sign-in).
  route("post", "/auth/trader-login", async (req) => {
    const b = strict(req.body, ["adminId", "traderId", "accessCode"], ["adminId", "traderId", "accessCode"]);
    const r = await auth.traderLogin({ adminId: str(b["adminId"], "adminId", 32), traderId: str(b["traderId"], "traderId", 32), accessCode: str(b["accessCode"], "accessCode", 64) });
    return { token: r.token, expiresAt: r.expiresAt.toISOString(), user: r.user };
  });
  // D44/D45: account REQUESTS. There is NO role field (an unknown field such as `role` is refused by `strict`, not ignored): the route decides the kind. Nothing is activated here, and no
  // Trader ID, Admin ID or Access Code is created: an administrator (or, for an administrator request, the platform owner) approves first.
  route("post", "/auth/account-requests/trader", async (req, reply) => {
    const b = strict(req.body, ["adminId", "displayName", "email"], ["adminId", "displayName", "email"]);
    await auth.requestTraderAccount({ adminId: str(b["adminId"], "adminId", 32), displayName: str(b["displayName"], "displayName", 80), email: str(b["email"], "email", 254) });
    return reply.code(202).send({ status: "PENDING_APPROVAL", next: "Your request was sent to the administrator with that Admin ID. When they approve it, your Trader ID and Access Code are e-mailed to you. Until then there is nothing to sign in with." });
  });
  route("post", "/auth/account-requests/admin", async (req, reply) => {
    const b = strict(req.body, ["displayName", "email", "password"], ["displayName", "email", "password"]);
    const r = await auth.requestAdminAccount({ displayName: str(b["displayName"], "displayName", 80), email: str(b["email"], "email", 254), password: str(b["password"], "password") });
    return reply.code(202).send({ requestId: r.requestId, emailHint: maskEmail(r.email), expiresAt: r.expiresAt.toISOString(), next: "Enter the 6-digit code from the e-mail for this address." }); // D48: not "we e-mailed you" (the server may only have an outbox)
  });
  route<unknown, { id: string }>("post", "/auth/account-requests/admin/:id/verify", async (req, reply) => {
    const b = strict(req.body, ["code"], ["code"]);
    const r = await auth.verifyAdminRequest(String(req.params.id).toLowerCase(), str(b["code"], "code", 12));
    return reply.code(200).send(r.status === "ACTIVE"
      ? { status: "ACTIVE", adminId: r.adminId, next: "Your administrator account is active. Sign in with your e-mail and the password you chose. Your Admin ID was also e-mailed to you." }
      : { status: "PENDING_APPROVAL", adminId: null, next: "Your e-mail is confirmed, but your administrator account is not active yet: the platform owner reviews administrator requests, and you can sign in only after it is approved." });
  });
  route<unknown, { id: string }>("post", "/auth/account-requests/admin/:id/resend", async (req, reply) => {
    strict(req.body ?? {}, [], []);
    const r = await auth.resendAdminCode(String(req.params.id).toLowerCase());
    return reply.code(202).send({ expiresAt: r.expiresAt.toISOString() });
  });
  // Always the same answer, whether or not an account exists (the e-mail is sent in the background).
  route("post", "/auth/password/forgot", async (req, reply) => {
    const b = strict(req.body, ["email"], ["email"]);
    await auth.requestPasswordReset(str(b["email"], "email", 254));
    return reply.code(202).send({ message: "If an active account uses that address, a reset link is on its way. It works once, for 30 minutes." });
  });
  route("post", "/auth/password/reset", async (req, reply) => {
    const b = strict(req.body, ["token", "password"], ["token", "password"]);
    await auth.resetPassword(str(b["token"], "token", 80), str(b["password"], "password"));
    return reply.code(204).send();
  });
  route("post", "/auth/sessions/revoke-others", async (req) => { const a = await requireSession(auth, req); strict(req.body ?? {}, [], []); return { revoked: await auth.revokeOtherSessions(a) }; });
  route("post", "/auth/change-password", async (req, reply) => {
    const a = await requireSession(auth, req), b = strict(req.body, ["currentPassword", "newPassword"], ["currentPassword", "newPassword"]);
    await auth.changePassword(a, { currentPassword: str(b["currentPassword"], "currentPassword"), newPassword: str(b["newPassword"], "newPassword") });
    return reply.code(204).send();
  });

  // ── administration: ADMIN session only ──────────────────────────────────────
  // Stage 09.5 read-only views for the administrator workspace. ADMIN session only (a TRADER or anyone else is refused by requireAdmin); no private trader data is in either response.
  if (deps.admin) {
    const admin = deps.admin;
    // step 45 (finding 3, D42): the reader is told WHICH administrator asks; another administrator's traders are not listed (the platform owner's view is unchanged)
    const adminIdOf = (p: ReturnType<typeof requireAdmin>): string => { if (p.kind !== "user") throw new PlatformError("FORBIDDEN", "not permitted"); return p.userId; };
    route("get", "/admin/users", async (req) => { const who = adminIdOf(requireAdmin(await requireSession(auth, req))); const v = await admin.listUsers(who); return { users: v.users, total: v.total, truncated: v.total > v.users.length }; });
    route("get", "/admin/system", async (req) => { requireAdmin(await requireSession(auth, req)); return admin.status(); });
    const lim = (raw: unknown, def: number): number => { const n = raw === undefined ? def : Number(raw); if (!Number.isInteger(n) || n < 1 || n > 200) throw new PlatformError("VALIDATION", "limit must be a whole number from 1 to 200"); return n; };
    if (admin.notifications) { const f = admin.notifications; route<unknown, Record<string, string>>("get", "/admin/notifications", async (req) => { requireAdmin(await requireSession(auth, req)); return f(lim((req.query as { limit?: string }).limit, 50)); }); }
    if (admin.observability) { const f = admin.observability; route("get", "/admin/observability", async (req) => { requireAdmin(await requireSession(auth, req)); return f(); }); }
    if (admin.audit) { const f = admin.audit; route("get", "/admin/audit", async (req) => { const who = adminIdOf(requireAdmin(await requireSession(auth, req))); return f(lim((req.query as { limit?: string }).limit, 50), who); }); }
    if (admin.dataSources) { const f = admin.dataSources; route("get", "/admin/data-sources", async (req) => { requireAdmin(await requireSession(auth, req)); return f(); }); }
    if (admin.dataQuality) { const f = admin.dataQuality; route("get", "/admin/data-quality", async (req) => { requireAdmin(await requireSession(auth, req)); return f(); }); }
  }
  route("post", "/admin/users", async (req, reply) => {
    const a = await requireSession(auth, req), actor = requireAdmin(a), b = strict(req.body, ["email", "password", "displayName", "role"], ["email", "password"]);
    const role = b["role"] === undefined ? undefined : (str(b["role"], "role", 16) as Role);
    if (role !== undefined && !ROLES.includes(role)) throw new PlatformError("VALIDATION", "unknown role");
    const user = await auth.adminCreateUser(actor, { email: str(b["email"], "email", 254), password: str(b["password"], "password"), displayName: typeof b["displayName"] === "string" ? b["displayName"] : null, ...(role ? { role } : {}) });
    return reply.code(201).send({ user });
  });
  route<unknown, { id: string }>("post", "/admin/users/:id/role", async (req, reply) => {
    const a = await requireSession(auth, req), actor = requireAdmin(a), b = strict(req.body, ["role"], ["role"]);
    if (!UUID.test(req.params.id)) throw new PlatformError("VALIDATION", "invalid id");
    const role = str(b["role"], "role", 16) as Role;
    if (!ROLES.includes(role)) throw new PlatformError("VALIDATION", "unknown role");
    await auth.changeRole(actor, req.params.id as never, role);
    return reply.code(204).send();
  });
  route<unknown, { id: string }>("post", "/admin/users/:id/sessions/revoke", async (req) => {
    const a = await requireSession(auth, req), actor = requireAdmin(a); strict(req.body ?? {}, [], []);
    if (!UUID.test(req.params.id)) throw new PlatformError("VALIDATION", "invalid id");
    return { id: req.params.id.toLowerCase(), revoked: await auth.adminRevokeSessions(actor, req.params.id.toLowerCase() as never) };
  });
  route<unknown, { id: string }>("post", "/admin/users/:id/active", async (req, reply) => {
    const a = await requireSession(auth, req), actor = requireAdmin(a), b = strict(req.body, ["active"], ["active"]);
    if (!UUID.test(req.params.id)) throw new PlatformError("VALIDATION", "invalid id");
    if (typeof b["active"] !== "boolean") throw new PlatformError("VALIDATION", "invalid field", ["invalid: active"]);
    await auth.setActive(actor, req.params.id as never, b["active"]);
    return reply.code(204).send();
  });
}
