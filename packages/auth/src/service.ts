import { randomUUID } from "node:crypto";
import { PlatformError, ROLES, type Principal, type Role, type UserId } from "@twins/types";
import { HashingBusyError, hashPassword, needsRehash, passwordProblems, verifyPassword, DEFAULT_SCRYPT, type ScryptParams } from "./password";
import { failureKey, hashAccessCode, hashEmailCode, hashResetToken, hashSessionToken, hashSetupCode, looksLikeEmailCode, looksLikeResetToken, looksLikeSessionToken, newEmailCode, newResetToken, newSessionToken, normaliseAccessCode, normaliseAdminId, normaliseOneTimeCode, normaliseTraderId, traderFailureKey } from "./tokens";

/**
 * The authentication and account service (Stage 01, ADR-003). It owns: registration, login, sessions (renewal, expiry, revocation), password change, and privileged role / active changes.
 * Rules that cannot be bypassed from any route:
 *  - a role is NEVER taken from a request by ordinary registration or profile calls; only an ADMIN, acting on someone else, can change a role or an active flag (G-13);
 *  - the last active ADMIN can never be demoted or deactivated;
 *  - failures are generic ("invalid credentials"): unknown user, wrong password and inactive user are indistinguishable, and cost the same time;
 *  - every security-relevant event is sent to the audit sink; no password, hash or token is ever placed in an event or error.
 */
/** A user as every path except sign-in sees it: never the password hash (R2 closure D-R2-4). */
export interface UserRecord { id: UserId; email: string; displayName: string | null; role: Role; isActive: boolean; /** D28: an ADMIN carrying the platform-owner flag (table platform_super_admins). */ isSuperAdmin?: boolean; /** D42: the administrator a TRADER belongs to. */ ownerAdminId?: UserId | null }
/** The only shape that carries the stored hash: returned solely by the exact e-mail credential lookup (the SQL store reads it through twins_auth_credential). */
export interface CredentialRecord extends UserRecord { passwordHash: string }
export interface PublicUser { id: UserId; email: string; displayName: string | null; role: Role; isActive: boolean }
export interface SessionRecord { id: string; userId: UserId; tokenHash: string; createdAt: Date; expiresAt: Date; revokedAt: Date | null; lastSeenAt: Date | null }
export interface AuthEvent { type: string; actorId: UserId | null; targetId: UserId | null; detail: Record<string, string | number | boolean | null> }

