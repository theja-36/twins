/**
 * PHASE 9 STEP 38 (EX-06, RE-06) on REAL PostgreSQL, the real paper pipeline: the owner's MANAGEMENT POLICY (management-policy-v1, migration 0099).
 *  - a position is BOUND to the version in force when the trader's execution request opened it (recorded in the request's checks and the position's rules); with none, the fixed rules only;
 *  - at each checkpoint (a target other than the last, once its rung has exited) a continuation review is stored ONCE with its checks, result and action, and only the permitted action follows:
 *    BREAKEVEN or LOCK_R (a tighter stop), or on a failed review EXIT_REMAINING (reason REVIEW_EXIT); a later version never changes an open position's;
 *  - on a thesis invalidation, EXIT_REMAINING exits (reason THESIS_INVALIDATED) where ALERT_ONLY only alerts; an unreadable policy refuses the entry;
 *  - the record is versioned, append-only and audited, and the admin routes accept only a complete policy from the closed set.
 * Synthetic fixtures only: entry 100, stop 98, targets 104 / 108 / 112 (the ladder books half at 104), the suite's clock 10:30 IST (the square-off at 15:15 IST is 285 minutes away).
 * Re-runnable on a used test database: versions are read relative to the newest one at the start (`base`).
 */
import { writeFileSync } from "node:fs";
import Fastify from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuthService, hashSessionToken, newSessionToken, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { registerAuthRoutes } from "../../../apps/api/src/authApi";
import { registerManagementPolicyRoutes } from "../../../apps/api/src/managementPolicyApi";
import { approveManagementPolicy, getExecutionRequest, latestManagementPolicy, ManagementPolicyError } from "../../../packages/database/src/index";
import { approveDecision } from "../../../packages/decision/src/index";
import { CONTINUATION_REVIEW, monitorPositions, requestPaperExecution, type AlertEvent, type ExecutionDeps } from "../../../packages/execution/src/index";
import { closeClients, db, evalDeps, execDeps, getPositionForDecision, newUser, NOW, owner, pipeline, px, trade, type Pipe } from "../support/tradingPipeline";

