import { createHash } from "node:crypto";
import { BrokerOutcomeUnknown, BrokerRejection, type BrokerExecutionAdapter, type BrokerFunds, type BrokerInstrument, type BrokerOrder, type BrokerPlaceRequest, type BrokerQuote, type LiveContract, type LiveOrderType, type LiveProduct, type LiveSide } from "./adapter";
import { TERMINAL_LIVE_STATES, type LiveOrderLedger, type LiveOrderRecord } from "./ledger";

/**
 * LIVE EXECUTION ENGINE (master directive 19 November 2026, section 5I). IMPLEMENTED, PROVED WITH A MOCK BROKER ONLY, AND DISABLED FOR EVERY REAL BROKER.
 *
 * What it does, in order, for one approved decision:
 *   1. PREVIEW: reads the broker's instrument terms, a fresh quote, the account's funds and the broker's margin for the exact order, and checks them (lot multiple,
 *      freeze quantity, tick grid, quote age and two-sidedness, limit price near the touch, funds above margin, order type allowed). Every check is reported.
 *   2. CONFIRM: the person confirms THOSE terms. Submission needs the hash of the terms they saw; any change of terms is a different hash and is refused.
 *   3. SUBMIT: the gate (a real broker is refused, always), the kill switch and trading state (`assertOrderAllowed`), a server-side revalidation of the decision and
 *      its approval, and the preview checks again at that moment. The ledger records the request BEFORE the broker is called, keyed so a retry finds it.
 *   4. TRACK: acknowledgements, rejections, partial and full fills, cancels and modifications become ledger events. A lost answer is UNKNOWN, never assumed:
 *      reconciliation against the broker's order book settles it, and no retry of that order is allowed until it does.
 *   5. RECONCILE: compares every open ledger order with the broker's book; reports orders on the broker that TWINS did not place (orphans) as CRITICAL.
 *   6. KILL SWITCH: `cancelAll` cancels every open order. Cancelling is never blocked by the kill switch, because it reduces risk; placing and modifying are.
 * Nothing here decides to trade, sizes a position or changes a risk limit. AI output is not an input.
 */
export interface LivePolicy {
  /** A quote older than this is not good enough to send an order on. */ maxQuoteAgeMs: number;
  /** Funds read longer ago than this are read again. */ maxFundsAgeMs: number;
  /** A limit price further than this from the touch (ask for a buy, bid for a sell) is refused as a likely mistake. */ maxLimitDistancePct: number;
  /** Market orders are not sent unless this is true (default false: an option's market order can fill far from the screen price). */ allowMarketOrders: boolean;
  /** How long an order whose answer was lost stays UNKNOWN before reconciliation, finding nothing, declares it NOT_PLACED. */ unknownGraceMs: number;
}
export const DEFAULT_LIVE_POLICY: LivePolicy = { maxQuoteAgeMs: 5_000, maxFundsAgeMs: 60_000, maxLimitDistancePct: 2, allowMarketOrders: false, unknownGraceMs: 120_000 };
export interface LiveOrderIntent { contract: LiveContract; side: LiveSide; quantity: number; orderType: LiveOrderType; limitPrice: number | null; triggerPrice: number | null; product: LiveProduct }
export interface LiveCheck { name: string; ok: boolean; detail: string }
export interface LivePreview {
  ok: boolean; reasons: string[]; checks: LiveCheck[]; adapterKind: BrokerExecutionAdapter["kind"]; adapterName: string;
  /** What the person confirms: the order's terms, hashed. Market data is shown but is not part of it. */ termsHash: string;
  terms: LiveOrderIntent; instrument: BrokerInstrument | null; quote: BrokerQuote | null; funds: BrokerFunds | null; requiredMargin: number | null; notional: number | null;
}
export interface LiveAlert { severity: "WARNING" | "CRITICAL"; code: string; detail: string }
export interface LiveEngineDeps {
  adapter: BrokerExecutionAdapter; ledger: LiveOrderLedger; now?: () => Date; policy?: Partial<LivePolicy>;
  /** Kill switch and trading state. Throws when no new order may be sent. Production: `assertOrderIntentAllowed` (live guard + database state). Not called for cancels. */
  assertOrderAllowed: (operation: string) => Promise<void>;
  /** The server's own revalidation of the decision and its approval at the moment of sending (approved, unexpired, still qualified, risk re-check passes, owner). */
  revalidate: (o: { userId: string; decisionId: string; approvalId: string; terms: LiveOrderIntent }) => Promise<{ ok: boolean; reasons: string[] }>;
  alert?: (a: LiveAlert) => void;
  /**
   * Owner decision 5 Dec 2026 (per-trader live trading): the ONLY way a BROKER adapter passes the gate. The per-trader service supplies it and re-computes, at every call, the trader's
   * live activation (packages/brokers/src/activation.ts: master switch on, trader selected LIVE, verified broker with a valid session, kill switch off, limits configured). Absent = refused.
   */
  brokerGate?: () => Promise<{ allowed: boolean; reasons: string[] }>;
}
export type SubmitOutcome =
  | { status: "REFUSED"; reasons: string[]; checks: LiveCheck[] }
  | { status: "DUPLICATE" | "ACKNOWLEDGED" | "REJECTED" | "UNKNOWN"; order: LiveOrderRecord };

