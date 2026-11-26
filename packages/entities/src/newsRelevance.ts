/**
 * Deterministic NEWS RELEVANCE (26 Nov 2026, final completion mission, Phase 2). Answers one question about a news item: is it about markets at all?
 * It is NOT an importance or impact estimate, and it never says whether news is good or bad.
 *
 * Why: the persistent instance's first Telegram NEWS items were promotional and channel-housekeeping posts (video links, "support our channel", an
 * insurance advert). Their event type stayed null (correct: no rule matched) but nothing told research they were not market news. `news_events.relevance_score`
 * existed and was never written.
 *
 * Meaning of the score (written to news_events.relevance_score when an event is created):
 *   0.9  market news with a recognised event type AND a linked company / macro entity
 *   0.7  market news with a recognised event type OR a linked company / macro entity
 *   0.4  market vocabulary only (an index, a regulator, a macro term), nothing linked or typed
 *   0.2  unclassified: none of the above, and not recognisably promotional
 *   0    promotional or link-only (no market content: a promotion, a request for support, a bare link)
 * The class and the reasons are returned with the score so a caller can show WHY; only the score is stored. Pure: no I/O, no model, no randomness.
 */
export type NewsRelevanceClass = "MARKET_NEWS" | "MARKET_VOCABULARY" | "UNCLASSIFIED" | "PROMOTIONAL" | "LINK_ONLY";
export interface NewsRelevance { score: number; class: NewsRelevanceClass; reasons: string[] }
export const NEWS_RELEVANCE_VERSION = "news-relevance-v1";

const URL_RE = /\bhttps?:\/\/\S+|\b(?:www\.)?(?:youtu\.be|youtube\.com|t\.me|bit\.ly|instagram\.com|facebook\.com|wa\.me)\/\S*/gi;
const PROMO_RE = /\b(subscribe|support (?:our|my|the) (?:work|channel)|join (?:our|my|the) (?:channel|group)|use the link|click (?:the|this|here)|link below|don'?t miss|youtube short|follow us|referral|discount|offer ends|insurance|term plan|loan offer|free course|webinar|register now|giveaway)\b/i;
const MARKET_RE = /\b(nifty|bank ?nifty|sensex|fin ?nifty|midcap|smallcap|nse|bse|sebi|rbi|fed|fomc|repo|inflation|cpi|wpi|gdp|iip|fii|fiis|dii|diis|ipo|earnings|results|dividend|buyback|crude|brent|gold|rupee|usd ?inr|bond yields?|treasury|tariff|opec|stock market|share market|equities|f&o|expiry|gift ?nifty)\b/i;

export function scoreNewsRelevance(text: string, o: { eventType: string | null; linkedEntities: number }): NewsRelevance {
  const withoutLinks = text.replace(URL_RE, " ");
  const hadLink = withoutLinks.length !== text.length;
  const letters = (withoutLinks.match(/\p{L}/gu) ?? []).length;
  const market = MARKET_RE.test(withoutLinks), promo = PROMO_RE.test(withoutLinks);
  const typed = o.eventType !== null, linked = o.linkedEntities > 0;
  if (typed && linked) return { score: 0.9, class: "MARKET_NEWS", reasons: ["event_type", "linked_entity"] };
  if (typed || linked) return { score: 0.7, class: "MARKET_NEWS", reasons: [typed ? "event_type" : "linked_entity"] };
  if (hadLink && letters < 20) return { score: 0, class: "LINK_ONLY", reasons: ["link_without_text"] };
  if (promo && !market) return { score: 0, class: "PROMOTIONAL", reasons: ["promotional_wording"] };
  if (market) return { score: 0.4, class: "MARKET_VOCABULARY", reasons: ["market_vocabulary"] };
  return { score: 0.2, class: "UNCLASSIFIED", reasons: [] };
}
