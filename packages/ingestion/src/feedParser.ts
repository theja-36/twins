// Moved verbatim from apps/api/src/news/feedParser.ts (Web Intelligence, 20 Nov 2026); the old path re-exports this module.
import type { RawCandidate } from "./newsNormalise";

/**
 * Bounded, defensive RSS 2.0 / Atom 1.0 extraction (no XML library, no entity expansion). A document with a DOCTYPE or ENTITY declaration is refused outright (XXE / entity-expansion defence); size and item counts are capped; only a
 * fixed set of text fields is read. Anything it cannot read becomes a candidate with a missing field, which the pipeline then rejects with a reason: nothing is guessed.
 */
export type FeedError = "FEED_TOO_LARGE" | "FEED_FORBIDDEN_CONSTRUCT" | "FEED_NOT_RSS_OR_ATOM";
const MAX_BYTES = 2_000_000, MAX_ITEMS = 200;
const ENT: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'", "&#39;": "'" };
const decode = (s: string): string => s.replace(/&(amp|lt|gt|quot|apos|#39);/g, (m) => ENT[m] ?? m);
const textOf = (block: string, tag: string): string | null => {
  const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i").exec(block); if (!m) return null;
  const inner = (m[1] as string).trim(), cd = /^<!\[CDATA\[([\s\S]*?)\]\]>$/.exec(inner);
  return cd ? (cd[1] as string).trim() : decode(inner);
};
const atomLink = (block: string): string | null => {
  const links = [...block.matchAll(/<link\b([^>]*)\/?>/gi)].map((m) => m[1] as string);
  const pick = links.find((a) => /rel\s*=\s*["']alternate["']/i.test(a)) ?? links.find((a) => !/rel\s*=/i.test(a)) ?? links[0];
  const h = pick ? /href\s*=\s*["']([^"']+)["']/i.exec(pick) : null; return h ? decode(h[1] as string) : null;
};
export function parseFeed(xml: string): { ok: true; items: RawCandidate[]; format: "RSS" | "ATOM" } | { ok: false; error: FeedError } {
  if (xml.length > MAX_BYTES) return { ok: false, error: "FEED_TOO_LARGE" };
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) return { ok: false, error: "FEED_FORBIDDEN_CONSTRUCT" };
  const rss = /<rss\b|<rdf:RDF\b/i.test(xml), atom = /<feed\b/i.test(xml);
  if (!rss && !atom) return { ok: false, error: "FEED_NOT_RSS_OR_ATOM" };
  const re = atom && !rss ? /<entry\b[\s\S]*?<\/entry>/gi : /<item\b[\s\S]*?<\/item>/gi, items: RawCandidate[] = [];
  for (const m of xml.matchAll(re)) {
    if (items.length >= MAX_ITEMS) break;
    const b = m[0];
    items.push(atom && !rss
      ? { title: textOf(b, "title"), url: atomLink(b), publishedAt: textOf(b, "published") ?? textOf(b, "updated"), summary: textOf(b, "summary") ?? textOf(b, "content"), externalId: textOf(b, "id") }
      : { title: textOf(b, "title"), url: textOf(b, "link") ?? textOf(b, "guid"), publishedAt: textOf(b, "pubDate") ?? textOf(b, "dc:date"), summary: textOf(b, "description"), externalId: textOf(b, "guid") });
  }
  return { ok: true, items, format: atom && !rss ? "ATOM" : "RSS" };
}
