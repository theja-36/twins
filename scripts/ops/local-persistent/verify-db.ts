/**
 * Read-only verification of a persistent local database: migrations, role attributes, the repository's own privilege checkers, row-level security and
 * the append-only controls, each probed over a REAL connection as the role in question. Every write attempt is one that must be refused, and every
 * owner probe runs inside a transaction that is rolled back, so the database is left exactly as it was. Prints PASS / FAIL lines; exit 1 on any FAIL.
 */
import { readFileSync } from "node:fs";
import pg from "pg";
import { enforceLiveTradingGuard } from "../../../packages/config/src/index";

enforceLiveTradingGuard("local-verify-db"); // like every TWINS process: refuses to run in a live-trading configuration
import { checkApiRoleBoundary, checkIdentityBinding, checkRuntimeRolePrivileges } from "../../../packages/audit-chain/src/index";
import { EVIDENCE_GUARDS_SQL } from "../../../packages/database/src/evidenceGuards";

let failed = 0;
const line = (ok: boolean, what: string, detail = ""): void => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"}  ${what}${detail ? `  [${detail}]` : ""}`); };
const env = (k: string): string => { const v = process.env[k]; if (!v) throw new Error("start this through twins-local.sh verify-db"); return v; };
/** SQLSTATE of the refusal, or "allowed" when the statement ran. */
async function refusal(c: pg.Client, sql: string): Promise<string> {
  await c.query("begin");
  try { await c.query(sql); return "allowed"; } catch (e) { return String((e as { code?: string }).code ?? "error"); } finally { await c.query("rollback"); }
}
const DENIED = "42501";

