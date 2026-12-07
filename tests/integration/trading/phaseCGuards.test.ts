/**
 * Phase C (2 Dec 2026) trading and risk guards on REAL PostgreSQL, through the real decision, approval, paper execution, fill and monitor code. Synthetic fixtures only (tradingPipeline: FIXTURE
 * prices from memory, test instrument specifications, Monday 10:30 IST in 2031). Price providers answer ONLY for the instrument of the case under test, so no case touches another case's orders.
 *  - TR-09 / RK-21: a ranged plan (BUY 100 to 102, stop 98) is sized at the worst permitted entry 102;
 *  - TR-08: a MARKET entry observed beyond the plan is refused (no request, no order) and one in range fills end to end;
 *  - TR-11: a STOP entry without a limit is refused (owner decision 2 Dec 2026); a STOP_LIMIT entry is placed, rests, is triggered and fills end to end (migration 0103's trigger guard on the real fill);
 *  - TR-13: the kill switch holds a resting LIMIT entry;
 *  - TR-16: a stop exit that found no price survives the 30-minute time-to-live and fills when a price returns; an exit key held by an EXPIRED order is raised again;
 *  - TR-17: a stop exit raised while a manual exit is pending waits; exit fills never exceed entry fills;
 *  - RK-14: an administrator's ceiling set AFTER the decision applies at once (the approval's revalidation refuses the larger size).
 */
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { createPaperOrder, getCandidate, getExecutionRequest, getPaperPosition, listPaperOrders, setOrderStatus, type CandidateInsert } from "../../../packages/database/src/index";
import { ApprovalError, approveDecision } from "../../../packages/decision/src/index";
import { advanceOpenOrders, monitorPositions, requestPaperExecution, type AlertEvent, type ExecutionDeps, type PriceObservation, type PriceProvider } from "../../../packages/execution/src/index";
import { computeEvaluation } from "../../../packages/planning/src/index";
import { configureRuntimeState, inMemoryStateSource } from "../../../packages/runtime-state/src/index";
import { closeClients, db, evalDeps, execDeps, getDecision, getPositionForDecision, NOW, ownerShared, pipeline, type Pipe } from "../support/tradingPipeline";

afterAll(async () => { configureRuntimeState({ source: inMemoryStateSource(), ttlMs: 0, failureTtlMs: 0 }); await closeClients(); });

const RANGE: Partial<CandidateInsert> = { entryKind: "range", entryLow: 100, entryHigh: 102, stopLoss: 98, targets: [110, 115, 120], invalidation: { price: 98, breachWhen: "BELOW", condition: "x" } };
const q = async <T,>(sql: string, args: unknown[] = []): Promise<T[]> => ((await (await ownerShared()).query(sql, args)).rows as T[]);
const minutes = (m: number): Date => new Date(NOW.getTime() + m * 60_000);
/** One price per case: `quote.current` for THIS instrument only, observed at `quote.asOf` (default: the clock). */
function caseDeps(p: Pipe, clock: { at: Date }, quote: { current: number | null; asOf?: Date }, o: { alerts?: AlertEvent[]; onPrice?: () => number | null } = {}): ExecutionDeps {
  const prices: PriceProvider = { name: "memory-fixture", dataSource: "FIXTURE", price: async (x): Promise<PriceObservation | null> => { if (x.symbol !== p.u) return null; const v = o.onPrice ? o.onPrice() : quote.current; return v === null ? null : { price: v, asOf: (quote.asOf ?? clock.at).toISOString() }; } };
  const base = execDeps();
  return { ...base, eval: { ...evalDeps(), now: () => clock.at }, prices, ...(o.alerts ? { alert: (a: AlertEvent) => { o.alerts!.push(a); } } : {}) };
}
const approve = (p: Pipe) => approveDecision(evalDeps(), { userId: p.userId, decisionId: p.decisionId, idempotencyKey: `approve-${p.decisionId}` });
const execute = (deps: ExecutionDeps, p: Pipe, o: { limitPrice?: string; stopPrice?: string } = {}) => requestPaperExecution(deps, { userId: p.userId, decisionId: p.decisionId, mode: "PAPER", idempotencyKey: `exec-${randomUUID()}`, ...o });
const fills = async (p: Pipe) => q<{ orderId: string; quantity: string; price: string }>("select f.order_id as \"orderId\", f.quantity::text as quantity, f.price::text as price from paper_fills f join paper_orders o on o.id = f.order_id where o.decision_id = $1 order by f.filled_at, f.id", [p.decisionId]);

