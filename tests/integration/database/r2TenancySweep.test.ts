/**
 * R2-C tenancy sweep on REAL PostgreSQL, under REAL non-bypass roles. The API role is created from the ACTUAL infrastructure/staging/app-role.sql and binds its transactions only through
 * twins_bind_session(token), exactly as the API does. The SYSTEM role is created from app-role.sql + system-role.sql and binds through twins_bind_system_user, as the worker does. Both are
 * NOSUPERUSER / NOBYPASSRLS (asserted). Two traders (A, B) are seeded through the real trading pipeline (scan -> research -> evaluation -> decision -> approval -> paper execution -> close) plus
 * Stage 10 rows, and every check below is run against EVERY forced-RLS owner table that has rows for both users. Tables without seeded rows are covered by the structural policy checks.
 *
 * Categories: [STRUCTURAL] catalogue facts every owner table must satisfy; [BEHAVIOURAL] reads / writes / ownership changes as A against B's rows; [JOIN/AGGREGATE]; [SYSTEM] worker identity;
 * [ADMIN] the one intentional admin-visible table; [DEFINER] privileged functions.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { requireTestDatabaseUrl } from "../targetConfig";
import { closeClients, owner, pipeline, trade, type Pipe } from "../support/tradingPipeline";
import { mintSessionToken } from "../support/boundSession";

const APP = "twins_app_r2sweep", SYS = "twins_sys_r2sweep";
const CANON = "(user_id = ( SELECT twins_bound_user_id() AS twins_bound_user_id))";
/** Every non-canonical policy on a forced table, and why it is intended. A new one fails the structural test until it is reviewed and listed here. */
const POLICY_EXCEPTIONS: Record<string, string> = {
  // D27/D28 (migration 0071), reviewed. platform_super_admins: no role reads or writes it directly (USING false); the flag is read only through twins_is_super_admin and written only by the user doors.
  "platform_super_admins.platform_super_admins_none": "nobody reads the platform-owner flag directly (USING false); twins_is_super_admin answers one id with a boolean",
  "trader_policies.trader_policies_read": "a trader reads their OWN policy; an ACTIVE ADMIN reads every trader's (the administrator sets them); no insert policy: written only through twins_set_trader_policy",
  // Phase 2 (migration 0088), reviewed: the reassignment history names two traders (no user_id column); written only by its door
  "distribution_reassignments.distribution_reassignments_read": "the sending and the receiving trader read their own reassignment rows; the platform owner, or an administrator who manages the sender or the receiver, reads them (0105, D42); no write policy: only twins_reassign_recommendation writes",
  // Phase 8 step 10 (migration 0091, GR-05), reviewed: the administrator's review of a platform-wide candidate has no user_id; written only by its door
  "candidate_admin_reviews.candidate_admin_reviews_read": "an ACTIVE ADMIN reads every review (the approval queue); a trader reads the review of a candidate DISTRIBUTED to them; no write policy: only twins_review_candidate writes",
  // G-19 (migration 0087), reviewed: the audit trail has no user_id column; it is restricted by WHO is bound. Row-level security is enabled (not forced) so the owner's chain trigger and doors see the whole chain
  "audit_events.audit_events_read": "the platform owner reads every audit row; another ACTIVE ADMIN reads rows by or about the traders they manage (0105, D42); any other bound user reads only rows they acted in (actor_id); an unbound system transaction reads every row (worker security monitor, AI budget alerts)",
  "audit_events.audit_events_insert": "every runtime transaction may APPEND an audit row (each audited action does); the append-only triggers refuse UPDATE, DELETE and TRUNCATE for everyone",
  // approval inbox (migration 0086), reviewed: each table also has the canonical owner policy; an ACTIVE ADMIN may READ delivery state (oversight), never act, never read the link tokens
  "trader_notifications.trader_notifications_admin_read": "the platform owner, or the administrator who manages the trader (0105, D42), reads that trader's approval-request delivery state; writes stay owner-only (canonical policy) and forward-only (trigger)",
  "trader_notification_deliveries.trader_notification_deliveries_admin_read": "the platform owner, or the administrator who manages the trader (0105, D42), reads delivery attempts; the table is append-only and owner-written (canonical policy)",
  "distribution_events.distribution_events_read": "a trader reads their OWN distribution rows; an ACTIVE ADMIN reads all (the distribution log is the administrator's view)",
  // D29/D30 (migration 0072), reviewed: groups and memberships are read by an ACTIVE ADMIN only and written only through their doors; invitations are read by nobody (USING false), listed through
  // twins_invitation_list without the token hash, and accepted through twins_invitation_accept by the authentication role.
  "trader_groups.trader_groups_read_admin": "an ACTIVE ADMIN reads the groups; a trader is never told which groups exist; no write policy: twins_trader_group_create only",
  "trader_group_members.trader_group_members_read_admin": "an ACTIVE ADMIN reads memberships; no write policy: twins_trader_group_member only",
  "trader_invitations.trader_invitations_none": "nobody reads invitations directly (USING false): the token hash never leaves the database; twins_invitation_list returns everything but the hash",
  // D34-D38 (migration 0074), reviewed: the one-time setup row and the e-mail challenges are read by nobody (USING false) and written only through their SECURITY DEFINER doors (setup, registration,
  // password reset), which the authentication role calls; no runtime role holds any table privilege on them (app-role.sql none_for_runtime). Proven in tests/integration/auth/onboarding.test.ts.
  "platform_setup.platform_setup_none": "nobody reads the one-time setup row directly (USING false): its code hash never leaves the database; twins_setup_open answers one boolean",
  "auth_challenges.auth_challenges_none": "nobody reads e-mail challenges directly (USING false): the code and token hashes and the pending password hash never leave the database; only the auth doors touch them",
  // D44/D45 (migration 0075), reviewed: account requests are read by nobody (USING false) and written only through their doors: the authentication role creates and verifies them, the API role lists
  // and decides only those addressed to the bound administrator (twins_request_list, twins_*_request_decide). No runtime role holds a table privilege (app-role.sql none_for_runtime).
  // D52 (migration 0085), reviewed: an Access Code's expiry is read by nobody (USING false) and written only through the rotation, creation and revocation doors; the trader sign-in check reads it
  // inside its own door. No runtime role holds a table privilege (app-role.sql none_for_runtime). Proven in tests/integration/auth/traderManagementD51.test.ts.
  "access_code_expiry.access_code_expiry_none": "nobody reads Access Code expiries directly (USING false): set and cleared only by the Access Code doors for the bound administrator's own traders; read inside the sign-in check and twins_access_code_expiries",
  "account_requests.account_requests_none": "nobody reads account requests directly (USING false): the e-mail code hash and an administrator's pending password hash never leave the database; listed and decided only through the doors, for the addressed administrator",
  "distribution_events.distribution_events_insert_own": "INSERT only for the user bound to the transaction (the worker records each decision inside the trader's own bound transaction)",
  // R5 (migration 0066, quant research). Reviewed: a dataset is PRIVATE (its owner's) or PLATFORM (user_id NULL, shared and read-only), so its policies cannot be the plain owner predicate.
  // Each reason below is VERIFIED, definition and behaviour, in tests/integration/quant/r5ReviewedExceptions.test.ts (the stored policy text is pinned there: a change fails until it is reviewed again).
  "quant_datasets.quant_datasets_read": "a bound user reads their own PRIVATE datasets and every PLATFORM dataset (user_id NULL); an unbound session reads nothing",
  "quant_datasets.quant_datasets_insert_private": "INSERT only of the bound user's own PRIVATE dataset; a trader cannot write a PLATFORM row (0067 adds a separate ADMIN-only policy for that)",
  "quant_bars.quant_bars_read": "bars follow their dataset: owner_key is the user id, or the nil UUID for a PLATFORM dataset (readable by any bound user)",
  "quant_bars.quant_bars_insert_private": "INSERT only with owner_key = the bound user, and (0067 sealing trigger) only in the transaction that creates the dataset",
  "quant_backtest_configs.quant_backtest_configs_owner_only": "the owner predicate PLUS a WITH CHECK that the named dataset is visible to the owner (their own or PLATFORM); since 0067 the composite key and CHECK on dataset_owner_key enforce the same without row-level security",
  // R5 continued (migration 0067). PLATFORM reference data: a row with no user (owner_key = the nil UUID) is readable by every bound user and insertable ONLY while the bound user is an ACTIVE ADMIN.
  "quant_datasets.quant_datasets_insert_platform_admin": "INSERT of a PLATFORM dataset (user_id NULL) only while the bound user is an active ADMIN",
  "quant_bars.quant_bars_insert_platform_admin": "INSERT of PLATFORM bars (nil owner_key) only while the bound user is an active ADMIN",
  "quant_instruments.quant_instruments_read": "dated instrument terms: a bound user reads their own and the platform's; an unbound session reads nothing",
  "quant_instruments.quant_instruments_insert_private": "INSERT only with owner_key = the bound user (so user_id = the bound user)",
  "quant_instruments.quant_instruments_insert_platform_admin": "INSERT of platform terms (user_id NULL) only while the bound user is an active ADMIN",
  "quant_fee_schedules.quant_fee_schedules_read": "dated fee schedules: a bound user reads their own and the platform's; an unbound session reads nothing",
  "quant_fee_schedules.quant_fee_schedules_insert_private": "INSERT only with owner_key = the bound user",
  "quant_fee_schedules.quant_fee_schedules_insert_platform_admin": "INSERT of a platform fee schedule only while the bound user is an active ADMIN",
  // D4 (migration 0070). Sizing terms entered by an administrator: reference data with NO owner (it has no user_id column; `created_by` only records who entered a row).
  "quant_sizing_terms.quant_sizing_terms_read": "sizing terms are the same for everyone and carry no trader's information: any bound user reads them; an unbound session reads nothing",
  "quant_sizing_terms.quant_sizing_terms_insert_admin": "INSERT only while the bound user is an active ADMIN, and only under that administrator's own id (created_by = the bound user)",
  "quant_option_snapshots.quant_option_snapshots_read": "option observations follow their dataset's owner_key (the user, or nil for PLATFORM)",
  "quant_option_snapshots.quant_option_snapshots_insert_private": "INSERT only with owner_key = the bound user, in the transaction that creates the dataset",
  "quant_option_snapshots.quant_option_snapshots_insert_platform_admin": "INSERT of platform option observations only while the bound user is an active ADMIN",
  "ai_usage_records.ai_usage_records_shared_or_owner": "platform rows (user_id NULL) are readable; NULL rows can be written only with no bound user",
  "performance_snapshots.performance_snapshots_shared_or_owner": "PLATFORM/CHANNEL/STRATEGY/AGENT scopes have user_id NULL (CHECK scope='USER' = user_id IS NOT NULL)",
  "risk_control_events.risk_control_events_shared_or_owner": "PLATFORM-scope halts are visible to every user; USER halts only to the owner",
  "news_source_approvals.news_appr_admin": "an active ADMIN reviews every pending licence / source approval (intentional cross-user admin access)",
  // Website governance (migration 0080), reviewed
  "web_governance_policy.web_gov_policy_read": "the platform's one governance setting is not secret: every runtime role reads it (the approval and rule guards read it as the caller)",
  "web_governance_policy.web_gov_policy_owner": "only the platform owner (twins_is_super_admin) may update the one policy row; the guard also refuses anyone else and versions every change",
  "web_governance_policy_history.web_gov_history_read": "an active ADMIN reads the policy's version history (platform setting, no user data)",
  "web_governance_policy_history.web_gov_history_insert": "rows are written only by the policy's own trigger (the history guard refuses any insert not made by a policy change); append-only",
  "web_terms_evidence.web_terms_ev_read": "the connection's owner reads the reviewed terms of their own website requests; an active ADMIN reads all (twins_web_bound_admin: the bound identity only); terms text, no personal data",
  "web_terms_evidence.web_terms_ev_insert": "only an active ADMIN writes, as themselves (recorded_by = the bound identity; the guard also requires a waiting website-terms request); append-only",
  "web_source_rule_versions.web_rules_admin_read": "an active ADMIN reads every administrator's rule versions so a second administrator can review them (twins_web_bound_admin: the bound identity only)",
  "web_source_rule_versions.web_rules_admin_decide": "an active ADMIN may update another administrator's rule version; the guard allows only a decision (DRAFT -> APPROVED / REJECTED, supersede, invalidate), never an edit",
  "orders.orders_owner_only": "account-owned (no user_id): ownership through accounts.user_id",
  "positions.positions_owner_only": "account-owned: ownership through accounts.user_id",
  "portfolio_snapshots.portfolio_snapshots_owner_only": "account-owned: ownership through accounts.user_id",
  "fills.fills_owner_only": "order-owned: ownership through orders -> accounts.user_id",
  "twins_txn_identity.twins_txn_identity_own_transaction": "identity row of the caller's own transaction only",
  "counterfactual_reviews.counterfactual_reviews_shared_or_owner": "R2 closure D-R2-2: a review of a decision is its owner's; a candidate-only review (user_id NULL) is a platform row",
  "backtests.backtests_owner_only": "R2 closure D-R2-3: the owner column of a backtest is created_by (owner-only; owner-less rows are invisible)",
  // step 45 (0104, MD-03): the options contract master is provider-listed reference data, not personal; append-only; the import is stamped with its importing administrator
  "options_contract_master_imports.options_contract_master_imports_read": "any bound user reads the import history (provider reference data; no personal data)",
  "options_contract_master_imports.options_contract_master_imports_insert_admin": "an ACTIVE ADMIN inserts an import, only under their own id",
  "options_contract_master.options_contract_master_read": "any bound user reads the provider-listed contract rows (reference data)",
  "options_contract_master.options_contract_master_insert_admin": "an ACTIVE ADMIN inserts rows, only inside their own import's transaction (sealed)",
};
const DOOR_ROLES = ["twins_budget_door", "twins_telegram_door", "twins_marketplace_door", "twins_usage_reader", "twins_ai_gateway_door", "twins_web_door"]; // Web Intelligence (0079): the crawl scheduler / reconciler doors read only web-crawler instances, approved rule-version ids, source states and crawl jobs (ids out) // D49 (0077): the gateway door reads ONLY a platform owner's non-disconnected OpenRouter instance and its ACTIVE sealed credential
const SHARED_NULL = new Set(["ai_usage_records", "performance_snapshots", "risk_control_events", "counterfactual_reviews", "quant_datasets", "quant_instruments", "quant_fee_schedules"]); // the quant tables: PLATFORM rows (user_id NULL) are readable by every bound user

