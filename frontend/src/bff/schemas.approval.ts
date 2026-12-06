/**
 * Stage 09.7: the browser WRITE relay for the three approval actions. Every request body is validated here against an exact, STRICT schema (an undeclared field, including any attempt to name a user, is refused) and the
 * BFF rebuilds the upstream body from the parsed values, never from the raw text. The backend validates and authorises again (session, ownership, state, risk revalidation, idempotency): this layer is a second check, never the authority.
 */
import { z } from "zod";
import { APPROVAL_ERROR_CODES } from "@twins/api-contracts";
import { AlertReadMarkerRelay, CAPITAL_WRITE_BODIES, CAPITAL_WRITE_RESPONSES } from "./schemas.capital";
import { CONTRACT_WRITE_BODIES, CONTRACT_WRITE_RESPONSES } from "./schemas.contract";
import { TRADER_WRITE_BODIES, TRADER_WRITE_RESPONSES } from "./schemas.traders";
import { ADMIN_IDEA_WRITE_BODIES, ADMIN_IDEA_WRITE_RESPONSES } from "./schemas.adminIdea";
import { ADMIN_REVIEW_WRITE_BODIES, ADMIN_REVIEW_WRITE_RESPONSES } from "./schemas.adminReview";
import { INTEGRATION_WRITE_BODIES, INTEGRATION_WRITE_RESPONSES } from "./schemas.integrations";
import { QUANT_WRITE_BODIES, QUANT_WRITE_RESPONSES } from "./schemas.quant";
import { QUANT_INTEL_WRITE_BODIES, QUANT_INTEL_WRITE_RESPONSES } from "./schemas.quantIntel";
import { NEWS_WRITE_BODIES, NEWS_WRITE_RESPONSES } from "./schemas.news";
import { WEB_WRITE_BODIES, WEB_WRITE_RESPONSES } from "./schemas.web";
import { TELEGRAM_WRITE_BODIES, TELEGRAM_WRITE_RESPONSES } from "./schemas.telegramChannels";
import { PANEL_WRITE_BODIES, PANEL_WRITE_RESPONSES } from "./schemas.panels";
import { AI_WRITE_BODIES, AI_WRITE_RESPONSES } from "./schemas.ai";
import { EXPERT_WRITE_BODIES, EXPERT_WRITE_RESPONSES } from "./schemas.experts";
import { MARKETPLACE_WRITE_BODIES, MARKETPLACE_WRITE_RESPONSES } from "./schemas.marketplace";
import { OPS_WRITE_BODIES, OPS_WRITE_RESPONSES } from "./schemas.ops";
import { MESSAGE_LABEL_WRITE_BODIES, MESSAGE_LABEL_WRITE_RESPONSES } from "./schemas.messageLabels";
import { EMERGENCY_POLICY_WRITE_BODIES, EMERGENCY_POLICY_WRITE_RESPONSES } from "./schemas.emergencyPolicy";
import { MANAGEMENT_POLICY_WRITE_BODIES, MANAGEMENT_POLICY_WRITE_RESPONSES } from "./schemas.managementPolicy";
import { AUTO_RULES_WRITE_BODIES, AUTO_RULES_WRITE_RESPONSES } from "./schemas.autoRules";
import { SIGNAL_HISTORY_WRITE_BODIES, SIGNAL_HISTORY_WRITE_RESPONSES } from "./schemas.signalHistory";
import { TRADING_MODE_WRITE_BODIES, TRADING_MODE_WRITE_RESPONSES } from "./schemas.tradingMode";
import { BROKER_WRITE_BODIES, BROKER_WRITE_RESPONSES } from "./schemas.brokers";
import { TELEGRAM_LINK_WRITE_BODIES, TELEGRAM_LINK_WRITE_RESPONSES } from "./schemas.telegramLink";
import { INBOX_WRITE_BODIES, INBOX_WRITE_RESPONSES } from "./schemas.inbox";