describe("TR-09 / RK-21 and TR-08 on PostgreSQL: worst-entry sizing and the bounded MARKET entry", () => {
  it("BUY 100 to 102, stop 98: sized at 102; a market entry observed at 102.5 is refused with nothing created; at 101 it fills at 101.0505", async () => {
    const p = await pipeline(undefined, { draft: RANGE });
    const d0 = (await getDecision(db, p.userId, p.decisionId))!;
    expect(d0.outcome).toBe("QUALIFIED");
    const sized = (await q<{ entry: string; max: string; qty: number }>("select result->'sizing'->>'entry' as entry, result->'sizing'->>'maxLossAtStop' as max, (result->'sizing'->>'quantity')::int as qty from risk_assessments where id = $1", [d0.riskAssessmentId]))[0]!;
    expect(sized.entry).toBe("102"); // not the midpoint 101
    expect(Number(sized.max)).toBeLessThanOrEqual(10_000); // 1 % of 1,000,000
    // the loss at the stop of the permitted quantity for a fill at the WORST permitted entry: (102 x 1.0005 - 98 x 0.9995) = 102.051 - 97.951 = 4.1 per unit, costs on top: within the stated maximum
    expect(d0.permittedSize!.quantity).toBe(sized.qty); expect(sized.qty * 4.1).toBeLessThanOrEqual(Number(sized.max));
    await approve(p);
    const clock = { at: NOW }, quote = { current: 102.5 as number | null }, deps = caseDeps(p, clock, quote);
    const r = await execute(deps, p);
    expect(r.status).toBe("REFUSED");
    expect((r as { reasons: string[] }).reasons).toEqual(["market_price_within_plan: market_price_beyond_planned_entry: the price 102.5 is outside the approved plan (entry 100 to 102, stop 98); the plan never chases"]);
    expect(await listPaperOrders(db, p.userId, { decisionId: p.decisionId, limit: 5 })).toEqual([]); expect(await getExecutionRequest(db, p.userId, p.decisionId, "PAPER")).toBeNull();
    expect((await getDecision(db, p.userId, p.decisionId))!).toMatchObject({ workflowState: "APPROVED", invalidated: null }); // a price refusal invalidates nothing
    quote.current = 97.5; expect((await execute(deps, p)) as { reasons: string[] }).toMatchObject({ status: "REFUSED", reasons: [expect.stringMatching(/^market_price_within_plan: market_price_at_or_beyond_stop/)] });
    quote.current = 101;
    expect(await execute(deps, p)).toMatchObject({ status: "FILLED" });
    expect((await fills(p)).map((f) => Number(f.price))).toEqual([101.0505]); // 101 x 1.0005
    expect(await getPositionForDecision(db, p.userId, p.decisionId)).toMatchObject({ status: "OPEN", avgEntryPrice: "101.05050000" });
  }, 240_000);
});

