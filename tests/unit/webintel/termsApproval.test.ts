/**
 * Website terms approval, Phase 1 (21 Nov 2026): which website a terms request is for (`webSiteIdentity`, `termsSnapshot`, `termsMatch`), what a terms page address may be (`validTermsUrl`), and the
 * connection test saying WHICH check it stopped at (evidence `webCheck` / `webHttpStatus`), against the local fixture site (nothing is fetched from the internet).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fixtureEgress, newTermsSnapshot, sameWebSite, strictEgress, termsMatch, termsSnapshot, validTermsUrl, webSiteIdentity } from "@twins/webintel";
import { createWebCrawlerAdapter } from "../../../apps/api/src/integrations/adapters/webCrawler";
import { cleanEvidence } from "../../../apps/api/src/integrations/contract";
import { startFixtureSite, type FixtureSite } from "../../support/webFixtureSite";

const cfg = (start: unknown, domains: unknown = "www.moneycontrol.com") => ({ start_url: start, allowed_domains: domains, frequency_minutes: 30 });

describe("which website a terms request is for", () => {
  it("normalises the start page and the allowed domains, so the same site always compares equal; invalid settings name no website", () => {
    expect(webSiteIdentity(cfg("https://www.moneycontrol.com"))).toEqual({ startUrl: "https://www.moneycontrol.com/", allowedDomains: ["www.moneycontrol.com"] });
    expect(webSiteIdentity(cfg(" https://WWW.Moneycontrol.com/news/#top ", "www.moneycontrol.com, a.moneycontrol.com, www.moneycontrol.com"))).toEqual({ startUrl: "https://www.moneycontrol.com/news/", allowedDomains: ["a.moneycontrol.com", "www.moneycontrol.com"] });
    for (const bad of [cfg("http://www.moneycontrol.com/"), cfg("not a url"), cfg(42), cfg("https://www.moneycontrol.com/", "10.0.0.1"), cfg("https://www.moneycontrol.com/", "")]) expect(webSiteIdentity(bad)).toBeNull();
  });
  it("a terms page is a public https address of at most 500 characters; anything else is refused", () => {
    expect(validTermsUrl("https://www.moneycontrol.com/terms-of-use")).toBe("https://www.moneycontrol.com/terms-of-use");
    for (const bad of ["http://www.moneycontrol.com/terms", "https://user:pw@www.moneycontrol.com/terms", "https://10.0.0.1/terms", "https://localhost/terms", "https://www.moneycontrol.com/a b", ` https://www.moneycontrol.com/`, `https://www.moneycontrol.com/${"x".repeat(500)}`, 7, null, undefined])
      expect(validTermsUrl(bad), String(bad).slice(0, 40)).toBeNull();
  });
  it("an approval counts only for the website it was requested for: another start page or another allowlist does not match; a request without a snapshot never matches", () => {
    const site = webSiteIdentity(cfg("https://www.moneycontrol.com/")); if (!site) throw new Error("the fixture settings must name a website");
    const snap = newTermsSnapshot(site, "money control", "https://www.moneycontrol.com/terms");
    expect(termsSnapshot({ ...snap })).toEqual({ ...snap }); expect(termsSnapshot({})).toBeNull(); expect(termsSnapshot({ ...snap, allowedDomains: [] })).toBeNull(); expect(termsSnapshot(null)).toBeNull();
    expect(termsMatch({ ...snap }, cfg("https://www.moneycontrol.com"))).toBe(true); // the same site written without the trailing slash
    expect(termsMatch({ ...snap }, cfg("https://www.moneycontrol.com/markets/"))).toBe(false);
    expect(termsMatch({ ...snap }, cfg("https://www.moneycontrol.com/", "www.moneycontrol.com, *.moneycontrol.com"))).toBe(false);
    expect(termsMatch({}, cfg("https://www.moneycontrol.com/"))).toBe(false); // legacy request: no snapshot, never counts
    expect(newTermsSnapshot(site, "x".repeat(200), "https://a.example/t").connectionName).toHaveLength(80);
    expect(sameWebSite(cfg("https://www.moneycontrol.com"), cfg("https://www.moneycontrol.com/#x"))).toBe(true); expect(sameWebSite(cfg("https://www.moneycontrol.com/"), cfg("https://www.livemint.com/", "www.livemint.com"))).toBe(false);
  });
});

describe("the connection test says which check it stopped at", () => {
  let site: FixtureSite;
  beforeAll(async () => { site = await startFixtureSite(); });
  afterAll(async () => { await site.close(); });
  beforeEach(() => { site.robots = "User-agent: *\nDisallow: /private/\n"; });
  const ctx = (config: Record<string, string | number>) => ({ config, secret: {}, now: () => new Date(), signal: new AbortController().signal });
  const fixture = () => createWebCrawlerAdapter({ egressFor: (d) => fixtureEgress(site.hosts, { allowedDomains: d }) });
  const at = (path: string) => ({ start_url: site.url(path), allowed_domains: "news.fixture.test", frequency_minutes: 60 });

  it("reached; robots.txt disallows; robots.txt answered 403 (fail closed); the start page answered 403; every code survives the evidence filter", async () => {
    const reached = await fixture().test(ctx(at("/news/"))); expect(reached).toMatchObject({ ok: true, evidence: { webCheck: "REACHED" } });
    site.robots = "User-agent: *\nDisallow: /\n"; expect(await fixture().test(ctx(at("/news/")))).toMatchObject({ ok: false, errorCode: "PERMISSION_DENIED", evidence: { webCheck: "ROBOTS_DISALLOWED" } });
    site.robots = 403; const r403 = await fixture().test(ctx(at("/news/"))); expect(r403).toMatchObject({ ok: false, errorCode: "PERMISSION_DENIED", evidence: { webCheck: "ROBOTS_REFUSED", webHttpStatus: "403" } });
    site.robots = "User-agent: *\nDisallow: /private/\n"; const p403 = await fixture().test(ctx(at("/forbidden/"))); expect(p403).toMatchObject({ ok: false, errorCode: "PERMISSION_DENIED", evidence: { webCheck: "PAGE_REFUSED", webHttpStatus: "403" } });
    for (const r of [reached, r403, p403]) expect(cleanEvidence(r.evidence)).toEqual(r.evidence); // fixed codes listed in EVIDENCE_KEYS: nothing is dropped
  });
  it("bad settings, a start page off the allowlist and a private address are named without anything being sent", async () => {
    let calls = 0; const a = createWebCrawlerAdapter({ egressFor: (d) => strictEgress(d, { lookup: async () => { calls++; return [{ address: "10.0.0.5" }]; } }) });
    expect(await a.test(ctx({ start_url: "https://www.example.org/", allowed_domains: "not a domain", frequency_minutes: 60 }))).toMatchObject({ ok: false, errorCode: "PERMISSION_DENIED", evidence: { webCheck: "SETTINGS_INVALID" } });
    expect(await a.test(ctx({ start_url: "https://evil.example.com/", allowed_domains: "www.example.org", frequency_minutes: 60 }))).toMatchObject({ ok: false, errorCode: "PERMISSION_DENIED", evidence: { webCheck: "START_PAGE_NOT_ALLOWED" } }); expect(calls).toBe(0);
    expect(await a.test(ctx({ start_url: "https://www.example.org/", allowed_domains: "www.example.org", frequency_minutes: 60 }))).toMatchObject({ ok: false, errorCode: "PERMISSION_DENIED", evidence: { webCheck: "ADDRESS_REFUSED" } });
  });
});
