/**
 * R3 (migration 0063) on REAL PostgreSQL, under roles built from the REAL role scripts (app-role.sql, system-role.sql, platform-role.sql, auth-role.sql): the ops tables, the schedule-slot claim, the
 * alert lifecycle and the budget-reconciliation doors. Administrators and traders are bound by REAL session tokens through twins_bind_session (the API path). Nothing here uses the owner except to seed.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { requireTestDatabaseUrl } from "../targetConfig";
import { dbAs, dropRoles, roleFromScripts } from "../support/rolePools";
import { runWithSessionCredential } from "../../../packages/database/src/withUser";
import { claimScheduleSlot, finishScheduleRun, raiseAlert, recordMissedSlots, resolveAlertsExcept, upsertHeartbeat, listHeartbeats, reconcileBudget, budgetUncertainList } from "../../../packages/database/src/stores/opsStore";

const sfx = randomBytes(3).toString("hex");
const R = { app: `r3_app_${sfx}`, sys: `r3_sys_${sfx}`, plat: `r3_plat_${sfx}`, auth: `r3_auth_${sfx}` };
const U = { a: randomUUID(), b: randomUUID(), adm: randomUUID(), adm2: randomUUID(), off: randomUUID() };
let o: pg.Client; const tok: Record<string, string> = {}; const seed: Record<string, string> = {};
const tokenFor = async (id: string): Promise<string> => { const t = "tws_" + randomBytes(32).toString("base64url"); await o.query("insert into user_sessions (id, user_id, token_hash, created_at, expires_at) values (gen_random_uuid(), $1, $2, now(), now() + interval '1 hour')", [id, createHash("sha256").update(t).digest("hex")]); return t; };
/** One transaction AS `role`, optionally bound by a real session token; always rolled back unless `commit`. */
async function as<T>(role: string, token: string | null, fn: (q: pg.Client) => Promise<T>, commit = false): Promise<T> {
  await o.query("begin");
  try { await o.query(`set local session authorization ${role}`); if (token) await o.query("select twins_bind_session($1)", [token]); const v = await fn(o); await o.query(commit ? "commit" : "rollback"); return v; } catch (e) { await o.query("rollback"); throw e; }
}
/** The SQLSTATE of one statement as the OWNER, in its own rolled-back transaction (null when it succeeds). */
const ownerCode = async (text: string, args: unknown[] = []): Promise<string | null> => { await o.query("begin"); try { await o.query(text, args); return null; } catch (e) { return (e as { code?: string }).code ?? "ERR"; } finally { await o.query("rollback"); } };
const code = async (q: pg.Client, text: string, args: unknown[] = []): Promise<string | null> => { await q.query("savepoint s"); try { await q.query(text, args); await q.query("release savepoint s"); return null; } catch (e) { await q.query("rollback to savepoint s"); return (e as { code?: string }).code ?? "ERR"; } };
const reconcile = (q: pg.Client, kind: string, run: string, decision: string, amount: number | null, ek: string, ref: string, key = `k-${randomBytes(6).toString("hex")}`, reason = "provider console checked by the operator") =>
  q.query("select twins_budget_reconcile($1, $2::uuid, $3, $4::numeric, $5, $6, $7, $8) as r", [kind, run, decision, amount, ek, ref, reason, key]).then((r) => r.rows[0].r as string);