/**
 * The gate in front of every broker. A MOCK adapter always passes. A real (BROKER) adapter passes ONLY when the engine was given a `brokerGate` and it answers allowed now (owner decision
 * 5 Dec 2026, replacing D24's unconditional refusal); with no gate, or a gate that fails or throws, it is refused. Environment values alone never open it.
 */
export function liveAdapterGate(a: Pick<BrokerExecutionAdapter, "kind">, broker?: { allowed: boolean; reasons: string[] } | null): { allowed: boolean; reasons: string[] } {
  if (a.kind === "MOCK") return { allowed: true, reasons: [] };
  if (broker && broker.allowed === true) return { allowed: true, reasons: [] };
  return { allowed: false, reasons: broker?.reasons.length ? ["real_broker_execution_not_authorised", ...broker.reasons] : ["real_broker_execution_not_authorised"] };
}
const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
export const liveTermsHash = (t: LiveOrderIntent): string => createHash("sha256").update(canon(t)).digest("hex");
/** Exact decimal check that a price sits on the tick grid (never floating point). null when it cannot be decided. */
export function onGrid(price: number, tick: string): boolean | null {
  const p = String(price), dec = (s: string): number => (s.split(".")[1] ?? "").length;
  if (!/^\d+(\.\d+)?$/.test(p) || !/^\d+(\.\d+)?$/.test(tick)) return null;
  const d = Math.max(dec(p), dec(tick)), scale = (s: string): bigint => BigInt(s.replace(".", "") + "0".repeat(d - dec(s))), t = scale(tick);
  return t === 0n ? null : scale(p) % t === 0n;
}
const isInt = (n: number): boolean => Number.isInteger(n) && n > 0;

export class LiveExecutionEngine {
  private readonly policy: LivePolicy;
  constructor(private readonly d: LiveEngineDeps) { this.policy = { ...DEFAULT_LIVE_POLICY, ...(d.policy ?? {}) }; }
  private now(): Date { return (this.d.now ?? (() => new Date()))(); }
  private alert(a: LiveAlert): void { try { this.d.alert?.(a); } catch { /* an alert sink can never break execution */ } }
  private async gate(): Promise<{ allowed: boolean; reasons: string[] }> {
    if (this.d.adapter.kind === "MOCK") return liveAdapterGate(this.d.adapter);
    const g = this.d.brokerGate ? await this.d.brokerGate().catch(() => ({ allowed: false, reasons: ["live_activation_unreadable"] })) : null;
    return liveAdapterGate(this.d.adapter, g);
  }

