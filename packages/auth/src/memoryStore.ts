import { randomUUID } from "node:crypto";
import type { Role, UserId } from "@twins/types";
import type { AuthStore, CredentialRecord, SessionRecord } from "./service";

/** An administrator's pre-authorization of an e-mail (the SQL store keeps it in trader_invitations, role ADMIN, made through twins_invitation_issue by the platform owner). */
export interface MemoryInvitation { id: string; email: string; createdBy: UserId; expiresAt: Date; acceptedAt: Date | null; revokedAt: Date | null }
/** An account request (the SQL store keeps it in account_requests). */
export interface MemoryRequest { id: string; kind: "TRADER" | "ADMIN"; status: "PENDING_VERIFICATION" | "PENDING_APPROVAL" | "APPROVED" | "REJECTED" | "EXPIRED"; email: string; displayName: string; adminUserId: UserId | null; passwordHash: string | null; verifyHash: string | null; verifyExpiresAt: Date | null; attempts: number; sends: number; lastSentAt: Date | null; verifiedAt: Date | null; createdAt: Date; userId: UserId | null }
interface MemoryChallenge { id: string; purpose: "RESET"; email: string; userId: UserId; secretHash: string; createdAt: Date; expiresAt: Date; consumedAt: Date | null }

/**
 * In-memory AuthStore for tests and local rehearsal. Mirrors the SQL doors' rules (actor must be an active ADMIN, no self-change, last-admin protection; migration 0074's one-time setup and reset
 * links; migration 0075's account requests, Admin IDs, ownership and Access Codes) so unit tests exercise the same behaviour. The database remains the authority: tests/integration/auth/.
 */
