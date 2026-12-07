import { createHash } from "node:crypto";
import { load, type CheerioAPI } from "cheerio";
import { RETRY_CSS_SELECTORS } from "@crawlee/utils";
import { parsePublished, plain } from "@twins/ingestion";
import { parseDeclared } from "./dates";
import type { CoreField, FieldRule, WebRules } from "./rules";

/**
 * EXTRACTION from one fetched document under an approved rule set. Pure (HTML string in, values out): the same function serves previews, crawls and tests. Nothing is guessed:
 *  - a field is the first alternative that yields a non-empty value; which alternative won is recorded (`from`), so provenance says where each value came from;
 *  - the publication time must parse under the ledger's own rule (RFC 822 or ISO 8601 WITH an offset, not in the future) or the item has none — a missing time is never invented;
 *  - text is plain and capped (markup and control characters removed).
 * Structure signals (which rule fields were found, and a coarse skeleton hash of the page) feed the structure-change detector; challenge pages (CAPTCHA / bot walls) are detected so the crawler STOPS instead of retrying.
 */
export interface FieldValue { value: string; from: number }
export type Extracted = Partial<Record<CoreField, FieldValue>> & { metadata: Record<string, FieldValue> };
export interface ArticleExtraction { fields: Extracted; publishedAt: string | null; publishedProblem: "MISSING_TIMESTAMP" | "INVALID_TIMESTAMP" | "TIMESTAMP_WITHOUT_ZONE" | null; missing: CoreField[]; structure: StructureSignal; contentSha256: string }
export interface StructureSignal { found: Record<string, boolean>; skeletonSha256: string }

const MAX = { title: 400, summary: 1000, body: 20_000, author: 200, url: 2048, publishedAt: 100, meta: 300 } as const;
const sha = (s: string): string => createHash("sha256").update(s).digest("hex");

function jsonLdObjects($: CheerioAPI): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  $('script[type="application/ld+json"]').slice(0, 10).each((_i, el) => {
    const raw = $(el).text(); if (raw.length > 200_000) return;
    try { const v = JSON.parse(raw) as unknown; const push = (x: unknown) => { if (x && typeof x === "object" && !Array.isArray(x)) { out.push(x as Record<string, unknown>); const g = (x as Record<string, unknown>)["@graph"]; if (Array.isArray(g)) g.slice(0, 20).forEach(push); } }; if (Array.isArray(v)) v.slice(0, 20).forEach(push); else push(v); } catch { /* not JSON: ignored, never repaired */ }
  });
  return out;
}
const pathValue = (o: Record<string, unknown>, path: string): string | null => {
  let cur: unknown = o; for (const k of path.split(".")) { if (Array.isArray(cur)) cur = cur[0]; if (!cur || typeof cur !== "object") return null; cur = (cur as Record<string, unknown>)[k]; }
  if (Array.isArray(cur)) cur = cur[0];
  if (cur && typeof cur === "object" && typeof (cur as Record<string, unknown>)["name"] === "string") cur = (cur as Record<string, unknown>)["name"];
  return typeof cur === "string" || typeof cur === "number" ? String(cur) : null;
};

export function readField($: CheerioAPI, rules: readonly FieldRule[], scope: ReturnType<CheerioAPI> | null, max: number, baseUrl: string | null): FieldValue | null {
  let ld: Array<Record<string, unknown>> | null = null;
  for (let i = 0; i < rules.length; i++) {
    const r = rules[i] as FieldRule; let v: string | null = null;
    if (r.from === "css") { const el = (scope ? scope.find(r.selector) : $(r.selector)).first(); if (el.length) v = r.attribute ? (el.attr(r.attribute) ?? null) : el.text(); }
    else if (r.from === "meta" && !scope) { const el = $(`meta[property="${r.selector}"], meta[name="${r.selector}"]`).first(); v = el.attr("content") ?? null; }
    else if (r.from === "jsonld" && !scope) { ld ??= jsonLdObjects($); for (const o of ld) { v = pathValue(o, r.selector); if (v) break; } }
    if (v === null) continue;
    if (baseUrl && r.attribute && /^(href|src)$/i.test(r.attribute)) { try { v = new URL(v.trim(), baseUrl).toString(); } catch { v = null; } }
    const t = v === null ? "" : plain(v, max); if (t) return { value: t, from: i };
  }
  return null;
}