let o: pg.Client, c: pg.Client, A: Pipe, B: Pipe, ADMIN: string, tokA: string, tokB: string, tokAdmin: string;
let OWNER_TABLES: string[] = [], SEEDED: string[] = [], NO_SELECT: string[] = [];
const cols: Record<string, Array<{ name: string; type: string }>> = {};

type Attempt = { ok: boolean; rowCount: number; rows: Array<Record<string, unknown>>; code?: string; message?: string };
async function attempt(q: pg.Client, text: string, args: unknown[] = []): Promise<Attempt> {
  await q.query("savepoint s");
  try { const r = await q.query(text, args); await q.query("release savepoint s"); return { ok: true, rowCount: r.rowCount ?? 0, rows: r.rows }; }
  catch (e) { await q.query("rollback to savepoint s"); const err = e as { code?: string; message?: string }; return { ok: false, rowCount: 0, rows: [], code: err.code, message: err.message }; }
}
/** Runs `fn` inside one rolled-back transaction as the REAL API role, bound the way the API binds: twins_bind_session(token) executed by that role itself. token=null: no identity. */
async function asApi<R>(token: string | null, fn: (q: pg.Client) => Promise<R>): Promise<R> {
  await c.query("begin");
  try { await c.query(`set local session authorization ${APP}`); if (token) await c.query("select twins_bind_session($1)", [token]); return await fn(c); } finally { await c.query("rollback"); }
}
async function asSystem<R>(userId: string | null, fn: (q: pg.Client) => Promise<R>): Promise<R> {
  await c.query("begin");
  try { await c.query(`set local session authorization ${SYS}`); if (userId) await c.query("select twins_bind_system_user($1::uuid)", [userId]); return await fn(c); } finally { await c.query("rollback"); }
}
const q1 = async (q: pg.Client, text: string, args: unknown[] = []): Promise<number> => Number((await q.query(text, args)).rows[0]?.n ?? 0);
const hex = (n: number): string => randomUUID().replace(/-/g, "").repeat(2).slice(0, n);