const store = sqlAuthStore(db), auth = new AuthService({ store, audit: sqlAuditSink(db), config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
const app = Fastify(); registerAuthRoutes(app, { auth }); registerManagementPolicyRoutes(app, { auth, db });
const call = (method: "GET" | "POST", url: string, token?: string, payload?: unknown) => app.inject({ method, url, headers: token ? { authorization: `Bearer ${token}` } : {}, ...(payload !== undefined ? { payload: payload as object } : {}) });
async function sessionFor(userId: string): Promise<string> { const token = newSessionToken(), c = new Date(); await store.createSession({ userId: userId as never, tokenHash: hashSessionToken(token), createdAt: c, expiresAt: new Date(c.getTime() + 3600_000) }); return token; }
const admin = { id: "" }, plain = { id: "" }; let base = 0; const captured: Record<string, unknown> = {};
beforeAll(async () => {
  const a = await owner(); await a.query("begin"); await a.query("select set_config('twins.privilege_door', 'open', true)");
  admin.id = (await a.query("insert into users (id, email, password_hash, role, is_active) values (gen_random_uuid(), 'mgmt-admin-' || gen_random_uuid() || '@example.invalid', 'x', 'ADMIN', true) returning id")).rows[0].id; await a.query("insert into platform_super_admins (user_id, granted_by) values ($1, 'step45-test')", [admin.id]); /* the platform owner: only they may change a platform-wide rule (security review finding 1) */ plain.id = (await a.query("insert into users (id, email, password_hash, role, is_active) values (gen_random_uuid(), 'mgmt-plain-' || gen_random_uuid() || '@example.invalid', 'x', 'ADMIN', true) returning id")).rows[0].id; /* an administrator who is NOT the platform owner */ await a.query("commit");
  base = (await latestManagementPolicy(db))?.version ?? 0;
});
afterAll(async () => {
  // leave the shared test database binding new positions to a version that permits no action (NONE / HOLD_UNDER_RULES / ALERT_ONLY): the files after this one keep the fixed rules' behaviour
  const cur = await latestManagementPolicy(db); if (cur && (cur.onReviewPass !== "NONE" || cur.onReviewFail !== "HOLD_UNDER_RULES" || cur.onInvalidation !== "ALERT_ONLY" || cur.minMinutesLeft !== null)) await approveManagementPolicy(db, { approvedBy: admin.id, rules: { onReviewPass: "NONE", lockR: null, onReviewFail: "HOLD_UNDER_RULES", onInvalidation: "ALERT_ONLY", minMinutesLeft: null }, note: "test teardown: no management action", expectedLatest: cur.version });
  await closeClients();
});
type Rules = { onReviewPass: "NONE" | "BREAKEVEN" | "LOCK_R"; lockR: string | null; onReviewFail: "HOLD_UNDER_RULES" | "EXIT_REMAINING"; onInvalidation: "ALERT_ONLY" | "EXIT_REMAINING"; minMinutesLeft: number | null };
const approve = async (rules: Rules) => { const cur = (await latestManagementPolicy(db))?.version ?? 0; return approveManagementPolicy(db, { approvedBy: admin.id, rules, note: `test policy ${rules.onReviewPass}/${rules.onReviewFail}/${rules.onInvalidation}`, expectedLatest: cur }); };
const tick = async (userId: string, price: number, alerts: AlertEvent[] = []) => { px.current = { price, asOf: NOW.toISOString() }; const r = await monitorPositions({ ...execDeps(), alert: (a) => alerts.push(a) }, { users: [userId] }); px.current = { price: 100, asOf: NOW.toISOString() }; return r; };
const reviews = async (decisionId: string) => (await (await owner()).query("select payload from trade_monitoring_events where decision_id = $1 and kind = 'ALERT' and payload->>'note' = $2 order by at, id", [decisionId, CONTINUATION_REVIEW])).rows.map((r) => r.payload);
const position = async (p: Pipe) => getPositionForDecision(execDeps().eval.db, p.userId, p.decisionId);
const bound = async (p: Pipe) => ((await position(p))?.rules as { managementPolicyVersion?: number | null }).managementPolicyVersion ?? null;
const checkOf = async (p: Pipe) => ((await getExecutionRequest(db, p.userId, p.decisionId, "PAPER"))?.checks as Array<{ name: string; ok: boolean; detail: string }>).find((c) => c.name === "management_policy");
/** trade(p, "open") with an injected management-policy reader (the binding seam), exactly as tradingPipeline's trade() otherwise */
const openWith = async (p: Pipe, managementPolicy: NonNullable<ExecutionDeps["managementPolicy"]>) => {
  px.current = { price: 100, asOf: NOW.toISOString() };
  await approveDecision(evalDeps(), { userId: p.userId, decisionId: p.decisionId, idempotencyKey: `approve-${p.decisionId.slice(0, 8)}` });
  return requestPaperExecution({ ...execDeps(), managementPolicy }, { userId: p.userId, decisionId: p.decisionId, mode: "PAPER", idempotencyKey: `exec-${p.decisionId.slice(0, 8)}` });
};

describe("the management policy (EX-06, RE-06)", () => {
  it("bound to NONE: the execution records 'fixed rules only', the first target books half and no review is stored; the fixed rules move the stop on the next tick (breakeven, then the 1R trail)", async () => {
    const p = await pipeline(); expect(await openWith(p, async () => null)).toMatchObject({ status: "FILLED" });
    expect(await checkOf(p)).toEqual({ name: "management_policy", ok: true, detail: "none approved: the fixed rules (position-rules-v1) only" }); expect(await bound(p)).toBeNull();
    expect(await tick(p.userId, 104.2)).toMatchObject({ exits: 1, reviews: 0, managementActions: 0 }); expect(await reviews(p.decisionId)).toEqual([]);
    expect(Number((await position(p))?.stopLoss)).toBe(98); // not yet: the fixed rules move it on the next observation
    const avg = Number((await position(p))?.avgEntryPrice); await tick(p.userId, 104.3); expect(Number((await position(p))?.stopLoss)).toBeCloseTo(104.3 - (avg - 98), 8); // position-rules-v1: breakeven, then the trail one initial risk behind 104.3
  }, 240_000);

  it("BREAKEVEN on a passed review: bound at execution; at 104 the review is stored once (THESIS_INTACT PASS, TIME_LEFT NOT_RECORDED) and the stop moves to the entry on the same tick", async () => {
    const v = await approve({ onReviewPass: "BREAKEVEN", lockR: null, onReviewFail: "HOLD_UNDER_RULES", onInvalidation: "ALERT_ONLY", minMinutesLeft: null });
    expect(v.version).toBeGreaterThan(base);
    const p = await pipeline(); await trade(p, "open");
    expect(await checkOf(p)).toEqual({ name: "management_policy", ok: true, detail: `management-policy-v1 version ${v.version}: its checkpoint reviews and permitted actions apply` }); expect(await bound(p)).toBe(v.version);
    expect(await tick(p.userId, 104.2)).toMatchObject({ exits: 1, reviews: 1, managementActions: 1 });
    const [rv] = await reviews(p.decisionId);
    expect(rv).toMatchObject({ checkpoint: 0, managementPolicyVersion: v.version, policy: "management-policy-v1", result: "PASS", price: 104.2, checks: [{ name: "THESIS_INTACT", result: "PASS" }, { name: "TIME_LEFT", result: "NOT_RECORDED", detail: "the policy sets no minimum time left" }], action: { kind: "MOVE_STOP", reason: "BREAKEVEN" } });
    expect(Number((await position(p))?.stopLoss)).toBe(Number((await position(p))?.avgEntryPrice)); expect(await position(p)).toMatchObject({ status: "OPEN" });
    expect(await tick(p.userId, 104.4)).toMatchObject({ reviews: 0 }); expect(await reviews(p.decisionId)).toHaveLength(1); // once per checkpoint
  }, 240_000);

  it("a FAILED review (285 minutes left, fewer than 400) with EXIT_REMAINING exits what remains (REVIEW_EXIT); a later version (LOCK_R 0.5, 60 minutes) binds only NEW positions: the stop to the fill plus half its initial risk", async () => {
    const vb = await approve({ onReviewPass: "LOCK_R", lockR: "0.5", onReviewFail: "EXIT_REMAINING", onInvalidation: "ALERT_ONLY", minMinutesLeft: 400 });
    const p = await pipeline(); await trade(p, "open"); expect(await bound(p)).toBe(vb.version);
    const vc = await approve({ onReviewPass: "LOCK_R", lockR: "0.5", onReviewFail: "EXIT_REMAINING", onInvalidation: "ALERT_ONLY", minMinutesLeft: 60 });
    expect(await bound(p)).toBe(vb.version); // the open position keeps its mandate's version
    const alerts: AlertEvent[] = [];
    expect(await tick(p.userId, 104.2, alerts)).toMatchObject({ exits: 2, reviews: 1, managementActions: 1, closed: 1 }); // the rung at 104, then the review's exit
    expect((await reviews(p.decisionId))[0]).toMatchObject({ managementPolicyVersion: vb.version, result: "FAIL", checks: [{ name: "THESIS_INTACT", result: "PASS" }, { name: "TIME_LEFT", result: "FAIL", detail: "285 minutes to the holding deadline, fewer than 400" }], action: { kind: "EXIT_REMAINING" } });
    expect(await position(p)).toMatchObject({ status: "CLOSED", exitReason: "REVIEW_EXIT" });
    expect(alerts.filter((a) => a.kind === "REVIEW_EXIT")).toEqual([expect.objectContaining({ detail: expect.stringContaining(`failed (TIME_LEFT); management policy v${vb.version} exited what remained`) })]);
    const q = await pipeline(); await trade(q, "open"); expect(await bound(q)).toBe(vc.version);
    expect(await tick(q.userId, 104.2)).toMatchObject({ exits: 1, reviews: 1, managementActions: 1 });
    expect((await reviews(q.decisionId))[0]).toMatchObject({ result: "PASS", checks: [{ name: "THESIS_INTACT", result: "PASS" }, { name: "TIME_LEFT", result: "PASS", detail: "285 minutes to the holding deadline (at least 60)" }], action: { kind: "MOVE_STOP", reason: "LOCK_R" } });
    const avg = Number((await position(q))?.avgEntryPrice), locked = avg + 0.5 * (avg - 98); expect(avg).toBeCloseTo(100.05, 8); // the fill carries the paper slippage
    expect(Number((await reviews(q.decisionId))[0].action.to)).toBeCloseTo(locked, 8); expect(Number((await position(q))?.stopLoss)).toBeCloseTo(101.075, 8); // 100.05 + 0.5 x 2.05, on the same tick
  }, 300_000);

  it("on a thesis invalidation: ALERT_ONLY alerts (step 36); EXIT_REMAINING exits what remains (THESIS_INVALIDATED); an unreadable policy refuses the entry", async () => {
    const vd = await approve({ onReviewPass: "NONE", lockR: null, onReviewFail: "HOLD_UNDER_RULES", onInvalidation: "EXIT_REMAINING", minMinutesLeft: null });
    const p = await pipeline(undefined, { draft: { invalidation: { price: 99, breachWhen: "BELOW", condition: "the breakout fails back under 99" } } }); await trade(p, "open"); expect(await bound(p)).toBe(vd.version);
    const alerts: AlertEvent[] = [];
    expect(await tick(p.userId, 98.9, alerts)).toMatchObject({ invalidations: 1, exits: 1, managementActions: 1, closed: 1 });
    expect(await position(p)).toMatchObject({ status: "CLOSED", exitReason: "THESIS_INVALIDATED" });
    expect(alerts.filter((a) => a.kind === "THESIS_INVALIDATED")).toEqual([expect.objectContaining({ detail: expect.stringContaining(`management policy v${vd.version} exits what remains`) })]);
    const q = await pipeline(); const res = await openWith(q, async () => { throw new Error("policy store down"); });
    expect(res).toMatchObject({ status: "REFUSED", reasons: expect.arrayContaining(["management_policy: the management policy could not be read"]) });
    expect(await position(q)).toBeNull();
  }, 300_000);

  it("the record: consecutive versions, a stale write refused, LOCK_R needs its share and only it has one, no update or delete; the audit row", async () => {
    const cur = (await latestManagementPolicy(db))?.version ?? 0;
    await expect(approveManagementPolicy(db, { approvedBy: admin.id, rules: { onReviewPass: "NONE", lockR: null, onReviewFail: "HOLD_UNDER_RULES", onInvalidation: "ALERT_ONLY", minMinutesLeft: null }, note: "written without reading the newest", expectedLatest: cur - 1 })).rejects.toBeInstanceOf(ManagementPolicyError);
    // Phase C SE-08 (0106): CHECK constraints run after the owner guard, so the direct inserts are made bound as the platform owner, each in a rolled-back transaction
    const a = await owner(), insAs = async (who: string | null, approvedBy: string, v: number, pass: string, lock: string | null) => { await a.query("begin"); try { if (who) await a.query("select twins_bind_system_user($1::uuid)", [who]); return await a.query("insert into management_policies (version, policy_version, on_review_pass, lock_r, on_review_fail, on_invalidation, min_minutes_left, approved_by, note) values ($1, 'management-policy-v1', $2, $3, 'HOLD_UNDER_RULES', 'ALERT_ONLY', null, $4, 'a direct insert for the test')", [v, pass, lock, approvedBy]); } finally { await a.query("rollback"); } };
    const ins = (v: number, pass: string, lock: string | null) => insAs(admin.id, admin.id, v, pass, lock);
    // the database itself: only the platform owner, bound, under their own id
    await expect(insAs(null, admin.id, cur + 1, "NONE", null)).rejects.toThrow(/only the platform owner/); await expect(insAs(plain.id, plain.id, cur + 1, "NONE", null)).rejects.toThrow(/only the platform owner/);
    await expect(insAs(admin.id, plain.id, cur + 1, "NONE", null)).rejects.toThrow(/approved_by must be the platform owner/); expect((await insAs(admin.id, admin.id, cur + 1, "NONE", null)).rowCount).toBe(1);
    await expect(ins(cur + 1, "LOCK_R", null)).rejects.toThrow(/check/); await expect(ins(cur + 1, "BREAKEVEN", "0.5")).rejects.toThrow(/check/); await expect(ins(cur + 1, "LOCK_R", "1.5")).rejects.toThrow(/check/);
    await expect(ins(cur + 3, "NONE", null)).rejects.toThrow(/not the next version/);
    await expect(a.query("update management_policies set on_review_fail = 'EXIT_REMAINING' where version = $1", [cur])).rejects.toThrow();
    await expect(a.query("delete from management_policies where version = $1", [cur])).rejects.toThrow();
    const last = await latestManagementPolicy(db);
    expect((await a.query("select metadata from audit_events where event_type = 'management_policy.approved' and entity_id = $1", [last?.id])).rows.map((r) => r.metadata)).toEqual([{ version: cur, previousVersion: cur - 1 === 0 ? null : cur - 1, rules: { onReviewPass: last?.onReviewPass, lockR: last?.lockR, onReviewFail: last?.onReviewFail, onInvalidation: last?.onInvalidation, minMinutesLeft: last?.minMinutesLeft }, policyVersion: "management-policy-v1" }]);
  }, 60_000);

  it("the admin routes: ADMIN only; a complete policy from the closed set; a stale write 409; a good one is version N+1", async () => {
    const ta = await sessionFor(admin.id), { userId: trader } = await newUser(), tt = await sessionFor(trader), good = { onReviewPass: "LOCK_R", lockR: "0.25", onReviewFail: "HOLD_UNDER_RULES", onInvalidation: "ALERT_ONLY", minMinutesLeft: 30 };
    const cur = (await latestManagementPolicy(db))?.version ?? 0;
    for (const [m, payload] of [["GET", undefined], ["POST", { rules: good, note: "a trader may not do this", expectedVersion: cur }]] as const) { expect((await call(m, "/admin/management-policy", tt, payload)).statusCode).toBe(403); expect((await call(m, "/admin/management-policy", undefined, payload)).statusCode).toBe(401); }
    const before = (await call("GET", "/admin/management-policy", ta)).json(); captured["configured"] = before;
    expect(before).toMatchObject({ version: "management-policy-v1", status: "CONFIGURED", current: { version: cur } }); expect(Object.keys(before.current).sort()).toEqual(["approvedAt", "approvedByMe", "note", "rules", "version"]);
    const bad = [{ rules: { ...good, lockR: null }, note: "LOCK_R without its share", expectedVersion: cur }, { rules: { ...good, onReviewPass: "BREAKEVEN" }, note: "a share without LOCK_R", expectedVersion: cur }, { rules: { ...good, onReviewFail: "WIDEN_STOP" }, note: "an action outside the set", expectedVersion: cur },
      { rules: { ...good, minMinutesLeft: 0 }, note: "zero minutes is not a minimum", expectedVersion: cur }, { rules: { ...good, extra: 1 }, note: "a field that does not exist", expectedVersion: cur }, { rules: good, note: "short", expectedVersion: cur }, { rules: good, note: "no version given here" }];
    for (const b of bad) expect((await call("POST", "/admin/management-policy", ta, b)).statusCode, JSON.stringify(b)).toBe(422);
    expect((await call("POST", "/admin/management-policy", ta, { rules: good, note: "written without reading the newest", expectedVersion: cur - 1 })).statusCode).toBe(409);
    const tp = await sessionFor(plain.id); expect((await call("GET", "/admin/management-policy", tp)).statusCode).toBe(200); expect((await call("POST", "/admin/management-policy", tp, { rules: good, note: "lock a quarter risk at each checkpoint", expectedVersion: cur })).statusCode).toBe(403); // any administrator reads; only the platform owner changes it
    const ok = await call("POST", "/admin/management-policy", ta, { rules: good, note: "lock a quarter risk at each checkpoint", expectedVersion: cur }); expect(ok.statusCode, ok.body).toBe(201);
    expect(ok.json()).toMatchObject({ policyVersion: "management-policy-v1", policy: { version: cur + 1, rules: good, approvedByMe: true } }); captured["approved"] = ok.json();
    const after = (await call("GET", "/admin/management-policy", ta)).json(); expect(after.history.map((h: { version: number }) => h.version).slice(0, 2)).toEqual([cur + 1, cur]); captured["after"] = after;
    const noPolicyDb = { execute: async () => ({ rows: [] }), transaction: db.transaction.bind(db) } as never, appNone = Fastify(); registerAuthRoutes(appNone, { auth }); registerManagementPolicyRoutes(appNone, { auth, db: noPolicyDb });
    const none = (await appNone.inject({ method: "GET", url: "/admin/management-policy", headers: { authorization: `Bearer ${ta}` } })).json(); captured["none"] = none;
    expect(none).toMatchObject({ status: "FIXED_RULES_ONLY", rules: null, current: null, history: [] });
    if (process.env["R5_CAPTURE"] === "1") writeFileSync("frontend/e2e/fixtures/managementPolicy.sample.json", JSON.stringify({ _note: "Captured from the REAL routes /admin/management-policy by tests/integration/trading/managementPolicy.test.ts (R5_CAPTURE=1). TEST data on a throwaway database: synthetic administrators, no real policy. 'none' is the route over an empty policy table.", ...captured }, null, 1) + "\n");
  }, 120_000);
});
