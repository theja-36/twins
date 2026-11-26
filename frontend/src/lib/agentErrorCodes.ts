/**
 * WHY A RESEARCH AGENT DID NOT RUN, in plain words. The stored report keeps the agent's own code (shown as it is, never hidden); this adds one sentence beside it. A code this file has no
 * sentence for gets none, and the code alone is shown: nothing is guessed. These sentences describe; they never soften: an agent that did not run is "no evidence", never a pass.
 */
const SOURCE: Record<string, string> = {
  PATTERN_PROVIDER: "historical pattern", OUTCOME_PROVIDER: "historical outcome", CONSTITUENT_PROVIDER: "index constituents", CONSTITUENT_NEWS: "constituent news", MACRO_PROVIDER: "macro data", HOLIDAY_CALENDAR: "market holiday calendar",
  ECONOMIC_CALENDAR: "economic calendar", NEWS_PROVIDER: "news", SENTIMENT_PROVIDER: "sentiment", OHLC_PROVIDER: "price bar", QUOTE_PROVIDER: "quote", OPTION_QUOTE_PROVIDER: "option quote", CHAIN: "option chain",
  INSTRUMENT_REFERENCE: "instrument list", MARKET_DATA: "market data", PROVIDER: "market regime", CALENDAR_PROVIDER: "calendar",
};
const EXACT: Record<string, string> = {
  DEPENDENCY_NOT_COMPLETED: "It reviews the other agents' results, and at least one of them did not complete, so it did not run.",
  DEPENDENCY_DISABLED: "An agent it depends on is switched off, so it did not run.",
  MISSING_REQUIRED_INPUT: "It needs an input this candidate does not have. A candidate the scanner found by itself has no signal message, so there is nothing for a signal check to read.",
  MISSING_CONTEXT: "An input it needs was not supplied for this candidate.",
  AGENT_TIMEOUT: "It did not finish in the time allowed.", TIMEOUT: "It did not finish in the time allowed.", AGENT_ERROR: "It stopped with an error.",
  QUOTE_NOT_AVAILABLE: "The quote file holds no quote for this instrument. It may be outside the strikes that were read; refresh option data and research again.",
  OPTION_QUOTE_NOT_AVAILABLE: "The option-quote file holds no quote for this contract. It may be outside the strikes that were read; refresh option data and research again.",
  OPTION_QUOTE_NO_PRICE: "The option quote has no premium, bid or ask.",
  QUOTE_NO_BID_ASK: "The quote shows no bid and no ask, so there is no market to judge.",
  CONTRACT_INCOMPLETE: "The contract is not fully stated (expiry, strike or type is missing), so there is nothing to quote.",
  UNDERLYING_PRICE_UNAVAILABLE: "No price for the underlying was available from the quote, the chain or the price bars.",
  LAST_PRICE_UNAVAILABLE: "No last price was available.",
  INDEX_NEEDS_INSTRUMENT_REFERENCE: "An index has no market of its own, and no instrument list is loaded to find its nearest future.",
  INDEX_FUTURE_NOT_LISTED: "An index has no market of its own, and the instrument list shows no future for it from today on.",
  INSTRUMENT_REFERENCE_NOT_LOADED: "The instrument list has not been written yet. Refresh option data first.",
  INSTRUMENT_TYPE_UNSUPPORTED: "This kind of instrument is not covered by this agent.",
  OHLC_DATA_NOT_AVAILABLE: "The price-bar file holds no bars for this instrument.", OHLC_HISTORY_INSUFFICIENT: "There are too few price bars to judge.", OHLC_SYMBOL_MISMATCH: "The price bars are for a different instrument.",
  INSUFFICIENT_SAMPLE: "There are too few past cases to judge.", NO_MATCHING_PATTERN: "No past case matches this setup.", NO_REGIME: "No market regime has been computed.", REGIME_UNUSABLE: "The market regime on record cannot be used (too old, or for another market).",
  INDEX_NOT_COVERED: "This index is not covered by the constituents data.", HOLIDAY_CALENDAR_DATE_NOT_COVERED: "The holiday calendar does not cover this date.", ECONOMIC_CALENDAR_NOT_COVERING_NOW: "The economic calendar does not cover this time.",
  DIRECTION_UNKNOWN: "The candidate's direction is not known.", NO_AGENT_EVIDENCE: "No other agent produced evidence to review.",
};
export function whyAgentDidNotRun(code: string | null | undefined): string | null {
  if (!code) return null;
  if (EXACT[code]) return EXACT[code] as string;
  const tail = (suffix: string): string | null => (code.endsWith(suffix) ? SOURCE[code.slice(0, -suffix.length)] ?? null : null);
  let s = tail("_NOT_CONFIGURED"); if (s) return `No ${s} source is connected on this server, so this check has no evidence.`;
  s = tail("_UNAVAILABLE"); if (s) return `The ${s} source could not be read.`;
  if (/_MALFORMED$/.test(code)) return "The data for this check failed validation, so none of it was used.";
  if (/_TOO_OLD$/.test(code)) return "The data for this check was too old to use.";
  if (/_FROM_FUTURE$/.test(code)) return "The data for this check is dated ahead of the clock, so it was not used.";
  return null;
}
