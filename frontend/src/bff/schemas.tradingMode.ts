/**
 * 0107 (3 Dec 2026): STRICT relay schemas for the trader's own Paper / Live mode selection (the API's /trading-mode routes).
 * 5 Dec 2026 (owner decision, per-trader live trading): the read admits an effective LIVE, computed by the server from every activation condition (packages/brokers/src/activation.ts);
 * LIVE is AVAILABLE only with no unmet gate. LIVE is selected through /brokers/mode (re-authentication and a typed confirmation), never here. The write body admits PAPER or LIVE so that a LIVE request reaches the API, which refuses it (403 LIVE_MODE_LOCKED) and records
 * the refusal in the audit log; nothing else (no user id, no flags) passes.
 */
import { z } from "zod";

const ts = z.string().max(40), txt = (n = 400) => z.string().max(n);
const GateId = z.enum(["OWNER_AUTHORISATION", "BROKER_WRITE_INTEGRATION", "SECURE_CREDENTIALS", "INDEPENDENT_LIVE_CONFIGURATION", "ACCOUNT_VERIFICATION", "TRADER_CONFIRMATION", "RISK_POLICY_APPROVAL", "AUDIT_LOGGING", "ORDER_PREVIEW", "KILL_SWITCH_VERIFICATION", "ACTIVATION_PROCEDURE"]);
const Gate = z.object({ id: GateId, label: txt(120), status: z.enum(["MET", "NOT_MET"]), detail: txt(300) });
const Selection = z.object({ version: z.number().int().nonnegative(), selectedAt: ts.nullable() });
export const TradingModeRelay = z.object({
  version: z.literal("trading-mode-v1"),
  requested: z.enum(["PAPER", "LIVE"]),
  effective: z.enum(["PAPER", "LIVE"]),
  selection: Selection,
  // while live is LOCKED, at least one gate is NOT_MET (the relay refuses a LOCKED answer with every gate met, and any AVAILABLE answer: no live mode exists in this build)
  live: z.object({ status: z.enum(["LOCKED", "AVAILABLE"]), reason: txt(300), gates: z.array(Gate).min(1).max(20), unmet: z.array(GateId).max(20) }).refine((l) => (l.status === "LOCKED") === (l.unmet.length > 0), "LOCKED exactly when a gate is unmet"),
  execution: z.object({ engine: z.literal("PAPER"), accounts: z.array(z.object({ name: txt(60), tradingMode: z.literal("paper") })).max(20), autoExecution: z.object({ enabled: z.boolean(), mode: z.literal("PAPER").nullable() }), environmentPaperOnly: z.boolean(), brokerOrders: z.boolean() }),
  consistent: z.boolean(),
  notes: z.array(txt(400)).max(10),
});
export const SetTradingModeBody = z.strictObject({ mode: z.enum(["PAPER", "LIVE"]), expectedVersion: z.number().int().min(0).max(1_000_000) });
export const SetTradingModeRelay = z.object({ requested: z.literal("PAPER"), effective: z.literal("PAPER"), selection: z.object({ version: z.number().int().positive(), selectedAt: ts }) });

export type TradingModeT = z.infer<typeof TradingModeRelay>; export type SetTradingModeT = z.infer<typeof SetTradingModeBody>; export type SetTradingModeResultT = z.infer<typeof SetTradingModeRelay>;
export const TRADING_MODE_RELAY_SCHEMAS = { "trader.tradingMode.get": TradingModeRelay } as const;
export const TRADING_MODE_WRITE_BODIES = { "trader.tradingMode.set": SetTradingModeBody } as const;
export const TRADING_MODE_WRITE_RESPONSES = { "trader.tradingMode.set": SetTradingModeRelay } as const;
