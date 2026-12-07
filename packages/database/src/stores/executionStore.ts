import { sql } from "drizzle-orm";
import type { Db } from "../client";
import { withUser } from "../withUser";
import { pageOf, tsOf, usOf, type KeysetCursor, type Page } from "./keyset";

/**
 * Persistence for paper execution and trade management (Stage 07). Orders, fills and positions are separate tables; the database guards (migration 0038) enforce the lifecycle, the decision link, the permitted size and
 * that a stop can only tighten. All amounts travel as decimal STRINGS: nothing here converts money to a binary float.
 */
type X = Pick<Db, "execute">;
const x = (tx: unknown): X => tx as X;
const row = (r: unknown): Record<string, unknown> => r as Record<string, unknown>;
const d = (v: unknown): Date => new Date(v as string);

export interface ExecutionRequestRow { id: string; decisionId: string; accountId: string; mode: string; state: string; idempotencyKey: string; checks: unknown; refusalReasons: unknown }
const reqOf = (r: Record<string, unknown>): ExecutionRequestRow => ({ id: r["id"] as string, decisionId: r["decision_id"] as string, accountId: r["account_id"] as string, mode: r["mode"] as string, state: r["state"] as string, idempotencyKey: r["idempotency_key"] as string, checks: r["checks"], refusalReasons: r["refusal_reasons"] });
/** Idempotent: the same key, or the same (decision, mode), returns the existing request and `created: false`. A retry can never create a second request. */
export async function createExecutionRequest(db: Pick<Db, "transaction">, userId: string, q: { accountId: string; decisionId: string; mode: string; idempotencyKey: string; state: "REQUESTED" | "REJECTED"; checks: unknown; refusalReasons: unknown }): Promise<{ request: ExecutionRequestRow; created: boolean }> {
  return withUser(db, userId, async (tx) => {
    const ins = await x(tx).execute(sql`insert into execution_requests (id, user_id, account_id, decision_id, mode, state, idempotency_key, checks, refusal_reasons) values (gen_random_uuid(), ${userId}::uuid, ${q.accountId}::uuid, ${q.decisionId}::uuid, ${q.mode}, ${q.state}, ${q.idempotencyKey}, ${JSON.stringify(q.checks)}::jsonb, ${JSON.stringify(q.refusalReasons)}::jsonb) on conflict do nothing returning *`);
    if (ins.rows[0]) return { request: reqOf(row(ins.rows[0])), created: true };
    const ex = await x(tx).execute(sql`select * from execution_requests where user_id = ${userId}::uuid and ((decision_id = ${q.decisionId}::uuid and mode = ${q.mode}) or idempotency_key = ${q.idempotencyKey}) limit 1`);
    if (!ex.rows[0]) throw new Error("the execution request vanished");
    return { request: reqOf(row(ex.rows[0])), created: false };
  });
}
export async function getExecutionRequest(db: Pick<Db, "transaction">, userId: string, decisionId: string, mode: string): Promise<ExecutionRequestRow | null> {
  return withUser(db, userId, async (tx) => { const r = await x(tx).execute(sql`select * from execution_requests where user_id = ${userId}::uuid and decision_id = ${decisionId}::uuid and mode = ${mode}`); return r.rows[0] ? reqOf(row(r.rows[0])) : null; });
}
export async function updateExecutionRequest(db: Pick<Db, "transaction">, userId: string, id: string, state: "ELIGIBLE" | "REJECTED" | "COMPLETED" | "FAILED", checks: unknown, refusalReasons: unknown): Promise<void> {
  await withUser(db, userId, async (tx) => { await x(tx).execute(sql`update execution_requests set state = ${state}, checks = ${JSON.stringify(checks)}::jsonb, refusal_reasons = ${JSON.stringify(refusalReasons)}::jsonb, updated_at = now() where id = ${id}::uuid`); });
}

export interface PaperOrderRow { id: string; decisionId: string; accountId: string; positionId: string | null; purpose: "ENTRY" | "EXIT"; exitReason: string | null; instrument: string; exchange: string; side: "BUY" | "SELL"; orderType: string; quantity: string; limitPrice: string | null; /** step 45 (0103): the trigger of a STOP / STOP_LIMIT entry; null for every other order (and on a database from before 0103) */ stopPrice: string | null; /** step 29 (OL-07): the level an EXIT was meant to achieve (0095); null for an entry or an older exit */ intendedPrice: string | null; filledQuantity: string; avgFillPrice: string | null; status: string; stateReason: string | null; createdAt: Date }
const ordOf = (r: Record<string, unknown>): PaperOrderRow => ({ id: r["id"] as string, decisionId: r["decision_id"] as string, accountId: r["account_id"] as string, positionId: (r["position_id"] ?? null) as string | null, purpose: r["purpose"] as "ENTRY" | "EXIT", exitReason: (r["exit_reason"] ?? null) as string | null, instrument: r["instrument"] as string, exchange: r["exchange"] as string, side: r["side"] as "BUY" | "SELL", orderType: r["order_type"] as string, quantity: String(r["quantity"]), limitPrice: r["limit_price"] === null || r["limit_price"] === undefined ? null : String(r["limit_price"]), stopPrice: r["stop_price"] === null || r["stop_price"] === undefined ? null : String(r["stop_price"]), intendedPrice: r["intended_price"] === null || r["intended_price"] === undefined ? null : String(r["intended_price"]), filledQuantity: String(r["filled_quantity"]), avgFillPrice: r["avg_fill_price"] === null || r["avg_fill_price"] === undefined ? null : String(r["avg_fill_price"]), status: r["status"] as string, stateReason: (r["state_reason"] ?? null) as string | null, createdAt: d(r["created_at"]) });
/** Idempotent on (user, key): a retry of the same order request returns the stored order. */
/** Thrown inside the order transaction (nothing is inserted) when an exclusive exit would exceed the open quantity or another exit is still pending. */
export class ExitCapacityError extends Error { constructor() { super("another exit order for this position is pending or the quantity exceeds what is open"); this.name = "ExitCapacityError"; } }
/**
 * Step 16 (deterministic test time): the EVENT time of an entry-side row. An injected clock (tests: a fixed 2031 clock; an exit is already stamped by it) stamps the row; with none (every production
 * caller: the API and the worker give the execution no clock), the database's own now() stamps it, exactly as before step 16. A trade's opening and closing are then on one clock in both.
 */
