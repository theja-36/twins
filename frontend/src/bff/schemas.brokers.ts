/**
 * Owner decision 5 Dec 2026 (migrations 0109-0113): STRICT relay schemas for the trader's OWN broker connections and live trading (the API's /brokers and /live routes).
 * The relay is a lock of its own: an answer is parsed against these shapes and anything undeclared (a token, a secret, an api key, an e-mail) is STRIPPED before it reaches the browser.
 * No schema here has a field that could carry a credential: connections expose status, a masked account reference and whether credentials exist, never their values.
 * Write bodies are strict (no extra key passes); a credential typed by the trader goes IN (app / params) and never comes back.
 */
import { z } from "zod";

const ts = z.string().max(40), txt = (n = 400) => z.string().max(n), id = z.string().uuid(), hash = z.string().regex(/^[0-9a-f]{64}$/);
const BrokerId = z.enum(["kite", "upstox", "dhan", "angelone", "groww"]);
const Condition = z.enum(["MASTER_SWITCH", "TRADER_SELECTED", "BROKER_VERIFIED", "SESSION_VALID", "KILL_SWITCH_OFF", "LIMITS_CONFIGURED", "VAULT_CONFIGURED"]);
const Field = z.object({ key: z.string().regex(/^[A-Za-z]{2,30}$/), label: txt(80), secret: z.boolean(), pattern: txt(80) });
const Activation = z.object({ effective: z.enum(["PAPER", "LIVE"]), requested: z.enum(["PAPER", "LIVE"]), conditions: z.array(z.object({ id: Condition, met: z.boolean() })).max(10), unmet: z.array(Condition).max(10) });
export const ConnectionRelay = z.object({
  id, broker: BrokerId, name: txt(60), label: txt(60), status: z.enum(["PENDING", "CONNECTED", "VERIFIED", "EXPIRED", "ERROR", "DISCONNECTED"]), accountRef: z.string().regex(/^\*\*\*[A-Za-z0-9_-]{1,4}$/).nullable(),
  sessionExpiresAt: ts.nullable(), verifiedAt: ts.nullable(), lastErrorCode: txt(60).nullable(), createdAt: ts, updatedAt: ts, disconnectedAt: ts.nullable(), hasAppCredentials: z.boolean(), hasSession: z.boolean(),
  supportsStopOrders: z.boolean(), marketOrdersAllowedByBroker: z.boolean(),
});
const Limits = z.object({ version: z.number().int().positive(), dailyLossLimit: z.number(), maxOrderValue: z.number(), maxOpenPositions: z.number().int(), marketOrdersAllowed: z.boolean(), liveAutoExecute: z.boolean(), defaultLots: z.number().int(), createdAt: ts });
export const BrokersRelay = z.object({
  brokers: z.array(z.object({ id: BrokerId, name: txt(60), signIn: z.array(z.enum(["REDIRECT", "PASTE", "KEY"])).max(3), appFields: z.array(Field).max(6), sessionFields: z.array(Field).max(6), supportsStopOrders: z.boolean(), marketOrdersAllowedByBroker: z.boolean(), notes: z.array(txt(300)).max(6), docs: z.array(z.string().url().max(300)).max(6) })).max(10),
  masterSwitch: z.boolean(), vaultConfigured: z.boolean(), killSwitchActive: z.boolean(), confirmationPhrase: txt(80),
  mode: z.object({ version: z.number().int().nonnegative(), requested: z.enum(["PAPER", "LIVE"]), connectionId: id.nullable(), selectedAt: ts.nullable() }),
  activation: Activation, connections: z.array(ConnectionRelay).max(20), limits: Limits.nullable(),
});
export const LiveLimitsRelay = z.object({ limits: Limits.nullable() });
const Contract = z.object({ exchange: z.enum(["NSE", "BSE", "NFO", "BFO"]), tradingSymbol: txt(60), underlying: txt(30), instrumentType: z.enum(["future", "option", "equity"]), expiry: z.string().max(10).nullable(), strike: z.number().nullable(), optionType: z.enum(["CE", "PE"]).nullable() });
const Terms = z.object({ contract: Contract, side: z.enum(["BUY", "SELL"]), quantity: z.number().int().positive(), orderType: z.enum(["LIMIT", "SL", "MARKET", "SL-M"]), limitPrice: z.number().nullable(), triggerPrice: z.number().nullable(), product: z.enum(["MIS", "NRML"]) });
const LiveState = z.enum(["SUBMITTING", "UNKNOWN", "OPEN", "PARTIALLY_FILLED", "FILLED", "CANCELLED", "REJECTED", "NOT_PLACED"]);
export const LiveOrdersRelay = z.object({
  orders: z.array(z.object({ id, broker: txt(30), decisionRef: txt(80), state: LiveState, brokerOrderId: txt(64).nullable(), filledQuantity: z.number().int(), averagePrice: z.number().nullable(), request: Terms.extend({ tag: z.string().regex(/^[A-Za-z0-9]{1,20}$/) }), createdAt: ts, updatedAt: ts,
    events: z.array(z.object({ seq: z.number().int().positive(), at: ts, type: txt(40) })).max(200) })).max(200),
  tickets: z.array(z.object({ id, state: z.enum(["PREVIEWED", "SUBMITTED", "EXPIRED", "REFUSED"]), origin: z.enum(["TRADER", "AUTO"]), decisionId: id.nullable(), termsHash: hash, terms: Terms, createdAt: ts, expiresAt: ts, liveOrderId: id.nullable() })).max(200),
});
export const LivePositionsRelay = z.object({ positions: z.array(z.object({ exchange: txt(10), tradingSymbol: txt(60), product: txt(20), quantity: z.number(), averagePrice: z.number().nullable(), lastPrice: z.number().nullable(), pnl: z.number().nullable(), realised: z.number().nullable(), unrealised: z.number().nullable() })).max(500) });
export const LiveFundsRelay = z.object({ funds: z.object({ available: z.number(), asOf: ts }) });

