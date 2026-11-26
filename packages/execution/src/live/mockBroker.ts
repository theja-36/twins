import { BrokerOutcomeUnknown, BrokerRejection, type BrokerExecutionAdapter, type BrokerFunds, type BrokerInstrument, type BrokerOrder, type BrokerPlaceRequest, type BrokerQuote, type LiveContract } from "./adapter";

/**
 * An in-memory broker for building and proving the live path. It contacts nothing and every value in it is given by the caller (tests, demonstrations).
 * Nothing it returns is ever a real fill: the engine labels every order with the adapter's kind, and the kind here is always "MOCK".
 * It behaves like a broker in the ways that matter to safety: an order tag is unique for the day (a repeated tag is refused, as a retry would be),
 * an answer can be lost after the broker accepted the order, fills can be partial, a filled or cancelled order cannot be changed.
 */
export interface MockBrokerSetup {
  funds?: BrokerFunds; instruments?: Record<string, BrokerInstrument>; quotes?: Record<string, BrokerQuote>;
  /** Margin per order; default: limit (or trigger) price x quantity for a buy, 1.5 x that for a sell (a stand-in, not a broker's figure). */
  margin?: (r: Omit<BrokerPlaceRequest, "tag">) => number;
  now?: () => Date;
}
export type NextPlace = "ACCEPT" | "REJECT" | "LOSE_ANSWER_AFTER_ACCEPT" | "LOSE_ANSWER_BEFORE_ACCEPT";
export interface MockBroker extends BrokerExecutionAdapter {
  readonly kind: "MOCK";
  /** How the next `place` call behaves. */ nextPlace(b: NextPlace, code?: string): void;
  fill(brokerOrderId: string, quantity: number, price: number): void;
  reject(brokerOrderId: string, reason: string): void;
  /** An order that appears on the broker with no request from TWINS (another app, or a lost local record). */ injectOrder(o: Partial<BrokerOrder> & { brokerOrderId: string }): void;
  readonly calls: Array<{ op: string; detail: string }>;
  setQuote(key: string, q: BrokerQuote | null): void; setFunds(f: BrokerFunds): void;
}
export const contractKey = (c: LiveContract): string => `${c.exchange}:${c.tradingSymbol}`;

export function mockBroker(s: MockBrokerSetup = {}): MockBroker {
  const now = s.now ?? (() => new Date()), orders = new Map<string, BrokerOrder>(), tags = new Set<string>(), calls: MockBroker["calls"] = [];
  const quotes = { ...(s.quotes ?? {}) } as Record<string, BrokerQuote | null>, instruments = s.instruments ?? {};
  let funds: BrokerFunds = s.funds ?? { available: 0, asOf: now().toISOString() }, next: { b: NextPlace; code: string } = { b: "ACCEPT", code: "" }, seq = 0;
  const margin = s.margin ?? ((r) => { const p = r.limitPrice ?? r.triggerPrice ?? 0; return p * r.quantity * (r.side === "BUY" ? 1 : 1.5); });
  const get = (id: string): BrokerOrder => { const o = orders.get(id); if (!o) throw new BrokerRejection("ORDER_NOT_FOUND"); return o; };
  const touch = (o: BrokerOrder): void => { o.updatedAt = now().toISOString(); };
  const accept = (r: BrokerPlaceRequest): BrokerOrder => {
    const o: BrokerOrder = { brokerOrderId: `MOCK-${String(++seq).padStart(6, "0")}`, tag: r.tag, state: "OPEN", quantity: r.quantity, filledQuantity: 0, averagePrice: null, limitPrice: r.limitPrice, triggerPrice: r.triggerPrice, rejectionReason: null, updatedAt: now().toISOString() };
    orders.set(o.brokerOrderId, o); tags.add(r.tag); return o;
  };
  return {
    kind: "MOCK", name: "mock-broker", calls,
    funds: async () => { calls.push({ op: "funds", detail: "" }); return funds; },
    instrument: async (c) => instruments[contractKey(c)] ?? null,
    quote: async (c) => quotes[contractKey(c)] ?? null,
    requiredMargin: async (r) => margin(r),
    place: async (r) => {
      calls.push({ op: "place", detail: r.tag });
      const b = next; next = { b: "ACCEPT", code: "" };
      if (b.b === "LOSE_ANSWER_BEFORE_ACCEPT") throw new BrokerOutcomeUnknown("TIMEOUT");
      if (b.b === "REJECT") throw new BrokerRejection(b.code || "REJECTED_BY_BROKER");
      if (tags.has(r.tag)) throw new BrokerRejection("DUPLICATE_TAG");
      const o = accept(r);
      if (b.b === "LOSE_ANSWER_AFTER_ACCEPT") throw new BrokerOutcomeUnknown("TIMEOUT");
      return { brokerOrderId: o.brokerOrderId };
    },
    modify: async (id, ch) => {
      calls.push({ op: "modify", detail: id }); const o = get(id);
      if (o.state !== "OPEN" && o.state !== "PARTIALLY_FILLED") throw new BrokerRejection("ORDER_NOT_OPEN");
      if (ch.quantity !== undefined) { if (ch.quantity < o.filledQuantity) throw new BrokerRejection("QUANTITY_BELOW_FILLED"); o.quantity = ch.quantity; }
      if (ch.limitPrice !== undefined) o.limitPrice = ch.limitPrice; if (ch.triggerPrice !== undefined) o.triggerPrice = ch.triggerPrice; touch(o);
    },
    cancel: async (id) => { calls.push({ op: "cancel", detail: id }); const o = get(id); if (o.state !== "OPEN" && o.state !== "PARTIALLY_FILLED") throw new BrokerRejection("ORDER_NOT_OPEN"); o.state = "CANCELLED"; touch(o); },
    orders: async () => { calls.push({ op: "orders", detail: "" }); return [...orders.values()].map((o) => ({ ...o })); },
    nextPlace: (b, code = "") => { next = { b, code }; },
    fill: (id, q, price) => {
      const o = get(id); if (o.state !== "OPEN" && o.state !== "PARTIALLY_FILLED") throw new Error("not open");
      const filled = Math.min(o.quantity, o.filledQuantity + q); o.averagePrice = ((o.averagePrice ?? 0) * o.filledQuantity + price * (filled - o.filledQuantity)) / filled;
      o.filledQuantity = filled; o.state = filled === o.quantity ? "FILLED" : "PARTIALLY_FILLED"; touch(o);
    },
    reject: (id, reason) => { const o = get(id); o.state = "REJECTED"; o.rejectionReason = reason; touch(o); },
    injectOrder: (p) => { orders.set(p.brokerOrderId, { tag: null, state: "OPEN", quantity: 1, filledQuantity: 0, averagePrice: null, limitPrice: null, triggerPrice: null, rejectionReason: null, updatedAt: now().toISOString(), ...p }); },
    setQuote: (k, q) => { quotes[k] = q; }, setFunds: (f) => { funds = f; },
  };
}
