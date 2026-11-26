/**
 * The TWINS artwork library (design system v5; six more for v7 on 25 Nov 2026). 35 original line-art illustrations generated with Higgsfield AI (model GPT Image 2.6, SVG output) from one art
 * direction, sanitised with an allow-list (drawing elements and presentation attributes only) and cropped to their drawing. They live in `public/art/<name>.svg`, are served from
 * this origin (CSP img-src 'self', as CSS backgrounds) and are always decorative: aria-hidden, never data. Catalogue and prompts: docs/frontend/ART_LIBRARY.md.
 * Use them selectively: a page header on screens whose subject they illustrate, and empty states. Never on every card.
 */
export const ART = {
  // trading
  "trading-candles": "Rising candlesticks", "trading-bull-bear": "Bull and bear", "market-movement": "Market movement", "regime-bullish": "Bullish regime", "regime-bearish": "Bearish regime",
  "market-volatility": "Volatility", "market-structure": "Market structure", "price-action": "Price action", "trading-intelligence": "Trading intelligence",
  // learning
  "learning-engine": "Learning engine", "data-to-insight": "Data to insight", "pattern-discovery": "Pattern discovery", "strategy-learning": "Strategy learning", "model-calibration": "Model calibration",
  "performance-improvement": "Performance improvement", "drift-monitoring": "Drift monitoring",
  // research and intelligence
  "research-intelligence": "Research intelligence", "evidence-flow": "Evidence flow", "news-intelligence": "News intelligence", "market-analysis": "Market analysis", "source-monitoring": "Source monitoring",
  "knowledge-graph": "Knowledge graph",
  // empty states
  "empty-signals": "No signals", "empty-positions": "No positions", "empty-opportunities": "No opportunities", "empty-history": "No historical data", "empty-research": "No research results",
  "empty-notifications": "No notifications", "empty-integrations": "No connections",
  // v7 (25 Nov 2026): sign-in, administration and portfolio pieces, same pipeline, blue + indigo line art
  "signin-horizon": "Market horizon", "trader-management": "Trader accounts and Access Codes", "system-health": "System health", "audit-ledger": "Audit ledger",
  "integration-hub": "Integration hub", "portfolio-allocation": "Portfolio allocation",
} as const;
export type ArtName = keyof typeof ART;
export const artSrc = (name: ArtName): string => `/art/${name}.svg`;

/**
 * One artwork, decorative: an empty element whose picture is a CSS background (desk.css "artwork library"), so there is no <img> in the page (the security tests prove that hostile
 * text never becomes an image) and nothing for assistive technology to read. The file is fetched only when the element is shown.
 */
export function Artwork({ name, className = "" }: { name: ArtName; className?: string }) {
  return <span className={`artwork ${className}`.trim()} data-art={name} aria-hidden="true" />;
}

/** The empty-state picture for what a region shows, chosen by the words in its name ("open positions", "signals" …); null keeps the drawn fallback. */
export function emptyArtFor(what: string): ArtName | null {
  const w = what.toLowerCase();
  if (/signal/.test(w)) return "empty-signals";
  if (/position|holding|order|fill/.test(w)) return "empty-positions";
  if (/opportunit|candidate|scan/.test(w)) return "empty-opportunities";
  if (/dataset|histor|bars|data|terms|schedule|series/.test(w)) return "empty-history";
  if (/research|package|report|evidence|finding|proposal|model|strateg|playbook/.test(w)) return "empty-research";
  if (/alert|notification|event|activity|request|decision|approval/.test(w)) return "empty-notifications";
  if (/connection|integration|provider|source|channel|module|specialist/.test(w)) return "empty-integrations";
  return null;
}
