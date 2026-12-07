import { plain, urlDedupeKey } from "@twins/ingestion";
import { EXTRACTOR_VERSION, type WebRules } from "./rules";
import type { CrawlResult, PageRecord } from "./crawl";

/**
 * ASSESSMENT of one crawl (pure). Decides, item by item, what may become evidence, and for the crawl as a whole what happened and whether the source must be HELD for an administrator.
 * A hold stops scheduled crawling of the source until an administrator reviews it; nothing is ever changed in the approved rules by TWINS itself ("never silently replace approved extraction rules").
 *   STRUCTURE_CHANGED   the approved rules stopped matching what they matched when they were approved (baseline): required fields missing on at least half of the pages (2+), or a listing that had links/items now has none.
 *   EXTRACTION_FAILING  the same failure without a baseline to compare with (the rules may never have matched).
 *   BLOCKED_BY_SITE / ACCESS_DENIED / ROBOTS_DISALLOWED / POLICY_BLOCKED   the site refused, challenged or disallowed us, or its address left the allowlist / public internet. Never retried, never bypassed.
 * Retryable (job retried with backoff, no hold): RATE_LIMITED (HTTP 429), START_UNREACHABLE (network / 5xx on every start page), TIMEOUT.
 */
export const HOLDS = ["STRUCTURE_CHANGED", "EXTRACTION_FAILING", "BLOCKED_BY_SITE", "ACCESS_DENIED", "ROBOTS_DISALLOWED", "POLICY_BLOCKED"] as const;
export type Hold = (typeof HOLDS)[number];
export type JobOutcome = "SUCCEEDED" | "PARTIAL" | "NO_NEW_ITEMS" | Hold | "RATE_LIMITED" | "START_UNREACHABLE" | "TIMEOUT" | "BYTE_BUDGET" | "BROWSER_ENGINE_UNAVAILABLE";
export interface Baseline { listingLinks: number | null; listingItems: number | null; found: Record<string, boolean>; skeletonSha256: string | null; sampledAt: string }
export interface EvidenceCandidate { pageIndex: number; url: string; headline: string; bodyExcerpt: string | null; publishedAt: string; dedupeKey: string; provenance: Record<string, unknown> }
export interface Assessment {
  candidates: EvidenceCandidate[]; rejected: Array<{ pageIndex: number; ref: string; reason: string }>; notRelevant: number;
  outcome: JobOutcome; hold: Hold | null; retryable: boolean; permanent: boolean;
  structure: { articlePages: number; missingRequired: number; skeletonChanged: number; listingEmpty: boolean; detail: string | null };
}
export interface AssessInput { result: CrawlResult; rules: WebRules; ruleVersion: number; rulesSha256: string; baseline: Baseline | null; keywords: readonly string[]; now: Date; sourceId: string; jobId: string; attempt: number; checkUrl: (u: string) => boolean }