const eventTime = (at: Date | null | undefined) => sql`coalesce(${at ? at.toISOString() : null}::timestamptz, now())`;
export async function createPaperOrder(db: Pick<Db, "transaction">, userId: string, o: { accountId: string; decisionId: string; executionRequestId: string; positionId: string | null; purpose: "ENTRY" | "EXIT"; exitReason: string | null; instrument: string; exchange: string; side: "BUY" | "SELL"; orderType: "MARKET" | "LIMIT" | "STOP" | "STOP_LIMIT"; quantity: string; limitPrice: string | null; /** step 45 (0103), a STOP / STOP_LIMIT ENTRY only: the trigger price */ stopPrice?: string | null; /** step 29 (OL-07), EXIT only: the stop, the target, or the observed price the exit was raised on */ intendedPrice?: string | null; idempotencyKey: string; /** EXIT only: serialise per position and refuse (ExitCapacityError) when the quantity exceeds what the FILLS leave open after the exit orders already pending. Used by trader-initiated exits. */ exclusiveExit?: boolean; /** step 16: the injected clock's time, or null for the database clock */ createdAt?: Date | null }): Promise<{ order: PaperOrderRow; created: boolean }> {
  return withUser(db, userId, async (tx) => {
    // check-then-insert must be atomic: concurrent requests for one order key queue here, and the loser finds the winner's order instead of failing the quantity guard or the unique key
    await x(tx).execute(sql`select pg_advisory_xact_lock(hashtextextended(${"paper_order:" + userId + ":" + o.idempotencyKey}, 0))`);
    const ex = await x(tx).execute(sql`select * from paper_orders where user_id = ${userId}::uuid and idempotency_key = ${o.idempotencyKey}`);
    if (ex.rows[0]) return { order: ordOf(row(ex.rows[0])), created: false };
    if (o.exclusiveExit && o.purpose === "EXIT" && o.positionId) {
      // one exit at a time per position: the lock queues concurrent requests, and the capacity is computed from the FILLS (the source of truth) minus what pending exit orders still have to fill, so a fill that has not yet been synced into the position cannot be sold twice
      await x(tx).execute(sql`select pg_advisory_xact_lock(hashtextextended(${"paper_exit:" + o.positionId}, 0))`);
      const cap = await x(tx).execute(sql`select
        coalesce((select sum(f.quantity) from paper_fills f join paper_orders po on po.id = f.order_id where po.decision_id = ${o.decisionId}::uuid and po.user_id = ${userId}::uuid and po.purpose = 'ENTRY'), 0)
        - coalesce((select sum(f.quantity) from paper_fills f join paper_orders po on po.id = f.order_id where po.decision_id = ${o.decisionId}::uuid and po.user_id = ${userId}::uuid and po.purpose = 'EXIT'), 0)
        - coalesce((select sum(po.quantity - po.filled_quantity) from paper_orders po where po.decision_id = ${o.decisionId}::uuid and po.user_id = ${userId}::uuid and po.purpose = 'EXIT' and po.status in ('PROPOSED', 'SUBMITTED', 'ACCEPTED', 'PARTIALLY_FILLED')), 0) as available`);
      if (!(Number((cap.rows[0] as { available: string }).available) >= Number(o.quantity))) throw new ExitCapacityError();
    }
    // step 45 (0103): the stop_price column is named only when the order HAS a stop price, so every market, limit and exit order is written exactly as before (also on a database that has not received 0103 yet)
    const stop = o.stopPrice ?? null, stopCol = stop === null ? sql`` : sql`, stop_price`, stopVal = stop === null ? sql`` : sql`, ${stop}::numeric`;
    const r = await x(tx).execute(sql`insert into paper_orders (id, user_id, account_id, decision_id, execution_request_id, position_id, purpose, exit_reason, instrument, exchange, side, order_type, quantity, limit_price, intended_price, idempotency_key, created_at${stopCol}) values (gen_random_uuid(), ${userId}::uuid, ${o.accountId}::uuid, ${o.decisionId}::uuid, ${o.executionRequestId}::uuid, ${o.positionId}::uuid, ${o.purpose}, ${o.exitReason}, ${o.instrument}, ${o.exchange}, ${o.side}, ${o.orderType}, ${o.quantity}::numeric, ${o.limitPrice}::numeric, ${o.purpose === "EXIT" ? (o.intendedPrice ?? null) : null}::numeric, ${o.idempotencyKey}, ${eventTime(o.createdAt)}${stopVal}) returning *`);
    return { order: ordOf(row(r.rows[0])), created: true };
  });
}
/**
 * Compare-and-set order status step: moves the order to `to` ONLY if it is currently in one of the `from` states, and says whether THIS call did. A concurrent worker may already have advanced the order (for example filled it completely); that is not an error
 * for the late caller, the step is simply no longer needed, so it is a quiet no-op (false) instead of a refused FILLED -> ACCEPTED transition. The database's lifecycle guard is unchanged and still refuses every illegal transition.
 */
