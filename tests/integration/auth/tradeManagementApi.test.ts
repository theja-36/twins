/**
 * Stage 09.9 against REAL PostgreSQL: trader-initiated PAPER trade management (full and partial exits, stop tightening, entry-order cancellation) on top of the explicit PAPER execution request through the session-protected route, using the existing execution engine with the integration FIXTURE price source (identified as FIXTURE everywhere).
 * Covers: approval never creates an order; the request re-checks and refuses; idempotency and races; no price -> an open, unfilled order (nothing invented); exact decimals; position, portfolio and P&L reconciliation; exit; outcome recording; isolation.
 */
import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { afterAll, describe, expect, it } from "vitest";
import { AuthService, hashSessionToken, newSessionToken, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { approveDecision, rejectDecision } from "../../../packages/decision/src/index";
import { requestPaperExecution } from "../../../packages/execution/src/index";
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
const exec = (t: string, id: string, k = key()) => call("POST", `/decisions/${id}/execute`, t, { idempotencyKey: k });
const reset = (): void => { px.current = { price: 100, asOf: NOW.toISOString() }; cfg.enabled = true; };
const posOf = async (decisionId: string) => (await q<{ id: string; status: string; quantity: string; stop_loss: string; realized_pnl: string; realized_costs: string; avg_entry_price: string }>("select id, status, quantity, stop_loss, realized_pnl, realized_costs, avg_entry_price from paper_positions where decision_id = $1", [decisionId]))[0]!;
const open = async () => { reset(); const p = await pipeline(), t = await sessionFor(p.userId); expect((await call("POST", `/decisions/${p.decisionId}/approve`, t, { idempotencyKey: key() })).statusCode).toBe(200); expect((await exec(t, p.decisionId)).statusCode).toBe(200); return { p, t, pos: await posOf(p.decisionId) }; };
const exitReq = (t: string, id: string, b: Record<string, unknown>) => call("POST", `/execution/positions/${id}/exit`, t, b);
const LOT = 25; // the fixture instrument's lot size

describe("exits", () => {
  it("a partial exit fills at an identified price with exact accounting; the position stays open for the rest; a full exit then closes it and records outcomes", async () => {
    const { p, t, pos } = await open(); const qty0 = Number(pos.quantity); expect(qty0).toBeGreaterThan(LOT);
    px.current = { price: 102, asOf: NOW.toISOString() };
    const r = await exitReq(t, pos.id, { idempotencyKey: key(), quantity: String(LOT) }); expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ mode: "PAPER", simulated: true, status: "FILLED", duplicate: false, positionStatus: "OPEN", price: { source: "FIXTURE" } }); expect(Number(r.json().remainingQuantity)).toBe(qty0 - LOT);
    const mid = await posOf(p.decisionId); expect(Number(mid.quantity)).toBe(qty0 - LOT); expect(mid.status).toBe("OPEN");
    const fill = (await q<{ quantity: string; price: string; costs: string }>("select f.quantity, f.price, f.costs from paper_fills f join paper_orders o on o.id=f.order_id where o.decision_id=$1 and o.purpose='EXIT'", [p.decisionId]))[0]!;
    expect(Number(fill.price)).toBeCloseTo(101.949, 6); expect(Number(fill.quantity)).toBe(LOT); expect(Number(fill.costs)).toBeGreaterThan(0); // 102 x (1 - 5 bps), a fee from the explicit schedule
    expect(Number(mid.realized_pnl)).toBeGreaterThanOrEqual(47.47); expect(Number(mid.realized_pnl)).toBeLessThanOrEqual(47.48); // 25 x (101.949 - 100.05), rounded down to the cent
    const ev = await q<{ reason: string }>("select o.exit_reason as reason from paper_orders o where o.decision_id=$1 and o.purpose='EXIT'", [p.decisionId]); expect(ev.map((e) => e.reason)).toEqual(["MANUAL_EXIT"]);
    const full = await exitReq(t, pos.id, { idempotencyKey: key() }); expect(full.statusCode, full.body).toBe(200); expect(full.json()).toMatchObject({ status: "FILLED", positionStatus: "CLOSED", remainingQuantity: "0" });
    const end = await posOf(p.decisionId); expect(end.status).toBe("CLOSED"); expect(Number(end.quantity)).toBe(0);
    const fills = await q<{ purpose: string; quantity: string; price: string; costs: string }>("select o.purpose, f.quantity, f.price, f.costs from paper_fills f join paper_orders o on o.id=f.order_id where o.decision_id=$1", [p.decisionId]);
    const avg = Number(end.avg_entry_price), gross = fills.filter((f) => f.purpose === "EXIT").reduce((a, f) => a + (Number(f.price) - avg) * Number(f.quantity), 0), costs = fills.reduce((a, f) => a + Number(f.costs), 0);
    expect(Number(end.realized_pnl)).toBeCloseTo(gross, 1); expect(Number(end.realized_costs)).toBeCloseTo(costs, 1); expect(fills.filter((f) => f.purpose === "EXIT").reduce((a, f) => a + Number(f.quantity), 0)).toBe(qty0); // exits sum to the entry
    await ingestOutcomes(db, p.userId, 50); expect((await q<{ n: number }>("select count(*)::int n from outcome_attributions where decision_id=$1 and finality='FINAL'", [p.decisionId]))[0]!.n).toBe(1);
    const facts = (await call("GET", `/portfolio?accountId=${p.accountId}`, t)).json().facts; expect(Number(facts.realizedPnl)).toBeCloseTo(Number(end.realized_pnl), 1); expect(facts.openPositions).toBe(0);
    const ev2 = (await call("GET", `/execution/positions/${pos.id}/events`, t)).json().events as Array<{ kind: string }>; expect(ev2.map((e) => e.kind)).toEqual(expect.arrayContaining(["PARTIAL_EXIT", "CLOSED"]));
  });
  it("a closed position cannot be exited again (new key 409); the same key replays the stored order and creates nothing", async () => {
    const { p, t, pos } = await open(); px.current = { price: 102, asOf: NOW.toISOString() }; const k = key();
    const a = await exitReq(t, pos.id, { idempotencyKey: k }); expect(a.statusCode).toBe(200);
    const again = await exitReq(t, pos.id, { idempotencyKey: k }); expect(again.statusCode, again.body).toBe(200); expect(again.json()).toMatchObject({ duplicate: true, orderId: a.json().orderId, positionStatus: "CLOSED" });
    const other = await exitReq(t, pos.id, { idempotencyKey: key() }); expect(other.statusCode).toBe(409); expect(other.json().reasons).toContain("position_closed");
    expect((await q<{ n: number }>("select count(*)::int n from paper_orders where decision_id=$1 and purpose='EXIT'", [p.decisionId]))[0]!.n).toBe(1);
  });
  it("invalid quantities are refused with no order: zero, negative, not a decimal, above the open quantity, not whole lots, an unknown field", async () => {
    const { p, t, pos } = await open(); px.current = { price: 102, asOf: NOW.toISOString() }; const over = String(Number(pos.quantity) + LOT);
    for (const [quantity, status] of [["0", 422], ["-5", 422], ["abc", 422], [over, 422], ["10", 422], ["12.5", 422]] as const) { const r = await exitReq(t, pos.id, { idempotencyKey: key(), quantity }); expect(r.statusCode, `${quantity} ${r.body}`).toBe(status); }
    expect((await exitReq(t, pos.id, { idempotencyKey: key(), quantity: 25 })).statusCode).toBe(422); // a number, not a decimal string
    expect((await exitReq(t, pos.id, { idempotencyKey: key(), price: "1" })).statusCode).toBe(422); expect((await exitReq(t, pos.id, { idempotencyKey: key(), side: "BUY" })).statusCode).toBe(422); expect((await exitReq(t, pos.id, { quantity: "25" })).statusCode).toBe(422);
    expect((await q<{ n: number }>("select count(*)::int n from paper_orders where decision_id=$1 and purpose='EXIT'", [p.decisionId]))[0]!.n).toBe(0); expect(Number((await posOf(p.decisionId)).quantity)).toBe(Number(pos.quantity));
  });
  it("with no fresh price (missing or stale) the exit is refused: no order, nothing invented", async () => {
    const { p, t, pos } = await open(); px.current = null; const a = await exitReq(t, pos.id, { idempotencyKey: key() }); expect(a.statusCode).toBe(409); expect(a.json()).toMatchObject({ error: "STALE_DATA" });
    px.current = { price: 102, asOf: new Date(NOW.getTime() - 3600_000).toISOString() }; const b = await exitReq(t, pos.id, { idempotencyKey: key() }); expect(b.statusCode).toBe(409); expect(b.json().reasons.join()).toMatch(/STALE/);
    expect((await q<{ n: number }>("select count(*)::int n from paper_orders where decision_id=$1 and purpose='EXIT'", [p.decisionId]))[0]!.n).toBe(0); expect((await posOf(p.decisionId)).status).toBe("OPEN");
  });
  it("six simultaneous exits with the SAME key create one order; six with DIFFERENT keys let one win and never oversell", async () => {
    const a = await open(); px.current = { price: 102, asOf: NOW.toISOString() }; const k = key();
    const same = await Promise.all(Array.from({ length: 6 }, () => exitReq(a.t, a.pos.id, { idempotencyKey: k, quantity: String(LOT) })));
    for (const r of same) expect([200, 409], r.body).toContain(r.statusCode); expect(same.some((r) => r.statusCode === 200)).toBe(true);
    expect((await q<{ n: number }>("select count(*)::int n from paper_orders where decision_id=$1 and purpose='EXIT'", [a.p.decisionId]))[0]!.n).toBe(1); expect(Number((await posOf(a.p.decisionId)).quantity)).toBe(Number(a.pos.quantity) - LOT);
    const b = await open(); const diff = await Promise.all(Array.from({ length: 6 }, () => exitReq(b.t, b.pos.id, { idempotencyKey: key() })));
    for (const r of diff) expect([200, 409], r.body).toContain(r.statusCode); expect(diff.filter((r) => r.statusCode === 200)).toHaveLength(1); // exactly one winner; the rest are clean conflicts, never a 500
    const after = await posOf(b.p.decisionId); expect(Number(after.quantity)).toBeGreaterThanOrEqual(0); // never negative
    const sold = (await q<{ s: string }>("select coalesce(sum(f.quantity),0) s from paper_fills f join paper_orders o on o.id=f.order_id where o.decision_id=$1 and o.purpose='EXIT'", [b.p.decisionId]))[0]!.s; expect(Number(sold)).toBeLessThanOrEqual(Number(b.pos.quantity)); expect(Number(sold) + Number(after.quantity)).toBe(Number(b.pos.quantity));
  });
});