// ── writes ─────────────────────────────────────────────────────────────────────────────────────
const credMap = z.record(z.string().regex(/^[A-Za-z]{2,30}$/), z.string().max(4096)).refine((m) => Object.keys(m).length <= 8, "too many fields");
export const ConnectBody = z.strictObject({ broker: BrokerId, label: z.string().regex(/^[A-Za-z0-9 ._()-]{1,60}$/), app: credMap.optional() });
export const EmptyBody = z.strictObject({});
export const SessionBody = z.strictObject({ state: z.string().regex(/^[0-9a-f]{48}$/).nullable().optional(), params: credMap });
export const ModeBody = z.strictObject({ mode: z.enum(["PAPER", "LIVE"]), expectedVersion: z.number().int().min(0).max(1_000_000), connectionId: id.nullable().optional(), confirmation: z.string().regex(/^[A-Za-z ]{1,80}$/).nullable().optional() });
export const LimitsBody = z.strictObject({ dailyLossLimit: z.number().min(1).max(100_000_000), maxOrderValue: z.number().min(1).max(1_000_000_000), maxOpenPositions: z.number().int().min(1).max(100), marketOrdersAllowed: z.boolean(), liveAutoExecute: z.boolean(), defaultLots: z.number().int().min(1).max(50), expectedVersion: z.number().int().min(0).max(1_000_000) });
export const PreviewBody = z.strictObject({ decisionId: id.nullable().optional(), exit: z.boolean().optional(), contract: Contract.strict(), side: z.enum(["BUY", "SELL"]), quantity: z.number().int().min(1).max(1_000_000), orderType: z.enum(["LIMIT", "SL", "MARKET", "SL-M"]), limitPrice: z.number().positive().nullable().optional(), triggerPrice: z.number().positive().nullable().optional(), product: z.enum(["MIS", "NRML"]) });
export const ConfirmBody = z.strictObject({ termsHash: hash });

