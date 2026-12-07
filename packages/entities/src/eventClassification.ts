import type { schema } from "@twins/database";

type NewsEventType = (typeof schema.newsEventTypeEnum.enumValues)[number];

/**
 * Purely deterministic keyword classification (spec: "Do not use AI
 * simply because it is available"). Returns null - not a guess - when no
 * keyword set matches, so an event stays untyped rather than being
 * forced into the nearest category.
 *
 * Versions:
 *   event-keywords-v1        the original global phrase list (KEYWORD_RULES, substring match).
 *   event-keywords-v2-india  (Phase C, NW-11, 2 Dec 2026) = v1 FIRST, unchanged, then Indian-market rules (INDIA_RULES, whole-word regular expressions) ONLY
 *                            when v1 found nothing. Strictly additive: a text v1 typed keeps exactly its v1 type. Every India rule maps to an EXISTING
 *                            `news_event_type` value (no migration); vocabulary with no fitting type (Union Budget, F&O expiry, FPI flows, IPOs, block deals ...)
 *                            is reported as a TAG (`indiaMarketTags`), never forced into a type.
 */
export const EVENT_KEYWORDS_VERSION_V1 = "event-keywords-v1";
export const EVENT_KEYWORDS_VERSION = "event-keywords-v2-india";

const KEYWORD_RULES: Array<{ type: NewsEventType; keywords: string[] }> = [
  { type: "earnings", keywords: ["earnings", "quarterly results", "q1 results", "q2 results", "q3 results", "q4 results", "net profit", "revenue rose", "revenue fell"] },
  { type: "merger_acquisition", keywords: ["acquire", "acquisition", "merger", "to buy", "takeover"] },
  { type: "management_change", keywords: ["ceo steps down", "ceo resigns", "appoints new ceo", "names new ceo", "chief executive resigns", "board appoints"] },
  { type: "dividend", keywords: ["dividend"] },
  { type: "buyback", keywords: ["buyback", "share repurchase"] },
  { type: "bankruptcy", keywords: ["bankruptcy", "files for chapter 11", "insolvency"] },
  { type: "regulatory_action", keywords: ["regulatory action", "fined by", "penalty imposed", "sebi order", "regulator probe"] },
  { type: "exchange_halt", keywords: ["trading halted", "circuit breaker", "exchange halt"] },
  { type: "index_rebalance", keywords: ["index rebalance", "added to the index", "removed from the index"] },
  { type: "major_price_event", keywords: ["shares plunge", "shares surge", "stock crashes", "stock soars"] },
  { type: "liquidity_event", keywords: ["liquidity crunch", "liquidity crisis"] },
  { type: "interest_rate_decision", keywords: ["repo rate", "interest rate decision", "rate hike", "rate cut", "policy rate"] },
  { type: "inflation_release", keywords: ["inflation data", "cpi print", "consumer price index"] },
  { type: "employment_report", keywords: ["jobs report", "unemployment rate", "nonfarm payrolls", "employment report"] },
  { type: "gdp_release", keywords: ["gdp growth", "gdp data", "gross domestic product"] },
  { type: "central_bank_statement", keywords: ["central bank statement", "monetary policy statement", "fomc statement"] },
  { type: "sanctions", keywords: ["sanctions imposed", "new sanctions", "sanctions on"] },
  { type: "conflict_escalation", keywords: ["conflict escalates", "military strike", "war escalation"] },
  { type: "election", keywords: ["general election", "election results", "election victory"] },
  { type: "trade_restriction", keywords: ["trade restriction", "export ban", "import ban"] },
  { type: "tariff", keywords: ["tariff", "tariffs imposed"] },
  { type: "oil_supply_disruption", keywords: ["oil supply disruption", "opec cuts", "oil production cut"] },
  { type: "commodity_move", keywords: ["gold prices", "commodity prices", "crude oil prices"] },
  { type: "currency_event", keywords: ["currency devaluation", "rupee falls", "dollar strengthens", "currency intervention"] },
];

