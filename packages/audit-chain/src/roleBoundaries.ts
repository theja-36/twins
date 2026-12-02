import type { Queryable } from "./verify";

/**
 * R2 closure (D-R2-1, D-R2-4): the database-role boundaries of the API process, checked from each role's OWN connection at start-up. Stable problem codes; empty = as designed.
 *  api_runtime - the role of every trader and admin SESSION route: no access to users.password_hash, the credential doors, sessions or the failure log, the legacy operator book, or the platform doors.
 *  system      - the worker / scheduler role: no access to the password column, the credential doors or sessions (it keeps the legacy operator book: it runs the legacy cycle).
 *  auth        - the AuthService store's role: holds the three credential doors and the session tables; never the password column directly, the operator book or ANY row-level-secured table.
 *  platform    - the shared-service-key routes' role: holds the approval door; never the password column, the credential doors, sessions, identity binding or ANY row-level-secured table.
 *  trader_bot  - Phase C SE-13 (migration 0106): the trader Telegram bot loop's role. Holds the Telegram-link binding door, the link list and THE bot credential door; never a session or system binding,
 *                the password column, the credential doors or tables, stored integration credentials, sessions, the legacy operator book or the platform doors. api_runtime must NOT hold the bot doors.
 * Every kind: not a superuser / CREATEROLE / CREATEDB / REPLICATION / BYPASSRLS role, no CREATE on schema public, a member of no role.
 */
export type ApiRoleKind = "api_runtime" | "system" | "auth" | "platform" | "trader_bot";
export const LEGACY_OPERATOR_BOOK = ["risk_decisions", "risk_decisions_effective", "risk_approvals", "risk_approval_cards", "paper_trades", "paper_trade_events", "paper_outcomes", "claim_reviews", "claim_review_cards", "approval_bot_events", "approval_bot_state",
  "agent_orchestrator_runs", "agent_orchestrator_syntheses", "agent_runs", "agent_findings", "agent_evidence_references", "shadow_observations", "loss_events", "circuit_breaker_events"] as const;
const AUTH_DOORS = ["twins_auth_credential(text)", "twins_auth_set_password(uuid, text)", "twins_auth_rehash(uuid, text, text)"];
const PLATFORM_DOORS = ["twins_record_risk_approval(uuid, uuid, text, text, jsonb, text, timestamp with time zone)", "twins_paper_set_switch(boolean, text, text)"];
const CREDENTIAL_TABLES = ["user_sessions", "auth_login_failures"];
/** Phase C SE-13 (0106): the trader bot's doors. Whoever holds the first can act as any Telegram-linked trader (the identifiers are not secret and the second lists them), so only the bot role may. */
export const TRADER_BOT_DOORS = ["twins_bind_telegram_link(bigint, bigint)", "twins_telegram_active_link_identities()", "twins_trader_bot_credential()", "twins_telegram_link_redeem(text, bigint, bigint, text)", "twins_telegram_link_for_chat(bigint, bigint)"];