async function main(): Promise<void> {
  const open = async (k: string): Promise<pg.Client> => { const c = new pg.Client({ connectionString: env(k) }); await c.connect(); return c; };
  const owner = await open("V_OWNER"), app = await open("V_APP"), auth = await open("V_AUTH"), platform = await open("V_PLATFORM"), system = await open("V_SYSTEM");
  // Phase C SE-13 (0106): the trader bot's own role; checked when the launcher provides it (an instance set up before 0106 has no such role until its next `up`)
  const bot = process.env["V_TRADER_BOT"] ? await open("V_TRADER_BOT") : null;
  const one = async (c: pg.Client, sql: string): Promise<Record<string, unknown>> => (await c.query(sql)).rows[0] as Record<string, unknown>;
  try {
    // 1. migrations
    const journal = (JSON.parse(readFileSync("packages/database/drizzle/meta/_journal.json", "utf8")) as { entries: unknown[] }).entries.length;
    const applied = Number((await one(owner, "select count(*)::int as n from drizzle.__drizzle_migrations"))["n"]);
    line(applied === journal, "every migration in the repository is applied", `${applied} of ${journal}`);

    // 2. role attributes
    const roles = (await owner.query("select rolname, rolcanlogin, rolsuper, rolcreaterole, rolcreatedb, rolreplication, rolbypassrls from pg_roles where rolname like 'twins\\_%' order by 1")).rows as Record<string, unknown>[];
    for (const name of ["twins_app", "twins_auth", "twins_platform", "twins_system", ...(bot ? ["twins_trader_bot"] : [])]) {
      const r = roles.find((x) => x["rolname"] === name);
      line(!!r && r["rolcanlogin"] === true && !r["rolsuper"] && !r["rolcreaterole"] && !r["rolcreatedb"] && !r["rolreplication"] && !r["rolbypassrls"], `${name}: login only, not superuser, cannot create roles or databases, cannot bypass row security`);
    }
    for (const name of ["twins_ops_door", "twins_auth_door", "twins_control_writer"]) {
      const r = roles.find((x) => x["rolname"] === name);
      line(!!r && r["rolcanlogin"] === false && !r["rolsuper"] && !r["rolbypassrls"], `${name}: exists, cannot log in, not superuser, cannot bypass row security`);
    }
    line(roles.filter((r) => r["rolsuper"]).map((r) => r["rolname"]).join(",") === "twins_owner", "the only superuser among the twins roles is the owner (migrations and backups only)");

    // 3. the repository's own checkers, run from each role's own connection (the API and worker run the same ones at start-up under APP_ENV=staging)
    const show = (p: string[]): string => (p.length ? p.slice(0, 6).join(", ") : "no problems");
    for (const [label, c] of [["twins_app", app], ["twins_system", system]] as const) { const p = await checkRuntimeRolePrivileges(c); line(p.length === 0, `${label}: audit and control tables are append-only or unreachable for it`, show(p)); }
    { const p = await checkIdentityBinding(app, "api"); line(p.length === 0, "twins_app: can bind a user only from a live session token", show(p)); }
    { const p = await checkIdentityBinding(system, "system"); line(p.length === 0, "twins_system: binds a named user, has no session-token door", show(p)); }
    for (const [label, c, kind] of [["twins_app", app, "api_runtime"], ["twins_auth", auth, "auth"], ["twins_platform", platform, "platform"], ["twins_system", system, "system"]] as const) { const p = await checkApiRoleBoundary(c, kind); line(p.length === 0, `${label}: holds exactly its boundary`, show(p)); }

    // 4. row-level security
    // The one reviewed exception (tests/integration/database/stage02.test.ts): twins_txn_identity is the identity mechanism itself. Its rows are written only by the owner's SECURITY DEFINER doors, and the
    // runtime roles can only SELECT the row of their own transaction, so FORCE (which would bind the owner's doors too) is deliberately not set.
    const rls = await one(owner, "select count(*) filter (where relrowsecurity and relforcerowsecurity)::int as forced, coalesce(string_agg(c.relname, ',' order by c.relname) filter (where relrowsecurity and not relforcerowsecurity), '') as unforced from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r'");
    // The second reviewed exception (migration 0087, G-19, 26 Nov 2026): audit_events. Row-level security is ENABLED so runtime transactions see only what the two policies allow, and
    // deliberately NOT forced, so the table owner (migrations, the chain verifier and every SECURITY DEFINER door that writes an audit row, incl. the chain trigger) keeps the whole chain.
    // Checked strictly below: exactly the two reviewed policies, no more and no fewer.
    line(Number(rls["forced"]) > 0 && rls["unforced"] === "audit_events,twins_txn_identity", "row-level security is FORCED wherever it is enabled, except the two reviewed tables (identity, audit trail)", `${rls["forced"]} tables forced; not forced: ${rls["unforced"] || "none"}`);
    const aud = await one(owner, "select c.relrowsecurity as r, c.relforcerowsecurity as f, (select coalesce(string_agg(policyname || ':' || cmd, ',' order by policyname), '') from pg_policies where schemaname = 'public' and tablename = 'audit_events') as p from pg_class c where c.oid = 'public.audit_events'::regclass");
    line(aud["r"] === true && aud["f"] === false && aud["p"] === "audit_events_insert:INSERT,audit_events_read:SELECT", "audit_events: row-level security on (not forced) with exactly the two reviewed policies (0087)", `enabled ${String(aud["r"])}, forced ${String(aud["f"])}, policies ${String(aud["p"]) || "none"}`);
    const idt = await one(owner, "select bool_or(has_table_privilege(r, 'public.twins_txn_identity', 'INSERT') or has_table_privilege(r, 'public.twins_txn_identity', 'UPDATE') or has_table_privilege(r, 'public.twins_txn_identity', 'DELETE')) as w from unnest(array['twins_app', 'twins_system', 'twins_auth', 'twins_platform']) r");
    line(idt["w"] === false, "no runtime role can write the identity table directly (only the database's own doors can)");
    for (const t of ["integration_instances", "integration_credentials", "quant_datasets", "quant_bars", "quant_signal_sets", "quant_signals"]) {
      const r = await one(owner, `select relrowsecurity and relforcerowsecurity as ok from pg_class where oid = 'public.${t}'::regclass`);
      line(r["ok"] === true, `${t}: row-level security forced`);
    }
    const total = Number((await one(owner, "select count(*)::int as n from integration_instances"))["n"]);
    const seen = Number((await one(app, "select count(*)::int as n from integration_instances"))["n"]);
    line(seen === 0, "twins_app with NO user bound sees no provider connection", `${seen} visible of ${total} stored`);
    line((await refusal(app, "insert into integration_instances (user_id, provider_id, name) values (gen_random_uuid(), 'mock-test', 'probe')")) !== "allowed", "twins_app with no user bound cannot create a provider connection");

    // 5. refusals over real connections
    const expect = async (c: pg.Client, who: string, what: string, sql: string): Promise<void> => { const code = await refusal(c, sql); line(code === DENIED, `${who} cannot ${what}`, code === DENIED ? "permission denied" : code); };
    await expect(app, "twins_app", "update the audit trail", "update audit_events set event_type = event_type");
    await expect(app, "twins_app", "delete from the audit trail", "delete from audit_events");
    await expect(app, "twins_app", "truncate the audit trail", "truncate audit_events");
    await expect(app, "twins_app", "read password hashes", "select password_hash from users limit 1");
    await expect(app, "twins_app", "read sessions", "select 1 from user_sessions limit 1");
    await expect(app, "twins_app", "act as a named user (the system door)", "select twins_bind_system_user(gen_random_uuid())");
    await expect(app, "twins_app", "bind anyone through an unlinked Telegram chat (0105)", "select twins_bind_telegram_link(1, 1)");
    // Phase C SE-13 (0106): the API role holds none of the trader bot's doors; the bot role holds them and nothing that names or session-binds a user, and no stored credential
    await expect(app, "twins_app", "list the Telegram-linked traders (the bot's door, 0106)", "select * from twins_telegram_active_link_identities()");
    await expect(app, "twins_app", "read the trader bot's sealed credential (the bot's door, 0106)", "select * from twins_trader_bot_credential()");
    if (bot) {
      { const p = await checkApiRoleBoundary(bot, "trader_bot"); line(p.length === 0, "twins_trader_bot: holds the bot doors and exactly its boundary", show(p)); }
      await expect(bot, "twins_trader_bot", "bind a session token", "select twins_bind_session('tws_probe')");
      await expect(bot, "twins_trader_bot", "act as a named user (the system door)", "select twins_bind_system_user(gen_random_uuid())");
      await expect(bot, "twins_trader_bot", "read stored credentials", "select 1 from integration_credentials limit 1");
      await expect(bot, "twins_trader_bot", "read password hashes", "select password_hash from users limit 1");
    } else console.log("SKIP  twins_trader_bot checks (no V_TRADER_BOT: the bot role is created at the next 'up')");
    await expect(app, "twins_app", "create a table", "create table public.probe_x (id int)");
    await expect(app, "twins_app", "delete a stored credential", "delete from integration_credentials");
    await expect(app, "twins_app", "change a runtime safety control", "update system_controls set value = value");
    await expect(system, "twins_system", "update the audit trail", "update audit_events set event_type = event_type");
    await expect(system, "twins_system", "read password hashes", "select password_hash from users limit 1");
    await expect(auth, "twins_auth", "read password hashes directly", "select password_hash from users limit 1");
    await expect(auth, "twins_auth", "read stored credentials", "select 1 from integration_credentials limit 1");
    await expect(auth, "twins_auth", "read provider connections", "select 1 from integration_instances limit 1");
    await expect(platform, "twins_platform", "read stored credentials", "select 1 from integration_credentials limit 1");
    await expect(platform, "twins_platform", "read a user's research data", "select 1 from quant_datasets limit 1");
    await expect(platform, "twins_platform", "read password hashes", "select password_hash from users limit 1");

    // 6. append-only triggers bind even the owner (rolled back; needs at least one row to fire a row trigger)
    const events = Number((await one(owner, "select count(*)::int as n from audit_events"))["n"]);
    if (events === 0) console.log("SKIP  audit trail trigger probe (no audit event exists yet)");
    else {
      const upd = await refusal(owner, "update audit_events set event_type = event_type where id = (select id from audit_events limit 1)");
      const del = await refusal(owner, "delete from audit_events where id = (select id from audit_events limit 1)");
      line(upd !== "allowed" && del !== "allowed", "the audit trail refuses UPDATE and DELETE even from the database owner", `update: ${upd}, delete: ${del}`);
    }

    // 7. Phase 2.1 (migration 0081): the website-governance and audit protections match the reviewed baseline (every governed trigger fires ALWAYS and is unchanged, RLS policies and governed functions
    //    unchanged, the three event triggers present and ALWAYS). Read-only. A database superuser can still change them: this check, the worker's security monitor and the audit trail DETECT it.
    const integ = (await owner.query("select check_name, ok, detail from twins_security_integrity()")).rows as Array<{ check_name: string; ok: boolean; detail: string }>;
    const broken = integ.filter((r) => !r.ok);
    line(integ.length > 1 && broken.length === 0, "governance and audit protections match the reviewed baseline (triggers ALWAYS, policies, functions, event triggers)", broken.length ? broken.slice(0, 4).map((r) => `${r.check_name}: ${r.detail}`).join("; ") : `${integ.length} checks`);
    const sys = await one(system, "select count(*)::int as n, count(*) filter (where not ok)::int as f from twins_security_integrity()");
    line(Number(sys["n"]) === integ.length && Number(sys["f"]) === 0, "twins_system sees the same integrity result (what the worker's security monitor checks)", `${sys["n"]} checks, ${sys["f"]} failing`);

    // 8. Phase 3.1 (migration 0082): the evidence ledger and the entity registry are immutable for the runtime roles and, through their triggers, for the owner too (rolled back)
    const guards = (await owner.query(EVIDENCE_GUARDS_SQL)).rows as Array<{ guard: string; ok: boolean; detail: string }>;
    line(guards.length === 8 && guards.every((g) => g.ok), "the evidence-ledger and entity-registry guards exist and fire ALWAYS", guards.filter((g) => !g.ok).map((g) => `${g.guard}: ${g.detail}`).join("; "));
    for (const [c, who] of [[app, "twins_app"], [system, "twins_system"]] as const) {
      await expect(c, who, "change a news evidence row", "update news_evidence set headline = headline");
      await expect(c, who, "delete news evidence", "delete from news_evidence");
      await expect(c, who, "change or delete an entity, alias or entity link", "update entities set description = description");
      await expect(c, who, "delete an entity link", "delete from entity_relationships");
    }
    const linkOnly = await one(owner, "select has_column_privilege('twins_app', 'news_evidence', 'news_event_id', 'UPDATE') as link, has_column_privilege('twins_app', 'news_evidence', 'headline', 'UPDATE') as headline");
    line(linkOnly["link"] === true && linkOnly["headline"] === false, "twins_app may set only an evidence row's event link (clustering), no other column", `event link: ${String(linkOnly["link"])}, headline: ${String(linkOnly["headline"])}`);
    if (Number((await one(owner, "select count(*)::int as n from news_evidence"))["n"]) === 0) console.log("SKIP  evidence trigger probe (no news evidence exists yet)");
    else {
      const upd = await refusal(owner, "update news_evidence set headline = headline || ' ' where id = (select id from news_evidence limit 1)");
      line(upd !== "allowed", "a news evidence row refuses a content change even from the database owner", `update: ${upd}`);
    }
  } finally { await Promise.all([owner, app, auth, platform, system, ...(bot ? [bot] : [])].map((c) => c.end().catch(() => undefined))); }
  console.log(failed === 0 ? "ALL CHECKS PASSED" : `${failed} CHECK(S) FAILED`);
  process.exit(failed === 0 ? 0 : 1);
}
main().catch((e: unknown) => { console.error(`verification could not run: ${e instanceof Error ? e.message.replace(/postgres(ql)?:\/\/\S+/g, "[url]") : "error"}`); process.exit(2); });
