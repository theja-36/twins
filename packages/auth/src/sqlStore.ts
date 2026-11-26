import { sql } from "drizzle-orm";
import { withUser, type Db } from "@twins/database";
import type { Role, UserId } from "@twins/types";
import type { AuditSink, AuthStore, CredentialRecord, SessionRecord, UserRecord } from "./service";

/**
 * PostgreSQL AuthStore (Stage 01). Every privileged write goes through a SECURITY DEFINER door of migration 0040 (twins_create_user, twins_set_user_role, twins_set_user_active, twins_clear_login_failures),
 * each wrapped in withUser(actor) so the database itself checks that the actor is the active administrator bound to the transaction. The runtime role cannot write users.role or users.is_active directly (G-13).
 */
type Row = Record<string, unknown>;
const rows = (r: unknown): Row[] => ((r as { rows?: Row[] }).rows ?? []);
const userOf = (r: Row): UserRecord => ({ id: r["id"] as UserId, email: r["email"] as string, displayName: (r["display_name"] as string | null) ?? null, role: r["role"] as Role, isActive: r["is_active"] as boolean, isSuperAdmin: r["is_super_admin"] === true, ownerAdminId: (r["owner_admin_id"] as UserId | null | undefined) ?? null });
const sessionOf = (r: Row): SessionRecord => ({ id: r["id"] as string, userId: r["user_id"] as UserId, tokenHash: r["token_hash"] as string, createdAt: new Date(r["created_at"] as string), expiresAt: new Date(r["expires_at"] as string), revokedAt: r["revoked_at"] ? new Date(r["revoked_at"] as string) : null, lastSeenAt: r["last_seen_at"] ? new Date(r["last_seen_at"] as string) : null });
const COLS = sql.raw("id, email, display_name, role, is_active, owner_admin_id, twins_is_super_admin(id) as is_super_admin"); // D28 flag through a definer function (migration 0071) // never password_hash: no runtime role may read that column (R2 closure D-R2-4)

