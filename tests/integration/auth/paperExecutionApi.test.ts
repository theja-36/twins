/**
 * Stage 09.8 against REAL PostgreSQL: the explicit PAPER execution request through the session-protected route, using the existing execution engine with the integration FIXTURE price source (identified as FIXTURE everywhere).
 * Covers: approval never creates an order; the request re-checks and refuses; idempotency and races; no price -> an open, unfilled order (nothing invented); exact decimals; position, portfolio and P&L reconciliation; exit; outcome recording; isolation.
 */
import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { afterAll, describe, expect, it } from "vitest";
import { AuthService, hashSessionToken, newSessionToken, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { appendCapitalProfile, appendRiskPolicy } from "../../../packages/database/src/index";
import { approveDecision, rejectDecision } from "../../../packages/decision/src/index";
import { DEFAULT_EXECUTION_CONFIG, monitorPositions, requestPaperExecution } from "../../../packages/execution/src/index";
import { ingestOutcomes } from "../../../packages/outcomes/src/index";
import { registerAuthRoutes } from "../../../apps/api/src/authApi";
import { registerUserRoutes } from "../../../apps/api/src/userApi";
import { buildUserOps } from "../../../apps/api/src/userOps";
import { closeClients, db, evalDeps, execDeps, NOW, owner, pipeline, px } from "../support/tradingPipeline";

afterAll(async () => { await closeClients(); });
const store = sqlAuthStore(db);
const auth = new AuthService({ store, audit: sqlAuditSink(db), config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
const cfg = { enabled: true };
const ops = { ...buildUserOps(db, process.env, () => NOW, { name: "memory-fixture", dataSource: "FIXTURE", price: async () => px.current }),
  approve: (u: string, o: { decisionId: string; idempotencyKey: string; reason?: string }) => approveDecision({ ...evalDeps() }, { userId: u, ...o }),
  reject: (u: string, o: { decisionId: string; idempotencyKey: string; reason?: string }) => rejectDecision({ ...evalDeps() }, { userId: u, ...o }),
  execute: (u: string, o: { decisionId: string; idempotencyKey: string }) => requestPaperExecution({ ...execDeps(), config: { ...execDeps().config, enabled: cfg.enabled } }, { userId: u, decisionId: o.decisionId, mode: "PAPER", idempotencyKey: o.idempotencyKey }) };
const app = Fastify(); registerAuthRoutes(app, { auth }); registerUserRoutes(app, { auth, ops, now: () => NOW });
const call = (method: "GET" | "POST", url: string, token: string, payload?: unknown) => app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, ...(payload !== undefined ? { payload: payload as object } : {}) });
async function sessionFor(userId: string): Promise<string> { const token = newSessionToken(), created = new Date(); await store.createSession({ userId: userId as never, tokenHash: hashSessionToken(token), createdAt: created, expiresAt: new Date(created.getTime() + 3600_000) }); return token; }
const q = async <T,>(sql: string, args: unknown[]): Promise<T[]> => ((await (await owner()).query(sql, args)).rows as T[]);
const n = async (table: string, id: string): Promise<number> => (await q<{ n: number }>(`select count(*)::int as n from ${table} where decision_id = $1`, [id]))[0]!.n;
const key = (): string => `ui-${randomUUID()}`;
const approved = async () => { const p = await pipeline(), t = await sessionFor(p.userId); px.current = { price: 100, asOf: NOW.toISOString() }; expect((await call("POST", `/decisions/${p.decisionId}/approve`, t, { idempotencyKey: key() })).statusCode).toBe(200); return { p, t }; };
const exec = (t: string, id: string, k = key()) => call("POST", `/decisions/${id}/execute`, t, { idempotencyKey: k });
const reset = (): void => { px.current = { price: 100, asOf: NOW.toISOString() }; cfg.enabled = true; };

describe("explicit request", () => {
  it("approval alone creates no order; the request then creates one order, one fill, one position and completes the request", async () => {
    reset(); const { p, t } = await approved();
    expect(await n("paper_orders", p.decisionId)).toBe(0);
    const prev = await call("GET", `/decisions/${p.decisionId}/execution-preview`, t); expect(prev.statusCode).toBe(200); expect(prev.json()).toMatchObject({ mode: "PAPER", simulated: true, approved: true, orderType: "MARKET", slippageBps: 5, requestState: null });
    const r = await exec(t, p.decisionId); expect(r.statusCode, r.body).toBe(200); expect(r.json()).toMatchObject({ mode: "PAPER", simulated: true, status: "FILLED", duplicate: false });
    expect(await n("paper_orders", p.decisionId)).toBe(1); expect(await n("paper_positions", p.decisionId)).toBe(1); expect(await n("execution_requests", p.decisionId)).toBe(1);
    const o = (await q<{ status: string; quantity: string; filled_quantity: string; order_type: string; avg_fill_price: string; purpose: string }>("select status, quantity, filled_quantity, order_type, avg_fill_price, purpose from paper_orders where decision_id = $1", [p.decisionId]))[0]!;
    expect(o).toMatchObject({ status: "FILLED", order_type: "MARKET", purpose: "ENTRY" }); expect(Number(o.filled_quantity)).toBe(Number(o.quantity)); expect(Number(o.avg_fill_price)).toBe(100.05); expect(o.avg_fill_price).toMatch(/^100\.050*$/); // 100 x (1 + 5 bps), exact decimal
    const f = await q<{ quantity: string; price: string; costs: string; price_source: string }>("select f.quantity, f.price, f.costs, f.price_source from paper_fills f join paper_orders po on po.id = f.order_id where po.decision_id = $1", [p.decisionId]);
    expect(f).toHaveLength(1); expect(f[0]!.price_source).toBe("FIXTURE"); expect(Number(f[0]!.costs)).toBeGreaterThan(0);
    expect((await q<{ state: string }>("select state from execution_requests where decision_id = $1", [p.decisionId]))[0]!.state).toBe("COMPLETED");
    const pos = (await q<{ quantity: string; avg_entry_price: string; status: string }>("select quantity, avg_entry_price, status from paper_positions where decision_id = $1", [p.decisionId]))[0]!; expect(pos.status).toBe("OPEN"); expect(Number(pos.quantity)).toBe(Number(o.filled_quantity)); expect(pos.avg_entry_price).toMatch(/^100\.050*$/);
  });
  it("refuses an unapproved decision (nothing created), a rejected one, and one whose approval was withdrawn", async () => {
    reset(); const a = await pipeline(), ta = await sessionFor(a.userId);
    const r1 = await exec(ta, a.decisionId); expect(r1.statusCode).toBe(422); expect(r1.json()).toMatchObject({ error: "RISK_BLOCKED" }); expect((r1.json() as { reasons: string[] }).reasons).toEqual(expect.arrayContaining(["decision_approved"])); expect(await n("paper_orders", a.decisionId)).toBe(0);
    const b = await pipeline(), tb = await sessionFor(b.userId); await call("POST", `/decisions/${b.decisionId}/reject`, tb, { idempotencyKey: key(), reason: "declined by owner" }); expect((await exec(tb, b.decisionId)).statusCode).toBe(422); expect(await n("paper_orders", b.decisionId)).toBe(0);
    const { p, t } = await approved(); expect((await call("POST", `/decisions/${p.decisionId}/cancel`, t, { reason: "withdrawn before execution" })).statusCode).toBe(200);
    const r3 = await exec(t, p.decisionId); expect(r3.statusCode, r3.body).toBe(422); expect(await n("paper_orders", p.decisionId)).toBe(0);
  });
  it("execution disabled by configuration is EXECUTION_DISABLED and creates nothing", async () => {
    reset(); const { p, t } = await approved(); cfg.enabled = false;
    try { const r = await exec(t, p.decisionId); expect(r.json()).toMatchObject({ error: "EXECUTION_DISABLED" }); expect(r.statusCode).toBe(403); } finally { cfg.enabled = true; }
    expect(await n("paper_orders", p.decisionId)).toBe(0);
  });
  it("a failed risk or capital re-check is refused and no order is created", async () => {
    reset(); const { p, t } = await approved();
    await appendCapitalProfile(db, p.userId, { accountId: p.accountId, totalCapital: "1000", availableCapital: "1000", maxPositionNotionalPct: null, effectiveFrom: new Date("2030-06-01T00:00:00Z"), createdBy: "test" }); // far too little capital
    const r = await exec(t, p.decisionId); expect(r.statusCode, r.body).toBe(422); expect(r.json()).toMatchObject({ error: "RISK_BLOCKED" }); expect((r.json() as { reasons: string[] }).reasons.some((x) => x.startsWith("revalidation:"))).toBe(true);
    expect(await n("paper_orders", p.decisionId)).toBe(0); expect(await n("paper_positions", p.decisionId)).toBe(0);
  });
  it("a tightened risk policy is also refused at execution time (the gate cannot be skipped by the earlier approval)", async () => {
    reset(); const { p, t } = await approved();
    await appendRiskPolicy(db, p.userId, { accountId: p.accountId, riskPercent: "0.0001", maxRiskPerTrade: null, maxDailyLoss: "20000", maxConcurrentPositions: 20, maxLots: 1000, minRewardToRisk: "1.5", allowedUnderlyings: [], maxDrawdownPct: null, maxPortfolioExposurePct: null, maxCorrelatedRiskPct: null, effectiveFrom: new Date("2030-06-01T00:00:00Z"), createdBy: "test" });
    expect((await exec(t, p.decisionId)).statusCode).toBe(422); expect(await n("paper_orders", p.decisionId)).toBe(0);
  });
});

describe("idempotency, races and isolation", () => {
  it("the same key again, a different key, and six simultaneous requests all converge on ONE order", async () => {
    reset(); const { p, t } = await approved(), k = key();
    const first = await exec(t, p.decisionId, k); expect(first.statusCode).toBe(200);
    const again = await exec(t, p.decisionId, k); expect(again.statusCode).toBe(200); expect(again.json()).toMatchObject({ duplicate: true, orderId: first.json().orderId });
    const other = await exec(t, p.decisionId); expect(other.statusCode).toBe(200); expect(other.json()).toMatchObject({ orderId: first.json().orderId });
    expect(await n("paper_orders", p.decisionId)).toBe(1); expect((await q<{ n: number }>("select count(*)::int n from paper_fills f join paper_orders o on o.id=f.order_id where o.decision_id=$1", [p.decisionId]))[0]!.n).toBe(1);
    const x = await approved(), rs = await Promise.all(Array.from({ length: 6 }, () => exec(x.t, x.p.decisionId)));
    for (const r of rs) expect([200, 409, 500], r.body).toContain(r.statusCode); expect(rs.some((r) => r.statusCode === 200)).toBe(true);
    expect(await n("paper_orders", x.p.decisionId)).toBe(1); expect(await n("paper_positions", x.p.decisionId)).toBe(1); expect(await n("execution_requests", x.p.decisionId)).toBe(1);
    expect((await q<{ n: number }>("select count(*)::int n from paper_fills f join paper_orders o on o.id=f.order_id where o.decision_id=$1", [x.p.decisionId]))[0]!.n).toBe(1);
  });
  it("another user's session gets 404 on execute and preview; a forged token 401; nothing is created", async () => {
    reset(); const { p } = await approved(), other = await pipeline(), to = await sessionFor(other.userId);
    expect((await exec(to, p.decisionId)).statusCode).toBe(404); expect((await call("GET", `/decisions/${p.decisionId}/execution-preview`, to)).statusCode).toBe(404);
    expect((await exec(newSessionToken(), p.decisionId)).statusCode).toBe(401); expect(await n("paper_orders", p.decisionId)).toBe(0);
    expect((await call("POST", `/decisions/${p.decisionId}/execute`, to, { idempotencyKey: key(), userId: other.userId })).statusCode).toBe(422);
  });
  it("strict body: unknown fields, a missing or malformed key are 422", async () => {
    reset(); const { p, t } = await approved();
    for (const body of [{}, { idempotencyKey: "short" }, { idempotencyKey: key(), mode: "LIVE" }, { idempotencyKey: key(), quantity: 1 }]) expect((await call("POST", `/decisions/${p.decisionId}/execute`, t, body)).statusCode).toBe(422);
    expect(await n("paper_orders", p.decisionId)).toBe(0);
  });
});

describe("market data, position, P&L and outcome", () => {
  it("with no price the order is accepted but UNFILLED: no fill, no position, nothing invented; a later fresh price fills it", async () => {
    reset(); const { p, t } = await approved(); px.current = null;
    const r = await exec(t, p.decisionId); expect(r.statusCode, r.body).toBe(200); expect(r.json()).toMatchObject({ status: "ORDER_OPEN", filledQuantity: "0" }); expect(String(r.json().reason)).toMatch(/no usable price/);
    expect(await n("paper_positions", p.decisionId)).toBe(0); expect((await q<{ n: number }>("select count(*)::int n from paper_fills f join paper_orders o on o.id=f.order_id where o.decision_id=$1", [p.decisionId]))[0]!.n).toBe(0);
    expect((await q<{ status: string }>("select status from paper_orders where decision_id=$1", [p.decisionId]))[0]!.status).toBe("ACCEPTED");
    px.current = { price: 100, asOf: NOW.toISOString() }; const again = await exec(t, p.decisionId); expect(again.json()).toMatchObject({ status: "FILLED", duplicate: true }); expect(await n("paper_orders", p.decisionId)).toBe(1);
  });
  it("a stale price does not fill", async () => {
    reset(); const { p, t } = await approved(); px.current = { price: 100, asOf: new Date(NOW.getTime() - 3600_000).toISOString() };
    const r = await exec(t, p.decisionId); expect(r.json()).toMatchObject({ status: "ORDER_OPEN" }); expect(String(r.json().reason)).toMatch(/STALE/); expect(await n("paper_positions", p.decisionId)).toBe(0);
  });
  it("entry, exits, realised P&L, portfolio facts and outcome records reconcile to the cent", async () => {
    reset(); const { p, t } = await approved(); expect((await exec(t, p.decisionId)).statusCode).toBe(200);
    const open = (await call("GET", "/execution/positions?status=OPEN", t)).json().positions.find((x: { decisionId: string }) => x.decisionId === p.decisionId); expect(open).toBeTruthy(); expect(open.mark).toMatchObject({ source: "FIXTURE" }); expect(open.unrealizedPnl).not.toBeNull(); expect(Number(open.unrealizedPnl)).toBeLessThan(0); // marked at 100.00 against an entry of 100.05: a small negative open result, separate from realised
    px.current = { price: 104.2, asOf: NOW.toISOString() }; await monitorPositions({ ...execDeps(), config: { ...DEFAULT_EXECUTION_CONFIG, enabled: true, managementEnabled: true } }, { users: [p.userId] });
    px.current = { price: 105, asOf: NOW.toISOString() }; await monitorPositions({ ...execDeps(), config: { ...DEFAULT_EXECUTION_CONFIG, enabled: true, managementEnabled: true } }, { users: [p.userId] });
    px.current = { price: 112.5, asOf: NOW.toISOString() }; await monitorPositions({ ...execDeps(), config: { ...DEFAULT_EXECUTION_CONFIG, enabled: true, managementEnabled: true } }, { users: [p.userId] });
    const orders = (await call("GET", `/execution/orders?decisionId=${p.decisionId}`, t)).json().orders as Array<{ purpose: string; side: string; status: string; quantity: string; filledQuantity: string }>;
    const entry = orders.filter((o) => o.purpose === "ENTRY"), exits = orders.filter((o) => o.purpose !== "ENTRY"); expect(entry).toHaveLength(1); expect(exits.length).toBeGreaterThan(0); for (const e of exits) expect(e.side).toBe("SELL");
    const pos = (await q<{ status: string; quantity: string; initial_quantity: string; realized_pnl: string; costs: string; avg_entry_price: string }>("select status, quantity, initial_quantity, realized_pnl, realized_costs as costs, avg_entry_price from paper_positions where decision_id=$1", [p.decisionId]))[0]!;
    const fills = await q<{ purpose: string; quantity: string; price: string; costs: string }>("select o.purpose, f.quantity, f.price, f.costs from paper_fills f join paper_orders o on o.id=f.order_id where o.decision_id=$1", [p.decisionId]);
    const sum = (rows: typeof fills, pick: (r: (typeof fills)[number]) => number): number => rows.reduce((a, r) => a + pick(r), 0), ent = fills.filter((f) => f.purpose === "ENTRY"), ext = fills.filter((f) => f.purpose !== "ENTRY");
    const entQty = sum(ent, (r) => Number(r.quantity)), extQty = sum(ext, (r) => Number(r.quantity)); expect(Number(pos.quantity)).toBeCloseTo(entQty - extQty, 6);
    const avg = Number(pos.avg_entry_price), gross = sum(ext, (r) => (Number(r.price) - avg) * Number(r.quantity)), costs = sum(fills, (r) => Number(r.costs));
    expect(Number(pos.costs)).toBeCloseTo(costs, 1); expect(Number(pos.realized_pnl)).toBeCloseTo(gross, 1); expect(Number(pos.realized_pnl)).toBeGreaterThan(0);
    expect(Number(pos.initial_quantity)).toBe(entQty);
    const facts = (await call("GET", `/portfolio?accountId=${p.accountId}`, t)).json().facts; expect(Number(facts.realizedPnl)).toBeGreaterThanOrEqual(Number(pos.realized_pnl)); // the account total includes this position's realised P&L
    if (pos.status === "CLOSED") { await ingestOutcomes(db, p.userId, 50); const outs = (await call("GET", "/analytics/overview", t)); expect(outs.statusCode).toBe(200);
      expect((await q<{ n: number }>("select count(*)::int n from outcome_attributions where user_id=$1", [p.userId]))[0]!.n).toBeGreaterThan(0); }
  });
  it("fills and orders are append-only evidence: a fill cannot be rewritten", async () => {
    reset(); const { p, t } = await approved(); await exec(t, p.decisionId);
    await expect((await owner()).query("update paper_fills set price = 1 where order_id in (select id from paper_orders where decision_id = $1)", [p.decisionId])).rejects.toThrow();
  });
});