/** Persistence. The SQL implementation (packages/database authStore) performs role and active changes only through SECURITY DEFINER functions that re-check the rules in the database. */
export interface AuthStore {
  /** Sign-in credential lookup: one exact, normalised e-mail -> at most one record WITH the stored hash. The only method that returns a hash. */
  findUserByEmail(email: string): Promise<CredentialRecord | null>;
  /** Profile lookup: never the hash. */
  findUserById(id: UserId): Promise<UserRecord | null>;
  /** Returns null when the email already exists (never throws for a duplicate). */
  createUser(u: { email: string; passwordHash: string; displayName: string | null; role: Role; actorId: UserId | null }): Promise<UserRecord | null>;
  countActiveAdmins(): Promise<number>;
  /** The user's OWN password change: the SQL store refuses unless `userId` is the user bound to the transaction (the request's own session). */
  setPasswordHash(userId: UserId, passwordHash: string): Promise<void>;
  /** Compare-and-swap (R1-B): replaces the hash ONLY if the stored hash still equals `expected`; returns whether it did. Used for the upgrade on login, so a password changed meanwhile is never overwritten. */
  replacePasswordHash(userId: UserId, expected: string, next: string): Promise<boolean>;
  /** Privileged change: the store must enforce actor-is-active-ADMIN, actor != target and last-admin protection itself (the SQL door does); returns false when refused. */
  setRole(actorId: UserId, targetId: UserId, role: Role): Promise<boolean>;
  setActive(actorId: UserId, targetId: UserId, active: boolean): Promise<boolean>;
  // ── D34-D38 (migration 0074). Optional so a store without them fails closed: the service refuses the operation. The SQL store calls one SECURITY DEFINER door each. ──
  /** The ONE-TIME first-administrator setup is open (no administrator at all, setup never completed). */
  setupOpen?(): Promise<boolean>;
  /** Completes the setup with the operator's code (hash): creates the first ADMIN as SUPER_ADMIN and closes the setup for good. Null when closed, the code is wrong, expired or out of tries. */
  completeSetup?(codeHash: string, email: string, passwordHash: string, displayName: string | null): Promise<UserId | null>;
  // ── D41-D46 (migration 0075): account requests and trader sign-in with an Access Code ──
  /** A TRADER request (Admin ID, e-mail, name) waiting for that administrator. 'DUPLICATE': the e-mail has an account or an open request (the service answers as for 'CREATED'). */
  createTraderRequest?(id: string, adminCode: string, email: string, displayName: string): Promise<"CREATED" | "ADMIN_UNKNOWN" | "DUPLICATE" | "TOO_MANY" | "INVALID">;
  /** An ADMIN request with the person's own password hash, waiting for its e-mail code. */
  createAdminRequest?(r: { id: string; email: string; displayName: string; passwordHash: string; secretHash: string; expiresAt: Date }): Promise<"CREATED" | "DUPLICATE" | "INVALID">;
  resendAdminRequest?(id: string, secretHash: string, expiresAt: Date): Promise<{ status: "SENT" | "TOO_SOON" | "INVALID"; email: string | null }>;
  /** The e-mail code: PENDING_APPROVAL (the platform owner decides), or APPROVED at once when the owner has an open invitation for that e-mail (the account then exists). */
  verifyAdminRequest?(id: string, secretHash: string, newUserId: string): Promise<{ status: "APPROVED" | "PENDING_APPROVAL" | "WRONG_CODE" | "LOCKED" | "INVALID"; adminCode: string | null; email: string | null }>;
  /** Trader sign-in: the user id of the ACTIVE trader with that Trader ID, belonging to the administrator with that Admin ID, whose Access Code hash matches; null otherwise. */
  traderAccessCheck?(adminCode: string, traderCode: string, accessHash: string): Promise<UserId | null>;
  startPasswordReset?(challengeId: string, email: string, secretHash: string, expiresAt: Date): Promise<boolean>;
  lookupPasswordReset?(secretHash: string): Promise<string | null>;
  /** Spends the reset link: the new hash, every session revoked, every other open link closed. */
  completePasswordReset?(secretHash: string, passwordHash: string): Promise<UserId | null>;
  /** The account's public facts: its Trader ID or Admin ID, its administrator's Admin ID (a trader), when its e-mail was verified and when its Access Code was issued. */
  accountFacts?(id: UserId): Promise<{ traderCode: string | null; emailVerifiedAt: Date | null; adminCode?: string | null; ownerAdminCode?: string | null; accessCodeIssuedAt?: Date | null } | null>;
  createSession(s: { userId: UserId; tokenHash: string; createdAt: Date; expiresAt: Date }): Promise<SessionRecord>;
  findSessionByTokenHash(hash: string): Promise<SessionRecord | null>;
  touchSession(id: string, expiresAt: Date, seenAt: Date): Promise<void>;
  revokeSession(id: string, at: Date): Promise<void>;
  revokeUserSessions(userId: UserId, at: Date, exceptSessionId?: string): Promise<number>;
  recordLoginFailure(key: string, at: Date): Promise<void>;
  countLoginFailures(key: string, since: Date): Promise<number>;
  clearLoginFailures(key: string): Promise<void>;
}
export type AuditSink = (e: AuthEvent) => Promise<void>;
/**
 * E-mail the authentication service sends (D36). The implementation (apps/api/src/mail) builds every link from the configured public origin, never from a request. Without a notifier, registration and
 * password recovery are unavailable (they need a verified e-mail) and the service says so; sign-in, sessions and password change keep working.
 */
export interface AuthNotifier {
  /** How messages leave: "smtp" (handed to a mail server) or "outbox" (written to this server's private folder: they have NOT reached anyone's inbox). Omitted: a real transport. */
  readonly transport?: "smtp" | "outbox";
  /** The 6-digit code that confirms an administrator request's e-mail. */
  registrationCode(to: string, code: string, ctx: { minutes: number }): Promise<void>;
  passwordReset(to: string, token: string, ctx: { minutes: number }): Promise<void>;
  passwordChanged(to: string): Promise<void>;
  /** D44: someone asked for an account with this address, which already has one or an open request; nothing was created. */
  duplicateRequest(to: string): Promise<void>;
  /** D45: an administrator account is active (approved by the platform owner, or by the owner's invitation): its Admin ID. */
  adminAccountActive(to: string, ctx: { name: string; adminId: string }): Promise<void>;
  /** 25 Nov 2026: an administrator suspended (active false) or reactivated (true) this account. Optional: a notifier without it simply sends nothing. */
  accountStatusChanged?(to: string, ctx: { active: boolean; role: "ADMIN" | "TRADER" }): Promise<void>;
}

export interface AuthConfig {
  /** Ordinary self-registration. Default false: a private platform creates users through an ADMIN. */
  registrationOpen: boolean;
  sessionIdleSeconds: number; sessionMaxSeconds: number;
  maxLoginFailures: number; lockoutSeconds: number;
  scrypt: ScryptParams;
}
export const DEFAULT_AUTH_CONFIG: AuthConfig = { registrationOpen: false, sessionIdleSeconds: 60 * 60 * 8, sessionMaxSeconds: 60 * 60 * 24 * 7, maxLoginFailures: 5, lockoutSeconds: 15 * 60, scrypt: DEFAULT_SCRYPT };