/** Index names used by the index-rebalance and broad-market rules. */
const INDEX = String.raw`(?:nifty(?: ?50| next 50| bank| it| midcap(?: \d+)?| smallcap(?: \d+)?| fin(?:ancial)? services)?|bank ?nifty|sensex|bse ?\d{2,3}|fin ?nifty|midcap nifty|msci|ftse)`;
const W = (s: string): RegExp => new RegExp(String.raw`(?<![a-z0-9])(?:${s})(?![a-z0-9])`);

/** Indian-market rules (v2). Whole-word, lower-case, first match wins; consulted only when v1 found nothing. */
const INDIA_RULES: Array<{ type: NewsEventType; re: RegExp[] }> = [
  { type: "interest_rate_decision", re: [W(String.raw`monetary policy committee|mpc (?:meeting|decision|outcome|vote|minutes)|reverse repo|repo`), W(String.raw`(?:rbi|reserve bank)(?: of india)?[^.]{0,60}(?:policy|rates?|hikes?|cuts?|holds?|keeps?|crr|slr|sdf|msf)`), W(String.raw`(?:crr|slr|sdf|msf) (?:cut|hike|unchanged)`)] },
  { type: "central_bank_statement", re: [W(String.raw`rbi governor|rbi deputy governor|rbi (?:bulletin|circular|notification|guidelines|directions|statement)|reserve bank (?:circular|notification|guidelines|directions)`)] },
  { type: "earnings", re: [W(String.raw`(?:q[1-4]|quarter|quarterly|half[- ]yearly|annual|full[- ]year)(?:\s?fy\s?\d{2,4})?[^.]{0,40}(?:results?|profit|pat|ebitda|revenue|earnings)`), W(String.raw`(?:standalone|consolidated) (?:net )?(?:profit|loss|pat|revenue)`), W(String.raw`(?:pat|ebitda|revenue from operations|topline|bottomline)[^.]{0,30}(?:rises?|falls?|jumps?|declines?|grows?|drops?|surges?|slumps?|up|down)`), W(String.raw`board meeting[^.]{0,60}(?:financial )?results`)] },
  { type: "regulatory_action", re: [W(String.raw`sebi[^.]{0,60}(?:orders?|bans?|barr?ed|bars|penalty|penalises|penalizes|fines?|fined|show[- ]cause|settlement|debars?|attaches|impounds?|interim order|adjudication|crackdown|probe)`), W(String.raw`(?:f&o|fno|f and o) ban|ban period|mwpl`), W(String.raw`(?:nse|bse)[^.]{0,40}(?:penalty|penalises|suspends?|suspension|show[- ]cause|delists?)`), W(String.raw`sebi[^.]{0,40}(?:circular|consultation paper|framework|norms|rules|amends?|tightens|eases)`)] },
  { type: "index_rebalance", re: [W(String.raw`${INDEX}[^.]{0,60}(?:rejig|rebalanc\w*|reshuffle|reconstitution|inclusion|exclusion|to include|to exclude|gets? included|gets? excluded|added to|removed from|replaces?|to replace)`), W(String.raw`index (?:rejig|reshuffle|reconstitution|review|inclusion|exclusion)|semi-?annual (?:index )?review`)] },
  { type: "exchange_halt", re: [W(String.raw`trading (?:suspended|halt(?:ed)?)|market[- ]wide circuit|(?:nse|bse) (?:outage|glitch)|trading (?:glitch|outage)`)] },
  { type: "major_price_event", re: [W(String.raw`(?:upper|lower) circuit`), W(String.raw`${INDEX}[^.]{0,40}(?:crash(?:es|ed)?|tanks?|tanked|plunges?|plunged|zooms?|soars?|soared|surges?|surged|slumps?|tumbles?|tumbled|rall(?:y|ies|ied)|record high|record low|all[- ]time high)`)] },
  { type: "inflation_release", re: [W(String.raw`cpi|wpi|retail inflation|wholesale inflation|headline inflation|core inflation|food inflation`)] },
  { type: "gdp_release", re: [W(String.raw`gdp|gva|national income estimates?`)] },
  { type: "currency_event", re: [W(String.raw`rupee[^.]{0,40}(?:falls?|fell|rises?|rose|slips?|slipped|gains?|gained|record low|record high|weakens?|strengthens?|hits|closes|opens|depreciat\w+|appreciat\w+)`), W(String.raw`usd\s?/\s?inr|usdinr|forex reserves?`)] },
  { type: "merger_acquisition", re: [W(String.raw`open offer|amalgamation|scheme of arrangement|stake (?:sale|buy|purchase|acquisition)|demerger|delisting offer`)] },
  { type: "dividend", re: [W(String.raw`record date[^.]{0,40}dividend|interim payout|final payout`)] },
  { type: "liquidity_event", re: [W(String.raw`liquidity (?:deficit|surplus|infusion|injection|tightness)|variable rate (?:repo|reverse repo) auction|vrr auction|vrrr auction|omo (?:purchase|sale)|open market operations?`)] },
];

