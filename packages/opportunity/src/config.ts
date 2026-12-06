import { createHash } from "node:crypto";
import { STRATEGY_FAMILY_IDS, isStrategyFamilyId, type StrategyFamilyId } from "./families";
import { loadLearnedRulesMode, type LearnedRulesMode } from "./learnedRules";
/**
 * Independent Opportunity Engine configuration (Stage 05). Strict: a malformed value THROWS (start-up fails closed). DISABLED by default, and an empty universe scans nothing.
 * The data-source label is the operator's declaration of what the configured provider is; the only providers that exist today are in-memory and file snapshots, so the default is FIXTURE.
 */
export const OPPORTUNITY_CONFIG_VERSION = "opportunity-config-v1";
export type OpportunityDataSource = "FIXTURE" | "LIVE" | "HISTORICAL";
export interface OpportunityConfig {
  enabled: boolean;
  /** Underlyings to scan, upper case. Empty means nothing is scanned (reported as UNAVAILABLE, never as an empty success). */
  universe: readonly string[];
  exchange: string;
  dataSource: OpportunityDataSource;
  /** A series whose newest bar is older than this is STALE and skipped. */
  maxBarAgeMinutes: number;
  /** Higher timeframes (seconds) built by resampling the provider's series, used for multi-timeframe confluence. */
  confluenceTimeframesSeconds: readonly number[];
  candidateTtlMinutes: number;
  maxCandidatesPerScan: number;
  /** Candidates ranked below this are recorded as skipped, not created. */
  minRankScore: number;
  researchMaxAttempts: number;
  researchBatchSize: number;
  /** An IN_RESEARCH candidate untouched for this long is treated as abandoned and released. */
  researchLeaseMinutes: number;
  /** A price older than this cannot revalidate a candidate. */
  maxPriceAgeMinutes: number;
  /** Reward:risk screen against structure (M16-08): the minimum reward, in multiples of the risk, that is open between the entry and the reference target. 0 switches the screen off. */
  minRewardRisk: number;
  /** Bars of history searched for opposing swing levels by that screen. */
  structureLookbackBars: number;
  /** A high-impact event closer than this many minutes stops the scan (needs a calendar source). */
  eventBlockMinutes: number;
  /** Phase 7 step 9: the strategy families the scan may propose (the registry in families.ts). A setup of a family not listed is recorded as skipped (FAMILY_DISABLED). */
  families: readonly StrategyFamilyId[];
  /** GR-03: two proposals on the same side of instruments whose measured return correlation is at least this are one exposure; the weaker is held. 0 switches the check off. */
  correlationThreshold: number;
  /** The fewest common one-bar returns a correlation is measured on; fewer gives no figure (and so no link). */
  correlationMinOverlap: number;
  /**
   * V-2 interim (27 Nov 2026, OWNER TO CONFIRM): the first target's reward:risk. The risk engine judges a candidate's FIRST target against the trader's minimum (1.5 by default),
   * so a 1R first target is always refused there. The ladder is [first, max(2, first + 0.5), max(3, first + 1.5)], and after the tick alignment the first target is kept at or above this.
   */
  firstTargetR: number;
  /** 5 Dec 2026 (TWINS_OPPORTUNITY_LEARNED_RULES): how the VALIDATED rules of the ACTIVE learned rule set are used: off, boost (default: a matching setup is ranked up and names the rule) or require (with an active set, only setups a rule backs are proposed). Absent = boost. */
  learnedRules?: LearnedRulesMode;
}
export const DEFAULT_OPPORTUNITY_CONFIG: OpportunityConfig = {
  enabled: false, universe: [], exchange: "NSE", dataSource: "FIXTURE", maxBarAgeMinutes: 30, confluenceTimeframesSeconds: [3600], candidateTtlMinutes: 240,
  maxCandidatesPerScan: 10, minRankScore: 40, researchMaxAttempts: 3, researchBatchSize: 5, researchLeaseMinutes: 15, maxPriceAgeMinutes: 10, minRewardRisk: 1.5, structureLookbackBars: 60, eventBlockMinutes: 30,
  families: STRATEGY_FAMILY_IDS, correlationThreshold: 0.8, correlationMinOverlap: 60, firstTargetR: 1.5,
};
const bool = (n: string, v: string | undefined, d: boolean): boolean => { if (v === undefined || v === "") return d; if (v === "true") return true; if (v === "false") return false; throw new Error(`${n} must be exactly "true" or "false"`); };
const int = (n: string, v: string | undefined, d: number, lo: number, hi: number): number => {
  if (v === undefined || v === "") return d;
  const x = Number(v); if (!Number.isInteger(x) || x < lo || x > hi) throw new Error(`${n} must be an integer between ${lo} and ${hi}`); return x;
};
const dec = (n: string, v: string | undefined, d: number, lo: number, hi: number): number => {
  if (v === undefined || v === "") return d;
  const x = Number(v); if (!Number.isFinite(x) || x < lo || x > hi) throw new Error(`${n} must be a number between ${lo} and ${hi}`); return x;
};
export function validateOpportunityConfig(c: OpportunityConfig): OpportunityConfig {
  if (!/^[A-Z]{2,10}$/.test(c.exchange)) throw new Error("the exchange must be 2-10 upper-case letters");
  for (const u of c.universe) if (!/^[A-Z0-9&_-]{1,20}$/.test(u)) throw new Error(`the universe entry "${u.slice(0, 24)}" is not a valid underlying`);
  if (new Set(c.universe).size !== c.universe.length) throw new Error("the universe has duplicates");
  if (c.universe.length > 200) throw new Error("the universe is limited to 200 underlyings");
  if (c.minRankScore < 0 || c.minRankScore > 100) throw new Error("the minimum rank score must be between 0 and 100");
  if (!(c.minRewardRisk >= 0 && c.minRewardRisk <= 10)) throw new Error("the minimum reward:risk must be between 0 and 10 (0 switches the screen off)");
  if (!Number.isInteger(c.structureLookbackBars) || c.structureLookbackBars < 10 || c.structureLookbackBars > 250) throw new Error("the structure lookback must be 10..250 bars");
  if (!Number.isInteger(c.eventBlockMinutes) || c.eventBlockMinutes < 0 || c.eventBlockMinutes > 1440) throw new Error("the event block must be 0..1440 minutes");
  for (const s of c.confluenceTimeframesSeconds) if (!Number.isInteger(s) || s < 60 || s > 86_400) throw new Error("a confluence timeframe must be 60..86400 seconds");
  if (c.families.length === 0) throw new Error("at least one strategy family must be enabled");
  for (const f of c.families) if (!isStrategyFamilyId(f)) throw new Error(`unknown strategy family "${String(f).slice(0, 24)}"`);
  if (new Set(c.families).size !== c.families.length) throw new Error("the strategy families have duplicates");
  if (!(c.correlationThreshold >= 0 && c.correlationThreshold <= 1)) throw new Error("the correlation threshold must be between 0 and 1 (0 switches the check off)");
  if (!Number.isInteger(c.correlationMinOverlap) || c.correlationMinOverlap < 20 || c.correlationMinOverlap > 1000) throw new Error("the correlation minimum overlap must be 20..1000 returns");
  if (!(c.firstTargetR >= 1 && c.firstTargetR <= 5)) throw new Error("the first target's reward:risk must be between 1 and 5");
  return c;
}
export function loadOpportunityConfig(env: Record<string, string | undefined> = process.env): OpportunityConfig {
  const d = DEFAULT_OPPORTUNITY_CONFIG;
  const ds = env["TWINS_OPPORTUNITY_DATA_SOURCE"] ?? d.dataSource;
  if (ds !== "FIXTURE" && ds !== "LIVE" && ds !== "HISTORICAL") throw new Error("TWINS_OPPORTUNITY_DATA_SOURCE must be FIXTURE, LIVE or HISTORICAL");
  const list = (env["TWINS_OPPORTUNITY_UNIVERSE"] ?? "").split(",").map((x) => x.trim().toUpperCase()).filter(Boolean);
  const tfs = (env["TWINS_OPPORTUNITY_CONFLUENCE_SECONDS"] ?? "").split(",").map((x) => x.trim()).filter(Boolean).map(Number);
  const fams = (env["TWINS_OPPORTUNITY_FAMILIES"] ?? "").split(",").map((x) => x.trim().toUpperCase()).filter(Boolean) as StrategyFamilyId[];
  return validateOpportunityConfig({
    enabled: bool("TWINS_OPPORTUNITY_ENABLED", env["TWINS_OPPORTUNITY_ENABLED"], d.enabled), universe: list, exchange: (env["TWINS_OPPORTUNITY_EXCHANGE"] ?? d.exchange).toUpperCase(), dataSource: ds,
    maxBarAgeMinutes: int("TWINS_OPPORTUNITY_MAX_BAR_AGE_MINUTES", env["TWINS_OPPORTUNITY_MAX_BAR_AGE_MINUTES"], d.maxBarAgeMinutes, 1, 10_080),
    confluenceTimeframesSeconds: tfs.length ? tfs : d.confluenceTimeframesSeconds,
    candidateTtlMinutes: int("TWINS_OPPORTUNITY_TTL_MINUTES", env["TWINS_OPPORTUNITY_TTL_MINUTES"], d.candidateTtlMinutes, 5, 10_080),
    maxCandidatesPerScan: int("TWINS_OPPORTUNITY_MAX_PER_SCAN", env["TWINS_OPPORTUNITY_MAX_PER_SCAN"], d.maxCandidatesPerScan, 1, 100),
    minRankScore: int("TWINS_OPPORTUNITY_MIN_RANK", env["TWINS_OPPORTUNITY_MIN_RANK"], d.minRankScore, 0, 100),
    researchMaxAttempts: int("TWINS_OPPORTUNITY_RESEARCH_ATTEMPTS", env["TWINS_OPPORTUNITY_RESEARCH_ATTEMPTS"], d.researchMaxAttempts, 1, 10),
    researchBatchSize: int("TWINS_OPPORTUNITY_RESEARCH_BATCH", env["TWINS_OPPORTUNITY_RESEARCH_BATCH"], d.researchBatchSize, 1, 50),
    researchLeaseMinutes: int("TWINS_OPPORTUNITY_RESEARCH_LEASE_MINUTES", env["TWINS_OPPORTUNITY_RESEARCH_LEASE_MINUTES"], d.researchLeaseMinutes, 1, 1440),
    maxPriceAgeMinutes: int("TWINS_OPPORTUNITY_MAX_PRICE_AGE_MINUTES", env["TWINS_OPPORTUNITY_MAX_PRICE_AGE_MINUTES"], d.maxPriceAgeMinutes, 1, 1440),
    minRewardRisk: dec("TWINS_OPPORTUNITY_MIN_REWARD_RISK", env["TWINS_OPPORTUNITY_MIN_REWARD_RISK"], d.minRewardRisk, 0, 10),
    structureLookbackBars: int("TWINS_OPPORTUNITY_STRUCTURE_LOOKBACK", env["TWINS_OPPORTUNITY_STRUCTURE_LOOKBACK"], d.structureLookbackBars, 10, 250),
    eventBlockMinutes: int("TWINS_OPPORTUNITY_EVENT_BLOCK_MINUTES", env["TWINS_OPPORTUNITY_EVENT_BLOCK_MINUTES"], d.eventBlockMinutes, 0, 1440),
    families: fams.length ? fams : d.families,
    correlationThreshold: dec("TWINS_OPPORTUNITY_CORRELATION_THRESHOLD", env["TWINS_OPPORTUNITY_CORRELATION_THRESHOLD"], d.correlationThreshold, 0, 1),
    correlationMinOverlap: int("TWINS_OPPORTUNITY_CORRELATION_MIN_OVERLAP", env["TWINS_OPPORTUNITY_CORRELATION_MIN_OVERLAP"], d.correlationMinOverlap, 20, 1000),
    firstTargetR: dec("TWINS_OPPORTUNITY_FIRST_TARGET_R", env["TWINS_OPPORTUNITY_FIRST_TARGET_R"], d.firstTargetR, 1, 5),
    learnedRules: loadLearnedRulesMode(env),
  });
}
/** A hash of the settings that decide WHICH candidates a scan produces, recorded with every candidate so a candidate can be reproduced and a config change is visible (operational settings such as batch sizes are excluded). */
export function opportunityConfigSha256(c: OpportunityConfig): string {
  const picked = { v: OPPORTUNITY_CONFIG_VERSION, exchange: c.exchange, universe: [...c.universe].sort(), dataSource: c.dataSource, maxBarAgeMinutes: c.maxBarAgeMinutes, confluence: [...c.confluenceTimeframesSeconds].sort((a, b) => a - b), candidateTtlMinutes: c.candidateTtlMinutes, maxCandidatesPerScan: c.maxCandidatesPerScan, minRankScore: c.minRankScore, minRewardRisk: c.minRewardRisk, structureLookbackBars: c.structureLookbackBars, eventBlockMinutes: c.eventBlockMinutes, families: [...c.families].sort(), correlationThreshold: c.correlationThreshold, correlationMinOverlap: c.correlationMinOverlap, firstTargetR: c.firstTargetR };
  return createHash("sha256").update(JSON.stringify(picked)).digest("hex");
}