describe("TR-11: a stop entry end to end on PostgreSQL (owner decision 2 Dec 2026: a STOP without a limit is refused; STOP_LIMIT stays available)", () => {
  it("a trigger 101 without a limit is refused with nothing created; STOP_LIMIT 101 / 102 rests, a gap to 104 (104.052 > 102) does not fill it, and 101.2 observed after it fills at 101.2 x 1.0005 = 101.2506", async () => {
    const p = await pipeline(undefined, { draft: RANGE }); await approve(p);
    const clock = { at: NOW }, quote = { current: 100.5 as number | null }, deps = caseDeps(p, clock, quote);
    expect(await execute(deps, p, { stopPrice: "101" })).toMatchObject({ status: "REFUSED", reasons: ["stop_entry_within_plan: stop_entry_needs_limit"] });
    expect(await listPaperOrders(db, p.userId, { decisionId: p.decisionId, limit: 5 })).toEqual([]); expect(await getExecutionRequest(db, p.userId, p.decisionId, "PAPER")).toBeNull();
    expect((await getDecision(db, p.userId, p.decisionId))!).toMatchObject({ workflowState: "APPROVED", invalidated: null }); // the refusal invalidates nothing
    expect(await execute(deps, p, { stopPrice: "101", limitPrice: "102" })).toMatchObject({ status: "ORDER_OPEN", reason: "price has not reached the stop trigger" });
    const [o0] = await listPaperOrders(db, p.userId, { decisionId: p.decisionId, limit: 5 });
    expect(o0).toMatchObject({ orderType: "STOP_LIMIT", stopPrice: "101", limitPrice: "102", status: "ACCEPTED" });
    clock.at = minutes(1); quote.current = 100.9;
    await advanceOpenOrders(deps); expect(await fills(p)).toEqual([]);
    clock.at = minutes(2); quote.current = 104; // through the trigger, beyond the limit: rests
    await advanceOpenOrders(deps); expect(await fills(p)).toEqual([]);
    clock.at = minutes(3); quote.current = 101.2;
    await advanceOpenOrders(deps);
    expect((await fills(p)).map((f) => [Number(f.quantity), Number(f.price)])).toEqual([[Number(o0!.quantity), 101.2506]]);
    expect(await getPositionForDecision(db, p.userId, p.decisionId)).toMatchObject({ status: "OPEN", avgEntryPrice: "101.25060000" });
    expect((await getExecutionRequest(db, p.userId, p.decisionId, "PAPER"))?.state).toBe("COMPLETED");
  }, 240_000);
});

describe("TR-13: the kill switch holds a resting LIMIT entry on PostgreSQL", () => {
  it("a LIMIT 100.5 entry does not fill at 100.2 while the kill switch is on; released, it fills at 100.2 x 1.0005 = 100.2501", async () => {
    const p = await pipeline(undefined, { draft: RANGE }); await approve(p);
    const clock = { at: NOW }, quote = { current: 101 as number | null }, deps = caseDeps(p, clock, quote);
    expect(await execute(deps, p, { limitPrice: "100.5" })).toMatchObject({ status: "ORDER_OPEN", reason: "price has not reached the limit" });
    const st = inMemoryStateSource(); configureRuntimeState({ source: st, ttlMs: 0, failureTtlMs: 0 }); st.set({ KILL_SWITCH_ACTIVE: true });
    try {
      clock.at = minutes(1); quote.current = 100.2; await advanceOpenOrders(deps);
      expect(await fills(p)).toEqual([]); expect((await listPaperOrders(db, p.userId, { decisionId: p.decisionId, limit: 5 }))[0]?.status).toBe("ACCEPTED");
      st.set({ KILL_SWITCH_ACTIVE: false }); clock.at = minutes(2); await advanceOpenOrders(deps);
      expect((await fills(p)).map((f) => Number(f.price))).toEqual([100.2501]);
    } finally { configureRuntimeState({ source: inMemoryStateSource(), ttlMs: 0, failureTtlMs: 0 }); }
  }, 240_000);
});

/** A filled market entry at 100 (default plan: entry 100, stop 98), with this case's own price source. */
async function openAt100(): Promise<{ p: Pipe; clock: { at: Date }; quote: { current: number | null; asOf?: Date }; qty: number; positionId: string }> {
  const p = await pipeline(); await approve(p);
  const clock = { at: NOW }, quote: { current: number | null; asOf?: Date } = { current: 100 };
  expect(await execute(caseDeps(p, clock, quote), p)).toMatchObject({ status: "FILLED" });
  const pos = (await getPositionForDecision(db, p.userId, p.decisionId))!;
  return { p, clock, quote, qty: Number(pos.quantity), positionId: pos.id };
}

