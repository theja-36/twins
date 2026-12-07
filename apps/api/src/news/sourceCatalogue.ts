/**
 * The News & Research SOURCE CATALOGUE (Stage 10.4). STATIC, reviewed facts about each source: how it may be accessed, what is known about its licence, and what TWINS will and will not do with it. Nothing here calls a network.
 * Rules this file enforces by construction:
 *  - A source is never "available" because its website loads. `licence.status` is one of APPROVED_TERMS | UNKNOWN | LICENCE_REQUIRED | NOT_PERMITTED; UNKNOWN is NOT approved and a source with an unapproved status can be collected
 *    only after an ADMIN approves it for that user's connection (`approvalRequired`).
 *  - No access method is invented: where TWINS has no verified, permitted collector, `collector` is NONE and the source is listed but cannot be collected from the hub.
 *  - Hosts are allow-listed per source, so a feed URL can never point anywhere else (SSRF).
 */
export const LICENCE_STATUSES = ["APPROVED_TERMS", "UNKNOWN", "LICENCE_REQUIRED", "NOT_PERMITTED"] as const;
export type LicenceStatus = (typeof LICENCE_STATUSES)[number];
export const SOURCE_CATEGORIES = ["OFFICIAL_REGULATOR", "OFFICIAL_ECONOMIC", "AGGREGATOR", "FEED", "NEWS_AGENCY", "COLLECTION_SERVICE", "WEBSITE"] as const;
export type SourceCategory = (typeof SOURCE_CATEGORIES)[number];
export type Collector = "RSS_ATOM" | "APIFY_ACTOR" | "EXISTING_EXPORTER" | "CRAWLEE" | "NONE";

/**
 * ADR-030: what a REVIEW of the source found about automated access (re-verified 21 November 2026, in a browser as a person, never by evading anything). Independent of an administrator's
 * approval of a user's connection, which is still required. AVAILABLE = an official feed or API exists and nothing found forbids reading it (terms still reviewed at approval);
 * APPROVED / APPROVED_WITH_LIMITS = reviewed terms permit it (with limits); PERMISSION_REQUIRED = written permission first; BLOCKED_BY_ROBOTS / ACCESS_DENIED = the site refuses automated
 * readers; TERMS_PROHIBIT = the terms forbid it; FEED_UNAVAILABLE / TEMPORARILY_UNAVAILABLE; NOT_EVALUATED = not reviewed yet (never treated as permitted).
 */
export const ACCESS_STATUSES = ["AVAILABLE", "APPROVED", "APPROVED_WITH_LIMITS", "PERMISSION_REQUIRED", "BLOCKED_BY_ROBOTS", "TERMS_PROHIBIT", "ACCESS_DENIED", "FEED_UNAVAILABLE", "TEMPORARILY_UNAVAILABLE", "NOT_EVALUATED"] as const;
export type AccessStatus = (typeof ACCESS_STATUSES)[number];
export interface SourceAccess { status: AccessStatus; checkedAt: string | null; note: string }

export interface NewsSourceDef {
  id: string; name: string; category: SourceCategory; provider: string; accessMethod: string; collector: Collector;
  /** ADR-030: the reviewed access status (see ACCESS_STATUSES) */
  access: SourceAccess;
  /** The integration-control-plane provider this source connects through (null = not connectable from the hub). */
  integrationProviderId: string | null;
  docUrl: string | null;
  licence: { status: LicenceStatus; note: string };
  permittedUse: string; restrictions: string;
  auth: "NONE" | "API_TOKEN" | "LICENSED";
  coverage: { regions: readonly string[]; topics: readonly string[]; instruments: string };
  rateLimit: string; minFrequencyMinutes: number; defaultFrequencyMinutes: number;
  provenance: "LIVE_WHEN_COLLECTED";
  /** Hosts a feed URL for this source may use. Empty = the connection supplies none (Apify uses a fixed API host). */
  allowedHosts: readonly string[];
  /** The publisher's WEBSITE hosts, so a website (crawler) connection to them is recognised as this source and gets its access review (e.g. Moneycontrol). Absent = its allowedHosts. Never a permission. */
  siteHosts?: readonly string[];
  approvalRequired: boolean; paid: boolean;
}