export const IDEMPOTENCY_KEY = z.string().regex(/^[A-Za-z0-9_.:-]{8,128}$/, "idempotencyKey must be 8-128 characters (letters, digits, _ . : -)");
const Reason = z.string().trim().min(5).max(300);
export const ApproveBody = z.object({ idempotencyKey: IDEMPOTENCY_KEY, reason: Reason.optional() }).strict();
export const RejectBody = z.object({ idempotencyKey: IDEMPOTENCY_KEY, reason: Reason }).strict();
export const CancelBody = z.object({ reason: Reason }).strict();
/** Stage 09.8: an explicit PAPER execution request carries ONLY an idempotency key. Mode, quantity, price and instrument are decided by the server from the approved decision; a field naming any of them is refused. */
export const ExecuteBody = z.object({ idempotencyKey: IDEMPOTENCY_KEY, /** Phase 2: an optional LIMIT entry price; the server checks it lies within the approved plan */ limitPrice: z.string().regex(/^\d{1,12}(\.\d{1,8})?$/, "a positive decimal string").optional(), /** step 45: an optional STOP entry trigger (with limitPrice as well: a stop-limit entry); the server checks it lies within the approved plan */ stopPrice: z.string().regex(/^\d{1,12}(\.\d{1,8})?$/, "a positive decimal string").optional() }).strict();
/** Stage 09.9: trade management bodies. Quantity and stop are exact decimal STRINGS (never numbers); nothing here can name a user, a price, a side or a mode. */
const DecimalText = z.string().regex(/^\d{1,12}(\.\d{1,8})?$/, "a positive decimal string");
export const ExitBody = z.object({ idempotencyKey: IDEMPOTENCY_KEY, quantity: DecimalText.optional() }).strict();
export const StopBody = z.object({ stopLoss: DecimalText }).strict();
/** WS-5: moving the alert read marker. One UTC time; the relay rebuilds the body from this alone. */
export const AlertMarkReadBody = z.object({ seenThrough: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/) }).strict();
export const OrderCancelBody = z.object({ reason: Reason }).strict();
/** "Scan now": the request carries NOTHING. Who may ask, what is scanned and when are the server's; any field (a user, a universe, a slot) is refused here and again upstream. */
export const ScanNowBody = z.object({}).strict();
export const ScanNowRelay = z.object({ status: z.enum(["QUEUED", "ALREADY_REQUESTED"]), slot: z.string().regex(/^manual-\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/), requestedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/) });
export const WRITE_BODY_SCHEMAS = { ...BROKER_WRITE_BODIES, ...TRADING_MODE_WRITE_BODIES, ...TELEGRAM_LINK_WRITE_BODIES, ...AUTO_RULES_WRITE_BODIES, ...SIGNAL_HISTORY_WRITE_BODIES, ...MANAGEMENT_POLICY_WRITE_BODIES, ...EMERGENCY_POLICY_WRITE_BODIES, ...MESSAGE_LABEL_WRITE_BODIES, ...INBOX_WRITE_BODIES, ...ADMIN_IDEA_WRITE_BODIES, ...ADMIN_REVIEW_WRITE_BODIES, "opportunities.scanNow": ScanNowBody, "decisions.approve": ApproveBody, "decisions.reject": RejectBody, "decisions.cancel": CancelBody, "decisions.execute": ExecuteBody, "positions.exit": ExitBody, "positions.stop": StopBody, "orders.cancel": OrderCancelBody, "alerts.markRead": AlertMarkReadBody, ...CAPITAL_WRITE_BODIES, ...CONTRACT_WRITE_BODIES, ...TRADER_WRITE_BODIES, ...INTEGRATION_WRITE_BODIES, ...QUANT_WRITE_BODIES, ...QUANT_INTEL_WRITE_BODIES, ...NEWS_WRITE_BODIES, ...WEB_WRITE_BODIES, ...TELEGRAM_WRITE_BODIES, ...PANEL_WRITE_BODIES, ...AI_WRITE_BODIES, ...EXPERT_WRITE_BODIES, ...MARKETPLACE_WRITE_BODIES, ...OPS_WRITE_BODIES } as const;

