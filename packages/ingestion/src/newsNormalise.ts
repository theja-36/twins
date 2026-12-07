// Moved verbatim from apps/api/src/news/pipeline.ts (Web Intelligence, 20 Nov 2026) so the worker's crawler normalises exactly like the news source manager; the old path re-exports this module.
import { createHash } from "node:crypto";
import { assertSafeUrl, UnsafeUrlError } from "@twins/shared";

/**
 * The PURE normalisation stage of the news pipeline (Stage 10.4): Source → Collection → raw validation → NORMALISATION → DEDUPLICATION → timestamp capture. It decides, item by item, whether a collected record may become evidence.
 * Rules:
 *  - the publication time is NEVER invented: an item without a parseable, non-future publication time is rejected (MISSING_/INVALID_/FUTURE_TIMESTAMP) — the existing evidence ledger requires one, and a guessed time would be fabricated provenance;
 *  - ingestion time is captured separately by the caller (`ingestedAt`) and never replaces the publication time;
 *  - the source URL is kept as supplied (https, public, no credentials) and is the dedupe identity (same hash as the existing ledger);
 *  - text is plain: control characters and markup are removed and lengths are capped; nothing here classifies, scores or summarises (those are AI-derived and labelled elsewhere).
 */
export interface RawCandidate { title: unknown; url: unknown; publishedAt: unknown; summary?: unknown; externalId?: unknown }
export type RejectReason = "MISSING_HEADLINE" | "BAD_URL" | "MISSING_TIMESTAMP" | "INVALID_TIMESTAMP" | "TIMESTAMP_WITHOUT_ZONE" | "FUTURE_TIMESTAMP" | "URL_HOST_NOT_ALLOWED" | "NOT_RELEVANT" | "DUPLICATE_IN_BATCH" | "TOO_MANY_ITEMS";
export interface NormalisedNews { headline: string; sourceUrl: string; bodyExcerpt: string | null; publishedAt: string; dedupeKey: string; externalId: string | null }
export interface NormaliseResult { items: NormalisedNews[]; rejected: Array<{ ref: string; reason: RejectReason }>; fetched: number }

const MAX_HEADLINE = 400, MAX_EXCERPT = 1000, FUTURE_SKEW_MS = 5 * 60_000;
export const plain = (v: unknown, max: number): string => (typeof v === "string" ? v : "").replace(/<[^>]*>/g, " ").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
export const urlDedupeKey = (url: string): string => createHash("sha256").update(url.trim().toLowerCase().replace(/\/+$/, "")).digest("hex"); // identical to computeNewsDedupeHash (packages/ingestion)

/**
 * RFC 822 / ISO 8601 only; anything else (relative text, local formats) is INVALID, never guessed. A date AND time written without any zone or offset (e.g. RBI's "Fri, 21 Nov 2026 19:30:00")
 * has no defined instant: it is refused as TIMESTAMP_WITHOUT_ZONE (its own reason, so a person is told exactly that) and never assigned a zone. An administrator may DECLARE the format and the fixed
 * offset the publisher documents, at approval time (see the feed's licence request), exactly as for websites (Phase 3).
 */
