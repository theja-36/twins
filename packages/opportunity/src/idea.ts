import { createHash } from "node:crypto";
import type { OhlcSeries } from "@twins/agents";
import { clusterCorrelated, returnsCorrelation, type ActivePeer, type Correlation } from "./correlation";
import { evidenceBalance, justifyLevels, multiTimeframe } from "./evidence";
import { STRATEGY_FAMILIES, isStrategyFamilyId, type StrategyFamilyId } from "./families";
import { screenRewardRisk } from "./screen";
import { DEFAULT_SETUP_POLICY } from "./setups";
import type { OpportunityConfig } from "./config";

/**
 * Phase 7 step 9, GR-04: an ADMINISTRATOR'S IDEA, the third origin, kept apart from the other two (a Telegram claim and the scanner's own discovery). PURE.
 * An idea passes the SAME structural rules as a scanner candidate before it can exist:
 *  - a protective stop on the losing side of the entry, and an invalidation level at or beyond it;
 *  - targets on the profit side, moving away from the entry;
 *  - the minimum reward:risk of the scanner's screen, measured on the WORST entry of the stated range;
 *  - when the feed's bars for the instrument are fresh: the same reward:risk screen against STRUCTURE (an opposing swing in the way refuses it), plus the multi-timeframe reading, the level justification and
 *    the correlation with active candidates, all recorded as evidence. Without fresh bars those checks are MISSING evidence, never a pass.
 * Then it is a NEW candidate like any other: revalidated, researched and put through the risk preflight by the same code. Nothing here sizes, approves or orders anything, and an idea is not ranked by the scanner's model.
 */
export const ADMIN_IDEA_POLICY_VERSION = "admin-idea-v1";
export const IDEA_TIMEFRAMES = ["INTRADAY", "POSITIONAL", "SCALPING"] as const;
export const IDEA_ENTRY_KINDS = ["at", "above", "below", "range"] as const;
export interface AdminIdeaInput {
  underlying: string; exchange: string; side: "BUY" | "SELL"; entryKind: (typeof IDEA_ENTRY_KINDS)[number]; entryLow: number; entryHigh: number; stopLoss: number; targets: number[];
  invalidationPrice: number; invalidationCondition: string; thesis: string; timeframe: (typeof IDEA_TIMEFRAMES)[number]; ttlMinutes: number; family: StrategyFamilyId | null;
}
const SYM = /^[A-Z0-9&_-]{1,20}$/, EXCH = /^[A-Z]{2,10}$/, CTRL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const fin = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const r2 = (x: number): number => Math.round(x * 100) / 100;