describe("stop moves", () => {
  it("a stop can only be tightened, must be valid against the current price, and the same stop is a no-op; each change is a position event", async () => {
    const { p, t, pos } = await open(); expect(Number(pos.stop_loss)).toBe(98); px.current = { price: 103, asOf: NOW.toISOString() };
    const up = await call("POST", `/execution/positions/${pos.id}/stop`, t, { stopLoss: "100.5" }); expect(up.statusCode, up.body).toBe(200); expect(up.json()).toMatchObject({ changed: true }); expect(Number(up.json().previousStopLoss)).toBe(98); expect(Number((await posOf(p.decisionId)).stop_loss)).toBe(100.5);
    const same = await call("POST", `/execution/positions/${pos.id}/stop`, t, { stopLoss: "100.5" }); expect(same.statusCode).toBe(200); expect(same.json()).toMatchObject({ changed: false });
    const looser = await call("POST", `/execution/positions/${pos.id}/stop`, t, { stopLoss: "99" }); expect(looser.statusCode).toBe(422); expect(looser.json().reasons).toContain("a_stop_can_only_be_tightened");
    const above = await call("POST", `/execution/positions/${pos.id}/stop`, t, { stopLoss: "104" }); expect(above.statusCode).toBe(422); expect(above.json().reasons.join()).toMatch(/stop_loss_rule/); // a long position's stop above the market is not a protective stop
    for (const bad of ["abc", "-1", "0", 5]) expect((await call("POST", `/execution/positions/${pos.id}/stop`, t, { stopLoss: bad })).statusCode).toBe(422);
    expect(Number((await posOf(p.decisionId)).stop_loss)).toBe(100.5);
    const ev = (await q<{ payload: { reason: string; from: string; to: string } }>("select e.payload from paper_position_events e where e.position_id=$1 and e.kind='STOP_MOVED'", [pos.id])).map((r) => r.payload); expect(ev).toHaveLength(1); expect(ev[0]).toMatchObject({ reason: "MANUAL" });
  });
  it("with no fresh price a stop move is refused, and a closed position's stop cannot move", async () => {
    const { t, pos } = await open(); px.current = null; const a = await call("POST", `/execution/positions/${pos.id}/stop`, t, { stopLoss: "99" }); expect(a.statusCode).toBe(409); expect(a.json()).toMatchObject({ error: "STALE_DATA" });
    px.current = { price: 102, asOf: NOW.toISOString() }; await exitReq(t, pos.id, { idempotencyKey: key() }); const c = await call("POST", `/execution/positions/${pos.id}/stop`, t, { stopLoss: "101" }); expect(c.statusCode).toBe(409); expect(c.json().reasons).toContain("position_closed");
  });
});

