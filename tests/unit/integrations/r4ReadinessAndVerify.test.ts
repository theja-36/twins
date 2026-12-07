/**
 * R4-A/J: the provider readiness registry cannot claim more than the records prove, and every hub provider is covered.
 * R4 Gate B: the verification runner makes NO external call unless one exact read-only check is authorised, and has no paid operation at all.
 */
import { describe, expect, it } from "vitest";
import { PROVIDER_READINESS, readinessView } from "../../../apps/api/src/integrations/readiness";
import { buildCatalogue } from "../../../apps/api/src/integrations/catalogue";
import { createKiteAdapter } from "../../../apps/api/src/integrations/adapters/kite";
import { createDhanAdapter } from "../../../apps/api/src/integrations/adapters/dhan";
import { createUpstoxAdapter } from "../../../apps/api/src/integrations/adapters/upstox";
import { createApifyAdapter } from "../../../apps/api/src/integrations/adapters/apify";
import { createNewsFeedAdapter } from "../../../apps/api/src/integrations/adapters/newsFeed";
import { createTelegramAdapter } from "../../../apps/api/src/integrations/adapters/telegramBot";
import { createFredAdapter } from "../../../apps/api/src/integrations/adapters/fred";
import { createAiAdapter } from "../../../apps/api/src/integrations/adapters/aiProviders";
import { CHECKS, PAID_CHECKS, runCli } from "../../../scripts/ops/provider-verify";
import { readFileSync } from "node:fs";
import { PRODUCTION_AGENT_IDS } from "../../../packages/agents/src/agents";
import { AGENTS } from "../../../apps/api/src/ai/agents";

const catalogue = buildCatalogue({}, [createKiteAdapter(), createDhanAdapter(), createApifyAdapter(), createNewsFeedAdapter(), createTelegramAdapter(), createFredAdapter(), createAiAdapter("openrouter"), createUpstoxAdapter()]);
const NOW = new Date("2026-11-16T05:00:00.000Z");

