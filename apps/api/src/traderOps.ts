import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { listReassignments, reassignRecommendation, accessCodeExpiries, adminCreateTrader, traderPortfolio, createTraderGroup, decideAdminRequest, recentTraderActivity, renameTrader, revokeAccessCode, traderActivity, decideTraderRequest, getOwnTraderPolicy, getTraderPolicyHistory, issueInvitation, listAccountRequests, listDistributions, listInvitations, listTraderGroups, listTraderPolicies, listTraderSignals, managesTrader, markInvitationSent, revokeInvitation, rotateAccessCode, setGroupPolicy, setTraderGroupMember, setTraderPolicy, withUser, type Db } from "@twins/database";
import { hashAccessCode, hashInvitationCode, newAccessCode, newInvitationCode, normaliseAccessCode, normaliseOneTimeCode } from "@twins/auth";
import type { Mailer } from "./mail/notifier.js";
import { MailDeferredError } from "./mail/delivery.js";
import type { Delivery, TraderOps } from "./traderApi.js";

/** D35: how long an administrator pre-authorization stays valid when the owner does not choose (1 hour to 30 days are accepted). */
export const INVITATION_DEFAULT_HOURS = 7 * 24;
type Row = Record<string, unknown>;
const rows = (r: unknown): Row[] => ((r as { rows?: Row[] }).rows ?? []);

/**
 * The database side of the trader-management routes (traderApi.ts). Every read and write is bound to the acting user; the database doors and row-level security decide (migrations 0071, 0072,
 * 0074, 0075). An administrator sees and manages ONLY their own traders and the requests addressed to them; the platform owner sees every trader and the administrator requests.
 */
