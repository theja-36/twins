/**
 * THE per-trader live activation rule (owner decision, 5 Dec 2026). PURE: server facts in, verdict out. The EFFECTIVE mode is LIVE only when EVERY condition holds; otherwise PAPER.
 *   MASTER_SWITCH       the server's master switch is on (liveAllowed from packages/config/src/liveGuard.ts; off by default)
 *   TRADER_SELECTED     the trader's own latest selection is LIVE (made with re-authentication and a typed confirmation, recorded append-only)
 *   BROKER_VERIFIED     that selection's broker connection is VERIFIED
 *   SESSION_VALID       the connection's broker session exists and has not expired
 *   KILL_SWITCH_OFF     the platform kill switch is inactive (read fail-closed: unreadable = active)
 *   LIMITS_CONFIGURED   the trader's live limits exist (daily loss limit, max order value, max open positions)
 *   VAULT_CONFIGURED    the server can open sealed credentials (a key ring is configured)
 * Switching back to PAPER is never conditional: a PAPER selection is effective at once.
 */
export const LIVE_CONDITIONS = ["MASTER_SWITCH", "TRADER_SELECTED", "BROKER_VERIFIED", "SESSION_VALID", "KILL_SWITCH_OFF", "LIMITS_CONFIGURED", "VAULT_CONFIGURED"] as const;
export type LiveCondition = (typeof LIVE_CONDITIONS)[number];
export interface ActivationFacts {
  masterSwitch: boolean; requested: "PAPER" | "LIVE";
  connection: { status: string; sessionExpiresAt: string | null; hasSession: boolean } | null;
  killSwitchActive: boolean; limitsConfigured: boolean; vaultConfigured: boolean; now: Date;
}
export interface Activation { effective: "PAPER" | "LIVE"; requested: "PAPER" | "LIVE"; conditions: Array<{ id: LiveCondition; met: boolean }>; unmet: LiveCondition[] }
export function computeLiveActivation(f: ActivationFacts): Activation {
  const exp = f.connection?.sessionExpiresAt ? Date.parse(f.connection.sessionExpiresAt) : Number.NaN;
  const met: Record<LiveCondition, boolean> = {
    MASTER_SWITCH: f.masterSwitch === true, TRADER_SELECTED: f.requested === "LIVE", BROKER_VERIFIED: f.connection?.status === "VERIFIED",
    SESSION_VALID: !!f.connection && f.connection.hasSession && Number.isFinite(exp) && exp > f.now.getTime(), KILL_SWITCH_OFF: f.killSwitchActive === false,
    LIMITS_CONFIGURED: f.limitsConfigured === true, VAULT_CONFIGURED: f.vaultConfigured === true,
  };
  const conditions = LIVE_CONDITIONS.map((id) => ({ id, met: met[id] })), unmet = conditions.filter((c) => !c.met).map((c) => c.id);
  return { effective: unmet.length === 0 ? "LIVE" : "PAPER", requested: f.requested, conditions, unmet };
}
/** The 0107 eleven-gate view (GET /trading-mode) derived from the activation, so both reads agree on the effective mode. */
export function legacyGateFacts(a: Activation): Record<string, boolean> {
  const m = (id: LiveCondition): boolean => a.conditions.find((c) => c.id === id)?.met === true, all = a.unmet.length === 0;
  return { OWNER_AUTHORISATION: m("MASTER_SWITCH"), BROKER_WRITE_INTEGRATION: m("BROKER_VERIFIED"), SECURE_CREDENTIALS: m("VAULT_CONFIGURED") && m("SESSION_VALID"), INDEPENDENT_LIVE_CONFIGURATION: m("MASTER_SWITCH"),
    ACCOUNT_VERIFICATION: m("BROKER_VERIFIED"), TRADER_CONFIRMATION: m("TRADER_SELECTED"), RISK_POLICY_APPROVAL: m("LIMITS_CONFIGURED"), AUDIT_LOGGING: all, ORDER_PREVIEW: all, KILL_SWITCH_VERIFICATION: m("KILL_SWITCH_OFF"), ACTIVATION_PROCEDURE: all };
}
