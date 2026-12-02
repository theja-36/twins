/**
 * PHASE 9 STEP 37 (EX-12) on REAL PostgreSQL, the real paper pipeline: the owner's EMERGENCY-POSITION POLICY (emergency-position-policy-v1, migration 0098).
 *  - NO policy (D-035): an emergency takes no action; one POLICY_MISSING note per position and activation, a CRITICAL alert, and every existing protection stays (the stop still exits);
 *  - a policy is a versioned, append-only record written with its audit row; versions are consecutive and a stale write is refused;
 *  - CLOSE_ALL exits the whole position once at the next fresh price (reason EMERGENCY_EXIT, the price it meant to get); TIGHTEN_TO_BREAKEVEN moves a position in profit to its entry and
 *    leaves one not in profit; LEAVE_PROTECTION records the decision and changes nothing; a trader's own halt never touches another trader's positions;
 *  - several modes at once: the most protective configured action; an unreadable state: nothing is done.
 * Synthetic fixtures only (entry 100, stop 98). The kill switch is the runtime safety state every entry check reads (an in-memory source here, as in the paper-cycle tests).
 * Re-runnable on a used test database: policy versions are read relative to the newest one at the start (`base`). The no-policy case gives the monitor "no version" through its policy
 * reader (ExecutionDeps.emergencyPolicy) and the route an empty policy table, exactly what the database returns before the first approval; every other case reads the real table.
 */