export async function advanceOrderStatus(db: Pick<Db, "transaction">, userId: string, id: string, from: string | readonly string[], to: "SUBMITTED" | "ACCEPTED" | "REJECTED" | "CANCELLED" | "EXPIRED", reason: string | null): Promise<boolean> {
  const froms = typeof from === "string" ? [from] : [...from];
  return withUser(db, userId, async (tx) => (await x(tx).execute(sql`update paper_orders set status = ${to}, state_reason = ${reason}, updated_at = now() where id = ${id}::uuid and user_id = ${userId}::uuid and status in (${sql.join(froms.map((f) => sql`${f}`), sql`, `)}) returning id`)).rows.length > 0);
}
export async function setOrderStatus(db: Pick<Db, "transaction">, userId: string, id: string, status: "SUBMITTED" | "ACCEPTED" | "REJECTED" | "CANCELLED" | "EXPIRED", reason: string | null): Promise<void> {
  await withUser(db, userId, async (tx) => { await x(tx).execute(sql`update paper_orders set status = ${status}, state_reason = ${reason}, updated_at = now() where id = ${id}::uuid`); });
}
/** The order a caller's idempotency key already created, if any (owner-scoped). Used to answer a retry with the stored order. */
export async function getPaperOrderByKey(db: Pick<Db, "transaction">, userId: string, key: string): Promise<PaperOrderRow | null> {
  return withUser(db, userId, async (tx) => { const r = await x(tx).execute(sql`select * from paper_orders where user_id = ${userId}::uuid and idempotency_key = ${key}`); return r.rows[0] ? ordOf(row(r.rows[0])) : null; });
}
export async function getPaperOrder(db: Pick<Db, "transaction">, userId: string, id: string): Promise<PaperOrderRow | null> {
  return withUser(db, userId, async (tx) => { const r = await x(tx).execute(sql`select * from paper_orders where user_id = ${userId}::uuid and id = ${id}::uuid`); return r.rows[0] ? ordOf(row(r.rows[0])) : null; });
}
export async function listPaperOrders(db: Pick<Db, "transaction">, userId: string, o: { decisionId?: string; statuses?: readonly string[]; limit: number }): Promise<PaperOrderRow[]> {
  return withUser(db, userId, async (tx) => {
    const dec = o.decisionId ? sql`and decision_id = ${o.decisionId}::uuid` : sql``, st = o.statuses?.length ? sql`and status in (${sql.join(o.statuses.map((s) => sql`${s}`), sql`, `)})` : sql``;
    const r = await x(tx).execute(sql`select * from paper_orders where user_id = ${userId}::uuid ${dec} ${st} order by created_at, id limit ${Math.min(Math.max(o.limit, 1), 500)}`); return r.rows.map((q) => ordOf(row(q)));
  });
}
/** R2-E keyset page of the orders list: oldest first (created_at, id) by default - the background cycles' order - or NEWEST first (created_at DESC, id DESC) for the trader's list (the API; R2-D03).
 * `after` is the previous page's cursor; a cursor is only meaningful in the direction that produced it. Both directions are served by paper_orders_user_created_idx (migration 0058; a backward scan for newest first). */
export async function pagePaperOrders(db: Pick<Db, "transaction">, userId: string, o: { decisionId?: string; statuses?: readonly string[]; limit: number; after?: KeysetCursor | null; newestFirst?: boolean }): Promise<Page<PaperOrderRow>> {
  const lim = Math.min(Math.max(o.limit, 1), 500);
  return withUser(db, userId, async (tx) => {
    const dec = o.decisionId ? sql`and decision_id = ${o.decisionId}::uuid` : sql``, st = o.statuses?.length ? sql`and status in (${sql.join(o.statuses.map((s) => sql`${s}`), sql`, `)})` : sql``;
    const aft = !o.after ? sql`` : o.newestFirst ? sql`and (created_at, id) < (${tsOf(o.after)}, ${o.after.id}::uuid)` : sql`and (created_at, id) > (${tsOf(o.after)}, ${o.after.id}::uuid)`;
    const ord = o.newestFirst ? sql`order by created_at desc, id desc` : sql`order by created_at, id`;
    const r = await x(tx).execute(sql`select *, ${usOf(sql`created_at`)} as cursor_us from paper_orders where user_id = ${userId}::uuid ${dec} ${st} ${aft} ${ord} limit ${lim + 1}`);
    return pageOf(r.rows as Array<Record<string, unknown>>, lim, ordOf);
  });
}
/** Appends a fill. The database applies it to the order (filled quantity, average price, status) and refuses it if it exceeds the remaining quantity or breaks a limit price. */
/**
 * Records one fill. Stage 07 (G-47): when `expectedFilledQuantity` is given, the fill is applied only if the order's filled quantity is STILL that value, checked under a per-order advisory lock in the same transaction as
 * the insert. Two concurrent fill attempts that read the same order state therefore apply ONE fill; the other returns null and re-reads. (The database also refuses over-fills and illegal order states on its own.)
 */