const common = { provenance: "LIVE_WHEN_COLLECTED" as const };
const BASE_SOURCES: ReadonlyArray<Omit<NewsSourceDef, "access">> = [
  { id: "rss-rbi", name: "RBI — press releases and notifications", category: "OFFICIAL_ECONOMIC", provider: "Reserve Bank of India", accessMethod: "RSS/Atom feed published by the issuer (you supply the feed URL; the host must be rbi.org.in)", collector: "RSS_ATOM", integrationProviderId: "news-feed", docUrl: "https://www.rbi.org.in/",
    licence: { status: "UNKNOWN", note: "The site's terms of use have not been reviewed by this deployment. Treated as NOT approved until an administrator approves it." }, permittedUse: "Headlines, links and short excerpts as research evidence with the source URL attached.", restrictions: "No bulk copying of full documents; no redistribution; respect the publisher's terms and robots rules.", auth: "NONE",
    coverage: { regions: ["IN"], topics: ["monetary policy", "regulation", "banking"], instruments: "Not instrument-specific; mapped to entities by the existing entity pipeline." }, rateLimit: "Not published. TWINS polls at most every 30 minutes.", minFrequencyMinutes: 30, defaultFrequencyMinutes: 60, allowedHosts: ["rbi.org.in", "www.rbi.org.in"], approvalRequired: true, paid: false, ...common },
  { id: "rss-sebi", name: "SEBI — circulars and press releases", category: "OFFICIAL_REGULATOR", provider: "Securities and Exchange Board of India", accessMethod: "RSS/Atom feed published by the issuer (you supply the feed URL; the host must be sebi.gov.in)", collector: "RSS_ATOM", integrationProviderId: "news-feed", docUrl: "https://www.sebi.gov.in/",
    licence: { status: "UNKNOWN", note: "Terms not reviewed by this deployment. Treated as NOT approved until an administrator approves it." }, permittedUse: "Headlines, links and short excerpts as research evidence with the source URL attached.", restrictions: "No bulk copying; no redistribution; respect the publisher's terms and robots rules.", auth: "NONE",
    coverage: { regions: ["IN"], topics: ["regulation", "market structure", "enforcement"], instruments: "Not instrument-specific." }, rateLimit: "Not published. TWINS polls at most every 30 minutes.", minFrequencyMinutes: 30, defaultFrequencyMinutes: 60, allowedHosts: ["sebi.gov.in", "www.sebi.gov.in"], approvalRequired: true, paid: false, ...common },
  { id: "rss-nse", name: "NSE — corporate announcements, results and circulars", category: "OFFICIAL_REGULATOR", provider: "National Stock Exchange of India", accessMethod: "RSS feeds NSE lists on its own RSS page (you supply one feed URL; the host must be nsearchives.nseindia.com or www.nseindia.com)", collector: "RSS_ATOM", integrationProviderId: "news-feed", docUrl: "https://www.nseindia.com/static/rss-feed",
    licence: { status: "UNKNOWN", note: "NSE's terms of use for its feeds have not been reviewed by this deployment. Treated as NOT approved until an administrator approves it." }, permittedUse: "Headlines, links and short excerpts as research evidence with the source URL attached.", restrictions: "No bulk copying; no redistribution; no market-data use (prices and quotes are licensed separately); respect the publisher's terms and robots rules.", auth: "NONE",
    coverage: { regions: ["IN"], topics: ["corporate announcements", "financial results", "board meetings", "exchange circulars"], instruments: "Listed companies named in each item; mapped to entities by the existing entity pipeline." }, rateLimit: "Not published (the feeds declare a short refresh time). TWINS polls at most every 15 minutes.", minFrequencyMinutes: 15, defaultFrequencyMinutes: 30, allowedHosts: ["nsearchives.nseindia.com", "www.nseindia.com"], approvalRequired: true, paid: false, ...common },
  { id: "rss-bse", name: "BSE — notices", category: "OFFICIAL_REGULATOR", provider: "BSE Limited", accessMethod: "The notices RSS feed BSE documents on its site (you supply the feed URL; the host must be www.bseindia.com or bseindia.com)", collector: "RSS_ATOM", integrationProviderId: "news-feed", docUrl: "https://www.bseindia.com/",
    licence: { status: "UNKNOWN", note: "BSE's terms for its feeds have not been reviewed by this deployment. Treated as NOT approved until an administrator approves it. A corporate-announcements feed is listed by third parties but not confirmed on BSE's own pages, so it is not offered." }, permittedUse: "Headlines, links and short excerpts as research evidence with the source URL attached.", restrictions: "No bulk copying; no redistribution; no market-data use; respect the publisher's terms and robots rules.", auth: "NONE",
    coverage: { regions: ["IN"], topics: ["exchange notices", "market structure"], instruments: "Not instrument-specific." }, rateLimit: "Not published. TWINS polls at most every 30 minutes.", minFrequencyMinutes: 30, defaultFrequencyMinutes: 60, allowedHosts: ["www.bseindia.com", "bseindia.com"], approvalRequired: true, paid: false, ...common },
  { id: "rss-generic", name: "RSS / Atom feed (your own)", category: "FEED", provider: "Any publisher that offers a feed", accessMethod: "A public https RSS 2.0 or Atom feed URL that you supply", collector: "RSS_ATOM", integrationProviderId: "news-feed", docUrl: null,
    licence: { status: "UNKNOWN", note: "Depends on the publisher's terms, which TWINS cannot know. Treated as NOT approved until an administrator approves this connection." }, permittedUse: "Only what the publisher's terms allow for the feed you add. You are responsible for that choice; an administrator must approve it.", restrictions: "Public https only; no credentials in the URL; no private addresses; redirects are refused.", auth: "NONE",
    coverage: { regions: [], topics: [], instruments: "Whatever the feed carries." }, rateLimit: "Not published. TWINS polls at most every 15 minutes.", minFrequencyMinutes: 15, defaultFrequencyMinutes: 60, allowedHosts: [], approvalRequired: true, paid: false, ...common },
  { id: "gdelt", name: "GDELT DOC 2.0", category: "AGGREGATOR", provider: "The GDELT Project", accessMethod: "Public HTTP API, already used by TWINS's own exporter pipeline (Stage 4)", collector: "EXISTING_EXPORTER", integrationProviderId: null, docUrl: "https://blog.gdeltproject.org/gdelt-doc-2-0-api-debuts/",
    licence: { status: "UNKNOWN", note: "GDELT publishes open-use terms, but this deployment has not recorded a licence review, so it is shown as UNKNOWN rather than assumed." }, permittedUse: "Discovery of articles and tone signals via the existing exporter; not driven from the hub in this stage.", restrictions: "The public API rate-limits aggressively (HTTP 429 was observed in this project's own verification run).", auth: "NONE",
    coverage: { regions: ["GLOBAL"], topics: ["general news", "events"], instruments: "Keyword-based." }, rateLimit: "Not published; the existing exporter spaces requests.", minFrequencyMinutes: 15, defaultFrequencyMinutes: 60, allowedHosts: ["api.gdeltproject.org"], approvalRequired: true, paid: false, ...common },
  { id: "google-news", name: "Google News", category: "AGGREGATOR", provider: "Google", accessMethod: "No approved access method is verified. Its RSS output is not treated as a licensed API.", collector: "NONE", integrationProviderId: null, docUrl: null,
    licence: { status: "UNKNOWN", note: "No terms review and no approved programmatic access recorded. Not collectable." }, permittedUse: "None until an approved access method and licence exist.", restrictions: "Do not scrape. Do not bypass restrictions.", auth: "NONE",
    coverage: { regions: [], topics: [], instruments: "n/a" }, rateLimit: "n/a", minFrequencyMinutes: 60, defaultFrequencyMinutes: 60, allowedHosts: [], approvalRequired: true, paid: false, ...common },
  { id: "reuters", name: "Reuters", category: "NEWS_AGENCY", provider: "Thomson Reuters", accessMethod: "Licensed data service. No licence or credentials are held by this deployment.", collector: "NONE", integrationProviderId: null, docUrl: null,
    licence: { status: "LICENCE_REQUIRED", note: "A commercial licence is required. None is configured, so this source is listed for completeness and cannot be enabled." }, permittedUse: "None without a licence.", restrictions: "Do not scrape the public website.", auth: "LICENSED",
    coverage: { regions: ["GLOBAL"], topics: ["general and financial news"], instruments: "n/a" }, rateLimit: "n/a", minFrequencyMinutes: 60, defaultFrequencyMinutes: 60, allowedHosts: [], approvalRequired: true, paid: true, ...common },
  { id: "web-crawl", name: "Website (self-hosted crawler)", category: "WEBSITE", provider: "Any public website", accessMethod: "TWINS's own Crawlee crawler (HTTP, or a headless browser for pages that need JavaScript) with administrator-approved extraction rules. Prefer the site's RSS feed or official API when one exists.", collector: "CRAWLEE", integrationProviderId: "web-crawler", docUrl: "https://crawlee.dev/",
    licence: { status: "UNKNOWN", note: "Depends on the website's terms, which TWINS cannot know. Treated as NOT approved until an administrator has reviewed the site's terms and approves this connection." }, permittedUse: "Headlines, links and short excerpts as research evidence with the source URL attached, where the website's terms allow automated collection.", restrictions: "Only the domains on the connection's allowlist; robots.txt always respected; never behind a login, paywall or CAPTCHA (a block stops the source); no bulk copying of full pages; no redistribution.", auth: "NONE",
    coverage: { regions: [], topics: [], instruments: "Whatever the website publishes; mapped to entities by the existing entity pipeline." }, rateLimit: "Set per source (at most 60 requests a minute, tightened by robots.txt Crawl-delay).", minFrequencyMinutes: 30, defaultFrequencyMinutes: 60, allowedHosts: [], approvalRequired: true, paid: false, ...common },
  { id: "apify", name: "Apify actors (approved only)", category: "COLLECTION_SERVICE", provider: "Apify", accessMethod: "Apify REST API v2 with your own API token. Only actors an administrator has approved, run with a frozen input and a hard cost cap.", collector: "APIFY_ACTOR", integrationProviderId: "apify", docUrl: "https://docs.apify.com/api/v2",
    licence: { status: "UNKNOWN", note: "Apify is a platform; the licence for the DATA an actor collects depends on the target site and the actor. Every actor needs an administrator's approval." }, permittedUse: "Running an approved actor against a source whose terms permit automated collection.", restrictions: "No arbitrary actors, no user-supplied code, no CAPTCHA or paywall bypass. Runs are billed by Apify; a hard per-run cost cap and monthly budget apply.", auth: "API_TOKEN",
    coverage: { regions: [], topics: [], instruments: "Whatever the approved actor returns." }, rateLimit: "Apify documents its own API limits; TWINS issues no automatic retries of paid runs.", minFrequencyMinutes: 60, defaultFrequencyMinutes: 360, allowedHosts: [], approvalRequired: true, paid: true, ...common },
  // ADR-030 (21 November 2026): sources added by the re-verified source register (docs/twins/DATA_PLATFORM_2026-11-21.md, section 4)
  { id: "rss-pib", name: "PIB — Government of India press releases", category: "OFFICIAL_ECONOMIC", provider: "Press Information Bureau", accessMethod: "The press-release RSS feed PIB publishes (titles and links only; each release page carries its time). You supply the feed URL; the host must be pib.gov.in or www.pib.gov.in", collector: "RSS_ATOM", integrationProviderId: "news-feed", docUrl: "https://pib.gov.in/",
    licence: { status: "UNKNOWN", note: "PIB's copyright policy allows reproduction with attribution, but its server refuses TWINS's crawler (robots.txt HTTP 403), so nothing can be collected. Treated as NOT approved." }, permittedUse: "Headlines, links and short excerpts with attribution, once PIB allows TWINS's crawler.", restrictions: "Do not change the user agent or render the site to get around the refusal.", auth: "NONE",
    coverage: { regions: ["IN"], topics: ["government policy", "finance ministry", "statistics releases"], instruments: "Not instrument-specific." }, rateLimit: "Not published. TWINS polls at most every 60 minutes.", minFrequencyMinutes: 60, defaultFrequencyMinutes: 60, allowedHosts: ["pib.gov.in", "www.pib.gov.in"], approvalRequired: true, paid: false, ...common },
  { id: "rss-fed", name: "Federal Reserve — press releases and speeches", category: "OFFICIAL_ECONOMIC", provider: "Board of Governors of the Federal Reserve System", accessMethod: "The RSS feeds the Federal Reserve lists on its own feeds page (you supply one feed URL; the host must be www.federalreserve.gov)", collector: "RSS_ATOM", integrationProviderId: "news-feed", docUrl: "https://www.federalreserve.gov/feeds/feeds.htm",
    licence: { status: "UNKNOWN", note: "A US government publication; its site's terms have not been recorded by an administrator of this deployment, so it is NOT approved until one does." }, permittedUse: "Headlines, links and short excerpts as research evidence with the source URL attached.", restrictions: "No bulk copying; poll the feed, never the website.", auth: "NONE",
    coverage: { regions: ["US", "GLOBAL"], topics: ["monetary policy", "banking regulation", "speeches"], instruments: "Not instrument-specific." }, rateLimit: "Not published. TWINS polls at most every 30 minutes.", minFrequencyMinutes: 30, defaultFrequencyMinutes: 60, allowedHosts: ["www.federalreserve.gov"], approvalRequired: true, paid: false, ...common },
  { id: "moneycontrol", name: "Moneycontrol", category: "WEBSITE", provider: "Network18", accessMethod: "None: its terms prohibit automated collection without written permission, and its edge refuses TWINS's crawler (HTTP 403).", collector: "NONE", integrationProviderId: null, docUrl: null,
    licence: { status: "NOT_PERMITTED", note: "Terms of use prohibit automated collection without written permission (MONEYCONTROL_TERMS_REVIEW_2026-11-21.md). Disabled until written permission exists." }, permittedUse: "None without written permission.", restrictions: "Do not crawl, scrape or use a third-party scraper.", auth: "NONE",
    coverage: { regions: ["IN"], topics: ["market news"], instruments: "n/a" }, rateLimit: "n/a", minFrequencyMinutes: 60, defaultFrequencyMinutes: 60, allowedHosts: [], siteHosts: ["www.moneycontrol.com", "moneycontrol.com", "m.moneycontrol.com"], approvalRequired: true, paid: false, ...common },
];
const CHECKED = "2026-11-21";
const ACCESS: Record<string, SourceAccess> = {
  "rss-rbi": { status: "ACCESS_DENIED", checkedAt: CHECKED, note: "rbi.org.in answers robots.txt with HTTP 418 (\"Unauthorised Access\") even to a browser, and its disclaimer requires prior permission for caching and deep links. Written permission needed; TWINS fails closed. (21 Nov: the press-release feed itself answers TWINS with RSS, but every publication time is written without a time zone.)" },
  "rss-sebi": { status: "PERMISSION_REQUIRED", checkedAt: CHECKED, note: "robots.txt allows the feed; SEBI's website policy asks for permission by e-mail before material is reproduced. Send the e-mail, then an administrator approves." },
  "rss-nse": { status: "AVAILABLE", checkedAt: CHECKED, note: "NSE publishes official RSS feeds (announcements, circulars, press releases) and its robots.txt allows them. Its terms of use are reviewed when an administrator approves a connection." },
  "rss-bse": { status: "NOT_EVALUATED", checkedAt: CHECKED, note: "bseindia.com serves no robots.txt (a 404 page) and its feed terms were not reviewed. Not treated as permitted." },
  "rss-generic": { status: "NOT_EVALUATED", checkedAt: null, note: "Depends on the publisher you add; reviewed when an administrator approves the connection." },
  "gdelt": { status: "NOT_EVALUATED", checkedAt: null, note: "Used by the existing exporter (not installed on this deployment); no licence review recorded." },
  "google-news": { status: "TERMS_PROHIBIT", checkedAt: null, note: "No approved programmatic access; its RSS output is not a licensed API. Not collectable." },
  "reuters": { status: "PERMISSION_REQUIRED", checkedAt: null, note: "A commercial licence is required; none is held." },
  "web-crawl": { status: "NOT_EVALUATED", checkedAt: null, note: "Per website: terms, robots.txt and access are checked for each site before anything is fetched." },
  "apify": { status: "APPROVED_WITH_LIMITS", checkedAt: null, note: "Paid service; only actors an administrator approved, with a hard cost cap. The platform rule \"no paid calls\" still applies." },
  "rss-pib": { status: "BLOCKED_BY_ROBOTS", checkedAt: CHECKED, note: "pib.gov.in refuses TWINS's crawler (robots.txt HTTP 403) and shows an error page to a browser. Ask PIB to allow the crawler; TWINS never works around it." },
  "rss-fed": { status: "AVAILABLE", checkedAt: CHECKED, note: "Official RSS feeds listed on federalreserve.gov/feeds; no robots.txt is served (404). An administrator records the terms at approval." },
  "moneycontrol": { status: "TERMS_PROHIBIT", checkedAt: CHECKED, note: "Terms prohibit automated collection without written permission; the site's edge refuses TWINS's crawler. Disabled." },
};
const NOT_EVALUATED: SourceAccess = { status: "NOT_EVALUATED", checkedAt: null, note: "Not reviewed; never treated as permitted." };
export const NEWS_SOURCES: readonly NewsSourceDef[] = BASE_SOURCES.map((s) => ({ ...s, access: ACCESS[s.id] ?? NOT_EVALUATED }));