async function seedStage10(p: Pipe): Promise<void> {
  const u = p.userId;
  const inst = (await o.query("insert into integration_instances (user_id, provider_id, name) values ($1, 'kite', 'kite-r2') returning id", [u])).rows[0].id as string;
  const tg = (await o.query("insert into integration_instances (user_id, provider_id, name) values ($1, 'telegram-intake', 'tg-r2') returning id", [u])).rows[0].id as string;
  await o.query("insert into telegram_connections (instance_id, user_id, public_ref, secret_envelope, key_id) values ($1, $2, $3, 'test-envelope-not-a-secret-' || repeat('x', 30), 'k1')", [tg, u, hex(32)]);
  await o.query("insert into integration_credentials (user_id, instance_id, version, envelope, key_id, secret_ref, idempotency_key) values ($1, $2, 1, $3, 'k1', $4, $5)", [u, inst, "e".repeat(48), `secretref:integration/${inst}/v1`, `r2-${hex(12)}`]);
  await o.query("insert into integration_events (user_id, instance_id, kind, actor) values ($1, $2, 'CREATED', 'system:r2')", [u, inst]);
  await o.query("insert into integration_test_runs (user_id, instance_id, ok) values ($1, $2, true)", [u, inst]);
  const run = (await o.query("insert into news_collection_runs (user_id, instance_id, source_id, idempotency_key) values ($1, $2, 'apify', $3) returning id", [u, inst, `r2-${hex(12)}`])).rows[0].id as string;
  await o.query("insert into news_budget_reservations (run_id, user_id, reserved_usd) values ($1, $2, 1)", [run, u]);
  await o.query("insert into news_ingest_errors (user_id, run_id, reason) values ($1, $2, 'PARSE_FAILED')", [u, run]);
  await o.query("insert into news_source_approvals (id, user_id, instance_id, kind, subject) values (gen_random_uuid(), $1, $2, 'LICENCE', 'rss-generic')", [u, inst]);
  const ai = (await o.query("insert into ai_task_runs (user_id, task, idempotency_key, input_sha256, input_chars) values ($1, 'SENTIMENT', $2, $3, 3) returning id", [u, `r2-${hex(12)}`, "a".repeat(64)])).rows[0].id as string;
  await o.query("insert into ai_budget_reservations (run_id, user_id, reserved_usd) values ($1, $2, 1)", [ai, u]);
  await o.query("insert into expert_diagnoses (user_id, agent_id, agent_version, idempotency_key, question, ai_run_id) values ($1, 'risk-expert', '1.0.0', $2, 'why was this refused?', $3)", [u, `r2-${hex(12)}`, ai]);
  await o.query(`insert into ai_usage_records (id, user_id, occurred_at, task, provider, model, prompt_id, prompt_version, prompt_sha256, input_tokens, output_tokens, cost_usd, latency_ms, attempt, outcome, request_id, gateway_version)
    values (gen_random_uuid(), $1, now(), 'SENTIMENT', 'openai', 'm', 'p', '1', $2, 1, 1, 0, 1, 1, 'OK', $3, 'g1')`, [u, "b".repeat(64), `r2-${hex(8)}`]);
  const mi = (await o.query("insert into marketplace_installations (user_id, module_id, status) values ($1, 'twins-reference-sma', 'FAILED') returning id", [u])).rows[0].id as string;
  await o.query("insert into marketplace_jobs (user_id, installation_id, kind, idempotency_key, status, finished_at) values ($1, $2, 'INSTALL', $3, 'FAILED', now())", [u, mi, `r2-${hex(12)}`]);
  await o.query("insert into marketplace_lifecycle_events (user_id, installation_id, event) values ($1, $2, 'INSTALL_FAILED')", [u, mi]);
  await o.query("insert into decision_watches (id, user_id, decision_id, action, idempotency_key) values (gen_random_uuid(), $1, $2, 'WATCH', $3)", [u, p.decisionId, `r2-${hex(12)}`]);
  await o.query("insert into performance_snapshots (id, user_id, scope, mode, period_start, period_end, metrics) values (gen_random_uuid(), $1, 'USER', 'PAPER', now() - interval '1 day', now(), '{}')", [u]);
}