beforeAll(async () => {
  o = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await o.connect();
  await roleFromScripts(o, R.app, ["app"]); await roleFromScripts(o, R.sys, ["app", "system"]); await roleFromScripts(o, R.plat, ["platform"]); await roleFromScripts(o, R.auth, ["auth"]);
  await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)");
  for (const [k, id] of Object.entries(U)) await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'scrypt$not-a-hash', $3, $4)", [id, `r3-${k}-${sfx}@example.invalid`, k.startsWith("adm") || k === "off" ? "ADMIN" : "TRADER", k !== "off"]);
  await o.query("commit");
  for (const k of Object.keys(U)) tok[k] = await tokenFor(U[k as keyof typeof U]);
  // reservations, backdated as the owner (the guards keep created_at fixed afterwards): per trader an AI uncertain-cost (SETTLED), an AI unsettled (RESERVED 1 h), an Apify start-uncertain and an Apify run-unsettled
  for (const u of ["a", "b"] as const) {
    const id = U[u];
    const inst = (await o.query("insert into integration_instances (user_id, provider_id, name) values ($1, 'apify', 'apify') returning id", [id])).rows[0].id as string;
    const mkAi = async (): Promise<string> => (await o.query("insert into ai_task_runs (user_id, task, idempotency_key, input_sha256, input_chars) values ($1, 'SENTIMENT', $2, $3, 3) returning id", [id, `r3-${randomUUID()}`, "a".repeat(64)])).rows[0].id as string;
    const aiU = await mkAi(), aiR = await mkAi(), aiFresh = await mkAi();
    await o.query("insert into ai_budget_reservations (run_id, user_id, reserved_usd, state, actual_usd, uncertain_usd, created_at, settled_at) values ($1, $2, 0.5, 'SETTLED', 0.01, 0.2, now() - interval '2 hours', now() - interval '2 hours')", [aiU, id]);
    await o.query("insert into ai_budget_reservations (run_id, user_id, reserved_usd, created_at) values ($1, $2, 0.3, now() - interval '1 hour')", [aiR, id]);
    await o.query("insert into ai_budget_reservations (run_id, user_id, reserved_usd) values ($1, $2, 0.3)", [aiFresh, id]);
    const mkRun = async (ext: string | null): Promise<string> => (await o.query("insert into news_collection_runs (user_id, instance_id, source_id, idempotency_key, external_run_id, cost_cap_usd) values ($1, $2, 'apify', $3, $4, 2) returning id", [id, inst, `r3-${randomUUID()}`, ext])).rows[0].id as string;
    const nS = await mkRun(null), nR = await mkRun(`apifyRun${randomBytes(4).toString("hex")}`);
    for (const n of [nS, nR]) await o.query("insert into news_budget_reservations (run_id, user_id, reserved_usd, created_at) values ($1, $2, 2, now() - interval '3 hours')", [n, id]);
    Object.assign(seed, { [`${u}AiU`]: aiU, [`${u}AiR`]: aiR, [`${u}AiFresh`]: aiFresh, [`${u}NS`]: nS, [`${u}NR`]: nR });
  }
}, 120_000);
afterAll(async () => { await dropRoles(o, Object.values(R)); await o.end(); });

