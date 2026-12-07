/**
 * Phase 3.1 (the gaps the Phase 3 post-deployment audit found), pure parts:
 *   R1  low-reliability volume or dating can never add caution, and can never push an official item out of the News / Sentiment agent's assessment;
 *   R4  the News agent can read the evidence-ledger file through a RE-READING source (`reload:`), and is UNAVAILABLE (never "no news") until the file exists;
 *   R7  per-domain serialisation ACROSS worker processes (a database advisory lock per domain, polled; DOMAIN_BUSY after the wait; always released);
 *       the worker's security monitor also watches the evidence-ledger and entity-registry guards (migration 0082);
 *   and the Opportunity Engine's worker wiring passes it price data only.
 */
import { mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { buildLedgerNews, DEFAULT_AGENT_RULES, newsSentimentAgent, NEWS_SENTIMENT_AGENT_ID, parseNewsFile, reloadingNewsProvider, resolveNewsConstituentProviders, validateAgentRules, type LedgerRow } from "../../../packages/agents/src/index";
import { EVIDENCE_GUARD_TRIGGERS } from "../../../packages/database/src/evidenceGuards";
import { DomainBusyError, domainLockKey, domainLocksHeld, withDomainLocks, type DomainLockClient, type DomainLockPool } from "../../../services/worker/src/webCrawl";
import { createSecurityMonitor } from "../../../services/worker/src/securityMonitor";
import { codesOf, evalAgents, inputs, NOW } from "../../support/agentFixtures";
import { rulesWithNews } from "../../support/newsConstituentFixtures";

const minutesAgo = (m: number): string => new Date(NOW.getTime() - m * 60_000).toISOString();
const id = (n: number): string => `${n.toString(16).padStart(8, "0")}-bbbb-4ccc-8ddd-eeeeeeeeeeee`;
const official = (n: number, o: Partial<LedgerRow> = {}): LedgerRow => ({ evidenceId: id(n), sourceName: "web:pib.gov.in", url: `https://pib.gov.in/PressReleaseIframePage.aspx?PRID=${n}`, headline: `RBI keeps the repo rate unchanged, release ${n}`, publishedAt: minutesAgo(15), eventType: "interest_rate_decision", clusterHosts: ["pib.gov.in"], companies: [], ...o });
const rumour = (n: number, o: Partial<LedgerRow> = {}): LedgerRow => ({ evidenceId: id(n), sourceName: "web:rumours.example.com", url: `https://rumours.example.com/story/${n}`, headline: `Market chatter number ${n}`, publishedAt: minutesAgo(5 + (n % 600)), eventType: null, clusterHosts: ["rumours.example.com"], companies: [], ...o });
/** `unfiltered`: a provider that ignores the query window (as the agent must assume any provider may), so the agent's own date checks are what decide */
const run = async (rows: LedgerRow[], rules = rulesWithNews(), unfiltered = false) => {
  const p = parseNewsFile(buildLedgerNews(rows, { asOf: NOW, windowHours: 24 }).document);
  const provider = unfiltered ? { name: p.name, asOf: p.asOf, items: (q: Parameters<typeof p.items>[0]) => p.items({ ...q, from: "2000-01-01T00:00:00.000Z", to: "2100-01-01T00:00:00.000Z" }) } : p;
  return (await evalAgents([newsSentimentAgent(rules, provider, null)], inputs(), {}, [], NOW)).byId(NEWS_SENTIMENT_AGENT_ID);
};

describe("R1: unverified volume or dating never adds caution", () => {
  it("600 unverified market-wide items: no caution at all (the overflow is reported for information only)", async () => {
    const r = await run(Array.from({ length: 600 }, (_, i) => rumour(i + 1)));
    expect(r.verdict).toBe("NEUTRAL");
    expect(codesOf(r)).toContain("LOW_RELIABILITY_NEWS_TRUNCATED"); expect(codesOf(r)).not.toContain("NEWS_TRUNCATED");
    expect(r.findings.every((f) => f.severity === "INFO")).toBe(true);
    expect(r.outputSnapshot["itemsConsidered"]).toBe(500);
  });
  it("an official high-impact item is never pushed out by unverified volume, and its caution is the only one", async () => {
    const r = await run([official(9999, { publishedAt: minutesAgo(115) }), ...Array.from({ length: 700 }, (_, i) => rumour(i + 1, { publishedAt: minutesAgo(1 + (i % 100)) }))]); // every rumour is NEWER than the official item
    expect(r.verdict).toBe("CAUTION");
    expect(r.findings.filter((f) => f.severity !== "INFO").map((f) => f.code)).toEqual(["HIGH_IMPACT_NEWS_DIRECTION_UNCLEAR"]);
    expect(codesOf(r)).toContain("LOW_RELIABILITY_NEWS_TRUNCATED");
  });
  it("reliable overflow still cautions: more official items than the limit is a real truncation", async () => {
    const r = await run(Array.from({ length: 501 }, (_, i) => official(i + 1, { eventType: null, publishedAt: minutesAgo(200 + i) })));
    expect(codesOf(r)).toContain("NEWS_TRUNCATED"); expect(r.verdict).toBe("CAUTION");
  });
  it("a future-dated item cautions only when it is reliable (tolerance 0, and a provider that ignores the query window)", async () => {
    const rules = rulesWithNews({ news: { futureToleranceMinutes: 0 } });
    const fut = (minutesAgo(-3));
    const low = await run([rumour(1, { publishedAt: fut })], rules, true);
    expect(low.verdict).toBe("NEUTRAL"); expect(codesOf(low)).toContain("LOW_RELIABILITY_NEWS_FUTURE_DATED"); expect(codesOf(low)).not.toContain("NEWS_FUTURE_DATED");
    const high = await run([official(1, { publishedAt: fut, eventType: null })], rules, true);
    expect(codesOf(high)).toContain("NEWS_FUTURE_DATED"); expect(high.verdict).toBe("CAUTION");
  });
});

describe("R4: the News agent reads the ledger file through a re-reading source", () => {
  const doc = (rows: LedgerRow[], asOf = NOW) => JSON.stringify(buildLedgerNews(rows, { asOf, windowHours: 24 }).document);
  it("no file yet: no snapshot time and the items call refuses, so the agent is UNAVAILABLE (never 'no news'); a written file is read; a replaced file is read again", async () => {
    const dir = mkdtempSync(join(tmpdir(), "twins-p31-")), path = join(dir, "news.json"), p = reloadingNewsProvider(path);
    expect(p.asOf).toBeNull(); await expect(p.items({ from: minutesAgo(60), to: minutesAgo(0), market: "NSE", symbols: ["ACME"] })).rejects.toThrow();
    const none = (await evalAgents([newsSentimentAgent(rulesWithNews(), p, null)], inputs(), {}, [], NOW)).byId(NEWS_SENTIMENT_AGENT_ID);
    expect(none.status).toBe("UNAVAILABLE"); expect(none.errorCode).toBe("NEWS_PROVIDER_UNAVAILABLE");
    writeFileSync(path, doc([rumour(1)], new Date(NOW.getTime() - 60_000)));
    expect(p.asOf).toBe(new Date(NOW.getTime() - 60_000).toISOString());
    expect(await p.items({ from: minutesAgo(1440), to: minutesAgo(-5), market: "NSE", symbols: ["ACME"] })).toHaveLength(1);
    writeFileSync(`${path}.tmp`, doc([rumour(1), rumour(2)])); renameSync(`${path}.tmp`, path); // replaced the way publishJson replaces it
    expect(p.asOf).toBe(NOW.toISOString()); expect(await p.items({ from: minutesAgo(1440), to: minutesAgo(-5), market: "NSE", symbols: ["ACME"] })).toHaveLength(2);
    writeFileSync(path, "{ not json"); expect(() => p.asOf).not.toThrow(); expect(p.asOf).toBeNull(); // a file that does not load is never served from the previous snapshot
    await expect(p.items({ from: minutesAgo(60), to: minutesAgo(0), market: "NSE", symbols: ["ACME"] })).rejects.toThrow();
  });
  it("`reload:` is accepted for the news source only (sentiment and the others stay file: or none)", () => {
    const withNews = (source: string, sentimentSource = "none") => ({ ...DEFAULT_AGENT_RULES, news: { ...DEFAULT_AGENT_RULES.news, source, sentimentSource } });
    expect(() => validateAgentRules(withNews("reload:/tmp/x/news.json"))).not.toThrow();
    expect(() => validateAgentRules(withNews("none", "reload:/tmp/x/s.json"))).toThrow();
    expect(resolveNewsConstituentProviders(withNews("reload:/nonexistent/news.json")).newsProvider?.asOf).toBeNull(); // no file needed at start-up
  });
});

/** A pool double that behaves like PostgreSQL session advisory locks shared by several "processes". */
function lockServer() {
  const held = new Map<string, number>(); let nextSession = 1; const log: string[] = [];
  const pool = (): DomainLockPool => ({
    connect: async (): Promise<DomainLockClient> => {
      const session = nextSession++, mine = new Set<string>();
      return {
        query: async (text, values) => {
          if (/pg_try_advisory_lock/.test(text)) { const k = String(values?.[0]); const owner = held.get(k); if (owner === undefined || owner === session) { held.set(k, session); mine.add(k); return { rows: [{ got: true }] }; } return { rows: [{ got: false }] }; }
          if (/pg_advisory_unlock_all/.test(text)) { for (const k of mine) if (held.get(k) === session) held.delete(k); mine.clear(); log.push(`unlock:${session}`); return { rows: [] }; }
          throw new Error(`unexpected query ${text}`);
        },
        release: () => { log.push(`release:${session}`); },
      };
    },
  });
  return { held, pool, log, holdAs: (k: string, session = 999) => held.set(domainLockKey(k), session) };
}

describe("R7: one crawl per website across worker processes", () => {
  it("another process holds the site: the job polls, then fails DOMAIN_BUSY when the wait is over; nothing is left locked and the connection is returned", async () => {
    const s = lockServer(); s.holdAs("pib.gov.in"); let waits = 0, ran = false;
    await expect(withDomainLocks(["*.pib.gov.in"], async () => { ran = true; }, () => { waits++; }, { pool: s.pool(), waitMs: 30, pollMs: 5 })).rejects.toBeInstanceOf(DomainBusyError);
    expect(ran).toBe(false); expect(waits).toBe(1); expect(s.log).toEqual(["unlock:1", "release:1"]); expect(domainLocksHeld()).toBe(0);
  });
  it("the other process finishes: the job takes every domain (sorted), runs, and releases them, also when the crawl throws", async () => {
    const s = lockServer(); s.holdAs("pib.gov.in"); let ran = false;
    const p = withDomainLocks(["www.pib.gov.in", "pib.gov.in"], async () => { ran = true; expect([...s.held.keys()].sort()).toEqual([domainLockKey("pib.gov.in"), domainLockKey("www.pib.gov.in")]); }, undefined, { pool: s.pool(), waitMs: 2_000, pollMs: 5 });
    setTimeout(() => s.held.delete(domainLockKey("pib.gov.in")), 25);
    await p; expect(ran).toBe(true); expect(s.held.size).toBe(0);
    await expect(withDomainLocks(["sebi.gov.in"], async () => { throw new Error("boom"); }, undefined, { pool: s.pool(), waitMs: 100 })).rejects.toThrow("boom");
    expect(s.held.size).toBe(0); expect(s.log.filter((l) => l.startsWith("release")).length).toBe(2); expect(domainLocksHeld()).toBe(0);
  });
});

describe("security monitor: the evidence guards (0082) are watched with the reviewed baseline", () => {
  const dialect = new PgDialect();
  const fakeDb = (guards: Array<{ guard: string; ok: boolean; detail: string }>) => {
    const writes: string[] = [];
    return { writes, db: { execute: async (q: unknown) => {
      const text = dialect.sqlToQuery(q as never).sql;
      if (text.includes("twins_security_integrity()")) return { rows: [{ check_name: "baseline_present", ok: true, detail: "73 governed objects" }] };
      if (text.includes("unnest(array[")) return { rows: guards };
      if (text.includes("from audit_events")) return { rows: [] };
      writes.push(text);
      return { rows: /^insert into ops_alerts/i.test(text) ? [{ id: "a1", rule_id: "security.integrity_failed", subject: "database", severity: "CRITICAL", state: "OPEN", first_seen_at: new Date(), last_seen_at: new Date(), occurrences: 1, summary: "", details: {}, delivery_state: "NOT_CONFIGURED", delivery_attempts: 0 }] : [] };
    } } };
  };
  const logger = () => { const lines: string[] = []; const l = { info: (m: string) => lines.push(m), warn: (m: string) => lines.push(m), error: (m: string) => lines.push(m), child: () => l }; return { l: l as never, lines }; };
  it("all eight guards present and ALWAYS: integrity ok; one missing or disabled: the CRITICAL alert is raised and names it", async () => {
    const good = EVIDENCE_GUARD_TRIGGERS.map((g) => ({ guard: g, ok: true, detail: "ALWAYS" }));
    const a = fakeDb(good), la = logger(); const t1 = await createSecurityMonitor({ db: a.db as never, logger: la.l })();
    expect(t1.ok).toBe(true); expect(a.writes.some((w) => /security\.integrity_failed/.test(w) && /insert/i.test(w))).toBe(false);
    const bad = good.map((g, i) => (i === 0 ? { ...g, ok: false, detail: "missing" } : i === 3 ? { ...g, ok: false, detail: "enabled=D" } : g));
    const b = fakeDb(bad), lb = logger(); const t2 = await createSecurityMonitor({ db: b.db as never, logger: lb.l })();
    expect(t2.ok).toBe(false); expect(t2.failures.map((f) => f.check)).toEqual([`evidence_guard:${EVIDENCE_GUARD_TRIGGERS[0]}`, `evidence_guard:${EVIDENCE_GUARD_TRIGGERS[3]}`]);
    expect(lb.lines).toContain("security.integrity_failed");
  });
});

describe("the Opportunity Engine's worker wiring", () => {
  it("passes it price data only (OHLC and last price): no news, sentiment, entity or ledger input reaches it", () => {
    const src = readFileSync("services/worker/src/index.ts", "utf8");
    const call = src.slice(src.indexOf("config: opportunityConfig"), src.indexOf("config: opportunityConfig") + 400);
    expect(call).toMatch(/ohlc: opportunityProviders\?\.ohlcProvider \?\? null, lastPrice: opportunityProviders\?\.lastPriceProvider \?\? null/);
    expect(call).not.toMatch(/news|sentiment|entit|ledger/i);
    expect([...new Set([...src.matchAll(/opportunityProviders\??\.(\w+)/g)].map((m) => m[1]))].sort()).toEqual(["lastPriceProvider", "ohlcProvider"]);
    // step 15: the strategy gate reads the same OHLC price snapshot for the canonical regime, and nothing else
    expect(src).toMatch(/const gateOhlc = opportunityProviders\?\.ohlcProvider \?\? agentProviders\?\.ohlcProvider \?\? null;/);
    expect(src).toMatch(/opportunityGate\(workerDb\.db, quantGateConfig, undefined, \{ bars: gateOhlc \? liveBarsFromCandles\(gateOhlc\) : null \}\)/);
  });
});