describe("open entry orders", () => {
  it("an unfilled entry order can be cancelled (no position is created); cancelling again is a no-op; a filled order or an exit order cannot be cancelled", async () => {
    reset(); const p = await pipeline(), t = await sessionFor(p.userId); await call("POST", `/decisions/${p.decisionId}/approve`, t, { idempotencyKey: key() }); px.current = null;
    const r = await exec(t, p.decisionId); expect(r.json()).toMatchObject({ status: "ORDER_OPEN" }); const orderId = r.json().orderId as string;
    expect((await call("POST", `/execution/orders/${orderId}/cancel`, t, { reason: "no longer wanted" })).json()).toMatchObject({ status: "CANCELLED", changed: true, positionKept: false });
    expect((await call("POST", `/execution/orders/${orderId}/cancel`, t, { reason: "cancel again" })).json()).toMatchObject({ status: "CANCELLED", changed: false });
    expect((await q<{ status: string }>("select status from paper_orders where id=$1", [orderId]))[0]!.status).toBe("CANCELLED"); expect(await n("paper_positions", p.decisionId)).toBe(0);
    expect((await call("POST", `/execution/orders/${orderId}/cancel`, t, { reason: "x" })).statusCode).toBe(422); // reason too short
    const f = await open(); const entry = (await q<{ id: string }>("select id from paper_orders where decision_id=$1 and purpose='ENTRY'", [f.p.decisionId]))[0]!.id; const c = await call("POST", `/execution/orders/${entry}/cancel`, f.t, { reason: "too late to cancel" }); expect(c.statusCode).toBe(409); expect(c.json().reasons).toContain("order_is_filled");
    px.current = { price: 102, asOf: NOW.toISOString() }; const ex = await exitReq(f.t, f.pos.id, { idempotencyKey: key(), quantity: String(LOT) }); const exitId = ex.json().orderId as string; const ce = await call("POST", `/execution/orders/${exitId}/cancel`, f.t, { reason: "exits cannot be cancelled" }); expect(ce.statusCode).toBe(422); expect(ce.json().reasons).toContain("only_entry_orders_can_be_cancelled");
  });
});