/** Indian-market vocabulary tags (v2). Multi-label, deterministic. A tag is a fact about the WORDS of the text, not a type and not a judgement. */
export const INDIA_EVENT_TAGS = [
  "RBI_POLICY", "UNION_BUDGET", "CORPORATE_RESULTS", "FO_EXPIRY", "SEBI_ORDER", "SEBI_CIRCULAR", "INDEX_REBALANCE", "FO_BAN", "BLOCK_DEAL",
  "INFLATION_DATA", "GDP_DATA", "IIP_DATA", "GST_DATA", "FPI_FLOWS", "RUPEE_MOVE", "IPO_LISTING", "CORPORATE_ACTION",
] as const;
export type IndiaEventTag = (typeof INDIA_EVENT_TAGS)[number];
const TAG_RULES: Array<{ tag: IndiaEventTag; re: RegExp }> = [
  { tag: "RBI_POLICY", re: W(String.raw`monetary policy committee|mpc (?:meeting|decision|outcome|vote|minutes)|(?:rbi|reserve bank)[^.]{0,60}(?:policy|repo|rates?|crr|slr|sdf|msf)|repo rate`) },
  { tag: "UNION_BUDGET", re: W(String.raw`union budget|interim budget|budget (?:20\d{2}|fy\s?\d{2,4}|day|session|speech|announcement)|finance minister[^.]{0,40}budget|fiscal deficit|capital gains tax|securities transaction tax|stt`) },
  { tag: "CORPORATE_RESULTS", re: W(String.raw`(?:q[1-4]|quarter|quarterly|half[- ]yearly|annual|full[- ]year)(?:\s?fy\s?\d{2,4})?[^.]{0,40}(?:results?|profit|pat|ebitda|revenue|earnings)|(?:standalone|consolidated) (?:net )?(?:profit|loss|pat|revenue)|earnings`) },
  { tag: "FO_EXPIRY", re: W(String.raw`(?:weekly|monthly|quarterly) expiry|expiry (?:day|week|session)|(?:f&o|fno|derivatives?|options?) expiry|expiry of (?:the )?(?:nifty|bank ?nifty|sensex|fin ?nifty)|(?:nifty|bank ?nifty|sensex|fin ?nifty)[^.]{0,30}expiry|rollover`) },
  { tag: "SEBI_ORDER", re: W(String.raw`sebi[^.]{0,60}(?:orders?|bans?|barr?ed|bars|penalty|penalises|penalizes|fines?|fined|show[- ]cause|settlement|debars?|attaches|impounds?|interim order|adjudication)`) },
  { tag: "SEBI_CIRCULAR", re: W(String.raw`sebi[^.]{0,40}(?:circular|consultation paper|framework|norms|rules|amends?|tightens|eases)`) },
  { tag: "INDEX_REBALANCE", re: W(String.raw`${INDEX}[^.]{0,60}(?:rejig|rebalanc\w*|reshuffle|reconstitution|inclusion|exclusion|to include|to exclude|gets? included|gets? excluded|added to|removed from|replaces?|to replace)|index (?:rejig|reshuffle|reconstitution|review|inclusion|exclusion)|semi-?annual (?:index )?review`) },
  { tag: "FO_BAN", re: W(String.raw`(?:f&o|fno|f and o) ban|ban period|mwpl`) },
  { tag: "BLOCK_DEAL", re: W(String.raw`block deals?|bulk deals?|block trade`) },
  { tag: "INFLATION_DATA", re: W(String.raw`cpi|wpi|retail inflation|wholesale inflation|headline inflation|core inflation|food inflation|consumer price index`) },
  { tag: "GDP_DATA", re: W(String.raw`gdp|gva|gross domestic product`) },
  { tag: "IIP_DATA", re: W(String.raw`iip|industrial (?:output|production)|core sector|eight core|pmi`) },
  { tag: "GST_DATA", re: W(String.raw`gst (?:collections?|revenue|mop[- ]up|council)`) },
  { tag: "FPI_FLOWS", re: W(String.raw`fpis?|fiis?|diis?|foreign (?:portfolio )?investors?|foreign institutional investors?`) },
  { tag: "RUPEE_MOVE", re: W(String.raw`rupee|usd\s?/\s?inr|usdinr|forex reserves?`) },
  { tag: "IPO_LISTING", re: W(String.raw`ipos?|initial public offer(?:ing)?|listing (?:day|gains?|ceremony)|lists? at a premium|lists? at a discount|grey market premium|gmp|anchor investors?`) },
  { tag: "CORPORATE_ACTION", re: W(String.raw`dividend|bonus (?:issue|shares)|stock split|share split|rights issue|buyback|record date`) },
];