  /** Step 1. Reads the broker and checks the order. Sends nothing and writes nothing. */
  async preview(t: LiveOrderIntent): Promise<LivePreview> {
    const checks: LiveCheck[] = [], add = (name: string, ok: boolean, detail: string): void => { checks.push({ name, ok, detail }); }, a = this.d.adapter, nowMs = this.now().getTime();
    const gate = await this.gate(); add("broker", gate.allowed, !gate.allowed ? "a real broker: live execution is not active for this trader" : a.kind === "MOCK" ? "a mock broker: nothing real is sent" : "your own broker: a REAL order");
    add("order_type", t.orderType === "LIMIT" || t.orderType === "SL" || this.policy.allowMarketOrders, t.orderType === "MARKET" || t.orderType === "SL-M" ? "market orders are not sent (policy)" : "limit order");
    const needsLimit = t.orderType === "LIMIT" || t.orderType === "SL", needsTrigger = t.orderType === "SL" || t.orderType === "SL-M";
    add("prices_present", (!needsLimit || (t.limitPrice !== null && t.limitPrice > 0)) && (!needsTrigger || (t.triggerPrice !== null && t.triggerPrice > 0)), "a limit price for limit orders, a trigger price for stop orders");
    if (needsTrigger && t.limitPrice !== null && t.triggerPrice !== null) add("trigger_side", t.side === "BUY" ? t.triggerPrice <= t.limitPrice : t.triggerPrice >= t.limitPrice, "a stop-limit's trigger must not be beyond its limit");
    const inst = await a.instrument(t.contract).catch(() => null);
    add("instrument", !!inst && inst.tradable, inst ? (inst.tradable ? "listed and tradable at the broker" : "listed but not tradable") : "not found at the broker");
    if (inst) {
      add("lot_multiple", isInt(t.quantity) && t.quantity % inst.lotSize === 0, `quantity ${t.quantity}, lot ${inst.lotSize}`);
      add("freeze_quantity", inst.freezeQuantity === null || t.quantity <= inst.freezeQuantity, inst.freezeQuantity === null ? "the broker states no freeze quantity" : `freeze quantity ${inst.freezeQuantity}; an order above it is refused, never split`);
      for (const [n, v] of [["limit", t.limitPrice], ["trigger", t.triggerPrice]] as const) if (v !== null) add(`${n}_on_tick`, onGrid(v, inst.tickSize) === true, `${n} ${v}, tick ${inst.tickSize}`);
    }
    const quote = await a.quote(t.contract).catch(() => null), qAge = quote ? nowMs - Date.parse(quote.asOf) : null;
    add("quote_fresh", qAge !== null && Number.isFinite(qAge) && qAge >= -1_000 && qAge <= this.policy.maxQuoteAgeMs, qAge === null ? "no quote from the broker" : `quote age ${Math.round(qAge)} ms, limit ${this.policy.maxQuoteAgeMs} ms`);
    const touch = quote ? (t.side === "BUY" ? quote.ask : quote.bid) : null;
    add("two_sided", touch !== null && touch > 0, touch === null ? "no price on the side this order would trade against" : `touch ${touch}`);
    if (touch !== null && t.limitPrice !== null) add("limit_near_touch", Math.abs(t.limitPrice / touch - 1) * 100 <= this.policy.maxLimitDistancePct, `limit ${t.limitPrice}, touch ${touch}, at most ${this.policy.maxLimitDistancePct}% apart`);
    const funds = await a.funds().catch(() => null), fAge = funds ? nowMs - Date.parse(funds.asOf) : null;
    add("funds_fresh", fAge !== null && fAge >= -1_000 && fAge <= this.policy.maxFundsAgeMs, fAge === null ? "funds could not be read" : `funds read ${Math.round(fAge / 1000)} s ago`);
    const margin = await a.requiredMargin({ contract: t.contract, side: t.side, quantity: t.quantity, orderType: t.orderType, limitPrice: t.limitPrice, triggerPrice: t.triggerPrice, product: t.product }).catch(() => null);
    add("funds_cover_margin", funds !== null && margin !== null && Number.isFinite(margin) && margin >= 0 && funds.available >= margin, margin === null ? "the broker's margin could not be read" : `margin ${margin}, available ${funds?.available ?? "unknown"}`);
    const price = t.limitPrice ?? touch, notional = price !== null ? price * t.quantity : null;
    const reasons = checks.filter((c) => !c.ok).map((c) => c.name);
    return { ok: reasons.length === 0, reasons, checks, adapterKind: a.kind, adapterName: a.name, termsHash: liveTermsHash(t), terms: structuredClone(t), instrument: inst, quote, funds, requiredMargin: margin, notional };
  }