describe("TR-16: an exit is never lost to the order time-to-live", () => {
  it("a stop exit whose own fill found no price rests past 30 minutes (and 3 hours), then fills when a price returns and closes the position", async () => {
    const { p, clock, quote, qty, positionId } = await openAt100();
    let calls = 0; // the monitor observes 97 (through the stop 98); the feed then lapses before the exit's own fill attempt
    const lapse = caseDeps(p, clock, quote, { onPrice: () => (++calls === 1 ? 97 : null) });
    clock.at = minutes(1);
    expect(await monitorPositions(lapse, { users: [p.userId] })).toMatchObject({ exits: 1, closed: 0 });
    const exit = (await listPaperOrders(db, p.userId, { decisionId: p.decisionId, limit: 10 })).find((o) => o.purpose === "EXIT")!;
    expect(exit).toMatchObject({ exitReason: "STOP_HIT", status: "ACCEPTED", filledQuantity: "0" });
    const dead = caseDeps(p, clock, { current: null });
    const exitStatus = async () => (await listPaperOrders(db, p.userId, { decisionId: p.decisionId, limit: 10 })).find((o) => o.id === exit.id)?.status; // (the pass also sees other cases' orders: only this exit is asserted)
    clock.at = minutes(32); await advanceOpenOrders(dead); expect(await exitStatus()).toBe("ACCEPTED");
    clock.at = minutes(200); await advanceOpenOrders(dead);
    expect((await listPaperOrders(db, p.userId, { decisionId: p.decisionId, limit: 10 })).find((o) => o.id === exit.id)?.status).toBe("ACCEPTED");
    clock.at = minutes(201); quote.current = 97.5;
    await advanceOpenOrders(caseDeps(p, clock, quote));
    const f = (await fills(p)).filter((x) => x.orderId === exit.id);
    expect(f.map((x) => [Number(x.quantity), Number(x.price)])).toEqual([[qty, 97.45125]]); // 97.5 x 0.9995
    expect(await getPaperPosition(db, p.userId, positionId)).toMatchObject({ status: "CLOSED", quantity: "0" });
  }, 240_000);

  it("an exit key already held by an EXPIRED order (the state an exit was left in before Phase C) is raised again under a fresh attempt key and fills", async () => {
    const { p, clock, quote, qty, positionId } = await openAt100();
    const rq = (await getExecutionRequest(db, p.userId, p.decisionId, "PAPER"))!, cand = (await getCandidate(db, (await getDecision(db, p.userId, p.decisionId))!.candidateId))!;
    const key = `exit:${positionId}:STOP_HIT:all:${qty.toFixed(8)}`;
    const { order: stale } = await createPaperOrder(db, p.userId, { createdAt: NOW, accountId: p.accountId, decisionId: p.decisionId, executionRequestId: rq.id, positionId, purpose: "EXIT", exitReason: "STOP_HIT", instrument: cand.underlying, exchange: cand.exchange, side: "SELL", orderType: "MARKET", quantity: String(qty), limitPrice: null, idempotencyKey: key });
    await setOrderStatus(db, p.userId, stale.id, "SUBMITTED", "t"); await setOrderStatus(db, p.userId, stale.id, "ACCEPTED", "t"); await setOrderStatus(db, p.userId, stale.id, "EXPIRED", "order time-to-live passed");
    clock.at = minutes(40); quote.current = 97;
    expect(await monitorPositions(caseDeps(p, clock, quote), { users: [p.userId] })).toMatchObject({ exits: 1, closed: 1 });
    const exits = await q<{ id: string; key: string; status: string }>("select id, idempotency_key as key, status from paper_orders where decision_id = $1 and purpose = 'EXIT' order by created_at, idempotency_key", [p.decisionId]);
    expect(exits.map((o) => [o.key, o.status])).toEqual([[key, "EXPIRED"], [`${key}:retry-1`, "FILLED"]]);
    expect((await fills(p)).filter((x) => x.orderId === exits[1]!.id).map((x) => [Number(x.quantity), Number(x.price)])).toEqual([[qty, 96.9515]]); // 97 x 0.9995
    expect(await getPaperPosition(db, p.userId, positionId)).toMatchObject({ status: "CLOSED" });
  }, 240_000);
});

