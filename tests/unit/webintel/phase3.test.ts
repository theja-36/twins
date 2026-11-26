/**
 * Phase 3 (real-world financial data intelligence), pure parts: declared publication-time formats (never a guessed zone), the ledger → agents export (verification, reliability, NEUTRAL
 * sentiment, index symbols), its effect on the News / Sentiment agent (collected content cannot support, stop or — unless official and high-impact — even caution a trade), per-domain
 * serialisation in the worker, the owner's constituents file, and the Opportunity Engine's independence from news.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { declaredDatesProblem, DEFAULT_RULES, extractArticle, parseDeclared, strictEgress, validateRules } from "@twins/webintel";
import { buildLedgerNews, indexSymbols, newsSentimentAgent, NEWS_SENTIMENT_AGENT_ID, parseNewsFile, verificationOf, type LedgerRow } from "../../../packages/agents/src/index";
import { parseConstituentsCsv, BUILT_IN_REFERENCE } from "../../../packages/entities/src/index";
import { withDomainLocks, domainLocksHeld } from "../../../services/worker/src/webCrawl";
import { evalAgents, inputs, NOW } from "../../support/agentFixtures";
import { rulesWithNews } from "../../support/newsConstituentFixtures";

const PIB = { format: "D MMM YYYY h:mmA", utcOffset: "+05:30" };

describe("publication times written without an offset (declared in the approved rules)", () => {
  it("PIB's 'Posted On' line is read in India Standard Time only because the rules declare it; impossible dates and hours are refused", () => {
    expect(parseDeclared("Posted On: 21 NOV 2026 5:55PM by PIB Delhi", PIB)).toBe("2026-11-21T12:25:00.000Z");
    expect(parseDeclared("21 NOV 2026 12:05AM", PIB)).toBe("2026-11-20T18:35:00.000Z");
    expect(parseDeclared("21 NOV 2026 12:30PM", PIB)).toBe("2026-11-21T07:00:00.000Z");
    for (const t of ["31 APR 2026 5:55PM", "21 NOV 2026 13:55PM", "21 XYZ 2026 5:55PM", "Posted yesterday", ""]) expect(parseDeclared(t, PIB), t).toBeNull();
    expect(parseDeclared("2026-11-21 09:05:30", { format: "YYYY-MM-DD HH:mm:ss", utcOffset: "+00:00" })).toBe("2026-11-21T09:05:30.000Z");
  });
  it("a declaration needs a year, month and day, a 12-hour clock needs AM/PM, and only a fixed offset is accepted (no zone names, no daylight saving)", () => {
    expect(declaredDatesProblem(PIB)).toBeNull();
    expect(declaredDatesProblem({ format: "h:mmA", utcOffset: "+05:30" })).toMatch(/year, month and day/);
    expect(declaredDatesProblem({ format: "D MMM YYYY h:mm", utcOffset: "+05:30" })).toMatch(/format/);
    expect(declaredDatesProblem({ format: "D MMM YYYY", utcOffset: "Asia/Kolkata" })).toMatch(/fixed offset/);
    expect(declaredDatesProblem({ format: "D MMM YYYY", utcOffset: "+05:30", zone: "IST" })).toMatch(/only format and utcOffset/);
  });
  it("validated rules keep the declaration (it is part of the approved, hashed rule set); a bad one is refused with a reason", () => {
    const check = (u: string) => strictEgress(["pib.gov.in"], { lookup: async () => [{ address: "164.100.117.97" }] }).check(u);
    const base = { ...DEFAULT_RULES("https://pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=3"), discovery: { mode: "FEED", startUrls: ["https://pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=3"], maxArticlesPerRun: 10, recheckHours: 24 } };
    const ok = validateRules({ ...base, dates: PIB }, check, { browserAllowed: true }); expect(ok.ok && ok.rules.dates).toEqual(PIB);
    const bad = validateRules({ ...base, dates: { format: "whenever", utcOffset: "+05:30" } }, check, { browserAllowed: true });
    expect(bad.ok ? [] : bad.issues.map((i) => i.code)).toContain("BAD_DATES");
  });
  it("the extractor uses the declaration only when the ledger's own rule fails, and never without one", () => {
    const html = `<html><head><meta property="og:title" content="Finance Ministry releases GST collection figures for October"></head><body><div id="PrDateTime">Posted On: 21 NOV 2026 5:55PM by PIB Delhi</div></body></html>`;
    const rules = { ...DEFAULT_RULES("https://pib.gov.in/"), extract: { title: [{ from: "meta" as const, selector: "og:title" }], publishedAt: [{ from: "css" as const, selector: "#PrDateTime" }] } };
    const now = new Date("2026-11-21T13:00:00Z");
    expect(extractArticle(html, "https://pib.gov.in/PressReleaseIframePage.aspx?PRID=1", rules, now)).toMatchObject({ publishedAt: null, publishedProblem: "INVALID_TIMESTAMP" });
    expect(extractArticle(html, "https://pib.gov.in/PressReleaseIframePage.aspx?PRID=1", { ...rules, dates: PIB }, now)).toMatchObject({ publishedAt: "2026-11-21T12:25:00.000Z", publishedProblem: null });
    expect(extractArticle(html, "https://pib.gov.in/x", { ...rules, dates: PIB }, new Date("2026-11-21T12:00:00Z")).publishedProblem).toBe("INVALID_TIMESTAMP"); // in the future: refused
  });
});

const row = (o: Partial<LedgerRow> = {}): LedgerRow => ({ evidenceId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", sourceName: "web:pib.gov.in", url: "https://pib.gov.in/PressReleaseIframePage.aspx?PRID=2339604", headline: "RBI keeps the repo rate unchanged; Nifty 50 reacts", publishedAt: "2025-01-06T03:50:00.000Z", eventType: "interest_rate_decision", clusterHosts: ["pib.gov.in"], companies: [], ...o });

describe("the evidence ledger as the agents' news input (twins-news-v1)", () => {
  it("verification: an issuer / regulator / exchange domain is OFFICIAL, another source in the same event makes it CORROBORATED, anything else is UNVERIFIED", () => {
    expect(verificationOf(row())).toBe("OFFICIAL");
    expect(verificationOf(row({ url: "https://www.pib.gov.in/x" }))).toBe("OFFICIAL");
    expect(verificationOf(row({ url: "https://news.example.com/a", clusterHosts: ["news.example.com", "pib.gov.in"] }))).toBe("CORROBORATED");
    expect(verificationOf(row({ url: "https://news.example.com/a", clusterHosts: ["news.example.com"] }))).toBe("UNVERIFIED");
    expect(verificationOf(row({ url: "https://pib.gov.in.evil.example/a", clusterHosts: [] }))).toBe("UNVERIFIED"); // a look-alike host is not official
  });
  it("index underlyings are matched as whole words, longest alias first", () => {
    expect(indexSymbols("Bank Nifty and Nifty 50 rise; Sensex flat").map((x) => x.symbol).sort()).toEqual(["BANKNIFTY", "NIFTY", "SENSEX"]);
    expect(indexSymbols("Nifty Bank ends higher").map((x) => x.symbol)).toEqual(["BANKNIFTY"]);
    expect(indexSymbols("Unifty corp; sensexual")).toEqual([]);
  });
  it("every item is NEUTRAL with no score; reliability 0.9 / 0.6 / 0.3; unverified items are LOW impact, corroborated at most MEDIUM; the agents' own strict parser accepts the file", () => {
    const b = buildLedgerNews([row(), row({ evidenceId: "11111111-2222-4333-8444-555555555555", url: "https://news.example.com/a", sourceName: "web:news.example.com", clusterHosts: ["news.example.com", "pib.gov.in"] }),
      row({ evidenceId: "99999999-2222-4333-8444-555555555555", url: "https://blog.example.net/b", sourceName: "web:blog.example.net", clusterHosts: ["blog.example.net"], headline: "Reliance to acquire a stake", eventType: "merger_acquisition", companies: ["NSE:RELIANCE"] })], { asOf: NOW, windowHours: 24 });
    const items = b.document["items"] as Array<Record<string, unknown>>;
    expect(items.map((i) => [i["sentiment_label"], i["sentiment_score"] ?? null])).toEqual([["NEUTRAL", null], ["NEUTRAL", null], ["NEUTRAL", null]]);
    expect(items.map((i) => [i["impact"], i["source_reliability"]])).toEqual([["HIGH", 0.9], ["MEDIUM", 0.6], ["LOW", 0.3]]);
    expect(items[0]).toMatchObject({ symbols: ["NIFTY"], markets: ["NSE"], category: "interest_rate_decision", reference: "https://pib.gov.in/PressReleaseIframePage.aspx?PRID=2339604", source_label: "pib.gov.in official" });
    expect(items[2]).toMatchObject({ symbols: ["RELIANCE"], markets: ["NSE"], category: "merger_acquisition" });
    expect(b.counts).toMatchObject({ OFFICIAL: 1, CORROBORATED: 1, UNVERIFIED: 1, items: 3 });
    expect(parseNewsFile(b.document).asOf).toBe(NOW.toISOString());
  });
  it("in the News / Sentiment agent no collected item supports or blocks a trade; only an OFFICIAL high-impact item can add caution, and unverified items change nothing", async () => {
    const agent = async (rows: LedgerRow[]) => (await evalAgents([newsSentimentAgent(rulesWithNews(), parseNewsFile(buildLedgerNews(rows, { asOf: NOW, windowHours: 24 }).document), null)], inputs(), {}, [], NOW)).byId(NEWS_SENTIMENT_AGENT_ID);
    const unverified = await agent([row({ url: "https://rumours.example.com/x", sourceName: "web:rumours.example.com", clusterHosts: ["rumours.example.com"], headline: "ACME crashes, Nifty in freefall", eventType: "major_price_event" })]);
    expect(unverified.verdict).toBe("NEUTRAL");
    const official = await agent([row()]); expect(["CAUTION", "NEUTRAL"]).toContain(official.verdict); expect(official.verdict).not.toBe("SUPPORTIVE");
    for (const r of [unverified, official]) expect(["SUPPORTIVE", "ADVERSE", "BLOCKING"]).not.toContain(r.verdict);
  });
});

describe("crawl engine: one crawl per domain at a time in a worker", () => {
  it("jobs sharing a domain run one after the other; jobs on other domains run at the same time; the locks are released afterwards, also on failure", async () => {
    const log: string[] = []; const step = (k: string) => async () => { log.push(`${k}:start`); await new Promise((r) => setTimeout(r, 30)); log.push(`${k}:end`); };
    await Promise.all([withDomainLocks(["pib.gov.in"], step("a")), withDomainLocks(["*.pib.gov.in", "www.example.org"], step("b")), withDomainLocks(["sebi.gov.in"], step("c"))]);
    expect(log.indexOf("b:start")).toBeGreaterThan(log.indexOf("a:end")); // same domain (a wildcard counts as its base domain): serialised
    expect(log.indexOf("c:start")).toBeLessThan(log.indexOf("a:end")); // another domain: concurrent
    await expect(withDomainLocks(["pib.gov.in"], async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    expect(domainLocksHeld()).toBe(0);
  });
});

describe("reference data", () => {
  it("the owner's constituents file: header required, malformed or repeated rows refused (nothing guessed)", () => {
    expect(parseConstituentsCsv("symbol,name,sector,market\nRELIANCE,Reliance Industries Limited,Oil and Gas,NSE\nHDFCBANK,\"HDFC Bank Limited\",Banking,\n")).toEqual([
      { symbol: "RELIANCE", name: "Reliance Industries Limited", sector: "Oil and Gas", market: "NSE" }, { symbol: "HDFCBANK", name: "HDFC Bank Limited", sector: "Banking", market: "NSE" }]);
    expect(() => parseConstituentsCsv("ticker,company\nA,B\n")).toThrow(/header/);
    expect(() => parseConstituentsCsv("symbol,name\nRELIANCE,Reliance\nRELIANCE,Reliance again\n")).toThrow(/repeats/);
    expect(() => parseConstituentsCsv("symbol,name,market\nXYZ,Some Co,LSE\n")).toThrow(/malformed/);
  });
  it("built-in aliases are never a plain English word that would match by accident", () => {
    const risky = new Set(["it", "auto", "budget", "power", "metal", "bank", "market", "policy", "rate"]); // ("India" is the country entity itself: a real mention, and clustering ignores country entities)
    for (const e of BUILT_IN_REFERENCE) for (const a of [e.name, ...e.aliases]) expect(risky.has(a.toLowerCase()), a).toBe(false);
  });
});

describe("the Opportunity Engine stays independent of collected news", () => {
  it("no source file of packages/opportunity reads the evidence ledger, the entity layer or the ledger export", () => {
    const files: string[] = []; const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (p.endsWith(".ts")) files.push(p); } };
    walk("packages/opportunity/src");
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) expect(readFileSync(f, "utf8"), f).not.toMatch(/news_evidence|newsEvidence|@twins\/entities|ledgerNews|buildLedgerNews|twins-news-v1|newsSentiment/);
  });
});