describe("R3 0063 [CATALOGUE]: doors, door role, triggers, grants by the real role scripts", () => {
  it("every new door is SECURITY DEFINER, owned by its door role, search_path pinned, not executable by PUBLIC", async () => {
    const want: Record<string, string> = { "twins_budget_uncertain_list(integer)": "twins_budget_door", "twins_budget_uncertain_summary()": "twins_budget_door", "twins_budget_reconcile(text,uuid,text,numeric,text,text,text,text)": "twins_budget_door",
      "twins_budget_reconciliation_log(integer)": "twins_budget_door", "twins_ops_is_admin()": "twins_budget_door", "twins_ops_integration_summary()": "twins_usage_reader", "twins_ops_prune(integer)": "twins_ops_door" };
    const rows = (await o.query(`select p.oid::regprocedure::text sig, pg_get_userbyid(p.proowner) owner, p.prosecdef, p.proconfig, exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0 and a.privilege_type = 'EXECUTE') pub
      from pg_proc p where p.pronamespace = 'public'::regnamespace and p.oid::regprocedure::text = any($1)`, [Object.keys(want)])).rows;
    expect(rows).toHaveLength(7);
    for (const r of rows) { expect(r, r.sig).toMatchObject({ owner: want[r.sig], prosecdef: true, pub: false }); expect(r.proconfig).toEqual(["search_path=pg_catalog, pg_temp"]); }
    const role = (await o.query("select rolcanlogin, rolsuper, rolbypassrls, rolinherit from pg_roles where rolname = 'twins_ops_door'")).rows[0];
    expect(role).toEqual({ rolcanlogin: false, rolsuper: false, rolbypassrls: false, rolinherit: false });
    const tg = Object.fromEntries((await o.query("select tgname, tgenabled from pg_trigger where tgrelid in ('ops_process_heartbeats'::regclass, 'ops_schedule_runs'::regclass, 'ops_alerts'::regclass, 'budget_reconciliations'::regclass) and not tgisinternal")).rows.map((r) => [r.tgname, r.tgenabled]));
    expect(tg).toEqual({ ops_process_heartbeats_role: "A", ops_schedule_runs_role: "A", ops_alerts_role: "A", budget_reconciliations_no_update_delete: "O", budget_reconciliations_no_truncate: "O" });
  });

  it("grants: API role writes only its heartbeat and reads runs/alerts; system role writes runs/alerts and prunes; ledger is door-only; platform/auth hold nothing", async () => {
    const priv = async (role: string, t: string, p: string): Promise<boolean> => (await o.query("select has_table_privilege($1, $2, $3) x", [role, t, p])).rows[0].x;
    for (const [t, sel, ins, upd] of [["ops_process_heartbeats", true, true, true], ["ops_schedule_runs", true, false, false], ["ops_alerts", true, false, false], ["budget_reconciliations", false, false, false]] as const) {
      expect([await priv(R.app, t, "SELECT"), await priv(R.app, t, "INSERT"), await priv(R.app, t, "UPDATE")], `app ${t}`).toEqual([sel, ins, upd]);
    }
    for (const t of ["ops_schedule_runs", "ops_alerts"]) expect([await priv(R.sys, t, "SELECT"), await priv(R.sys, t, "INSERT"), await priv(R.sys, t, "UPDATE"), await priv(R.sys, t, "DELETE")], t).toEqual([true, true, true, false]);
    expect(await priv(R.sys, "budget_reconciliations", "SELECT")).toBe(false);
    for (const r of [R.plat, R.auth]) for (const t of ["ops_process_heartbeats", "ops_schedule_runs", "ops_alerts", "budget_reconciliations"]) expect(await priv(r, t, "SELECT,INSERT,UPDATE,DELETE"), `${r} ${t}`).toBe(false);
    const ex = async (role: string, f: string): Promise<boolean> => (await o.query("select has_function_privilege($1, $2, 'EXECUTE') x", [role, f])).rows[0].x;
    expect(await ex(R.app, "twins_budget_reconcile(text,uuid,text,numeric,text,text,text,text)")).toBe(true);
    expect(await ex(R.app, "twins_ops_prune(integer)")).toBe(false);
    expect(await ex(R.sys, "twins_ops_prune(integer)")).toBe(true);
    for (const r of [R.plat, R.auth]) for (const f of ["twins_budget_reconcile(text,uuid,text,numeric,text,text,text,text)", "twins_budget_uncertain_list(integer)", "twins_ops_prune(integer)", "twins_ops_integration_summary()"]) expect(await ex(r, f), `${r} ${f}`).toBe(false);
  });
});