export async function insertPaperFill(db: Pick<Db, "transaction">, userId: string, f: { orderId: string; quantity: string; price: string; costs: string; priceSource: "FIXTURE" | "LIVE" | "HISTORICAL"; priceAsOf: Date; expectedFilledQuantity?: string; /** step 16 */ filledAt?: Date | null }): Promise<string | null> {
  return withUser(db, userId, async (tx) => {
    if (f.expectedFilledQuantity !== undefined) {
      await x(tx).execute(sql`select pg_advisory_xact_lock(hashtextextended(${"paper_fill:" + f.orderId}, 0))`);
      const cur = await x(tx).execute(sql`select (filled_quantity = ${f.expectedFilledQuantity}::numeric) as same from paper_orders where id = ${f.orderId}::uuid and user_id = ${userId}::uuid`);
      if (!cur.rows[0] || (cur.rows[0] as { same: boolean }).same !== true) return null;
    }
    const r = await x(tx).execute(sql`insert into paper_fills (id, user_id, order_id, quantity, price, costs, price_source, price_as_of, filled_at) values (gen_random_uuid(), ${userId}::uuid, ${f.orderId}::uuid, ${f.quantity}::numeric, ${f.price}::numeric, ${f.costs}::numeric, ${f.priceSource}, ${f.priceAsOf.toISOString()}::timestamptz, ${eventTime(f.filledAt)}) returning id`);
    return (r.rows[0] as { id: string }).id;
  });
}
export async function listPaperFills(db: Pick<Db, "transaction">, userId: string, orderId: string): Promise<Array<{ id: string; quantity: string; price: string; costs: string; priceSource: string; filledAt: Date }>> {
  return withUser(db, userId, async (tx) => (await x(tx).execute(sql`select * from paper_fills where user_id = ${userId}::uuid and order_id = ${orderId}::uuid order by filled_at, id`)).rows.map((q) => { const w = row(q); return { id: w["id"] as string, quantity: String(w["quantity"]), price: String(w["price"]), costs: String(w["costs"]), priceSource: w["price_source"] as string, filledAt: d(w["filled_at"]) }; }));
}

export interface PaperPositionRow { id: string; userId: string; accountId: string; decisionId: string; instrument: string; exchange: string; side: "BUY" | "SELL"; quantity: string; initialQuantity: string; avgEntryPrice: string; initialStop: string; stopLoss: string; targets: string[]; rules: Record<string, unknown>; realizedPnl: string; realizedCosts: string; status: "OPEN" | "CLOSED"; exitReason: string | null; openedAt: Date; closedAt: Date | null }
const posOf = (r: Record<string, unknown>): PaperPositionRow => ({ id: r["id"] as string, userId: r["user_id"] as string, accountId: r["account_id"] as string, decisionId: r["decision_id"] as string, instrument: r["instrument"] as string, exchange: r["exchange"] as string, side: r["side"] as "BUY" | "SELL", quantity: String(r["quantity"]), initialQuantity: String(r["initial_quantity"]), avgEntryPrice: String(r["avg_entry_price"]), initialStop: String(r["initial_stop"]), stopLoss: String(r["stop_loss"]), targets: ((r["targets"] ?? []) as unknown[]).map(String), rules: (r["rules"] ?? {}) as Record<string, unknown>, realizedPnl: String(r["realized_pnl"]), realizedCosts: String(r["realized_costs"]), status: r["status"] as "OPEN" | "CLOSED", exitReason: (r["exit_reason"] ?? null) as string | null, openedAt: d(r["opened_at"]), closedAt: r["closed_at"] ? d(r["closed_at"]) : null });
export async function createPaperPosition(db: Pick<Db, "transaction">, userId: string, p: { accountId: string; decisionId: string; instrument: string; exchange: string; side: "BUY" | "SELL"; quantity: string; initialQuantity: string; avgEntryPrice: string; stopLoss: string; targets: readonly string[]; rules: unknown; /** step 16 */ openedAt?: Date | null }): Promise<PaperPositionRow> {
  return withUser(db, userId, async (tx) => { const r = await x(tx).execute(sql`insert into paper_positions (id, user_id, account_id, decision_id, instrument, exchange, side, quantity, initial_quantity, avg_entry_price, initial_stop, stop_loss, targets, rules, opened_at) values (gen_random_uuid(), ${userId}::uuid, ${p.accountId}::uuid, ${p.decisionId}::uuid, ${p.instrument}, ${p.exchange}, ${p.side}, ${p.quantity}::numeric, ${p.initialQuantity}::numeric, ${p.avgEntryPrice}::numeric, ${p.stopLoss}::numeric, ${p.stopLoss}::numeric, ${JSON.stringify(p.targets)}::jsonb, ${JSON.stringify(p.rules)}::jsonb, ${eventTime(p.openedAt)}) returning *`); return posOf(row(r.rows[0])); });
}
/**
 * Conflict-safe position creation (G-47): one position per decision, enforced by the unique index. When another worker (or an earlier, interrupted run) already created it, the existing row is returned with `created: false`,
 * so the caller records the OPENED event exactly once instead of failing or duplicating.
 */
