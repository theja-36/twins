import { AgentContractError } from "../contract";

/**
 * Rule configuration of the first two research agents (Stage 5 / Task 2). Conservative defaults; a malformed override THROWS at start-up (no silent fallback).
 *
 *   TWINS_AGENT_SIGNAL_STALE_CAUTION_MINUTES / _ADVERSE_MINUTES / _BLOCK_MINUTES   10 / 30 / 120 (strictly increasing)
 *   TWINS_AGENT_SIGNAL_FUTURE_TOLERANCE_MINUTES                                      5 (a signal time further in the future is impossible -> BLOCKING)
 *   TWINS_AGENT_TARGET_ORDERING                strict | non_strict (default strict: targets must improve strictly)
 *   TWINS_AGENT_TARGET_ORDER_VIOLATION         ADVERSE | BLOCKING (default ADVERSE)
 *   TWINS_AGENT_REVISION_AMBIGUOUS             ADVERSE | BLOCKING (default BLOCKING: an ambiguous revision group is non-actionable)
 *   TWINS_AGENT_INSTRUMENT_REFERENCE           none | file:<path to a twins-instrument-reference-v1 .json> (default none)
 *   TWINS_AGENT_MAX_EXPIRY_HORIZON_DAYS        1-730 (default 90)
 *   TWINS_AGENT_EXPIRY_BEYOND_HORIZON          ADVERSE | BLOCKING (default ADVERSE)
 *   TWINS_AGENT_MISSING_LOT_SIZE               ADVERSE | BLOCKING (default BLOCKING: a derivative without a lot size / multiplier cannot be sized)
 *   TWINS_AGENT_REFERENCE_MAX_AGE_DAYS         1-365 (default 30; an older reference snapshot is a CAUTION)
 * Stage 5 / Task 3 (calendar + macro):
 *   TWINS_AGENT_HOLIDAY_CALENDAR / TWINS_AGENT_ECONOMIC_CALENDAR / TWINS_AGENT_MACRO_PROVIDER   none | file:<path> (default none -> the agent is UNAVAILABLE, never a pass);
 *     the economic calendar and the macro provider also accept reload:<path> (the provider exporter's file, re-read whenever it is replaced; no file / an invalid file -> UNAVAILABLE)
 *   TWINS_AGENT_CALENDAR_SESSIONS              JSON {"NSE":{"utcOffsetMinutes":330,"open":"09:15","close":"15:30"}} (default: NSE, BSE, NFO, BFO 09:15-15:30 IST, Mon-Fri)
 *   TWINS_AGENT_CALENDAR_LOOKAHEAD_MINUTES     1-10080 (default 240: events further ahead are not reported)
 *   TWINS_AGENT_CRITICAL_BLACKOUT_BEFORE_MINUTES / _AFTER_MINUTES   0-1440 (default 60 / 30: a CRITICAL event in this window -> BLOCKING)
 *   TWINS_AGENT_HIGH_EVENT_BEFORE_MINUTES / _AFTER_MINUTES          0-1440 (default 120 / 30: a HIGH event in this window -> ADVERSE; later in the look-ahead -> CAUTION)
 *   TWINS_AGENT_CRITICAL_EVENT_BLACKOUT       BLOCKING | ADVERSE (default BLOCKING)
 *   TWINS_AGENT_SIGNAL_OUTSIDE_SESSION        CAUTION | ADVERSE | BLOCKING (default CAUTION: the signal was sent outside trading hours)
 *   TWINS_AGENT_EXPIRY_DAY_SEVERITY / _APPROACHING_SEVERITY         INFO | CAUTION | ADVERSE (default CAUTION / INFO); TWINS_AGENT_EXPIRY_APPROACHING_DAYS 1-30 (default 2)
 *   TWINS_AGENT_NEAR_CLOSE_MINUTES            0-120 (default 15: closing within this many minutes -> CAUTION)
 *   TWINS_AGENT_CALENDAR_MAX_AGE_DAYS         1-365 (default 30: an older calendar snapshot -> CAUTION)
 *   TWINS_AGENT_MACRO_TREND_LOOKBACK_SESSIONS 1-60 (default 5); _TREND_SUPPORTIVE_PCT 0.5, _TREND_CAUTION_PCT 0.75, _TREND_ADVERSE_PCT 2 (against the signal direction)
 *   TWINS_AGENT_MACRO_VOL_CAUTION / _ADVERSE / _BLOCK                 volatility index level 20 / 25 / 40; TWINS_AGENT_MACRO_VOL_SPIKE_PCT 15 (one-day rise -> ADVERSE)
 *   TWINS_AGENT_MACRO_INDEX_MOVE_CAUTION / _ADVERSE / _BLOCK          absolute one-day index move % 1.5 / 3 / 7
 *   TWINS_AGENT_MACRO_GAP_CAUTION / _ADVERSE                          absolute opening gap % 1 / 2
 *   TWINS_AGENT_MACRO_BREADTH_RISK_OFF / _RISK_ON                     advancing share 0.3 / 0.7
 *   TWINS_AGENT_MACRO_GLOBAL_CAUTION / _ADVERSE                       global index one-day move against the direction % 1 / 2
 *   TWINS_AGENT_MACRO_CURRENCY_CAUTION                                absolute one-day currency move % 1
 *   TWINS_AGENT_MACRO_STALE_CAUTION_MINUTES / _UNAVAILABLE_MINUTES    60 / 1440 (older than the second -> the context is UNAVAILABLE)
 *   TWINS_AGENT_MACRO_RELEASE_BEFORE_MINUTES / _AFTER_MINUTES         macro-release window 60 / 15 (CRITICAL -> TWINS_AGENT_MACRO_CRITICAL_RELEASE BLOCKING|ADVERSE, HIGH -> ADVERSE, MEDIUM -> CAUTION)
 * Stage 5 / Task 4 (news + index constituents; see the agent docs for the full list):
 *   TWINS_AGENT_NEWS_PROVIDER / TWINS_AGENT_SENTIMENT_PROVIDER / TWINS_AGENT_CONSTITUENT_PROVIDER / TWINS_AGENT_MARKET_DATA_PROVIDER   none | file:<path> (default none -> UNAVAILABLE, never a pass);
 *     the news provider also accepts reload:<path> (Phase 3.1: the evidence-ledger file, re-read whenever the exporter replaces it; no file yet -> UNAVAILABLE)
 *   TWINS_AGENT_NEWS_*  (LOOKBACK_MINUTES 1440, NEAR_TERM_MINUTES 120, SENTIMENT_THRESHOLD 0.3, MIN_RELIABILITY 0.5, STALE_CAUTION_MINUTES 120, STALE_UNAVAILABLE_MINUTES 1440, CRITICAL_ADVERSE BLOCKING, ...)
 *   TWINS_AGENT_SENTIMENT_AGGREGATE_CAUTION / _ADVERSE / TWINS_AGENT_SENTIMENT_MIN_SAMPLE   0.2 / 0.5 / 5
 *   TWINS_AGENT_CONSTITUENT_INDEX_UNDERLYINGS (default BANKNIFTY,FINNIFTY,MIDCPNIFTY,NIFTY,SENSEX: other underlyings -> the constituent agent is not applicable), TWINS_AGENT_CONSTITUENT_QUOTE_MARKET (NSE)
 *   TWINS_AGENT_CONSTITUENT_*  (TOP_COUNT 10, MIN_WEIGHT 1, MIN_COVERED_WEIGHT 60, MIN_USABLE_SHARE 0.7, MOVE_*, IMPACT_*, CRITICAL_WEIGHT 5, CRITICAL_EVENT BLOCKING, STALE_*, NEWS_*, ...)
 * Stage 5 / Task 5 (technical structure + price action):
 *   TWINS_AGENT_OHLC_PROVIDER / TWINS_AGENT_LAST_PRICE_PROVIDER   none | file:<path> (default none -> UNAVAILABLE, never a pass); TWINS_AGENT_OHLC_MARKET (NSE), TWINS_AGENT_OHLC_STALE_CAUTION_MINUTES 120,
 *     _STALE_UNAVAILABLE_MINUTES 1440, _MAX_BAR_AGE_DAYS 5, _FUTURE_TOLERANCE_MINUTES 5, _PRICE_DISCONNECT_PCT 5
 *   TWINS_AGENT_TECH_*  (MIN_BARS 60, SHORT_LOOKBACK 10, LONG_LOOKBACK 30, TREND_CAUTION_PCT 1, TREND_ADVERSE_PCT 4, SWING_STRENGTH 2, BREAKOUT_LOOKBACK 20, SR_PROXIMITY_PCT 0.75, FAST_MA 10, SLOW_MA 30, RSI_PERIOD 14,
 *     RSI_STRETCHED 75, MOMENTUM_AGAINST 15, RANGE_EFFICIENCY 0.25, BREAKDOWN_AGAINST ADVERSE, INVALIDATION BLOCKING)
 *   TWINS_AGENT_PA_*  (MIN_BARS 30, ATR_PERIOD 14, PATTERN_WINDOW 3, MIN_BODY_ATR 0.5, WICK_RATIO 0.6, STRONG_RANGE_ATR 1.5, GAP_*_PCT 0.5 / 1.5, CONSECUTIVE_* 3 / 5, EXPANSION_* 2 / 3.5, CONTRACTION_RATIO 0.5,
 *     EXTREME_LOOKBACK 20, EXTREME_PROXIMITY_PCT 0.75, EXHAUSTION_RUN 3, CRITICAL_REVERSAL ADVERSE)
 * Stage 5 / Task 6 (liquidity + options risk):
 *   TWINS_AGENT_QUOTE_PROVIDER / TWINS_AGENT_OPTION_QUOTE_PROVIDER / TWINS_AGENT_OPTION_CHAIN_PROVIDER   none | file:<path> (default none -> UNAVAILABLE, never a pass); 
 *     TWINS_AGENT_QUOTE_STALE_CAUTION_MINUTES 5, _STALE_UNAVAILABLE_MINUTES 30, _FUTURE_TOLERANCE_MINUTES 2
 *   TWINS_AGENT_LIQ_*  (SPREAD_CAUTION_PCT 0.5 / ADVERSE 1.5 / EXTREME 5, OPTION_SPREAD_* 5 / 15 / 40, EXTREME_SEVERITY BLOCKING, VOLUME_THIN_RATIO 0.25, POOR_AVG_VOLUME 1000, MIN_OPEN_INTEREST 1000,
 *     POOR_OPEN_INTEREST 100, MIN_DEPTH_QUANTITY 1, LAST_OUTSIDE_QUOTE_PCT 2, ENTRY_DEVIATION_CAUTION_PCT 3 / ADVERSE 10, OPTION_DEVIATION_MULTIPLIER 3, LAST_PRICE_DISCONNECT_PCT 5)
 *   TWINS_AGENT_OPT_*  (IV_CAUTION 40 / ADVERSE 70 / EXTREME 120, IV_SPIKE_*_PCT 15 / 30 / 60, IV_ATM_RATIO_CAUTION 1.5, EXPIRY_CAUTION_DAYS 3, EXPIRY_ADVERSE_HOURS 24, EXPIRY_EXTREME_HOURS 3, EXPIRY_CLOSE_UTC 10:00,
 *     THETA_CAUTION_PCT 4 / ADVERSE 8, GAMMA_WINDOW_DAYS 2, GAMMA_CAUTION 0.1 / ADVERSE 0.2, VEGA_CAUTION_PCT 8, DELTA_LOW 0.1, DELTA_HIGH 0.9, OTM_CAUTION_PCT 5 / ADVERSE 10, ITM_CAUTION_PCT 8, MIN_PREMIUM 1,
 *     SPREAD_CAUTION_PCT 5 / ADVERSE 10, ENTRY_DEVIATION_* 10 / 25, MIN_OPEN_INTEREST 500, POOR_OPEN_INTEREST 50, MIN_VOLUME 100, POOR_VOLUME 0, STOP_INVALIDATION BLOCKING, EXTREME_SEVERITY BLOCKING)
 * Stage 5 / Task 7 (historical pattern + independent challenger):
 *   TWINS_AGENT_HISTORICAL_PATTERN_PROVIDER / TWINS_AGENT_HISTORICAL_OUTCOME_PROVIDER   none | file:<path> (default none -> UNAVAILABLE, never a pass)
 *   TWINS_AGENT_HIST_*  (MIN_SAMPLE 30, STALE_CAUTION_DAYS 30, STALE_UNAVAILABLE_DAYS 120, LAST_OBSERVED_MAX_DAYS 365, WILSON_Z 1.96, WIN_LOWER_SUPPORTIVE 0.5, WIN_UPPER_CAUTION 0.5, WIN_UPPER_ADVERSE 0.35,
 *     EXPECTANCY_* R, MAX_UNVERIFIABLE_RATE 0.4, CRITICAL_* (WIN_UPPER 0.2, EXPECTANCY_R -0.3, MIN_SAMPLE 100, SEVERITY ADVERSE), MIN_REGIME_SHARE 0.2, MIN_VOLATILITY_SHARE 0.2, MIN_LEVEL_FOR_SUPPORT 2,
 *     REGIME_LOOKBACK 30, REGIME_EFFICIENCY 0.25, ATR_PERIOD 14, VOLATILITY_LOW_PCT 0.5 / HIGH_PCT 1.5)
 *   TWINS_AGENT_CHAL_*  (MIN_REWARD_RISK 1, ADVERSE_REWARD_RISK 0.5, STOP_RISK_TOLERANCE_PTS 1, ADVERSE_SHARE_CAUTION 0.3 / ADVERSE 0.5, DATA_QUALITY_CAUTION 3 / ADVERSE 6, THIN_EVIDENCE_SHARE 0.5,
 *     OVERCONFIDENCE_SCORE 70, OVERCONFIDENCE_ADVERSE_SHARE 0.4, CRITICAL_SUPPORTIVE 2, CRITICAL_ADVERSE 2, CRITICAL_CONFIDENCE 80, SUPPORT_MIN_AGENTS 3, SUPPORT_SHARE 0.5, CRITICAL_SEVERITY BLOCKING, INCOHERENCE_SEVERITY BLOCKING)
 * Enable / disable and weights use the engine settings (TWINS_AGENT_ENGINE_DISABLED_AGENTS, TWINS_AGENT_ENGINE_WEIGHTS).
 */