const REQUIRED = new Set(["MISSING_TITLE", "MISSING_PUBLISHEDAT", "MISSING_URL"]);
export function assessCrawl(a: AssessInput): Assessment {
  const { result: r, rules } = a, rejected: Assessment["rejected"] = [], candidates: EvidenceCandidate[] = []; let notRelevant = 0;
  for (const it of r.items) {
    const page = r.pages[it.pageIndex] as PageRecord, ex = it.extraction, ref = it.url.slice(0, 120);
    if (ex.missing.length) { rejected.push({ pageIndex: it.pageIndex, ref, reason: ex.missing.includes("title") ? "MISSING_HEADLINE" : ex.missing.includes("url") ? "BAD_URL" : (ex.publishedProblem ?? "MISSING_TIMESTAMP") }); continue; }
    const headline = plain(ex.fields.title?.value, 400);
    if (headline.length < rules.validation.minTitleChars) { rejected.push({ pageIndex: it.pageIndex, ref, reason: "TITLE_TOO_SHORT" }); continue; }
    if (!a.checkUrl(it.url)) { rejected.push({ pageIndex: it.pageIndex, ref, reason: "URL_HOST_NOT_ALLOWED" }); continue; }
    const body = ex.fields.body?.value ?? "";
    if (rules.validation.minBodyChars > 0 && body.length < rules.validation.minBodyChars) { rejected.push({ pageIndex: it.pageIndex, ref, reason: "BODY_TOO_SHORT" }); continue; }
    const published = ex.publishedAt as string;
    if (rules.validation.maxAgeDays !== null && a.now.getTime() - Date.parse(published) > rules.validation.maxAgeDays * 86_400_000) { rejected.push({ pageIndex: it.pageIndex, ref, reason: "TOO_OLD" }); continue; }
    const excerpt = plain(ex.fields.summary?.value ?? body, 1000) || null, hay = `${headline} ${excerpt ?? ""} ${body}`.toLowerCase();
    if (a.keywords.length && !a.keywords.some((k) => hay.includes(k))) { notRelevant++; continue; }
    if (candidates.some((c) => c.url === it.url)) continue;
    candidates.push({ pageIndex: it.pageIndex, url: it.url, headline, bodyExcerpt: excerpt, publishedAt: published, dedupeKey: urlDedupeKey(it.url),
      provenance: { collector: "twins-web-intel", sourceId: a.sourceId, jobId: a.jobId, attempt: a.attempt, ruleVersion: a.ruleVersion, rulesSha256: a.rulesSha256, extractorVersion: EXTRACTOR_VERSION, fetchedAt: page.fetchedAt, httpStatus: page.httpStatus, bodySha256: page.bodySha256, contentSha256: ex.contentSha256, publishedFrom: ex.fields.publishedAt?.from === -1 ? "feed" : `rule:${ex.fields.publishedAt?.from ?? 0}`, fetchMode: rules.fetch.mode, metadata: Object.fromEntries(Object.entries(ex.fields.metadata).map(([k, v]) => [k, v.value])) } });
  }
  // structure / extraction health
  const articlePages = r.pages.filter((p) => p.kind === "ARTICLE" && (p.status === "EXTRACTED" || p.status === "EXTRACTION_FAILED"));
  const missingRequired = articlePages.filter((p) => p.status === "EXTRACTION_FAILED" && p.reason !== null && REQUIRED.has(p.reason)).length;
  const skeletonChanged = a.baseline?.skeletonSha256 ? articlePages.filter((p) => p.extraction?.structure.skeletonSha256 && p.extraction.structure.skeletonSha256 !== a.baseline?.skeletonSha256).length : 0;
  const listings = r.pages.filter((p) => p.kind === "LISTING" && p.httpStatus === 200);
  const listingEmpty = listings.length > 0 && listings.every((p) => p.status === "EXTRACTION_FAILED" && (p.reason === "NO_LINKS" || p.reason === "NO_ITEMS"));
  const baselineHadListing = !!a.baseline && ((a.baseline.listingLinks ?? 0) > 0 || (a.baseline.listingItems ?? 0) > 0);
  const fieldsBroken = articlePages.length >= 2 && missingRequired * 2 >= articlePages.length;
  const baselineFound = !!a.baseline && (a.baseline.found["title"] === true && a.baseline.found["publishedAt"] === true);
  let detail: string | null = null, structuralHold: Hold | null = null;
  if (listingEmpty) { structuralHold = baselineHadListing ? "STRUCTURE_CHANGED" : "EXTRACTION_FAILING"; detail = rules.discovery.mode === "LISTING_ITEMS" ? "LISTING_HAS_NO_ITEMS" : "LISTING_HAS_NO_LINKS"; }
  else if (fieldsBroken) { structuralHold = baselineFound ? "STRUCTURE_CHANGED" : "EXTRACTION_FAILING"; detail = `REQUIRED_FIELDS_MISSING_${missingRequired}_OF_${articlePages.length}`; }
  const structure = { articlePages: articlePages.length, missingRequired, skeletonChanged, listingEmpty, detail };
  const base = { candidates, rejected, notRelevant, structure };
  if (r.stop) {
    const c = r.stop.code;
    if (c === "ACCESS_DENIED" || c === "BLOCKED_BY_SITE" || c === "ROBOTS_DISALLOWED" || c === "POLICY_BLOCKED") return { ...base, outcome: c, hold: c, retryable: false, permanent: false };
    if (c === "RATE_LIMITED" || c === "START_UNREACHABLE" || c === "TIMEOUT") return { ...base, outcome: c, hold: null, retryable: true, permanent: false };
    if (c === "BROWSER_ENGINE_UNAVAILABLE") return { ...base, outcome: c, hold: null, retryable: false, permanent: true };
    return { ...base, outcome: c, hold: null, retryable: false, permanent: false }; // BYTE_BUDGET: what was read is assessed, the job is not retried
  }
  if (structuralHold) return { ...base, outcome: structuralHold, hold: structuralHold, retryable: false, permanent: false };
  return { ...base, outcome: candidates.length === 0 ? "NO_NEW_ITEMS" : rejected.length ? "PARTIAL" : "SUCCEEDED", hold: null, retryable: false, permanent: false };
}

/** The structure a version is approved against: taken from a preview of the CURRENT site under exactly those rules. */
export function baselineFrom(r: CrawlResult): Baseline {
  const listing = r.pages.filter((p) => p.kind === "LISTING" && p.httpStatus === 200), art = r.pages.filter((p) => p.kind === "ARTICLE" && p.extraction);
  const found: Record<string, boolean> = {};
  for (const p of art) for (const [k, v] of Object.entries(p.extraction?.structure.found ?? {})) found[k] = (found[k] ?? false) || v;
  const sk = art.map((p) => p.extraction?.structure.skeletonSha256).filter((x): x is string => !!x);
  const top = sk.length ? Object.entries(sk.reduce<Record<string, number>>((m, x) => ({ ...m, [x]: (m[x] ?? 0) + 1 }), {})).sort((x, y) => y[1] - x[1])[0]?.[0] ?? null : null;
  return { listingLinks: listing.length ? listing.reduce((n, p) => n + (p.linksFound ?? 0), 0) : null, listingItems: listing.length ? listing.reduce((n, p) => n + (p.itemsFound ?? 0), 0) : null, found, skeletonSha256: top, sampledAt: new Date().toISOString() };
}