export async function createPaperPositionOnce(db: Pick<Db, "transaction">, userId: string, p: Parameters<typeof createPaperPosition>[2]): Promise<{ position: PaperPositionRow; created: boolean }> {
  return withUser(db, userId, async (tx) => {
    const ins = await x(tx).execute(sql`insert into paper_positions (id, user_id, account_id, decision_id, instrument, exchange, side, quantity, initial_quantity, avg_entry_price, initial_stop, stop_loss, targets, rules, opened_at) values (gen_random_uuid(), ${userId}::uuid, ${p.accountId}::uuid, ${p.decisionId}::uuid, ${p.instrument}, ${p.exchange}, ${p.side}, ${p.quantity}::numeric, ${p.initialQuantity}::numeric, ${p.avgEntryPrice}::numeric, ${p.stopLoss}::numeric, ${p.stopLoss}::numeric, ${JSON.stringify(p.targets)}::jsonb, ${JSON.stringify(p.rules)}::jsonb, ${eventTime(p.openedAt)}) on conflict (decision_id) do nothing returning *`);
    if (ins.rows[0]) return { position: posOf(row(ins.rows[0])), created: true };
    const cur = await x(tx).execute(sql`select * from paper_positions where user_id = ${userId}::uuid and decision_id = ${p.decisionId}::uuid`);
    return { position: posOf(row(cur.rows[0])), created: false };
  });
}
/**
 * Decisions whose committed ENTRY fills are not (yet) reflected in the position or the execution request: the footprint of a worker that died after a fill committed and before the position was written (G-47).
 * Found when (a) an entry order has fills and the decision has no position, (b) an OPEN position's quantity differs from the quantity its fills imply, (c) the entry order is FILLED and its request is still ELIGIBLE, or (d) the position is CLOSED and has no trade outcome (G-49).
 * Read-only; the caller repairs by re-deriving the position from the fills, which is idempotent.
 */
export async function listDecisionsNeedingPositionSync(db: Pick<Db, "transaction">, userId: string, limit: number): Promise<string[]> {
  return withUser(db, userId, async (tx) => {
    const r = await x(tx).execute(sql`select o.decision_id from paper_orders o
      where o.user_id = ${userId}::uuid and o.purpose = 'ENTRY' and o.filled_quantity > 0 and (
        not exists (select 1 from paper_positions p where p.user_id = o.user_id and p.decision_id = o.decision_id)
        or exists (select 1 from paper_positions p where p.user_id = o.user_id and p.decision_id = o.decision_id and p.status = 'OPEN' and p.quantity <>
             (select coalesce(sum(case when po.purpose = 'ENTRY' then f.quantity else -f.quantity end), 0) from paper_fills f join paper_orders po on po.id = f.order_id and po.user_id = f.user_id where po.user_id = o.user_id and po.decision_id = o.decision_id))
        or (o.status = 'FILLED' and exists (select 1 from execution_requests r where r.user_id = o.user_id and r.decision_id = o.decision_id and r.mode = 'PAPER' and r.state = 'ELIGIBLE'))
        or exists (select 1 from paper_positions p where p.user_id = o.user_id and p.decision_id = o.decision_id and p.status = 'CLOSED' and not exists (select 1 from trade_outcomes t where t.user_id = p.user_id and t.paper_position_id = p.id))
      ) group by o.decision_id order by min(o.created_at) limit ${limit}`);
    return r.rows.map((q) => String(row(q)["decision_id"]));
  });
}
export async function getPaperPosition(db: Pick<Db, "transaction">, userId: string, id: string): Promise<PaperPositionRow | null> {
  return withUser(db, userId, async (tx) => { const r = await x(tx).execute(sql`select * from paper_positions where user_id = ${userId}::uuid and id = ${id}::uuid`); return r.rows[0] ? posOf(row(r.rows[0])) : null; });
}
export async function getPositionForDecision(db: Pick<Db, "transaction">, userId: string, decisionId: string): Promise<PaperPositionRow | null> {
  return withUser(db, userId, async (tx) => { const r = await x(tx).execute(sql`select * from paper_positions where user_id = ${userId}::uuid and decision_id = ${decisionId}::uuid`); return r.rows[0] ? posOf(row(r.rows[0])) : null; });
}
export async function listPaperPositions(db: Pick<Db, "transaction">, userId: string, o: { status?: "OPEN" | "CLOSED"; limit: number }): Promise<PaperPositionRow[]> {
  return withUser(db, userId, async (tx) => { const st = o.status ? sql`and status = ${o.status}` : sql``; return (await x(tx).execute(sql`select * from paper_positions where user_id = ${userId}::uuid ${st} order by opened_at, id limit ${Math.min(Math.max(o.limit, 1), 500)}`)).rows.map((q) => posOf(row(q))); });
}
/** R2-E keyset page of the positions list: oldest first (opened_at, id) by default - the background cycles' order - or NEWEST first (opened_at DESC, id DESC) for the trader's list (the API; R2-D03).
 * Both directions are served by paper_positions_user_opened_idx (migration 0058; a backward scan for newest first). */