beforeAll(async () => {
  o = await owner();
  c = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await c.connect();
  const roleSql = readFileSync("infrastructure/staging/app-role.sql", "utf8"), sysSql = readFileSync("infrastructure/staging/system-role.sql", "utf8");
  for (const r of [APP, SYS]) {
    await c.query(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${r}') then create role ${r} nologin; end if; end $$`);
    await c.query(roleSql.replaceAll(':"app_role"', `"${r}"`).replaceAll(":'app_role'", `'${r}'`));
  }
  await c.query(sysSql.replaceAll(':"system_role"', `"${SYS}"`).replaceAll(":'system_role'", `'${SYS}'`));
  A = await pipeline(); await trade(A, "close");
  B = await pipeline(); await trade(B, "close");
  await seedStage10(A); await seedStage10(B);
  ADMIN = randomUUID();
  await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)");
  await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', 'ADMIN', true)", [ADMIN, `${ADMIN}@example.invalid`]); await o.query("commit");
  [tokA, tokB, tokAdmin] = [await mintSessionToken(o, A.userId), await mintSessionToken(o, B.userId), await mintSessionToken(o, ADMIN)];
  OWNER_TABLES = (await o.query(`select c.relname from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'user_id' and not a.attisdropped
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relrowsecurity and c.relforcerowsecurity order by 1`)).rows.map((r) => r.relname as string);
  for (const t of OWNER_TABLES) {
    cols[t] = (await o.query(`select attname as name, format_type(atttypid, atttypmod) as type from pg_attribute where attrelid = $1::regclass and attnum > 0 and not attisdropped and attgenerated = '' and attidentity <> 'a' order by attnum`, [t])).rows as never;
    const n = (await o.query(`select count(*) filter (where user_id = $1)::int a, count(*) filter (where user_id = $2)::int b from "${t}"`, [A.userId, B.userId])).rows[0] as { a: number; b: number };
    if (n.a > 0 && n.b > 0) SEEDED.push(t);
  }
  // door-only tables (app-role.sql none_for_runtime): the runtime roles hold no privilege at all and reach the rows only through SECURITY DEFINER doors. Isolation there is "no access", asserted separately.
  NO_SELECT = (await o.query("select relname from pg_class where relname = any($1) and not has_table_privilege($2, oid, 'SELECT') order by 1", [OWNER_TABLES, APP])).rows.map((r) => r.relname as string);
}, 240_000);
afterAll(async () => {
  for (const r of [APP, SYS]) await c.query(`drop owned by ${r}`).then(() => c.query(`drop role if exists ${r}`)).catch(() => undefined);
  await c.end(); await closeClients();
});