/** Shape and type checks on what the client sent. Returns the problems as `field:CODE`; never throws and never calls a method on an unchecked value. */
export function parseAdminIdea(b: Record<string, unknown>): { ok: true; idea: AdminIdeaInput } | { ok: false; problems: string[] } {
  const p: string[] = [], str = (k: string) => (typeof b[k] === "string" ? (b[k] as string).trim() : null);
  const underlying = str("underlying")?.toUpperCase() ?? null, exchange = (str("exchange") ?? "NSE").toUpperCase();
  if (!underlying || !SYM.test(underlying)) p.push("underlying:INVALID");
  if (!EXCH.test(exchange)) p.push("exchange:INVALID");
  const side = b["side"]; if (side !== "BUY" && side !== "SELL") p.push("side:INVALID");
  const entryKind = b["entryKind"]; if (!(IDEA_ENTRY_KINDS as readonly unknown[]).includes(entryKind)) p.push("entryKind:INVALID");
  for (const k of ["entryLow", "entryHigh", "stopLoss", "invalidationPrice"]) if (!fin(b[k]) || (b[k] as number) <= 0) p.push(`${k}:INVALID`);
  const targets = b["targets"];
  if (!Array.isArray(targets) || targets.length < 1 || targets.length > 3 || !targets.every((t) => fin(t) && t > 0)) p.push("targets:INVALID");
  const thesis = str("thesis"), cond = str("invalidationCondition");
  if (!thesis || thesis.length < 20 || thesis.length > 1000 || CTRL.test(thesis)) p.push("thesis:LENGTH_20_TO_1000");
  if (!cond || cond.length < 10 || cond.length > 300 || CTRL.test(cond)) p.push("invalidationCondition:LENGTH_10_TO_300");
  const timeframe = b["timeframe"]; if (!(IDEA_TIMEFRAMES as readonly unknown[]).includes(timeframe)) p.push("timeframe:INVALID");
  const ttl = b["ttlMinutes"]; if (!Number.isInteger(ttl) || (ttl as number) < 5 || (ttl as number) > 10_080) p.push("ttlMinutes:5_TO_10080");
  const fam = b["family"]; if (fam !== undefined && fam !== null && !(typeof fam === "string" && isStrategyFamilyId(fam))) p.push("family:INVALID");
  if (p.length) return { ok: false, problems: p };
  return { ok: true, idea: { underlying: underlying ?? "", exchange, side: side as "BUY" | "SELL", entryKind: entryKind as AdminIdeaInput["entryKind"], entryLow: b["entryLow"] as number, entryHigh: b["entryHigh"] as number, stopLoss: b["stopLoss"] as number,
    targets: [...(targets as number[])], invalidationPrice: b["invalidationPrice"] as number, invalidationCondition: cond ?? "", thesis: thesis ?? "", timeframe: timeframe as AdminIdeaInput["timeframe"], ttlMinutes: ttl as number, family: (fam ?? null) as StrategyFamilyId | null } };
}

/** The structural rules every candidate meets, on the stated levels alone (no market data needed). Problems as `field:CODE`. */
export function checkAdminIdeaLevels(i: AdminIdeaInput, minRewardRisk: number): { problems: string[]; worstEntry: number; rewardRisk: number | null } {
  const p: string[] = [], long = i.side === "BUY";
  if (i.entryLow > i.entryHigh) p.push("entry:LOW_ABOVE_HIGH");
  if (i.entryKind === "at" && i.entryLow !== i.entryHigh) p.push("entry:AT_NEEDS_ONE_PRICE");
  const worst = long ? i.entryHigh : i.entryLow; // the entry that gives the most risk and the least reward
  if (long ? !(i.stopLoss < i.entryLow) : !(i.stopLoss > i.entryHigh)) p.push("stopLoss:NOT_PROTECTIVE");
  if (long ? !(i.invalidationPrice <= i.entryLow) : !(i.invalidationPrice >= i.entryHigh)) p.push("invalidationPrice:WRONG_SIDE");
  if (long ? i.invalidationPrice < i.stopLoss : i.invalidationPrice > i.stopLoss) p.push("invalidationPrice:BEYOND_STOP"); // the thesis must be void no later than the stop is hit
  if (!i.targets.every((t) => (long ? t > i.entryHigh : t < i.entryLow))) p.push("targets:NOT_ON_PROFIT_SIDE");
  if (!i.targets.every((t, k) => { const prev = i.targets[k - 1]; return prev === undefined || (long ? t > prev : t < prev); })) p.push("targets:NOT_MOVING_AWAY");
  const risk = Math.abs(worst - i.stopLoss), ref = i.targets[1] ?? i.targets[0] ?? worst, reward = long ? ref - worst : worst - ref;
  const rr = risk > 0 && reward > 0 ? r2(reward / risk) : null;
  if (minRewardRisk > 0 && (rr === null || rr + 1e-9 < minRewardRisk)) p.push(`rewardRisk:BELOW_${minRewardRisk}`);
  return { problems: p, worstEntry: worst, rewardRisk: rr };
}