export async function pagePaperPositions(db: Pick<Db, "transaction">, userId: string, o: { status?: "OPEN" | "CLOSED"; decisionId?: string; limit: number; after?: KeysetCursor | null; newestFirst?: boolean }): Promise<Page<PaperPositionRow>> {
  const lim = Math.min(Math.max(o.limit, 1), 500);
  return withUser(db, userId, async (tx) => {
    const st = o.status ? sql`and status = ${o.status}` : sql``, dc = o.decisionId ? sql`and decision_id = ${o.decisionId}::uuid` : sql``;
    const aft = !o.after ? sql`` : o.newestFirst ? sql`and (opened_at, id) < (${tsOf(o.after)}, ${o.after.id}::uuid)` : sql`and (opened_at, id) > (${tsOf(o.after)}, ${o.after.id}::uuid)`;
    const ord = o.newestFirst ? sql`order by opened_at desc, id desc` : sql`order by opened_at, id`;
    const r = await x(tx).execute(sql`select *, ${usOf(sql`opened_at`)} as cursor_us from paper_positions where user_id = ${userId}::uuid ${st} ${dc} ${aft} ${ord} limit ${lim + 1}`);
    return pageOf(r.rows as Array<Record<string, unknown>>, lim, posOf);
  });
}
/** Every position of one user with the given status, in list order, read in bounded keyset pages (background cycles: never truncated, never one unbounded query). */
export async function* eachPaperPosition(db: Pick<Db, "transaction">, userId: string, o: { status?: "OPEN" | "CLOSED"; pageSize?: number }): AsyncGenerator<PaperPositionRow> {
  let after: KeysetCursor | null = null;
  do { const p: Page<PaperPositionRow> = await pagePaperPositions(db, userId, { ...(o.status ? { status: o.status } : {}), limit: o.pageSize ?? 200, after }); for (const r of p.rows) yield r; after = p.next; } while (after);
}
/** Every order of one user matching the filter, in list order, read in bounded keyset pages (background cycles). */
export async function* eachPaperOrder(db: Pick<Db, "transaction">, userId: string, o: { decisionId?: string; statuses?: readonly string[]; pageSize?: number }): AsyncGenerator<PaperOrderRow> {
  let after: KeysetCursor | null = null;
  do { const p: Page<PaperOrderRow> = await pagePaperOrders(db, userId, { ...(o.decisionId ? { decisionId: o.decisionId } : {}), ...(o.statuses ? { statuses: o.statuses } : {}), limit: o.pageSize ?? 200, after }); for (const r of p.rows) yield r; after = p.next; } while (after);
}
/** Entry fill applied to the position: new open quantity and weighted average (computed by the caller in decimals). */
export async function updatePositionEntry(db: Pick<Db, "transaction">, userId: string, id: string, quantity: string, avgEntryPrice: string): Promise<void> {
  await withUser(db, userId, async (tx) => { await x(tx).execute(sql`update paper_positions set quantity = ${quantity}::numeric, avg_entry_price = ${avgEntryPrice}::numeric, updated_at = now() where id = ${id}::uuid and status = 'OPEN'`); });
}
export async function updatePositionExit(db: Pick<Db, "transaction">, userId: string, id: string, p: { quantity: string; realizedPnl: string; realizedCosts: string; close: { reason: string; at: Date } | null }): Promise<void> {
  await withUser(db, userId, async (tx) => {
    if (p.close) await x(tx).execute(sql`update paper_positions set quantity = 0, realized_pnl = ${p.realizedPnl}::numeric, realized_costs = ${p.realizedCosts}::numeric, status = 'CLOSED', exit_reason = ${p.close.reason}, closed_at = ${p.close.at.toISOString()}::timestamptz, updated_at = now() where id = ${id}::uuid and status = 'OPEN'`);
    else await x(tx).execute(sql`update paper_positions set quantity = ${p.quantity}::numeric, realized_pnl = ${p.realizedPnl}::numeric, realized_costs = ${p.realizedCosts}::numeric, updated_at = now() where id = ${id}::uuid and status = 'OPEN'`);
  });
}
/**
 * Moves an OPEN position's entry quantity / average to the values its fills imply, and records the ENTRY_FILL event, in ONE transaction and only if the row actually changes. The UPDATE takes the row lock and is conditional on
 * the target state (`quantity` or `avg` differs), so when two workers repair the same fill at once the second waits, re-reads the committed row, matches nothing and records nothing: exactly one event per logical change.
 * Returns whether THIS call changed the position.
 */
export async function applyPositionEntrySync(db: Pick<Db, "transaction">, userId: string, id: string, p: { quantity: string; avgEntryPrice: string }): Promise<boolean> {
  return withUser(db, userId, async (tx) => {
    const r = await x(tx).execute(sql`update paper_positions set quantity = ${p.quantity}::numeric, avg_entry_price = ${p.avgEntryPrice}::numeric, updated_at = now() where id = ${id}::uuid and user_id = ${userId}::uuid and status = 'OPEN' and (quantity <> ${p.quantity}::numeric or avg_entry_price <> ${p.avgEntryPrice}::numeric) returning id`);
    if (r.rows.length === 0) return false;
    await x(tx).execute(sql`insert into paper_position_events (id, user_id, position_id, kind, payload) values (gen_random_uuid(), ${userId}::uuid, ${id}::uuid, 'ENTRY_FILL', ${JSON.stringify({ quantity: p.quantity, avgEntryPrice: p.avgEntryPrice })}::jsonb)`);
    return true;
  });
}
/**
 * The exit counterpart: applies the exit figures the fills imply (partial exit, or the close) and records PARTIAL_EXIT / CLOSED in the same transaction, only if the OPEN row changes. A racing second worker matches nothing and
 * records nothing. When it CLOSES the position, the trade outcome is written in the SAME transaction (a position can never be CLOSED without its outcome). Returns whether THIS call changed the position.
 */