describe("[STRUCTURAL] every owner table and every policy", () => {
  it("the roles under test are the real runtime roles: no superuser, no BYPASSRLS, no CREATE, no membership in a door role", async () => {
    const r = (await o.query("select rolname, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb from pg_roles where rolname = any($1) order by 1", [[APP, SYS]])).rows;
    expect(r).toEqual([APP, SYS].sort().map((rolname) => ({ rolname, rolsuper: false, rolbypassrls: false, rolcreaterole: false, rolcreatedb: false })));
    expect((await o.query("select count(*)::int n from pg_auth_members m join pg_roles g on g.oid = m.roleid join pg_roles u on u.oid = m.member where u.rolname = any($1)", [[APP, SYS]])).rows[0].n).toBe(0);
  });
  it("the sweep reaches the tables it claims: at least 40 owner tables, and the seeded set covers the trading chain and the Stage 10 tables", async () => {
    expect(OWNER_TABLES.length).toBeGreaterThanOrEqual(40);
    for (const t of ["accounts", "user_decisions", "user_decision_events", "decision_approvals", "execution_requests", "paper_orders", "paper_fills", "paper_positions", "paper_position_events", "trade_outcomes",
      "integration_instances", "integration_credentials", "integration_events", "news_collection_runs", "ai_task_runs", "expert_diagnoses", "marketplace_installations", "marketplace_jobs", "telegram_connections"]) expect(SEEDED, t).toContain(t);
    console.info(`[R2 sweep] owner tables: ${OWNER_TABLES.length}; seeded for both users: ${SEEDED.length}; structural-only: ${OWNER_TABLES.filter((t) => !SEEDED.includes(t)).join(", ")}`);
  });
  it("every policy on a forced table is permissive and is either the canonical owner predicate (USING and WITH CHECK) or a reviewed exception; door-role policies name only NOLOGIN, non-bypass door roles", async () => {
    const pols = (await o.query(`select c.relname t, p.polname n, p.polpermissive perm, p.polcmd::text cmd, array(select rolname from pg_roles where oid = any(p.polroles))::text[] roles,
      pg_get_expr(p.polqual, p.polrelid) u, pg_get_expr(p.polwithcheck, p.polrelid) w from pg_policy p join pg_class c on c.oid = p.polrelid where c.relforcerowsecurity or c.relrowsecurity`)).rows as Array<{ t: string; n: string; perm: boolean; cmd: string; roles: string[]; u: string | null; w: string | null }>;
    const unreviewed: string[] = [];
    for (const p of pols) {
      expect(p.perm, `${p.t}.${p.n} must be permissive`).toBe(true);
      if (p.roles.length > 0) { for (const r of p.roles) expect(DOOR_ROLES, `${p.t}.${p.n} grants rows to ${r}`).toContain(r); continue; }
      if (p.u === CANON && p.w === CANON && p.cmd === "*") continue;
      if (!POLICY_EXCEPTIONS[`${p.t}.${p.n}`]) unreviewed.push(`${p.t}.${p.n}`);
    }
    expect(unreviewed).toEqual([]);
    const doors = (await o.query("select rolname, rolcanlogin, rolbypassrls, rolsuper, (select count(*)::int from pg_auth_members m where m.roleid = r.oid) members from pg_roles r where rolname = any($1) order by 1", [DOOR_ROLES])).rows;
    expect(doors).toEqual(DOOR_ROLES.slice().sort().map((rolname) => ({ rolname, rolcanlogin: false, rolbypassrls: false, rolsuper: false, members: 0 })));
  });
  it("every forced owner table has at least one policy that applies to the runtime role, so a missing policy cannot silently mean 'no rows ever' or 'all rows'", async () => {
    const none = (await o.query(`select c.relname from pg_class c where c.relname = any($1) and not exists (select 1 from pg_policy p where p.polrelid = c.oid and p.polroles = '{0}')`, [OWNER_TABLES])).rows.map((r) => r.relname);
    expect(none).toEqual([]);
  });
  it("no DELETE or TRUNCATE privilege on any owner table for either runtime role", async () => {
    const r = (await o.query(`select relname, r from pg_class c, unnest($2::text[]) r where c.relname = any($1) and (has_table_privilege(r, c.oid, 'DELETE') or has_table_privilege(r, c.oid, 'TRUNCATE'))`, [OWNER_TABLES, [APP, SYS]])).rows;
    expect(r).toEqual([]);
  });
  it("[FK OWNERSHIP] every foreign key between two owner tables carries the owner column, except the reviewed self-reference outcome_attributions.supersedes_id (guarded by a trigger, see R2_TENANCY_AUDIT T-04)", async () => {
    const r = (await o.query(`select k.conname, k.conrelid::regclass::text child, k.confrelid::regclass::text parent from pg_constraint k
      where k.contype = 'f' and k.conrelid::regclass::text = any($1) and k.confrelid::regclass::text = any($1)
        and not exists (select 1 from pg_attribute a where a.attrelid = k.conrelid and a.attnum = any(k.conkey) and a.attname in ('user_id', 'account_id'))
        and not (k.conrelid = 'accounts'::regclass and k.confrelid = 'broker_connections'::regclass)`, [OWNER_TABLES])).rows; // accounts->broker_connections has BOTH a single-column (ON DELETE SET NULL) and a composite (id, user_id) key
    // counterfactual_reviews_decision_fk (0033, id only) now sits beside the composite counterfactual_reviews_owner_fk (0061), which pins the owner (R2 closure D-R2-2)
    expect(r.map((x) => `${x.child}->${x.parent}:${x.conname}`).sort()).toEqual(["counterfactual_reviews->user_decisions:counterfactual_reviews_decision_fk", "outcome_attributions->outcome_attributions:outcome_attributions_supersedes_fk",
      // R5: a configuration may name its owner's dataset OR a PLATFORM dataset (which has no user), so this key cannot carry a column NAMED user_id. Since 0067 it carries the dataset's OWNER KEY instead
      // (dataset_id, dataset_owner_key) -> quant_datasets (id, owner_key), with CHECK (dataset_owner_key = user_id OR = the nil UUID): ownership is in the key, for every role. Verified in tests/integration/quant/r5ReviewedExceptions.test.ts
      "quant_backtest_configs->quant_datasets:quant_backtest_configs_dataset_owner_fk"]);
  });
  it("[FK OWNERSHIP] over every row any test wrote: no child row of an owner table points at a parent row of a different user", async () => {
    const fks = (await o.query(`select k.conrelid::regclass::text child, k.confrelid::regclass::text parent,
        array(select a.attname from unnest(k.conkey) with ordinality x(n, i) join pg_attribute a on a.attrelid = k.conrelid and a.attnum = x.n order by x.i)::text[] ccols,
        array(select a.attname from unnest(k.confkey) with ordinality x(n, i) join pg_attribute a on a.attrelid = k.confrelid and a.attnum = x.n order by x.i)::text[] pcols
      from pg_constraint k where k.contype = 'f' and k.conrelid::regclass::text = any($1) and k.confrelid::regclass::text = any($1)
        and exists (select 1 from pg_attribute a where a.attrelid = k.confrelid and a.attname = 'user_id') and exists (select 1 from pg_attribute a where a.attrelid = k.conrelid and a.attname = 'user_id')`, [OWNER_TABLES])).rows as Array<{ child: string; parent: string; ccols: string[]; pcols: string[] }>;
    expect(fks.length).toBeGreaterThan(30);
    for (const f of fks) {
      const on = f.ccols.map((cc, i) => `ch."${cc}" = pa."${f.pcols[i]}"`).filter((x, i) => f.ccols[i] !== "user_id").join(" and ");
      // R5 reviewed exception: a backtest configuration may name a PLATFORM dataset, which belongs to no user (user_id NULL, shared and read-only). It must still never name ANOTHER USER's private dataset.
      const shared = f.child === "quant_backtest_configs" && f.parent === "quant_datasets" ? " and pa.user_id is not null" : "";
      const bad = await q1(o, `select count(*)::int n from "${f.child}" ch join "${f.parent}" pa on ${on} where ch.user_id is distinct from pa.user_id${shared}`);
      expect(bad, `${f.child} -> ${f.parent}`).toBe(0);
    }
  });
});

