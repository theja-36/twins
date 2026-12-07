import { createHash } from "node:crypto";
import { load, type CheerioAPI } from "cheerio";
import { CheerioCrawler } from "@crawlee/cheerio";
import { Configuration, Log, LogLevel, type BaseHttpClient, type Request } from "@crawlee/core";
import { MemoryStorage } from "@crawlee/memory-storage";
import { parseFeed } from "@twins/ingestion";
import { EgressHttpClient, EgressRefused, newAccount, type EgressCode, type EgressPolicy } from "./egress";
import { challengeMarker, extractFrom, feedHint, listingLinks, sitemapEntries, type ArticleExtraction } from "./extract";
import { RobotsGate, type RobotsDecision } from "./robots";
import type { WebRules } from "./rules";
import { browserCrawler, type BrowserOptions } from "./browser";

/**
 * THE CRAWL ENGINE (Crawlee). One call = one bounded crawl of one source under one approved rule set, entirely in memory (Crawlee's storage is an in-process MemoryStorage that is never persisted: TWINS has no
 * separate crawler database; everything that survives goes into TWINS's own ledgers through the job layer). It returns what it saw; it writes nothing itself.
 *
 * Governance built in: every request through the egress policy (egress.ts); robots.txt loaded first and enforced for every URL; requests-per-minute and parallelism from the rules, tightened by robots
 * `Crawl-delay`; one isolated cookie session per crawl that is never rotated (a block STOPS the crawl); per-request retries only for network/5xx (refusals are never retried); hard caps on pages, bytes and time;
 * conditional GET (ETag / Last-Modified) and content hashes for incremental crawling.
 */
export type StopCode = "ACCESS_DENIED" | "BLOCKED_BY_SITE" | "RATE_LIMITED" | "ROBOTS_DISALLOWED" | "POLICY_BLOCKED" | "TIMEOUT" | "BYTE_BUDGET" | "BROWSER_ENGINE_UNAVAILABLE" | "START_UNREACHABLE";
export type PageKind = "LISTING" | "ARTICLE" | "FEED" | "SITEMAP";
export type PageStatus = "LINKS_FOUND" | "ITEMS_FOUND" | "EXTRACTED" | "EXTRACTION_FAILED" | "UNCHANGED" | "NOT_MODIFIED" | "ROBOTS_DISALLOWED" | "POLICY_BLOCKED" | "FETCH_FAILED" | "ACCESS_DENIED" | "BLOCKED_BY_SITE" | "RATE_LIMITED" | "NOT_HTML";
export interface KnownPage { url: string; etag: string | null; lastModified: string | null; contentSha256: string | null; evidenceId: string | null; firstSeenAt: string }
export interface PageRecord { url: string; kind: PageKind; fetchedAt: string; httpStatus: number | null; bodySha256: string | null; bytes: number | null; etag: string | null; lastModified: string | null; status: PageStatus; reason: string | null; durationMs: number; linksFound?: number; itemsFound?: number; extraction?: ArticleExtraction }
export interface CrawlItem { url: string; pageIndex: number; extraction: ArticleExtraction; previous: KnownPage | null }
export interface CrawlStats { requests: number; bytes: number; durationMs: number; pagesFetched: number; pagesFailed: number; robotsBlocked: number; policyBlocked: number; knownSkipped: number; browserPages: number; rssDeltaMb: number; effectiveRpm: number; effectiveConcurrency: number }
export interface CrawlResult { pages: PageRecord[]; items: CrawlItem[]; stop: { code: StopCode; url: string | null } | null; stats: CrawlStats; robots: RobotsDecision[]; feedHint: string | null; listingLinks: number; listingItems: number }
export interface EngineLimits { maxPages: number; jobTimeoutMs: number; maxTotalBytes: number; navigationTimeoutSecs: number; maxRequestRetries: number }
export const DEFAULT_LIMITS: EngineLimits = { maxPages: 200, jobTimeoutMs: 10 * 60_000, maxTotalBytes: 50_000_000, navigationTimeoutSecs: 30, maxRequestRetries: 1 };
export interface CrawlInput { rules: WebRules; egress: EgressPolicy; known: ReadonlyMap<string, KnownPage>; now?: () => Date; limits?: Partial<EngineLimits>; browser?: BrowserOptions; preview?: { maxArticles: number } }