const id = z.string().max(64);
export const ApprovalActionRelay = z.object({ decisionId: id, status: z.enum(["APPROVED", "REJECTED"]).optional() });
export const CancelRelay = z.object({ decisionId: id, result: z.enum(["CANCELLED", "INVALIDATED", "UNCHANGED"]) });
export const ExecuteRelay = z.object({ decisionId: id, mode: z.literal("PAPER"), simulated: z.literal(true), status: z.enum(["ORDER_OPEN", "PARTIALLY_FILLED", "FILLED"]), requestId: id, orderId: id, duplicate: z.boolean(), filledQuantity: z.string().max(40), reason: z.string().max(200).optional() });
const dec = z.string().max(40), src = z.enum(["FIXTURE", "LIVE", "HISTORICAL"]);
export const ExitRelay = z.object({ mode: z.literal("PAPER"), simulated: z.literal(true), positionId: id, orderId: id, status: z.enum(["FILLED", "PARTIALLY_FILLED", "ORDER_OPEN"]), quantity: dec, filledQuantity: dec, duplicate: z.boolean(), positionStatus: z.enum(["OPEN", "CLOSED"]), remainingQuantity: dec, price: z.object({ value: dec, source: src }).nullable() });
export const StopRelay = z.object({ mode: z.literal("PAPER"), simulated: z.literal(true), positionId: id, stopLoss: dec, previousStopLoss: dec, changed: z.boolean() });
export const OrderCancelRelay = z.object({ mode: z.literal("PAPER"), simulated: z.literal(true), orderId: id, status: z.string().max(30), filledQuantity: dec, changed: z.boolean(), positionKept: z.boolean() });
export const WRITE_RESPONSE_SCHEMAS = { ...BROKER_WRITE_RESPONSES, ...TRADING_MODE_WRITE_RESPONSES, ...TELEGRAM_LINK_WRITE_RESPONSES, ...AUTO_RULES_WRITE_RESPONSES, ...SIGNAL_HISTORY_WRITE_RESPONSES, ...MANAGEMENT_POLICY_WRITE_RESPONSES, ...EMERGENCY_POLICY_WRITE_RESPONSES, ...MESSAGE_LABEL_WRITE_RESPONSES, ...INBOX_WRITE_RESPONSES, ...ADMIN_IDEA_WRITE_RESPONSES, ...ADMIN_REVIEW_WRITE_RESPONSES, "opportunities.scanNow": ScanNowRelay, "decisions.approve": ApprovalActionRelay, "decisions.reject": ApprovalActionRelay, "decisions.cancel": CancelRelay, "decisions.execute": ExecuteRelay, "positions.exit": ExitRelay, "positions.stop": StopRelay, "orders.cancel": OrderCancelRelay, "alerts.markRead": AlertReadMarkerRelay, ...CAPITAL_WRITE_RESPONSES, ...CONTRACT_WRITE_RESPONSES, ...TRADER_WRITE_RESPONSES, ...INTEGRATION_WRITE_RESPONSES, ...QUANT_WRITE_RESPONSES, ...QUANT_INTEL_WRITE_RESPONSES, ...NEWS_WRITE_RESPONSES, ...WEB_WRITE_RESPONSES, ...TELEGRAM_WRITE_RESPONSES, ...PANEL_WRITE_RESPONSES, ...AI_WRITE_RESPONSES, ...EXPERT_WRITE_RESPONSES, ...MARKETPLACE_WRITE_RESPONSES, ...OPS_WRITE_RESPONSES } as const;
/** What the backend answers when an action is refused: the approval error code, its state, a bounded message and the names of the failed risk checks. Nothing else is forwarded. */
export const ApprovalErrorRelay = z.object({ error: z.string().max(40), state: z.string().max(40).optional(), message: z.string().max(200), reasons: z.array(z.string().max(80)).max(20).default([]) });
export const KNOWN_REFUSAL_CODES: readonly string[] = [...APPROVAL_ERROR_CODES, "VALIDATION", "NOT_FOUND", "FORBIDDEN", "RISK_BLOCKED", "EXECUTION_DISABLED", "CONFLICT", "STALE_DATA"];