describe("[BEHAVIOURAL] trader A against trader B's rows, as the real API role bound by session token", () => {
  it("0. door-only owner tables refuse every direct access by both runtime roles (42501), bound or not", async () => {
    expect(NO_SELECT).toEqual(["access_code_expiry", "account_requests", "ai_budget_reservations", "auth_challenges", "backtest_results", "news_budget_reservations", "platform_super_admins"]); // access_code_expiry: D52 (0085), only through the Access Code doors // account_requests: D44/D45 (0075), only through the request doors // auth_challenges: D36/D38 (0074), touched only by the authentication role's doors // platform_super_admins: D28, read only through twins_is_super_admin // backtest_results: R2 closure D-R2-3 (backtesting unavailable to every runtime role)
    for (const t of NO_SELECT) {
      for (const run of [(f: (q: pg.Client) => Promise<void>) => asApi(tokA, f), (f: (q: pg.Client) => Promise<void>) => asSystem(A.userId, f)]) await run(async (q) => {
        for (const sql of [`select 1 from "${t}" limit 1`, `update "${t}" set user_id = user_id`, `delete from "${t}"`]) expect((await attempt(q, sql)).code, `${t}: ${sql}`).toBe("42501");
      });
    }
  });
  it("1. A reads exactly A's own rows in every seeded owner table (no more, no fewer)", async () => {
    for (const t of SEEDED.filter((x) => !NO_SELECT.includes(x))) {
      const expected = await q1(o, `select count(*)::int n from "${t}" where user_id = $1`, [A.userId]);
      const nulls = SHARED_NULL.has(t) ? await q1(o, `select count(*)::int n from "${t}" where user_id is null`) : 0;
      await asApi(tokA, async (q) => {
        const sel = await attempt(q, `select count(*) filter (where user_id = $1)::int own, count(*)::int total from "${t}"`, [A.userId]);
        expect(sel.ok, `${t}: ${sel.message}`).toBe(true);
        expect(sel.rows[0], t).toEqual({ own: expected, total: expected + nulls });
      });
    }
  });
  it("2. A cannot read B's rows: filtering by B's user id or by B's row ids returns nothing", async () => {
    for (const t of SEEDED.filter((x) => !NO_SELECT.includes(x))) {
      const hasId = cols[t]!.some((x) => x.name === "id");
      const bIds = hasId ? (await o.query(`select id from "${t}" where user_id = $1`, [B.userId])).rows.map((r) => r.id) : [];
      await asApi(tokA, async (q) => {
        expect(await q1(q, `select count(*)::int n from "${t}" where user_id = $1`, [B.userId]), t).toBe(0);
        if (hasId) expect(await q1(q, `select count(*)::int n from "${t}" where id = any($1)`, [bIds]), t).toBe(0);
      });
    }
  });
  it("3. A cannot update B's rows (no privilege, or zero rows visible); B's rows are unchanged", async () => {
    for (const t of SEEDED.filter((x) => !NO_SELECT.includes(x))) {
      const before = (await o.query(`select md5(string_agg(x::text, '|' order by x::text)) h from "${t}" x where user_id = $1`, [B.userId])).rows[0].h;
      await asApi(tokA, async (q) => {
        const col = cols[t]!.find((x) => x.name !== "user_id" && x.name !== "id")!.name;
        const r = await attempt(q, `update "${t}" set "${col}" = "${col}" where user_id = $1`, [B.userId]);
        if (r.ok) expect(r.rowCount, t).toBe(0); else expect(r.code, `${t}: ${r.message}`).toBe("42501");
      });
      expect((await o.query(`select md5(string_agg(x::text, '|' order by x::text)) h from "${t}" x where user_id = $1`, [B.userId])).rows[0].h, t).toBe(before);
    }
  });
  it("4. A cannot delete B's rows: the runtime role holds no DELETE on any owner table", async () => {
    for (const t of SEEDED.filter((x) => !NO_SELECT.includes(x))) await asApi(tokA, async (q) => {
      const r = await attempt(q, `delete from "${t}" where user_id = $1`, [B.userId]);
      expect(r.ok, t).toBe(false); expect(r.code, `${t}: ${r.message}`).toBe("42501");
    });
  });
  it("5. A cannot insert a row claiming B; where the same insert claiming A succeeds, the refusal for B is the row-level-security WITH CHECK (42501)", async () => {
    const report: string[] = [];
    for (const t of SEEDED.filter((x) => !NO_SELECT.includes(x))) {
      const list = cols[t]!.map((x) => `"${x.name}"`).join(", ");
      const fresh = (user: string) => {
        const o2: Record<string, unknown> = { user_id: user };
        for (const x of cols[t]!) {
          if (x.name === "id" && x.type === "uuid") o2["id"] = randomUUID();
          if (/(^|_)idempotency_key$|^insight_key$|^run_key$|^dedupe_key$/.test(x.name)) o2[x.name] = `r2-${hex(16)}`;
          if (x.name === "public_ref") o2[x.name] = hex(32);
        }
        return JSON.stringify(o2);
      };
      const clone = `insert into "${t}" (${list}) select ${list} from jsonb_populate_record(null::"${t}", (select to_jsonb(s) || $1::jsonb from "${t}" s where s.user_id = $2 limit 1))`;
      const bBefore = await q1(o, `select count(*)::int n from "${t}" where user_id = $1`, [B.userId]);
      await asApi(tokA, async (q) => {
        const control = await attempt(q, clone, [fresh(A.userId), A.userId]);
        const claim = await attempt(q, clone, [fresh(B.userId), A.userId]);
        expect(claim.ok, `${t}: inserting a row for B succeeded`).toBe(false);
        if (control.ok) expect(claim.code, `${t}: ${claim.message}`).toBe("42501");
        report.push(`${t}:${control.ok ? "control-ok" : `control-${control.code}`}/claim-${claim.code}`);
      });
      expect(await q1(o, `select count(*)::int n from "${t}" where user_id = $1`, [B.userId]), t).toBe(bBefore);
    }
    console.info(`[R2 sweep] insert-claiming-B: ${report.join(" ")}`);
  });
  it("6. A cannot hand A's own rows to B (ownership change on update is refused); A's rows keep their owner", async () => {
    for (const t of SEEDED.filter((x) => !NO_SELECT.includes(x))) {
      const aBefore = await q1(o, `select count(*)::int n from "${t}" where user_id = $1`, [A.userId]);
      await asApi(tokA, async (q) => {
        const r = await attempt(q, `update "${t}" set user_id = $1 where user_id = $2`, [B.userId, A.userId]);
        expect(r.ok, `${t}: ownership change succeeded`).toBe(false);
        expect(["42501", "P0001", "23514", "55000"], `${t}: ${r.code} ${r.message}`).toContain(r.code); // 42501 RLS / privilege; P0001/23514/55000 append-only or integrity triggers
      });
      expect(await q1(o, `select count(*)::int n from "${t}" where user_id = $1`, [A.userId]), t).toBe(aBefore);
    }
  });
  it("6b. account-owned tables (orders, positions, fills, portfolio snapshots): A sees none of B's account's rows and cannot write them", async () => {
    await asApi(tokA, async (q) => {
      expect(await q1(q, "select count(*)::int n from orders where account_id = $1", [B.accountId])).toBe(0);
      expect(await q1(q, "select count(*)::int n from positions where account_id = $1", [B.accountId])).toBe(0);
      expect(await q1(q, "select count(*)::int n from portfolio_snapshots where account_id = $1", [B.accountId])).toBe(0);
      expect(await q1(q, "select count(*)::int n from fills f join orders o on o.id = f.order_id where o.account_id = $1", [B.accountId])).toBe(0);
      for (const t of ["orders", "positions", "fills"]) { const r = await attempt(q, `update "${t}" set id = id`); expect(r.code, t).toBe("42501"); }
    });
  });
});

