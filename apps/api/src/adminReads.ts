import { sql } from "drizzle-orm";
import type { Db } from "@twins/database";

/** One row of the administrator's user list. Deliberately NOT selected: the password hash, anything about sessions or login failures, and every private trader record (an administrator holds no private permission). */
export interface AdminUserRow { id: string; email: string; displayName: string | null; role: "ADMIN" | "TRADER"; isActive: boolean; createdAt: string }

/** The accounts of the platform, oldest first, capped, WITH the true total so a cap is never silent. Read-only; the caller has already proved the ADMIN role. */
export interface AdminUsersView { users: AdminUserRow[]; total: number }
export async function listUsersForAdmin(db: Pick<Db, "execute">, limit = 500): Promise<AdminUsersView> {
  const total = Number(((await db.execute(sql`select count(*)::int as n from users`)).rows[0] as { n: number }).n);
  const r = await db.execute(sql`select id, email, display_name, role, is_active, created_at from users order by created_at, id limit ${Math.min(Math.max(limit, 1), 1000)}`);
  const users: AdminUserRow[] = (r.rows as Array<Record<string, unknown>>).map((x): AdminUserRow => ({
    id: String(x["id"]), email: String(x["email"]), displayName: typeof x["display_name"] === "string" ? x["display_name"] : null,
    role: x["role"] === "ADMIN" ? "ADMIN" : "TRADER", isActive: x["is_active"] === true, createdAt: new Date(x["created_at"] as string | Date).toISOString(),
  }));
  return { users, total };
}