import { writeFileSync } from "node:fs";
import Fastify from "fastify";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { AuthService, hashSessionToken, newSessionToken, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { registerAuthRoutes } from "../../../apps/api/src/authApi";
import { registerEmergencyPolicyRoutes } from "../../../apps/api/src/emergencyPolicyApi";
import { configureRuntimeState, inMemoryStateSource, type InMemoryStateSource } from "../../../packages/runtime-state/src/index";
import { approveEmergencyPolicy, EmergencyPolicyError, latestEmergencyPolicy, listEmergencyPolicies, recordUserHalt } from "../../../packages/database/src/index";
import { EMERGENCY_ACTION_NOTE, EMERGENCY_POLICY_MISSING, monitorPositions, type AlertEvent } from "../../../packages/execution/src/index";
import { closeClients, db, execDeps, getPositionForDecision, newUser, NOW, owner, pipeline, px, trade } from "../support/tradingPipeline";

const store = sqlAuthStore(db), auth = new AuthService({ store, audit: sqlAuditSink(db), config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
const app = Fastify(); registerAuthRoutes(app, { auth }); registerEmergencyPolicyRoutes(app, { auth, db });
const call = (method: "GET" | "POST", url: string, token?: string, payload?: unknown) => app.inject({ method, url, headers: token ? { authorization: `Bearer ${token}` } : {}, ...(payload !== undefined ? { payload: payload as object } : {}) });
async function sessionFor(userId: string): Promise<string> { const token = newSessionToken(), c = new Date(); await store.createSession({ userId: userId as never, tokenHash: hashSessionToken(token), createdAt: c, expiresAt: new Date(c.getTime() + 3600_000) }); return token; }
const captured: Record<string, unknown> = {};
const noPolicyDb = { execute: async () => ({ rows: [] }), transaction: db.transaction.bind(db) } as never; // an empty emergency_position_policies table, as before the first approval
const appNoPolicy = Fastify(); registerAuthRoutes(appNoPolicy, { auth }); registerEmergencyPolicyRoutes(appNoPolicy, { auth, db: noPolicyDb });
let base = 0;

let state: InMemoryStateSource;
const admin = { id: "" }, plain = { id: "" };
beforeAll(async () => {
  state = inMemoryStateSource(); configureRuntimeState({ source: state, ttlMs: 0, failureTtlMs: 0 });
  base = (await latestEmergencyPolicy(db))?.version ?? 0;
  const a = await owner(); await a.query("begin"); await a.query("select set_config('twins.privilege_door', 'open', true)"); // an administrator is created only through the privilege door, as in the other admin tests
  admin.id = (await a.query("insert into users (id, email, password_hash, role, is_active) values (gen_random_uuid(), 'emergency-admin-' || gen_random_uuid() || '@example.invalid', 'x', 'ADMIN', true) returning id")).rows[0].id; await a.query("insert into platform_super_admins (user_id, granted_by) values ($1, 'step45-test')", [admin.id]); /* the platform owner: only they may change a platform-wide rule (security review finding 1) */ plain.id = (await a.query("insert into users (id, email, password_hash, role, is_active) values (gen_random_uuid(), 'emergency-plain-' || gen_random_uuid() || '@example.invalid', 'x', 'ADMIN', true) returning id")).rows[0].id; /* an administrator who is NOT the platform owner */ await a.query("commit");
});
afterEach(() => { state.failWith(null); state.set({ KILL_SWITCH_ACTIVE: false }); }); // a failed case never leaves the kill switch on for the next
afterAll(async () => {
  state.set({ KILL_SWITCH_ACTIVE: false }); state.failWith(null);
  // leave the shared test database with a policy that changes nothing for the files after this one (LEAVE_PROTECTION everywhere), then the default runtime state
  const cur = await latestEmergencyPolicy(db); if (cur && Object.values(cur.actions).some((a) => a !== "LEAVE_PROTECTION")) await approveEmergencyPolicy(db, { approvedBy: admin.id, actions: { KILL_SWITCH: "LEAVE_PROTECTION", DAILY_LOSS_HALT: "LEAVE_PROTECTION", DRAWDOWN_HALT: "LEAVE_PROTECTION" }, note: "test teardown: leave protection everywhere", expectedLatest: cur.version });
  configureRuntimeState({ source: inMemoryStateSource(), ttlMs: 0, failureTtlMs: 0 });
  await closeClients();
});
const tick = async (userId: string, price: number, alerts: AlertEvent[] = [], o: { noPolicy?: boolean } = {}) => { px.current = { price, asOf: NOW.toISOString() }; const r = await monitorPositions({ ...execDeps(), alert: (a) => alerts.push(a), ...(o.noPolicy ? { emergencyPolicy: async () => null } : {}) }, { users: [userId] }); px.current = { price: 100, asOf: NOW.toISOString() }; return r; };
const notes = async (decisionId: string, note: string) => (await (await owner()).query("select payload from trade_monitoring_events where decision_id = $1 and kind = 'ALERT' and payload->>'note' = $2 order by at, id", [decisionId, note])).rows.map((r) => r.payload);
const position = async (p: { userId: string; decisionId: string }) => getPositionForDecision(execDeps().eval.db, p.userId, p.decisionId);
const policy = (k: string, d: string, w: string, expectedLatest: number) => approveEmergencyPolicy(db, { approvedBy: admin.id, actions: { KILL_SWITCH: k, DAILY_LOSS_HALT: d, DRAWDOWN_HALT: w } as never, note: `test policy ${k}/${d}/${w}`, expectedLatest });

describe("the emergency-position policy (EX-12)", () => {
  it("NO policy: the kill switch takes no invented action; POLICY_MISSING is recorded once per position and activation, alerted CRITICAL, and the stop still exits", async () => {
    const p = await pipeline(); await trade(p, "open"); const alerts: AlertEvent[] = [];
    state.set({ KILL_SWITCH_ACTIVE: true }); const activation = "kill-switch-v2"; // in-memory versions start at 1; one set = 2
    expect(await tick(p.userId, 100.5, alerts, { noPolicy: true })).toMatchObject({ monitored: 1, exits: 0, stopMoves: 0, emergencyActions: 0, emergencyPolicyMissing: 1 });
    const missing = (await appNoPolicy.inject({ method: "GET", url: "/admin/emergency-policy", headers: { authorization: `Bearer ${await sessionFor(admin.id)}` } })).json(); captured["missing"] = missing;
    expect(missing).toMatchObject({ version: "emergency-position-policy-v1", status: "POLICY_MISSING", current: null, history: [], killSwitchActive: true, modes: [{ mode: "KILL_SWITCH", action: null }, { mode: "DAILY_LOSS_HALT", action: null }, { mode: "DRAWDOWN_HALT", action: null }] });
    expect(await notes(p.decisionId, EMERGENCY_POLICY_MISSING)).toEqual([expect.objectContaining({ activation, mode: "KILL_SWITCH", detail: expect.stringMatching(/no emergency-position policy is configured: nothing was changed; the stop 98(\.0+)?, targets and time exits still apply/) })]);
    expect(alerts.filter((a) => a.kind === EMERGENCY_POLICY_MISSING)).toEqual([expect.objectContaining({ severity: "CRITICAL", decisionId: p.decisionId })]);
    expect(await position(p)).toMatchObject({ status: "OPEN" }); expect(Number((await position(p))?.stopLoss)).toBe(98);
    expect(await tick(p.userId, 100.6, [], { noPolicy: true })).toMatchObject({ exits: 0, emergencyPolicyMissing: 1 }); expect(await notes(p.decisionId, EMERGENCY_POLICY_MISSING)).toHaveLength(1); // once per activation
    state.set({ KILL_SWITCH_ACTIVE: false }); state.set({ KILL_SWITCH_ACTIVE: true }); // a NEW activation (v4) is recorded again
    await tick(p.userId, 100.6, [], { noPolicy: true }); expect((await notes(p.decisionId, EMERGENCY_POLICY_MISSING)).map((n) => n.activation)).toEqual([activation, "kill-switch-v4"]);
    expect(await tick(p.userId, 97.9, [], { noPolicy: true })).toMatchObject({ exits: 1 }); // the position's own protection: the stop exits it
    expect(await position(p)).toMatchObject({ status: "CLOSED", exitReason: "STOP_HIT" });
    state.set({ KILL_SWITCH_ACTIVE: false });
  }, 240_000);

  it("a policy is a versioned, append-only record with its audit row: consecutive versions, a stale write refused, no update or delete", async () => {
    const v1 = await policy("CLOSE_ALL", "LEAVE_PROTECTION", "TIGHTEN_TO_BREAKEVEN", base);
    expect(v1).toMatchObject({ version: base + 1, policyVersion: "emergency-position-policy-v1", approvedBy: admin.id, actions: { KILL_SWITCH: "CLOSE_ALL", DAILY_LOSS_HALT: "LEAVE_PROTECTION", DRAWDOWN_HALT: "TIGHTEN_TO_BREAKEVEN" } });
    await expect(policy("LEAVE_PROTECTION", "LEAVE_PROTECTION", "LEAVE_PROTECTION", base)).rejects.toMatchObject({ code: "CONCURRENT_CHANGE" }); // written by someone who did not see v1
    await expect(approveEmergencyPolicy(db, { approvedBy: admin.id, actions: v1.actions, note: "short", expectedLatest: base + 1 })).rejects.toBeInstanceOf(EmergencyPolicyError);
    const a = await owner();
    await expect(a.query("insert into emergency_position_policies (version, policy_version, kill_switch, daily_loss_halt, drawdown_halt, approved_by, note) values ($2, 'emergency-position-policy-v1', 'CLOSE_ALL', 'CLOSE_ALL', 'CLOSE_ALL', $1, 'skipping versions is refused')", [admin.id, base + 5])).rejects.toThrow(/not the next version/);
    // Phase C SE-08 (0106): the CHECK constraints run after the owner guard, so this direct insert is made bound as the platform owner (rolled back)
    const asOwnerAdmin = async (who: string, s: string, p: unknown[]) => { await a.query("begin"); try { await a.query("select twins_bind_system_user($1::uuid)", [who]); return await a.query(s, p); } finally { await a.query("rollback"); } };
    await expect(asOwnerAdmin(admin.id, "insert into emergency_position_policies (version, policy_version, kill_switch, daily_loss_halt, drawdown_halt, approved_by, note) values ($2, 'emergency-position-policy-v1', 'PANIC', 'CLOSE_ALL', 'CLOSE_ALL', $1, 'an action outside the closed set')", [admin.id, base + 2])).rejects.toThrow(/check/);
    await expect(a.query("update emergency_position_policies set kill_switch = 'LEAVE_PROTECTION' where version = $1", [base + 1])).rejects.toThrow();
    await expect(a.query("delete from emergency_position_policies where version = $1", [base + 1])).rejects.toThrow();
    expect((await a.query("select metadata from audit_events where event_type = 'emergency_policy.approved' and entity_id = $1", [v1.id])).rows.map((r) => r.metadata)).toEqual([{ version: base + 1, previousVersion: base === 0 ? null : base, actions: v1.actions, policyVersion: "emergency-position-policy-v1" }]);
    expect((await listEmergencyPolicies(db, 10)).map((x) => x.version)[0]).toBe(base + 1);
  }, 60_000);

  it("Phase C SE-08 (0106): the DATABASE appends a version only for the platform owner bound to the transaction, under their own id", async () => {
    const cur = (await latestEmergencyPolicy(db))?.version ?? 0, a = await owner();
    const ins = "insert into emergency_position_policies (version, policy_version, kill_switch, daily_loss_halt, drawdown_halt, approved_by, note) values ($2, 'emergency-position-policy-v1', 'LEAVE_PROTECTION', 'LEAVE_PROTECTION', 'LEAVE_PROTECTION', $1, 'a direct insert for the guard test')";
    const bound = async (who: string | null, approvedBy: string) => { await a.query("begin"); try { if (who) await a.query("select twins_bind_system_user($1::uuid)", [who]); return await a.query(ins, [approvedBy, cur + 1]); } finally { await a.query("rollback"); } };
    await expect(bound(null, admin.id)).rejects.toThrow(/only the platform owner/); // unbound: any runtime transaction used to be able to do this
    await expect(bound(plain.id, plain.id)).rejects.toThrow(/only the platform owner/); // a plain administrator
    await expect(bound(admin.id, plain.id)).rejects.toThrow(/approved_by must be the platform owner/); // the owner, naming someone else
    expect((await bound(admin.id, admin.id)).rowCount).toBe(1); // the owner, under their own id (rolled back)
    // through the store: a plain administrator is refused by the database even though the API is the first gate
    await expect(approveEmergencyPolicy(db, { approvedBy: plain.id, actions: { KILL_SWITCH: "LEAVE_PROTECTION", DAILY_LOSS_HALT: "LEAVE_PROTECTION", DRAWDOWN_HALT: "LEAVE_PROTECTION" }, note: "a plain administrator tries the store", expectedLatest: cur })).rejects.toThrow();
    expect((await latestEmergencyPolicy(db))?.version ?? 0).toBe(cur);
  }, 60_000);

  it("CLOSE_ALL on the kill switch: the whole position exits once at the next fresh price (EMERGENCY_EXIT), and the note names the mode, activation, action and policy version", async () => {
    const p = await pipeline(); await trade(p, "open"); const alerts: AlertEvent[] = [];
    state.set({ KILL_SWITCH_ACTIVE: true });
    expect(await tick(p.userId, 100.7, alerts)).toMatchObject({ exits: 1, closed: 1, emergencyActions: 1, emergencyPolicyMissing: 0 });
    expect(await position(p)).toMatchObject({ status: "CLOSED", exitReason: "EMERGENCY_EXIT", quantity: expect.stringMatching(/^0(\.0+)?$/) });
    const a = await owner();
    expect((await a.query("select exit_reason, intended_price, quantity from paper_orders where decision_id = $1 and purpose = 'EXIT'", [p.decisionId])).rows.map((r) => [r.exit_reason, Number(r.intended_price)])).toEqual([["EMERGENCY_EXIT", 100.7]]);
    expect((await a.query("select exit_reason from trade_outcomes where decision_id = $1", [p.decisionId])).rows).toEqual([{ exit_reason: "EMERGENCY_EXIT" }]);
    const [n] = await notes(p.decisionId, EMERGENCY_ACTION_NOTE);
    expect(n).toMatchObject({ mode: "KILL_SWITCH", action: "CLOSE_ALL", policyVersion: base + 1, policy: "emergency-position-policy-v1", step: "EXIT", activation: expect.stringMatching(/^kill-switch-v\d+$/), price: 100.7 });
    expect(alerts.filter((x) => x.kind === "EMERGENCY_ACTION")).toEqual([expect.objectContaining({ severity: "CRITICAL", detail: expect.stringContaining(`KILL_SWITCH in force, policy v${base + 1}: CLOSE_ALL`) })]);
    expect(await tick(p.userId, 100.7)).toMatchObject({ positions: 0, exits: 0 }); // nothing left to close: exactly once
    state.set({ KILL_SWITCH_ACTIVE: false });
  }, 240_000);

  it("TIGHTEN_TO_BREAKEVEN on a trader's own drawdown halt: in profit -> stop to the entry; not in profit -> left; another trader's position is untouched", async () => {
    const a1 = await pipeline(), b1 = await pipeline(); await trade(a1, "open"); await trade(b1, "open");
    await recordUserHalt(db, a1.userId, { kind: "DRAWDOWN_HALT", reason: "test: the drawdown limit was reached", expiresAt: null }); // (a daily-loss halt must expire within a day of the real clock, and this suite runs on a 2031 clock)
    expect(await tick(a1.userId, 99.4)).toMatchObject({ stopMoves: 0, exits: 0, emergencyActions: 0 }); // below the entry: nothing to tighten
    expect(await notes(a1.decisionId, EMERGENCY_ACTION_NOTE)).toEqual([expect.objectContaining({ mode: "DRAWDOWN_HALT", action: "TIGHTEN_TO_BREAKEVEN", step: "LEAVE", detail: expect.stringContaining("breakeven only for a position in profit") })]);
    expect(Number((await position(a1))?.stopLoss)).toBe(98);
    expect(await tick(a1.userId, 101.2)).toMatchObject({ stopMoves: 1, emergencyActions: 1, exits: 0 }); // in profit now: the stop moves to the average entry
    expect(Number((await position(a1))?.stopLoss)).toBe(Number((await position(a1))?.avgEntryPrice)); expect(await position(a1)).toMatchObject({ status: "OPEN" });
    expect(await notes(a1.decisionId, EMERGENCY_ACTION_NOTE)).toHaveLength(1); // recorded once for this activation
    expect(await tick(a1.userId, 101.3)).toMatchObject({ stopMoves: 0, emergencyActions: 0 }); // already at breakeven
    expect(await tick(b1.userId, 101.2)).toMatchObject({ emergencyActions: 0, emergencyPolicyMissing: 0 }); expect(await notes(b1.decisionId, EMERGENCY_ACTION_NOTE)).toEqual([]); expect(Number((await position(b1))?.stopLoss)).toBe(98);
    expect(await tick(a1.userId, Number((await position(a1))?.avgEntryPrice) - 0.05)).toMatchObject({ exits: 1 }); // the tightened stop is the position's protection now
    expect(await position(a1)).toMatchObject({ status: "CLOSED", exitReason: "STOP_HIT" });
  }, 300_000);

  it("several modes at once take the MOST protective configured action; LEAVE_PROTECTION changes nothing; an unreadable state takes no action", async () => {
    await policy("LEAVE_PROTECTION", "LEAVE_PROTECTION", "CLOSE_ALL", base + 1); // base + 2
    const p = await pipeline(), q = await pipeline(); await trade(p, "open"); await trade(q, "open");
    state.set({ KILL_SWITCH_ACTIVE: true });
    expect(await tick(q.userId, 100.4)).toMatchObject({ exits: 0, emergencyActions: 0 }); // kill switch only: LEAVE_PROTECTION
    expect(await notes(q.decisionId, EMERGENCY_ACTION_NOTE)).toEqual([expect.objectContaining({ mode: "KILL_SWITCH", action: "LEAVE_PROTECTION", step: "LEAVE", policyVersion: base + 2 })]);
    expect(await position(q)).toMatchObject({ status: "OPEN" }); expect(Number((await position(q))?.stopLoss)).toBe(98);
    await recordUserHalt(db, p.userId, { kind: "DRAWDOWN_HALT", reason: "test: the drawdown limit was reached", expiresAt: null });
    expect(await tick(p.userId, 100.4)).toMatchObject({ exits: 1, emergencyActions: 1 }); // kill switch LEAVE + drawdown halt CLOSE_ALL: CLOSE_ALL
    expect((await notes(p.decisionId, EMERGENCY_ACTION_NOTE))[0]).toMatchObject({ mode: "DRAWDOWN_HALT", action: "CLOSE_ALL", modes: ["KILL_SWITCH", "DRAWDOWN_HALT"] });
    state.failWith(new Error("state store down")); const alerts: AlertEvent[] = [];
    expect(await tick(q.userId, 100.4, alerts)).toMatchObject({ exits: 0, emergencyActions: 0, emergencyPolicyMissing: 0 });
    expect(alerts.filter((x) => x.kind === "EMERGENCY_STATE_UNREADABLE")).toEqual([expect.objectContaining({ severity: "WARNING", detail: expect.stringContaining("the kill switch could not be read: no emergency action was taken") })]);
    expect(await position(q)).toMatchObject({ status: "OPEN" });
    state.failWith(null); state.set({ KILL_SWITCH_ACTIVE: false });
  }, 300_000);

  it("the admin routes: ADMIN only; the policy in force and its history; a partial, unknown or stale write is refused; a good one is version N+1 with its audit row", async () => {
    const ta = await sessionFor(admin.id), { userId: trader } = await newUser(), tt = await sessionFor(trader), good = { KILL_SWITCH: "CLOSE_ALL", DAILY_LOSS_HALT: "LEAVE_PROTECTION", DRAWDOWN_HALT: "TIGHTEN_TO_BREAKEVEN" };
    for (const [m, payload] of [["GET", undefined], ["POST", { actions: good, note: "a trader may not do this", expectedVersion: base + 2 }]] as const) { expect((await call(m, "/admin/emergency-policy", tt, payload)).statusCode).toBe(403); expect((await call(m, "/admin/emergency-policy", undefined, payload)).statusCode).toBe(401); }
    const before = (await call("GET", "/admin/emergency-policy", ta)).json();
    expect(before).toMatchObject({ status: "CONFIGURED", current: { version: base + 2, approvedByMe: true, actions: { KILL_SWITCH: "LEAVE_PROTECTION", DAILY_LOSS_HALT: "LEAVE_PROTECTION", DRAWDOWN_HALT: "CLOSE_ALL" } }, killSwitchActive: false });
    expect(before.history.map((h: { version: number }) => h.version).slice(0, 2)).toEqual([base + 2, base + 1]); expect(Object.keys(before.current).sort()).toEqual(["actions", "approvedAt", "approvedByMe", "note", "version"]); // never the administrator's id
    const bad = [{ actions: { KILL_SWITCH: "CLOSE_ALL" }, note: "only one mode is named here", expectedVersion: base + 2 }, { actions: { ...good, KILL_SWITCH: "PANIC" }, note: "an action outside the set", expectedVersion: base + 2 }, { actions: { ...good, OUTAGE: "CLOSE_ALL" }, note: "a mode that does not exist", expectedVersion: base + 2 }, { actions: good, note: "short", expectedVersion: base + 2 }, { actions: good, note: "no version given here" }, { actions: good, note: "a version that is not a number", expectedVersion: "2" }];
    for (const b of bad) expect((await call("POST", "/admin/emergency-policy", ta, b)).statusCode, JSON.stringify(b)).toBe(422);
    const stale = await call("POST", "/admin/emergency-policy", ta, { actions: good, note: "written without reading the newest version", expectedVersion: base + 1 }); expect(stale.statusCode).toBe(409); expect(stale.json()).toMatchObject({ error: "CONFLICT", message: expect.stringContaining("nothing was written") });
    const tp = await sessionFor(plain.id); expect((await call("GET", "/admin/emergency-policy", tp)).statusCode).toBe(200); expect((await call("POST", "/admin/emergency-policy", tp, { actions: good, note: "close everything on the kill switch", expectedVersion: base + 2 })).statusCode).toBe(403); // any administrator reads; only the platform owner changes it
    const ok = await call("POST", "/admin/emergency-policy", ta, { actions: good, note: "close everything on the kill switch", expectedVersion: base + 2 }); expect(ok.statusCode, ok.body).toBe(201);
    expect(ok.json()).toMatchObject({ policyVersion: "emergency-position-policy-v1", policy: { version: base + 3, actions: good, approvedByMe: true, note: "close everything on the kill switch" } });
    const after = (await call("GET", "/admin/emergency-policy", ta)).json(); expect(after.history.map((h: { version: number }) => h.version).slice(0, 3)).toEqual([base + 3, base + 2, base + 1]); expect(after.modes).toEqual([{ mode: "KILL_SWITCH", action: "CLOSE_ALL" }, { mode: "DAILY_LOSS_HALT", action: "LEAVE_PROTECTION" }, { mode: "DRAWDOWN_HALT", action: "TIGHTEN_TO_BREAKEVEN" }]);
    expect((await (await owner()).query("select count(*)::int as n from audit_events where event_type = 'emergency_policy.approved' and actor_id = $1", [admin.id])).rows[0].n).toBe(3);
    captured["configured"] = after; captured["approved"] = ok.json();
    if (process.env["R5_CAPTURE"] === "1") writeFileSync("frontend/e2e/fixtures/emergencyPolicy.sample.json", JSON.stringify({ _note: "Captured from the REAL routes /admin/emergency-policy by tests/integration/trading/emergencyPolicy.test.ts (R5_CAPTURE=1). TEST data on a throwaway database: synthetic administrators, no real policy.", ...captured }, null, 1) + "\n");
  }, 120_000);
});