describe("isolation and audit", () => {
  it("another user's valid session gets 404 on exit, stop and cancel; a forged token gets 401; nothing changes", async () => {
    const { p, t, pos } = await open(); const o = await pipeline(), to = await sessionFor(o.userId); px.current = { price: 102, asOf: NOW.toISOString() };
    expect((await exitReq(to, pos.id, { idempotencyKey: key() })).statusCode).toBe(404); expect((await call("POST", `/execution/positions/${pos.id}/stop`, to, { stopLoss: "99" })).statusCode).toBe(404);
    const entry = (await q<{ id: string }>("select id from paper_orders where decision_id=$1", [p.decisionId]))[0]!.id; expect((await call("POST", `/execution/orders/${entry}/cancel`, to, { reason: "not mine to cancel" })).statusCode).toBe(404);
    expect((await exitReq(newSessionToken(), pos.id, { idempotencyKey: key() })).statusCode).toBe(401); expect((await posOf(p.decisionId)).status).toBe("OPEN"); expect(Number((await posOf(p.decisionId)).quantity)).toBe(Number(pos.quantity)); void t;
  });
  it("exit fills and orders stay append-only evidence", async () => {
    const { t, pos, p } = await open(); px.current = { price: 102, asOf: NOW.toISOString() }; await exitReq(t, pos.id, { idempotencyKey: key(), quantity: String(LOT) });
    await expect((await owner()).query("update paper_fills set price = 1 where order_id in (select id from paper_orders where decision_id = $1)", [p.decisionId])).rejects.toThrow();
    await expect((await owner()).query("delete from paper_orders where decision_id = $1", [p.decisionId])).rejects.toThrow();
  });
});