export function sqlAuthStore(db: Db): AuthStore {
  return {
    // R2 closure D-R2-4: the stored hash is read ONLY through twins_auth_credential (migration 0060): one exact, normalised e-mail -> at most one row; executable only by the authentication role
    async findUserByEmail(email): Promise<CredentialRecord | null> {
      const r = rows(await db.execute(sql`select u.id, u.email, u.display_name, u.role, u.is_active, twins_is_super_admin(u.id) as is_super_admin, c.password_hash from twins_auth_credential(${email}) c join users u on u.id = c.user_id`))[0];
      return r ? { ...userOf(r), passwordHash: r["password_hash"] as string } : null;
    },
    async findUserById(id) { const r = rows(await db.execute(sql`select ${COLS} from users where id = ${id}::uuid limit 1`))[0]; return r ? userOf(r) : null; },
    async createUser(u) {
      const exec = async (tx: Pick<Db, "execute">, actor: string | null): Promise<string | null> => {
        const r = rows(await tx.execute(sql`select twins_create_user(${u.email}, ${u.passwordHash}, ${u.displayName}, ${u.role}, ${actor}::uuid) as id`))[0];
        return (r?.["id"] as string | null) ?? null;
      };
      const id = u.actorId ? await withUser(db, u.actorId, (tx) => exec(tx as Pick<Db, "execute">, u.actorId)) : await exec(db, null);
      return id ? { id: id as UserId, email: u.email, displayName: u.displayName, role: u.role, isActive: true } : null;
    },
    // D34-D38 (migration 0074): the authentication role's onboarding and recovery doors. Each checks everything again in the database and writes its own audit event.
    async setupOpen() { return rows(await db.execute(sql`select twins_setup_open() as o`))[0]?.["o"] === true; },
    async completeSetup(codeHash, email, hash, name) { return ((rows(await db.execute(sql`select twins_setup_complete(${codeHash}, ${email}, ${hash}, ${name}) as id`))[0]?.["id"] as UserId | null) ?? null); },
    // D41-D46 (migration 0075): account requests and trader sign-in; each a door over account_requests or users that the authentication role cannot read directly
    async createTraderRequest(id, adminCode, email, name) {
      const v = rows(await db.execute(sql`select twins_trader_request_create(${id}::uuid, ${adminCode}, ${email}, ${name}) as s`))[0]?.["s"];
      return v === "CREATED" || v === "ADMIN_UNKNOWN" || v === "DUPLICATE" || v === "TOO_MANY" ? v : "INVALID";
    },
    async createAdminRequest(r) {
      const v = rows(await db.execute(sql`select twins_admin_request_create(${r.id}::uuid, ${r.email}, ${r.displayName}, ${r.passwordHash}, ${r.secretHash}, ${r.expiresAt.toISOString()}::timestamptz) as s`))[0]?.["s"];
      return v === "CREATED" || v === "DUPLICATE" ? v : "INVALID";
    },
    async resendAdminRequest(id, secretHash, expiresAt) {
      const r = rows(await db.execute(sql`select * from twins_admin_request_resend(${id}::uuid, ${secretHash}, ${expiresAt.toISOString()}::timestamptz)`))[0];
      const s = r?.["r_status"]; return { status: s === "SENT" || s === "TOO_SOON" ? s : "INVALID", email: (r?.["r_email"] as string | null) ?? null };
    },
    async verifyAdminRequest(id, secretHash, newUserId) {
      const r = rows(await db.execute(sql`select * from twins_admin_request_verify(${id}::uuid, ${secretHash}, ${newUserId}::uuid)`))[0], s = r?.["r_status"];
      return { status: s === "APPROVED" || s === "PENDING_APPROVAL" || s === "WRONG_CODE" || s === "LOCKED" ? s : "INVALID", adminCode: (r?.["r_admin_code"] as string | null) ?? null, email: (r?.["r_email"] as string | null) ?? null };
    },
    async traderAccessCheck(adminCode, traderCode, accessHash) { return ((rows(await db.execute(sql`select twins_trader_access_check(${adminCode}, ${traderCode}, ${accessHash}) as id`))[0]?.["id"] as UserId | null) ?? null); },
    async startPasswordReset(id, email, secretHash, expiresAt) { return rows(await db.execute(sql`select twins_password_reset_start(${id}::uuid, ${email}, ${secretHash}, ${expiresAt.toISOString()}::timestamptz) as ok`))[0]?.["ok"] === true; },
    async lookupPasswordReset(h) { return ((rows(await db.execute(sql`select twins_password_reset_lookup(${h}) as e`))[0]?.["e"] as string | null) ?? null); },
    async completePasswordReset(h, hash) { return ((rows(await db.execute(sql`select twins_password_reset_complete(${h}, ${hash}) as id`))[0]?.["id"] as UserId | null) ?? null); },
    async accountFacts(id) {
      const r = rows(await db.execute(sql`select u.trader_code, u.email_verified_at, u.admin_code, u.access_code_issued_at, a.admin_code as owner_admin_code from users u left join users a on a.id = u.owner_admin_id where u.id = ${id}::uuid`))[0];
      const at = (k: string): Date | null => (r && r[k] ? new Date(r[k] as string) : null);
      return r ? { traderCode: (r["trader_code"] as string | null) ?? null, emailVerifiedAt: at("email_verified_at"), adminCode: (r["admin_code"] as string | null) ?? null, ownerAdminCode: (r["owner_admin_code"] as string | null) ?? null, accessCodeIssuedAt: at("access_code_issued_at") } : null;
    },
    async countActiveAdmins() { return Number(rows(await db.execute(sql`select count(*)::int as n from users where role = 'ADMIN' and is_active`))[0]?.["n"] ?? 0); },
    // the user's OWN change: twins_auth_set_password refuses unless `id` is the user bound to this transaction (inside a request, the session's own token binds it)
    async setPasswordHash(id, h) { const ok = await withUser(db, id, async (tx) => rows(await tx.execute(sql`select twins_auth_set_password(${id}::uuid, ${h}) as ok`))[0]?.["ok"] === true); if (!ok) throw new Error("password change was not applied"); },
    // compare-and-swap in the database (twins_auth_rehash): rewritten only while the row still holds the hash that was verified (a concurrent password change wins)
    async replacePasswordHash(id, expected, next) { return rows(await db.execute(sql`select twins_auth_rehash(${id}::uuid, ${expected}, ${next}) as ok`))[0]?.["ok"] === true; },
    async setRole(actorId, targetId, role) { return withUser(db, actorId, async (tx) => rows(await tx.execute(sql`select twins_set_user_role(${actorId}::uuid, ${targetId}::uuid, ${role}) as ok`))[0]?.["ok"] === true); },
    async setActive(actorId, targetId, active) { return withUser(db, actorId, async (tx) => rows(await tx.execute(sql`select twins_set_user_active(${actorId}::uuid, ${targetId}::uuid, ${active}) as ok`))[0]?.["ok"] === true); },
    async createSession(s) {
      const r = rows(await db.execute(sql`insert into user_sessions (id, user_id, token_hash, created_at, expires_at) values (gen_random_uuid(), ${s.userId}::uuid, ${s.tokenHash}, ${s.createdAt.toISOString()}::timestamptz, ${s.expiresAt.toISOString()}::timestamptz) returning *`))[0];
      return sessionOf(r as Row);
    },
    async findSessionByTokenHash(h) { const r = rows(await db.execute(sql`select * from user_sessions where token_hash = ${h} limit 1`))[0]; return r ? sessionOf(r) : null; },
    async touchSession(id, expiresAt, seenAt) { await db.execute(sql`update user_sessions set expires_at = ${expiresAt.toISOString()}::timestamptz, last_seen_at = ${seenAt.toISOString()}::timestamptz where id = ${id}::uuid and revoked_at is null`); },
    async revokeSession(id, at) { await db.execute(sql`update user_sessions set revoked_at = ${at.toISOString()}::timestamptz where id = ${id}::uuid and revoked_at is null`); },
    async revokeUserSessions(userId, at, except) {
      const r = await db.execute(sql`update user_sessions set revoked_at = ${at.toISOString()}::timestamptz where user_id = ${userId}::uuid and revoked_at is null and (${except ?? null}::uuid is null or id <> ${except ?? null}::uuid)`);
      return Number((r as { rowCount?: number }).rowCount ?? 0);
    },
    async recordLoginFailure(key, at) { await db.execute(sql`insert into auth_login_failures (id, key_hash, at) values (gen_random_uuid(), ${key}, ${at.toISOString()}::timestamptz)`); },
    async countLoginFailures(key, since) { return Number(rows(await db.execute(sql`select count(*)::int as n from auth_login_failures where key_hash = ${key} and at >= ${since.toISOString()}::timestamptz`))[0]?.["n"] ?? 0); },
    async clearLoginFailures(key) { await db.execute(sql`select twins_clear_login_failures(${key})`); },
  };
}

const DOOR_AUDITED = new Set(["auth.role_changed"]); // the SQL door already wrote this event in the same transaction
/** Audit sink writing to the existing append-only audit_events table (the role/active/create doors already write their own events inside the transaction; this records the rest: logins, failures, logouts, password changes). */
export function sqlAuditSink(db: Db): AuditSink {
  return async (e) => {
    if (DOOR_AUDITED.has(e.type)) return;
    await db.execute(sql`insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) values (gen_random_uuid(), ${e.type}, 'user', ${e.targetId}::uuid, ${e.actorId ? "user" : "system"}::actor_type, ${e.actorId}, ${JSON.stringify(e.detail)}::jsonb)`);
  };
}