describe("[JOIN/AGGREGATE] composed reads stay inside the caller's rows", () => {
  it("7. joins across the decision -> execution -> outcome chain return only A's rows, even when joined on B's ids", async () => {
    await asApi(tokA, async (q) => {
      const j = (await q.query(`select count(*)::int n, count(*) filter (where d.user_id <> $1 or p.user_id <> $1 or f.user_id <> $1)::int foreign_rows
        from user_decisions d join paper_orders p on p.decision_id = d.id join paper_fills f on f.order_id = p.id`, [A.userId])).rows[0];
      expect(j.n).toBeGreaterThan(0); expect(j.foreign_rows).toBe(0);
      expect(await q1(q, "select count(*)::int n from paper_positions p join trade_outcomes t on t.paper_position_id = p.id where p.decision_id = $1 or t.decision_id = $1", [B.decisionId])).toBe(0);
      expect(await q1(q, "select count(*)::int n from accounts a left join paper_positions p on p.account_id = a.id where a.id = $1 or p.account_id = $1", [B.accountId])).toBe(0);
    });
  });
  it("8. aggregates over every seeded owner table see exactly one owner; the security_invoker views inherit the base tables' policies", async () => {
    for (const t of SEEDED.filter((x) => !NO_SELECT.includes(x))) await asApi(tokA, async (q) => {
      const r = (await q.query(`select array_agg(distinct user_id::text) filter (where user_id is not null) u from "${t}"`)).rows[0].u as string[];
      expect(r, t).toEqual([A.userId]);
    });
    await asApi(tokA, async (q) => {
      const facts = (await q.query("select account_id, user_id from account_portfolio_facts")).rows;
      expect(facts.length).toBeGreaterThan(0); for (const f of facts) expect(f.user_id).toBe(A.userId);
      expect(facts.map((f) => f.account_id)).not.toContain(B.accountId);
      const chk = (await q.query("select distinct user_id from paper_position_fill_check")).rows.map((r) => r.user_id); expect(chk).toEqual([A.userId]);
    });
    const opts = (await o.query("select relname, reloptions from pg_class where relname in ('account_portfolio_facts', 'paper_position_fill_check') order by 1")).rows;
    for (const v of opts) expect(v.reloptions, v.relname).toContain("security_invoker=true");
  });
  it("8b. with NO bound identity the API role sees no owner row at all (only shared platform rows), and can write none", async () => {
    for (const t of OWNER_TABLES.filter((x) => !NO_SELECT.includes(x))) await asApi(null, async (q) => {
      const r = await attempt(q, `select count(*) filter (where user_id is not null)::int n from "${t}"`);
      if (r.ok) expect(r.rows[0]!.n, t).toBe(0); else expect(r.code, t).toBe("42501");
    });
  });
});

describe("[SYSTEM] background identity", () => {
  it("10. the system role bound to A sees exactly A's rows; unbound it sees none; it cannot bind by session token and the API role cannot name a user", async () => {
    for (const t of SEEDED.filter((x) => !NO_SELECT.includes(x))) {
      const expected = await q1(o, `select count(*)::int n from "${t}" where user_id = $1`, [A.userId]);
      await asSystem(A.userId, async (q) => { expect(await q1(q, `select count(*) filter (where user_id is not null)::int n from "${t}"`), t).toBe(expected); });
      await asSystem(null, async (q) => { const r = await attempt(q, `select count(*) filter (where user_id is not null)::int n from "${t}"`); if (r.ok) expect(r.rows[0]!.n, t).toBe(0); });
    }
    await asSystem(null, async (q) => { expect((await attempt(q, "select twins_bind_session($1)", [tokA])).code).toBe("42501"); });
    await asApi(null, async (q) => { expect((await attempt(q, "select twins_bind_system_user($1::uuid)", [A.userId])).code).toBe("42501"); });
  });
  it("10b. a bound transaction cannot re-bind to another user (the identity is fixed for the transaction)", async () => {
    await asSystem(A.userId, async (q) => { const r = await attempt(q, "select twins_bind_system_user($1::uuid)", [B.userId]); expect(r.ok).toBe(false); expect(await q1(q, "select count(*)::int n from accounts where user_id = $1", [B.userId])).toBe(0); });
    await asApi(tokA, async (q) => { const r = await attempt(q, "select twins_bind_session($1)", [tokB]); expect(r.ok).toBe(false); expect(await q1(q, "select count(*)::int n from accounts where user_id = $1", [B.userId])).toBe(0); });
  });
});

describe("[ADMIN] administrator access is intentional and narrow", () => {
  it("an ADMIN bound by session sees no trader-owned row in any owner table except the reviewed admin-review table news_source_approvals", async () => {
    const leaks: string[] = [];
    for (const t of SEEDED.filter((x) => !NO_SELECT.includes(x))) await asApi(tokAdmin, async (q) => {
      const n = await q1(q, `select count(*)::int n from "${t}" where user_id = any($1)`, [[A.userId, B.userId]]);
      if (n > 0) leaks.push(t);
    });
    expect(leaks).toEqual(["news_source_approvals"]);
  });
});

describe("[LEGACY BOUNDARY] private rows never link into the single-operator legacy book (R2-B)", () => {
  it("over every row any test wrote: the bridge columns from private tables into the legacy pipeline are NULL", async () => {
    // R2 closure correction: `orders` is NOT in this row check. The legacy execution tables (orders / fills / positions, 0000) are DESIGNED to cite a legacy risk decision (the 0014 guard requires an approved one),
    // and owner-run legacy-schema fixtures (database.schema.test, riskApproval.test) write such rows; R2 passed only because this file ran first. The invariant that holds is that no RUNTIME role can write
    // orders at all (next test), so no trader path creates that link. Recorded as a remaining dependency in docs/twins/R2_DECISION_1_LEGACY_ISOLATION.md.
    const r = (await o.query(`select (select count(*) from user_decisions where risk_decision_id is not null)::int ud, (select count(*) from trade_outcomes where paper_trade_id is not null)::int tro`)).rows[0];
    expect(r).toEqual({ ud: 0, tro: 0 });
  });
  it("the only door that creates a decision cannot set a legacy link, and the runtime role cannot write user_decisions or orders directly", async () => {
    const src = (await o.query("select prosrc from pg_proc where proname = 'twins_create_user_decision'")).rows.map((x) => x.prosrc as string);
    expect(src).toHaveLength(1); expect(src[0]).not.toMatch(/risk_decision_id/);
    for (const t of ["user_decisions", "orders"]) for (const priv of ["INSERT", "UPDATE"]) expect((await o.query("select has_table_privilege($1, $2, $3) p", [APP, t, priv])).rows[0].p, `${t} ${priv}`).toBe(false);
    expect((await o.query("select has_column_privilege($1, 'trade_outcomes', 'paper_trade_id', 'UPDATE') p", [APP])).rows[0].p).toBe(false);
  });
});