export interface IdeaMarket { series: OhlcSeries | null; seriesProblem: string | null; peers: ReadonlyMap<string, OhlcSeries>; active: readonly ActivePeer[] }
export interface AdminIdeaDraft {
  dedupeKey: string; underlying: string; exchange: string; side: "BUY" | "SELL"; entryKind: AdminIdeaInput["entryKind"]; entryLow: number; entryHigh: number; stopLoss: number; targets: number[];
  invalidation: { price: number; breachWhen: "BELOW" | "ABOVE"; condition: string }; setup: string; thesis: string; timeframe: string; evidence: unknown[]; missingInformation: string[];
  provenance: { authorUserId: string; submittedAt: string; policyVersion: string; via: "admin-api" }; createdAt: Date; expiresAt: Date; validationStatus: "UNVERIFIED" | "PARTIALLY_VERIFIED";
}
const COARSE: Record<StrategyFamilyId, string> = { TREND_BREAKOUT: "BREAKOUT", TREND_PULLBACK: "OTHER", MEAN_REVERSION: "REVERSAL", MOMENTUM: "MOMENTUM" };
/** One idea per author, instrument, side, levels and UTC day: submitting the same idea twice the same day is a duplicate, never a second candidate. */
export function adminIdeaKey(authorUserId: string, i: AdminIdeaInput, now: Date): string {
  return createHash("sha256").update(["admin-idea", ADMIN_IDEA_POLICY_VERSION, authorUserId, i.exchange, i.underlying, i.side, i.entryKind, i.entryLow, i.entryHigh, i.stopLoss, i.targets.join(","), now.toISOString().slice(0, 10)].join("|")).digest("hex");
}

/**
 * Builds the candidate from a parsed idea, or refuses it with the rules it broke. `market` is what the feed holds for the instrument (null bars, with the reason, when it holds nothing fresh).
 * REFUSED for: any level rule; the structural reward:risk screen when fresh bars exist and an opposing swing is in the way.
 */