export const AGENT_RULES_VERSION = "agent-rules-v1";
export type Severity2 = "ADVERSE" | "BLOCKING";
export interface AgentRulesConfig {
  version: string;
  signal: { staleCautionMinutes: number; staleAdverseMinutes: number; staleBlockMinutes: number; futureToleranceMinutes: number; targetOrdering: "strict" | "non_strict"; targetOrderViolation: Severity2; ambiguousRevision: Severity2 };
  instrument: { maxExpiryHorizonDays: number; beyondHorizon: Severity2; missingLotSize: Severity2; referenceMaxAgeDays: number; referenceSource: string };
  calendar: {
    holidaySource: string; economicSource: string; sessions: Record<string, SessionConfig>; lookAheadMinutes: number;
    criticalBefore: number; criticalAfter: number; criticalSeverity: Severity2; highBefore: number; highAfter: number;
    signalOutsideSession: Severity3; expiryDay: Severity4; expiryApproaching: Severity4; expiryApproachingDays: number; nearCloseMinutes: number; calendarMaxAgeDays: number;
  };
  macro: {
    source: string; trendLookbackSessions: number; trendSupportivePct: number; trendCautionPct: number; trendAdversePct: number;
    volCaution: number; volAdverse: number; volBlock: number; volSpikePct: number; moveCaution: number; moveAdverse: number; moveBlock: number; gapCaution: number; gapAdverse: number;
    breadthRiskOff: number; breadthRiskOn: number; globalCaution: number; globalAdverse: number; currencyCaution: number; staleCautionMinutes: number; unavailableMinutes: number;
    releaseBefore: number; releaseAfter: number; criticalRelease: Severity2;
  };
  news: {
    source: string; sentimentSource: string; lookbackMinutes: number; nearTermMinutes: number; sentimentThreshold: number; aggregateCaution: number; aggregateAdverse: number; aggregateMinSample: number;
    minReliability: number; staleCautionMinutes: number; unavailableMinutes: number; futureToleranceMinutes: number; maxItems: number; criticalAdverse: Severity2;
  };
  constituent: {
    constituentSource: string; marketDataSource: string; topCount: number; minWeight: number; minCoveredWeight: number; minUsableShare: number; moveCaution: number; moveAdverse: number; extremeMove: number;
    impactCaution: number; impactAdverse: number; singleContributionAdverse: number; sectorConcentration: number; staleCautionMinutes: number; unavailableMinutes: number; criticalWeight: number; criticalEvent: Severity2;
    newsLookbackMinutes: number; nearTermMinutes: number; sentimentThreshold: number; minReliability: number;
    /** Underlyings treated as INDEX signals (others: the agent is not applicable) and the cash-market code used for quotes and news. */
    indexUnderlyings: string[]; quoteMarket: string;
  };
  ohlc: { source: string; priceSource: string; market: string; staleCautionMinutes: number; unavailableMinutes: number; maxBarAgeDays: number; futureToleranceMinutes: number; priceDisconnectPct: number };
  technical: {
    minBars: number; shortLookback: number; longLookback: number; trendCautionPct: number; trendAdversePct: number; swingStrength: number; breakoutLookback: number; srProximityPct: number;
    fastMa: number; slowMa: number; rsiPeriod: number; rsiStretched: number; momentumAgainst: number; rangeEfficiency: number; breakdownAgainst: Severity2; invalidation: Severity2;
  };
  priceAction: {
    minBars: number; atrPeriod: number; patternWindow: number; minBodyAtr: number; wickRatio: number; strongRangeAtr: number; gapCautionPct: number; gapAdversePct: number; consecutiveCaution: number;
    consecutiveAdverse: number; expansionRatio: number; expansionAdverseRatio: number; contractionRatio: number; extremeLookback: number; extremeProximityPct: number; exhaustionRun: number; criticalReversal: Severity2;
  };
  quotes: { source: string; optionSource: string; chainSource: string; staleCautionMinutes: number; unavailableMinutes: number; futureToleranceMinutes: number };
  liquidity: {
    spreadCautionPct: number; spreadAdversePct: number; spreadExtremePct: number; optionSpreadCautionPct: number; optionSpreadAdversePct: number; optionSpreadExtremePct: number; extremeSeverity: Severity2;
    volumeThinRatio: number; poorAvgVolume: number; minOpenInterest: number; poorOpenInterest: number; minDepthQuantity: number; lastOutsideQuotePct: number;
    entryDeviationCautionPct: number; entryDeviationAdversePct: number; optionDeviationMultiplier: number; lastPriceDisconnectPct: number;
  };
  optionsRisk: {
    ivCaution: number; ivAdverse: number; ivExtreme: number; ivSpikeCautionPct: number; ivSpikeAdversePct: number; ivSpikeExtremePct: number; ivAtmRatioCaution: number;
    expiryCautionDays: number; expiryAdverseHours: number; expiryExtremeHours: number; expiryCloseUtc: string; thetaCautionPct: number; thetaAdversePct: number;
    gammaWindowDays: number; gammaCaution: number; gammaAdverse: number; vegaCautionPct: number; deltaLow: number; deltaHigh: number; otmCautionPct: number; otmAdversePct: number; itmCautionPct: number;
    minPremium: number; spreadCautionPct: number; spreadAdversePct: number; entryDeviationCautionPct: number; entryDeviationAdversePct: number; minOpenInterest: number; poorOpenInterest: number;
    minVolume: number; poorVolume: number; stopInvalidation: Severity2; extremeSeverity: Severity2;
    /**
     * Model-derived evidence (`bsm-generalised-v1`, @twins/shared): the risk-free rate in percent a year. NO DEFAULT: with none configured the agent derives nothing and says so.
     * It is an assumption a person must enter (for example the 91-day treasury-bill yield); it is never guessed.
     */
    modelRatePct: number | null;
    /** What the underlying price is: SPOT (carried at the rate, Black-Scholes) or FUTURES (no carry, Black-76). */
    modelUnderlying: "SPOT" | "FUTURES";
  };
  historical: {
    patternSource: string; outcomeSource: string; minSample: number; staleCautionDays: number; unavailableDays: number; lastObservedMaxDays: number; futureToleranceMinutes: number; wilsonZ: number;
    winLowerSupportive: number; winUpperCaution: number; winUpperAdverse: number; expectancyLowerSupportiveR: number; expectancyCautionR: number; expectancyAdverseR: number; maxUnverifiableRate: number;
    criticalWinUpper: number; criticalExpectancyR: number; criticalMinSample: number; criticalSeverity: Severity2; minRegimeShare: number; minVolatilityShare: number; minLevelForSupport: number;
    regimeLookback: number; regimeEfficiency: number; atrPeriod: number; volatilityLowPct: number; volatilityHighPct: number;
  };
  challenger: {
    minRewardRisk: number; adverseRewardRisk: number; stopRiskTolerancePts: number; adverseShareCaution: number; adverseShareAdverse: number; dataQualityCaution: number; dataQualityAdverse: number;
    thinEvidenceShare: number; overconfidenceScore: number; overconfidenceAdverseShare: number; criticalSupportive: number; criticalAdverse: number; criticalConfidence: number; supportMinAgents: number;
    supportShare: number; criticalSeverity: Severity2; incoherenceSeverity: Severity2;
  };
}
export type Severity3 = "CAUTION" | "ADVERSE" | "BLOCKING";
export type Severity4 = "INFO" | "CAUTION" | "ADVERSE";
export interface SessionConfig { utcOffsetMinutes: number; open: string; close: string }
const IST: SessionConfig = { utcOffsetMinutes: 330, open: "09:15", close: "15:30" };
export const DEFAULT_AGENT_RULES: AgentRulesConfig = {
  version: AGENT_RULES_VERSION,
  signal: { staleCautionMinutes: 10, staleAdverseMinutes: 30, staleBlockMinutes: 120, futureToleranceMinutes: 5, targetOrdering: "strict", targetOrderViolation: "ADVERSE", ambiguousRevision: "BLOCKING" },
  instrument: { maxExpiryHorizonDays: 90, beyondHorizon: "ADVERSE", missingLotSize: "BLOCKING", referenceMaxAgeDays: 30, referenceSource: "none" },
  calendar: {
    holidaySource: "none", economicSource: "none", sessions: { NSE: IST, BSE: IST, NFO: IST, BFO: IST }, lookAheadMinutes: 240, criticalBefore: 60, criticalAfter: 30, criticalSeverity: "BLOCKING", highBefore: 120, highAfter: 30,
    signalOutsideSession: "CAUTION", expiryDay: "CAUTION", expiryApproaching: "INFO", expiryApproachingDays: 2, nearCloseMinutes: 15, calendarMaxAgeDays: 30,
  },
  macro: {
    source: "none", trendLookbackSessions: 5, trendSupportivePct: 0.5, trendCautionPct: 0.75, trendAdversePct: 2, volCaution: 20, volAdverse: 25, volBlock: 40, volSpikePct: 15, moveCaution: 1.5, moveAdverse: 3, moveBlock: 7,
    gapCaution: 1, gapAdverse: 2, breadthRiskOff: 0.3, breadthRiskOn: 0.7, globalCaution: 1, globalAdverse: 2, currencyCaution: 1, staleCautionMinutes: 60, unavailableMinutes: 1440, releaseBefore: 60, releaseAfter: 15, criticalRelease: "BLOCKING",
  },
  news: {
    source: "none", sentimentSource: "none", lookbackMinutes: 1440, nearTermMinutes: 120, sentimentThreshold: 0.3, aggregateCaution: 0.2, aggregateAdverse: 0.5, aggregateMinSample: 5, minReliability: 0.5,
    staleCautionMinutes: 120, unavailableMinutes: 1440, futureToleranceMinutes: 5, maxItems: 500, criticalAdverse: "BLOCKING",
  },
  constituent: {
    constituentSource: "none", marketDataSource: "none", topCount: 10, minWeight: 1, minCoveredWeight: 60, minUsableShare: 0.7, moveCaution: 1, moveAdverse: 2, extremeMove: 10, impactCaution: 0.3, impactAdverse: 0.75,
    singleContributionAdverse: 0.4, sectorConcentration: 0.5, staleCautionMinutes: 60, unavailableMinutes: 1440, criticalWeight: 5, criticalEvent: "BLOCKING", newsLookbackMinutes: 1440, nearTermMinutes: 120,
    sentimentThreshold: 0.3, minReliability: 0.5, indexUnderlyings: ["BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "NIFTY", "SENSEX"], quoteMarket: "NSE",
  },
  ohlc: { source: "none", priceSource: "none", market: "NSE", staleCautionMinutes: 120, unavailableMinutes: 1440, maxBarAgeDays: 5, futureToleranceMinutes: 5, priceDisconnectPct: 5 },
  technical: {
    minBars: 60, shortLookback: 10, longLookback: 30, trendCautionPct: 1, trendAdversePct: 4, swingStrength: 2, breakoutLookback: 20, srProximityPct: 0.75, fastMa: 10, slowMa: 30, rsiPeriod: 14, rsiStretched: 75,
    momentumAgainst: 15, rangeEfficiency: 0.25, breakdownAgainst: "ADVERSE", invalidation: "BLOCKING",
  },
  priceAction: {
    minBars: 30, atrPeriod: 14, patternWindow: 3, minBodyAtr: 0.5, wickRatio: 0.6, strongRangeAtr: 1.5, gapCautionPct: 0.5, gapAdversePct: 1.5, consecutiveCaution: 3, consecutiveAdverse: 5, expansionRatio: 2, expansionAdverseRatio: 3.5,
    contractionRatio: 0.5, extremeLookback: 20, extremeProximityPct: 0.75, exhaustionRun: 3, criticalReversal: "ADVERSE",
  },
  quotes: { source: "none", optionSource: "none", chainSource: "none", staleCautionMinutes: 5, unavailableMinutes: 30, futureToleranceMinutes: 2 },
  liquidity: {
    spreadCautionPct: 0.5, spreadAdversePct: 1.5, spreadExtremePct: 5, optionSpreadCautionPct: 5, optionSpreadAdversePct: 15, optionSpreadExtremePct: 40, extremeSeverity: "BLOCKING",
    volumeThinRatio: 0.25, poorAvgVolume: 1000, minOpenInterest: 1000, poorOpenInterest: 100, minDepthQuantity: 1, lastOutsideQuotePct: 2,
    entryDeviationCautionPct: 3, entryDeviationAdversePct: 10, optionDeviationMultiplier: 3, lastPriceDisconnectPct: 5,
  },
  optionsRisk: {
    ivCaution: 40, ivAdverse: 70, ivExtreme: 120, ivSpikeCautionPct: 15, ivSpikeAdversePct: 30, ivSpikeExtremePct: 60, ivAtmRatioCaution: 1.5,
    expiryCautionDays: 3, expiryAdverseHours: 24, expiryExtremeHours: 3, expiryCloseUtc: "10:00", thetaCautionPct: 4, thetaAdversePct: 8,
    gammaWindowDays: 2, gammaCaution: 0.1, gammaAdverse: 0.2, vegaCautionPct: 8, deltaLow: 0.1, deltaHigh: 0.9, otmCautionPct: 5, otmAdversePct: 10, itmCautionPct: 8,
    minPremium: 1, spreadCautionPct: 5, spreadAdversePct: 10, entryDeviationCautionPct: 10, entryDeviationAdversePct: 25, minOpenInterest: 500, poorOpenInterest: 50,
    minVolume: 100, poorVolume: 0, stopInvalidation: "BLOCKING", extremeSeverity: "BLOCKING",
    modelRatePct: null, modelUnderlying: "SPOT",
  },
  historical: {
    patternSource: "none", outcomeSource: "none", minSample: 30, staleCautionDays: 30, unavailableDays: 120, lastObservedMaxDays: 365, futureToleranceMinutes: 5, wilsonZ: 1.96,
    winLowerSupportive: 0.5, winUpperCaution: 0.5, winUpperAdverse: 0.35, expectancyLowerSupportiveR: 0, expectancyCautionR: 0, expectancyAdverseR: -0.1, maxUnverifiableRate: 0.4,
    criticalWinUpper: 0.2, criticalExpectancyR: -0.3, criticalMinSample: 100, criticalSeverity: "ADVERSE", minRegimeShare: 0.2, minVolatilityShare: 0.2, minLevelForSupport: 2,
    regimeLookback: 30, regimeEfficiency: 0.25, atrPeriod: 14, volatilityLowPct: 0.5, volatilityHighPct: 1.5,
  },
  challenger: {
    minRewardRisk: 1, adverseRewardRisk: 0.5, stopRiskTolerancePts: 1, adverseShareCaution: 0.3, adverseShareAdverse: 0.5, dataQualityCaution: 3, dataQualityAdverse: 6,
    thinEvidenceShare: 0.5, overconfidenceScore: 70, overconfidenceAdverseShare: 0.4, criticalSupportive: 2, criticalAdverse: 2, criticalConfidence: 80, supportMinAgents: 3,
    supportShare: 0.5, criticalSeverity: "BLOCKING", incoherenceSeverity: "BLOCKING",
  },
};
const bad = (what: string): never => { throw new AgentContractError("INVALID_ENGINE_CONFIG", `invalid agent rules configuration: ${what}`); };
const int = (env: Record<string, string | undefined>, name: string, def: number, lo: number, hi: number): number => {
  const v = env[name];
  if (v === undefined || v === "") return def;
  if (!/^\d{1,5}$/.test(v) || Number(v) < lo || Number(v) > hi) bad(name);
  return Number(v);
};
const dec = (env: Record<string, string | undefined>, name: string, def: number, lo: number, hi: number): number => {
  const v = env[name];
  if (v === undefined || v === "") return def;
  if (!/^\d{1,5}(?:\.\d{1,4})?$/.test(v) || Number(v) < lo || Number(v) > hi) bad(name);
  return Number(v);
};
const sdec = (env: Record<string, string | undefined>, name: string, def: number): number => {
  const v = env[name];
  if (v === undefined || v === "") return def;
  if (!/^-?\d{1,3}(?:\.\d{1,4})?$/.test(v) || Number(v) < -10 || Number(v) > 10) bad(name);
  return Number(v);
};
const src = (env: Record<string, string | undefined>, name: string): string => { const v = env[name]; return v === undefined || v === "" ? "none" : v; };
const sessionsOf = (env: Record<string, string | undefined>): Record<string, SessionConfig> => {
  const v = env["TWINS_AGENT_CALENDAR_SESSIONS"];
  if (v === undefined || v.trim() === "") return DEFAULT_AGENT_RULES.calendar.sessions;
  let o: unknown;
  try { o = JSON.parse(v); } catch { return bad("TWINS_AGENT_CALENDAR_SESSIONS is not JSON"); }
  if (typeof o !== "object" || o === null || Array.isArray(o)) bad("TWINS_AGENT_CALENDAR_SESSIONS");
  return o as Record<string, SessionConfig>;
};
const pick = <T extends string>(env: Record<string, string | undefined>, name: string, allowed: readonly T[], def: T): T => {
  const v = env[name];
  if (v === undefined || v === "") return def;
  if (!(allowed as readonly string[]).includes(v)) bad(name);
  return v as T;
};

export function validateAgentRules(c: AgentRulesConfig): AgentRulesConfig {
  const s = c.signal, i = c.instrument;
  if (!(s.staleCautionMinutes >= 1 && s.staleCautionMinutes < s.staleAdverseMinutes && s.staleAdverseMinutes < s.staleBlockMinutes && s.staleBlockMinutes <= 10_080)) bad("staleness thresholds must be strictly increasing");
  if (!(s.futureToleranceMinutes >= 0 && s.futureToleranceMinutes <= 60)) bad("future tolerance");
  if (!(i.maxExpiryHorizonDays >= 1 && i.maxExpiryHorizonDays <= 730) || !(i.referenceMaxAgeDays >= 1 && i.referenceMaxAgeDays <= 365)) bad("instrument horizon / age");
  if (!(i.referenceSource === "none" || /^(file|reload):.{1,400}$/.test(i.referenceSource))) bad("instrument reference source"); // `reload:` re-reads a snapshot that is replaced while the process runs (the owner feed)
  const k = c.calendar, m = c.macro;
  const hhmm = (x: unknown): number => { if (typeof x !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(x)) return bad("session time"); return Number(x.slice(0, 2)) * 60 + Number(x.slice(3)); };
  if (Object.keys(k.sessions).length === 0) bad("no market sessions");
  for (const [code, ss] of Object.entries(k.sessions)) {
    if (!/^[A-Z0-9]{2,20}$/.test(code) || !Number.isInteger(ss.utcOffsetMinutes) || ss.utcOffsetMinutes < -720 || ss.utcOffsetMinutes > 840 || hhmm(ss.open) >= hhmm(ss.close)) bad(`session ${code}`);
  }
  if (!(k.holidaySource === "none" || /^file:.{1,400}$/.test(k.holidaySource))) bad("provider source");
  for (const src of [k.economicSource, m.source]) if (!(src === "none" || /^(file|reload):.{1,400}$/.test(src))) bad("provider source"); // `reload:` re-reads the provider exporter's file (FRED world data, 7 Dec 2026)
  if (!(k.lookAheadMinutes >= 1 && k.lookAheadMinutes <= 10_080) || ![k.criticalBefore, k.criticalAfter, k.highBefore, k.highAfter].every((x) => Number.isInteger(x) && x >= 0 && x <= 1440)) bad("event windows");
  if (!(k.expiryApproachingDays >= 1 && k.expiryApproachingDays <= 30) || !(k.nearCloseMinutes >= 0 && k.nearCloseMinutes <= 120) || !(k.calendarMaxAgeDays >= 1 && k.calendarMaxAgeDays <= 365)) bad("calendar limits");
  const asc = (...x: number[]): boolean => x.every((v, i) => Number.isFinite(v) && v >= 0 && (i === 0 || v > (x[i - 1] as number)));
  if (!(Number.isInteger(m.trendLookbackSessions) && m.trendLookbackSessions >= 1 && m.trendLookbackSessions <= 60)) bad("trend lookback");
  if (!asc(m.trendCautionPct, m.trendAdversePct) || !(m.trendSupportivePct >= 0 && m.trendSupportivePct <= 20) || !asc(m.volCaution, m.volAdverse, m.volBlock) || !asc(m.moveCaution, m.moveAdverse, m.moveBlock) || !asc(m.gapCaution, m.gapAdverse) || !asc(m.globalCaution, m.globalAdverse)) bad("macro thresholds must be non-negative and strictly increasing");
  if (!(m.volSpikePct > 0 && m.currencyCaution > 0) || !(m.breadthRiskOff > 0 && m.breadthRiskOff < m.breadthRiskOn && m.breadthRiskOn < 1)) bad("macro thresholds");
  const n = c.news, ct = c.constituent;
  if (!(n.source === "none" || /^(file|reload):.{1,400}$/.test(n.source))) bad("provider source"); // Phase 3.1: `reload:` re-reads the evidence-ledger news file
  for (const src of [n.sentimentSource, ct.constituentSource, ct.marketDataSource]) if (!(src === "none" || /^file:.{1,400}$/.test(src))) bad("provider source");
  if (!(n.lookbackMinutes >= 1 && n.lookbackMinutes <= 20_160 && n.nearTermMinutes >= 1 && n.nearTermMinutes <= n.lookbackMinutes) || !(n.sentimentThreshold > 0 && n.sentimentThreshold <= 1) || !asc(n.aggregateCaution, n.aggregateAdverse) || n.aggregateAdverse > 1) bad("news windows / thresholds");
  if (!(n.aggregateMinSample >= 1 && n.aggregateMinSample <= 10_000) || !(n.minReliability >= 0 && n.minReliability <= 1) || !(n.staleCautionMinutes >= 1 && n.staleCautionMinutes < n.unavailableMinutes && n.unavailableMinutes <= 20_160) || !(n.futureToleranceMinutes >= 0 && n.futureToleranceMinutes <= 60) || !(n.maxItems >= 1 && n.maxItems <= 5000)) bad("news limits");
  if (!(ct.topCount >= 1 && ct.topCount <= 100) || !(ct.minWeight >= 0 && ct.minWeight <= 100) || !(ct.minCoveredWeight > 0 && ct.minCoveredWeight <= 100) || !(ct.minUsableShare > 0 && ct.minUsableShare <= 1) || !asc(ct.moveCaution, ct.moveAdverse, ct.extremeMove) || !asc(ct.impactCaution, ct.impactAdverse)) bad("constituent thresholds");
  if (!(ct.singleContributionAdverse > 0) || !(ct.sectorConcentration > 0 && ct.sectorConcentration <= 1) || !(ct.staleCautionMinutes >= 1 && ct.staleCautionMinutes < ct.unavailableMinutes && ct.unavailableMinutes <= 20_160) || !(ct.criticalWeight >= 0 && ct.criticalWeight <= 100)) bad("constituent limits");
  const o = c.ohlc, t = c.technical, pa = c.priceAction;
  for (const src2 of [o.source, o.priceSource]) if (!(src2 === "none" || /^(file|reload):.{1,400}$/.test(src2))) bad("provider source"); // `reload:` re-reads a snapshot that is replaced while the process runs (the owner feed)
  if (!/^[A-Z0-9]{2,20}$/.test(o.market) || !(o.staleCautionMinutes >= 1 && o.staleCautionMinutes < o.unavailableMinutes && o.unavailableMinutes <= 20_160) || !(o.maxBarAgeDays >= 1 && o.maxBarAgeDays <= 400) || !(o.futureToleranceMinutes >= 0 && o.futureToleranceMinutes <= 60) || !(o.priceDisconnectPct > 0 && o.priceDisconnectPct <= 50)) bad("ohlc limits");
  const ints = (...x: number[]): boolean => x.every((v) => Number.isInteger(v) && v >= 1);
  if (!ints(t.minBars, t.shortLookback, t.longLookback, t.swingStrength, t.breakoutLookback, t.fastMa, t.slowMa, t.rsiPeriod) || t.minBars > 1000 || !(t.shortLookback < t.longLookback) || !(t.fastMa < t.slowMa) || t.minBars < Math.max(t.longLookback + 1, t.slowMa + 1, t.breakoutLookback + 1, t.rsiPeriod + 2, 4 * t.swingStrength + 2)) bad("technical lookbacks (minBars must cover every lookback)");
  if (!asc(t.trendCautionPct, t.trendAdversePct) || !(t.srProximityPct > 0 && t.srProximityPct <= 20) || !(t.rsiStretched > 50 && t.rsiStretched <= 100) || !(t.momentumAgainst > 0 && t.momentumAgainst <= 50) || !(t.rangeEfficiency > 0 && t.rangeEfficiency < 1)) bad("technical thresholds");
  if (!ints(pa.minBars, pa.atrPeriod, pa.patternWindow, pa.consecutiveCaution, pa.consecutiveAdverse, pa.extremeLookback, pa.exhaustionRun) || pa.minBars > 1000 || pa.minBars < Math.max(pa.atrPeriod + 2, pa.extremeLookback + 1, pa.consecutiveAdverse + 1) || pa.consecutiveCaution >= pa.consecutiveAdverse) bad("price-action windows");
  if (!(pa.minBodyAtr > 0 && pa.minBodyAtr <= 5) || !(pa.wickRatio > 0.3 && pa.wickRatio < 1) || !(pa.strongRangeAtr > 0 && pa.strongRangeAtr <= 10) || !asc(pa.gapCautionPct, pa.gapAdversePct) || !(pa.expansionRatio > 1 && pa.expansionRatio < pa.expansionAdverseRatio) || !(pa.contractionRatio > 0 && pa.contractionRatio < 1) || !(pa.extremeProximityPct > 0 && pa.extremeProximityPct <= 20)) bad("price-action thresholds");
  if (ct.indexUnderlyings.some((x) => !/^[A-Z0-9&._-]{1,30}$/.test(x)) || !/^[A-Z0-9]{2,20}$/.test(ct.quoteMarket)) bad("constituent index underlyings / quote market");
  if (!(ct.newsLookbackMinutes >= 1 && ct.newsLookbackMinutes <= 20_160 && ct.nearTermMinutes >= 1 && ct.nearTermMinutes <= ct.newsLookbackMinutes) || !(ct.sentimentThreshold > 0 && ct.sentimentThreshold <= 1) || !(ct.minReliability >= 0 && ct.minReliability <= 1)) bad("constituent news limits");
  if (!(m.staleCautionMinutes >= 1 && m.staleCautionMinutes < m.unavailableMinutes && m.unavailableMinutes <= 20_160) || !(m.releaseBefore >= 0 && m.releaseBefore <= 1440 && m.releaseAfter >= 0 && m.releaseAfter <= 1440)) bad("macro staleness / release windows");
  const q = c.quotes, lq = c.liquidity, op = c.optionsRisk;
  for (const src3 of [q.source, q.optionSource, q.chainSource]) if (!(src3 === "none" || /^(file|reload):.{1,400}$/.test(src3))) bad("provider source");
  if (!(q.staleCautionMinutes >= 1 && q.staleCautionMinutes < q.unavailableMinutes && q.unavailableMinutes <= 1440) || !(q.futureToleranceMinutes >= 0 && q.futureToleranceMinutes <= 60)) bad("quote limits");
  if (!asc(lq.spreadCautionPct, lq.spreadAdversePct, lq.spreadExtremePct) || !asc(lq.optionSpreadCautionPct, lq.optionSpreadAdversePct, lq.optionSpreadExtremePct) || lq.spreadExtremePct > 100 || lq.optionSpreadExtremePct > 200 || lq.spreadCautionPct <= 0 || lq.optionSpreadCautionPct <= 0) bad("liquidity spread thresholds");
  if (!(lq.volumeThinRatio > 0 && lq.volumeThinRatio <= 10) || !(lq.poorAvgVolume >= 0) || !(lq.poorOpenInterest >= 0 && lq.poorOpenInterest <= lq.minOpenInterest) || !(lq.minDepthQuantity >= 0) || !(lq.lastOutsideQuotePct > 0 && lq.lastOutsideQuotePct <= 50)) bad("liquidity volume / depth thresholds");
  if (!asc(lq.entryDeviationCautionPct, lq.entryDeviationAdversePct) || !(lq.optionDeviationMultiplier >= 1 && lq.optionDeviationMultiplier <= 20) || !(lq.lastPriceDisconnectPct > 0 && lq.lastPriceDisconnectPct <= 50)) bad("liquidity price thresholds");
  if (!asc(op.ivCaution, op.ivAdverse, op.ivExtreme) || !asc(op.ivSpikeCautionPct, op.ivSpikeAdversePct, op.ivSpikeExtremePct) || !(op.ivAtmRatioCaution > 1)) bad("option volatility thresholds");
  if (!(op.expiryCautionDays >= 1 && op.expiryCautionDays <= 60) || !(op.expiryExtremeHours >= 0 && op.expiryExtremeHours < op.expiryAdverseHours && op.expiryAdverseHours <= op.expiryCautionDays * 24) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(op.expiryCloseUtc)) bad("option expiry windows");
  if (!asc(op.thetaCautionPct, op.thetaAdversePct) || !(op.gammaWindowDays >= 1 && op.gammaWindowDays <= 30) || !asc(op.gammaCaution, op.gammaAdverse) || !(op.vegaCautionPct > 0)) bad("option greek thresholds");
  if (!(op.deltaLow > 0 && op.deltaLow < op.deltaHigh && op.deltaHigh < 1) || !asc(op.otmCautionPct, op.otmAdversePct) || !(op.itmCautionPct > 0) || !(op.minPremium >= 0)) bad("option moneyness thresholds");
  if (!asc(op.spreadCautionPct, op.spreadAdversePct) || !asc(op.entryDeviationCautionPct, op.entryDeviationAdversePct) || !(op.poorOpenInterest >= 0 && op.poorOpenInterest <= op.minOpenInterest) || !(op.poorVolume >= 0 && op.poorVolume <= op.minVolume)) bad("option liquidity thresholds");
  if (!(op.modelRatePct === null || (Number.isFinite(op.modelRatePct) && op.modelRatePct >= 0 && op.modelRatePct <= 25)) || !["SPOT", "FUTURES"].includes(op.modelUnderlying)) bad("option model rate / underlying basis");
  const h = c.historical, ch = c.challenger;
  for (const src4 of [h.patternSource, h.outcomeSource]) if (!(src4 === "none" || /^file:.{1,400}$/.test(src4))) bad("provider source");
  if (!(Number.isInteger(h.minSample) && h.minSample >= 1 && h.minSample <= 100_000) || !(h.staleCautionDays >= 1 && h.staleCautionDays < h.unavailableDays && h.unavailableDays <= 3650) || !(h.lastObservedMaxDays >= 1 && h.lastObservedMaxDays <= 3650) || !(h.futureToleranceMinutes >= 0 && h.futureToleranceMinutes <= 60) || !(h.wilsonZ > 0 && h.wilsonZ <= 4)) bad("historical limits");
  if (!(h.winLowerSupportive > 0 && h.winLowerSupportive < 1) || !(h.winUpperAdverse > 0 && h.winUpperAdverse < h.winUpperCaution && h.winUpperCaution <= 1) || !(h.criticalWinUpper > 0 && h.criticalWinUpper <= h.winUpperAdverse) || !(h.maxUnverifiableRate >= 0 && h.maxUnverifiableRate <= 1)) bad("historical win-rate thresholds");
  if (!(h.expectancyAdverseR < h.expectancyCautionR && h.expectancyCautionR <= h.expectancyLowerSupportiveR + 1 && h.expectancyAdverseR >= -10 && h.expectancyLowerSupportiveR <= 10) || !(h.criticalExpectancyR <= h.expectancyAdverseR && h.criticalExpectancyR >= -10) || !(Number.isInteger(h.criticalMinSample) && h.criticalMinSample >= h.minSample && h.criticalMinSample <= 1_000_000)) bad("historical expectancy thresholds");
  if (!(h.minRegimeShare >= 0 && h.minRegimeShare <= 1) || !(h.minVolatilityShare >= 0 && h.minVolatilityShare <= 1) || !(Number.isInteger(h.minLevelForSupport) && h.minLevelForSupport >= 1 && h.minLevelForSupport <= 4)) bad("historical similarity thresholds");
  if (!ints(h.regimeLookback, h.atrPeriod) || h.regimeLookback > 500 || h.atrPeriod > 500 || !(h.regimeEfficiency > 0 && h.regimeEfficiency < 1) || !asc(h.volatilityLowPct, h.volatilityHighPct)) bad("historical regime / volatility");
  if (!(ch.adverseRewardRisk > 0 && ch.adverseRewardRisk < ch.minRewardRisk && ch.minRewardRisk <= 100) || !(ch.stopRiskTolerancePts >= 0 && ch.stopRiskTolerancePts <= 50) || !asc(ch.adverseShareCaution, ch.adverseShareAdverse) || ch.adverseShareAdverse > 1) bad("challenger thresholds");
  if (!asc(ch.dataQualityCaution, ch.dataQualityAdverse) || !Number.isInteger(ch.dataQualityCaution) || !Number.isInteger(ch.dataQualityAdverse) || !(ch.thinEvidenceShare > 0 && ch.thinEvidenceShare <= 1) || !(ch.overconfidenceScore >= 0 && ch.overconfidenceScore <= 100) || !(ch.overconfidenceAdverseShare > 0 && ch.overconfidenceAdverseShare <= 1)) bad("challenger quality thresholds");
  if (!ints(ch.criticalSupportive, ch.criticalAdverse, ch.supportMinAgents) || ch.criticalSupportive > 50 || ch.criticalAdverse > 50 || ch.supportMinAgents > 50 || !(ch.criticalConfidence >= 0 && ch.criticalConfidence <= 100) || !(ch.supportShare > 0 && ch.supportShare <= 1)) bad("challenger contradiction thresholds");
  return c;
}
export function loadAgentRulesConfig(env: Record<string, string | undefined> = process.env): AgentRulesConfig {
  const d = DEFAULT_AGENT_RULES;
  const P = "TWINS_AGENT_";
  return validateAgentRules({
    version: AGENT_RULES_VERSION,
    signal: {
      staleCautionMinutes: int(env, "TWINS_AGENT_SIGNAL_STALE_CAUTION_MINUTES", d.signal.staleCautionMinutes, 1, 10_080), staleAdverseMinutes: int(env, "TWINS_AGENT_SIGNAL_STALE_ADVERSE_MINUTES", d.signal.staleAdverseMinutes, 1, 10_080),
      staleBlockMinutes: int(env, "TWINS_AGENT_SIGNAL_STALE_BLOCK_MINUTES", d.signal.staleBlockMinutes, 1, 10_080), futureToleranceMinutes: int(env, "TWINS_AGENT_SIGNAL_FUTURE_TOLERANCE_MINUTES", d.signal.futureToleranceMinutes, 0, 60),
      targetOrdering: pick(env, "TWINS_AGENT_TARGET_ORDERING", ["strict", "non_strict"], d.signal.targetOrdering), targetOrderViolation: pick(env, "TWINS_AGENT_TARGET_ORDER_VIOLATION", ["ADVERSE", "BLOCKING"], d.signal.targetOrderViolation),
      ambiguousRevision: pick(env, "TWINS_AGENT_REVISION_AMBIGUOUS", ["ADVERSE", "BLOCKING"], d.signal.ambiguousRevision),
    },
    instrument: {
      maxExpiryHorizonDays: int(env, "TWINS_AGENT_MAX_EXPIRY_HORIZON_DAYS", d.instrument.maxExpiryHorizonDays, 1, 730), beyondHorizon: pick(env, "TWINS_AGENT_EXPIRY_BEYOND_HORIZON", ["ADVERSE", "BLOCKING"], d.instrument.beyondHorizon),
      missingLotSize: pick(env, "TWINS_AGENT_MISSING_LOT_SIZE", ["ADVERSE", "BLOCKING"], d.instrument.missingLotSize), referenceMaxAgeDays: int(env, "TWINS_AGENT_REFERENCE_MAX_AGE_DAYS", d.instrument.referenceMaxAgeDays, 1, 365),
      referenceSource: env["TWINS_AGENT_INSTRUMENT_REFERENCE"] === undefined || env["TWINS_AGENT_INSTRUMENT_REFERENCE"] === "" ? d.instrument.referenceSource : (env["TWINS_AGENT_INSTRUMENT_REFERENCE"] as string),
    },
    calendar: {
      holidaySource: src(env, "TWINS_AGENT_HOLIDAY_CALENDAR"), economicSource: src(env, "TWINS_AGENT_ECONOMIC_CALENDAR"), sessions: sessionsOf(env),
      lookAheadMinutes: int(env, "TWINS_AGENT_CALENDAR_LOOKAHEAD_MINUTES", d.calendar.lookAheadMinutes, 1, 10_080),
      criticalBefore: int(env, "TWINS_AGENT_CRITICAL_BLACKOUT_BEFORE_MINUTES", d.calendar.criticalBefore, 0, 1440), criticalAfter: int(env, "TWINS_AGENT_CRITICAL_BLACKOUT_AFTER_MINUTES", d.calendar.criticalAfter, 0, 1440),
      criticalSeverity: pick(env, "TWINS_AGENT_CRITICAL_EVENT_BLACKOUT", ["ADVERSE", "BLOCKING"], d.calendar.criticalSeverity),
      highBefore: int(env, "TWINS_AGENT_HIGH_EVENT_BEFORE_MINUTES", d.calendar.highBefore, 0, 1440), highAfter: int(env, "TWINS_AGENT_HIGH_EVENT_AFTER_MINUTES", d.calendar.highAfter, 0, 1440),
      signalOutsideSession: pick(env, "TWINS_AGENT_SIGNAL_OUTSIDE_SESSION", ["CAUTION", "ADVERSE", "BLOCKING"], d.calendar.signalOutsideSession),
      expiryDay: pick(env, "TWINS_AGENT_EXPIRY_DAY_SEVERITY", ["INFO", "CAUTION", "ADVERSE"], d.calendar.expiryDay), expiryApproaching: pick(env, "TWINS_AGENT_EXPIRY_APPROACHING_SEVERITY", ["INFO", "CAUTION", "ADVERSE"], d.calendar.expiryApproaching),
      expiryApproachingDays: int(env, "TWINS_AGENT_EXPIRY_APPROACHING_DAYS", d.calendar.expiryApproachingDays, 1, 30), nearCloseMinutes: int(env, "TWINS_AGENT_NEAR_CLOSE_MINUTES", d.calendar.nearCloseMinutes, 0, 120),
      calendarMaxAgeDays: int(env, "TWINS_AGENT_CALENDAR_MAX_AGE_DAYS", d.calendar.calendarMaxAgeDays, 1, 365),
    },
    macro: {
      source: src(env, "TWINS_AGENT_MACRO_PROVIDER"), trendLookbackSessions: int(env, "TWINS_AGENT_MACRO_TREND_LOOKBACK_SESSIONS", d.macro.trendLookbackSessions, 1, 60),
      trendSupportivePct: dec(env, "TWINS_AGENT_MACRO_TREND_SUPPORTIVE_PCT", d.macro.trendSupportivePct, 0, 20), trendCautionPct: dec(env, "TWINS_AGENT_MACRO_TREND_CAUTION_PCT", d.macro.trendCautionPct, 0, 50), trendAdversePct: dec(env, "TWINS_AGENT_MACRO_TREND_ADVERSE_PCT", d.macro.trendAdversePct, 0, 50),
      volCaution: dec(env, "TWINS_AGENT_MACRO_VOL_CAUTION", d.macro.volCaution, 0, 200), volAdverse: dec(env, "TWINS_AGENT_MACRO_VOL_ADVERSE", d.macro.volAdverse, 0, 200), volBlock: dec(env, "TWINS_AGENT_MACRO_VOL_BLOCK", d.macro.volBlock, 0, 200), volSpikePct: dec(env, "TWINS_AGENT_MACRO_VOL_SPIKE_PCT", d.macro.volSpikePct, 0.1, 500),
      moveCaution: dec(env, "TWINS_AGENT_MACRO_INDEX_MOVE_CAUTION", d.macro.moveCaution, 0, 50), moveAdverse: dec(env, "TWINS_AGENT_MACRO_INDEX_MOVE_ADVERSE", d.macro.moveAdverse, 0, 50), moveBlock: dec(env, "TWINS_AGENT_MACRO_INDEX_MOVE_BLOCK", d.macro.moveBlock, 0, 50),
      gapCaution: dec(env, "TWINS_AGENT_MACRO_GAP_CAUTION", d.macro.gapCaution, 0, 50), gapAdverse: dec(env, "TWINS_AGENT_MACRO_GAP_ADVERSE", d.macro.gapAdverse, 0, 50),
      breadthRiskOff: dec(env, "TWINS_AGENT_MACRO_BREADTH_RISK_OFF", d.macro.breadthRiskOff, 0, 1), breadthRiskOn: dec(env, "TWINS_AGENT_MACRO_BREADTH_RISK_ON", d.macro.breadthRiskOn, 0, 1),
      globalCaution: dec(env, "TWINS_AGENT_MACRO_GLOBAL_CAUTION", d.macro.globalCaution, 0, 50), globalAdverse: dec(env, "TWINS_AGENT_MACRO_GLOBAL_ADVERSE", d.macro.globalAdverse, 0, 50), currencyCaution: dec(env, "TWINS_AGENT_MACRO_CURRENCY_CAUTION", d.macro.currencyCaution, 0.01, 50),
      staleCautionMinutes: int(env, "TWINS_AGENT_MACRO_STALE_CAUTION_MINUTES", d.macro.staleCautionMinutes, 1, 20_160), unavailableMinutes: int(env, "TWINS_AGENT_MACRO_STALE_UNAVAILABLE_MINUTES", d.macro.unavailableMinutes, 1, 20_160),
      releaseBefore: int(env, "TWINS_AGENT_MACRO_RELEASE_BEFORE_MINUTES", d.macro.releaseBefore, 0, 1440), releaseAfter: int(env, "TWINS_AGENT_MACRO_RELEASE_AFTER_MINUTES", d.macro.releaseAfter, 0, 1440),
      criticalRelease: pick(env, "TWINS_AGENT_MACRO_CRITICAL_RELEASE", ["ADVERSE", "BLOCKING"], d.macro.criticalRelease),
    },
    news: {
      source: src(env, "TWINS_AGENT_NEWS_PROVIDER"), sentimentSource: src(env, "TWINS_AGENT_SENTIMENT_PROVIDER"), lookbackMinutes: int(env, "TWINS_AGENT_NEWS_LOOKBACK_MINUTES", d.news.lookbackMinutes, 1, 20_160),
      nearTermMinutes: int(env, "TWINS_AGENT_NEWS_NEAR_TERM_MINUTES", d.news.nearTermMinutes, 1, 20_160), sentimentThreshold: dec(env, "TWINS_AGENT_NEWS_SENTIMENT_THRESHOLD", d.news.sentimentThreshold, 0.01, 1),
      aggregateCaution: dec(env, "TWINS_AGENT_SENTIMENT_AGGREGATE_CAUTION", d.news.aggregateCaution, 0, 1), aggregateAdverse: dec(env, "TWINS_AGENT_SENTIMENT_AGGREGATE_ADVERSE", d.news.aggregateAdverse, 0, 1),
      aggregateMinSample: int(env, "TWINS_AGENT_SENTIMENT_MIN_SAMPLE", d.news.aggregateMinSample, 1, 10_000), minReliability: dec(env, "TWINS_AGENT_NEWS_MIN_RELIABILITY", d.news.minReliability, 0, 1),
      staleCautionMinutes: int(env, "TWINS_AGENT_NEWS_STALE_CAUTION_MINUTES", d.news.staleCautionMinutes, 1, 20_160), unavailableMinutes: int(env, "TWINS_AGENT_NEWS_STALE_UNAVAILABLE_MINUTES", d.news.unavailableMinutes, 1, 20_160),
      futureToleranceMinutes: int(env, "TWINS_AGENT_NEWS_FUTURE_TOLERANCE_MINUTES", d.news.futureToleranceMinutes, 0, 60), maxItems: int(env, "TWINS_AGENT_NEWS_MAX_ITEMS", d.news.maxItems, 1, 5000),
      criticalAdverse: pick(env, "TWINS_AGENT_NEWS_CRITICAL_ADVERSE", ["ADVERSE", "BLOCKING"], d.news.criticalAdverse),
    },
    constituent: {
      constituentSource: src(env, "TWINS_AGENT_CONSTITUENT_PROVIDER"), marketDataSource: src(env, "TWINS_AGENT_MARKET_DATA_PROVIDER"), topCount: int(env, "TWINS_AGENT_CONSTITUENT_TOP_COUNT", d.constituent.topCount, 1, 100),
      minWeight: dec(env, "TWINS_AGENT_CONSTITUENT_MIN_WEIGHT", d.constituent.minWeight, 0, 100), minCoveredWeight: dec(env, "TWINS_AGENT_CONSTITUENT_MIN_COVERED_WEIGHT", d.constituent.minCoveredWeight, 0.1, 100),
      minUsableShare: dec(env, "TWINS_AGENT_CONSTITUENT_MIN_USABLE_SHARE", d.constituent.minUsableShare, 0.01, 1), moveCaution: dec(env, "TWINS_AGENT_CONSTITUENT_MOVE_CAUTION", d.constituent.moveCaution, 0, 100),
      moveAdverse: dec(env, "TWINS_AGENT_CONSTITUENT_MOVE_ADVERSE", d.constituent.moveAdverse, 0, 100), extremeMove: dec(env, "TWINS_AGENT_CONSTITUENT_EXTREME_MOVE", d.constituent.extremeMove, 0, 100),
      impactCaution: dec(env, "TWINS_AGENT_CONSTITUENT_IMPACT_CAUTION", d.constituent.impactCaution, 0, 100), impactAdverse: dec(env, "TWINS_AGENT_CONSTITUENT_IMPACT_ADVERSE", d.constituent.impactAdverse, 0, 100),
      singleContributionAdverse: dec(env, "TWINS_AGENT_CONSTITUENT_SINGLE_CONTRIBUTION_ADVERSE", d.constituent.singleContributionAdverse, 0.01, 100), sectorConcentration: dec(env, "TWINS_AGENT_CONSTITUENT_SECTOR_CONCENTRATION", d.constituent.sectorConcentration, 0.01, 1),
      staleCautionMinutes: int(env, "TWINS_AGENT_CONSTITUENT_STALE_CAUTION_MINUTES", d.constituent.staleCautionMinutes, 1, 20_160), unavailableMinutes: int(env, "TWINS_AGENT_CONSTITUENT_STALE_UNAVAILABLE_MINUTES", d.constituent.unavailableMinutes, 1, 20_160),
      criticalWeight: dec(env, "TWINS_AGENT_CONSTITUENT_CRITICAL_WEIGHT", d.constituent.criticalWeight, 0, 100), criticalEvent: pick(env, "TWINS_AGENT_CONSTITUENT_CRITICAL_EVENT", ["ADVERSE", "BLOCKING"], d.constituent.criticalEvent),
      newsLookbackMinutes: int(env, "TWINS_AGENT_CONSTITUENT_NEWS_LOOKBACK_MINUTES", d.constituent.newsLookbackMinutes, 1, 20_160), nearTermMinutes: int(env, "TWINS_AGENT_CONSTITUENT_NEWS_NEAR_TERM_MINUTES", d.constituent.nearTermMinutes, 1, 20_160),
      sentimentThreshold: dec(env, "TWINS_AGENT_CONSTITUENT_SENTIMENT_THRESHOLD", d.constituent.sentimentThreshold, 0.01, 1), minReliability: dec(env, "TWINS_AGENT_CONSTITUENT_MIN_RELIABILITY", d.constituent.minReliability, 0, 1),
      indexUnderlyings: ((): string[] => { const v = env["TWINS_AGENT_CONSTITUENT_INDEX_UNDERLYINGS"]; if (v === undefined || v.trim() === "") return d.constituent.indexUnderlyings; const l = v.split(",").map((x) => x.trim()); if (l.some((x) => !/^[A-Z0-9&._-]{1,30}$/.test(x)) || new Set(l).size !== l.length) bad("TWINS_AGENT_CONSTITUENT_INDEX_UNDERLYINGS"); return l.sort(); })(),
      quoteMarket: ((): string => { const v = env["TWINS_AGENT_CONSTITUENT_QUOTE_MARKET"]; if (v === undefined || v === "") return d.constituent.quoteMarket; if (!/^[A-Z0-9]{2,20}$/.test(v)) bad("TWINS_AGENT_CONSTITUENT_QUOTE_MARKET"); return v; })(),
    },
    ohlc: {
      source: src(env, P + "OHLC_PROVIDER"), priceSource: src(env, P + "LAST_PRICE_PROVIDER"), market: ((): string => { const v = env[P + "OHLC_MARKET"]; if (v === undefined || v === "") return d.ohlc.market; if (!/^[A-Z0-9]{2,20}$/.test(v)) bad(P + "OHLC_MARKET"); return v; })(),
      staleCautionMinutes: int(env, P + "OHLC_STALE_CAUTION_MINUTES", d.ohlc.staleCautionMinutes, 1, 20_160), unavailableMinutes: int(env, P + "OHLC_STALE_UNAVAILABLE_MINUTES", d.ohlc.unavailableMinutes, 1, 20_160),
      maxBarAgeDays: int(env, P + "OHLC_MAX_BAR_AGE_DAYS", d.ohlc.maxBarAgeDays, 1, 400), futureToleranceMinutes: int(env, P + "OHLC_FUTURE_TOLERANCE_MINUTES", d.ohlc.futureToleranceMinutes, 0, 60),
      priceDisconnectPct: dec(env, P + "OHLC_PRICE_DISCONNECT_PCT", d.ohlc.priceDisconnectPct, 0.01, 50),
    },
    technical: {
      minBars: int(env, P + "TECH_MIN_BARS", d.technical.minBars, 1, 1000), shortLookback: int(env, P + "TECH_SHORT_LOOKBACK", d.technical.shortLookback, 1, 1000), longLookback: int(env, P + "TECH_LONG_LOOKBACK", d.technical.longLookback, 1, 1000),
      trendCautionPct: dec(env, P + "TECH_TREND_CAUTION_PCT", d.technical.trendCautionPct, 0, 100), trendAdversePct: dec(env, P + "TECH_TREND_ADVERSE_PCT", d.technical.trendAdversePct, 0, 100),
      swingStrength: int(env, P + "TECH_SWING_STRENGTH", d.technical.swingStrength, 1, 20), breakoutLookback: int(env, P + "TECH_BREAKOUT_LOOKBACK", d.technical.breakoutLookback, 1, 1000), srProximityPct: dec(env, P + "TECH_SR_PROXIMITY_PCT", d.technical.srProximityPct, 0.01, 20),
      fastMa: int(env, P + "TECH_FAST_MA", d.technical.fastMa, 1, 500), slowMa: int(env, P + "TECH_SLOW_MA", d.technical.slowMa, 1, 500), rsiPeriod: int(env, P + "TECH_RSI_PERIOD", d.technical.rsiPeriod, 1, 200),
      rsiStretched: dec(env, P + "TECH_RSI_STRETCHED", d.technical.rsiStretched, 50.01, 100), momentumAgainst: dec(env, P + "TECH_MOMENTUM_AGAINST", d.technical.momentumAgainst, 0.01, 50), rangeEfficiency: dec(env, P + "TECH_RANGE_EFFICIENCY", d.technical.rangeEfficiency, 0.01, 0.99),
      breakdownAgainst: pick(env, P + "TECH_BREAKDOWN_AGAINST", ["ADVERSE", "BLOCKING"], d.technical.breakdownAgainst), invalidation: pick(env, P + "TECH_INVALIDATION", ["ADVERSE", "BLOCKING"], d.technical.invalidation),
    },
    priceAction: {
      minBars: int(env, P + "PA_MIN_BARS", d.priceAction.minBars, 1, 1000), atrPeriod: int(env, P + "PA_ATR_PERIOD", d.priceAction.atrPeriod, 1, 500), patternWindow: int(env, P + "PA_PATTERN_WINDOW", d.priceAction.patternWindow, 1, 20),
      minBodyAtr: dec(env, P + "PA_MIN_BODY_ATR", d.priceAction.minBodyAtr, 0.01, 5), wickRatio: dec(env, P + "PA_WICK_RATIO", d.priceAction.wickRatio, 0.31, 0.99), strongRangeAtr: dec(env, P + "PA_STRONG_RANGE_ATR", d.priceAction.strongRangeAtr, 0.01, 10),
      gapCautionPct: dec(env, P + "PA_GAP_CAUTION_PCT", d.priceAction.gapCautionPct, 0, 50), gapAdversePct: dec(env, P + "PA_GAP_ADVERSE_PCT", d.priceAction.gapAdversePct, 0, 50),
      consecutiveCaution: int(env, P + "PA_CONSECUTIVE_CAUTION", d.priceAction.consecutiveCaution, 1, 100), consecutiveAdverse: int(env, P + "PA_CONSECUTIVE_ADVERSE", d.priceAction.consecutiveAdverse, 1, 100),
      expansionRatio: dec(env, P + "PA_EXPANSION_RATIO", d.priceAction.expansionRatio, 1.01, 50), expansionAdverseRatio: dec(env, P + "PA_EXPANSION_ADVERSE_RATIO", d.priceAction.expansionAdverseRatio, 1.02, 50),
      contractionRatio: dec(env, P + "PA_CONTRACTION_RATIO", d.priceAction.contractionRatio, 0.01, 0.99), extremeLookback: int(env, P + "PA_EXTREME_LOOKBACK", d.priceAction.extremeLookback, 1, 1000),
      extremeProximityPct: dec(env, P + "PA_EXTREME_PROXIMITY_PCT", d.priceAction.extremeProximityPct, 0.01, 20), exhaustionRun: int(env, P + "PA_EXHAUSTION_RUN", d.priceAction.exhaustionRun, 1, 50),
      criticalReversal: pick(env, P + "PA_CRITICAL_REVERSAL", ["ADVERSE", "BLOCKING"], d.priceAction.criticalReversal),
    },
    quotes: {
      source: src(env, P + "QUOTE_PROVIDER"), optionSource: src(env, P + "OPTION_QUOTE_PROVIDER"), chainSource: src(env, P + "OPTION_CHAIN_PROVIDER"),
      staleCautionMinutes: int(env, P + "QUOTE_STALE_CAUTION_MINUTES", d.quotes.staleCautionMinutes, 1, 1440), unavailableMinutes: int(env, P + "QUOTE_STALE_UNAVAILABLE_MINUTES", d.quotes.unavailableMinutes, 1, 1440),
      futureToleranceMinutes: int(env, P + "QUOTE_FUTURE_TOLERANCE_MINUTES", d.quotes.futureToleranceMinutes, 0, 60),
    },
    liquidity: {
      spreadCautionPct: dec(env, P + "LIQ_SPREAD_CAUTION_PCT", d.liquidity.spreadCautionPct, 0.01, 100), spreadAdversePct: dec(env, P + "LIQ_SPREAD_ADVERSE_PCT", d.liquidity.spreadAdversePct, 0.01, 100), spreadExtremePct: dec(env, P + "LIQ_SPREAD_EXTREME_PCT", d.liquidity.spreadExtremePct, 0.01, 100),
      optionSpreadCautionPct: dec(env, P + "LIQ_OPTION_SPREAD_CAUTION_PCT", d.liquidity.optionSpreadCautionPct, 0.01, 200), optionSpreadAdversePct: dec(env, P + "LIQ_OPTION_SPREAD_ADVERSE_PCT", d.liquidity.optionSpreadAdversePct, 0.01, 200),
      optionSpreadExtremePct: dec(env, P + "LIQ_OPTION_SPREAD_EXTREME_PCT", d.liquidity.optionSpreadExtremePct, 0.01, 200), extremeSeverity: pick(env, P + "LIQ_EXTREME_SEVERITY", ["ADVERSE", "BLOCKING"], d.liquidity.extremeSeverity),
      volumeThinRatio: dec(env, P + "LIQ_VOLUME_THIN_RATIO", d.liquidity.volumeThinRatio, 0.01, 10), poorAvgVolume: int(env, P + "LIQ_POOR_AVG_VOLUME", d.liquidity.poorAvgVolume, 0, 99_999),
      minOpenInterest: int(env, P + "LIQ_MIN_OPEN_INTEREST", d.liquidity.minOpenInterest, 0, 99_999), poorOpenInterest: int(env, P + "LIQ_POOR_OPEN_INTEREST", d.liquidity.poorOpenInterest, 0, 99_999),
      minDepthQuantity: int(env, P + "LIQ_MIN_DEPTH_QUANTITY", d.liquidity.minDepthQuantity, 0, 99_999), lastOutsideQuotePct: dec(env, P + "LIQ_LAST_OUTSIDE_QUOTE_PCT", d.liquidity.lastOutsideQuotePct, 0.01, 50),
      entryDeviationCautionPct: dec(env, P + "LIQ_ENTRY_DEVIATION_CAUTION_PCT", d.liquidity.entryDeviationCautionPct, 0.01, 100), entryDeviationAdversePct: dec(env, P + "LIQ_ENTRY_DEVIATION_ADVERSE_PCT", d.liquidity.entryDeviationAdversePct, 0.01, 100),
      optionDeviationMultiplier: dec(env, P + "LIQ_OPTION_DEVIATION_MULTIPLIER", d.liquidity.optionDeviationMultiplier, 1, 20), lastPriceDisconnectPct: dec(env, P + "LIQ_LAST_PRICE_DISCONNECT_PCT", d.liquidity.lastPriceDisconnectPct, 0.01, 50),
    },
    optionsRisk: {
      ivCaution: dec(env, P + "OPT_IV_CAUTION", d.optionsRisk.ivCaution, 0.01, 1000), ivAdverse: dec(env, P + "OPT_IV_ADVERSE", d.optionsRisk.ivAdverse, 0.01, 1000), ivExtreme: dec(env, P + "OPT_IV_EXTREME", d.optionsRisk.ivExtreme, 0.01, 1000),
      ivSpikeCautionPct: dec(env, P + "OPT_IV_SPIKE_CAUTION_PCT", d.optionsRisk.ivSpikeCautionPct, 0.01, 1000), ivSpikeAdversePct: dec(env, P + "OPT_IV_SPIKE_ADVERSE_PCT", d.optionsRisk.ivSpikeAdversePct, 0.01, 1000),
      ivSpikeExtremePct: dec(env, P + "OPT_IV_SPIKE_EXTREME_PCT", d.optionsRisk.ivSpikeExtremePct, 0.01, 1000), ivAtmRatioCaution: dec(env, P + "OPT_IV_ATM_RATIO_CAUTION", d.optionsRisk.ivAtmRatioCaution, 1.01, 20),
      expiryCautionDays: int(env, P + "OPT_EXPIRY_CAUTION_DAYS", d.optionsRisk.expiryCautionDays, 1, 60), expiryAdverseHours: int(env, P + "OPT_EXPIRY_ADVERSE_HOURS", d.optionsRisk.expiryAdverseHours, 1, 1440),
      expiryExtremeHours: int(env, P + "OPT_EXPIRY_EXTREME_HOURS", d.optionsRisk.expiryExtremeHours, 0, 1440),
      expiryCloseUtc: ((): string => { const v = env[P + "OPT_EXPIRY_CLOSE_UTC"]; if (v === undefined || v === "") return d.optionsRisk.expiryCloseUtc; if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) bad(P + "OPT_EXPIRY_CLOSE_UTC"); return v; })(),
      thetaCautionPct: dec(env, P + "OPT_THETA_CAUTION_PCT", d.optionsRisk.thetaCautionPct, 0.01, 100), thetaAdversePct: dec(env, P + "OPT_THETA_ADVERSE_PCT", d.optionsRisk.thetaAdversePct, 0.01, 100),
      gammaWindowDays: int(env, P + "OPT_GAMMA_WINDOW_DAYS", d.optionsRisk.gammaWindowDays, 1, 30), gammaCaution: dec(env, P + "OPT_GAMMA_CAUTION", d.optionsRisk.gammaCaution, 0.0001, 1), gammaAdverse: dec(env, P + "OPT_GAMMA_ADVERSE", d.optionsRisk.gammaAdverse, 0.0001, 1),
      vegaCautionPct: dec(env, P + "OPT_VEGA_CAUTION_PCT", d.optionsRisk.vegaCautionPct, 0.01, 100), deltaLow: dec(env, P + "OPT_DELTA_LOW", d.optionsRisk.deltaLow, 0.0001, 0.99), deltaHigh: dec(env, P + "OPT_DELTA_HIGH", d.optionsRisk.deltaHigh, 0.01, 0.9999),
      otmCautionPct: dec(env, P + "OPT_OTM_CAUTION_PCT", d.optionsRisk.otmCautionPct, 0.01, 100), otmAdversePct: dec(env, P + "OPT_OTM_ADVERSE_PCT", d.optionsRisk.otmAdversePct, 0.01, 100), itmCautionPct: dec(env, P + "OPT_ITM_CAUTION_PCT", d.optionsRisk.itmCautionPct, 0.01, 100),
      minPremium: dec(env, P + "OPT_MIN_PREMIUM", d.optionsRisk.minPremium, 0, 99_999), spreadCautionPct: dec(env, P + "OPT_SPREAD_CAUTION_PCT", d.optionsRisk.spreadCautionPct, 0.01, 200), spreadAdversePct: dec(env, P + "OPT_SPREAD_ADVERSE_PCT", d.optionsRisk.spreadAdversePct, 0.01, 200),
      entryDeviationCautionPct: dec(env, P + "OPT_ENTRY_DEVIATION_CAUTION_PCT", d.optionsRisk.entryDeviationCautionPct, 0.01, 1000), entryDeviationAdversePct: dec(env, P + "OPT_ENTRY_DEVIATION_ADVERSE_PCT", d.optionsRisk.entryDeviationAdversePct, 0.01, 1000),
      minOpenInterest: int(env, P + "OPT_MIN_OPEN_INTEREST", d.optionsRisk.minOpenInterest, 0, 99_999), poorOpenInterest: int(env, P + "OPT_POOR_OPEN_INTEREST", d.optionsRisk.poorOpenInterest, 0, 99_999),
      minVolume: int(env, P + "OPT_MIN_VOLUME", d.optionsRisk.minVolume, 0, 99_999), poorVolume: int(env, P + "OPT_POOR_VOLUME", d.optionsRisk.poorVolume, 0, 99_999),
      stopInvalidation: pick(env, P + "OPT_STOP_INVALIDATION", ["ADVERSE", "BLOCKING"], d.optionsRisk.stopInvalidation), extremeSeverity: pick(env, P + "OPT_EXTREME_SEVERITY", ["ADVERSE", "BLOCKING"], d.optionsRisk.extremeSeverity),
      modelRatePct: ((): number | null => { const v = env[P + "OPT_MODEL_RATE_PCT"]; if (v === undefined || v === "") return d.optionsRisk.modelRatePct; if (!/^\d{1,2}(?:\.\d{1,4})?$/.test(v) || Number(v) > 25) bad(P + "OPT_MODEL_RATE_PCT"); return Number(v); })(),
      modelUnderlying: pick(env, P + "OPT_MODEL_UNDERLYING", ["SPOT", "FUTURES"], d.optionsRisk.modelUnderlying),
    },
    historical: {
      patternSource: src(env, P + "HISTORICAL_PATTERN_PROVIDER"), outcomeSource: src(env, P + "HISTORICAL_OUTCOME_PROVIDER"), minSample: int(env, P + "HIST_MIN_SAMPLE", d.historical.minSample, 1, 100_000),
      staleCautionDays: int(env, P + "HIST_STALE_CAUTION_DAYS", d.historical.staleCautionDays, 1, 3650), unavailableDays: int(env, P + "HIST_STALE_UNAVAILABLE_DAYS", d.historical.unavailableDays, 1, 3650),
      lastObservedMaxDays: int(env, P + "HIST_LAST_OBSERVED_MAX_DAYS", d.historical.lastObservedMaxDays, 1, 3650), futureToleranceMinutes: int(env, P + "HIST_FUTURE_TOLERANCE_MINUTES", d.historical.futureToleranceMinutes, 0, 60),
      wilsonZ: dec(env, P + "HIST_WILSON_Z", d.historical.wilsonZ, 0.01, 4), winLowerSupportive: dec(env, P + "HIST_WIN_LOWER_SUPPORTIVE", d.historical.winLowerSupportive, 0.01, 0.99),
      winUpperCaution: dec(env, P + "HIST_WIN_UPPER_CAUTION", d.historical.winUpperCaution, 0.01, 1), winUpperAdverse: dec(env, P + "HIST_WIN_UPPER_ADVERSE", d.historical.winUpperAdverse, 0.01, 1),
      expectancyLowerSupportiveR: sdec(env, P + "HIST_EXPECTANCY_LOWER_SUPPORTIVE_R", d.historical.expectancyLowerSupportiveR), expectancyCautionR: sdec(env, P + "HIST_EXPECTANCY_CAUTION_R", d.historical.expectancyCautionR),
      expectancyAdverseR: sdec(env, P + "HIST_EXPECTANCY_ADVERSE_R", d.historical.expectancyAdverseR), maxUnverifiableRate: dec(env, P + "HIST_MAX_UNVERIFIABLE_RATE", d.historical.maxUnverifiableRate, 0, 1),
      criticalWinUpper: dec(env, P + "HIST_CRITICAL_WIN_UPPER", d.historical.criticalWinUpper, 0.01, 1), criticalExpectancyR: sdec(env, P + "HIST_CRITICAL_EXPECTANCY_R", d.historical.criticalExpectancyR),
      criticalMinSample: int(env, P + "HIST_CRITICAL_MIN_SAMPLE", d.historical.criticalMinSample, 1, 99_999), criticalSeverity: pick(env, P + "HIST_CRITICAL_SEVERITY", ["ADVERSE", "BLOCKING"], d.historical.criticalSeverity),
      minRegimeShare: dec(env, P + "HIST_MIN_REGIME_SHARE", d.historical.minRegimeShare, 0, 1), minVolatilityShare: dec(env, P + "HIST_MIN_VOLATILITY_SHARE", d.historical.minVolatilityShare, 0, 1),
      minLevelForSupport: int(env, P + "HIST_MIN_LEVEL_FOR_SUPPORT", d.historical.minLevelForSupport, 1, 4), regimeLookback: int(env, P + "HIST_REGIME_LOOKBACK", d.historical.regimeLookback, 1, 500),
      regimeEfficiency: dec(env, P + "HIST_REGIME_EFFICIENCY", d.historical.regimeEfficiency, 0.01, 0.99), atrPeriod: int(env, P + "HIST_ATR_PERIOD", d.historical.atrPeriod, 1, 500),
      volatilityLowPct: dec(env, P + "HIST_VOLATILITY_LOW_PCT", d.historical.volatilityLowPct, 0.01, 100), volatilityHighPct: dec(env, P + "HIST_VOLATILITY_HIGH_PCT", d.historical.volatilityHighPct, 0.01, 100),
    },
    challenger: {
      minRewardRisk: dec(env, P + "CHAL_MIN_REWARD_RISK", d.challenger.minRewardRisk, 0.01, 100), adverseRewardRisk: dec(env, P + "CHAL_ADVERSE_REWARD_RISK", d.challenger.adverseRewardRisk, 0.01, 100),
      stopRiskTolerancePts: dec(env, P + "CHAL_STOP_RISK_TOLERANCE_PTS", d.challenger.stopRiskTolerancePts, 0, 50), adverseShareCaution: dec(env, P + "CHAL_ADVERSE_SHARE_CAUTION", d.challenger.adverseShareCaution, 0.01, 1),
      adverseShareAdverse: dec(env, P + "CHAL_ADVERSE_SHARE_ADVERSE", d.challenger.adverseShareAdverse, 0.01, 1), dataQualityCaution: int(env, P + "CHAL_DATA_QUALITY_CAUTION", d.challenger.dataQualityCaution, 1, 1000),
      dataQualityAdverse: int(env, P + "CHAL_DATA_QUALITY_ADVERSE", d.challenger.dataQualityAdverse, 1, 1000), thinEvidenceShare: dec(env, P + "CHAL_THIN_EVIDENCE_SHARE", d.challenger.thinEvidenceShare, 0.01, 1),
      overconfidenceScore: dec(env, P + "CHAL_OVERCONFIDENCE_SCORE", d.challenger.overconfidenceScore, 0, 100), overconfidenceAdverseShare: dec(env, P + "CHAL_OVERCONFIDENCE_ADVERSE_SHARE", d.challenger.overconfidenceAdverseShare, 0.01, 1),
      criticalSupportive: int(env, P + "CHAL_CRITICAL_SUPPORTIVE", d.challenger.criticalSupportive, 1, 50), criticalAdverse: int(env, P + "CHAL_CRITICAL_ADVERSE", d.challenger.criticalAdverse, 1, 50),
      criticalConfidence: dec(env, P + "CHAL_CRITICAL_CONFIDENCE", d.challenger.criticalConfidence, 0, 100), supportMinAgents: int(env, P + "CHAL_SUPPORT_MIN_AGENTS", d.challenger.supportMinAgents, 1, 50),
      supportShare: dec(env, P + "CHAL_SUPPORT_SHARE", d.challenger.supportShare, 0.01, 1), criticalSeverity: pick(env, P + "CHAL_CRITICAL_SEVERITY", ["ADVERSE", "BLOCKING"], d.challenger.criticalSeverity),
      incoherenceSeverity: pick(env, P + "CHAL_INCOHERENCE_SEVERITY", ["ADVERSE", "BLOCKING"], d.challenger.incoherenceSeverity),
    },
  });
}