  /** Steps 2 and 3. Sends the order the person confirmed, after every check passes again now. Idempotent per user, decision and terms. */
  async submit(o: { userId: string; decisionId: string; approvalId: string; terms: LiveOrderIntent; confirmedTermsHash: string }): Promise<SubmitOutcome> {
    const refused = (reasons: string[], checks: LiveCheck[] = []): SubmitOutcome => ({ status: "REFUSED", reasons, checks });
    const gate = await this.gate(); if (!gate.allowed) return refused(gate.reasons);
    const termsHash = liveTermsHash(o.terms); if (o.confirmedTermsHash !== termsHash) return refused(["confirmation_does_not_match_terms"]);
    const key = createHash("sha256").update(`${o.userId}|${o.decisionId}|${termsHash}`).digest("hex").slice(0, 20); // fits a broker order tag
    const existing = await this.d.ledger.byKey(o.userId, key);
    if (existing) return existing.state === "UNKNOWN" || existing.state === "SUBMITTING" ? refused(["awaiting_reconciliation"]) : { status: "DUPLICATE", order: existing };
    try { await this.d.assertOrderAllowed("live.place"); } catch { return refused(["trading_halted_or_disabled"]); }
    const rv = await this.d.revalidate({ userId: o.userId, decisionId: o.decisionId, approvalId: o.approvalId, terms: o.terms }).catch(() => ({ ok: false, reasons: ["revalidation_failed"] }));
    if (!rv.ok) return refused(rv.reasons.length ? rv.reasons : ["revalidation_failed"]);
    const p = await this.preview(o.terms); if (!p.ok) return refused(p.reasons, p.checks);
    const request: BrokerPlaceRequest = { ...structuredClone(o.terms), tag: key };
    let rec = await this.d.ledger.create({ userId: o.userId, decisionId: o.decisionId, approvalId: o.approvalId, key, previewHash: termsHash, adapterKind: this.d.adapter.kind, adapterName: this.d.adapter.name, request },
      { at: this.now(), detail: { margin: p.requiredMargin, notional: p.notional, quoteAsOf: p.quote?.asOf ?? null } });
    try {
      const ack = await this.d.adapter.place(request);
      rec = await this.d.ledger.append(o.userId, rec.id, { at: this.now(), type: "ACKNOWLEDGED", detail: { brokerOrderId: ack.brokerOrderId }, patch: { state: "OPEN", brokerOrderId: ack.brokerOrderId } });
      return { status: "ACKNOWLEDGED", order: rec };
    } catch (e) {
      if (e instanceof BrokerRejection) { rec = await this.d.ledger.append(o.userId, rec.id, { at: this.now(), type: "REJECTED", detail: { code: e.code.slice(0, 60) }, patch: { state: "REJECTED" } }); return { status: "REJECTED", order: rec }; }
      // anything else may have reached the broker: never assume either way
      rec = await this.d.ledger.append(o.userId, rec.id, { at: this.now(), type: "OUTCOME_UNKNOWN", detail: { code: e instanceof BrokerOutcomeUnknown ? e.code.slice(0, 60) : "ERROR" }, patch: { state: "UNKNOWN" } });
      this.alert({ severity: "WARNING", code: "LIVE_ORDER_OUTCOME_UNKNOWN", detail: `order ${rec.id}: the broker's answer was lost; reconcile before anything else` });
      return { status: "UNKNOWN", order: rec };
    }
  }

