import { createHash } from "node:crypto";
import { load } from "cheerio";

/**
 * EXTRACTION RULES for one web source (Web Intelligence, 20 Nov 2026). A rule set is DATA, never code: CSS selectors, meta names, JSON-LD keys and one bounded URL pattern. It is validated here before it can be stored, and
 * once stored it is immutable (database guard): a change is a NEW version that an administrator must approve. Nothing in TWINS ever edits or replaces an approved version by itself.
 *
 * Discovery modes:
 *   LISTING        fetch the start page(s), follow the links that match `linkSelector` (+ optional `articleUrlPattern`), extract each article page.
 *   LISTING_ITEMS  fetch the start page(s) and extract every element matching `itemSelector` in place (title, time, link per item): no article page is fetched.
 *   FEED           the start URL is the site's own RSS/Atom feed: it is used for DISCOVERY; each article page is fetched and extracted (the feed's time is a labelled fallback).
 *   SITEMAP        the start URL is an XML sitemap: newest `<loc>` entries matching the pattern are fetched and extracted.
 * Fetch modes: HTTP (Crawlee CheerioCrawler, no JavaScript) or BROWSER (Crawlee PlaywrightCrawler, for pages that render with JavaScript).
 */
export const EXTRACTOR_VERSION = "twins-webintel/1";
export const DISCOVERY_MODES = ["LISTING", "LISTING_ITEMS", "FEED", "SITEMAP"] as const;
export type DiscoveryMode = (typeof DISCOVERY_MODES)[number];
export const FETCH_MODES = ["HTTP", "BROWSER"] as const;
export type FetchMode = (typeof FETCH_MODES)[number];
export const FIELD_SOURCES = ["css", "meta", "jsonld"] as const;
import { declaredDatesProblem, type DeclaredDates } from "./dates";
export interface FieldRule { from: (typeof FIELD_SOURCES)[number]; selector: string; attribute?: string }
export const CORE_FIELDS = ["title", "publishedAt", "summary", "body", "author", "url"] as const;
export type CoreField = (typeof CORE_FIELDS)[number];
export interface WebRules {
  schema: 1;
  discovery: { mode: DiscoveryMode; startUrls: string[]; linkSelector?: string; itemSelector?: string; articleUrlPattern?: string; maxArticlesPerRun: number; recheckHours: number };
  fetch: { mode: FetchMode; waitForSelector?: string };
  /** Each field is an ORDERED list of alternatives: the first that yields a value wins (its index is recorded as provenance). `url` is used only by LISTING_ITEMS. */
  extract: Partial<Record<CoreField, FieldRule[]>> & { title: FieldRule[]; publishedAt: FieldRule[] };
  /** Up to 8 extra fields mapped into the evidence's provenance block (raw_payload.metadata), e.g. category, ISIN, circular number. */
  metadata: Array<{ key: string; rule: FieldRule[] }>;
  validation: { minTitleChars: number; minBodyChars: number; maxAgeDays: number | null };
  politeness: { requestsPerMinute: number; maxConcurrency: number };
  /** Phase 3: the site's own date format and the fixed UTC offset it means, for publication times written without an offset (declared and approved by administrators; never guessed). */
  dates?: DeclaredDates;
}

export const LIMITS = { startUrls: 5, articles: 200, rpm: 60, concurrency: 4, metadata: 8, alternatives: 3, selector: 200, pattern: 200, recheckHours: 168 } as const;
export const DEFAULT_RULES = (startUrl: string, mode: FetchMode = "HTTP"): WebRules => ({
  schema: 1,
  discovery: { mode: "LISTING", startUrls: [startUrl], linkSelector: "a[href]", maxArticlesPerRun: 30, recheckHours: 24 },
  fetch: { mode },
  extract: {
    title: [{ from: "meta", selector: "og:title" }, { from: "css", selector: "h1" }],
    publishedAt: [{ from: "meta", selector: "article:published_time" }, { from: "jsonld", selector: "datePublished" }, { from: "css", selector: "time[datetime]", attribute: "datetime" }],
    summary: [{ from: "meta", selector: "description" }, { from: "meta", selector: "og:description" }],
  },
  metadata: [],
  validation: { minTitleChars: 10, minBodyChars: 0, maxAgeDays: null },
  politeness: { requestsPerMinute: 12, maxConcurrency: 1 },
});