export function evaluateAdminIdea(i: AdminIdeaInput, o: { authorUserId: string; now: Date; config: Pick<OpportunityConfig, "minRewardRisk" | "structureLookbackBars" | "confluenceTimeframesSeconds" | "correlationThreshold" | "correlationMinOverlap">; market: IdeaMarket }):
  { ok: true; draft: AdminIdeaDraft } | { ok: false; problems: string[] } {
  const lv = checkAdminIdeaLevels(i, o.config.minRewardRisk);
  if (lv.problems.length) return { ok: false, problems: lv.problems };
  const long = i.side === "BUY", signalLike = { setup: "PULLBACK_LONG" as const, side: i.side, entry: lv.worstEntry, stop: i.stopLoss, targets: i.targets, riskPerUnit: Math.abs(lv.worstEntry - i.stopLoss),
    invalidation: { price: i.invalidationPrice, breachWhen: long ? "BELOW" as const : "ABOVE" as const, condition: i.invalidationCondition } };
  const missing: string[] = [], evidence: unknown[] = [];
  const s = o.market.series;
  let balance;
  if (s) {
    const screen = screenRewardRisk(signalLike, s, { minRewardRisk: o.config.minRewardRisk, lookbackBars: o.config.structureLookbackBars, swingK: DEFAULT_SETUP_POLICY.swingK });
    if (!screen.passed) return { ok: false, problems: [`structure:${screen.reason}${screen.barrier ? `_AT_${screen.barrier.level}` : ""}`] }; // the same screen a scanner candidate must pass
    const mtf = multiTimeframe(s, o.config.confluenceTimeframesSeconds), levels = { ...justifyLevels(signalLike, s, { lookbackBars: o.config.structureLookbackBars, swingK: DEFAULT_SETUP_POLICY.swingK }), entry: { price: lv.worstEntry, basis: "ADMIN_STATED" as const, detail: "the worst entry of the stated range" }, stop: { price: i.stopLoss, basis: "ADMIN_STATED" as const, condition: i.invalidationCondition, validated: false as const } };
    const memo = new Map<string, Correlation | null>(), corr = (a: string, b: string) => { const k = [a, b].sort().join("|"); if (!memo.has(k)) { const sa = a === i.underlying ? s : o.market.peers.get(a), sb = b === i.underlying ? s : o.market.peers.get(b); memo.set(k, sa && sb ? returnsCorrelation(sa, sb, o.config.correlationMinOverlap) : null); } return memo.get(k) ?? null; };
    const [c] = clusterCorrelated([{ key: "idea", underlying: i.underlying, side: i.side, score: 0 }], o.market.active, corr, { threshold: o.config.correlationThreshold, minOverlap: o.config.correlationMinOverlap });
    const link = c && (c.activePeers.length || c.oppositeSide.length) ? { ...c, heldBy: null } : null; // an idea is the administrator's deliberate choice: a correlated exposure is CONTRADICTING evidence, never a silent hold
    const htf = mtf.combined, want = long ? "BULLISH" : "BEARISH", against = long ? "BEARISH" : "BULLISH";
    const factors = htf === want ? [{ code: "HTF_ALIGNED", points: 0, note: "the higher-timeframe trend agrees with the side" }] : htf === against ? [{ code: "HTF_OPPOSED", points: 0, note: "the higher-timeframe trend is against the side" }] : [];
    balance = evidenceBalance({ side: i.side, rank: { factors: [], missing: htf === "UNKNOWN" ? ["HTF_TREND_UNAVAILABLE"] : [] }, screen, mtf, levels, correlation: link });
    for (const f of factors) (f.code === "HTF_ALIGNED" ? balance.supporting : balance.contradicting).push({ ...f, points: null });
    balance.counts = { supporting: balance.supporting.length, contradicting: balance.contradicting.length, neutral: balance.neutral.length, missing: balance.missing.length };
    evidence.push({ kind: "reward_risk_screen", ...screen }, mtf, levels, ...(link ? [{ kind: "correlated_candidates", method: "pearson-log-returns-v1", threshold: o.config.correlationThreshold, minOverlap: o.config.correlationMinOverlap, held: [], activePeers: link.activePeers, oppositeSide: link.oppositeSide }] : []));
  } else {
    missing.push("structureCheck", "multiTimeframe", "correlation");
    balance = evidenceBalance({ side: i.side, rank: { factors: [], missing: [`STRUCTURE_UNCHECKED: ${o.market.seriesProblem ?? "no bars"}`] }, screen: null });
  }
  const family = i.family ? STRATEGY_FAMILIES.find((f) => f.id === i.family) ?? null : null;
  if (!family) missing.push("strategyFamily");
  evidence.unshift({ kind: "admin_idea", policy: ADMIN_IDEA_POLICY_VERSION, origin: "ADMIN_IDEA", authorUserId: o.authorUserId, statedRewardRisk: lv.rewardRisk, worstEntry: lv.worstEntry, minRewardRisk: o.config.minRewardRisk, ranked: false,
    note: "An administrator's own idea. It went through the same level rules and (with fresh bars) the same structure screen as a scanner candidate, and it is researched and risk-checked like any other." });
  if (family) evidence.push({ kind: "strategy_family", registry: "strategy-families-v1", family: family.id, label: family.label, thesis: family.thesis, invalidation: family.invalidation, calibrated: false, backtested: false, statedBy: "administrator" });
  evidence.push(balance, { kind: "stop_loss", basis: "price", derivedFrom: "administrator", validated: false, note: "stated by the administrator; independent validation is required before qualification" });
  return { ok: true, draft: {
    dedupeKey: adminIdeaKey(o.authorUserId, i, o.now), underlying: i.underlying, exchange: i.exchange, side: i.side, entryKind: i.entryKind, entryLow: i.entryLow, entryHigh: i.entryHigh, stopLoss: i.stopLoss, targets: [...i.targets],
    invalidation: signalLike.invalidation, setup: family ? COARSE[family.id] : "OTHER", thesis: i.thesis, timeframe: i.timeframe, evidence, missingInformation: missing,
    provenance: { authorUserId: o.authorUserId, submittedAt: o.now.toISOString(), policyVersion: ADMIN_IDEA_POLICY_VERSION, via: "admin-api" }, createdAt: o.now, expiresAt: new Date(o.now.getTime() + i.ttlMinutes * 60_000),
    validationStatus: s ? "PARTIALLY_VERIFIED" : "UNVERIFIED",
  } };
}
