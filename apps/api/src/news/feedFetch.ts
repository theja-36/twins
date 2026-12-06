import { assertPublicResolution, assertSafeUrl, UnsafeUrlError } from "../integrations/safeUrl.js";
import type { ErrorCode } from "../integrations/contract.js";
import { parseFeed } from "./feedParser.js";
import { pinnedFetch } from "./pinnedFetch.js";
import type { RawCandidate } from "./pipeline.js";

/**
 * Controlled egress for feed collection (Stage 10.4; completed 21 Nov 2026): https only, allow-listed host (when the source has one), public DNS resolution, bounded time and size. The URL is never
 * echoed into an error. Every answer is CLASSIFIED, so a person is told what actually happened instead of a generic "could not be reached":
 *  - a redirect is NEVER followed (a security rule). It is read (`redirect: "manual"`) only to report where the feed moved: `REDIRECTED` with the target's host and whether that host is on the
 *    source's allow-list (then the person updates the address; otherwise it is another website);
 *  - a web page where a feed was expected is `NOT_A_FEED` (not "untrusted data"); a feed with no entries is `FEED_EMPTY`; 304 is `NOT_MODIFIED` (conditional request: ETag / Last-Modified);
 *  - 401/403/418/451 are the provider REFUSING access (`HTTP_REFUSED`; never retried around); 429 and 503 carry the provider's Retry-After when it gives one.
 */
export const FEED_RESPONSE_CLASSES = ["FEED_OK", "FEED_EMPTY", "NOT_MODIFIED", "NOT_A_FEED", "FEED_UNSAFE_CONSTRUCT", "FEED_TOO_LARGE", "REDIRECTED", "HTTP_REFUSED", "RATE_LIMITED", "SERVER_ERROR", "HTTP_ERROR", "ADDRESS_REFUSED", "NETWORK_ERROR", "TIMEOUT"] as const;
export type FeedResponseClass = (typeof FEED_RESPONSE_CLASSES)[number];
export interface FeedFetchDeps { fetch?: typeof fetch; resolve?: (host: string) => Promise<void>; signal?: AbortSignal; maxBytes?: number }
/** Validators from the previous successful collection, sent as If-None-Match / If-Modified-Since. */
export interface FeedValidators { etag?: string | null; lastModified?: string | null }
export type FeedFetchResult =
  | { ok: true; items: RawCandidate[]; format: "RSS" | "ATOM" | null; status: number; responseClass: "FEED_OK" | "FEED_EMPTY" | "NOT_MODIFIED"; etag: string | null; lastModified: string | null }
  | { ok: false; code: ErrorCode; reason: string; status: number | null; responseClass: Exclude<FeedResponseClass, "FEED_OK" | "FEED_EMPTY" | "NOT_MODIFIED">; retryAfterSeconds: number | null; redirectHost: string | null; redirectAllowed: boolean | null };

const HOST = /^[a-z0-9.-]{1,253}$/;
/** A validator is kept only when it is short printable text (it is sent back verbatim, so nothing else may pass). */
const validator = (v: string | null, max: number): string | null => (v && v.length <= max && /^[\x20-\x7e]+$/.test(v) ? v : null);
/** Retry-After as seconds (delta-seconds or an HTTP date), capped at one day; null when absent or unreadable. */
export function retryAfterSeconds(v: string | null, now = Date.now()): number | null {
  if (!v) return null;
  const s = v.trim();
  if (/^\d{1,9}$/.test(s)) return Math.min(Number(s), 86_400);
  const t = Date.parse(s);
  return Number.isFinite(t) ? Math.min(Math.max(0, Math.ceil((t - now) / 1000)), 86_400) : null;
}
const looksLikeHtml = (text: string): boolean => /^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!doctype\s+html|<html\b)/i.test(text.slice(0, 4096));
const fail = (code: ErrorCode, reason: string, responseClass: Exclude<FeedResponseClass, "FEED_OK" | "FEED_EMPTY" | "NOT_MODIFIED">, extra: Partial<{ status: number | null; retryAfterSeconds: number | null; redirectHost: string | null; redirectAllowed: boolean | null }> = {}): FeedFetchResult =>
  ({ ok: false, code, reason, responseClass, status: extra.status ?? null, retryAfterSeconds: extra.retryAfterSeconds ?? null, redirectHost: extra.redirectHost ?? null, redirectAllowed: extra.redirectAllowed ?? null });

