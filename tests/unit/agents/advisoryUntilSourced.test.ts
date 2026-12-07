import { describe, expect, it } from "vitest";
import { advisoryUntilSourced, createProductionRegistry, DEFAULT_AGENT_RULES, loadAgentEngineConfig, requiredAgentsFor, runCandidateResearch, type ResearchCandidate, type ResearchPackageSink } from "../../../packages/agents/src/index";

/** Owner decision D18 ("advisory until sourced"). SYNTHETIC candidate; no provider is configured, so all five agents are unsourced here. */
const cfg = loadAgentEngineConfig({ TWINS_AGENT_ENGINE_ENABLED: "true" } as NodeJS.ProcessEnv);
const ON = { TWINS_AGENT_UNSOURCED_ADVISORY: "true" }, FIVE = ["historical-pattern-v1", "index-constituent-impact-v1", "macro-global-v1", "market-calendar-v1", "news-sentiment-v1"];

describe("only when the deployment opts in", () => {
  it("unset or false: the configuration is returned unchanged (the very same object)", () => {
    expect(advisoryUntilSourced(cfg, {}, {}).config).toBe(cfg); expect(advisoryUntilSourced(cfg, {}, { TWINS_AGENT_UNSOURCED_ADVISORY: "false" }).config).toBe(cfg);
    expect(() => advisoryUntilSourced(cfg, {}, { TWINS_AGENT_UNSOURCED_ADVISORY: "yes" })).toThrow();
  });
  it("on: exactly the five unsourced agents leave the required list and are waived; nothing else changes", () => {
    const r = advisoryUntilSourced(cfg, {}, ON);
    expect(r.advisory).toEqual(FIVE); expect(r.config.waivedAgents).toEqual(FIVE);
    expect(r.config.requiredAgents).toEqual(cfg.requiredAgents.filter((a) => !FIVE.includes(a)));
    expect(r.config.requiredAgents).toEqual(expect.arrayContaining(["instrument-verification-v1", "liquidity-v1", "technical-structure-v1", "price-action-v1", "options-risk-v1", "independent-challenger-v1", "signal-integrity-v1"]));
    const { requiredAgents: _a, waivedAgents: _b, ...rest } = r.config, { requiredAgents: _c, ...orig } = cfg; void _a; void _b; void _c; expect(rest).toEqual(orig);
  });
  it("an agent whose source IS configured stays required", () => {
    const r = advisoryUntilSourced(cfg, { macroProvider: {}, historicalPatternProvider: {} }, ON);
    expect(r.advisory).toEqual(["index-constituent-impact-v1", "market-calendar-v1", "news-sentiment-v1"]);
    expect(r.config.requiredAgents).toEqual(expect.arrayContaining(["macro-global-v1", "historical-pattern-v1"]));
  });
  it("a scanner candidate's own waiver (D17b) adds to it", () => {
    const r = requiredAgentsFor({ source: "INDEPENDENT" }, advisoryUntilSourced(cfg, {}, ON).config);
    expect(r.waivedAgents).toEqual([...FIVE, "signal-integrity-v1"]);
  });
});

describe("end to end through the research runner", () => {
  const cand = (o: Partial<ResearchCandidate> = {}): ResearchCandidate => ({ id: "cccccccc-3333-4333-8333-333333333333", source: "INDEPENDENT", underlying: "NIFTY", exchange: "NSE", strike: null, optionType: null, expiry: null, side: "BUY", entryKind: "above", entryLow: 100, entryHigh: 100, stopLoss: 98, targets: [104], dataSource: "FIXTURE", createdAt: new Date("2031-01-06T04:59:00Z"), ...o });
  const sink: ResearchPackageSink = { save: async (_c, build) => { build(1); return { id: "p", version: 1 }; } };
  const go = async (env: Record<string, string>) => { const c = advisoryUntilSourced(cfg, {}, env).config, r = await runCandidateResearch(cand(), { registry: createProductionRegistry({ rules: DEFAULT_AGENT_RULES }), config: c, sink, deps: { now: () => new Date("2031-01-06T05:00:00Z"), sleep: async () => {} }, refuse: async () => {} }); if (!("research" in r)) throw new Error("skipped"); return r.research; };
  it("the five no longer appear as missing required agents, but still run and are recorded; agents with no data still block", async () => {
    const off = await go({}), on = await go(ON);
    for (const a of FIVE) { expect(off.missingRequired).toContain(a); expect(on.missingRequired).not.toContain(a); expect(on.reports.map((r) => r.agentId)).toContain(a); }
    expect(on.missingRequired).toEqual(expect.arrayContaining(["technical-structure-v1", "liquidity-v1"])); // no price or quote source here: still missing, still required
    expect(on.assessment).toBe("RESEARCH_INCOMPLETE");
  });
});