  /** Step 5. Brings every open ledger order in line with the broker's order book, and reports what does not match. `userId` null = every user (an operator's run). */
  async reconcile(userId: string | null): Promise<{ checked: number; changed: number; stillUnknown: number; missingAtBroker: string[]; orphans: string[] }> {
    const book = await this.d.adapter.orders(), at = this.now(), mine = await this.d.ledger.list(userId, { openOnly: true });
    let changed = 0, stillUnknown = 0; const missing: string[] = [];
    for (const r of mine) {
      const b = (r.brokerOrderId ? book.find((x) => x.brokerOrderId === r.brokerOrderId) : undefined) ?? book.find((x) => x.tag === r.key);
      if (!b) {
        if (r.state === "UNKNOWN" || r.state === "SUBMITTING") {
          const firstAt = r.events[0]?.at, first = firstAt === undefined ? Number.NaN : Date.parse(firstAt); // no recorded start: never aged out, stays UNKNOWN for a person
          if (Number.isFinite(first) && at.getTime() - first >= this.policy.unknownGraceMs) { await this.d.ledger.append(r.userId, r.id, { at, type: "NOT_PLACED", detail: { reason: "not in the broker's order book after the grace period" }, patch: { state: "NOT_PLACED" } }); changed++; }
          else stillUnknown++;
        } else { missing.push(r.id); this.alert({ severity: "CRITICAL", code: "LIVE_ORDER_MISSING_AT_BROKER", detail: `order ${r.id} (${r.brokerOrderId}) is not in the broker's order book` }); }
        continue;
      }
      changed += await this.apply(r, b, at);
    }
    // orphans: broker orders no TWINS record accounts for (checked against every record, open or closed, of this user; an operator's run (null) checks every user's). Each trader has their own broker account.
    const all = await this.d.ledger.list(userId), known = new Set(all.flatMap((r) => [r.brokerOrderId, r.key]).filter(Boolean) as string[]);
    const orphans = book.filter((b) => !known.has(b.brokerOrderId) && !(b.tag && known.has(b.tag))).map((b) => b.brokerOrderId);
    if (orphans.length) this.alert({ severity: "CRITICAL", code: "LIVE_ORPHAN_BROKER_ORDERS", detail: `${orphans.length} order(s) at the broker were not placed by TWINS` });
    return { checked: mine.length, changed, stillUnknown, missingAtBroker: missing, orphans };
  }
  private async apply(r: LiveOrderRecord, b: BrokerOrder, at: Date): Promise<number> {
    let n = 0, cur = r;
    if (!cur.brokerOrderId) { cur = await this.d.ledger.append(r.userId, r.id, { at, type: "FOUND_BY_RECONCILIATION", detail: { brokerOrderId: b.brokerOrderId }, patch: { brokerOrderId: b.brokerOrderId, state: "OPEN" } }); n++; }
    if (b.filledQuantity !== cur.filledQuantity) {
      const full = b.filledQuantity >= b.quantity && b.state === "FILLED";
      cur = await this.d.ledger.append(r.userId, r.id, { at, type: full ? "FILLED" : "PARTIALLY_FILLED", detail: { filledQuantity: b.filledQuantity, of: b.quantity, averagePrice: b.averagePrice }, patch: { filledQuantity: b.filledQuantity, averagePrice: b.averagePrice, state: full ? "FILLED" : "PARTIALLY_FILLED" } }); n++;
    }
    const target = b.state === "CANCELLED" ? "CANCELLED" : b.state === "REJECTED" ? "REJECTED" : b.state === "FILLED" ? "FILLED" : null;
    if (target && cur.state !== target) {
      cur = await this.d.ledger.append(r.userId, r.id, { at, type: target === "FILLED" ? "FILLED" : target === "CANCELLED" ? "CANCELLED" : "REJECTED", detail: { brokerState: b.state, reason: b.rejectionReason }, patch: { state: target } }); n++;
    } else if (!target && (b.state === "OPEN" || b.state === "PARTIALLY_FILLED") && cur.state !== b.state) {
      cur = await this.d.ledger.append(r.userId, r.id, { at, type: "BROKER_STATE_CHANGED", detail: { brokerState: b.state }, patch: { state: b.state } }); n++;
    }
    return n;
  }

  /** Cancels one open order. Never blocked by the kill switch: cancelling reduces risk. The final state comes from the broker's book. */
  async cancel(userId: string, id: string): Promise<{ ok: boolean; reason: string | null; order: LiveOrderRecord | null }> {
    const r = await this.d.ledger.get(userId, id); if (!r) return { ok: false, reason: "not_found", order: null };
    if (!r.brokerOrderId || TERMINAL_LIVE_STATES.includes(r.state)) return { ok: false, reason: "not_open", order: r };
    await this.d.ledger.append(userId, id, { at: this.now(), type: "CANCEL_REQUESTED", detail: {} });
    try { await this.d.adapter.cancel(r.brokerOrderId); } catch (e) { const order = await this.d.ledger.append(userId, id, { at: this.now(), type: "CANCEL_REFUSED", detail: { code: e instanceof BrokerRejection ? e.code.slice(0, 60) : "ERROR" } }); return { ok: false, reason: "broker_refused", order }; }
    await this.reconcile(userId);
    return { ok: true, reason: null, order: await this.d.ledger.get(userId, id) };
  }

