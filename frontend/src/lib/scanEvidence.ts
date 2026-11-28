import { formatIst } from "@/lib/format";

/**
 * A scan's recorded evidence for one instrument, read defensively (the relay passes `skipped` through as recorded) and put in plain words. This file CALCULATES NOTHING: every figure shown is one the
 * scanner stored. Anything missing or malformed is left out, never guessed.
 */
export interface EvidenceLines { reason: string; lines: string[] }
const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown, max = 80): string | null => (typeof v === "string" && v.length > 0 && v.length <= max ? v : null);
const fmt = (n: number): string => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const words = (code: string): string => code.replaceAll("_", " ").toLowerCase();
const SETUP: Record<string, string> = { BREAKOUT_LONG: "Breakout, long", BREAKDOWN_SHORT: "Breakdown, short", PULLBACK_LONG: "Pullback in an uptrend, long", REVERSAL_LONG: "Reversal, long", REVERSAL_SHORT: "Reversal, short", MOMENTUM_LONG: "Momentum, long", MOMENTUM_SHORT: "Momentum, short" };
const UNMET: Record<string, string> = {
  CLOSE_ABOVE_PRIOR_HIGH: "the close was not above the prior 20-bar high", CLOSE_BELOW_PRIOR_LOW: "the close was not below the prior 20-bar low", VOLUME_NOT_BELOW_CONFIRMATION: "volume was below the confirmation level",
  FAST_ABOVE_SLOW: "the 20-bar average was not above the 50-bar average", FAST_BELOW_SLOW: "the 20-bar average was not below the 50-bar average", CLOSE_ABOVE_FAST: "the close was not above the 20-bar average", CLOSE_BELOW_FAST: "the close was not below the 20-bar average",
  TOUCHED_FAST_MA_IN_PRIOR_BARS: "none of the three prior bars touched the 20-bar average", CLOSE_ABOVE_PRIOR_CLOSE: "the close was not above the prior close",
  BULLISH_PATTERN_ON_LAST_BAR: "no bullish reversal pattern on the last bar", BEARISH_PATTERN_ON_LAST_BAR: "no bearish reversal pattern on the last bar", RECENT_SWING_LOW: "no recent swing low", RECENT_SWING_HIGH: "no recent swing high",
  LOW_NEAR_SWING_LOW: "the low was not near the swing low", HIGH_NEAR_SWING_HIGH: "the high was not near the swing high", RSI_AT_MOST_40: "RSI was above 40", RSI_AT_LEAST_60: "RSI was below 60",
  RSI_BETWEEN_55_AND_75: "RSI was outside 55 to 75", RSI_BETWEEN_25_AND_45: "RSI was outside 25 to 45", CHANGE5_AT_LEAST_ATR: "the five-bar rise was less than one ATR", CHANGE5_AT_MOST_MINUS_ATR: "the five-bar fall was less than one ATR",
};
export const REASON_TEXT: Record<string, string> = {
  NO_DATA: "no price bars", STALE: "price bars too old", FROM_FUTURE: "price bars dated in the future", MALFORMED: "price bars were not valid", SYMBOL_MISMATCH: "price bars were for another instrument", PROVIDER_ERROR: "price bars could not be read",
  INSUFFICIENT_HISTORY: "not enough price history", NO_SETUP: "no setup found", REWARD_RISK_BELOW_MIN: "setup found, reward too small for the risk", BELOW_MIN_RANK: "setup found, ranked too low",
  OVER_SCAN_CAP: "setup found, over the limit of candidates per scan", REGIME_BLOCKED: "blocked by market conditions", INELIGIBLE: "not eligible for scanning", MARKET_CLOSED: "the market was closed", EVENT_WINDOW: "blocked by a scheduled event",
  // Phase 7 step 9 and F-1 (27 Nov 2026): the engine's newer reasons, in words
  FAMILY_DISABLED: "setup found, its strategy family is switched off", NO_JUSTIFIED_TARGET: "setup found, no target clear of the nearest opposing level", CORRELATED_HELD: "setup found, held: a closely correlated instrument already carries this exposure",
  TICK_ALIGNMENT_VOID: "setup found, void once its levels were put on the instrument's tick", SAME_EXPOSURE_MERGED: "setup found, merged into another setup on the same bar with the same entry and stop",
};