export const urlKey = (u: string): string => createHash("sha256").update(u.trim().toLowerCase().replace(/\/+$/, "")).digest("hex");
const shaBuf = (b: Buffer): string => createHash("sha256").update(b).digest("hex");
const hdr = (h: Record<string, unknown> | undefined, k: string): string | null => { const v = h?.[k]; const s = Array.isArray(v) ? v[0] : v; return typeof s === "string" && s.length <= 200 ? s : null; };
const isHtml = (ct: string | null): boolean => !ct || /text\/html|application\/xhtml\+xml/i.test(ct);
const STATUS_STOP: Record<number, StopCode> = { 401: "ACCESS_DENIED", 403: "ACCESS_DENIED", 407: "ACCESS_DENIED", 451: "ACCESS_DENIED", 429: "RATE_LIMITED" };

export async function crawl(input: CrawlInput): Promise<CrawlResult> {
  const t0 = Date.now(), rss0 = process.memoryUsage().rss, now = input.now ?? (() => new Date()), L = { ...DEFAULT_LIMITS, ...input.limits }, rules = input.rules;
  const account = newAccount(L.maxTotalBytes), client = new EgressHttpClient(input.egress, account), robots = new RobotsGate(client);
  const pages: PageRecord[] = [], items: CrawlItem[] = []; let stop: CrawlResult["stop"] = null, hint: string | null = null, linksTotal = 0, itemsTotal = 0, knownSkipped = 0, browserPages = 0;
  const record = (p: Omit<PageRecord, "fetchedAt"> & { fetchedAt?: string }): number => { pages.push({ ...p, fetchedAt: p.fetchedAt ?? now().toISOString() }); return pages.length - 1; };
  const halt = (code: StopCode, url: string | null): void => { if (!stop) stop = { code, url }; };
  const pattern = rules.discovery.articleUrlPattern ? new RegExp(rules.discovery.articleUrlPattern) : null;
  const maxArticles = Math.min(input.preview?.maxArticles ?? rules.discovery.maxArticlesPerRun, rules.discovery.maxArticlesPerRun, L.maxPages);
  const finish = (): CrawlResult => ({ pages, items, stop, robots: robots.decisions(), feedHint: hint, listingLinks: linksTotal, listingItems: itemsTotal,
    stats: { requests: account.requests, bytes: account.bytes, durationMs: Date.now() - t0, pagesFetched: pages.filter((p) => p.httpStatus !== null).length, pagesFailed: pages.filter((p) => ["FETCH_FAILED", "POLICY_BLOCKED", "ACCESS_DENIED", "BLOCKED_BY_SITE", "RATE_LIMITED"].includes(p.status)).length, robotsBlocked: pages.filter((p) => p.status === "ROBOTS_DISALLOWED").length, policyBlocked: pages.filter((p) => p.status === "POLICY_BLOCKED").length, knownSkipped, browserPages, rssDeltaMb: Math.max(0, Math.round((process.memoryUsage().rss - rss0) / 1_048_576)), effectiveRpm, effectiveConcurrency } });

  // 1. start addresses: egress policy, then robots.txt for their hosts (fail closed)
  const starts: string[] = [];
  for (const s of rules.discovery.startUrls) {
    const c = input.egress.check(s); if (!c.ok) { record({ url: s, kind: "LISTING", httpStatus: null, bodySha256: null, bytes: null, etag: null, lastModified: null, status: "POLICY_BLOCKED", reason: c.code, durationMs: 0 }); continue; }
    await robots.load(c.url.toString());
    if (!robots.allowed(c.url.toString())) { record({ url: c.url.toString(), kind: "LISTING", httpStatus: null, bodySha256: null, bytes: null, etag: null, lastModified: null, status: "ROBOTS_DISALLOWED", reason: robots.decisions().find((d) => d.origin === c.url.origin)?.reason ?? "ROBOTS", durationMs: 0 }); continue; }
    starts.push(c.url.toString());
  }
  const delay = robots.crawlDelaySecs();
  let effectiveRpm = Math.max(1, Math.min(rules.politeness.requestsPerMinute, delay ? Math.floor(60 / delay) : Infinity)), effectiveConcurrency = delay ? 1 : rules.politeness.maxConcurrency;
  if (starts.length === 0) { halt(pages.some((p) => p.status === "POLICY_BLOCKED") && !pages.some((p) => p.status === "ROBOTS_DISALLOWED") ? "POLICY_BLOCKED" : "ROBOTS_DISALLOWED", rules.discovery.startUrls[0] ?? null); return finish(); }

  /** A discovered article URL: allowed by the egress policy and robots, and not a page we already hold as evidence older than the recheck window (incremental crawling). */
  const articleQueue: Array<{ url: string; feedPublished: string | null; previous: KnownPage | null }> = [], queued = new Set<string>();
  const offer = async (raw: string, feedPublished: string | null): Promise<void> => {
    if (articleQueue.length >= maxArticles) return;
    const c = input.egress.check(raw); if (!c.ok) { record({ url: raw.slice(0, 2048), kind: "ARTICLE", httpStatus: null, bodySha256: null, bytes: null, etag: null, lastModified: null, status: "POLICY_BLOCKED", reason: c.code, durationMs: 0 }); return; }
    const u = c.url.toString(); if (queued.has(u)) return;
    if (pattern && !pattern.test(u)) return;
    await robots.load(u); if (!robots.allowed(u)) { record({ url: u, kind: "ARTICLE", httpStatus: null, bodySha256: null, bytes: null, etag: null, lastModified: null, status: "ROBOTS_DISALLOWED", reason: "ROBOTS", durationMs: 0 }); return; }
    const prev = input.known.get(urlKey(u)) ?? null;
    if (prev?.evidenceId && now().getTime() - Date.parse(prev.firstSeenAt) > rules.discovery.recheckHours * 3_600_000) { knownSkipped++; return; }
    queued.add(u); articleQueue.push({ url: u, feedPublished, previous: prev });
  };
  const spacingMs = Math.ceil(60_000 / effectiveRpm);
  const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

  // 2. FEED / SITEMAP discovery through the egress client (a handful of sequential requests at the source's pace)
  if (rules.discovery.mode === "FEED" || rules.discovery.mode === "SITEMAP") {
    for (const [i, s] of starts.entries()) {
      if (i > 0) await sleep(spacingMs);
      const t = Date.now(), kind: PageKind = rules.discovery.mode === "FEED" ? "FEED" : "SITEMAP";
      try {
        const r = await client.sendRequest({ url: s, headers: { accept: "application/rss+xml, application/atom+xml, application/xml, text/xml" }, responseType: "buffer" });
        const body = r.body as Buffer, base = { url: s, kind, httpStatus: r.statusCode, bodySha256: shaBuf(body), bytes: body.length, etag: hdr(r.headers, "etag"), lastModified: hdr(r.headers, "last-modified"), durationMs: Date.now() - t };
        if (STATUS_STOP[r.statusCode]) { record({ ...base, status: STATUS_STOP[r.statusCode] === "RATE_LIMITED" ? "RATE_LIMITED" : "ACCESS_DENIED", reason: `HTTP_${r.statusCode}` }); halt(STATUS_STOP[r.statusCode] as StopCode, s); break; }
        if (r.statusCode !== 200) { record({ ...base, status: "FETCH_FAILED", reason: `HTTP_${r.statusCode}` }); continue; }
        const text = body.toString("utf8");
        if (kind === "FEED") { const f = parseFeed(text); if (!f.ok) { record({ ...base, status: "EXTRACTION_FAILED", reason: f.error }); continue; } record({ ...base, status: "LINKS_FOUND", reason: null, linksFound: f.items.length }); linksTotal += f.items.length; for (const it of f.items) if (typeof it.url === "string") await offer(it.url.trim(), typeof it.publishedAt === "string" ? it.publishedAt : null); }
        else { const e = sitemapEntries(text); record({ ...base, status: e.length ? "LINKS_FOUND" : "EXTRACTION_FAILED", reason: e.length ? null : "SITEMAP_EMPTY", linksFound: e.length }); linksTotal += e.length; for (const x of e) await offer(x.loc, null); }
      } catch (err) { const code = err instanceof EgressRefused ? err.code : "NETWORK"; record({ url: s, kind, httpStatus: null, bodySha256: null, bytes: null, etag: null, lastModified: null, status: err instanceof EgressRefused && code !== "NETWORK" && code !== "TIMEOUT" ? "POLICY_BLOCKED" : "FETCH_FAILED", reason: code, durationMs: Date.now() - t }); if (code === "BYTE_BUDGET") { halt("BYTE_BUDGET", s); break; } }
    }
    if (!stop && pages.every((p) => p.kind !== discoveryKind(rules) || p.status !== "LINKS_FOUND")) halt("START_UNREACHABLE", starts[0] ?? null);
    if (stop) return finish();
  }

  // 3. the crawl itself (Crawlee): listing pages, then article pages, one handler for both fetch modes
  const conditional = (prev: KnownPage | null): Record<string, string> => (prev && rules.fetch.mode === "HTTP" /* a browser navigation has no cache to answer a 304 from */ ? { ...(prev.etag ? { "if-none-match": prev.etag } : {}), ...(prev.lastModified ? { "if-modified-since": prev.lastModified } : {}) } : {});
  const listingPrev = (u: string): KnownPage | null => input.known.get(urlKey(u)) ?? null;
  const initial = rules.discovery.mode === "LISTING" || rules.discovery.mode === "LISTING_ITEMS"
    ? starts.map((u) => ({ url: u, uniqueKey: u, label: "LISTING", headers: conditional(listingPrev(u)), userData: { started: 0 } }))
    : articleQueue.map((a) => ({ url: a.url, uniqueKey: a.url, label: "ARTICLE", headers: conditional(a.previous), userData: { feedPublished: a.feedPublished } }));
  const prevOf = (u: string): KnownPage | null => articleQueue.find((a) => a.url === u)?.previous ?? input.known.get(urlKey(u)) ?? null;

  /** Handles one fetched document (HTTP or browser). Returns the article requests to add (listing pages only). */
  const onDocument = async (req: Request, status: number, headers: Record<string, unknown>, body: Buffer, $: CheerioAPI | null, durationMs: number): Promise<Array<{ url: string; uniqueKey: string; label: string; headers: Record<string, string>; userData: Record<string, unknown> }>> => {
    const label = (req.label ?? "ARTICLE") as PageKind, url = req.loadedUrl ?? req.url, ct = hdr(headers, "content-type");
    const base = { url, kind: label, httpStatus: status, bodySha256: body.length ? shaBuf(body) : null, bytes: body.length, etag: hdr(headers, "etag"), lastModified: hdr(headers, "last-modified"), durationMs };
    if (status === 304) { record({ ...base, status: "NOT_MODIFIED", reason: null }); return []; }
    if (STATUS_STOP[status]) { record({ ...base, status: STATUS_STOP[status] === "RATE_LIMITED" ? "RATE_LIMITED" : "ACCESS_DENIED", reason: `HTTP_${status}` }); halt(STATUS_STOP[status] as StopCode, url); return []; }
    if (status < 200 || status >= 300) { record({ ...base, status: "FETCH_FAILED", reason: `HTTP_${status}` }); return []; }
    if (!isHtml(ct)) { record({ ...base, status: "NOT_HTML", reason: "CONTENT_TYPE" }); return []; }
    const doc = $ ?? load(body.toString("utf8"));
    const wall = challengeMarker(doc); if (wall) { record({ ...base, status: "BLOCKED_BY_SITE", reason: "CHALLENGE_PAGE" }); halt("BLOCKED_BY_SITE", url); return []; }
    if (label === "LISTING") {
      hint ??= feedHint(doc, url);
      if (rules.discovery.mode === "LISTING_ITEMS") {
        let n = 0;
        doc(rules.discovery.itemSelector as string).each((_i, el) => {
          if (n >= maxArticles) return false; n++;
          const ex = extractFrom(doc, doc(el), url, rules, now());
          const itemUrl = ex.fields.url?.value ?? null, c = itemUrl ? input.egress.check(itemUrl) : null;
          const itemKey = c?.ok ? c.url.toString() : `${url}#item-${n}`;
          const idx = record({ ...base, url: itemKey, kind: "ARTICLE", bodySha256: base.bodySha256, bytes: 0, status: ex.missing.length ? "EXTRACTION_FAILED" : "EXTRACTED", reason: ex.missing.length ? `MISSING_${ex.missing[0]?.toUpperCase()}` : (c && !c.ok ? `URL_${c.code}` : null), extraction: ex });
          const prev = c?.ok ? (input.known.get(urlKey(itemKey)) ?? null) : null;
          if (prev?.contentSha256 && prev.contentSha256 === ex.contentSha256) { (pages[idx] as PageRecord).status = "UNCHANGED"; return undefined; }
          items.push({ url: itemKey, pageIndex: idx, extraction: ex, previous: prev }); return undefined;
        });
        itemsTotal += n; record({ ...base, status: n ? "ITEMS_FOUND" : "EXTRACTION_FAILED", reason: n ? null : "NO_ITEMS", itemsFound: n }); return [];
      }
      const links = listingLinks(doc, url, rules.discovery.linkSelector ?? "a[href]", null, 2000); linksTotal += links.length;
      record({ ...base, status: links.length ? "LINKS_FOUND" : "EXTRACTION_FAILED", reason: links.length ? null : "NO_LINKS", linksFound: links.length });
      const before = articleQueue.length; for (const l of links) await offer(l, null);
      return articleQueue.slice(before).map((a) => ({ url: a.url, uniqueKey: a.url, label: "ARTICLE", headers: conditional(a.previous), userData: {} }));
    }
    const ex = extractFrom(doc, null, url, rules, now(), (req.userData as { feedPublished?: string | null }).feedPublished ?? null);
    const prev = prevOf(req.url);
    if (prev?.contentSha256 && prev.contentSha256 === ex.contentSha256) { record({ ...base, status: "UNCHANGED", reason: null, extraction: ex }); return []; }
    const idx = record({ ...base, status: ex.missing.length ? "EXTRACTION_FAILED" : "EXTRACTED", reason: ex.missing.length ? `MISSING_${ex.missing[0]?.toUpperCase()}` : null, extraction: ex });
    items.push({ url, pageIndex: idx, extraction: ex, previous: prev }); return [];
  };
  const onFailure = (req: Request, err: unknown): void => {
    const code: EgressCode | string = err instanceof EgressRefused ? err.code : /^(\d{3}) - /.exec(err instanceof Error ? err.message : "")?.[1] ? `HTTP_${/^(\d{3})/.exec((err as Error).message)?.[1]}` : "NETWORK";
    record({ url: req.url, kind: (req.label ?? "ARTICLE") as PageKind, httpStatus: null, bodySha256: null, bytes: null, etag: null, lastModified: null, status: err instanceof EgressRefused && !["NETWORK", "TIMEOUT"].includes(err.code) ? "POLICY_BLOCKED" : "FETCH_FAILED", reason: String(code).slice(0, 60), durationMs: 0 });
    if (code === "BYTE_BUDGET") halt("BYTE_BUDGET", req.url);
  };

  const config = new Configuration({ persistStorage: false, purgeOnStart: true, storageClient: new MemoryStorage({ persistStorage: false, writeMetadata: false }), logLevel: LogLevel.OFF, availableMemoryRatio: 0.25 });
  const common = {
    log: SILENT, // Crawlee's own logger would print URLs and stack traces; TWINS logs ids, counts and codes only (the job layer does that)
    maxRequestsPerMinute: effectiveRpm, maxConcurrency: effectiveConcurrency, minConcurrency: 1, maxRequestRetries: L.maxRequestRetries, maxRequestsPerCrawl: Math.min(L.maxPages, starts.length + maxArticles + 5),
    navigationTimeoutSecs: L.navigationTimeoutSecs, requestHandlerTimeoutSecs: 60, useSessionPool: true, persistCookiesPerSession: true, retryOnBlocked: false, respectRobotsTxtFile: false /* enforced above, through the egress client */,
    sessionPoolOptions: { maxPoolSize: 1, blockedStatusCodes: [] as number[] }, statusMessageLoggingInterval: 3600,
    // a policy refusal (or a stop) is never retried
    errorHandler: async ({ request }: { request: Request }, err: Error) => { if (err instanceof EgressRefused || stop) request.noRetry = true; },
    failedRequestHandler: async ({ request }: { request: Request }, err: Error) => { onFailure(request, err); },
  };
  let crawler: { run(reqs: unknown[]): Promise<unknown>; stop(reason?: string): void; addRequests(reqs: unknown[]): Promise<unknown> }, cleanup: (() => Promise<void>) | null = null;
  if (rules.fetch.mode === "HTTP") {
    crawler = new CheerioCrawler({
      ...common, httpClient: client as unknown as BaseHttpClient, ignoreSslErrors: false, additionalMimeTypes: ["application/octet-stream", "text/plain", "application/rss+xml", "application/atom+xml"],
      requestHandler: async (ctx) => {
        const t = Date.now(), res = ctx.response as unknown as { statusCode: number; headers: Record<string, unknown> }, body = Buffer.isBuffer(ctx.body) ? ctx.body : Buffer.from(String(ctx.body ?? ""));
        const add = await onDocument(ctx.request, res.statusCode, res.headers, body, isHtml(hdr(res.headers, "content-type")) && res.statusCode === 200 ? ctx.$ : null, Date.now() - t);
        if (stop) { crawler.stop("stopped"); return; }
        if (add.length) await ctx.addRequests(add);
      },
    }, config) as unknown as typeof crawler;
  } else {
    const b = await browserCrawler({ common, config, egress: input.egress, client, waitForSelector: rules.fetch.waitForSelector ?? null, options: input.browser ?? {}, onPage: () => { browserPages++; },
      onDocument: async (req, status, headers, html, ms) => onDocument(req, status, headers, Buffer.from(html, "utf8"), null, ms), stopped: () => stop !== null });
    if (!b.ok) { halt("BROWSER_ENGINE_UNAVAILABLE", starts[0] ?? null); return finish(); }
    crawler = b.crawler; cleanup = b.close;
  }
  const timer = setTimeout(() => { halt("TIMEOUT", null); crawler.stop("timeout"); }, L.jobTimeoutMs); timer.unref();
  try { await crawler.run(initial); } finally { clearTimeout(timer); if (cleanup) await cleanup().catch(() => undefined); }
  if (!stop && (rules.discovery.mode === "LISTING" || rules.discovery.mode === "LISTING_ITEMS") && !pages.some((p) => p.kind === "LISTING" && p.httpStatus !== null && p.status !== "FETCH_FAILED" && p.status !== "POLICY_BLOCKED")) {
    const listing = pages.filter((p) => p.kind === "LISTING");
    halt(listing.length > 0 && listing.every((p) => p.status === "POLICY_BLOCKED") ? "POLICY_BLOCKED" : "START_UNREACHABLE", starts[0] ?? null);
  }
  return finish();
}
const SILENT = new Log({ level: LogLevel.OFF });
const discoveryKind = (r: WebRules): PageKind => (r.discovery.mode === "FEED" ? "FEED" : "SITEMAP");
