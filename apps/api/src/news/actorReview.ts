import type { ActorSummary } from "../integrations/adapters/apify.js";

/**
 * What TWINS knows about the websites an Apify Actor says it collects (26 Nov 2026, admin/trader integration correction). Deterministic and conservative: an Actor's name, title or description
 * naming a site is matched against TWINS's own source permission register (PHASE3_SOURCE_REGISTER_2026-11-21.md, MONEYCONTROL_TERMS_REVIEW_2026-11-21.md, PROVIDER_SETUP_CHECKLIST.md §4).
 * A site TWINS has not reviewed is NOT_REVIEWED (never "allowed"); every Actor also needs its own terms and the target site's terms reviewed by a person before approval. This annotates;
 * it never approves, and an Actor that names no known site is not thereby safe.
 */
export type SitePermission = "PROHIBITED" | "NOT_REVIEWED" | "LICENSED_CONTENT" | "PERMITTED_WITH_CONDITION";
export interface SiteConcern { site: string; permission: SitePermission; note: string }
const REGISTER: ReadonlyArray<{ re: RegExp; site: string; permission: SitePermission; note: string }> = [
  { re: /moneycontrol/i, site: "moneycontrol.com", permission: "PROHIBITED", note: "Its Terms of Use prohibit automated collection without written permission (reviewed 21 Nov 2026)." },
  { re: /\bnse\b|nseindia/i, site: "nseindia.com", permission: "NOT_REVIEWED", note: "NSE's terms and robots.txt have not been reviewed by TWINS; treated as not approved." },
  { re: /\bbse\b|bseindia/i, site: "bseindia.com", permission: "NOT_REVIEWED", note: "BSE's terms and robots.txt have not been reviewed by TWINS; treated as not approved." },
  { re: /screener\.?in|\bscreener\b/i, site: "screener.in", permission: "NOT_REVIEWED", note: "Screener.in's terms have not been reviewed by TWINS." },
  { re: /investing\.com|\binvesting\b/i, site: "investing.com", permission: "NOT_REVIEWED", note: "Investing.com's terms have not been reviewed by TWINS." },
  { re: /forex ?factory/i, site: "forexfactory.com", permission: "NOT_REVIEWED", note: "ForexFactory's terms have not been reviewed by TWINS." },
  { re: /yahoo/i, site: "finance.yahoo.com", permission: "NOT_REVIEWED", note: "Yahoo Finance's terms have not been reviewed; TWINS's own Yahoo refresh is off by default." },
  { re: /\bsebi\b/i, site: "sebi.gov.in", permission: "PERMITTED_WITH_CONDITION", note: "SEBI asks for a permission e-mail before material is reproduced (its official RSS is the route)." },
  { re: /\brbi\b/i, site: "rbi.org.in", permission: "PROHIBITED", note: "RBI's disclaimer prohibits caching and framing; robots.txt refused." },
  { re: /\bpib\b/i, site: "pib.gov.in", permission: "PROHIBITED", note: "PIB's robots.txt refuses TWINS's crawler." },
  { re: /reuters|bloomberg|financial times|\bft\b|wsj|wall street journal/i, site: "licensed news publisher", permission: "LICENSED_CONTENT", note: "Paywalled or licensed content: needs a licence, not scraping." },
  { re: /\bmca\b|tofler/i, site: "mca.gov.in / tofler.in", permission: "NOT_REVIEWED", note: "Company-registry sources have not been reviewed by TWINS." },
  { re: /google news|news\.google/i, site: "news.google.com", permission: "NOT_REVIEWED", note: "An aggregator: TWINS never treats it as a publisher feed." },
];
export function siteConcerns(a: Pick<ActorSummary, "name" | "title" | "description">): SiteConcern[] {
  const text = `${a.name} ${a.title ?? ""} ${a.description ?? ""}`, out: SiteConcern[] = [];
  for (const r of REGISTER) if (r.re.test(text) && !out.some((x) => x.site === r.site)) out.push({ site: r.site, permission: r.permission, note: r.note });
  return out;
}
/** The one-line verdict a reviewer reads first. Never "approved": that is a person's decision. */
export function discoveryVerdict(a: Pick<ActorSummary, "pricing">, concerns: readonly SiteConcern[]): "BLOCKED_BY_SOURCE_TERMS" | "NEEDS_TERMS_REVIEW" | "NEEDS_REVIEW" {
  if (concerns.some((c) => c.permission === "PROHIBITED" || c.permission === "LICENSED_CONTENT")) return "BLOCKED_BY_SOURCE_TERMS";
  if (concerns.length > 0) return "NEEDS_TERMS_REVIEW";
  return "NEEDS_REVIEW";
}