describe("TR-17: a monitor exit passes the same exclusive capacity check as a manual exit", () => {
  it("with a manual exit of the whole position pending, the stop exit waits (alerted); exit fills never exceed entry fills", async () => {
    const { p, clock, quote, qty, positionId } = await openAt100();
    const rq = (await getExecutionRequest(db, p.userId, p.decisionId, "PAPER"))!, cand = (await getCandidate(db, (await getDecision(db, p.userId, p.decisionId))!.candidateId))!;
    const { order: manual } = await createPaperOrder(db, p.userId, { createdAt: NOW, accountId: p.accountId, decisionId: p.decisionId, executionRequestId: rq.id, positionId, purpose: "EXIT", exitReason: "MANUAL_EXIT", instrument: cand.underlying, exchange: cand.exchange, side: "SELL", orderType: "MARKET", quantity: String(qty), limitPrice: null, idempotencyKey: `manual-exit:${positionId}:k1`, exclusiveExit: true });
    await setOrderStatus(db, p.userId, manual.id, "SUBMITTED", "t"); await setOrderStatus(db, p.userId, manual.id, "ACCEPTED", "t"); // pending, unfilled
    const alerts: AlertEvent[] = [];
    clock.at = minutes(1); quote.current = 97;
    expect(await monitorPositions(caseDeps(p, clock, quote, { alerts }), { users: [p.userId] })).toMatchObject({ exits: 0 });
    expect(alerts.map((a) => a.kind)).toContain("EXIT_WAITING_FOR_PENDING_EXIT");
    expect((await listPaperOrders(db, p.userId, { decisionId: p.decisionId, limit: 10 })).filter((o) => o.purpose === "EXIT").map((o) => o.id)).toEqual([manual.id]); // no second exit order
    await advanceOpenOrders(caseDeps(p, clock, quote)); // the pending exit fills first
    clock.at = minutes(2); await monitorPositions(caseDeps(p, clock, quote), { users: [p.userId] }); // nothing left to exit
    const tot = await q<{ entry: string; exit: string }>("select coalesce(sum(f.quantity) filter (where o.purpose = 'ENTRY'), 0)::text as entry, coalesce(sum(f.quantity) filter (where o.purpose = 'EXIT'), 0)::text as exit from paper_fills f join paper_orders o on o.id = f.order_id where o.decision_id = $1", [p.decisionId]);
    expect(Number(tot[0]!.exit)).toBe(qty); expect(Number(tot[0]!.entry)).toBe(qty);
    expect(await getPaperPosition(db, p.userId, positionId)).toMatchObject({ status: "CLOSED", quantity: "0" });
  }, 240_000);
});

describe("RK-14: the administrator's ceilings apply at evaluation", () => {
  it("a 1-lot ceiling set after the decision: the next evaluation sizes 1 lot, and the approval's revalidation refuses the larger approved size", async () => {
    const p = await pipeline(), d0 = (await getDecision(db, p.userId, p.decisionId))!;
    expect(d0.outcome).toBe("QUALIFIED"); expect(d0.permittedSize!.lots).toBeGreaterThan(1);
    const a = await ownerShared(), adminId = randomUUID();
    await a.query("begin"); await a.query("select set_config('twins.privilege_door', 'open', true)");
    await a.query("insert into users (id, email, password_hash, display_name, role, is_active) values ($1, $2, 'x', 'Admin', 'ADMIN', true)", [adminId, `phc-admin-${adminId}@example.invalid`]); await a.query("commit");
    await a.query("insert into trader_policies (user_id, version, signals_enabled, allowed_sources, allowed_underlyings, max_risk_pct, max_daily_loss, max_lots, paper_allowed, note, created_by) values ($1, 1, true, null, null, null, null, 1, true, 'phase C ceiling', $2)", [p.userId, adminId]);
    const cand = (await getCandidate(db, d0.candidateId))!;
    const ev = await computeEvaluation(evalDeps(), { userId: p.userId, accountId: p.accountId, candidate: cand });
    expect(ev.status).toBe("COMPUTED");
    const c = (ev as Extract<typeof ev, { status: "COMPUTED" }>).computed;
    expect(c.pol.maxLots).toBe(1); expect(c.sizing).toMatchObject({ status: "SIZED", lots: 1 }); expect(c.risk.evidence.some((e) => e.startsWith("trader_ceilings:v1:clamped=maxLots"))).toBe(true);
    await expect(approve(p)).rejects.toBeInstanceOf(ApprovalError);
    await expect(approve(p)).rejects.toMatchObject({ code: expect.stringMatching(/REVALIDATION_FAILED|NOT_PENDING/) });
  }, 240_000);
});