  /**
   * Changes an open order WITHIN what was approved: the quantity may only go down (never below what has filled), and the limit price may only move to a price at
   * least as good as the approved one (lower for a buy, higher for a sell). Blocked by the kill switch. Lot, freeze and tick rules apply to the new values.
   */
  async modify(userId: string, id: string, change: { quantity?: number; limitPrice?: number }): Promise<{ ok: boolean; reason: string | null; order: LiveOrderRecord | null }> {
    const r = await this.d.ledger.get(userId, id); if (!r) return { ok: false, reason: "not_found", order: null };
    if (!r.brokerOrderId || TERMINAL_LIVE_STATES.includes(r.state)) return { ok: false, reason: "not_open", order: r };
    if (!(await this.gate()).allowed) return { ok: false, reason: "real_broker_execution_not_authorised", order: r };
    try { await this.d.assertOrderAllowed("live.modify"); } catch { return { ok: false, reason: "trading_halted_or_disabled", order: r }; }
    const ap = r.request, inst = await this.d.adapter.instrument(ap.contract).catch(() => null);
    const bad = ((): string | null => {
      if (!inst) return "instrument_unavailable";
      if (change.quantity !== undefined && (!isInt(change.quantity) || change.quantity % inst.lotSize !== 0)) return "lot_multiple";
      if (change.quantity !== undefined && change.quantity > ap.quantity) return "exceeds_approved_quantity";
      if (change.quantity !== undefined && change.quantity < r.filledQuantity) return "below_filled_quantity";
      if (change.limitPrice !== undefined) {
        if (ap.limitPrice === null) return "no_limit_price_on_order";
        if (onGrid(change.limitPrice, inst.tickSize) !== true) return "limit_on_tick";
        if (ap.side === "BUY" ? change.limitPrice > ap.limitPrice : change.limitPrice < ap.limitPrice) return "price_worse_than_approved";
      }
      return null;
    })();
    if (bad) return { ok: false, reason: bad, order: r };
    await this.d.ledger.append(userId, id, { at: this.now(), type: "MODIFY_REQUESTED", detail: { quantity: change.quantity ?? null, limitPrice: change.limitPrice ?? null } });
    try { await this.d.adapter.modify(r.brokerOrderId, change); }
    catch (e) { const order = await this.d.ledger.append(userId, id, { at: this.now(), type: "MODIFY_REFUSED", detail: { code: e instanceof BrokerRejection ? e.code.slice(0, 60) : "ERROR" } }); return { ok: false, reason: "broker_refused", order }; }
    const order = await this.d.ledger.append(userId, id, { at: this.now(), type: "MODIFIED", detail: { quantity: change.quantity ?? null, limitPrice: change.limitPrice ?? null } });
    return { ok: true, reason: null, order };
  }

  /** Step 6. The kill switch's action on orders: cancel every open order of `userId` (or of everyone). Not blocked by the kill switch itself. */
  async cancelAll(userId: string | null): Promise<{ attempted: number; cancelled: number; failed: string[] }> {
    const open = (await this.d.ledger.list(userId, { openOnly: true })).filter((r) => r.brokerOrderId);
    const failed: string[] = []; let cancelled = 0;
    for (const r of open) { const x = await this.cancel(r.userId, r.id); if (x.ok && x.order?.state === "CANCELLED") cancelled++; else if (x.order?.state !== "FILLED") failed.push(r.id); }
    if (failed.length) this.alert({ severity: "CRITICAL", code: "LIVE_CANCEL_ALL_INCOMPLETE", detail: `${failed.length} order(s) could not be cancelled` });
    return { attempted: open.length, cancelled, failed };
  }
}