describe("provider readiness registry", () => {
  it("covers the R4 brief's providers (less OpenAI and Anthropic, retired by D49: OpenRouter is the only AI gateway) and every connectable hub provider", () => {
    expect(PROVIDER_READINESS.map((p) => p.id)).toEqual(["kite", "dhan", "upstox", "apify", "news-rss", "telegram", "fred", "openrouter", "notifications"]);
    const covered = new Set(PROVIDER_READINESS.flatMap((p) => p.hubProviderIds));
    for (const m of catalogue.manifests.filter((x) => x.hubSupport === "FULL")) expect(covered.has(m.id), m.id).toBe(true);
    for (const id of covered) expect(catalogue.manifests.some((m) => m.id === id), id).toBe(true);
  });
  it("claims no real verification: the strongest level is past evidence, labelled as past", () => {
    for (const p of PROVIDER_READINESS) {
      expect(["NONE", "OFFLINE_CONTRACT_TESTS", "HISTORICAL_EVIDENCE_ONLY"]).toContain(p.verification.level);
      expect(p.docs.checked).toBe("2026-11-15");
      expect(p.docs.url).toMatch(/^https:\/\//);
    }
    expect(PROVIDER_READINESS.find((p) => p.id === "kite")?.verification).toMatchObject({ level: "HISTORICAL_EVIDENCE_ONLY", note: expect.stringMatching(/not current verification/) });
  });
  it("paid operations are DISABLED capabilities, never part of a test", () => {
    for (const id of ["openrouter", "apify"]) {
      const p = PROVIDER_READINESS.find((x) => x.id === id);
      expect(p?.capabilities.find((c) => /completion|messages|run actor/i.test(c.name))?.state, id).toBe("DISABLED");
      expect(p?.connectionTest, id).toMatch(/^GET \/[a-z0-9/]+( only| \(|$)/); // a single read
      expect(p?.connectionTest, id).not.toMatch(/POST/);
    }
  });
  it("Dhan keeps its fail-closed freshness and Upstox marks its unverified index keys", () => {
    expect(PROVIDER_READINESS.find((p) => p.id === "dhan")?.capabilities.find((c) => c.name === "Quote freshness")?.state).toBe("DISABLED");
    expect(PROVIDER_READINESS.find((p) => p.id === "upstox")?.capabilities.find((c) => c.name === "Index instrument keys")?.state).toBe("UNKNOWN");
  });
  it("the view derives 'your' facts only from records: no connection = never proven", () => {
    const rows = readinessView(catalogue, [], [], NOW);
    for (const r of rows) expect(r.you).toMatchObject({ connections: 0, lastSuccessfulTestAt: null, lastDataAt: null, dataFreshness: "NEVER", lastCheckVerdict: null });
    expect(rows.find((r) => r.id === "notifications")?.you.hubSupport).toBe("NONE");
    const withFacts = readinessView(catalogue, [], [{ providerId: "kite", connections: 1, lastSuccessfulTestAt: "2026-11-16T04:50:00.000Z", lastDataAt: "2026-11-16T04:50:00.000Z", lastEvidence: { plan: "connect" }, lastCheckAt: null, lastCheckVerdict: null }], NOW);
    expect(withFacts.find((r) => r.id === "kite")?.you).toMatchObject({ dataFreshness: "RECENT", evidence: { plan: "connect" } });
    expect(readinessView(catalogue, [], [{ providerId: "kite", connections: 1, lastSuccessfulTestAt: null, lastDataAt: "2026-11-16T03:00:00.000Z", lastEvidence: null, lastCheckAt: null, lastCheckVerdict: null }], NOW).find((r) => r.id === "kite")?.you.dataFreshness).toBe("NOT_RECENT");
  });
});

const sink = () => { const out: string[] = [], err: string[] = []; return { out, err, d: { out: (l: string) => out.push(l), err: (l: string) => err.push(l) } }; };
describe("provider dependency map (full-platform audit, Section 2)", () => {
  const screens = new Set([...readFileSync(new URL("../../../frontend/src/nav/registry.ts", import.meta.url), "utf8").matchAll(/path: "([^"]+)"/g)].map((m) => m[1]));
  it("names only agents, AI agents and screens that exist in the code", () => {
    expect(screens.size).toBeGreaterThan(30);
    for (const p of PROVIDER_READINESS) {
      for (const a of p.dependents.agents) expect(PRODUCTION_AGENT_IDS as readonly string[], `${p.id}: ${a}`).toContain(a);
      for (const a of p.dependents.aiAgents) expect(Object.keys(AGENTS), `${p.id}: ${a}`).toContain(a);
      for (const s of p.dependents.screens) expect(screens.has(s), `${p.id}: ${s}`).toBe(true);
      expect(p.dependents.gate.length, p.id).toBeGreaterThan(10);
      expect(p.dependents.ifUnavailable.length, p.id).toBeGreaterThan(10);
      expect(new Set(p.dependents.agents).size, p.id).toBe(p.dependents.agents.length);
    }
  });
  it("matches the launcher's wiring: the six market-data agents read the Kite owner-feed files; AI depends only on OpenRouter for its calls", () => {
    const launcher = readFileSync(new URL("../../../tools/local-persistent/twins-local.sh", import.meta.url), "utf8");
    for (const v of ["TWINS_AGENT_OHLC_PROVIDER", "TWINS_AGENT_LAST_PRICE_PROVIDER", "TWINS_AGENT_INSTRUMENT_REFERENCE", "TWINS_AGENT_QUOTE_PROVIDER", "TWINS_AGENT_OPTION_QUOTE_PROVIDER", "TWINS_AGENT_OPTION_CHAIN_PROVIDER"]) expect(launcher).toMatch(new RegExp(`${v}="reload:\\$FEED_DIR/owner-feed\\.`));
    expect(PROVIDER_READINESS.find((p) => p.id === "kite")?.dependents.agents).toEqual(["instrument-verification-v1", "technical-structure-v1", "price-action-v1", "liquidity-v1", "options-risk-v1", "historical-pattern-v1"]);
    expect(PROVIDER_READINESS.find((p) => p.id === "openrouter")?.dependents.aiAgents).toEqual(Object.keys(AGENTS));
    // no deterministic research agent depends on the AI provider (risk, sizing and approval never do either)
    expect(PROVIDER_READINESS.find((p) => p.id === "openrouter")?.dependents.agents).toEqual([]);
    expect(PROVIDER_READINESS.find((p) => p.id === "openrouter")?.dependents.ifUnavailable).toMatch(/No deterministic stage depends on AI/);
  });
  it("the readiness view carries the dependency map unchanged", () => {
    const rows = readinessView(catalogue, [], [], NOW);
    for (const r of rows) expect(r.dependents).toEqual(PROVIDER_READINESS.find((p) => p.id === r.id)?.dependents);
  });
});

describe("provider-verify (Gate B runner)", () => {
  it("plan: lists every check with endpoint, cost, rate limit and licensing; shows credential NAMES only; makes no request", async () => {
    let called = 0; const s = sink();
    const code = await runCli(["plan"], { ...s.d, env: { TWINS_VERIFY_FRED_API_KEY: "abcdefghijklmnopqrstuvwxyz012345" }, fetch: (async () => { called++; return new Response("{}"); }) as never });
    expect(code).toBe(0); expect(called).toBe(0);
    const text = s.out.join("\n");
    for (const c of CHECKS) expect(text).toContain(c.id);
    expect(text).toContain("CREDENTIAL_BLOCKED (missing: TWINS_VERIFY_UPSTOX_ACCESS_TOKEN)");
    expect(text).not.toContain("abcdefghijklmnopqrstuvwxyz012345");
    expect(text).toContain("PAID_CALL_BLOCKED");
  });
  it("every check is read-only and none is a paid operation", () => {
    for (const c of CHECKS) { expect(c.readOnly).toBe(true); expect(PAID_CHECKS).not.toContain(c.id); expect(c.endpoint).not.toMatch(/\/runs|chat\/completions|\/messages|order/i); }
  });
  it("refuses without the exact authorisation, refuses paid operations, and reports CREDENTIAL_BLOCKED without calling out", async () => {
    let called = 0; const f = (async () => { called++; return new Response("{}"); }) as never;
    for (const [argv, want] of [[["run", "fred.observation"], 3], [["run", "fred.observation", "--authorise-read-only", "kite.observation"], 3], [["run", "openrouter.completion", "--authorise-read-only", "openrouter.completion"], 3], [["run", "openai.models", "--authorise-read-only", "openai.models"], 2], [["run", "apify.run", "--authorise-read-only", "apify.run"], 3], [["run", "nope"], 2]] as const) {
      const s = sink(); expect(await runCli(argv, { ...s.d, env: { TWINS_VERIFY_FRED_API_KEY: "abcdefghijklmnopqrstuvwxyz012345" }, fetch: f })).toBe(want);
    }
    const s = sink(); expect(await runCli(["run", "upstox.observation", "--authorise-read-only", "upstox.observation"], { ...s.d, env: {}, fetch: f })).toBe(3);
    expect(s.err.join(" ")).toContain("CREDENTIAL_BLOCKED");
    expect(called).toBe(0);
  });
  it("an authorised check runs ONE read, labels a real answer REAL_PROVIDER_RESPONSE, writes 0600 evidence without the credential and never overwrites", async () => {
    const key = "abcdefghijklmnopqrstuvwxyz012345", urls: string[] = [], files: Array<[string, string]> = [];
    const f = (async (u: string) => { urls.push(String(u)); return new Response(JSON.stringify({ observations: [{ date: "2026-11-13", value: "4.1", realtime_start: "2026-11-16", realtime_end: "2026-11-16" }], count: 1 }), { status: 200 }); }) as never;
    const s = sink();
    const code = await runCli(["run", "fred.observation", "--authorise-read-only", "fred.observation", "--out", "/tmp/never-written.json"], { ...s.d, env: { TWINS_VERIFY_FRED_API_KEY: key }, fetch: f, now: () => NOW, exists: () => false, writeFile: (p, d) => files.push([p, d]) });
    expect(code).toBe(0); expect(urls).toHaveLength(1);
    expect(files).toHaveLength(1);
    const rec = JSON.parse(files[0]?.[1] ?? "{}");
    expect(rec).toMatchObject({ check: "fred.observation", readOnly: true, kind: "REAL_PROVIDER_RESPONSE", outcome: { ok: true, authenticated: true, receivingData: true } });
    expect(files[0]?.[1]).not.toContain(key); expect(s.out.join("")).not.toContain(key);
    const s2 = sink(); expect(await runCli(["run", "fred.observation", "--authorise-read-only", "fred.observation", "--out", "/x"], { ...s2.d, env: { TWINS_VERIFY_FRED_API_KEY: key }, fetch: f, exists: () => true })).toBe(2);
  });
  it("a network failure is NOT labelled a provider response", async () => {
    const s = sink();
    const code = await runCli(["run", "apify.me", "--authorise-read-only", "apify.me"], { ...s.d, env: { TWINS_VERIFY_APIFY_TOKEN: "apify_api_synthetic_0123456789" }, fetch: (async () => { throw new TypeError("offline"); }) as never });
    expect(code).toBe(1);
    expect(JSON.parse(s.out.join(""))).toMatchObject({ kind: "NO_PROVIDER_RESPONSE" });
  });
  it("the runner source has no write verb and no paid endpoint", () => {
    const src = readFileSync("scripts/ops/provider-verify.ts", "utf8");
    expect(src).not.toMatch(/startRun|\.complete\(|method:\s*"POST"/);
  });
});