export interface RuleIssue { path: string; code: string; message: string }
const ATTR = /^[A-Za-z_:][-A-Za-z0-9_:.]{0,60}$/, META = /^[A-Za-z0-9:_.-]{1,80}$/, JSONLD = /^[A-Za-z@][A-Za-z0-9@_]{0,40}(\.[A-Za-z@][A-Za-z0-9@_]{0,40}){0,3}$/, KEY = /^[a-z][a-z0-9_]{0,30}$/;
/** Nested quantifiers (`(a+)+`, `(.*)*`, `(x+){2,}`) are refused: a pattern is applied to every discovered link, so it must not be able to backtrack catastrophically. */
const NESTED_QUANTIFIER = /\((?:[^()\\]|\\.)*[+*}](?:[^()\\]|\\.)*\)\s*[+*{]/;
const emptyDoc = load("<html><body></body></html>");
export function selectorProblem(sel: unknown): string | null {
  if (typeof sel !== "string" || sel.trim() === "") return "a selector is required";
  if (sel.length > LIMITS.selector || /[\u0000-\u001f]/.test(sel)) return "a selector must be at most 200 plain characters";
  try { emptyDoc(sel); } catch { return "this is not a valid CSS selector"; }
  return null;
}
export function patternProblem(p: unknown): string | null {
  if (typeof p !== "string" || p === "") return "the pattern is empty";
  if (p.length > LIMITS.pattern || /[\u0000-\u001f]/.test(p)) return "the pattern must be at most 200 plain characters";
  if (NESTED_QUANTIFIER.test(p) || /\\[1-9]/.test(p) || /\(\?<?[=!]/.test(p)) return "nested quantifiers, back-references and look-arounds are not allowed";
  try { new RegExp(p); } catch { return "this is not a valid regular expression"; }
  return null;
}
const int = (v: unknown, lo: number, hi: number): number | null => (typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi ? v : null);

export interface UrlChecker { (raw: string): { ok: true; url: URL } | { ok: false; code: string } }
/**
 * Validates an untrusted rule set. `checkUrl` is the source's egress check (https, allow-listed domain, no credentials, no private address): every start URL must pass it, so a rule set can never point the crawler
 * anywhere its connection does not allow. Returns the CLEANED rules (unknown keys dropped, defaults filled) or the list of issues.
 */
export function validateRules(input: unknown, checkUrl: UrlChecker, o: { browserAllowed: boolean }): { ok: true; rules: WebRules } | { ok: false; issues: RuleIssue[] } {
  const issues: RuleIssue[] = [], add = (path: string, code: string, message: string) => { issues.push({ path, code, message }); };
  const obj = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
  const r = obj(input); if (!r) return { ok: false, issues: [{ path: "", code: "NOT_OBJECT", message: "the rules must be an object" }] };
  if (JSON.stringify(r).length > 12_000) add("", "TOO_LARGE", "the rules are larger than 12 000 characters");
  const d = obj(r["discovery"]) ?? {}, f = obj(r["fetch"]) ?? {}, x = obj(r["extract"]) ?? {}, v = obj(r["validation"]) ?? {}, p = obj(r["politeness"]) ?? {};
  const mode = d["mode"] as DiscoveryMode; if (!DISCOVERY_MODES.includes(mode)) add("discovery.mode", "BAD_MODE", `the discovery mode must be one of ${DISCOVERY_MODES.join(", ")}`);
  const starts = Array.isArray(d["startUrls"]) ? (d["startUrls"] as unknown[]) : [];
  if (starts.length < 1 || starts.length > LIMITS.startUrls) add("discovery.startUrls", "BAD_START_URLS", "give 1 to 5 start addresses");
  const cleanStarts: string[] = [];
  starts.slice(0, LIMITS.startUrls).forEach((s, i) => { const c = typeof s === "string" ? checkUrl(s.trim()) : ({ ok: false, code: "BAD_URL" } as const); if (!c.ok) add(`discovery.startUrls.${i}`, `URL_${c.code}`, "this address is not allowed for this source (https, an allowed domain, no credentials)"); else cleanStarts.push(c.url.toString()); });
  const linkSel = d["linkSelector"] ?? (mode === "LISTING" ? "a[href]" : undefined), itemSel = d["itemSelector"];
  if (mode === "LISTING") { const e = selectorProblem(linkSel); if (e) add("discovery.linkSelector", "BAD_SELECTOR", e); }
  if (mode === "LISTING_ITEMS") { const e = selectorProblem(itemSel); if (e) add("discovery.itemSelector", "BAD_SELECTOR", e); }
  const pat = d["articleUrlPattern"]; if (pat !== undefined && pat !== "") { const e = patternProblem(pat); if (e) add("discovery.articleUrlPattern", "BAD_PATTERN", e); }
  const maxA = int(d["maxArticlesPerRun"] ?? 30, 1, LIMITS.articles); if (maxA === null) add("discovery.maxArticlesPerRun", "BAD_LIMIT", "articles per run must be 1-200");
  const recheck = int(d["recheckHours"] ?? 24, 0, LIMITS.recheckHours); if (recheck === null) add("discovery.recheckHours", "BAD_LIMIT", "the recheck window must be 0-168 hours");
  const fmode = (f["mode"] ?? "HTTP") as FetchMode; if (!FETCH_MODES.includes(fmode)) add("fetch.mode", "BAD_MODE", "the fetch mode must be HTTP or BROWSER");
  if (fmode === "BROWSER" && !o.browserAllowed) add("fetch.mode", "BROWSER_NOT_ALLOWED", "browser rendering needs exact domains (no *.) on this source");
  const wfs = f["waitForSelector"]; if (wfs !== undefined && wfs !== "") { const e = selectorProblem(wfs); if (e) add("fetch.waitForSelector", "BAD_SELECTOR", e); if (fmode !== "BROWSER") add("fetch.waitForSelector", "BROWSER_ONLY", "waiting for a selector applies to browser rendering only"); }
  const fieldList = (path: string, raw: unknown, required: boolean): FieldRule[] => {
    if (raw === undefined || raw === null || (Array.isArray(raw) && raw.length === 0)) { if (required) add(path, "REQUIRED", "this field needs at least one rule"); return []; }
    if (!Array.isArray(raw) || raw.length > LIMITS.alternatives) { add(path, "BAD_RULES", "give 1 to 3 alternatives"); return []; }
    return raw.map((it, i) => {
      const q = obj(it), from = q?.["from"], sel = q?.["selector"], attr = q?.["attribute"];
      if (!q || !FIELD_SOURCES.includes(from as never)) { add(`${path}.${i}.from`, "BAD_SOURCE", "from must be css, meta or jsonld"); return null; }
      if (from === "css") { const e = selectorProblem(sel); if (e) add(`${path}.${i}.selector`, "BAD_SELECTOR", e); }
      if (from === "meta" && (typeof sel !== "string" || !META.test(sel))) add(`${path}.${i}.selector`, "BAD_META", "a meta name or property such as og:title");
      if (from === "jsonld" && (typeof sel !== "string" || !JSONLD.test(sel))) add(`${path}.${i}.selector`, "BAD_JSONLD", "a JSON-LD key such as datePublished or author.name");
      if (attr !== undefined && attr !== "" && (from !== "css" || typeof attr !== "string" || !ATTR.test(attr))) add(`${path}.${i}.attribute`, "BAD_ATTRIBUTE", "an attribute name (css rules only)");
      return { from, selector: String(sel ?? "").trim(), ...(typeof attr === "string" && attr !== "" ? { attribute: attr } : {}) } as FieldRule;
    }).filter((z): z is FieldRule => z !== null);
  };
  const extract: WebRules["extract"] = { title: fieldList("extract.title", x["title"], true), publishedAt: fieldList("extract.publishedAt", x["publishedAt"], true) };
  for (const k of ["summary", "body", "author", "url"] as const) { const l = fieldList(`extract.${k}`, x[k], k === "url" && mode === "LISTING_ITEMS"); if (l.length) extract[k] = l; }
  for (const k of Object.keys(x)) if (!(CORE_FIELDS as readonly string[]).includes(k)) add(`extract.${k.slice(0, 30)}`, "UNKNOWN_FIELD", "unknown field: use metadata for extra fields");
  const metaIn = Array.isArray(r["metadata"]) ? (r["metadata"] as unknown[]) : [];
  if (metaIn.length > LIMITS.metadata) add("metadata", "TOO_MANY", "at most 8 metadata fields");
  const seen = new Set<string>(), metadata: WebRules["metadata"] = [];
  metaIn.slice(0, LIMITS.metadata).forEach((m, i) => { const q = obj(m), key = q?.["key"]; if (typeof key !== "string" || !KEY.test(key) || seen.has(key) || (CORE_FIELDS as readonly string[]).includes(key)) { add(`metadata.${i}.key`, "BAD_KEY", "a unique lower-case key such as category"); return; } seen.add(key); metadata.push({ key, rule: fieldList(`metadata.${i}.rule`, q?.["rule"], true) }); });
  const minT = int(v["minTitleChars"] ?? 10, 3, 200), minB = int(v["minBodyChars"] ?? 0, 0, 5000), age = v["maxAgeDays"] === null || v["maxAgeDays"] === undefined ? null : int(v["maxAgeDays"], 1, 3650);
  if (minT === null) add("validation.minTitleChars", "BAD_LIMIT", "3-200"); if (minB === null) add("validation.minBodyChars", "BAD_LIMIT", "0-5000"); if (v["maxAgeDays"] !== null && v["maxAgeDays"] !== undefined && age === null) add("validation.maxAgeDays", "BAD_LIMIT", "1-3650 days, or none");
  if (minB !== null && minB > 0 && !extract.body) add("validation.minBodyChars", "NEEDS_BODY", "a minimum body length needs a body rule");
  const rpm = int(p["requestsPerMinute"] ?? 12, 1, LIMITS.rpm), conc = int(p["maxConcurrency"] ?? 1, 1, LIMITS.concurrency);
  if (rpm === null) add("politeness.requestsPerMinute", "BAD_LIMIT", "1-60 requests per minute"); if (conc === null) add("politeness.maxConcurrency", "BAD_LIMIT", "1-4 parallel requests");
  if (p["respectRobots"] === false) add("politeness.respectRobots", "NOT_ALLOWED", "robots.txt is always respected");
  const datesIn = r["dates"]; let dates: DeclaredDates | undefined;
  if (datesIn !== undefined && datesIn !== null) { const e = declaredDatesProblem(datesIn); if (e) add("dates", "BAD_DATES", e); else { const q = datesIn as Record<string, string>; dates = { format: q["format"] as string, utcOffset: q["utcOffset"] as string }; } }
  if (issues.length) return { ok: false, issues };
  const discovery: WebRules["discovery"] = { mode, startUrls: cleanStarts, maxArticlesPerRun: maxA as number, recheckHours: recheck as number };
  if (mode === "LISTING") discovery.linkSelector = String(linkSel).trim();
  if (mode === "LISTING_ITEMS") discovery.itemSelector = String(itemSel).trim();
  if (typeof pat === "string" && pat !== "") discovery.articleUrlPattern = pat;
  return { ok: true, rules: { schema: 1, discovery, fetch: { mode: fmode, ...(typeof wfs === "string" && wfs !== "" ? { waitForSelector: wfs.trim() } : {}) }, extract, metadata, validation: { minTitleChars: minT as number, minBodyChars: minB as number, maxAgeDays: age }, politeness: { requestsPerMinute: rpm as number, maxConcurrency: conc as number } , ...(dates ? { dates } : {}) } };
}

/** Canonical JSON (sorted keys) and its SHA-256: the identity of a rule set, stored with every version and on every observation. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v as object).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonicalJson((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v);
}
export const rulesSha256 = (r: WebRules): string => createHash("sha256").update(canonicalJson(r)).digest("hex");