const norm = (text: string): string => text.toLowerCase().replace(/\s+/g, " ");

/** v1 exactly as it was (kept for the coverage comparison and for re-classification under a named version). */
export function classifyEventTypeV1(text: string): NewsEventType | null {
  const normalized = text.toLowerCase();
  for (const rule of KEYWORD_RULES) {
    if (rule.keywords.some((keyword) => normalized.includes(keyword))) {
      return rule.type;
    }
  }
  return null;
}

/** Current classifier (event-keywords-v2-india): v1 first; the Indian-market rules only when v1 found nothing; otherwise null. */
export function classifyEventType(text: string): NewsEventType | null {
  const v1 = classifyEventTypeV1(text);
  if (v1) return v1;
  const t = norm(text);
  for (const rule of INDIA_RULES) if (rule.re.some((re) => re.test(t))) return rule.type;
  return null;
}

/** Indian-market vocabulary tags present in the text (in INDIA_EVENT_TAGS order). */
export function indiaMarketTags(text: string): IndiaEventTag[] {
  const t = norm(text);
  return TAG_RULES.filter((r) => r.re.test(t)).map((r) => r.tag);
}

export interface EventKeywordCoverage {
  version: string; total: number;
  /** Texts typed by v1 / by the current version, and their share of the total (null when total is 0). */
  typedV1: number; typed: number; typedShareV1: number | null; typedShare: number | null;
  /** Texts with at least one India tag, and texts typed OR tagged. */
  tagged: number; typedOrTagged: number; typedOrTaggedShare: number | null;
  byType: Record<string, number>; byTag: Record<string, number>;
}
/** Coverage of the keyword classifier over a set of texts (headline + excerpt). Deterministic; counts only. */
export function eventKeywordCoverage(texts: Iterable<string>): EventKeywordCoverage {
  const c: EventKeywordCoverage = { version: EVENT_KEYWORDS_VERSION, total: 0, typedV1: 0, typed: 0, typedShareV1: null, typedShare: null, tagged: 0, typedOrTagged: 0, typedOrTaggedShare: null, byType: {}, byTag: {} };
  for (const text of texts) {
    c.total++;
    if (classifyEventTypeV1(text)) c.typedV1++;
    const type = classifyEventType(text), tags = indiaMarketTags(text);
    if (type) { c.typed++; c.byType[type] = (c.byType[type] ?? 0) + 1; }
    if (tags.length) c.tagged++;
    for (const tag of tags) c.byTag[tag] = (c.byTag[tag] ?? 0) + 1;
    if (type || tags.length) c.typedOrTagged++;
  }
  const share = (n: number): number | null => (c.total ? Math.round((n / c.total) * 1000) / 1000 : null);
  c.typedShareV1 = share(c.typedV1); c.typedShare = share(c.typed); c.typedOrTaggedShare = share(c.typedOrTagged);
  return c;
}
