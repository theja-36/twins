import type { ProviderAdapter, ProviderManifest, TestContext, TestResult } from "../contract.js";
import { NEWS_SOURCES, sourceById } from "../../news/sourceCatalogue.js";
import { fetchFeed, type FeedFetchDeps, type FeedFetchResult } from "../../news/feedFetch.js";
import { normaliseCandidates } from "../../news/pipeline.js";

/** RSS/Atom news-feed provider (Stage 10.4). Needs no credential. A connection test fetches the feed under the same controlled egress used for collection and reports what it found. */
export const NEWS_FEED_MANIFEST: ProviderManifest = {
  id: "news-feed", version: "1", name: "RSS / Atom news feed", category: "NEWS", classification: "PUBLIC_DATA", hubSupport: "FULL", authMethod: "NONE", docUrl: null,
  summary: "Collects headlines, links and short excerpts from a public RSS or Atom feed. The licence of the feed is the publisher's: an administrator must approve every connection before it can be enabled.",
  fields: [
    { key: "source", label: "Source", type: "enum", required: true, secret: false, enumValues: NEWS_SOURCES.filter((x) => x.collector === "RSS_ATOM").map((x) => x.id), help: "Which catalogue source this connection belongs to. Known sources are restricted to their own host." },
    { key: "feed_url", label: "Feed URL (https)", type: "string", required: true, secret: false, pattern: "https://[^\\s]{4,290}", maxLength: 300, help: "A public RSS 2.0 or Atom feed. No credentials in the URL; redirects are refused." },
    { key: "frequency_minutes", label: "Collection frequency (minutes)", type: "number", required: true, secret: false, min: 15, max: 1440, help: "How often it may be collected. Each source has its own minimum." },
    { key: "keywords", label: "Relevance keywords (comma-separated)", type: "string", required: false, secret: false, maxLength: 200, help: "Optional. Only items mentioning one of these are kept. Topics, entities and instruments you care about." },
  ],
  capabilities: ["TEST_CONNECTION", "DISCONNECT", "POLLING"], dataProof: "COLLECTION",
  licensingNote: "Free to call; the publisher's terms govern use of the content. UNKNOWN until an administrator approves.",
};
export const feedHostsFor = (sourceId: unknown): readonly string[] | null => { const s = typeof sourceId === "string" ? sourceById(sourceId) : undefined; return s && s.integrationProviderId === "news-feed" ? s.allowedHosts : null; };

const httpClass = (status: number | null): string => status === null ? "NONE" : status === 304 ? "304" : status >= 200 && status < 300 ? "2XX" : status >= 300 && status < 400 ? "3XX" : [401, 403, 418, 429, 451].includes(status) ? String(status) : status >= 500 ? "5XX" : "OTHER_4XX";
/**
 * What a test learned from the feed, as bounded facts (never text): how the feed answered, the HTTP status class, where it redirects (host only, never followed), how many entries it lists, how
 * many would be ACCEPTED as evidence under the ledger's rules, and how many were refused for their publication time. `receivingData` is true only when at least one entry would be accepted:
 * an answer, even a 200 with a well-formed feed, is not trustworthy evidence by itself. Nothing is stored by a test.
 */
export function feedTestFacts(r: FeedFetchResult, hosts: readonly string[], now: Date): { receivingData: boolean | null; evidence: Record<string, string | number | boolean | null> } {
  const ev: Record<string, string | number | boolean | null> = { feedCheck: r.responseClass, feedHttp: httpClass(r.status) };
  if (!r.ok) {
    if (r.responseClass === "REDIRECTED") { if (r.redirectHost) ev["feedRedirectHost"] = r.redirectHost; ev["feedRedirectAllowed"] = r.redirectAllowed; }
    return { receivingData: null, evidence: ev };
  }
  const n = normaliseCandidates(r.items, { now, maxItems: 200, allowedHosts: hosts });
  const count = (reason: string) => n.rejected.filter((x) => x.reason === reason).length;
  Object.assign(ev, { feedItems: r.items.length, feedUsable: n.items.length, feedNoZone: count("TIMESTAMP_WITHOUT_ZONE"), feedNoTime: count("MISSING_TIMESTAMP"), feedBadTime: count("INVALID_TIMESTAMP") + count("FUTURE_TIMESTAMP") });
  return { receivingData: r.responseClass === "NOT_MODIFIED" ? null : n.items.length > 0, evidence: ev };
}

export function createNewsFeedAdapter(deps: FeedFetchDeps = {}): ProviderAdapter {
  return {
    manifest: NEWS_FEED_MANIFEST,
    async test(ctx: TestContext): Promise<TestResult> {
      const t0 = Date.now(), ms = () => Date.now() - t0, hosts = feedHostsFor(ctx.config["source"]), url = ctx.config["feed_url"];
      if (!hosts || typeof url !== "string") return { ok: false, errorCode: "PERMISSION_DENIED", latencyMs: ms(), authenticated: false, receivingData: null, evidence: { feedCheck: "ADDRESS_REFUSED", feedHttp: "NONE" } };
      const r = await fetchFeed(url, hosts, { ...deps, signal: ctx.signal });
      const facts = feedTestFacts(r, hosts, ctx.now());
      if (!r.ok) return { ok: false, errorCode: r.code, latencyMs: ms(), authenticated: false, receivingData: null, evidence: facts.evidence };
      // "authenticated" means only that access was established: this provider has no authentication (the hub says "not required")
      return { ok: true, errorCode: null, latencyMs: ms(), authenticated: true, receivingData: facts.receivingData, evidence: facts.evidence };
    },
  };
}
