import { describe, expect, it } from "vitest";
import { agentSourceIntelligence, candidateToAgentInputs, DEFAULT_AGENT_RULES, signalIntegrityAgent, SIGNAL_INTEGRITY_AGENT_ID, type ResearchCandidate } from "../../../packages/agents/src/index";
import { validIntelligence } from "../../support/intelligenceFixtures";
import { evalAgents } from "../../support/agentFixtures";

/**
 * E2E-01 (5 Dec 2026): the research inputs of a Telegram candidate now carry the stored message's revision state and the channel's source intelligence (research/telegramContext.ts reads them from the
 * database; the integration proof is tests/integration/e2e/pipelineAgents.test.ts). These tests pin the input shapes and that the UNCHANGED Signal Integrity rules read them: the agent's verdict
 * logic is not touched, and an unknown channel keeps its caution.
 */
const NOW = new Date("2031-01-06T04:32:00Z");
const cand = (o: Partial<ResearchCandidate> = {}): ResearchCandidate => ({
  id: "aaaaaaaa-1111-4111-8111-111111111111", source: "TELEGRAM", underlying: "NIFTY", exchange: "NSE", strike: 24500, optionType: "CE", expiry: "2031-01-30", side: "BUY", entryKind: "above",
  entryLow: 120, entryHigh: 120, stopLoss: 110, targets: [135, 150], dataSource: "LIVE", createdAt: new Date("2031-01-06T04:31:00Z"), ...o,
});
const clean = { messageLinked: true, signalTimestamp: "2031-01-06T04:30:00.000Z", revision: { known: true, otherVersions: 0, state: "current" as const, anyAmbiguous: false, levelsChanged: false } };
const intel = (over: Parameters<typeof validIntelligence>[0] = {}) => agentSourceIntelligence({ ...(validIntelligence(over) as never), asOf: "2031-01-06T04:30:00.000Z" });
const codes = async (inp: Record<string, unknown>) => {
  const r = (await evalAgents([signalIntegrityAgent(DEFAULT_AGENT_RULES)], inp, {}, [], NOW)).byId(SIGNAL_INTEGRITY_AGENT_ID);
  return { verdict: r.verdict, codes: r.findings.map((f) => f.code).sort() };
};

describe("the research input of a Telegram candidate", () => {
  it("without the stored context (as before the fix) the revision state is unknown and no intelligence is recorded: CAUTION", async () => {
    const inp = candidateToAgentInputs(cand()) as Record<string, unknown>;
    expect(inp["signal_context"]).toMatchObject({ messageLinked: true, revision: { known: false, state: "unknown" } });
    expect(inp["source_intelligence"]).toBeNull();
    expect(await codes(inp)).toEqual({ verdict: "CAUTION", codes: ["REVISION_STATE_UNKNOWN", "SOURCE_INTELLIGENCE_NOT_RECORDED"] });
  });
  it("with the message's revision state and a channel with a VALID measured track record, the unchanged rules find nothing to caution", async () => {
    const inp = candidateToAgentInputs(cand(), { signalContext: clean, sourceIntelligence: intel() }) as Record<string, unknown>;
    expect(inp["signal_context"]).toMatchObject({ subject: "options_claim", signalTimestamp: clean.signalTimestamp, revision: clean.revision, entryType: "above" });
    expect(inp["source_intelligence"]).toMatchObject({ status: "VALID", trust: { tier: "A" }, confidence: { tier: "HIGH" } });
    expect(await codes(inp)).toEqual({ verdict: "SUPPORTIVE", codes: [] });
  });
  it("a channel with no measured history keeps the honest 'unknown': UNAVAILABLE intelligence is still a CAUTION", async () => {
    const inp = candidateToAgentInputs(cand(), { signalContext: clean, sourceIntelligence: intel({ status: "UNAVAILABLE", trustTier: "UNKNOWN", confidenceTier: "UNKNOWN", reasonCode: "SOURCE_INTELLIGENCE_UNAVAILABLE" }) }) as Record<string, unknown>;
    expect(await codes(inp)).toEqual({ verdict: "CAUTION", codes: ["SOURCE_INTELLIGENCE_UNAVAILABLE"] });
  });
  it("a superseded version of the message now BLOCKS (it was invisible before), and edited levels are flagged", async () => {
    expect((await codes(candidateToAgentInputs(cand(), { signalContext: { ...clean, revision: { ...clean.revision, state: "superseded", otherVersions: 1 } }, sourceIntelligence: intel() }) as Record<string, unknown>)).verdict).toBe("BLOCKING");
    expect(await codes(candidateToAgentInputs(cand(), { signalContext: { ...clean, revision: { ...clean.revision, otherVersions: 1, levelsChanged: true } }, sourceIntelligence: intel() }) as Record<string, unknown>)).toEqual({ verdict: "CAUTION", codes: ["EDITED_LEVELS_CHANGED"] });
  });
  it("intelligence dated after the message is a point-in-time violation (ADVERSE)", async () => {
    const late = { ...intel(), asOf: "2031-01-06T04:31:00.000Z" };
    expect((await codes(candidateToAgentInputs(cand(), { signalContext: clean, sourceIntelligence: late }) as Record<string, unknown>)).codes).toContain("SOURCE_INTELLIGENCE_AFTER_SIGNAL");
  });
  it("an independent candidate is unchanged: not linked to a message, no intelligence", () => {
    expect((candidateToAgentInputs(cand({ source: "INDEPENDENT" })) as Record<string, unknown>)["signal_context"]).toMatchObject({ messageLinked: false, revision: { known: false } });
  });
});
