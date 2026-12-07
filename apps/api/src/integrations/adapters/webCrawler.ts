import { EgressHttpClient, EgressRefused, parseAllowlist, RobotsGate, strictEgress, type EgressPolicy } from "@twins/webintel";
import type { ProviderAdapter, ProviderManifest, TestContext, TestResult } from "../contract.js";

/**
 * Self-hosted website source (Web Intelligence, 20 Nov 2026): TWINS's own Crawlee crawler, no third-party service and no credential. The connection holds the start address, the DOMAIN ALLOWLIST (the only hosts
 * the crawler may ever contact for this source) and the crawl frequency; what to extract lives in versioned extraction rules managed under Integration Hub → Advanced → Web intelligence. Enabling it needs an
 * administrator's licence (website terms) approval AND an approved rule version. The connection test reads robots.txt and the start page once, through the same egress policy as every crawl, and (Phase 2.1)
 * only after the website's terms are approved with the reviewed text on record: before that the service refuses the test without contacting the site (index.ts testGuard).
 */
export const WEB_CRAWLER_MANIFEST: ProviderManifest = {
  id: "web-crawler", version: "1", name: "Website (self-hosted crawler)", category: "NEWS", classification: "OPEN_SOURCE", hubSupport: "FULL", authMethod: "NONE", docUrl: "https://crawlee.dev/",
  summary: "Collects headlines, links and short excerpts from public web pages with TWINS's own crawler (Crawlee). Only the domains you list are contacted; robots.txt is always respected; nothing behind a login or a CAPTCHA is ever fetched.",
  fields: [
    { key: "start_url", label: "Start page (https)", type: "string", required: true, secret: false, pattern: "https://[^\\s]{4,290}", maxLength: 300, help: "The listing page (or feed / sitemap) the crawl starts from. Must be on one of the allowed domains." },
    { key: "allowed_domains", label: "Allowed domains (comma-separated)", type: "string", required: true, secret: false, pattern: "[a-z0-9*., -]{4,300}", maxLength: 300, help: "The only hosts the crawler may contact, e.g. www.example.com. Use *.example.com for subdomains (not allowed with browser rendering). Up to 10." },
    { key: "frequency_minutes", label: "Crawl frequency (minutes)", type: "number", required: true, secret: false, min: 30, max: 1440, help: "How often a scheduled crawl may run. At least 30 minutes." },
    { key: "keywords", label: "Relevance keywords (comma-separated)", type: "string", required: false, secret: false, maxLength: 200, help: "Optional. Only items mentioning one of these become evidence." },
  ],
  capabilities: ["TEST_CONNECTION", "DISCONNECT", "POLLING"], dataProof: "COLLECTION",
  licensingNote: "Free (self-hosted). The website's own terms govern use of its content: UNKNOWN until an administrator approves them for this connection.",
};

/** Which check a website connection test stopped at (fixed codes; the values are listed in contract.ts EVIDENCE_KEYS). */
export type WebCheck = "TERMS_NOT_APPROVED" | "TERMS_OUTDATED" | "TERMS_EVIDENCE_MISSING" | "REACHED" | "SETTINGS_INVALID" | "START_PAGE_NOT_ALLOWED" | "ROBOTS_DISALLOWED" | "ROBOTS_REFUSED" | "ROBOTS_UNREACHABLE" | "ROBOTS_TOO_LARGE" | "PAGE_REFUSED" | "PAGE_RATE_LIMITED" | "PAGE_SERVER_ERROR" | "PAGE_BAD_RESPONSE" | "ADDRESS_REFUSED" | "RESPONSE_TOO_LARGE" | "EGRESS_REFUSED" | "TIMEOUT" | "NETWORK";
const httpBucket = (s: number): string => (s === 401 || s === 403 || s === 429 || s === 451 ? String(s) : s >= 500 ? "5XX" : s >= 400 ? "OTHER_4XX" : "OTHER");

