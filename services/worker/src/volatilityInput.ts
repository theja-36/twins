/**
 * B-13, completed in Phase 6 step 7: the reduce-only SHADOW's volatility input. It is the ratio of short-window to long-window historical volatility (options-analytics-v1) of the decision's own
 * underlying, taken from the owner feed's 15-minute bars. It is used only when those bars are FRESH by the freshness policy: a stale ratio is not an input, and the factor stays off (null). PURE except
 * for reading the file the caller names. Never throws; any problem gives null with a reason.
 */
import { readFileSync } from "node:fs";
import { assessFreshness, volatilityRatio, type Bar, type ExchangeCalendar } from "@twins/shared";

export const SHADOW_VOL_SHORT = 25, SHADOW_VOL_LONG = 250, NSE_SESSION_SECONDS = 375 * 60;
/** The feed path behind `TWINS_AGENT_OHLC_PROVIDER` (`file:<path>` or `reload:<path>`); anything else is no source. */
export const ohlcFeedPath = (spec: string | undefined): string | null => { const m = /^(?:file|reload):(.+)$/.exec(spec ?? ""); return m ? m[1]! : null; };
export function shadowVolatilityRatio(doc: unknown, underlying: string, now: Date, calendar: ExchangeCalendar): { ratio: number | null; reason: string | null } {
  const d = doc as { as_of?: unknown; series?: Record<string, { interval_seconds?: unknown; bars?: unknown }> } | null;
  const s = d?.series?.[underlying];
  if (!s || !Array.isArray(s.bars)) return { ratio: null, reason: `no bars for ${underlying}` };
  const fresh = assessFreshness({ kind: "PRICE_BARS_15M", asOf: typeof d?.as_of === "string" ? d.as_of : null, now, calendar });
  if (fresh.state !== "FRESH") return { ratio: null, reason: `bars ${fresh.state.toLowerCase()}: ${fresh.reason}` };
  const iv = typeof s.interval_seconds === "number" ? s.interval_seconds : NaN, ppy = iv > 0 && NSE_SESSION_SECONDS % iv === 0 ? 252 * (NSE_SESSION_SECONDS / iv) : NaN;
  const bars = (s.bars as Array<Record<string, unknown>>).slice(-5000).map((b): Bar => ({ t: String(b["t"] ?? ""), o: Number(b["o"]), h: Number(b["h"]), l: Number(b["l"]), c: Number(b["c"]) }));
  const r = volatilityRatio(bars, { short: SHADOW_VOL_SHORT, long: SHADOW_VOL_LONG, periodsPerYear: ppy });
  return { ratio: r.value, reason: r.reason };
}
export function shadowVolatilityFromFile(spec: string | undefined, underlying: string, now: Date, calendar: ExchangeCalendar): { ratio: number | null; reason: string | null } {
  const path = ohlcFeedPath(spec); if (!path) return { ratio: null, reason: "no OHLC feed configured" };
  try { return shadowVolatilityRatio(JSON.parse(readFileSync(path, "utf8")), underlying, now, calendar); } catch { return { ratio: null, reason: "the OHLC feed could not be read" }; }
}