export const sourceById = (id: string): NewsSourceDef | undefined => NEWS_SOURCES.find((s) => s.id === id);
/**
 * Access statuses under which NOTHING may be approved or turned on, whatever the licence record says: the site refuses automated readers (robots, HTTP 418), its terms forbid it, the feed does not
 * exist, or written permission must come first. Written permission, when it arrives, is recorded by updating this register (with its date), never inferred from a working request.
 */
export const BLOCKING_ACCESS: ReadonlySet<AccessStatus> = new Set<AccessStatus>(["PERMISSION_REQUIRED", "BLOCKED_BY_ROBOTS", "TERMS_PROHIBIT", "ACCESS_DENIED", "FEED_UNAVAILABLE"]);
export const accessBlocks = (s: Pick<NewsSourceDef, "access">): boolean => BLOCKING_ACCESS.has(s.access.status);
/** The catalogue source a website host belongs to (its siteHosts, else its feed hosts), if any. Exact host match only. */
export const sourceForHost = (host: string): NewsSourceDef | undefined => { const h = host.toLowerCase(); return NEWS_SOURCES.find((s) => (s.siteHosts ?? s.allowedHosts).includes(h)); };
export const collectable = (s: NewsSourceDef): boolean => (s.collector === "RSS_ATOM" || s.collector === "APIFY_ACTOR" || s.collector === "CRAWLEE") && s.integrationProviderId !== null && s.licence.status !== "LICENCE_REQUIRED" && s.licence.status !== "NOT_PERMITTED";