export function memoryAuthStore(): AuthStore & {
  users: Map<string, CredentialRecord>; sessions: Map<string, SessionRecord>; invitations: Map<string, MemoryInvitation>; challenges: Map<string, MemoryChallenge>;
  setup: { completed: boolean; codeHash: string | null; codeExpiresAt: Date | null; attempts: number };
  requests: Map<string, MemoryRequest>; traderCodes: Map<string, string>; adminCodes: Map<string, string>; accessHashes: Map<string, { hash: string; issuedAt: Date }>; verified: Map<string, Date>;
  addInvitation(i: { email: string; createdBy: UserId; expiresAt: Date }): MemoryInvitation;
  /** What the approval door does (tests of sign-in): the trader account for an approved request, with this Access Code hash. */
  approveTraderRequest(requestId: string, actorId: UserId, accessHash: string): { userId: UserId; traderCode: string } | null;
} {
  const users = new Map<string, CredentialRecord>(), sessions = new Map<string, SessionRecord>(), failures = new Map<string, Date[]>();
  const invitations = new Map<string, MemoryInvitation>(), challenges = new Map<string, MemoryChallenge>(), traderCodes = new Map<string, string>(), adminCodes = new Map<string, string>(), verified = new Map<string, Date>();
  const requests = new Map<string, MemoryRequest>(), accessHashes = new Map<string, { hash: string; issuedAt: Date }>();
  const setup = { completed: false, codeHash: null as string | null, codeExpiresAt: null as Date | null, attempts: 0 };
  const activeAdmins = (): number => [...users.values()].filter((u) => u.role === "ADMIN" && u.isActive).length;
  const actorOk = (actorId: UserId, targetId: UserId): boolean => { const a = users.get(actorId); return !!a && a.isActive && a.role === "ADMIN" && actorId !== targetId; };
  const emailTaken = (e: string): boolean => [...users.values()].some((x) => x.email === e);
  let codeSeq = 0;
  const newTraderCode = (): string => { codeSeq += 1; const s = String(codeSeq).padStart(8, "0"); return `TRD-${s.slice(0, 4)}-${s.slice(4)}`; };
  const newAdminCode = (): string => { codeSeq += 1; const s = String(codeSeq).padStart(8, "0"); return `ADM-${s.slice(0, 4)}-${s.slice(4)}`; };
  const openRequest = (e: string): boolean => [...requests.values()].some((r) => r.email === e && (r.status === "PENDING_VERIFICATION" || r.status === "PENDING_APPROVAL"));
  /** Migration 0076, mirrored: closes the unverified requests for an address that `which` selects (EXPIRED, password and code hashes erased). */
  const closeUnverified = (e: string, which: (r: MemoryRequest) => boolean): void => { for (const r of requests.values()) if (r.email === e && r.status === "PENDING_VERIFICATION" && which(r)) { r.status = "EXPIRED"; r.passwordHash = null; r.verifyHash = null; } };
  const platformOwner = (): UserId | null => [...users.values()].find((u) => u.role === "ADMIN" && u.isActive && u.isSuperAdmin)?.id ?? null;
  const isSuper = (id: UserId | null): boolean => { const u = id ? users.get(id) : undefined; return !!u && u.isActive && u.role === "ADMIN" && u.isSuperAdmin === true; };
  return {
    users, sessions, invitations, challenges, setup, traderCodes, adminCodes, accessHashes, verified, requests,
    addInvitation(i) { const r: MemoryInvitation = { id: randomUUID(), email: i.email, createdBy: i.createdBy, expiresAt: i.expiresAt, acceptedAt: null, revokedAt: null }; invitations.set(r.id, r); return r; },
    approveTraderRequest(requestId, actorId, accessHash) {
      const r = requests.get(requestId); if (!r || r.kind !== "TRADER" || r.status !== "PENDING_APPROVAL" || r.adminUserId !== actorId || emailTaken(r.email)) return null;
      const u: CredentialRecord = { id: randomUUID() as UserId, email: r.email, passwordHash: "!access-code-only", displayName: r.displayName, role: "TRADER", isActive: true, isSuperAdmin: false, ownerAdminId: actorId };
      users.set(u.id, u); const tc = newTraderCode(); traderCodes.set(u.id, tc); accessHashes.set(u.id, { hash: accessHash, issuedAt: new Date() }); r.status = "APPROVED"; r.userId = u.id;
      return { userId: u.id, traderCode: tc };
    },
    async findUserByEmail(email) { const u = [...users.values()].find((x) => x.email === email && x.role === "ADMIN"); return u ? { ...u } : null; }, // D47: like twins_auth_credential, administrators only
    async findUserById(id) { const u = users.get(id); if (!u) return null; const { passwordHash: _hidden, ...profile } = u; return profile; }, // like the SQL store: a profile never carries the hash
    async createUser(u) {
      if (u.role === "ADMIN" && u.actorId === null && (setup.completed || [...users.values()].some((x) => x.role === "ADMIN"))) return null;
      if (emailTaken(u.email)) return null;
      const r: CredentialRecord = { id: randomUUID() as UserId, email: u.email, passwordHash: u.passwordHash, displayName: u.displayName, role: u.role, isActive: true, isSuperAdmin: u.role === "ADMIN" && u.actorId === null }; /* D28: the bootstrapped first administrator is the platform owner */
      if (r.role === "TRADER") r.ownerAdminId = u.actorId ?? platformOwner();
      users.set(r.id, r); if (r.role === "TRADER") traderCodes.set(r.id, newTraderCode()); else adminCodes.set(r.id, newAdminCode()); if (r.isSuperAdmin) setup.completed = true; return r;
    },
    async countActiveAdmins() { return activeAdmins(); },
    async setPasswordHash(id, h) { const u = users.get(id); if (u) u.passwordHash = h; },
    async replacePasswordHash(id, expected, next) { const u = users.get(id); if (!u || u.passwordHash !== expected) return false; u.passwordHash = next; return true; },
    async setRole(actorId: UserId, targetId: UserId, role: Role) { const t = users.get(targetId); if (!t || !actorOk(actorId, targetId)) return false; if (t.role === "ADMIN" && role !== "ADMIN" && t.isActive && activeAdmins() <= 1) return false; t.role = role; if (role === "TRADER") { if (!traderCodes.has(t.id)) traderCodes.set(t.id, newTraderCode()); t.ownerAdminId ??= actorId; } else if (!adminCodes.has(t.id)) adminCodes.set(t.id, newAdminCode()); return true; },
    async setActive(actorId, targetId, active) { const t = users.get(targetId); if (!t || !actorOk(actorId, targetId)) return false; if (t.role === "TRADER" && t.ownerAdminId && t.ownerAdminId !== actorId && !isSuper(actorId)) return false; if (!active && t.role === "ADMIN" && t.isActive && activeAdmins() <= 1) return false; t.isActive = active; return true; },
    // ── migration 0074, mirrored ──
    async setupOpen() { return !setup.completed && ![...users.values()].some((x) => x.role === "ADMIN"); },
    async completeSetup(codeHash, email, hash, name) {
      if (setup.completed || [...users.values()].some((x) => x.role === "ADMIN") || !setup.codeHash || !setup.codeExpiresAt || setup.codeExpiresAt.getTime() <= Date.now() || setup.attempts >= 5) return null;
      if (setup.codeHash !== codeHash) { setup.attempts += 1; return null; }
      if (emailTaken(email)) return null;
      const r: CredentialRecord = { id: randomUUID() as UserId, email, passwordHash: hash, displayName: name, role: "ADMIN", isActive: true, isSuperAdmin: true };
      users.set(r.id, r); adminCodes.set(r.id, newAdminCode()); setup.completed = true; setup.codeHash = null; setup.codeExpiresAt = null; return r.id;
    },
    // ── migration 0075, mirrored ──
    async createTraderRequest(id, adminCode, email, name) {
      const adm = [...adminCodes.entries()].find(([, c]) => c === adminCode)?.[0], a = adm ? users.get(adm) : undefined;
      if (!a || a.role !== "ADMIN" || !a.isActive) return "ADMIN_UNKNOWN";
      closeUnverified(email, (r) => !r.verifyExpiresAt || r.verifyExpiresAt.getTime() <= Date.now() || r.createdAt.getTime() < Date.now() - 86_400_000); // 0076: a dead unverified request holds nothing
      if (emailTaken(email) || openRequest(email)) return "DUPLICATE";
      requests.set(id, { id, kind: "TRADER", status: "PENDING_APPROVAL", email, displayName: name, adminUserId: a.id, passwordHash: null, verifyHash: null, verifyExpiresAt: null, attempts: 0, sends: 0, lastSentAt: null, verifiedAt: null, createdAt: new Date(), userId: null });
      return "CREATED";
    },
    async createAdminRequest(r) {
      if (emailTaken(r.email) || [...requests.values()].some((x) => x.email === r.email && x.status === "PENDING_APPROVAL")) return "DUPLICATE";
      closeUnverified(r.email, () => true); // 0076: a new administrator request replaces an unverified one
      requests.set(r.id, { id: r.id, kind: "ADMIN", status: "PENDING_VERIFICATION", email: r.email, displayName: r.displayName, adminUserId: null, passwordHash: r.passwordHash, verifyHash: r.secretHash, verifyExpiresAt: r.expiresAt, attempts: 0, sends: 1, lastSentAt: new Date(), verifiedAt: null, createdAt: new Date(), userId: null });
      return "CREATED";
    },
    async resendAdminRequest(id, secretHash, expiresAt) {
      const r = requests.get(id); if (!r || r.kind !== "ADMIN" || r.status !== "PENDING_VERIFICATION" || r.attempts >= 10) return { status: "INVALID", email: null };
      if (r.sends >= 5 || (r.lastSentAt && r.lastSentAt.getTime() > Date.now() - 60_000)) return { status: "TOO_SOON", email: null };
      r.verifyHash = secretHash; r.verifyExpiresAt = expiresAt; r.sends += 1; r.lastSentAt = new Date(); return { status: "SENT", email: r.email };
    },
    async verifyAdminRequest(id, secretHash, newUserId) {
      const none = { adminCode: null, email: null }, r = requests.get(id);
      if (!r || r.kind !== "ADMIN" || r.status !== "PENDING_VERIFICATION" || !r.verifyExpiresAt || r.verifyExpiresAt.getTime() <= Date.now() || r.attempts >= 10) return { status: "INVALID", ...none };
      if (r.verifyHash !== secretHash) { r.attempts += 1; if (r.attempts >= 10) { r.status = "EXPIRED"; r.passwordHash = null; return { status: "LOCKED", ...none }; } return { status: "WRONG_CODE", ...none }; }
      r.verifiedAt = new Date(); r.verifyHash = null;
      const inv = [...invitations.values()].find((i) => i.email === r.email && !i.acceptedAt && !i.revokedAt && i.expiresAt.getTime() > Date.now() && isSuper(i.createdBy));
      if (inv && r.passwordHash && !emailTaken(r.email)) {
        const u: CredentialRecord = { id: newUserId as UserId, email: r.email, passwordHash: r.passwordHash, displayName: r.displayName, role: "ADMIN", isActive: true, isSuperAdmin: false };
        users.set(u.id, u); const ac = newAdminCode(); adminCodes.set(u.id, ac); verified.set(u.id, new Date()); inv.acceptedAt = new Date(); r.status = "APPROVED"; r.userId = u.id; r.passwordHash = null;
        return { status: "APPROVED", adminCode: ac, email: r.email };
      }
      r.status = "PENDING_APPROVAL"; return { status: "PENDING_APPROVAL", adminCode: null, email: r.email };
    },
    async traderAccessCheck(adminCode, traderCode, accessHash) {
      const id = [...traderCodes.entries()].find(([, c]) => c === traderCode)?.[0], t = id ? users.get(id) : undefined, owner = t?.ownerAdminId ? adminCodes.get(t.ownerAdminId) : undefined, h = id ? accessHashes.get(id) : undefined;
      if (!t || t.role !== "TRADER" || !t.isActive || owner !== adminCode || !h || h.hash !== accessHash) return null;
      if (!verified.has(t.id)) verified.set(t.id, new Date());
      return t.id;
    },
    async startPasswordReset(id, email, secretHash, expiresAt) {
      const u = [...users.values()].find((x) => x.email === email && x.isActive && x.role === "ADMIN"); if (!u) return false; // D47: administrators only
      const hourAgo = Date.now() - 3_600_000, mine = [...challenges.values()].filter((c) => c.userId === u.id && c.purpose === "RESET");
      if (mine.filter((c) => c.createdAt.getTime() > hourAgo).length >= 3) return false;
      for (const c of mine) if (!c.consumedAt) c.consumedAt = new Date();
      challenges.set(id, { id, purpose: "RESET", email, userId: u.id, secretHash, createdAt: new Date(), expiresAt, consumedAt: null });
      return true;
    },
    async lookupPasswordReset(h) { const c = [...challenges.values()].find((x) => x.secretHash === h && x.purpose === "RESET"); const u = c?.userId ? users.get(c.userId) : undefined; return c && !c.consumedAt && c.expiresAt.getTime() > Date.now() && u?.isActive ? c.email : null; },
    async completePasswordReset(h, hash) {
      const c = [...challenges.values()].find((x) => x.secretHash === h && x.purpose === "RESET"), u = c?.userId ? users.get(c.userId) : undefined;
      if (!c || c.consumedAt || c.expiresAt.getTime() <= Date.now() || !u || !u.isActive || u.role !== "ADMIN") return null;
      u.passwordHash = hash; if (!verified.has(u.id)) verified.set(u.id, new Date());
      for (const x of challenges.values()) if (x.userId === u.id && x.purpose === "RESET" && !x.consumedAt) x.consumedAt = new Date();
      for (const s of sessions.values()) if (s.userId === u.id && !s.revokedAt) s.revokedAt = new Date();
      return u.id;
    },
    async accountFacts(id) { const u = users.get(id); return u ? { traderCode: traderCodes.get(id) ?? null, emailVerifiedAt: verified.get(id) ?? null, adminCode: adminCodes.get(id) ?? null, ownerAdminCode: u.ownerAdminId ? adminCodes.get(u.ownerAdminId) ?? null : null, accessCodeIssuedAt: accessHashes.get(id)?.issuedAt ?? null } : null; },
    async createSession(s) { const r: SessionRecord = { id: randomUUID(), userId: s.userId, tokenHash: s.tokenHash, createdAt: s.createdAt, expiresAt: s.expiresAt, revokedAt: null, lastSeenAt: null }; sessions.set(r.id, r); return r; },
    async findSessionByTokenHash(h) { return [...sessions.values()].find((s) => s.tokenHash === h) ?? null; },
    async touchSession(id, expiresAt, seenAt) { const s = sessions.get(id); if (s) { s.expiresAt = expiresAt; s.lastSeenAt = seenAt; } },
    async revokeSession(id, at) { const s = sessions.get(id); if (s && !s.revokedAt) s.revokedAt = at; },
    async revokeUserSessions(userId, at, except) { let n = 0; for (const s of sessions.values()) if (s.userId === userId && s.id !== except && !s.revokedAt) { s.revokedAt = at; n++; } return n; },
    async recordLoginFailure(key, at) { failures.set(key, [...(failures.get(key) ?? []), at]); },
    async countLoginFailures(key, since) { return (failures.get(key) ?? []).filter((d) => d >= since).length; },
    async clearLoginFailures(key) { failures.delete(key); },
  };
}