const ConnectionResult = z.object({ connection: ConnectionRelay });
const Check = z.object({ name: txt(60), ok: z.boolean(), detail: txt(300) });
export const PreviewRelay = z.object({ ok: z.boolean(), ticket: z.object({ id, termsHash: hash, expiresAt: ts, terms: Terms }), checks: z.array(Check).max(40), limits: z.array(Check).max(10),
  quote: z.object({ bid: z.number().nullable(), ask: z.number().nullable(), last: z.number().nullable(), asOf: ts }).nullable(), funds: z.object({ available: z.number(), asOf: ts }).nullable(), requiredMargin: z.number().nullable(), notional: z.number().nullable(), broker: txt(30) });
export const ConfirmRelay = z.object({ status: z.enum(["REFUSED", "DUPLICATE", "ACKNOWLEDGED", "REJECTED", "UNKNOWN"]), reasons: z.array(txt(120)).max(20), orderId: id.nullable(), state: LiveState.nullable() });
const CancelAll = z.object({ attempted: z.number().int(), cancelled: z.number().int(), failed: z.array(txt(80)).max(200) });
export const BROKER_RELAY_SCHEMAS = { "brokers.get": BrokersRelay, "live.limits.get": LiveLimitsRelay, "live.orders.list": LiveOrdersRelay, "live.positions": LivePositionsRelay, "live.funds": LiveFundsRelay } as const;
export const BROKER_WRITE_BODIES = { "brokers.connect": ConnectBody, "brokers.signIn": EmptyBody, "brokers.session": SessionBody, "brokers.verify": EmptyBody, "brokers.disconnect": EmptyBody, "brokers.mode": ModeBody,
  "live.limits.set": LimitsBody, "live.orders.preview": PreviewBody, "live.orders.confirm": ConfirmBody, "live.orders.cancel": EmptyBody, "live.orders.cancelAll": EmptyBody } as const;
export const BROKER_WRITE_RESPONSES = { "brokers.connect": ConnectionResult, "brokers.signIn": z.object({ loginUrl: z.string().url().max(2000).refine((u) => u.startsWith("https://"), "https only") }), "brokers.session": ConnectionResult, "brokers.verify": ConnectionResult,
  "brokers.disconnect": z.object({ disconnected: z.boolean(), cancel: CancelAll.nullable() }), "brokers.mode": z.object({ requested: z.enum(["PAPER", "LIVE"]), version: z.number().int().positive(), activation: Activation }),
  "live.limits.set": z.object({ limits: Limits }), "live.orders.preview": PreviewRelay, "live.orders.confirm": ConfirmRelay, "live.orders.cancel": z.object({ ok: z.boolean(), reason: txt(80).nullable() }), "live.orders.cancelAll": CancelAll } as const;

export type BrokersT = z.infer<typeof BrokersRelay>; export type ConnectionT = z.infer<typeof ConnectionRelay>; export type LiveLimitsT = z.infer<typeof LiveLimitsRelay>; export type LiveOrdersT = z.infer<typeof LiveOrdersRelay>;
export type LivePositionsT = z.infer<typeof LivePositionsRelay>; export type LiveFundsT = z.infer<typeof LiveFundsRelay>; export type PreviewT = z.infer<typeof PreviewRelay>; export type ConfirmT = z.infer<typeof ConfirmRelay>;
export type ConnectBodyT = z.infer<typeof ConnectBody>; export type SessionBodyT = z.infer<typeof SessionBody>; export type ModeBodyT = z.infer<typeof ModeBody>; export type LimitsBodyT = z.infer<typeof LimitsBody>; export type PreviewBodyT = z.infer<typeof PreviewBody>;
export type ModeResultT = z.infer<(typeof BROKER_WRITE_RESPONSES)["brokers.mode"]>; export type DisconnectResultT = z.infer<(typeof BROKER_WRITE_RESPONSES)["brokers.disconnect"]>; export type CancelAllT = z.infer<typeof CancelAll>;