describe("R3 ops tables [BEHAVIOURAL] under the real roles", () => {
  it("a heartbeat records the WRITER's role, whatever the writer claims; the API role cannot write schedule runs or alerts", async () => {
    await as(R.app, null, async (q) => {
      await q.query("insert into ops_process_heartbeats (component, instance_id, started_at, db_role, details) values ('api', 'r3-api', now(), 'twins_system', '{\"intervalMs\":15000}')");
      expect((await q.query("select db_role from ops_process_heartbeats where instance_id = 'r3-api'")).rows[0].db_role).toBe(R.app);
      await q.query("update ops_process_heartbeats set db_role = 'postgres' where instance_id = 'r3-api'");
      expect((await q.query("select db_role from ops_process_heartbeats where instance_id = 'r3-api'")).rows[0].db_role).toBe(R.app);
      expect(await code(q, "insert into ops_schedule_runs (schedule_id, slot, instance_id, outcome) values ('ops_alert_evaluation', now(), 'x', 'RUNNING')")).toBe("42501");
      expect(await code(q, "insert into ops_alerts (rule_id, subject, severity, state, summary, delivery_state) values ('ops.x.y', 's', 'INFO', 'OPEN', 'xyz', 'NOT_REQUIRED')")).toBe("42501");
      expect(await code(q, "delete from ops_process_heartbeats")).toBe("42501");
    });
  });

  it("the details column is bounded; the store bounds before writing; upsert counts beats", async () => {
    const { db, pool } = dbAs(R.sys, 2);
    try {
      const big = { intervalMs: 15000, notes: Array.from({ length: 2000 }, (_, i) => `note-${i}-${"x".repeat(20)}`) };
      await upsertHeartbeat(db, { component: "worker", instanceId: `r3w-${sfx}`, pid: 1, version: null, startedAt: new Date(), state: "RUNNING", details: big });
      await upsertHeartbeat(db, { component: "worker", instanceId: `r3w-${sfx}`, pid: 1, version: null, startedAt: new Date(), state: "RUNNING", details: { intervalMs: 15000 } });
      const mine = (await listHeartbeats(db)).find((h) => h.instanceId === `r3w-${sfx}`)!;
      expect(mine.beats).toBe(2); expect(mine.dbRole).toBe(R.sys);
      await as(R.sys, null, async (q) => { expect(await code(q, "update ops_process_heartbeats set details = jsonb_build_object('x', repeat('y', 20000)) where instance_id = $1", [`r3w-${sfx}`])).toBe("23514"); });
    } finally { await pool.end(); }
  });

  it("schedule slot claim: 8 concurrent claimants (separate connections) -> exactly ONE owns the slot; finish is once-only; MISSED never overwrites a run", async () => {
    const { db, pool } = dbAs(R.sys, 8);
    try {
      const slot = new Date(Date.UTC(2026, 10, 16, 4, 0, 0));
      const sid = `r3_claim_${sfx}`; // a test-only schedule id: never a real schedule's history
      const ids = await Promise.all(Array.from({ length: 8 }, (_, i) => claimScheduleSlot(db, { scheduleId: sid, slot, instanceId: `sched-${i}`, catchUp: false })));
      const winners = ids.filter((x): x is string => x !== null);
      expect(winners).toHaveLength(1);
      expect(await finishScheduleRun(db, winners[0]!, { outcome: "RAN", durationMs: 12, errorCode: null })).toBe(true);
      expect(await finishScheduleRun(db, winners[0]!, { outcome: "FAILED", durationMs: 12, errorCode: "X" })).toBe(false);
      expect(await recordMissedSlots(db, sid, [slot, new Date(slot.getTime() + 60_000)], "sched-0", "SCHEDULER_DOWN")).toBe(1);
      const rows = (await o.query("select slot, outcome, db_role from ops_schedule_runs where schedule_id = $3 and slot in ($1, $2) order by slot", [slot, new Date(slot.getTime() + 60_000), sid])).rows;
      expect(rows.map((r) => r.outcome)).toEqual(["RAN", "MISSED"]); expect(rows.every((r) => r.db_role === R.sys)).toBe(true);
    } finally { await pool.end(); }
  });

  it("alert lifecycle: open -> touched (occurrences) -> escalated (delivery re-armed) -> resolved -> re-opened in place inside the cooldown", async () => {
    const { db, pool } = dbAs(R.sys, 1);
    try {
      const subject = `r3-${sfx}`;
      const base = { ruleId: "ops.schedule.missed", subject, summary: "Schedule missed a slot.", details: { count: 1 }, cooldownMs: 3_600_000, deliveryWanted: true, senderConfigured: true };
      const a = await raiseAlert(db, { ...base, severity: "WARNING" }); expect(a.transition).toBe("OPENED"); expect(a.alert.deliveryState).toBe("PENDING");
      const b = await raiseAlert(db, { ...base, severity: "WARNING" }); expect(b.transition).toBe("TOUCHED"); expect(b.alert.occurrences).toBe(2); expect(b.alert.id).toBe(a.alert.id);
      const c = await raiseAlert(db, { ...base, severity: "CRITICAL" }); expect(c.transition).toBe("ESCALATED"); expect(c.alert.severity).toBe("CRITICAL");
      const resolved = await resolveAlertsExcept(db, [{ ruleId: "ops.other", subject: "x" }]);
      expect(resolved.some((r) => r.id === a.alert.id && r.state === "RESOLVED")).toBe(true);
      const d = await raiseAlert(db, { ...base, severity: "WARNING" }); expect(d.transition).toBe("REOPENED"); expect(d.alert.id).toBe(a.alert.id);
      expect(await ownerCode("insert into ops_alerts (rule_id, subject, severity, state, summary, delivery_state) values ('ops.schedule.missed', $1, 'INFO', 'OPEN', 'dup', 'NOT_REQUIRED')", [subject])).toBe("23505"); // one OPEN per rule+subject
      expect(await ownerCode("update ops_alerts set delivery_state = 'DELIVERED' where id = $1", [a.alert.id])).toBe("23514"); // DELIVERED needs a delivery time
      await resolveAlertsExcept(db, []);
    } finally { await pool.end(); }
  });
});

