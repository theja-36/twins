import { sql } from "drizzle-orm";
import type { Db } from "@twins/database";

/** One row of the administrator's user list. Deliberately NOT selected: the password hash, anything about sessions or login failures, and every private trader record (an administrator holds no private permission). */
export interface AdminUserRow { id: string; email: string; displayName: string | null; role: "ADMIN" | "TRADER"; isActive: boolean; createdAt: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Step 45 (finding 3): whether this administrator is the platform owner (platform_super_admins, via twins_is_super_admin). Anything else, including a malformed id, is not. */
export async function isPlatformOwner(db: Pick<Db, "execute">, adminId: string): Promise<boolean> {
  if (!UUID.test(adminId)) return false;
  return ((await db.execute(sql`select public.twins_is_super_admin(${adminId}::uuid) as s`)).rows[0] as { s?: unknown } | undefined)?.s === true;
}

/**
 * The accounts the calling administrator may see, oldest first, capped, WITH the true total so a cap is never silent. Read-only; the caller has already proved the ADMIN role.
 * Step 45 (finding 3, D42): the platform owner sees every account (unchanged); any other administrator sees their own account and the traders they own (users.owner_admin_id), never another
 * administrator's traders or another administrator's e-mail. The response shape is unchanged.
 */
export interface AdminUsersView { users: AdminUserRow[]; total: number }
export async function listUsersForAdmin(db: Pick<Db, "execute">, adminId: string, limit = 500): Promise<AdminUsersView> {
  if (!UUID.test(adminId)) throw new TypeError("listUsersForAdmin needs the administrator's id");
  const scope = (await isPlatformOwner(db, adminId)) ? sql`true` : sql`(id = ${adminId}::uuid or (role = 'TRADER' and owner_admin_id = ${adminId}::uuid))`;
  const total = Number(((await db.execute(sql`select count(*)::int as n from users where ${scope}`)).rows[0] as { n: number }).n);
  const r = await db.execute(sql`select id, email, display_name, role, is_active, created_at from users where ${scope} order by created_at, id limit ${Math.min(Math.max(limit, 1), 1000)}`);
  const users: AdminUserRow[] = (r.rows as Array<Record<string, unknown>>).map((x): AdminUserRow => ({
    id: String(x["id"]), email: String(x["email"]), displayName: typeof x["display_name"] === "string" ? x["display_name"] : null,
    role: x["role"] === "ADMIN" ? "ADMIN" : "TRADER", isActive: x["is_active"] === true, createdAt: new Date(x["created_at"] as string | Date).toISOString(),
  }));
  return { users, total };
}