export interface AuthDeps { store: AuthStore; audit: AuditSink; now?: () => Date; config?: Partial<AuthConfig>; notifier?: AuthNotifier; /** Best-effort background work (a notification e-mail): failures are reported here, never to the caller. */ onBackgroundError?: (what: string) => void }
export const REGISTRATION_CODE_MINUTES = 10, RESET_LINK_MINUTES = 30;
export interface Authenticated { principal: Principal; user: PublicUser; sessionId: string }
export interface LoginResult { token: string; expiresAt: Date; user: PublicUser }

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const publicUser = (u: UserRecord): PublicUser => ({ id: u.id, email: u.email, displayName: u.displayName, role: u.role, isActive: u.isActive });
export const normaliseEmail = (e: string): string => e.trim().toLowerCase();
const generic = (): PlatformError => new PlatformError("UNAUTHENTICATED", "invalid credentials");
const busy = (): PlatformError => new PlatformError("DEPENDENCY_UNAVAILABLE", "sign-in is busy, try again shortly", ["hashing_busy"]);
const DUMMY_HASH_PW = "dummy-password-for-timing-equalisation";

export class AuthService {
  private readonly store: AuthStore; private readonly audit: AuditSink; private readonly now: () => Date; readonly config: AuthConfig;
  private readonly notifier: AuthNotifier | null; private readonly onBackgroundError: (what: string) => void;
  private dummy: Promise<string> | null = null;
  constructor(d: AuthDeps) { this.store = d.store; this.audit = d.audit; this.now = d.now ?? (() => new Date()); this.config = { ...DEFAULT_AUTH_CONFIG, ...d.config }; this.notifier = d.notifier ?? null; this.onBackgroundError = d.onBackgroundError ?? (() => undefined); }
  /**
   * What this server can do for a person who is not signed in. Nothing here names an account. `emailOutbox`: e-mail is written to this server's local outbox instead of being delivered, so a
   * page must never say a code or a link "was sent to you" (D48: the person asks whoever runs the server).
   */
  async capabilities(): Promise<{ setupOpen: boolean; emailDelivery: boolean; emailOutbox: boolean }> {
    return { setupOpen: this.store.setupOpen ? await this.store.setupOpen() : false, emailDelivery: this.notifier !== null, emailOutbox: this.notifier?.transport === "outbox" };
  }
  private background(what: string, p: Promise<unknown>): void { p.catch(() => this.onBackgroundError(what)); }
  private async hashNew(password: string): Promise<string> { try { return await hashPassword(password, this.config.scrypt); } catch (e) { if (e instanceof HashingBusyError) throw busy(); throw e; } }
  private needsMail(): AuthNotifier { if (!this.notifier) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "e-mail delivery is not configured on this server; ask your administrator", ["email_not_configured"]); return this.notifier; }
  private dummyHash(): Promise<string> { return (this.dummy ??= hashPassword(DUMMY_HASH_PW, this.config.scrypt)); }
  private principalOf(u: UserRecord): Principal { return { kind: "user", userId: u.id, roles: u.role === "ADMIN" && u.isSuperAdmin ? ["ADMIN", "SUPER_ADMIN"] : [u.role] }; }
  /** D28: only a SUPER_ADMIN creates, promotes, demotes, suspends or reactivates an administrator. The SQL doors repeat the rule (migration 0071). */
  private requireSuperAdmin(actor: Principal | null): void { if (!actor || actor.kind !== "user" || !actor.roles.includes("SUPER_ADMIN")) throw new PlatformError("FORBIDDEN", "only the platform owner can manage administrators"); }
  private requireAdmin(actor: Principal | null): UserId {
    if (actor === null) throw new PlatformError("UNAUTHENTICATED", "authentication required");
    if (actor.kind !== "user" || !actor.roles.includes("ADMIN")) throw new PlatformError("FORBIDDEN", "not permitted");
    return actor.userId;
  }
  private validateNew(email: string, password: string): string {
    const e = normaliseEmail(email);
    if (!EMAIL.test(e)) throw new PlatformError("VALIDATION", "a valid email is required");
    const problems = passwordProblems(password, e);
    if (problems.length) throw new PlatformError("VALIDATION", "password does not meet the policy", problems);
    return e;
  }
  private async create(email: string, password: string, displayName: string | null, role: Role, actorId: UserId | null, event: string): Promise<PublicUser> {
    const e = this.validateNew(email, password);
    const u = await this.store.createUser({ email: e, passwordHash: await hashPassword(password, this.config.scrypt), displayName: displayName?.trim().slice(0, 80) || null, role, actorId });
    if (!u) throw new PlatformError("CONFLICT", "that email is already registered");
    await this.audit({ type: event, actorId, targetId: u.id, detail: { role } });
    return publicUser(u);
  }

  /**
   * D37: the ONE-TIME first-administrator setup. The operator's setup code (issued on the server, shown once) proves the person at the keyboard runs this server; the database checks it (at most
   * five tries a code), creates the first ADMIN as the SUPER_ADMIN and closes the setup for good, in one transaction. Every refusal is the same answer.
   */
  async completeSetup(i: { setupCode: string; email: string; password: string; displayName?: string | null }): Promise<{ email: string }> {
    const closed = (): PlatformError => new PlatformError("NOT_FOUND", "the setup is closed, or the setup code is not valid");
    if (!this.store.completeSetup || !this.store.setupOpen || !(await this.store.setupOpen())) throw closed();
    const e = this.validateNew(i.email, i.password), code = normaliseOneTimeCode(i.setupCode);
    const hash = await this.hashNew(i.password);
    if (!code) throw closed();
    const id = await this.store.completeSetup(hashSetupCode(code), e, hash, i.displayName?.trim().slice(0, 80) || null);
    if (!id) throw closed();
    return { email: e };
  }

  /**
   * D44: a TRADER asks for an account: the Admin ID of the administrator they trade under, their name and their e-mail. Nothing is activated and no Trader ID or Access Code exists until
   * that administrator approves. An unknown or inactive Admin ID is refused plainly (traders are given the ID by their administrator). An e-mail that already has an account or an open
   * request gets exactly the same answer as a new one (no enumeration); the address owner is told by e-mail instead.
   */
  async requestTraderAccount(i: { adminId: string; displayName: string; email: string }): Promise<{ status: "PENDING_APPROVAL" }> {
    if (!this.store.createTraderRequest) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "account requests are not available", ["requests_unavailable"]);
    const name = typeof i.displayName === "string" ? i.displayName.trim() : "", e = normaliseEmail(typeof i.email === "string" ? i.email : "");
    if (name.length < 1 || name.length > 80) throw new PlatformError("VALIDATION", "your name is required (at most 80 characters)", ["displayName:REQUIRED"]);
    if (!EMAIL.test(e)) throw new PlatformError("VALIDATION", "a valid email is required", ["email:INVALID"]);
    const unknown = (): PlatformError => new PlatformError("NOT_FOUND", "this Admin ID is not recognised; check it with your administrator", ["admin_id_unknown"]);
    const adminCode = normaliseAdminId(i.adminId); if (!adminCode) throw unknown();
    const r = await this.store.createTraderRequest(randomUUID(), adminCode, e, name);
    if (r === "ADMIN_UNKNOWN") throw unknown();
    if (r === "TOO_MANY") throw new PlatformError("RATE_LIMITED", "this administrator has too many requests waiting; try again later", ["rate_limited"]);
    if (r === "INVALID") throw new PlatformError("VALIDATION", "the request was not accepted", ["request:INVALID"]);
    if (r === "DUPLICATE" && this.notifier) { const n = this.notifier; this.background("duplicate_request_email", n.duplicateRequest(e)); }
    return { status: "PENDING_APPROVAL" };
  }
  /**
   * D45: an ADMINISTRATOR asks for an account: name, e-mail and their own password (12+ characters). The e-mail is confirmed with a 6-digit code first; the request then waits for the platform
   * owner (or is approved at once by the owner's open invitation for that e-mail). Never a platform owner: that is the one-time setup's alone. Duplicates answer like new requests.
   */
  async requestAdminAccount(i: { displayName: string; email: string; password: string }): Promise<{ requestId: string; email: string; expiresAt: Date }> {
    const mail = this.needsMail();
    if (!this.store.createAdminRequest) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "account requests are not available", ["requests_unavailable"]);
    const name = typeof i.displayName === "string" ? i.displayName.trim() : "";
    if (name.length < 1 || name.length > 80) throw new PlatformError("VALIDATION", "your name is required (at most 80 characters)", ["displayName:REQUIRED"]);
    const e = this.validateNew(i.email, i.password), hash = await this.hashNew(i.password);
    const id = randomUUID(), code = newEmailCode(), expiresAt = new Date(this.now().getTime() + REGISTRATION_CODE_MINUTES * 60_000);
    const r = await this.store.createAdminRequest({ id, email: e, displayName: name, passwordHash: hash, secretHash: hashEmailCode(id, code), expiresAt });
    if (r === "INVALID") throw new PlatformError("VALIDATION", "the request was not accepted", ["request:INVALID"]);
    if (r === "DUPLICATE") { this.background("duplicate_request_email", mail.duplicateRequest(e)); return { requestId: id, email: e, expiresAt }; }
    try { await mail.registrationCode(e, code, { minutes: REGISTRATION_CODE_MINUTES }); }
    catch { throw new PlatformError("DEPENDENCY_UNAVAILABLE", "the verification e-mail could not be sent; try again shortly", ["email_send_failed"]); }
    return { requestId: id, email: e, expiresAt };
  }
  /** A new e-mail code for an administrator request (at most 5, a minute apart). The earlier code stops working; wrong attempts are NOT reset. */
  async resendAdminCode(requestId: string): Promise<{ expiresAt: Date }> {
    const mail = this.needsMail(), gone = (): PlatformError => new PlatformError("NOT_FOUND", "this request has expired or is complete; start again", ["request_not_open"]);
    if (!this.store.resendAdminRequest || !UUID_RE.test(requestId)) throw gone();
    const code = newEmailCode(), expiresAt = new Date(this.now().getTime() + REGISTRATION_CODE_MINUTES * 60_000);
    const r = await this.store.resendAdminRequest(requestId, hashEmailCode(requestId, code), expiresAt);
    if (r.status === "TOO_SOON") throw new PlatformError("RATE_LIMITED", "wait a minute before asking for another code (at most 5 codes)", ["rate_limited"]);
    if (r.status !== "SENT" || !r.email) throw gone();
    try { await mail.registrationCode(r.email, code, { minutes: REGISTRATION_CODE_MINUTES }); }
    catch { throw new PlatformError("DEPENDENCY_UNAVAILABLE", "the verification e-mail could not be sent; try again shortly", ["email_send_failed"]); }
    return { expiresAt };
  }
  /** The e-mail code of an administrator request: the request then waits for the platform owner, or (the owner's invitation) the administrator account is active at once. */
  async verifyAdminRequest(requestId: string, code: string): Promise<{ status: "PENDING_APPROVAL" | "ACTIVE"; adminId: string | null }> {
    const gone = (): PlatformError => new PlatformError("NOT_FOUND", "this request has expired or is complete; start again", ["request_not_open"]);
    if (!this.store.verifyAdminRequest || !UUID_RE.test(requestId)) throw gone();
    if (!looksLikeEmailCode(code)) throw new PlatformError("VALIDATION", "enter the 6-digit code from the e-mail", ["code:INVALID"]);
    const r = await this.store.verifyAdminRequest(requestId, hashEmailCode(requestId, code), randomUUID());
    if (r.status === "WRONG_CODE") throw new PlatformError("VALIDATION", "that code is not correct", ["code:WRONG"]);
    if (r.status === "LOCKED") throw new PlatformError("FORBIDDEN", "too many wrong codes; this request has ended. Start again", ["request_locked"]);
    if (r.status === "APPROVED" && r.adminCode && r.email) {
      if (this.notifier) { const n = this.notifier, email = r.email, adminId = r.adminCode; this.background("admin_active_email", n.adminAccountActive(email, { name: "", adminId })); }
      return { status: "ACTIVE", adminId: r.adminCode };
    }
    if (r.status === "PENDING_APPROVAL") return { status: "PENDING_APPROVAL", adminId: null };
    throw gone();
  }
  /**
   * D43: trader sign-in with the Admin ID, the Trader ID and the Access Code. All three are checked in the database against one ACTIVE trader belonging to that administrator; every refusal is
   * the same answer, counted against the Trader ID (the same lockout as password sign-in). A pending or rejected request has no account, so it can never sign in.
   */
  async traderLogin(i: { adminId: string; traderId: string; accessCode: string }): Promise<LoginResult> {
    const traderCode = normaliseTraderId(i.traderId), adminCode = normaliseAdminId(i.adminId), code = normaliseAccessCode(i.accessCode), now = this.now();
    const key = traderFailureKey(traderCode ?? String(i.traderId ?? "").slice(0, 40)), since = new Date(now.getTime() - this.config.lockoutSeconds * 1000);
    if ((await this.store.countLoginFailures(key, since)) >= this.config.maxLoginFailures) {
      await this.audit({ type: "auth.trader_login_locked", actorId: null, targetId: null, detail: {} });
      throw new PlatformError("FORBIDDEN", "too many attempts, try again later");
    }
    const id = traderCode && adminCode && code && this.store.traderAccessCheck ? await this.store.traderAccessCheck(adminCode, traderCode, hashAccessCode(code)) : null;
    const user = id ? await this.store.findUserById(id) : null;
    if (!user || !user.isActive || user.role !== "TRADER") {
      await this.store.recordLoginFailure(key, now);
      await this.audit({ type: "auth.trader_login_failed", actorId: null, targetId: null, detail: {} });
      throw generic();
    }
    await this.store.clearLoginFailures(key);
    const token = newSessionToken(), expiresAt = new Date(now.getTime() + this.config.sessionIdleSeconds * 1000);
    await this.store.createSession({ userId: user.id, tokenHash: hashSessionToken(token), createdAt: now, expiresAt });
    await this.audit({ type: "auth.trader_login", actorId: user.id, targetId: user.id, detail: {} });
    return { token, expiresAt, user: publicUser(user) };
  }

  /**
   * D38: forgotten password (OWASP Forgot Password Cheat Sheet). The answer never says whether an account exists: the same work is done and the e-mail is sent in the background. A link is
   * valid 30 minutes, once, and a new one closes the older ones (at most 3 an hour per account). Nothing about the account changes until the link is used.
   */
  async requestPasswordReset(email: string): Promise<void> {
    if (!this.notifier || !this.store.startPasswordReset) return;
    const e = normaliseEmail(typeof email === "string" ? email : "");
    if (!EMAIL.test(e)) return;
    const token = newResetToken(), ok = await this.store.startPasswordReset(randomUUID(), e, hashResetToken(token), new Date(this.now().getTime() + RESET_LINK_MINUTES * 60_000));
    if (ok) { const n = this.notifier; this.background("password_reset_email", n.passwordReset(e, token, { minutes: RESET_LINK_MINUTES })); }
  }
  /** Spends a reset link: the new password (policy checked against the account's e-mail), every session signed out, the sign-in lockout cleared. The person then signs in with it. */
  async resetPassword(token: string, newPassword: string): Promise<void> {
    const invalid = (): PlatformError => new PlatformError("NOT_FOUND", "this reset link is not valid any more; ask for a new one", ["reset_link_invalid"]);
    if (!looksLikeResetToken(token) || !this.store.lookupPasswordReset || !this.store.completePasswordReset) throw invalid();
    const h = hashResetToken(token), email = await this.store.lookupPasswordReset(h);
    if (!email) throw invalid();
    const problems = passwordProblems(newPassword, email);
    if (problems.length) throw new PlatformError("VALIDATION", "password does not meet the policy", problems);
    const id = await this.store.completePasswordReset(h, await this.hashNew(newPassword));
    if (!id) throw invalid();
    await this.store.clearLoginFailures(failureKey(email));
    if (this.notifier) { const n = this.notifier; this.background("password_changed_email", n.passwordChanged(email)); }
  }
  /** "Sign out everywhere else": every other session of the signed-in person ends; this one stays. */
  async revokeOtherSessions(a: Authenticated): Promise<number> {
    const n = await this.store.revokeUserSessions(a.user.id, this.now(), a.sessionId);
    await this.audit({ type: "auth.sessions_revoked", actorId: a.user.id, targetId: a.user.id, detail: { scope: "others", count: n } });
    return n;
  }
  /** An administrator ends every session of another account (a SUPER_ADMIN for an administrator). */
  async adminRevokeSessions(actor: Principal | null, targetId: UserId): Promise<number> {
    const actorId = this.requireAdmin(actor);
    if (actorId === targetId) throw new PlatformError("FORBIDDEN", "use Sign out everywhere else for your own sessions");
    const t = await this.store.findUserById(targetId);
    if (!t) throw new PlatformError("NOT_FOUND", "not found");
    if (t.role === "ADMIN") this.requireSuperAdmin(actor);
    if (t.role === "TRADER" && t.ownerAdminId && t.ownerAdminId !== actorId && !(actor?.kind === "user" && actor.roles.includes("SUPER_ADMIN"))) throw new PlatformError("NOT_FOUND", "not found"); // D42: another administrator's trader
    const n = await this.store.revokeUserSessions(targetId, this.now());
    await this.audit({ type: "auth.sessions_revoked", actorId, targetId, detail: { scope: "all", count: n } });
    return n;
  }
  /** The signed-in person's own public facts: Trader ID or Admin ID, their administrator's Admin ID (a trader), verified e-mail, platform-owner flag, and how they sign in. */
  async accountProfile(a: Authenticated): Promise<{ traderId: string | null; adminId: string | null; traderAdminId: string | null; emailVerified: boolean; superAdmin: boolean; signIn: "EMAIL" | "ACCESS_CODE" }> {
    const f = this.store.accountFacts ? await this.store.accountFacts(a.user.id) : null;
    return { traderId: f?.traderCode ?? null, adminId: f?.adminCode ?? null, traderAdminId: f?.ownerAdminCode ?? null, emailVerified: !!f?.emailVerifiedAt, superAdmin: a.principal.kind === "user" && a.principal.roles.includes("SUPER_ADMIN"),
      signIn: a.user.role === "TRADER" ? "ACCESS_CODE" : "EMAIL" }; // D47: every trader signs in with the three values; only administrators use e-mail and password
  }
  /**
   * D47: there is no open registration with a password any more. A trader REQUESTS an account (requestTraderAccount) and signs in with Admin ID + Trader ID + Access Code once approved;
   * an administrator requests one (requestAdminAccount). Refused whatever TWINS_REGISTRATION_OPEN says, so no password trader can ever be created this way.
   */
  async register(_i: { email: string; password: string; displayName?: string | null }): Promise<PublicUser> {
    throw new PlatformError("FORBIDDEN", "registration with a password is not available; traders request an account with their administrator's Admin ID", ["registration_closed"]);
  }
  /** First administrator, for the owner-run bootstrap command only: refused if any active ADMIN exists. */
  async bootstrapAdmin(i: { email: string; password: string; displayName?: string | null }): Promise<PublicUser> {
    if ((await this.store.countActiveAdmins()) > 0 || (this.store.setupOpen && !(await this.store.setupOpen()))) throw new PlatformError("CONFLICT", "an administrator already exists"); // D37: one time, even once every administrator is suspended
    return this.create(i.email, i.password, i.displayName ?? null, "ADMIN", null, "auth.admin_bootstrapped");
  }
  async adminCreateUser(actor: Principal | null, i: { email: string; password: string; displayName?: string | null; role?: Role }): Promise<PublicUser> {
    const actorId = this.requireAdmin(actor), role = i.role ?? "TRADER";
    if (!ROLES.includes(role)) throw new PlatformError("VALIDATION", "unknown role");
    // D47: a trader never gets a password account: they request one and are approved (Trader ID + Access Code by e-mail). Only the platform owner creates an ADMINISTRATOR here.
    if (role === "TRADER") throw new PlatformError("FORBIDDEN", "traders are created by approving their account request, never with a password", ["trader_by_request_only"]);
    this.requireSuperAdmin(actor);
    return this.create(i.email, i.password, i.displayName ?? null, role, actorId, "auth.user_created_by_admin");
  }

  async login(i: { email: string; password: string }): Promise<LoginResult> {
    const email = normaliseEmail(i.email), key = failureKey(email), now = this.now();
    const since = new Date(now.getTime() - this.config.lockoutSeconds * 1000);
    if ((await this.store.countLoginFailures(key, since)) >= this.config.maxLoginFailures) {
      await this.audit({ type: "auth.login_locked", actorId: null, targetId: null, detail: {} });
      throw new PlatformError("FORBIDDEN", "too many attempts, try again later");
    }
    const user = await this.store.findUserByEmail(email);
    let ok: boolean;
    try { ok = await verifyPassword(i.password, user?.passwordHash ?? (await this.dummyHash())); }
    catch (e) { if (e instanceof HashingBusyError) throw busy(); throw e; } // saturated hasher: "try again", never "wrong password" and never a recorded failure
    if (!user || !ok || !user.isActive || user.role !== "ADMIN") { // D47: e-mail and password are for administrators only (the database credential door returns no trader either)
      await this.store.recordLoginFailure(key, now);
      await this.audit({ type: "auth.login_failed", actorId: null, targetId: user?.id ?? null, detail: { inactive: !!user && ok && !user.isActive } });
      throw generic();
    }
    await this.store.clearLoginFailures(key);
    if (needsRehash(user.passwordHash, this.config.scrypt)) await this.upgradeHash(user, i.password);
    const token = newSessionToken(), expiresAt = new Date(now.getTime() + this.config.sessionIdleSeconds * 1000);
    await this.store.createSession({ userId: user.id, tokenHash: hashSessionToken(token), createdAt: now, expiresAt });
    await this.audit({ type: "auth.login", actorId: user.id, targetId: user.id, detail: {} });
    return { token, expiresAt, user: publicUser(user) };
  }

  /**
   * Upgrade on login (R1-B). Best effort and never part of the login's outcome: the password was already verified. The write is a compare-and-swap on the hash that was verified, so concurrent logins
   * produce one upgrade and a password changed in the meantime is never replaced by the old one. A busy hasher or a store error simply leaves the old (still valid) hash for the next login.
   */
  private async upgradeHash(user: CredentialRecord, password: string): Promise<void> {
    try {
      const next = await hashPassword(password, this.config.scrypt);
      if (await this.store.replacePasswordHash(user.id, user.passwordHash, next)) await this.audit({ type: "auth.password_rehashed", actorId: user.id, targetId: user.id, detail: {} });
    } catch { /* keep the existing hash */ }
  }

  /** Resolves a bearer session token to a principal, sliding the idle expiry up to the absolute maximum. Every failure is the same UNAUTHENTICATED. */
  async authenticate(token: string | null | undefined): Promise<Authenticated> {
    if (!token || !looksLikeSessionToken(token)) throw new PlatformError("UNAUTHENTICATED", "authentication required");
    const s = await this.store.findSessionByTokenHash(hashSessionToken(token)), now = this.now();
    if (!s || s.revokedAt !== null || s.expiresAt.getTime() <= now.getTime() || now.getTime() >= s.createdAt.getTime() + this.config.sessionMaxSeconds * 1000) throw new PlatformError("UNAUTHENTICATED", "authentication required");
    const u = await this.store.findUserById(s.userId);
    if (!u || !u.isActive) throw new PlatformError("UNAUTHENTICATED", "authentication required");
    const slide = Math.min(now.getTime() + this.config.sessionIdleSeconds * 1000, s.createdAt.getTime() + this.config.sessionMaxSeconds * 1000);
    if (slide - s.expiresAt.getTime() > 60_000) await this.store.touchSession(s.id, new Date(slide), now); // at most one write a minute
    return { principal: this.principalOf(u), user: publicUser(u), sessionId: s.id };
  }
  async logout(token: string | null | undefined): Promise<void> {
    if (!token || !looksLikeSessionToken(token)) return;
    const s = await this.store.findSessionByTokenHash(hashSessionToken(token));
    if (s && s.revokedAt === null) { await this.store.revokeSession(s.id, this.now()); await this.audit({ type: "auth.logout", actorId: s.userId, targetId: s.userId, detail: {} }); }
  }
  async changePassword(a: Authenticated, i: { currentPassword: string; newPassword: string }): Promise<void> {
    const profile = await this.store.findUserById(a.user.id);
    const u = profile ? await this.store.findUserByEmail(profile.email) : null; // the hash comes only from the credential lookup, for the session's own e-mail
    let current = false;
    try { current = !!u && u.id === a.user.id && (await verifyPassword(i.currentPassword, u.passwordHash)); } catch (e) { if (e instanceof HashingBusyError) throw busy(); throw e; }
    if (!u || !current) { await this.audit({ type: "auth.password_change_failed", actorId: a.user.id, targetId: a.user.id, detail: {} }); throw generic(); }
    const problems = passwordProblems(i.newPassword, u.email);
    if (problems.length) throw new PlatformError("VALIDATION", "password does not meet the policy", problems);
    let nextHash: string;
    try { nextHash = await hashPassword(i.newPassword, this.config.scrypt); } catch (e) { if (e instanceof HashingBusyError) throw busy(); throw e; }
    await this.store.setPasswordHash(u.id, nextHash);
    const n = await this.store.revokeUserSessions(u.id, this.now(), a.sessionId); // every other device is signed out
    await this.audit({ type: "auth.password_changed", actorId: u.id, targetId: u.id, detail: { sessionsRevoked: n } });
    if (this.notifier) { const m = this.notifier; this.background("password_changed_email", m.passwordChanged(u.email)); } // OWASP: tell the owner of the address
  }

  /** G-13: the only way a role changes. An ADMIN acts on someone else; the SQL door repeats every rule. */
  async changeRole(actor: Principal | null, targetId: UserId, role: Role): Promise<void> {
    const actorId = this.requireAdmin(actor);
    if (!ROLES.includes(role)) throw new PlatformError("VALIDATION", "unknown role");
    if (actorId === targetId) throw new PlatformError("FORBIDDEN", "you cannot change your own role");
    const t = await this.store.findUserById(targetId);
    if (!t) throw new PlatformError("NOT_FOUND", "not found");
    if (t.role === "ADMIN" || role === "ADMIN") this.requireSuperAdmin(actor);
    if (t.role === "ADMIN" && role !== "ADMIN" && t.isActive && (await this.store.countActiveAdmins()) <= 1) throw new PlatformError("CONFLICT", "the last administrator cannot be demoted");
    if (!(await this.store.setRole(actorId, targetId, role))) throw new PlatformError("FORBIDDEN", "not permitted");
    await this.store.revokeUserSessions(targetId, this.now()); // a changed role never keeps an old session
    await this.audit({ type: "auth.role_changed", actorId, targetId, detail: { from: t.role, to: role } });
  }
  async setActive(actor: Principal | null, targetId: UserId, active: boolean): Promise<void> {
    const actorId = this.requireAdmin(actor);
    if (actorId === targetId) throw new PlatformError("FORBIDDEN", "you cannot change your own active state");
    const t = await this.store.findUserById(targetId);
    if (!t) throw new PlatformError("NOT_FOUND", "not found");
    if (t.role === "ADMIN") this.requireSuperAdmin(actor);
    if (!active && t.role === "ADMIN" && t.isActive && (await this.store.countActiveAdmins()) <= 1) throw new PlatformError("CONFLICT", "the last administrator cannot be deactivated");
    if (!(await this.store.setActive(actorId, targetId, active))) throw new PlatformError("FORBIDDEN", "not permitted");
    if (!active) await this.store.revokeUserSessions(targetId, this.now());
    await this.audit({ type: active ? "auth.user_activated" : "auth.user_deactivated", actorId, targetId, detail: {} });
    // the person is told (best effort, in the background: a mail failure never undoes or delays the change). Only when the state really changed.
    const n = this.notifier;
    if (n?.accountStatusChanged && t.isActive !== active && t.email && (t.role === "ADMIN" || t.role === "TRADER")) this.background(active ? "account_reactivated_email" : "account_suspended_email", n.accountStatusChanged(t.email, { active, role: t.role }));
  }
}