describe("[DEFINER] privileged functions reachable by the runtime role", () => {
  it("11/12. every SECURITY DEFINER function the API role may execute either acts only for the bound user, or is a reviewed identifier-only / aggregate / platform door", async () => {
    const fns = (await o.query(`select p.oid::regprocedure::text fn, p.prosrc src from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef and has_function_privilege($1, p.oid, 'EXECUTE') order by 1`, [APP])).rows as Array<{ fn: string; src: string }>;
    /** Doors that do not take their scope from the bound user, with the reason each is safe. Reviewed in R2 (R2_RLS_AND_PRIVILEGE_VERIFICATION.md section 4). */
    const REVIEWED: Record<string, string> = {
      "twins_bind_session(text)": "establishes the identity from a live session token",
      "twins_list_active_accounts()": "identifier-only cross-user listing for the cycles (account id, user id)",
      "twins_list_active_account_users(integer)": "identifier-only cross-user listing for the cycles",
      "twins_due_inbox_retries(integer)": "identifier-only cross-user listing for the inbox retry cycle (notification, trader, channel, attempt, error code); each retry then runs in the trader's own bound transaction (0088)",
      "twins_clear_login_failures(text)": "auth bookkeeping by e-mail hash",
      "twins_create_user(text,text,text,text,uuid)": "registration / admin creation; role checks inside",
      "twins_telegram_webhook_lookup(text)": "webhook resolves a public ref to an instance before any user is known",
      "twins_telegram_webhook_record(text,bigint,text)": "webhook dedupe record keyed by the public ref",
      "twins_news_platform_usage()": "platform budget totals, no per-user rows",
      "twins_ai_budget_usage()": "platform budget totals, no per-user rows",
      "twins_ai_platform_breakdown()": "per-model totals, no per-user rows (INT-05)",
      "twins_expert_usage()": "admin aggregate, no per-user rows",
      "twins_marketplace_usage()": "admin aggregate, no per-user rows",
      "twins_marketplace_queue_state()": "admin aggregate, no per-user rows",
      "twins_paper_set_switch(boolean,text,text)": "platform paper switch; admin check inside",
      "twins_record_risk_approval(uuid,uuid,text,text,jsonb,text,timestamp with time zone)": "legacy operator approval (platform boundary, R2_LEGACY_PIPELINE_REMEDIATION)",
      "twins_research_assessment(uuid,uuid,integer)": "legacy platform research read",
      "twins_agent_evidence_fp(uuid,text)": "legacy platform evidence fingerprint",
      // R3 (0063, R3_SECURITY_REVIEW.md section 2): reviewed. The two lists return nothing unless an ACTIVE ADMIN is bound (twins_ops_is_admin); the two summaries return aggregates only, no user, run or instance.
      "twins_budget_uncertain_list(integer)": "admin-only worklist (twins_ops_is_admin); owners as 12-hex pseudonyms, no private content",
      "twins_budget_reconciliation_log(integer)": "admin-only ledger read (twins_ops_is_admin); owners as pseudonyms",
      "twins_budget_uncertain_summary()": "aggregate counts / totals / oldest age per category, no per-user or per-run rows",
      "twins_ops_integration_summary()": "aggregate integration states per provider, no instance, user or configuration",
      // D27/D28 (0071): reviewed. One boolean for one id; and the worker's distribution view (active traders with their latest administrator policy: ids and policy fields, no trading data).
      "twins_is_super_admin(uuid)": "one boolean for one user id (is this an active administrator carrying the platform-owner flag); no row content",
      // Phase 8 step 10 (0091, GR-05): reviewed. The worker's read of the administrator's verdict for the candidates it is about to distribute: candidate id, APPROVED/REJECTED and the review id
      // (no reason, no author, no user). Candidates are platform-wide; the review door itself checks the bound ACTIVE ADMIN (twins_bound_user_id).
      "twins_candidate_reviews(uuid[])": "identifier-only verdicts for platform-wide candidates (candidate id, APPROVED/REJECTED, review id); no reason, author or user",
      "twins_telegram_link_redeem(text,bigint,bigint,text)": "binds a private Telegram chat to the trader whose one-time code (hash, unexpired, unused, active account) it presents; returns the trader and link ids only (0101)",
      "twins_telegram_link_for_chat(bigint,bigint)": "identifier-only: the trader and link of an active link on that chat, for the Telegram user who linked it (0101)",
      "twins_trader_bot_source()": "identifier-only: which platform owner's enabled, authenticated telegram-signals hub connection runs the trader bot (instance, owner, credential version); the token is then read in the owner's own bound transaction (0102)",
      "twins_telegram_active_links()": "identifier-only cross-user listing for the trader bot (trader, link, chat, linked time); every send then runs in the trader's own bound transaction (0101)",
      "twins_distribution_policies()": "active traders' ids and the policy an administrator set for each, including its capital CEILING since 0074 (never the trader's own capital, positions, decisions or other private data)",
      // D35 (0074): retired. The D30 link door answers NULL and reads or writes nothing (kept defined so the role scripts' grants stay valid); its replacement twins_invitation_issue acts only for the bound administrator.
      "twins_invitation_create(uuid,text,text,text,timestamp with time zone)": "retired by migration 0074: returns NULL, reads and writes nothing",
      // D44 (0075): retired. Trader invitations were replaced by account requests; the regenerate door returns no row and reads or writes nothing (kept defined so the role scripts' grants stay valid).
      "twins_invitation_regenerate(uuid,uuid,text,timestamp with time zone)": "retired by migration 0075: returns no row, reads and writes nothing",
      // D50 (0078): retired. The Stage 10.6 env-limit reservation door answers DENIED and reads or writes nothing (kept defined so the role scripts' grants stay valid); every reservation goes through twins_ai_reserve_policy.
      "twins_ai_reserve(uuid,numeric,numeric,numeric,numeric,numeric)": "retired by migration 0078: returns DENIED, reads and writes nothing",
      // step 45 (0105, security review finding 4): the trader bot runs outside any request; it lists links and reads its own sealed token only through these
      "twins_telegram_active_link_identities()": "identifier-only cross-user listing for the trader bot (trader, link, chat, Telegram user, linked time; TRADER accounts only); every send then binds the trader through that link (0105)",
      "twins_trader_bot_credential()": "the ACTIVE sealed envelope (ciphertext) of THE connection twins_trader_bot_source names, and nothing else; opened only in the API process (0105)",
    };
    const unreviewed = fns.filter((f) => !/twins_bound_user_id\s*\(/.test(f.src) && !REVIEWED[f.fn.replace(/ /g, "").replace("timestampwithtimezone", "timestamp with time zone")] && !REVIEWED[f.fn]).map((f) => f.fn);
    expect(unreviewed).toEqual([]);
    expect(fns.map((f) => f.fn)).not.toContain("twins_bind_system_user(uuid)");
  });
  it("the admin aggregate doors return no user identifier column", async () => {
    for (const f of ["twins_ai_platform_breakdown", "twins_expert_usage", "twins_marketplace_usage", "twins_marketplace_queue_state", "twins_news_platform_usage", "twins_ai_budget_usage"]) {
      const out = (await o.query("select coalesce(array_agg(n), '{}') n from (select unnest(proargnames) n, unnest(proargmodes) m from pg_proc where proname = $1) x where m in ('o', 't')", [f])).rows[0].n as string[];
      const ret = (await o.query("select pg_get_function_result(oid) r from pg_proc where proname = $1", [f])).rows[0].r as string;
      expect(out.concat(ret), f).not.toEqual(expect.arrayContaining([expect.stringMatching(/user_id|email/)]));
      expect(ret, f).not.toMatch(/user_id|email/);
    }
  });
});
