/**
 * LIVE EXECUTION: the broker port (master directive of 19 November 2026, section 5I; phase P12 "controlled live").
 *
 * The port a live order goes through. Two kinds exist:
 *   - "MOCK"   an in-memory broker (`mockBroker.ts`). It reaches nothing. It is how the live path is built and proved.
 *   - "BROKER" a real broker. NO such adapter exists in this repository. The engine refuses every BROKER adapter unconditionally (`gate.ts`):
 *              there is no setting, flag or environment value that lets a real order through. Writing a real adapter, and the separate
 *              activation step after it, both need the owner's explicit authorisation (decision D24).
 * The port carries no credential: a real adapter would open its own credential per call, as the read-only connections already do.
 */
export type LiveSide = "BUY" | "SELL";
export type LiveOrderType = "LIMIT" | "SL" | "MARKET" | "SL-M";
export type LiveProduct = "NRML" | "MIS";
export interface LiveContract {
  exchange: string; /** the broker's own symbol for the contract */ tradingSymbol: string; underlying: string;
  instrumentType: "future" | "option" | "equity"; expiry: string | null; strike: number | null; optionType: "CE" | "PE" | null;
}
export interface BrokerInstrument { tradable: boolean; lotSize: number; /** decimal string, for exact grid checks */ tickSize: string; freezeQuantity: number | null }
export interface BrokerQuote { bid: number | null; ask: number | null; last: number | null; asOf: string }
export interface BrokerFunds { available: number; asOf: string }
export interface BrokerPlaceRequest {
  contract: LiveContract; side: LiveSide; quantity: number; orderType: LiveOrderType; limitPrice: number | null; triggerPrice: number | null; product: LiveProduct;
  /** TWINS' idempotency key, sent as the broker's order tag so a lost answer can be found again by reconciliation. */ tag: string;
}
export type BrokerOrderState = "OPEN" | "PARTIALLY_FILLED" | "FILLED" | "CANCELLED" | "REJECTED";
export interface BrokerOrder {
  brokerOrderId: string; tag: string | null; state: BrokerOrderState; quantity: number; filledQuantity: number; averagePrice: number | null;
  limitPrice: number | null; triggerPrice: number | null; rejectionReason: string | null; updatedAt: string;
}
/** A broker refused the request outright (nothing was placed). */
export class BrokerRejection extends Error { constructor(readonly code: string) { super(code); this.name = "BrokerRejection"; } }
/** The request may or may not have reached the broker (timeout, dropped connection). The order's fate is UNKNOWN until reconciled. */
export class BrokerOutcomeUnknown extends Error { constructor(readonly code: string) { super(code); this.name = "BrokerOutcomeUnknown"; } }

export interface BrokerExecutionAdapter {
  readonly kind: "MOCK" | "BROKER";
  readonly name: string;
  funds(): Promise<BrokerFunds>;
  instrument(c: LiveContract): Promise<BrokerInstrument | null>;
  quote(c: LiveContract): Promise<BrokerQuote | null>;
  /** The broker's own margin requirement for this order (its margin calculator), never a TWINS estimate. */
  requiredMargin(r: Omit<BrokerPlaceRequest, "tag">): Promise<number>;
  place(r: BrokerPlaceRequest): Promise<{ brokerOrderId: string }>;
  modify(brokerOrderId: string, change: { quantity?: number; limitPrice?: number | null; triggerPrice?: number | null }): Promise<void>;
  cancel(brokerOrderId: string): Promise<void>;
  /** The broker's order book for the day: the source of truth that reconciliation compares the ledger with. */
  orders(): Promise<BrokerOrder[]>;
}
