/**
 * The single shared LIVE_TRADING guard (Stage 1 / Safety Core), and since the owner's decision of 5 December 2026 the platform's LIVE MASTER SWITCH.
 *
 * Every TWINS process calls enforceLiveTradingGuard() as its first statement: a MALFORMED configuration refuses to start (exit 81).
 * Owner decision, 5 December 2026: each trader connects their own broker and chooses Paper or Live; the server holds one master switch, OFF by default,
 * that the owner turns on at deploy time. The switch is LIVE_TRADING:
 *   LIVE_TRADING  unset or exactly "false"  -> well-formed, live OFF (every trader is paper, whatever they selected).
 *                 exactly "true"            -> well-formed, live ALLOWED for traders who opt in AND meet every other activation condition
 *                                              (packages/brokers/src/activation.ts): their own explicit LIVE selection, a verified broker connection
 *                                              with a valid session, the platform kill switch off, their live limits configured.
 *                 anything else ("", "TRUE", "1", " true", "yes") -> REFUSED: fail closed on ambiguity, exactly as before.
 *   TRADING_MODE  must be unset, "paper" or "shadow" (the paper engine's process mode; per-trader live does not use it). "live" or anything else is refused.
 *
 * `liveAllowed` is true only for a well-formed verdict with LIVE_TRADING exactly "true". There is still no override parameter or bypass flag: other
 * environment names (TWINS_ALLOW_LIVE, LIVE_GATE, ...) are ignored.
 * `assertLiveTradingDisabled` keeps its strict meaning (paper-only code paths: it refuses a malformed value AND a switched-on master switch).
 *
 * The same rules are implemented for the Python capture client in services/telegram-capture/twins_capture/liveguard.py;
 * tests/fixtures/liveGuard/contract.json is the shared conformance table both implementations must satisfy.
 * Messages carry reason codes only, never an environment value.
 */

export const LIVE_GUARD_EXIT_CODE = 81;

export type LiveGuardReason = "live_trading_malformed" | "trading_mode_not_permitted";

export interface LiveGuardVerdict {
  ok: boolean;
  reasons: LiveGuardReason[];
  /** The master switch: true only when the verdict is ok AND LIVE_TRADING is exactly "true". */
  liveAllowed: boolean;
}

type Env = Record<string, string | undefined>;

export function evaluateLiveGuard(env: Env = process.env): LiveGuardVerdict {
  const reasons: LiveGuardReason[] = [];
  const live = env["LIVE_TRADING"];
  if (live !== undefined && live !== "false" && live !== "true") reasons.push("live_trading_malformed");
  const mode = env["TRADING_MODE"];
  if (mode !== undefined && mode !== "paper" && mode !== "shadow") reasons.push("trading_mode_not_permitted");
  const ok = reasons.length === 0;
  return { ok, reasons, liveAllowed: ok && live === "true" };
}

/** The master switch alone: true only for a well-formed environment with LIVE_TRADING exactly "true". */
export const liveMasterSwitchOn = (env: Env = process.env): boolean => evaluateLiveGuard(env).liveAllowed;

/** For paper-only tools (demo, canary): refuses a malformed environment AND a switched-on master switch. Reason codes only. */
export function evaluatePaperOnlyGuard(env: Env = process.env): { ok: boolean; reasons: string[] } {
  const v = evaluateLiveGuard(env);
  const reasons: string[] = [...v.reasons];
  if (v.liveAllowed) reasons.unshift("live_trading_not_false");
  return { ok: reasons.length === 0, reasons };
}

export class LiveGuardError extends Error {
  constructor(
    readonly processName: string,
    readonly reasons: readonly string[],
  ) {
    super(`LIVE_TRADING guard refused ${processName}: ${reasons.join(",")}`);
    this.name = "LiveGuardError";
  }
}

/** Throws LiveGuardError unless the environment is provably non-live (well-formed AND the master switch off). For paper-only code paths. */
export function assertLiveTradingDisabled(processName: string, env: Env = process.env): void {
  const verdict = evaluatePaperOnlyGuard(env);
  if (!verdict.ok) throw new LiveGuardError(processName, verdict.reasons);
}

/** Throws LiveGuardError unless the environment is well-formed (the master switch may be on or off). */
export function assertLiveGuardWellFormed(processName: string, env: Env = process.env): void {
  const verdict = evaluateLiveGuard(env);
  if (!verdict.ok) throw new LiveGuardError(processName, verdict.reasons);
}

export interface EnforceOptions {
  env?: Env;
  exit?: (code: number) => never;
  write?: (line: string) => void;
}

/** Process-entry form: on a malformed environment writes ONE content-free JSON line to stderr and exits with LIVE_GUARD_EXIT_CODE. */
export function enforceLiveTradingGuard(processName: string, options: EnforceOptions = {}): void {
  const verdict = evaluateLiveGuard(options.env ?? process.env);
  if (verdict.ok) return;
  const write = options.write ?? ((line: string) => void process.stderr.write(line));
  const exit = options.exit ?? ((code: number) => process.exit(code));
  write(`${JSON.stringify({ level: "fatal", event: "live_guard.refused", process: processName, reasons: verdict.reasons })}\n`);
  exit(LIVE_GUARD_EXIT_CODE);
}
