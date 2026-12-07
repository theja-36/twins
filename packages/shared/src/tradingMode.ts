/**
 * Trading mode selection (owner requirement, 3 Dec 2026; migration 0107). A trader sees "Paper Trading" and "Live Trading"; a selection must NEVER enable live trading.
 *
 * This module is PURE: it takes server facts and returns the trader's requested mode, the EFFECTIVE mode and the live activation gates, each MET or NOT_MET.
 * The effective mode is LIVE only when the trader requested LIVE AND every gate is MET; otherwise it is PAPER. The facts are computed on the server only
 * (environment guard verdict, the owner's authorisation record, capabilities this build has), never from anything a browser sends.
 * In this build no gate can be met for real (there is no broker order path, no live credential store, no live configuration), so the effective mode is always PAPER.
 */
export const TRADING_MODE_VERSION = "trading-mode-v1";
export type TradingModeName = "PAPER" | "LIVE";
export type LiveGateStatus = "MET" | "NOT_MET";

/** The live activation gates, in the order they are shown. Every one must be MET before a live mode could ever be effective. */
export const LIVE_GATES = [
  { id: "OWNER_AUTHORISATION", label: "Explicit owner authorisation", unmet: "The platform owner has not recorded an authorisation for live trading." },
  { id: "BROKER_WRITE_INTEGRATION", label: "Approved broker integration with write permission", unmet: "No broker integration with order-placement permission is approved; broker connections are read-only." },
  { id: "SECURE_CREDENTIALS", label: "Secure credential management", unmet: "No secure store for live broker credentials is configured; no live credentials are used." },
  { id: "INDEPENDENT_LIVE_CONFIGURATION", label: "Independent live configuration", unmet: "Every process runs in paper mode; a separate live configuration does not exist." },
  { id: "ACCOUNT_VERIFICATION", label: "Account and environment verification", unmet: "No live broker account or live environment has been verified." },
  { id: "TRADER_CONFIRMATION", label: "Explicit trader confirmation", unmet: "Live trading cannot be confirmed until the gates above are met." },
  { id: "RISK_POLICY_APPROVAL", label: "Risk policy approval for live trading", unmet: "No risk policy has been approved for live trading." },
  { id: "AUDIT_LOGGING", label: "Audit logging of live orders", unmet: "No audit trail for live orders has been built and verified." },
  { id: "ORDER_PREVIEW", label: "Order preview and confirmation", unmet: "No live order preview and confirmation step exists." },
  { id: "KILL_SWITCH_VERIFICATION", label: "Kill switch and emergency disable verified", unmet: "The kill switch and emergency disable have not been verified against a live order path." },
  { id: "ACTIVATION_PROCEDURE", label: "Documented activation procedure", unmet: "No documented and approved live activation procedure exists." },
] as const;
export type LiveGateId = (typeof LIVE_GATES)[number]["id"];

/** Server facts, one per gate (true = met). Anything not proven by the server is false. */
export type LiveGateFacts = Record<LiveGateId, boolean>;
/** The facts of this build: nothing is met. The API overrides only what it can read (the owner's record, the environment guard verdict). */
export const NO_LIVE_GATES_MET: LiveGateFacts = Object.fromEntries(LIVE_GATES.map((g) => [g.id, false])) as LiveGateFacts;

export interface LiveGateView { id: LiveGateId; label: string; status: LiveGateStatus; detail: string }
export interface TradingModeState {
  version: typeof TRADING_MODE_VERSION;
  requested: TradingModeName;
  effective: TradingModeName;
  live: { status: "LOCKED" | "AVAILABLE"; reason: string; gates: LiveGateView[]; unmet: LiveGateId[] };
}

export const LIVE_LOCKED_REASON = "Live trading is not yet authorised. TWINS is a paper-trading platform: every activation gate below must be met first, and none is today.";

/** The one computation. Fails closed: an unknown or missing fact is NOT_MET, and any NOT_MET gate makes the effective mode PAPER. */
export function computeTradingMode(input: { requested: TradingModeName | null | undefined; facts: Partial<LiveGateFacts> }): TradingModeState {
  const requested: TradingModeName = input.requested === "LIVE" ? "LIVE" : "PAPER";
  const gates: LiveGateView[] = LIVE_GATES.map((g) => {
    const met = input.facts[g.id] === true;
    return { id: g.id, label: g.label, status: met ? "MET" : "NOT_MET", detail: met ? "Met." : g.unmet };
  });
  const unmet = gates.filter((g) => g.status !== "MET").map((g) => g.id);
  const allMet = unmet.length === 0;
  return {
    version: TRADING_MODE_VERSION,
    requested,
    effective: requested === "LIVE" && allMet ? "LIVE" : "PAPER",
    live: { status: allMet ? "AVAILABLE" : "LOCKED", reason: allMet ? "Every live activation gate is met." : LIVE_LOCKED_REASON, gates, unmet },
  };
}

/** Whether a request to select LIVE may proceed. In this build it never may; the refusal names the unmet gates. */
export function liveSelectionRefusal(state: TradingModeState): { refused: true; reason: string; unmet: LiveGateId[] } | { refused: false } {
  return state.live.status === "LOCKED" ? { refused: true, reason: LIVE_LOCKED_REASON, unmet: state.live.unmet } : { refused: false };
}

/**
 * The trader's selected mode and the ACTUAL execution mode must agree. The actual mode is read from the execution side (the trader's accounts' trading_mode, the auto-execution rule's mode,
 * and the paper-only execution engine): consistent only when all of them are paper and the effective mode is PAPER.
 */
export function modesConsistent(state: TradingModeState, execution: { engine: "PAPER"; accountModes: readonly string[]; autoExecutionMode: "PAPER" | null }): boolean {
  return state.effective === "PAPER" && state.requested === "PAPER" && execution.engine === "PAPER" && execution.accountModes.every((m) => m === "paper") && (execution.autoExecutionMode === null || execution.autoExecutionMode === "PAPER");
}