export function createWebCrawlerAdapter(deps: { egressFor?: (domains: readonly string[]) => EgressPolicy } = {}): ProviderAdapter {
  return {
    manifest: WEB_CRAWLER_MANIFEST,
    async test(ctx: TestContext): Promise<TestResult> {
      // every failure says WHICH check failed (evidence `webCheck`, and `webHttpStatus` when the site answered with a refusal), so "permission denied" is never the whole story
      const t0 = Date.now(), ms = () => Date.now() - t0;
      const fail = (errorCode: TestResult["errorCode"], webCheck: WebCheck, status?: number | null): TestResult => ({ ok: false, errorCode, latencyMs: ms(), authenticated: false, receivingData: null, evidence: { webCheck, ...(status ? { webHttpStatus: httpBucket(status) } : {}) } });
      const domains = parseAllowlist(ctx.config["allowed_domains"]), start = ctx.config["start_url"];
      if (!domains || typeof start !== "string") return fail("PERMISSION_DENIED", "SETTINGS_INVALID");
      const egress = (deps.egressFor ?? ((d) => strictEgress(d)))(domains), c = egress.check(start); if (!c.ok) return fail("PERMISSION_DENIED", "START_PAGE_NOT_ALLOWED");
      const client = new EgressHttpClient(egress), robots = new RobotsGate(client);
      const rd = await robots.load(c.url.toString());
      if (!robots.allowed(c.url.toString())) {
        if (rd.status === "PARSED") return fail("PERMISSION_DENIED", "ROBOTS_DISALLOWED"); // the site's robots.txt disallows the start page
        if (rd.reason === "ROBOTS_TOO_LARGE") return fail("PERMISSION_DENIED", "ROBOTS_TOO_LARGE");
        if (rd.httpStatus !== null) return fail("PERMISSION_DENIED", "ROBOTS_REFUSED", rd.httpStatus); // robots.txt answered with an error: treated as "do not crawl" (fail closed)
        if (rd.reason === "ROBOTS_PRIVATE_ADDRESS" || rd.reason === "ROBOTS_UNRESOLVABLE") return fail("PERMISSION_DENIED", "ADDRESS_REFUSED"); // the name does not lead to a public address: nothing was sent
        if (rd.reason === "ROBOTS_TIMEOUT") return fail("TIMEOUT", "TIMEOUT");
        return fail("PERMISSION_DENIED", "ROBOTS_UNREACHABLE"); // robots.txt could not be read at all
      }
      try {
        const r = await client.sendRequest({ url: c.url.toString(), signal: ctx.signal });
        if (r.statusCode === 401 || r.statusCode === 403 || r.statusCode === 451) return fail("PERMISSION_DENIED", "PAGE_REFUSED", r.statusCode);
        if (r.statusCode === 429) return fail("RATE_LIMITED", "PAGE_RATE_LIMITED", r.statusCode);
        if (r.statusCode >= 500) return fail("SERVER_ERROR", "PAGE_SERVER_ERROR", r.statusCode);
        if (r.statusCode < 200 || r.statusCode >= 300) return fail("BAD_RESPONSE", "PAGE_BAD_RESPONSE", r.statusCode);
        // "authenticated" means only that access was established (no login exists); whether data flows is measured by crawls, not by this test
        return { ok: true, errorCode: null, latencyMs: ms(), authenticated: true, receivingData: null, evidence: { webCheck: "REACHED" } };
      } catch (e) {
        if (!(e instanceof EgressRefused)) return fail("NETWORK", "NETWORK");
        if (e.code === "TIMEOUT") return fail("TIMEOUT", "TIMEOUT");
        if (e.code === "NETWORK") return fail("NETWORK", "NETWORK");
        if (e.code === "PRIVATE_ADDRESS" || e.code === "UNRESOLVABLE") return fail("PERMISSION_DENIED", "ADDRESS_REFUSED");
        if (e.code === "RESPONSE_TOO_LARGE") return fail("PERMISSION_DENIED", "RESPONSE_TOO_LARGE");
        return fail("PERMISSION_DENIED", "EGRESS_REFUSED");
      }
    },
  };
}