export async function applyPositionExitSync(db: Pick<Db, "transaction">, userId: string, id: string, p: { quantity: string; realizedPnl: string; realizedCosts: string; close: { reason: string; at: Date } | null; eventPayload: unknown; outcome?: PaperOutcomeInput }): Promise<boolean> {
  return withUser(db, userId, async (tx) => {
    const r = p.close
      ? await x(tx).execute(sql`update paper_positions set quantity = 0, realized_pnl = ${p.realizedPnl}::numeric, realized_costs = ${p.realizedCosts}::numeric, status = 'CLOSED', exit_reason = ${p.close.reason}, closed_at = ${p.close.at.toISOString()}::timestamptz, updated_at = now() where id = ${id}::uuid and user_id = ${userId}::uuid and status = 'OPEN' returning id`)
      : await x(tx).execute(sql`update paper_positions set quantity = ${p.quantity}::numeric, realized_pnl = ${p.realizedPnl}::numeric, realized_costs = ${p.realizedCosts}::numeric, updated_at = now() where id = ${id}::uuid and user_id = ${userId}::uuid and status = 'OPEN' and (quantity <> ${p.quantity}::numeric or realized_pnl <> ${p.realizedPnl}::numeric or realized_costs <> ${p.realizedCosts}::numeric) returning id`);
    if (r.rows.length === 0) return false;
    await x(tx).execute(sql`insert into paper_position_events (id, user_id, position_id, kind, payload) values (gen_random_uuid(), ${userId}::uuid, ${id}::uuid, ${p.close ? "CLOSED" : "PARTIAL_EXIT"}, ${JSON.stringify(p.eventPayload)}::jsonb)`);
    if (p.close && p.outcome) await insertOutcome(tx, userId, p.outcome); // A1 (G-49): the close and its trade outcome commit together or not at all
    return true;
  });
}
/** Tightens the stop. The database refuses a looser one. */
export async function moveStopLoss(db: Pick<Db, "transaction">, userId: string, id: string, stopLoss: string): Promise<void> {
  await withUser(db, userId, async (tx) => { await x(tx).execute(sql`update paper_positions set stop_loss = ${stopLoss}::numeric, updated_at = now() where id = ${id}::uuid and status = 'OPEN'`); });
}
export async function addPositionEvent(db: Pick<Db, "transaction">, userId: string, positionId: string, kind: string, payload: unknown): Promise<void> {
  await withUser(db, userId, async (tx) => { await x(tx).execute(sql`insert into paper_position_events (id, user_id, position_id, kind, payload) values (gen_random_uuid(), ${userId}::uuid, ${positionId}::uuid, ${kind}, ${JSON.stringify(payload)}::jsonb)`); });
}
export async function listPositionEvents(db: Pick<Db, "transaction">, userId: string, positionId: string): Promise<Array<{ kind: string; payload: unknown; at: Date }>> {
  return withUser(db, userId, async (tx) => (await x(tx).execute(sql`select kind, payload, at from paper_position_events where user_id = ${userId}::uuid and position_id = ${positionId}::uuid order by at, id`)).rows.map((q) => { const w = row(q); return { kind: w["kind"] as string, payload: w["payload"], at: d(w["at"]) }; }));
}
export async function addMonitoringEvent(db: Pick<Db, "transaction">, userId: string, e: { accountId: string; decisionId: string | null; kind: string; payload: unknown }): Promise<void> {
  await withUser(db, userId, async (tx) => { await x(tx).execute(sql`insert into trade_monitoring_events (id, user_id, account_id, decision_id, mode, kind, payload) values (gen_random_uuid(), ${userId}::uuid, ${e.accountId}::uuid, ${e.decisionId}::uuid, 'PAPER', ${e.kind}, ${JSON.stringify(e.payload)}::jsonb)`); });
}
/** EX-06 (Phase 9 step 36): whether this decision already has a monitoring event of `kind` whose payload `note` is `note` (so an alert is recorded once). */
/** `activation` (EX-12, step 37): also match payload.activation, so a note is recorded once per emergency ACTIVATION rather than once ever. */
export async function hasMonitoringNote(db: Pick<Db, "transaction">, userId: string, decisionId: string, kind: string, note: string, activation?: string): Promise<boolean> {
  return withUser(db, userId, async (tx) => ((await x(tx).execute(sql`select 1 from trade_monitoring_events where user_id = ${userId}::uuid and decision_id = ${decisionId}::uuid and kind = ${kind} and payload ->> 'note' = ${note} ${activation === undefined ? sql`` : sql`and payload ->> 'activation' = ${activation}`} limit 1`)).rows.length > 0));
}
export interface PaperOutcomeInput { accountId: string; decisionId: string; positionId: string; instrument: string; side: "BUY" | "SELL"; quantity: string; entryPrice: string; exitPrice: string; pnl: string; rMultiple: string | null; exitReason: string; openedAt: Date; closedAt: Date }
/** The ONE statement that writes a paper trade outcome. `trade_outcomes_paper_position_unique` makes a position's outcome exactly-once whoever writes it and however they race: the loser inserts nothing. Returns whether THIS call wrote it. */
async function insertOutcome(tx: unknown, userId: string, o: PaperOutcomeInput): Promise<boolean> {
  const r = await x(tx).execute(sql`insert into trade_outcomes (id, user_id, account_id, decision_id, mode, paper_position_id, instrument, side, quantity, entry_price, exit_price, pnl, r_multiple, exit_reason, opened_at, closed_at) values (gen_random_uuid(), ${userId}::uuid, ${o.accountId}::uuid, ${o.decisionId}::uuid, 'PAPER', ${o.positionId}::uuid, ${o.instrument}, ${o.side}, ${o.quantity}::numeric, ${o.entryPrice}::numeric, ${o.exitPrice}::numeric, ${o.pnl}::numeric, ${o.rMultiple}::numeric, ${o.exitReason}, ${o.openedAt.toISOString()}::timestamptz, ${o.closedAt.toISOString()}::timestamptz) on conflict (paper_position_id) where paper_position_id is not null do nothing returning id`);
  return r.rows.length > 0;
}
export async function recordPaperOutcome(db: Pick<Db, "transaction">, userId: string, o: PaperOutcomeInput): Promise<boolean> {
  return withUser(db, userId, (tx) => insertOutcome(tx, userId, o));
}
/** Fills grouped by purpose for a position's decision: the figures reconciliation compares with the position. */
export async function fillTotalsForDecision(db: Pick<Db, "transaction">, userId: string, decisionId: string): Promise<{ entryQty: string; entryValue: string; exitQty: string; exitValue: string; costs: string }> {
  return withUser(db, userId, async (tx) => {
    const r = await x(tx).execute(sql`select coalesce(sum(case when o.purpose = 'ENTRY' then f.quantity end), 0) eq, coalesce(sum(case when o.purpose = 'ENTRY' then f.quantity * f.price end), 0) ev, coalesce(sum(case when o.purpose = 'EXIT' then f.quantity end), 0) xq, coalesce(sum(case when o.purpose = 'EXIT' then f.quantity * f.price end), 0) xv, coalesce(sum(f.costs), 0) c
      from paper_fills f join paper_orders o on o.id = f.order_id and o.user_id = f.user_id where o.user_id = ${userId}::uuid and o.decision_id = ${decisionId}::uuid`);
    const w = row(r.rows[0]); return { entryQty: String(w["eq"]), entryValue: String(w["ev"]), exitQty: String(w["xq"]), exitValue: String(w["xv"]), costs: String(w["c"]) };
  });
}