export async function fetchFeed(rawUrl: string, allowedHosts: readonly string[], d: FeedFetchDeps = {}, prev: FeedValidators = {}): Promise<FeedFetchResult> {
  let url: URL;
  try { url = assertSafeUrl(rawUrl, allowedHosts.length ? { allowedHosts } : {}); await (d.resolve ?? ((h) => assertPublicResolution(h)))(url.hostname); }
  catch (e) { return fail("PERMISSION_DENIED", e instanceof UnsafeUrlError ? `URL_${e.code}` : "URL_REFUSED", "ADDRESS_REFUSED"); }
  const headers: Record<string, string> = { accept: "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8", "user-agent": "TWINS-news-collector/1" };
  const etag = validator(prev.etag ?? null, 200), since = validator(prev.lastModified ?? null, 64);
  if (etag) headers["if-none-match"] = etag;
  if (since) headers["if-modified-since"] = since;
  let res: Response;
  // SA-06 (T4): without an injected fetch the connection goes to the address vetted ONCE (pinnedFetch), never to a second, unchecked DNS answer
  try { res = await (d.fetch ?? pinnedFetch({ maxBytes: d.maxBytes ?? 2_000_000 }))(url.toString(), { method: "GET", redirect: "manual", headers, ...(d.signal ? { signal: d.signal } : {}) }); } // a redirect is read, never followed
  catch (e) { return d.signal?.aborted || (e as { name?: string })?.name === "AbortError" ? fail("TIMEOUT", "TIMEOUT", "TIMEOUT") : fail("NETWORK", "FETCH_FAILED", "NETWORK_ERROR"); }
  const status = res.status;
  if (status === 304) return { ok: true, items: [], format: null, status, responseClass: "NOT_MODIFIED", etag: validator(res.headers.get("etag"), 200) ?? etag, lastModified: validator(res.headers.get("last-modified"), 64) ?? since };
  if (status >= 300 && status < 400) {
    let host: string | null = null;
    try { const to = new URL(res.headers.get("location") ?? "", url); host = HOST.test(to.hostname) ? to.hostname : null; } catch { host = null; }
    return fail("BAD_RESPONSE", `HTTP_${status}`, "REDIRECTED", { status, redirectHost: host, redirectAllowed: host === null ? null : allowedHosts.length === 0 ? host === url.hostname : allowedHosts.includes(host) });
  }
  if (status === 429) return fail("RATE_LIMITED", "HTTP_429", "RATE_LIMITED", { status, retryAfterSeconds: retryAfterSeconds(res.headers.get("retry-after")) });
  if (status === 401 || status === 403 || status === 418 || status === 451) return fail("PERMISSION_DENIED", `HTTP_${status}`, "HTTP_REFUSED", { status });
  if (status >= 500) return fail("SERVER_ERROR", `HTTP_${status}`, "SERVER_ERROR", { status, retryAfterSeconds: status === 503 ? retryAfterSeconds(res.headers.get("retry-after")) : null });
  if (status < 200 || status >= 300) return fail("BAD_RESPONSE", `HTTP_${status}`, "HTTP_ERROR", { status });
  const declared = Number(res.headers.get("content-length")), max = d.maxBytes ?? 2_000_000;
  if (Number.isFinite(declared) && declared > max) return fail("BAD_RESPONSE", "FEED_TOO_LARGE", "FEED_TOO_LARGE", { status });
  let text: string;
  try { text = await res.text(); } catch { return fail("NETWORK", "READ_FAILED", "NETWORK_ERROR", { status }); }
  if (text.length > max) return fail("BAD_RESPONSE", "FEED_TOO_LARGE", "FEED_TOO_LARGE", { status });
  if (looksLikeHtml(text)) return fail("BAD_RESPONSE", "NOT_A_FEED_HTML", "NOT_A_FEED", { status }); // a web page where a feed was expected (e.g. an index page or an error page answered with 200)
  const p = parseFeed(text);
  if (!p.ok) return p.error === "FEED_FORBIDDEN_CONSTRUCT" ? fail("BAD_RESPONSE", p.error, "FEED_UNSAFE_CONSTRUCT", { status }) : p.error === "FEED_TOO_LARGE" ? fail("BAD_RESPONSE", p.error, "FEED_TOO_LARGE", { status }) : fail("BAD_RESPONSE", p.error, "NOT_A_FEED", { status });
  return { ok: true, items: p.items, format: p.format, status, responseClass: p.items.length ? "FEED_OK" : "FEED_EMPTY", etag: validator(res.headers.get("etag"), 200), lastModified: validator(res.headers.get("last-modified"), 64) };
}