describe("R3 budget reconciliation [BEHAVIOURAL]: real API role, real session tokens", () => {
  it("only an ACTIVE ADMIN sees the worklist: traders, inactive admins and unbound calls get nothing / DENIED", async () => {
    await expect(as(R.app, tok["off"]!, async () => undefined)).rejects.toThrow(/not authenticated/); // an inactive administrator's session does not even bind
    for (const k of ["a", "b"]) await as(R.app, tok[k]!, async (q) => {
      expect((await q.query("select * from twins_budget_uncertain_list(500)")).rows).toEqual([]);
      expect(await reconcile(q, "AI", seed["aAiU"]!, "ESCALATE", null, "NONE", "none")).toBe("DENIED");
      expect((await q.query("select * from twins_budget_reconciliation_log(10)")).rows).toEqual([]);
    });
    await as(R.app, null, async (q) => { expect(await reconcile(q, "AI", seed["aAiU"]!, "ESCALATE", null, "NONE", "none")).toBe("DENIED"); });
  });

  it("the admin worklist names the right categories, pseudonymises owners and carries no private content", async () => {
    await as(R.app, tok["adm"]!, async (q) => {
      const rows = (await q.query("select * from twins_budget_uncertain_list(500)")).rows;
      const byRun = Object.fromEntries(rows.map((r) => [r.run_id, r]));
      expect(byRun[seed["aAiU"]!].category).toBe("AI_UNCERTAIN_COST"); expect(byRun[seed["aAiR"]!].category).toBe("AI_UNSETTLED");
      expect(byRun[seed["aNS"]!].category).toBe("NEWS_START_UNCERTAIN"); expect(byRun[seed["aNR"]!].category).toBe("NEWS_RUN_UNSETTLED");
      expect(byRun[seed["aAiFresh"]!]).toBeUndefined(); // reserved minutes ago: in flight, not uncertain
      const text = JSON.stringify(rows);
      for (const id of [U.a, U.b]) expect(text).not.toContain(id);
      expect(text).not.toMatch(/example\.invalid|input_sha256|"output"|prompt/);
      expect(byRun[seed["aAiU"]!].owner_ref).toMatch(/^[0-9a-f]{12}$/);
      expect(byRun[seed["aAiU"]!].owner_ref).not.toBe(byRun[seed["bAiU"]!].owner_ref);
    });
  });

  it("evidence rules: no settle without provider usage evidence, no amount above the reservation, no 'not started' release once a provider run id exists", async () => {
    await as(R.app, tok["adm"]!, async (q) => {
      expect(await reconcile(q, "AI", seed["aAiU"]!, "SETTLE_ACTUAL", 0.1, "NONE", "none")).toBe("REFUSED:EVIDENCE_REQUIRED");
      expect(await reconcile(q, "AI", seed["aAiU"]!, "SETTLE_ACTUAL", 0.1, "PROVIDER_CONFIRMED_NOT_BILLED", "ticket:123")).toBe("REFUSED:EVIDENCE_REQUIRED");
      expect(await reconcile(q, "AI", seed["aAiU"]!, "SETTLE_ACTUAL", 0.21, "PROVIDER_USAGE_REPORT", "usage:2026-11-15")).toBe("REFUSED:AMOUNT_ABOVE_RESERVATION");
      expect(await reconcile(q, "AI", seed["aAiU"]!, "SETTLE_ACTUAL", null, "PROVIDER_USAGE_REPORT", "usage:2026-11-15")).toBe("REFUSED:AMOUNT_REQUIRED");
      expect(await reconcile(q, "AI", seed["aAiU"]!, "ESCALATE", 0.1, "NONE", "none")).toBe("REFUSED:AMOUNT_NOT_ALLOWED");
      expect(await reconcile(q, "AI", seed["aAiU"]!, "RELEASE_NOT_STARTED", null, "PROVIDER_CONFIRMED_NOT_BILLED", "ticket:123")).toBe("REFUSED:EVIDENCE_REQUIRED"); // a settled row is never "not started"
      expect(await reconcile(q, "NEWS", seed["aNR"]!, "RELEASE_NOT_STARTED", null, "PROVIDER_CONFIRMED_NOT_STARTED", "apify:console")).toBe("REFUSED:PROVIDER_RUN_EXISTS");
      expect(await reconcile(q, "NEWS", seed["aNS"]!, "RELEASE_NOT_STARTED", null, "PROVIDER_USAGE_REPORT", "apify:console")).toBe("REFUSED:EVIDENCE_REQUIRED");
      expect(await reconcile(q, "NEWS", seed["aNS"]!, "CONFIRM_NOT_BILLED", null, "PROVIDER_CONFIRMED_NOT_BILLED", "apify:console")).toBe("REFUSED:NOT_APPLICABLE");
      expect(await reconcile(q, "NEWS", seed["aNS"]!, "SETTLE_ACTUAL", 2.01, "PROVIDER_RUN_USAGE", "apify:run:abc")).toBe("REFUSED:AMOUNT_ABOVE_RESERVATION");
      expect(await reconcile(q, "AI", seed["aAiFresh"]!, "ESCALATE", null, "NONE", "none")).toBe("NOT_RECONCILABLE");
      expect(await reconcile(q, "AI", randomUUID(), "ESCALATE", null, "NONE", "none")).toBe("NOT_FOUND");
      expect(await reconcile(q, "AI", seed["aAiU"]!, "ESCALATE", null, "NONE", "none", "k-x", "short")).toBe("REFUSED:INVALID_INPUT");
      expect(await reconcile(q, "AI", seed["aAiU"]!, "ESCALATE", null, "PROVIDER_INVOICE", "bad ref with spaces")).toBe("REFUSED:INVALID_EVIDENCE_REF");
      expect((await q.query("select count(*)::int n from budget_reconciliations where run_id = any($1)", [[seed["aAiU"], seed["aNS"], seed["aNR"]]]).catch((e) => ({ rows: [{ n: e.code }] }))).rows[0].n).toBe("42501"); // the ledger is door-only
    });
  });

  it("AI uncertain cost: SETTLE_ACTUAL replaces the uncertain amount by the evidenced one (RECONCILED, never ACTUAL); the ceiling stays exact; idempotent; one decision only", async () => {
    const run = seed["aAiU"]!; const key = `k-settle-${sfx}`;
    const committed = async (): Promise<number> => Number((await o.query("select public.twins_ai_committed(r) c from ai_budget_reservations r where run_id = $1", [run])).rows[0].c);
    expect(await committed()).toBeCloseTo(0.21, 8);
    const result = await as(R.app, tok["adm"]!, (q) => reconcile(q, "AI", run, "SETTLE_ACTUAL", 0.05, "PROVIDER_USAGE_REPORT", "openai:usage:2026-11-15", key), true);
    expect(result).toBe("RECORDED");
    const row = (await o.query("select state, actual_usd::float a, uncertain_usd::float u, reconciled_usd::float rc from ai_budget_reservations where run_id = $1", [run])).rows[0];
    expect(row).toEqual({ state: "SETTLED", a: 0.01, u: 0, rc: 0.05 }); // actual untouched: the reconciled amount is its own class
    expect(await committed()).toBeCloseTo(0.06, 8);
    expect(await as(R.app, tok["adm"]!, (q) => reconcile(q, "AI", run, "SETTLE_ACTUAL", 0.05, "PROVIDER_USAGE_REPORT", "openai:usage:2026-11-15", key))).toBe("DUPLICATE");
    expect(await as(R.app, tok["adm"]!, (q) => reconcile(q, "AI", run, "CONFIRM_NOT_BILLED", null, "PROVIDER_CONFIRMED_NOT_BILLED", "ticket:9", key))).toBe("REFUSED:IDEMPOTENCY_KEY_REUSED");
    expect(await as(R.app, tok["adm2"]!, (q) => reconcile(q, "AI", run, "CONFIRM_NOT_BILLED", null, "PROVIDER_CONFIRMED_NOT_BILLED", "ticket:9"))).toBe("NOT_RECONCILABLE");
    const ledger = (await o.query("select category, decision, evidence_kind, amount_usd::float amt, before, after, admin_id, owner_ref from budget_reconciliations where run_id = $1", [run])).rows;
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({ category: "AI_UNCERTAIN_COST", decision: "SETTLE_ACTUAL", evidence_kind: "PROVIDER_USAGE_REPORT", amt: 0.05, admin_id: U.adm });
    expect(ledger[0].before).toMatchObject({ uncertainUsd: 0.2 }); expect(ledger[0].after).toMatchObject({ uncertainUsd: 0, reconciledUsd: 0.05 });
    expect(await ownerCode("update budget_reconciliations set reason = 'changed afterwards' where run_id = $1", [run])).not.toBeNull(); // append-only, even for the owner
  });

  it("the ledger-first guard: nobody changes a settled reservation's reconciled amount without the matching administrator ledger row", async () => {
    const run = seed["bAiU"]!;
    await as("twins_budget_door", null, async (q) => {
      expect(await code(q, "update ai_budget_reservations set uncertain_usd = 0, reconciled_usd = 0.1 where run_id = $1", [run])).toBe("42501"); // unbound: the policy (no admin) refuses
    });
    await o.query("begin");
    try {
      await o.query("select twins_bind_system_user($1::uuid)", [U.adm]);
      await o.query("set local role twins_budget_door");
      expect(await code(o, "update ai_budget_reservations set uncertain_usd = 0, reconciled_usd = 0.1 where run_id = $1", [run])).toBe("42501"); // admin bound but no ledger row: the guard refuses
      expect(await code(o, "update ai_budget_reservations set actual_usd = 0 where run_id = $1", [run])).toBe("23514"); // "a settled reservation is final" still holds
    } finally { await o.query("rollback"); }
  });

  it("AI unsettled: release only with provider not-billed evidence; CONFIRM_NOT_BILLED on uncertain cost replaces it by 0", async () => {
    expect(await as(R.app, tok["adm"]!, (q) => reconcile(q, "AI", seed["bAiR"]!, "RELEASE_NOT_STARTED", null, "PROVIDER_CONFIRMED_NOT_BILLED", "anthropic:console:none"), true)).toBe("RECORDED");
    expect((await o.query("select state from ai_budget_reservations where run_id = $1", [seed["bAiR"]])).rows[0].state).toBe("RELEASED");
    expect(await as(R.app, tok["adm"]!, (q) => reconcile(q, "AI", seed["bAiU"]!, "CONFIRM_NOT_BILLED", null, "PROVIDER_CONFIRMED_NOT_BILLED", "openai:usage:none"), true)).toBe("RECORDED");
    expect((await o.query("select uncertain_usd::float u, reconciled_usd::float r from ai_budget_reservations where run_id = $1", [seed["bAiU"]])).rows[0]).toEqual({ u: 0, r: 0 });
  });

  it("Apify: start-uncertain released ONLY with provider not-started evidence; a started run settles on provider-reported usage; ESCALATE changes nothing and may repeat", async () => {
    expect(await as(R.app, tok["adm"]!, (q) => reconcile(q, "NEWS", seed["aNS"]!, "ESCALATE", null, "NONE", "none"), true)).toBe("RECORDED");
    expect(await as(R.app, tok["adm"]!, (q) => reconcile(q, "NEWS", seed["aNS"]!, "ESCALATE", null, "NONE", "none"), true)).toBe("RECORDED");
    expect((await o.query("select state from news_budget_reservations where run_id = $1", [seed["aNS"]])).rows[0].state).toBe("RESERVED"); // still counted at the worst case
    expect(await as(R.app, tok["adm"]!, (q) => reconcile(q, "NEWS", seed["aNS"]!, "RELEASE_NOT_STARTED", null, "PROVIDER_CONFIRMED_NOT_STARTED", "apify:console:no-run"), true)).toBe("RECORDED");
    expect(await as(R.app, tok["adm"]!, (q) => reconcile(q, "NEWS", seed["aNR"]!, "SETTLE_ACTUAL", 0.37, "PROVIDER_RUN_USAGE", "apify:run:usage"), true)).toBe("RECORDED");
    const st = Object.fromEntries((await o.query("select run_id, state, actual_usd::float a from news_budget_reservations where run_id = any($1)", [[seed["aNS"], seed["aNR"]]])).rows.map((r) => [r.run_id, r]));
    expect(st[seed["aNS"]!]).toMatchObject({ state: "RELEASED", a: null }); expect(st[seed["aNR"]!]).toMatchObject({ state: "SETTLED", a: 0.37 });
    expect(await as(R.app, tok["adm"]!, (q) => reconcile(q, "NEWS", seed["aNR"]!, "ESCALATE", null, "NONE", "none"))).toBe("NOT_RECONCILABLE");
  });

  it("the store writes the audit row in the SAME transaction, codes only (never the reason text), for refusals too", async () => {
    const { db, pool } = dbAs(R.app, 1);
    try {
      const secretReason = "operator note mentioning a customer name";
      const run = (): Promise<string> => reconcileBudget(db, U.adm, { kind: "NEWS", runId: seed["bNR"]!, decision: "SETTLE_ACTUAL", amountUsd: 5, evidenceKind: "PROVIDER_RUN_USAGE", evidenceRef: "apify:run:x", reason: secretReason, idempotencyKey: `k-audit-${sfx}` });
      const result = await runWithSessionCredential(tok["adm"]!, run);
      expect(result).toBe("REFUSED:AMOUNT_ABOVE_RESERVATION");
      const a = (await o.query("select actor_type, actor_id, metadata from audit_events where event_type = 'budget.reconciliation_requested' and entity_id = $1", [seed["bNR"]])).rows;
      expect(a).toHaveLength(1); expect(a[0].actor_id).toBe(U.adm);
      expect(a[0].metadata).toEqual({ decision: "SETTLE_ACTUAL", result: "REFUSED:AMOUNT_ABOVE_RESERVATION", evidenceKind: "PROVIDER_RUN_USAGE", hasAmount: true });
      expect(JSON.stringify(a)).not.toContain("customer");
      expect((await runWithSessionCredential(tok["adm"]!, () => budgetUncertainList(db, U.adm))).some((i) => i.runId === seed["bNS"])).toBe(true);
      await expect(runWithSessionCredential(tok["a"]!, () => budgetUncertainList(db, U.adm))).rejects.toThrow(); // a trader's token cannot act as the admin
    } finally { await pool.end(); }
  });

  it("the platform-wide ceiling counts the reconciled amount: reserving through the real door sees it", async () => {
    const s = (await o.query("select * from twins_budget_uncertain_summary()")).rows;
    expect(s.find((r) => r.category === "AI_RECONCILED")).toMatchObject({ kind: "AI" });
    expect(Number(s.find((r) => r.category === "AI_RECONCILED").total_usd)).toBeGreaterThanOrEqual(0.05);
  });
});