/** A coarse, explainable skeleton: tag, id and first two classes of every element down to depth 4 under <body>, hashed. It changes when a site's layout is rebuilt; it is a SIGNAL, not a verdict. */
export function skeletonSha256($: CheerioAPI): string {
  const parts: string[] = [];
  const walk = (el: ReturnType<CheerioAPI>, depth: number): void => {
    if (depth > 4 || parts.length > 400) return;
    el.children().each((_i, c) => { const n = $(c), tag = (c as { tagName?: string }).tagName ?? ""; if (!tag || ["script", "style", "noscript", "svg", "iframe"].includes(tag)) return; const id = n.attr("id"), cls = (n.attr("class") ?? "").split(/\s+/).filter((x) => x && !/\d{3,}/.test(x)).slice(0, 2).join("."); parts.push(`${depth}:${tag}${id && !/\d{3,}/.test(id) ? `#${id}` : ""}${cls ? `.${cls}` : ""}`); walk(n, depth + 1); });
  };
  walk($("body"), 0); return sha(parts.join("|"));
}

/** Challenge / bot-wall markers. When one is present the crawler stops for this source: TWINS never solves, bypasses or retries around a CAPTCHA or an access control. */
const CHALLENGE = [...RETRY_CSS_SELECTORS, ".g-recaptcha", "iframe[src*='recaptcha']", ".h-captcha", "iframe[src*='hcaptcha.com']", "#challenge-form", "#cf-challenge-running", "form#challenge-form", "[data-sitekey]"];
export function challengeMarker($: CheerioAPI): string | null {
  for (const s of CHALLENGE) { try { if ($(s).length > 0) return s.slice(0, 60); } catch { /* selector unsupported */ } }
  const title = $("title").first().text().toLowerCase();
  if (/attention required|just a moment|verify you are human|are you a robot|access denied|captcha/.test(title)) return "challenge-title";
  return null;
}
/** A site's own feed, if the page advertises one (`<link rel="alternate" type="application/rss+xml">`): the hub then recommends the RSS source instead of crawling. */
export function feedHint($: CheerioAPI, baseUrl: string): string | null {
  const href = $('link[rel="alternate"][type="application/rss+xml"], link[rel="alternate"][type="application/atom+xml"]').first().attr("href");
  if (!href) return null; try { return new URL(href, baseUrl).toString(); } catch { return null; }
}

export function extractArticle(html: string, url: string, rules: WebRules, now: Date, feedPublished: string | null = null): ArticleExtraction {
  const $ = load(html); return extractFrom($, null, url, rules, now, feedPublished);
}
export function extractFrom($: CheerioAPI, scope: ReturnType<CheerioAPI> | null, url: string, rules: WebRules, now: Date, feedPublished: string | null = null): ArticleExtraction {
  const fields: Extracted = { metadata: {} }, found: Record<string, boolean> = {};
  for (const k of ["title", "publishedAt", "summary", "body", "author", "url"] as const) {
    const list = rules.extract[k]; if (!list || list.length === 0) continue;
    const v = readField($, list, scope, MAX[k], url); found[k] = v !== null; if (v) fields[k] = v;
  }
  for (const m of rules.metadata) { const v = readField($, m.rule, scope, MAX.meta, url); found[`metadata.${m.key}`] = v !== null; if (v) fields.metadata[m.key] = v; }
  let publishedAt: string | null = null, publishedProblem: ArticleExtraction["publishedProblem"] = null;
  const raw = fields.publishedAt?.value ?? null;
  if (raw !== null) {
    // the ledger's rule first (an explicit offset); then, only if the approved rules DECLARE the site's format and fixed offset (Phase 3), that declaration — never a guessed zone
    const p0 = parsePublished(raw), declared = !p0.ok && rules.dates ? parseDeclared(raw, rules.dates) : null;
    const p = p0.ok ? p0 : declared ? { ok: true as const, iso: declared } : p0;
    if (p.ok && Date.parse(p.iso) - now.getTime() <= 5 * 60_000) publishedAt = p.iso; else publishedProblem = p.ok ? "INVALID_TIMESTAMP" : p.reason;
  }
  else if (feedPublished) { const p = parsePublished(feedPublished); if (p.ok) { publishedAt = p.iso; fields.publishedAt = { value: feedPublished.slice(0, 100), from: -1 }; } else publishedProblem = p.reason; } // -1 = the site's own feed supplied the time
  else publishedProblem = "MISSING_TIMESTAMP";
  const missing: CoreField[] = []; if (!fields.title) missing.push("title"); if (!publishedAt) missing.push("publishedAt"); if (rules.discovery.mode === "LISTING_ITEMS" && !fields.url) missing.push("url");
  const contentSha256 = sha(JSON.stringify([fields.title?.value ?? "", publishedAt ?? "", fields.summary?.value ?? "", fields.body?.value ?? "", fields.author?.value ?? ""]));
  return { fields, publishedAt, publishedProblem, missing, structure: { found, skeletonSha256: scope ? "" : skeletonSha256($) }, contentSha256 };
}

/** Article links on a listing page: `linkSelector` anchors, absolutised, fragment removed, de-duplicated, optionally filtered by the approved pattern. Allowlist and robots are applied by the caller. */
export function listingLinks($: CheerioAPI, baseUrl: string, linkSelector: string, pattern: RegExp | null, max: number): string[] {
  const out: string[] = [], seen = new Set<string>();
  $(linkSelector).each((_i, el) => {
    if (out.length >= max) return false;
    const href = $(el).attr("href"); if (!href || href.length > 2048 || /^(javascript|mailto|tel|data):/i.test(href.trim())) return undefined;
    let u: URL; try { u = new URL(href.trim(), baseUrl); } catch { return undefined; }
    u.hash = ""; const s = u.toString(); if (seen.has(s) || s === baseUrl) return undefined;
    if (pattern && !pattern.test(s)) return undefined;
    seen.add(s); out.push(s); return undefined;
  });
  return out;
}

/** <loc>/<lastmod> pairs from an XML sitemap (no DTD, no entities, bounded), newest first. A sitemap index is not followed (one level only). */
export function sitemapEntries(xml: string, max = 5000): Array<{ loc: string; lastmod: string | null }> {
  if (xml.length > 5_000_000 || /<!DOCTYPE|<!ENTITY/i.test(xml)) return [];
  const out: Array<{ loc: string; lastmod: string | null }> = [];
  for (const m of xml.matchAll(/<url\b[\s\S]*?<\/url>/gi)) {
    if (out.length >= max) break;
    const loc = /<loc>\s*([^<\s]+)\s*<\/loc>/i.exec(m[0])?.[1], lm = /<lastmod>\s*([^<\s]+)\s*<\/lastmod>/i.exec(m[0])?.[1] ?? null;
    if (loc) out.push({ loc: loc.replace(/&amp;/g, "&"), lastmod: lm });
  }
  return out.sort((a, b) => (Date.parse(b.lastmod ?? "") || 0) - (Date.parse(a.lastmod ?? "") || 0));
}
export const sha256Hex = sha;