export function buildTraderOps(db: Db, mailer: Mailer | null = null): TraderOps {
  /** How a message left this server. "LOCAL_OUTBOX" is never reported as delivered to the person: it is a file on this server. */
  const channel = (): Delivery["channel"] => (mailer?.transport === "smtp" ? "SMTP" : "LOCAL_OUTBOX");
  // 25 Nov 2026: a transient failure is retried in the background by the delivery layer (mail/delivery.ts): the caller is told "queued", not "sent" and not "failed".
  const send = async (f: () => Promise<void>): Promise<Delivery> => { if (!mailer) return { channel: "NONE", sent: false }; try { await f(); return { channel: channel(), sent: true }; } catch (e) { return e instanceof MailDeferredError ? { channel: channel(), sent: false, queued: true } : { channel: channel(), sent: false }; } };
  /** A trader-credentials e-mail also says whether the Access Code itself was in it (mail/notifier.ts: off by default over SMTP). */
  const sendCode = async (f: () => Promise<void>): Promise<Delivery> => ({ ...(await send(f)), codeIncluded: mailer?.accessCodeInEmail === true });
  const isOwner = async (a: string): Promise<boolean> => rows(await db.execute(sql`select twins_is_super_admin(${a}::uuid) as s`))[0]?.["s"] === true;
  const ownTraderIds = async (a: string): Promise<Set<string> | null> => (await isOwner(a)) ? null : new Set(rows(await db.execute(sql`select id from users where role = 'TRADER' and owner_admin_id = ${a}::uuid`)).map((r) => String(r["id"])));
  const freshAccess = (): { code: string; hash: string } => { const code = newAccessCode(); return { code, hash: hashAccessCode(normaliseAccessCode(code) as string) }; };
  return {
    emailDelivery: () => mailer !== null,
    deliveryChannel: () => (mailer ? channel() : "NONE"),
    async listTraders(adminId) {
      const own = await ownTraderIds(adminId), pols = new Map((await listTraderPolicies(db, adminId)).map((p) => [p.userId, p] as const)), expiries = await accessCodeExpiries(db, adminId), now = Date.now();
      // D51: the Access Code state comes from the newest code event in the audit trail (ACTIVE when a code is held; REVOKED when the last event was a revocation; NONE when never issued), and
      // the last successful trader sign-in from the same trail. Neither reads a code or a hash.
      const traders = rows(await db.execute(sql`select u.id, u.email, u.display_name, u.is_active, u.created_at, u.updated_at, u.trader_code, u.email_verified_at, u.access_code_issued_at, a.admin_code as owner_admin_code,
          (select e.event_type from audit_events e where e.entity_type = 'user' and e.entity_id = u.id and e.event_type in ('trader.access_code_issued', 'trader.access_code_rotated', 'trader.access_code_revoked') order by e.created_at desc limit 1) as last_code_event,
          (select max(e.created_at) from audit_events e where e.entity_type = 'user' and e.entity_id = u.id and e.event_type = 'auth.trader_login') as last_sign_in
        from users u left join users a on a.id = u.owner_admin_id where u.role = 'TRADER' order by u.created_at, u.id limit 1000`)).filter((r) => own === null || own.has(String(r["id"]))).map((r) => ({
        id: String(r["id"]), email: String(r["email"]), displayName: (r["display_name"] as string | null) ?? null, isActive: r["is_active"] === true, createdAt: new Date(r["created_at"] as string).toISOString(),
        traderId: (r["trader_code"] as string | null) ?? null, adminId: (r["owner_admin_code"] as string | null) ?? null, emailVerified: !!r["email_verified_at"], accessCodeIssuedAt: r["access_code_issued_at"] ? new Date(r["access_code_issued_at"] as string).toISOString() : null, policy: pols.get(String(r["id"])) ?? null,
        accessCodeState: (r["access_code_issued_at"] ? (expiries.has(String(r["id"])) && Date.parse(expiries.get(String(r["id"])) as string) <= now ? "EXPIRED" : "ACTIVE") : r["last_code_event"] === "trader.access_code_revoked" ? "REVOKED" : "NONE") as "ACTIVE" | "EXPIRED" | "REVOKED" | "NONE",
        accessCodeExpiresAt: r["access_code_issued_at"] ? expiries.get(String(r["id"])) ?? null : null,
        lastSignInAt: r["last_sign_in"] ? new Date(r["last_sign_in"] as string).toISOString() : null, updatedAt: r["updated_at"] ? new Date(r["updated_at"] as string).toISOString() : null }));
      return { traders, total: traders.length };
    },
    policyHistory: (adminId, traderId) => getTraderPolicyHistory(db, adminId, traderId, 20),
    setPolicy: (adminId, traderId, p) => setTraderPolicy(db, adminId, traderId, p),
    async distributions(adminId, o) { const own = await ownTraderIds(adminId), all = await listDistributions(db, adminId, o); return own === null ? all : all.filter((d) => own.has(d.userId)); },
    reassign: (adminId, o) => reassignRecommendation(db, adminId, { candidateId: o.candidateId, fromUserId: o.fromTraderId, toUserId: o.toTraderId, reason: o.reason }),
    async reassignments(adminId, o) { const own = await ownTraderIds(adminId), all = await listReassignments(db, adminId, o); return own === null ? all : all.filter((x) => own.has(x.fromUserId) || own.has(x.toUserId)); },
    ownPolicy: (userId) => getOwnTraderPolicy(db, userId),
    signals: (userId, limit) => listTraderSignals(db, userId, limit),
    groups: (a) => listTraderGroups(db, a), createGroup: (a, n, d) => createTraderGroup(db, a, n, d), setMember: (a, g, u, add) => setTraderGroupMember(db, a, g, u, add),
    async groupPolicy(a, g, p) { const gs = await listTraderGroups(db, a); if (!gs.some((x) => x.id === g)) return null; return setGroupPolicy(db, a, g, p); },
    manages: (a, t) => managesTrader(db, a, t),
    // ── D44/D45 account requests ──
    requests: (a) => listAccountRequests(db, a),
    async decideTraderRequest(a, requestId, o) {
      if (!o.approve) {
        const r = await decideTraderRequest(db, a, requestId, { approve: false, reason: o.reason, newUserId: randomUUID(), accessHash: null });
        const delivery = r.status === "REJECTED" && r.email && mailer ? await send(() => mailer.requestDeclined(r.email as string, { kind: "TRADER" })) : null;
        return { status: r.status, traderId: null, accessCode: null, delivery };
      }
      if (!mailer) return { status: "NO_EMAIL", traderId: null, accessCode: null, delivery: null }; // a server with no mail at all refuses before anything is created (unchanged)
      const access = freshAccess(), r = await decideTraderRequest(db, a, requestId, { approve: true, reason: null, newUserId: randomUUID(), accessHash: access.hash });
      if (r.status !== "APPROVED" || !r.email || !r.traderId) return { status: r.status, traderId: null, accessCode: null, delivery: null };
      const adminId = String(rows(await db.execute(sql`select admin_code from users where id = ${a}::uuid`))[0]?.["admin_code"] ?? "");
      return { status: "APPROVED", traderId: r.traderId, accessCode: access.code, delivery: await sendCode(() => mailer.traderCredentials(r.email as string, { name: r.name ?? "", adminId, traderId: r.traderId as string, accessCode: access.code, reissue: false })) };
    },
    async decideAdminRequest(a, requestId, o) {
      const r = await decideAdminRequest(db, a, requestId, { approve: o.approve, reason: o.reason, newUserId: randomUUID() });
      if (r.status === "APPROVED" && r.email && r.adminId) return { status: r.status, adminId: r.adminId, delivery: await send(() => (mailer as Mailer).adminAccountActive(r.email as string, { name: r.name ?? "", adminId: r.adminId as string })) };
      if (r.status === "REJECTED" && r.email) return { status: r.status, adminId: null, delivery: await send(() => (mailer as Mailer).requestDeclined(r.email as string, { kind: "ADMIN" })) };
      return { status: r.status, adminId: null, delivery: null };
    },
    async rotateAccessCode(a, traderUserId, expiresAt = null) {
      if (!mailer) return { status: "NO_EMAIL", traderId: null, accessCode: null, delivery: null };
      const access = freshAccess(), r = await rotateAccessCode(db, a, traderUserId, access.hash, expiresAt);
      if (r.status !== "ISSUED" || !r.email || !r.traderId || !r.adminId) return { status: r.status, traderId: null, accessCode: null, delivery: null };
      return { status: "ISSUED", traderId: r.traderId, accessCode: access.code, delivery: await sendCode(() => mailer.traderCredentials(r.email as string, { name: r.name ?? "", adminId: r.adminId as string, traderId: r.traderId as string, accessCode: access.code, reissue: true, expiresAt })) };
    },
    // ── D51 (migration 0085): direct creation, revocation, name correction and activity ──
    async createTrader(a, o) {
      if (!mailer) return { status: "NO_EMAIL", userId: null, traderId: null, adminId: null, policyVersion: null, accessCode: null, delivery: null }; // the Access Code reaches the trader only by e-mail: refuse before anything exists
      const access = freshAccess(), r = await adminCreateTrader(db, a, { requestId: randomUUID(), newUserId: randomUUID(), email: o.email, name: o.displayName, accessHash: access.hash, policy: o.policy, expiresAt: o.expiresAt ?? null });
      if (r.status !== "CREATED" || !r.userId || !r.traderId || !r.adminId) return { status: r.status, userId: null, traderId: null, adminId: null, policyVersion: null, accessCode: null, delivery: null };
      const created = { status: "CREATED" as const, userId: r.userId, traderId: r.traderId, adminId: r.adminId, policyVersion: r.policyVersion, accessCode: access.code };
      return { ...created, delivery: await sendCode(() => mailer.traderCredentials(o.email, { name: o.displayName, adminId: r.adminId as string, traderId: r.traderId as string, accessCode: access.code, reissue: false, created: true, expiresAt: o.expiresAt ?? null })) };
    },
    revokeAccessCode: (a, t, reason) => revokeAccessCode(db, a, t, reason),
    renameTrader: (a, t, name) => renameTrader(db, a, t, name),
    activity: (a, t, limit) => traderActivity(db, a, t, limit),
    recentActivity: (a, limit) => recentTraderActivity(db, a, limit),
    portfolio: (a, t) => traderPortfolio(db, a, t, 100),
    // ── D34 administrators and the owner's pre-authorizations (ADMIN invitations: no code is shown or used; the e-mail is matched after the person confirms it) ──
    invitations: (a) => listInvitations(db, a),
    async inviteAdministrator(a, o) {
      const code = newInvitationCode(), expiresAt = new Date(Date.now() + o.expiresInHours * 3_600_000);
      const r = await issueInvitation(db, a, { email: o.email, displayName: o.displayName, role: "ADMIN", codeHash: hashInvitationCode(normaliseOneTimeCode(code) as string), expiresAt });
      if (!r) return null;
      const delivery = o.sendEmail && mailer ? await send(() => mailer.adminInvitation(o.email, { expiresAt })) : null;
      if (delivery?.sent) await markInvitationSent(db, a, r.id);
      return { id: r.id, expiresAt: expiresAt.toISOString(), delivery };
    },
    revokeInvitation: (a, i) => revokeInvitation(db, a, i),
    async administrators(a) {
      return withUser(db, a, async (tx) => rows(await (tx as unknown as Pick<Db, "execute">).execute(sql`select id, email, display_name, is_active, created_at, admin_code, twins_is_super_admin(id) as super_admin from users where role = 'ADMIN' order by created_at, id`)).map((r) => ({
        id: String(r["id"]), email: String(r["email"]), displayName: (r["display_name"] as string | null) ?? null, isActive: r["is_active"] === true, superAdmin: r["super_admin"] === true, adminId: (r["admin_code"] as string | null) ?? null, createdAt: new Date(r["created_at"] as string).toISOString() })));
    },
  };
}