/** The PAPER portfolio of one account, derived from the paper tables only (open positions at their average entry and CURRENT stop; net realised result of positions closed since `since`). Paper figures never include real broker state. */
/** B-13 (Phase 5 step 6): the realised results of an account's closed PAPER trades since a moment, oldest first (the equity curve's steps). Bounded; the same `pnl` the daily-loss limit sums. */
export async function paperClosedResultsSince(db: Pick<Db, "transaction">, userId: string, accountId: string, since: Date, limit = 5000): Promise<Array<{ closedAt: Date; pnl: string }>> {
  return withUser(db, userId, async (tx) => (await x(tx).execute(sql`select closed_at, pnl from trade_outcomes where user_id = ${userId}::uuid and account_id = ${accountId}::uuid and mode = 'PAPER' and closed_at >= ${since.toISOString()}::timestamptz order by closed_at, id limit ${Math.min(Math.max(limit, 1), 20000)}`)).rows
    .map((q) => { const w = row(q); return { closedAt: new Date(w["closed_at"] as string | Date), pnl: String(w["pnl"]) }; }));
}
export async function paperPortfolioFacts(db: Pick<Db, "transaction">, userId: string, accountId: string, since: Date): Promise<{ open: Array<{ instrument: string; side: "BUY" | "SELL"; quantity: string; avgEntryPrice: string; stopLoss: string }>; realizedNetSince: string }> {
  return withUser(db, userId, async (tx) => {
    const o = await x(tx).execute(sql`select instrument, side, quantity, avg_entry_price, stop_loss from paper_positions where user_id = ${userId}::uuid and account_id = ${accountId}::uuid and status = 'OPEN'`);
    const r = await x(tx).execute(sql`select coalesce(sum(pnl), 0) as p from trade_outcomes where user_id = ${userId}::uuid and account_id = ${accountId}::uuid and mode = 'PAPER' and closed_at >= ${since.toISOString()}::timestamptz`);
    return { open: o.rows.map((q) => { const w = row(q); return { instrument: w["instrument"] as string, side: w["side"] as "BUY" | "SELL", quantity: String(w["quantity"]), avgEntryPrice: String(w["avg_entry_price"]), stopLoss: String(w["stop_loss"]) }; }), realizedNetSince: String(row(r.rows[0])["p"]) };
  });
}
