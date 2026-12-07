/**
 * Whether the equity-signal path may fetch market bars from an EXTERNAL provider (Yahoo Finance) before validating a Telegram signal.
 *
 * Full-platform audit, 26 Nov 2026: the persistent instance's `jobs` table showed two `market_bars` jobs (21 Nov 22:05 and 25 Nov 23:42 UTC) in which
 * the worker called Yahoo Finance for a Telegram "signal" - an external provider call nobody had approved (the launcher keeps the scheduler off for
 * exactly this reason). It is now OFF unless the operator sets `TWINS_SIGNAL_MARKET_REFRESH=yahoo`. With it off, validation runs on whatever market
 * context is already stored; missing bars are reported as missing (the validation never invents them), so a signal without context stays unvalidated.
 *
 * Strict: anything other than unset, empty, `off` or `yahoo` stops the worker at start-up, so a typo never silently enables an external call.
 */
export const SIGNAL_MARKET_REFRESH_ENV = "TWINS_SIGNAL_MARKET_REFRESH";
export type SignalMarketRefresh = "off" | "yahoo";

export class SignalMarketRefreshConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SignalMarketRefreshConfigError";
  }
}

export function loadSignalMarketRefresh(env: Record<string, string | undefined>): SignalMarketRefresh {
  const raw = env[SIGNAL_MARKET_REFRESH_ENV];
  if (raw === undefined || raw === "" || raw === "off") return "off";
  if (raw === "yahoo") return "yahoo";
  throw new SignalMarketRefreshConfigError(`${SIGNAL_MARKET_REFRESH_ENV} must be off or yahoo`);
}