/** The plain-language lines for one skipped instrument. `reason` is always given; `lines` is empty when the scan recorded no evidence (scans made before evidence was recorded). */
export function evidenceLines(skip: unknown): EvidenceLines | null {
  const s = rec(skip), underlying = s ? str(s["underlying"], 20) : null, reason = s ? str(s["reason"], 40) : null;
  if (!s || !underlying || !reason) return null;
  const ev = rec(s["evidence"]), lines: string[] = [];
  const setup = ev ? rec(ev["setup"]) : null, rr = ev ? rec(ev["rewardRisk"]) : null, rank = ev ? rec(ev["rank"]) : null, evaln = ev ? rec(ev["evaluation"]) : null, series = ev ? rec(ev["series"]) : null;
  if (setup) {
    const entry = num(setup["entry"]), stop = num(setup["stop"]), risk = num(setup["riskPerUnit"]), targets = Array.isArray(setup["targets"]) ? (setup["targets"] as unknown[]).map(num).filter((x): x is number => x !== null) : [];
    const name = SETUP[str(setup["setup"], 30) ?? ""] ?? words(str(setup["setup"], 30) ?? "setup");
    if (entry !== null && stop !== null) lines.push(`${name}. Entry ${fmt(entry)}, stop-loss ${fmt(stop)}${targets.length ? `, targets ${targets.map(fmt).join(" / ")}` : ""}${risk !== null ? ` (risk ${fmt(risk)} per unit)` : ""}.`);
    if (setup["volumeConfirmed"] === null) lines.push("Volume could not confirm it: this instrument reports no volume.");
  }
  if (rr) {
    const min = num(rr["minRewardRisk"]), structural = num(rr["structuralRewardRisk"]), target = num(rr["targetRewardRisk"]), barrier = rec(rr["barrier"]), level = barrier ? num(barrier["level"]) : null, at = barrier ? str(barrier["swingAt"], 40) : null;
    if (level !== null && structural !== null && min !== null) lines.push(`The nearest opposing level is ${fmt(level)}${at ? ` (formed ${formatIst(at)})` : ""}. That leaves ${structural} times the risk; the minimum is ${min}.`);
    else if (structural !== null && min !== null) lines.push(`Reward is ${structural} times the risk; the minimum is ${min}.`);
    if (target !== null && level !== null) lines.push(`The target itself is ${target} times the risk, but the level above sits before it.`);
  }
  if (rank) { const score = num(rank["score"]), min = num(rank["minimum"]); if (score !== null && min !== null) lines.push(`Rank ${score} (minimum ${min}).`); }
  if (evaln && Array.isArray(evaln["rules"])) {
    const rules = (evaln["rules"] as unknown[]).map(rec).filter((r): r is Record<string, unknown> => r !== null && Array.isArray(r["unmet"]) && typeof r["setup"] === "string")
      .map((r) => ({ setup: r["setup"] as string, unmet: (r["unmet"] as unknown[]).filter((u): u is string => typeof u === "string").slice(0, 6) })).filter((r) => r.unmet.length > 0).sort((a, b) => a.unmet.length - b.unmet.length);
    for (const r of rules.slice(0, 7)) lines.push(`${SETUP[r.setup] ?? words(r.setup)}: ${r.unmet.map((u) => UNMET[u] ?? words(u)).join("; ")}.`);
  }
  if (series) {
    const bars = num(series["bars"]), last = str(series["lastBarAt"], 40), provider = str(series["provider"], 80), asOf = str(series["providerAsOf"], 40), sha = str(series["seriesSha256"], 64), interval = num(series["intervalSeconds"]);
    if (bars !== null && last) lines.push(`Read ${bars} ${interval !== null && interval % 60 === 0 ? `${interval / 60}-minute ` : ""}bars, the last starting ${formatIst(last)}${provider ? `, from ${provider.replace(/^file:/, "")}` : ""}${asOf ? ` (snapshot of ${formatIst(asOf)})` : ""}${sha ? `. Fingerprint ${sha.slice(0, 12)}…` : "."}`);
  }
  return { reason: `${underlying}: ${REASON_TEXT[reason] ?? words(reason)}`, lines };
}