export function parsePublished(v: unknown): { ok: true; iso: string } | { ok: false; reason: "MISSING_TIMESTAMP" | "INVALID_TIMESTAMP" | "TIMESTAMP_WITHOUT_ZONE" } {
  if (v === null || v === undefined || (typeof v === "string" && v.trim() === "")) return { ok: false, reason: "MISSING_TIMESTAMP" };
  if (typeof v !== "string") return { ok: false, reason: "INVALID_TIMESTAMP" };
  const s = v.trim();
  const iso = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?)?(Z|[+-]\d{2}:?\d{2})?$/.test(s), rfc = /^(?:[A-Za-z]{3},\s+)?\d{1,2}\s+[A-Za-z]{3}\s+\d{4}\s+\d{2}:\d{2}(?::\d{2})?\s+(?:GMT|UT|UTC|Z|[+-]\d{4})$/.test(s);
  if (/^(?:[A-Za-z]{3},\s+)?\d{1,2}\s+[A-Za-z]{3}\s+\d{4}\s+\d{2}:\d{2}(?::\d{2})?$/.test(s) || /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(s)) return { ok: false, reason: "TIMESTAMP_WITHOUT_ZONE" };
  if (!iso && !rfc) return { ok: false, reason: "INVALID_TIMESTAMP" };
  // a date WITHOUT a time (and so without an offset) has no defined instant either: refuse it rather than assume one
  if (iso && !/(Z|[+-]\d{2}:?\d{2})$/.test(s)) return { ok: false, reason: "INVALID_TIMESTAMP" };
  const t = Date.parse(s.replace(/^(\d{4}-\d{2}-\d{2}) /, "$1T"));
  return Number.isFinite(t) && t > Date.UTC(1990, 0, 1) ? { ok: true, iso: new Date(t).toISOString() } : { ok: false, reason: "INVALID_TIMESTAMP" };
}

export interface NormaliseOptions { now: Date; maxItems: number; allowedHosts?: readonly string[]; /** lower-case keywords; empty = no relevance filter. A filter is a deterministic collection rule, not a classification. */ keywords?: readonly string[];
  /** An administrator-DECLARED reading of publication times the strict rule refuses (format + fixed offset, approved with the source); returns ISO or null. Never a guess: absent = strict rule only. */
  declaredTime?: (raw: string) => string | null }
export function normaliseCandidates(cands: readonly RawCandidate[], o: NormaliseOptions): NormaliseResult {
  const out: NormaliseResult = { items: [], rejected: [], fetched: cands.length }, seen = new Set<string>();
  cands.forEach((c, idx) => {
    const ref = `#${idx + 1}`;
    if (out.items.length >= o.maxItems) { out.rejected.push({ ref, reason: "TOO_MANY_ITEMS" }); return; }
    const headline = plain(c.title, MAX_HEADLINE);
    if (!headline) { out.rejected.push({ ref, reason: "MISSING_HEADLINE" }); return; }
    let url: URL;
    try { url = assertSafeUrl(typeof c.url === "string" ? c.url.trim() : "", o.allowedHosts && o.allowedHosts.length ? { allowedHosts: o.allowedHosts } : {}); }
    catch (e) { out.rejected.push({ ref, reason: e instanceof UnsafeUrlError && e.code === "HOST_NOT_ALLOWED" ? "URL_HOST_NOT_ALLOWED" : "BAD_URL" }); return; }
    const p0 = parsePublished(c.publishedAt), declared = !p0.ok && o.declaredTime && typeof c.publishedAt === "string" ? o.declaredTime(c.publishedAt) : null;
    const p = p0.ok ? p0 : declared ? { ok: true as const, iso: declared } : p0;
    if (!p.ok) { out.rejected.push({ ref, reason: p.reason }); return; }
    if (Date.parse(p.iso) - o.now.getTime() > FUTURE_SKEW_MS) { out.rejected.push({ ref, reason: "FUTURE_TIMESTAMP" }); return; }
    const excerpt = plain(c.summary, MAX_EXCERPT), hay = `${headline} ${excerpt}`.toLowerCase();
    if (o.keywords && o.keywords.length && !o.keywords.some((k) => hay.includes(k))) { out.rejected.push({ ref, reason: "NOT_RELEVANT" }); return; }
    const sourceUrl = url.toString(), key = urlDedupeKey(sourceUrl);
    if (seen.has(key)) { out.rejected.push({ ref, reason: "DUPLICATE_IN_BATCH" }); return; }
    seen.add(key);
    out.items.push({ headline, sourceUrl, bodyExcerpt: excerpt || null, publishedAt: p.iso, dedupeKey: key, externalId: typeof c.externalId === "string" ? plain(c.externalId, 200) || null : null });
  });
  return out;
}
