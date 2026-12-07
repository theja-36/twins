import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { PlatformError, authorize, ownerScope, toErrorBody, type Permission, type Principal } from "@twins/types";
import type { AuthService } from "@twins/auth";
import { requireAdmin, requireSession } from "./authApi.js";
import { body, query } from "./userApi.js";
import { INVITATION_DEFAULT_HOURS } from "./traderOps.js";

/**
 * TRADER MANAGEMENT AND DISTRIBUTION (decisions D27, D28; ownership and requests D42-D45, migration 0075). Administrator routes (an ADMIN session; a TRADER gets 403). An administrator sees
 * and manages only THEIR OWN traders and the requests addressed to them (the database doors check again); the platform owner sees every trader and decides administrator requests.
 *   GET  /admin/traders                     my traders with their Trader ID, active state and the latest policy I set (no private trading data)
 *   GET  /admin/account-requests            requests addressed to me (and, for the platform owner, administrator requests)
 *   POST /admin/account-requests/:id/approve   approve: the account is created and activated, with a new Trader ID (or Admin ID) and, for a trader, a new Access Code sent to their e-mail
 *   POST /admin/account-requests/:id/reject    reject with a reason: nothing is created
 *   POST /admin/traders/:id/access-code     a new Access Code for my trader (the old one stops working; their sessions end), sent to their e-mail
 *   POST /admin/traders                     D51: create a trader directly (name, e-mail, initial state, optional first policy): a new Trader ID and Access Code, the code e-mailed only
 *   POST /admin/traders/:id/access-code/revoke  D51: invalidate the Access Code without a new one (sessions end); POST /admin/traders/:id/disable: revoke, then suspend
 *   POST /admin/traders/:id/profile         D51: correct the trader's display name (the e-mail is not editable: it is the code's only delivery address)
 *   GET  /admin/traders/:id/portfolio       D53: one of my traders' paper accounts and open positions (read-only, audited)
 *   GET  /admin/traders/:id/activity        D51: one of my traders' audit history (event, time, who acted, whitelisted facts); GET /admin/trader-activity: the newest across my traders
 *   POST /admin/traders/:id/active          suspend or reactivate a trader (their sessions end at once when suspended)
 *   GET  /admin/traders/:id/policy          the policy history of one trader
 *   POST /admin/traders/:id/policy          the next policy version: whether they receive opportunities, which origins and underlyings, ceilings on their own risk policy, paper permission
 *   GET  /admin/distributions               what the distribution step decided, newest first (DISTRIBUTED or WITHHELD, with the reason and the policy version)
 * Trader routes (their own rows only):
 *   GET  /trader/policy                     the policy an administrator set for me (null when none)
 *   GET  /signals                           the opportunities distributed to me, with my own latest decision on each
 * Nothing here sizes, approves or orders anything: a distributed opportunity is evaluated with the trader's own capital and risk, and still needs the trader's own approval.
 */