export async function checkApiRoleBoundary(db: Queryable, kind: ApiRoleKind): Promise<string[]> {
  const problems: string[] = [];
  const one = async (text: string, params: unknown[] = []): Promise<Record<string, unknown>> => ((await db.query(text, params)).rows[0] ?? {}) as Record<string, unknown>;
  const role = await one("select rolsuper, rolcreaterole, rolcreatedb, rolreplication, rolbypassrls, has_schema_privilege('public', 'CREATE') as can_create from pg_roles where rolname = current_user");
  for (const k of ["rolsuper", "rolcreaterole", "rolcreatedb", "rolreplication", "rolbypassrls", "can_create"]) if (role[k] === true) problems.push(`role_is:${k}`);
  for (const r of (await db.query("select g.rolname from pg_auth_members m join pg_roles g on g.oid = m.roleid join pg_roles u on u.oid = m.member where u.rolname = current_user")).rows as Array<{ rolname: string }>) problems.push(`member_of:${r.rolname}`);
  const col = await one("select has_column_privilege(current_user, 'public.users', 'password_hash', 'SELECT') as sel, has_column_privilege(current_user, 'public.users', 'password_hash', 'UPDATE') as upd");
  if (col["sel"] === true) problems.push("can_read:users.password_hash");
  if (col["upd"] === true) problems.push("can_write:users.password_hash");
  const exec = async (fn: string): Promise<boolean> => (await one("select to_regprocedure($1) is not null and has_function_privilege(current_user, to_regprocedure($1), 'EXECUTE') as x", [`public.${fn}`]))["x"] === true;
  const access = async (t: string): Promise<boolean> => (await one("select to_regclass($1) is not null and has_table_privilege(current_user, to_regclass($1), 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') as x", [`public.${t}`]))["x"] === true;
  const name = (fn: string): string => fn.slice(0, fn.indexOf("("));
  if (kind === "api_runtime" || kind === "system" || kind === "platform" || kind === "trader_bot") for (const d of AUTH_DOORS) if (await exec(d)) problems.push(`can_execute:${name(d)}`);
  if (kind === "api_runtime" || kind === "system" || kind === "platform" || kind === "trader_bot") for (const t of CREDENTIAL_TABLES) if (await access(t)) problems.push(`can_access:${t}`);
  if (kind === "api_runtime" || kind === "auth" || kind === "trader_bot") for (const t of LEGACY_OPERATOR_BOOK) if (await access(t)) problems.push(`can_access:${t}`);
  if (kind === "api_runtime" || kind === "auth" || kind === "trader_bot") for (const d of PLATFORM_DOORS) if (await exec(d)) problems.push(`can_execute:${name(d)}`);
  // Phase C SE-13: the bot doors belong to the trader-bot role only (a missing door, before 0105, is simply not held)
  if (kind !== "trader_bot") for (const d of TRADER_BOT_DOORS) if (await exec(d)) problems.push(`can_execute:${name(d)}`);
  if (kind === "trader_bot") {
    for (const d of TRADER_BOT_DOORS) if ((await one("select to_regprocedure($1) is not null as x", [`public.${d}`]))["x"] === true && !(await exec(d))) problems.push(`cannot_execute:${name(d)}`);
    for (const d of ["twins_bind_session(text)", "twins_bind_system_user(uuid)"]) if (await exec(d)) problems.push(`can_execute:${name(d)}`);
    if (await access("integration_credentials")) problems.push("can_access:integration_credentials");
  }
  if (kind === "auth") {
    for (const d of AUTH_DOORS) if (!(await exec(d))) problems.push(`cannot_execute:${name(d)}`);
    for (const t of CREDENTIAL_TABLES) if (!(await access(t))) problems.push(`cannot_access:${t}`);
  }
  if (kind === "platform") {
    if (!(await exec("twins_record_risk_approval(uuid, uuid, text, text, jsonb, text, timestamp with time zone)"))) problems.push("cannot_execute:twins_record_risk_approval");
    for (const d of ["twins_bind_session(text)", "twins_bind_system_user(uuid)"]) if (await exec(d)) problems.push(`can_execute:${name(d)}`);
  }
  if (kind === "auth" || kind === "platform") {
    // no privilege on ANY row-level-secured table (twins_txn_identity's PUBLIC, own-transaction-only read is the identity mechanism itself and is excluded)
    // audit_events (row-level security since migration 0087, G-19) is the one exception: these roles APPEND the security audit of what they do (sign-ins, approvals) and may do nothing else with it
    const rls = (await db.query(`select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and c.relrowsecurity and c.relname not in ('twins_txn_identity', 'audit_events')
      and has_table_privilege(current_user, c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') order by 1`)).rows as Array<{ relname: string }>;
    for (const r of rls) problems.push(`can_access_rls_table:${r.relname}`);
    if ((await one("select to_regclass('public.audit_events') is not null and has_table_privilege(current_user, to_regclass('public.audit_events'), 'SELECT,UPDATE,DELETE,TRUNCATE') as x"))["x"] === true) problems.push("can_read_or_change:audit_events");
  }
  return problems;
}

/** The API's three pools at start-up (outside local development): a missing dedicated pool or any boundary problem refuses to start, with one content-free JSON line (exit 82, like the role-separation check). */
export async function enforceApiRoleBoundaries(pools: { runtime: Queryable; auth: Queryable | null; platform: Queryable | null; traderBot?: Queryable | null }, options: { exit?: (code: number) => never; write?: (line: string) => void } = {}): Promise<void> {
  const write = options.write ?? ((line: string) => void process.stderr.write(line));
  const exit = options.exit ?? ((code: number) => process.exit(code));
  const problems: string[] = [];
  if (!pools.auth) problems.push("missing_pool:auth (set TWINS_AUTH_DATABASE_URL to the auth-role.sql role)");
  if (!pools.platform) problems.push("missing_pool:platform (set TWINS_PLATFORM_DATABASE_URL to the platform-role.sql role)");
  const run = async (kind: ApiRoleKind, db: Queryable | null): Promise<void> => {
    if (!db) return;
    try { for (const p of await checkApiRoleBoundary(db, kind)) problems.push(`${kind}:${p}`); } catch (e) { const code = (e as { code?: unknown } | null)?.code; problems.push(`${kind}:check_failed:${typeof code === "string" && /^[A-Za-z0-9_]{1,24}$/.test(code) ? code : "error"}`); }
  };
  await run("api_runtime", pools.runtime); await run("auth", pools.auth); await run("platform", pools.platform);
  // Phase C SE-13: the trader-bot pool is optional (without it the bot stays off), but when it is configured it must hold exactly its boundary
  await run("trader_bot", pools.traderBot ?? null);
  if (problems.length === 0) return;
  write(`${JSON.stringify({ level: "fatal", event: "api.role_boundary.refused", problems: problems.slice(0, 12), count: problems.length })}\n`);
  exit(82);
}
