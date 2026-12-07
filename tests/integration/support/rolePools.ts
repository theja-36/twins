/**
 * R2 closure test support: database roles built from the ACTUAL role scripts in infrastructure/staging, and connection pools that act as them. Each role is NOLOGIN (the owner connection switches to it
 * with SET ROLE on connect, so no password exists anywhere); the scripts' psql variables are substituted exactly as `psql -v x=role -f script.sql` would. Drop with dropRoles when the suite ends.
 */
import { readFileSync } from "node:fs";
import pg from "pg";
import { createDb, type Db } from "../../../packages/database/src/index";
import { requireTestDatabaseUrl } from "../targetConfig";

export type RoleScript = "app" | "system" | "auth" | "platform" | "bot" | "traderBot" | "feedSchedule";
const FILE: Record<RoleScript, { file: string; vars: string[] }> = {
  app: { file: "app-role.sql", vars: ["app_role"] },
  system: { file: "system-role.sql", vars: ["system_role"] },
  auth: { file: "auth-role.sql", vars: ["auth_role"] },
  platform: { file: "platform-role.sql", vars: ["platform_role"] },
  bot: { file: "approval-bot-role.sql", vars: ["bot_role"] },
  traderBot: { file: "trader-bot-role.sql", vars: ["trader_bot_role"] }, // Phase C SE-13: run AFTER "app" for the same role
  feedSchedule: { file: "feed-schedule-role.sql", vars: ["feed_schedule_role"] }, // migration 0108: run AFTER "app" for the same role; its allow-list comes from `values`
};
/** psql's substitution of the role variable(s) and of any other `-v name=value` (`values`, quoted as :'name' only; values are test-controlled UUID lists). */
const sqlFor = (script: RoleScript, role: string, values: Record<string, string> = {}): string => {
  let text = FILE[script].vars.reduce((s, v) => s.replaceAll(`:"${v}"`, `"${role}"`).replaceAll(`:'${v}'`, `'${role}'`), readFileSync(`infrastructure/staging/${FILE[script].file}`, "utf8"));
  for (const [k, v] of Object.entries(values)) { if (!/^[0-9a-f,-]*$/.test(v)) throw new Error("role script values must be UUID lists"); text = text.replaceAll(`:'${k}'`, `'${v}'`); }
  return text;
};

/** Creates `role` (NOLOGIN) if absent and applies the scripts in order (e.g. ["app", "system"] for the worker's system role). */
export async function roleFromScripts(owner: pg.Client, role: string, scripts: RoleScript[], values: Record<string, string> = {}): Promise<void> {
  if (!/^[a-z][a-z0-9_]{2,62}$/.test(role)) throw new Error("bad role name");
  await owner.query(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${role}') then create role ${role} nologin; end if; end $$`);
  for (const s of scripts) await owner.query(sqlFor(s, role, values));
}
export async function dropRoles(owner: pg.Client, roles: string[]): Promise<void> {
  for (const r of roles) await owner.query(`drop owned by ${r}`).then(() => owner.query(`drop role if exists ${r}`)).catch(() => undefined);
}
/** A drizzle handle whose every pooled connection acts as `role` (SET ROLE is queued before any query on a new connection). */
export function dbAs(role: string, max = 3): { db: Db; pool: pg.Pool } {
  const pool = new pg.Pool({ connectionString: requireTestDatabaseUrl(), max });
  pool.on("connect", (c) => { void c.query(`set role ${role}`); });
  return { db: createDb(pool as never), pool };
}

/** One platform-role connection per test file (R2 closure D-R2-1): suites that exercise shared-service-key routes pass it as `platformDb` / the routes' `db`, so those routes run with the REAL platform grants. */
let shared: { role: string; handle: { db: Db; pool: pg.Pool }; owner: pg.Client } | null = null;
export async function platformTestDb(): Promise<Db> {
  if (!shared) {
    const owner = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await owner.connect();
    const role = `r2c_plat_${process.pid}_${Math.random().toString(16).slice(2, 6)}`;
    await roleFromScripts(owner, role, ["platform"]);
    shared = { role, handle: dbAs(role, 3), owner };
  }
  return shared.handle.db;
}
export async function releasePlatformTestDb(): Promise<void> {
  if (!shared) return;
  const s = shared; shared = null;
  await s.handle.pool.end().catch(() => undefined); await dropRoles(s.owner, [s.role]); await s.owner.end().catch(() => undefined);
}