export interface TraderPolicyBody { signalsEnabled: boolean; sources: string[] | null; underlyings: string[] | null; maxRiskPct: string | null; maxDailyLoss: string | null; maxLots: number | null; paperAllowed: boolean; note: string; /** D39 */ maxCapital: string | null }
/** How a message left this server: SMTP (handed to the mail server), LOCAL_OUTBOX (a file on this server: NOT the person's inbox), or NONE (e-mail not configured). `sent` is false when sending failed. */
export interface Delivery { channel: "SMTP" | "LOCAL_OUTBOX" | "NONE"; sent: boolean; /** 25 Nov 2026: the first attempt failed transiently and the delivery layer is retrying in the background. */ queued?: boolean; /** a credentials e-mail: whether the Access Code itself was in it */ codeIncluded?: boolean }
export interface InvitationOptions { expiresInHours: number; sendEmail: boolean }
type Decision = "APPROVED" | "REJECTED" | "NOT_FOUND" | "NOT_PENDING" | "DUPLICATE" | "INVALID" | "NO_EMAIL";
export interface TraderOps {
  listTraders(adminId: string): Promise<{ traders: Array<{ id: string; email: string; displayName: string | null; isActive: boolean; createdAt: string; traderId: string | null; adminId: string | null; emailVerified: boolean; accessCodeIssuedAt: string | null; policy: unknown | null; accessCodeState: "ACTIVE" | "EXPIRED" | "REVOKED" | "NONE"; accessCodeExpiresAt: string | null; lastSignInAt: string | null; updatedAt: string | null }>; total: number }>;
  policyHistory(adminId: string, traderId: string): Promise<unknown[]>;
  setPolicy(adminId: string, traderId: string, p: TraderPolicyBody): Promise<number | null>;
  distributions(adminId: string, o: { limit: number; userId?: string; outcome?: "DISTRIBUTED" | "WITHHELD" }): Promise<unknown[]>;
  /** Phase 2 (0088): move one recommendation from one of the administrator's traders to another; the database door decides (policy, ownership, an approved decision is never moved). */
  reassign(adminId: string, o: { candidateId: string; fromTraderId: string; toTraderId: string; reason: string }): Promise<{ status: "APPLIED" | "REFUSED" | "NOT_FOUND" | "INVALID"; code: string | null; cancelledDecisions: number }>;
  reassignments(adminId: string, o: { limit: number; candidateId?: string }): Promise<unknown[]>;
  ownPolicy(userId: string): Promise<unknown | null>;
  signals(userId: string, limit: number): Promise<unknown[]>;
  /** D42: does this administrator manage this trader (their own, or any for the platform owner)? */
  manages(adminId: string, traderUserId: string): Promise<boolean>;
  /** D29 groups (migration 0072). */
  groups(adminId: string): Promise<unknown[]>; createGroup(adminId: string, name: string, description: string | null): Promise<string | null>;
  setMember(adminId: string, groupId: string, userId: string, add: boolean): Promise<boolean>; groupPolicy(adminId: string, groupId: string, p: TraderPolicyBody): Promise<{ applied: Array<{ userId: string; version: number }> } | null>;
  /** D44/D45 account requests and D43 Access Codes (migration 0075). */
  emailDelivery(): boolean; deliveryChannel(): Delivery["channel"];
  requests(adminId: string): Promise<unknown[]>;
  /** D52: an approval returns the new Access Code ONCE (`accessCode`), for the approving administrator's one-time display; nothing stores it. */
  decideTraderRequest(adminId: string, requestId: string, o: { approve: boolean; reason: string | null }): Promise<{ status: Decision; traderId: string | null; accessCode?: string | null; delivery: Delivery | null }>;
  decideAdminRequest(ownerId: string, requestId: string, o: { approve: boolean; reason: string | null }): Promise<{ status: Decision; adminId: string | null; delivery: Delivery | null }>;
  rotateAccessCode(adminId: string, traderUserId: string, expiresAt?: Date | null): Promise<{ status: "ISSUED" | "NOT_FOUND" | "SUSPENDED" | "NO_EMAIL" | "INVALID"; traderId: string | null; accessCode?: string | null; delivery: Delivery | null }>;
  /** D51 (migration 0085): direct creation (with an optional first policy, one transaction), revocation without a new code, name correction, and the audit activity of my traders. */
  createTrader(adminId: string, o: { email: string; displayName: string; policy: TraderPolicyBody | null; expiresAt?: Date | null }): Promise<{ status: "CREATED" | "NOT_FOUND" | "DUPLICATE" | "INVALID" | "NO_EMAIL"; userId: string | null; traderId: string | null; adminId: string | null; policyVersion: number | null; accessCode?: string | null; delivery: Delivery | null }>;
  revokeAccessCode(adminId: string, traderUserId: string, reason: string): Promise<{ status: "REVOKED" | "NOT_FOUND" | "NO_CODE" | "INVALID"; sessionsRevoked: number }>;
  renameTrader(adminId: string, traderUserId: string, name: string): Promise<"UPDATED" | "UNCHANGED" | "NOT_FOUND" | "INVALID">;
  activity(adminId: string, traderUserId: string, limit: number): Promise<unknown[]>;
  recentActivity(adminId: string, limit: number): Promise<unknown[]>;
  /** D53 (0085): one of my traders' paper accounts and open positions, read-only; the accounts read is audited. */
  portfolio(adminId: string, traderUserId: string): Promise<{ accounts: unknown[]; openPositions: unknown[] }>;
  /** D34: the platform owner's administrators and pre-authorizations of an e-mail (ADMIN invitations). */
  invitations(adminId: string): Promise<unknown[]>; revokeInvitation(adminId: string, id: string): Promise<boolean>;
  inviteAdministrator(ownerId: string, o: { email: string; displayName: string | null } & InvitationOptions): Promise<{ id: string; expiresAt: string; delivery: Delivery | null } | null>;
  administrators(adminId: string): Promise<Array<{ id: string; email: string; displayName: string | null; isActive: boolean; superAdmin: boolean; adminId: string | null; createdAt: string }>>;
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, SYM = /^[A-Z0-9&._-]{1,30}$/, DEC = /^\d{1,12}(\.\d{1,6})?$/;
const lim = (v: unknown, def: number): number => { const n = v === undefined ? def : Number(v); if (!Number.isInteger(n) || n < 1 || n > 200) throw new PlatformError("VALIDATION", "limit must be a whole number from 1 to 200", ["limit:INVALID"]); return n; };
const id = (v: unknown): string => { if (typeof v !== "string" || !UUID.test(v)) throw new PlatformError("VALIDATION", "invalid id", ["id:INVALID"]); return v.toLowerCase(); };

/** Strict, field by field: every value is type-checked before use; the reasons name each field that failed. */
export function parsePolicyBody(b: Record<string, unknown>): TraderPolicyBody {
  const bad: string[] = [];
  const bool = (k: string): boolean => { if (typeof b[k] !== "boolean") bad.push(`${k}:INVALID`); return b[k] === true; };
  const list = (k: string, ok: (s: string) => boolean, max: number): string[] | null => { const v = b[k]; if (v === null) return null; if (!Array.isArray(v) || v.length < 1 || v.length > max || !v.every((s) => typeof s === "string" && ok(s)) || new Set(v).size !== v.length) { bad.push(`${k}:INVALID`); return null; } return v as string[]; };
  const dec = (k: string, max: number | null): string | null => { const v = b[k]; if (v === null) return null; if (typeof v !== "string" || !DEC.test(v) || Number(v) <= 0 || (max !== null && Number(v) > max)) { bad.push(`${k}:INVALID`); return null; } return v; };
  const signalsEnabled = bool("signalsEnabled"), paperAllowed = bool("paperAllowed");
  const sources = list("sources", (s) => s === "TELEGRAM" || s === "INDEPENDENT", 2), underlyings = list("underlyings", (s) => SYM.test(s), 100);
  const maxRiskPct = dec("maxRiskPct", 100), maxDailyLoss = dec("maxDailyLoss", null);
  const ml = b["maxLots"]; const maxLots = ml === null ? null : typeof ml === "number" && Number.isInteger(ml) && ml >= 1 && ml <= 100_000 ? ml : (bad.push("maxLots:INVALID"), null);
  const note = typeof b["note"] === "string" && b["note"].trim().length >= 3 && b["note"].trim().length <= 400 ? b["note"].trim() : (bad.push("note:INVALID"), "");
  const maxCapital = b["maxCapital"] === undefined ? null : dec("maxCapital", null); // optional: older clients send no capital ceiling
  if (bad.length) throw new PlatformError("VALIDATION", "the policy was refused", bad);
  return { signalsEnabled, sources, underlyings, maxRiskPct, maxDailyLoss, maxLots, paperAllowed, note, maxCapital };
}

export function registerTraderRoutes(app: FastifyInstance, deps: { auth: AuthService; ops: TraderOps }): void {
  const { auth, ops } = deps;
  type H = (p: Principal, req: FastifyRequest<{ Params: Record<string, string>; Querystring: Record<string, string>; Body: unknown }>, reply: FastifyReply) => Promise<unknown>;
  const route = (method: "GET" | "POST", path: string, h: H): void => {
    app.route({ method, url: path, handler: async (req, reply) => { try { return await h((await requireSession(auth, req)).principal as Principal, req as never, reply); } catch (e) { const { status, body: b } = toErrorBody(e); return reply.code(status).send(b); } } });
  };
  /** An ADMIN session only (403 otherwise); returns the administrator's id. */
  const admin = (p: Principal): string => (requireAdmin({ principal: p } as never) as { userId: string }).userId;

  route("GET", "/admin/traders", async (p, req) => { query(req as never, []); return ops.listTraders(admin(p)); });
  route("POST", "/admin/traders/:id/active", async (p, req, reply) => {
    admin(p); const t = id(req.params["id"]), b = body(req as never, ["active"], ["active"]);
    if (typeof b["active"] !== "boolean") throw new PlatformError("VALIDATION", "invalid field", ["active:INVALID"]);
    if (!(await ops.manages(admin(p), t))) throw new PlatformError("NOT_FOUND", "not found"); // D42: not my trader -> not found
    await auth.setActive(p, t as never, b["active"]);
    return reply.code(200).send({ id: t, isActive: b["active"] });
  });
  route("GET", "/admin/traders/:id/policy", async (p, req) => { const a = admin(p); query(req as never, []); const t = id(req.params["id"]); if (!(await ops.manages(a, t))) throw new PlatformError("NOT_FOUND", "not found"); return { traderId: t, versions: await ops.policyHistory(a, t) }; });
  route("POST", "/admin/traders/:id/policy", async (p, req, reply) => {
    const a = admin(p), t = id(req.params["id"]);
    const b = body(req as never, ["signalsEnabled", "sources", "underlyings", "maxRiskPct", "maxDailyLoss", "maxLots", "paperAllowed", "note", "maxCapital"], ["signalsEnabled", "sources", "underlyings", "maxRiskPct", "maxDailyLoss", "maxLots", "paperAllowed", "note"]);
    const pol = parsePolicyBody(b);
    if (!(await ops.manages(a, t))) throw new PlatformError("NOT_FOUND", "not found");
    const v = await ops.setPolicy(a, t, pol);
    if (v === null) throw new PlatformError("FORBIDDEN", "the policy could not be set (only an active administrator, for a trader)");
    return reply.code(200).send({ traderId: t, version: v, note: "Takes effect at the next evaluation cycle. Opportunities already distributed stay as they were; nothing already decided changes." });
  });
  route("GET", "/admin/distributions", async (p, req) => {
    const a = admin(p), q = query(req as never, ["limit", "userId", "outcome"]) as Record<string, string | undefined>;
    if (q["outcome"] !== undefined && q["outcome"] !== "DISTRIBUTED" && q["outcome"] !== "WITHHELD") throw new PlatformError("VALIDATION", "invalid outcome", ["outcome:INVALID"]);
    return { distributions: await ops.distributions(a, { limit: lim(q["limit"], 50), ...(q["userId"] !== undefined ? { userId: id(q["userId"]) } : {}), ...(q["outcome"] !== undefined ? { outcome: q["outcome"] as "DISTRIBUTED" | "WITHHELD" } : {}) }) };
  });
  // Phase 2 (migration 0088): REASSIGN a recommendation between two of the administrator's own traders. The receiving trader's own policy must allow it; a decision the sender already approved is
  // never moved; the sender's pending decision and inbox item are cancelled. Every attempt (applied or refused) is kept in the reassignment history.
  const REASSIGN_MESSAGE: Record<string, string> = {
    CANDIDATE_NOT_ACTIVE: "This recommendation is no longer active.", NOT_ASSIGNED_TO_SENDER: "This recommendation was not sent to that trader.", ALREADY_REASSIGNED: "It was already reassigned away from that trader.",
    SENDER_ALREADY_APPROVED: "That trader already approved it; an approved decision is never moved.", RECEIVER_HAS_NO_POLICY: "The receiving trader has no policy yet; set one first.",
    RECEIVER_NOT_RECEIVING: "The receiving trader's policy does not allow signals or paper trading.", RECEIVER_POLICY_ORIGIN: "The receiving trader's policy does not allow this origin.",
    RECEIVER_POLICY_UNDERLYING: "The receiving trader's policy does not allow this instrument.", RECEIVER_ALREADY_HAS_IT: "The receiving trader already has this recommendation.",
    RECEIVER_WITHHELD_EARLIER: "Distribution withheld it from the receiving trader under their policy earlier.",
  };
  route("POST", "/admin/distribution/reassign", async (p, req, reply) => {
    const a = admin(p), b = body(req as never, ["candidateId", "fromTraderId", "toTraderId", "reason"], ["candidateId", "fromTraderId", "toTraderId", "reason"]);
    const reason = typeof b["reason"] === "string" ? b["reason"].trim() : "";
    if (reason.length < 5 || reason.length > 300) throw new PlatformError("VALIDATION", "say why (5 to 300 characters)", ["invalid: reason"]);
    const o = { candidateId: id(b["candidateId"] as string | undefined), fromTraderId: id(b["fromTraderId"] as string | undefined), toTraderId: id(b["toTraderId"] as string | undefined), reason };
    if (o.fromTraderId === o.toTraderId) throw new PlatformError("VALIDATION", "choose a different trader", ["invalid: toTraderId"]);
    const r = await ops.reassign(a, o);
    if (r.status === "NOT_FOUND") throw new PlatformError("NOT_FOUND", "not found");
    if (r.status === "INVALID") throw new PlatformError("VALIDATION", "invalid reassignment");
    if (r.status === "REFUSED") return reply.code(409).send({ error: r.code ?? "REFUSED", state: "REFUSED", message: REASSIGN_MESSAGE[r.code ?? ""] ?? "The reassignment was refused.", reasons: [] });
    return reply.code(200).send({ status: "APPLIED", cancelledDecisions: r.cancelledDecisions, note: "The receiving trader's own engine sizes it at the next cycle; nothing is approved or ordered for them." });
  });
  route("GET", "/admin/distribution/reassignments", async (p, req) => {
    const a = admin(p), q = query(req as never, ["limit", "candidateId"]) as Record<string, string | undefined>;
    return { reassignments: await ops.reassignments(a, { limit: lim(q["limit"], 50), ...(q["candidateId"] !== undefined ? { candidateId: id(q["candidateId"]) } : {}) }) };
  });
  // D29: groups of traders. A group applies ONE policy to each of its members (each gets their own next version through the trader-policy door); distribution still decides per trader.
  route("GET", "/admin/trader-groups", async (p, req) => { const a = admin(p); query(req as never, []); return { groups: await ops.groups(a) }; });
  route("POST", "/admin/trader-groups", async (p, req, reply) => {
    const a = admin(p), b = body(req as never, ["name", "description"], ["name"]);
    if (typeof b["name"] !== "string" || b["name"].trim().length < 2 || b["name"].trim().length > 60 || (b["description"] !== undefined && b["description"] !== null && (typeof b["description"] !== "string" || b["description"].trim().length > 200))) throw new PlatformError("VALIDATION", "invalid field", ["name:INVALID"]);
    const id2 = await ops.createGroup(a, b["name"].trim(), typeof b["description"] === "string" && b["description"].trim() ? b["description"].trim() : null);
    if (!id2) throw new PlatformError("CONFLICT", "a group with that name already exists", ["name_taken"]);
    return reply.code(200).send({ id: id2 });
  });
  route("POST", "/admin/trader-groups/:id/members", async (p, req, reply) => {
    const a = admin(p), g = id(req.params["id"]), b = body(req as never, ["memberId", "add"], ["memberId", "add"]); // "memberId", not "userId": a userId field is refused everywhere as an identity spoof (userApi refuseSpoof)
    if (typeof b["add"] !== "boolean") throw new PlatformError("VALIDATION", "invalid field", ["add:INVALID"]);
    const u = id(b["memberId"]); if (!(await ops.manages(a, u))) throw new PlatformError("NOT_FOUND", "not found");
    if (!(await ops.setMember(a, g, u, b["add"]))) throw new PlatformError("NOT_FOUND", "not found");
    return reply.code(200).send({ groupId: g, userId: u, member: b["add"] });
  });
  route("POST", "/admin/trader-groups/:id/policy", async (p, req, reply) => {
    const a = admin(p), g = id(req.params["id"]);
    const b = body(req as never, ["signalsEnabled", "sources", "underlyings", "maxRiskPct", "maxDailyLoss", "maxLots", "paperAllowed", "note", "maxCapital"], ["signalsEnabled", "sources", "underlyings", "maxRiskPct", "maxDailyLoss", "maxLots", "paperAllowed", "note"]);
    const r = await ops.groupPolicy(a, g, parsePolicyBody(b));
    if (!r) throw new PlatformError("NOT_FOUND", "not found");
    return reply.code(200).send({ groupId: g, applied: r.applied, note: "Each member now has their own next policy version; it applies from the next evaluation cycle." });
  });
  // D44/D45: account requests. A trader asks with an Admin ID, a name and an e-mail; ONLY the administrator that Admin ID names sees and decides it (the platform owner also decides
  // administrator requests). Approval creates the account, a new Trader ID and a new Access Code, and sends both to the registered e-mail; neither is ever in a response. The database door
  // decides once (a second decision answers NOT_PENDING), so approvals, accounts and credentials cannot be duplicated.
  const reason = (b: Record<string, unknown>, required: boolean): string | null => {
    const v = b["reason"];
    if (v === undefined || v === null) { if (required) throw new PlatformError("VALIDATION", "a reason is required", ["reason:REQUIRED"]); return null; }
    if (typeof v !== "string" || v.trim().length > 300 || (required && v.trim().length < 3)) throw new PlatformError("VALIDATION", "invalid field", ["reason:INVALID"]);
    return v.trim() || null;
  };
  const decided = (status: string): void => {
    if (status === "NOT_FOUND") throw new PlatformError("NOT_FOUND", "not found");
    if (status === "NOT_PENDING") throw new PlatformError("CONFLICT", "this request was already decided", ["not_pending"]);
    if (status === "DUPLICATE") throw new PlatformError("CONFLICT", "an account already exists for that e-mail", ["email_taken"]);
    if (status === "NO_EMAIL") throw new PlatformError("DEPENDENCY_UNAVAILABLE", "e-mail delivery is not configured, so the credentials could not reach the person; nothing was created", ["email_not_configured"]);
    if (status !== "APPROVED" && status !== "REJECTED") throw new PlatformError("CONFLICT", "the request could not be decided", ["invalid"]);
  };
  const deliveryNote = (d: Delivery | null, what: string): string =>
    !d ? `No e-mail was sent.` : !d.sent ? `Sending the e-mail FAILED (${d.channel}); ${what} must be re-sent.` : d.channel === "SMTP" ? `The e-mail was handed to the mail server.` : `The e-mail was written to this server's local outbox only: it has NOT reached the person's inbox. Configure SMTP to deliver it.`;
  route("GET", "/admin/account-requests", async (p, req) => { const a = admin(p); query(req as never, []); return { requests: await ops.requests(a), delivery: ops.deliveryChannel() }; });
  route("POST", "/admin/account-requests/:id/approve", async (p, req, reply) => {
    const a = admin(p), r = id(req.params["id"]), b = body(req as never, ["kind"], ["kind"]);
    if (b["kind"] !== "TRADER" && b["kind"] !== "ADMIN") throw new PlatformError("VALIDATION", "invalid field", ["kind:INVALID"]);
    if (b["kind"] === "ADMIN") { const o = superAdmin(p), d = await ops.decideAdminRequest(o, r, { approve: true, reason: null }); decided(d.status); return reply.code(200).send({ id: r, status: d.status, adminId: d.adminId, delivery: d.delivery, note: deliveryNote(d.delivery, "the Admin ID") }); }
    const d = await ops.decideTraderRequest(a, r, { approve: true, reason: null }); decided(d.status);
    reply.header("Cache-Control", "no-store"); // D52: the Access Code is in this one answer only
    return reply.code(200).send({ id: r, status: d.status, traderId: d.traderId, accessCode: d.accessCode ?? null, delivery: d.delivery, note: `The account is active. The Access Code is shown to you once, now: TWINS keeps only its hash. ${deliveryNote(d.delivery, "the credentials")}` });
  });
  route("POST", "/admin/account-requests/:id/reject", async (p, req, reply) => {
    const a = admin(p), r = id(req.params["id"]), b = body(req as never, ["kind", "reason"], ["kind", "reason"]);
    if (b["kind"] !== "TRADER" && b["kind"] !== "ADMIN") throw new PlatformError("VALIDATION", "invalid field", ["kind:INVALID"]);
    const why = reason(b, true);
    const d = b["kind"] === "ADMIN" ? await ops.decideAdminRequest(superAdmin(p), r, { approve: false, reason: why }) : await ops.decideTraderRequest(a, r, { approve: false, reason: why });
    decided(d.status);
    return reply.code(200).send({ id: r, status: d.status, delivery: d.delivery, note: `Nothing was created. ${deliveryNote(d.delivery, "the notice")}` });
  });
  // D43: a new Access Code for one of MY traders. The old one stops working and the trader's sessions end; the new code goes only to their registered e-mail.
  route("POST", "/admin/traders/:id/access-code", async (p, req, reply) => {
    const a = admin(p), t = id(req.params["id"]), b = body(req as never, ["validDays"]), expiresAt = validity(b["validDays"]);
    const d = await ops.rotateAccessCode(a, t, expiresAt);
    if (d.status === "INVALID") throw new PlatformError("VALIDATION", "invalid field", ["validDays:INVALID"]);
    if (d.status === "NOT_FOUND") throw new PlatformError("NOT_FOUND", "not found");
    if (d.status === "SUSPENDED") throw new PlatformError("CONFLICT", "the trader is suspended; reactivate them first", ["suspended"]);
    if (d.status === "NO_EMAIL") throw new PlatformError("DEPENDENCY_UNAVAILABLE", "e-mail delivery is not configured, so a new code could not reach the trader; nothing changed", ["email_not_configured"]);
    reply.header("Cache-Control", "no-store"); // D52: the Access Code is in this one answer only
    return reply.code(200).send({ id: t, traderId: d.traderId, status: "ISSUED", accessCode: d.accessCode ?? null, expiresAt: expiresAt ? expiresAt.toISOString() : null, delivery: d.delivery, note: `The previous Access Code no longer works and the trader was signed out. The new code is shown to you once, now. ${deliveryNote(d.delivery, "the new code")}` });
  });
  // D51 (migration 0085, owner directive of 24 Nov 2026, Part 4): an administrator creates a trader directly. The account is the same as an approved request's: a new Trader ID and a new
  // Access Code e-mailed to the trader (never in a response), owned by this administrator. An optional first policy is written in the same transaction. "active: false" creates the account
  // and then suspends it through the authentication door (is_active stays the authentication role's); the answer says plainly if that second step failed.
  /** D52: an Access Code's validity in whole days (1-365), or absent / null for "until replaced". */
  const validity = (v: unknown, field = "validDays"): Date | null => { if (v === undefined || v === null) return null; if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 365) throw new PlatformError("VALIDATION", "invalid field", [`${field}:INVALID`]); return new Date(Date.now() + v * 86_400_000); };
  const traderName = (v: unknown): string => { if (typeof v !== "string" || v.trim().length < 1 || v.trim().length > 80 || /[\u0000-\u001f\u007f]/.test(v)) throw new PlatformError("VALIDATION", "invalid field", ["displayName:INVALID"]); return v.trim(); };
  route("POST", "/admin/traders", async (p, req, reply) => {
    const a = admin(p), b = body(req as never, ["email", "displayName", "active", "policy", "codeValidDays"], ["email", "displayName", "active"]), expiresAt = validity(b["codeValidDays"], "codeValidDays");
    const email = typeof b["email"] === "string" ? b["email"].trim().toLowerCase() : "";
    if (!/^[^@\s]{1,64}@[^@\s]{1,189}\.[^@\s]{1,63}$/.test(email)) throw new PlatformError("VALIDATION", "invalid field", ["email:INVALID"]);
    const name = traderName(b["displayName"]);
    if (typeof b["active"] !== "boolean") throw new PlatformError("VALIDATION", "invalid field", ["active:INVALID"]);
    const raw = b["policy"];
    if (raw !== undefined && raw !== null && (typeof raw !== "object" || Array.isArray(raw))) throw new PlatformError("VALIDATION", "invalid field", ["policy:INVALID"]);
    const pol = raw === undefined || raw === null ? null : parsePolicyBody(raw as Record<string, unknown>);
    if (!ops.emailDelivery()) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "e-mail delivery is not configured, so the Access Code could not reach the trader; nothing was created", ["email_not_configured"]);
    const r = await ops.createTrader(a, { email, displayName: name, policy: pol, expiresAt });
    if (r.status === "DUPLICATE") throw new PlatformError("CONFLICT", "an account or an open request already exists for that e-mail", ["email_taken"]);
    if (r.status === "NO_EMAIL") throw new PlatformError("DEPENDENCY_UNAVAILABLE", "e-mail delivery is not configured; nothing was created", ["email_not_configured"]);
    if (r.status !== "CREATED" || !r.userId) throw new PlatformError(r.status === "NOT_FOUND" ? "FORBIDDEN" : "VALIDATION", "the trader could not be created", [r.status === "NOT_FOUND" ? "not_active_admin" : "invalid"]);
    let suspended = false;
    if (b["active"] === false) { try { await auth.setActive(p, r.userId as never, false); suspended = true; } catch { suspended = false; } }
    const state = suspended ? " and is suspended: they cannot sign in until you reactivate it" : b["active"] === false ? " but could NOT be suspended: it is active" : " and is active";
    reply.header("Cache-Control", "no-store"); // D52: the Access Code is in this one answer only
    return reply.code(200).send({ id: r.userId, traderId: r.traderId, adminId: r.adminId, isActive: !suspended, policyVersion: r.policyVersion, accessCode: r.accessCode ?? null, expiresAt: expiresAt ? expiresAt.toISOString() : null, delivery: r.delivery,
      note: `The trader account exists${state}. The Access Code is shown to you once, now: TWINS keeps only its hash. ${deliveryNote(r.delivery, "the credentials")}` });
  });
  // D51: invalidate the current Access Code WITHOUT a new one (lost device, offboarding). Every session of the trader ends; they cannot sign in until a new code is issued.
  const why = (b: Record<string, unknown>): string => { const v = b["reason"]; if (typeof v !== "string" || v.trim().length < 3 || v.trim().length > 300) throw new PlatformError("VALIDATION", "a reason of 3 to 300 characters is required", ["reason:INVALID"]); return v.trim(); };
  route("POST", "/admin/traders/:id/access-code/revoke", async (p, req, reply) => {
    const a = admin(p), t = id(req.params["id"]), reasonText = why(body(req as never, ["reason"], ["reason"]));
    const r = await ops.revokeAccessCode(a, t, reasonText);
    if (r.status === "NOT_FOUND") throw new PlatformError("NOT_FOUND", "not found");
    if (r.status === "NO_CODE") throw new PlatformError("CONFLICT", "this trader holds no Access Code", ["no_code"]);
    if (r.status !== "REVOKED") throw new PlatformError("VALIDATION", "the reason was refused", ["reason:INVALID"]);
    return reply.code(200).send({ id: t, status: "REVOKED", sessionsRevoked: r.sessionsRevoked, note: "The Access Code no longer works and every session of the trader ended. They cannot sign in until you issue a new code." });
  });
  // D51: disable = revoke the code (when one is held) THEN suspend. The order fails safe: if suspending fails, the trader still cannot sign in. Re-enabling needs Reactivate and a new code.
  route("POST", "/admin/traders/:id/disable", async (p, req, reply) => {
    const a = admin(p), t = id(req.params["id"]), reasonText = why(body(req as never, ["reason"], ["reason"]));
    if (!(await ops.manages(a, t))) throw new PlatformError("NOT_FOUND", "not found");
    const r = await ops.revokeAccessCode(a, t, reasonText);
    if (r.status === "NOT_FOUND") throw new PlatformError("NOT_FOUND", "not found");
    if (r.status === "INVALID") throw new PlatformError("VALIDATION", "the reason was refused", ["reason:INVALID"]);
    await auth.setActive(p, t as never, false);
    return reply.code(200).send({ id: t, isActive: false, codeRevoked: r.status === "REVOKED", sessionsRevoked: r.sessionsRevoked, note: "The trader is disabled: suspended, with no working Access Code. Re-enabling needs Reactivate and a new Access Code." });
  });
  // D51: correct the trader's display name. The e-mail is not editable here: it is the only address the Access Code is ever sent to.
  route("POST", "/admin/traders/:id/profile", async (p, req, reply) => {
    const a = admin(p), t = id(req.params["id"]), b = body(req as never, ["displayName"], ["displayName"]), name = traderName(b["displayName"]);
    const s = await ops.renameTrader(a, t, name);
    if (s === "NOT_FOUND") throw new PlatformError("NOT_FOUND", "not found");
    if (s === "INVALID") throw new PlatformError("VALIDATION", "invalid field", ["displayName:INVALID"]);
    return reply.code(200).send({ id: t, displayName: name, changed: s === "UPDATED" });
  });
  // D51: activity. One trader's audit history, and the newest onboarding and Access Code events across my traders. Only whitelisted, non-secret facts leave the database.
  route("GET", "/admin/traders/:id/activity", async (p, req) => {
    const a = admin(p), t = id(req.params["id"]), q = query(req as never, ["limit"]) as Record<string, string | undefined>, n = lim(q["limit"], 50);
    if (!(await ops.manages(a, t))) throw new PlatformError("NOT_FOUND", "not found");
    return { traderId: t, events: await ops.activity(a, t, n) };
  });
  // D53: the trader's paper accounts and open paper positions, read-only, for their own administrator; each read is recorded in the trader's activity.
  route("GET", "/admin/traders/:id/portfolio", async (p, req) => {
    const a = admin(p), t = id(req.params["id"]); query(req as never, []);
    if (!(await ops.manages(a, t))) throw new PlatformError("NOT_FOUND", "not found");
    return { traderId: t, ...(await ops.portfolio(a, t)), note: "Paper trading only. Read-only: nothing here can change the trader's accounts, orders or positions. This view is recorded in the trader's activity." };
  });
  route("GET", "/admin/trader-activity", async (p, req) => {
    const a = admin(p), q = query(req as never, ["limit"]) as Record<string, string | undefined>, n = lim(q["limit"], 20);
    if (n > 100) throw new PlatformError("VALIDATION", "limit must be a whole number from 1 to 100", ["limit:INVALID"]);
    return { events: await ops.recentActivity(a, n) };
  });
  // D34: administrators. Only the platform owner (SUPER_ADMIN) sees administrators and pre-authorizes an e-mail; the database doors check the same flag again.
  const superAdmin = (p: Principal): string => { const a = admin(p); if (p.kind !== "user" || !p.roles.includes("SUPER_ADMIN")) throw new PlatformError("FORBIDDEN", "only the platform owner manages administrators"); return a; };
  const invitee = (b: Record<string, unknown>): { email: string; displayName: string | null } => {
    const email = typeof b["email"] === "string" ? b["email"].trim().toLowerCase() : "";
    if (!/^[^@\s]{1,64}@[^@\s]{1,189}$/.test(email) || (b["displayName"] !== undefined && b["displayName"] !== null && (typeof b["displayName"] !== "string" || b["displayName"].trim().length > 80))) throw new PlatformError("VALIDATION", "invalid field", ["email:INVALID"]);
    return { email, displayName: typeof b["displayName"] === "string" && b["displayName"].trim() ? b["displayName"].trim() : null };
  };
  const options = (b: Record<string, unknown>): InvitationOptions => {
    const h = b["expiresInHours"] === undefined ? INVITATION_DEFAULT_HOURS : b["expiresInHours"], send = b["sendEmail"] === undefined ? false : b["sendEmail"];
    if (typeof h !== "number" || !Number.isInteger(h) || h < 1 || h > 720 || typeof send !== "boolean") throw new PlatformError("VALIDATION", "invalid field", ["expiresInHours:INVALID"]);
    return { expiresInHours: h, sendEmail: send };
  };
  route("GET", "/admin/administrators", async (p, req) => { const a = superAdmin(p); query(req as never, []); return { administrators: await ops.administrators(a), invitations: ((await ops.invitations(a)) as Array<{ role: string }>).filter((i) => i.role === "ADMIN"), delivery: ops.deliveryChannel() }; });
  route("POST", "/admin/administrators/invitations", async (p, req, reply) => {
    const a = superAdmin(p), b = body(req as never, ["email", "displayName", "expiresInHours", "sendEmail"], ["email"]), who = invitee(b), o = options(b);
    if (o.sendEmail && !ops.emailDelivery()) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "e-mail delivery is not configured; tell the person yourself", ["email_not_configured"]);
    const r = await ops.inviteAdministrator(a, { ...who, ...o });
    if (!r) throw new PlatformError("CONFLICT", "an account or an open authorization already exists for that e-mail", ["email_taken"]);
    return reply.code(200).send({ invitation: { id: r.id, email: who.email, role: "ADMIN", expiresAt: r.expiresAt }, delivery: r.delivery,
      note: `This e-mail may now create an administrator account (Create account, Administrator): once the person confirms the address, the account is active. ${deliveryNote(r.delivery, "the invitation")}` });
  });
  route("POST", "/admin/invitations/:id/revoke", async (p, req, reply) => { const a = superAdmin(p), i = id(req.params["id"]); body(req as never, []); if (!(await ops.revokeInvitation(a, i))) throw new PlatformError("CONFLICT", "the invitation is not open", ["not_open"]); return reply.code(200).send({ id: i, revoked: true }); });
  // the trader's own view: owner-scoped, the permission is checked before anything is read
  const get = (path: string, perm: Permission, h: (u: string, req: FastifyRequest<{ Params: Record<string, string>; Querystring: Record<string, string>; Body: unknown }>) => Promise<unknown>): void => route("GET", path, async (p, req) => { const u = ownerScope(p); authorize(p, perm, u); return h(u, req); });
  get("/trader/policy", "risk-policy:read", async (u, req) => { query(req as never, []); return { policy: await ops.ownPolicy(u) }; });
  get("/signals", "decisions:read", async (u, req) => {
    const q = query(req as never, ["limit"]) as Record<string, string | undefined>;
    return { signals: await ops.signals(u, lim(q["limit"], 50)), note: "Opportunities your administrator distributed to you. Each is sized with your own capital and risk; nothing is ordered until you approve it." };
  });
}
