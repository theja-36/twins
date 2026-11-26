/**
 * D32 learning -> independent opportunity, end to end and offline: a model learned from replayed (SYNTHETIC) signal outcomes is turned into the research agents' snapshot files, read back by the
 * agents' own strict parsers, and used by the historical-pattern agent to assess an INDEPENDENTLY found candidate (no Telegram input). Proves the candidate's research cites the model and the setup,
 * that only TRAINING statistics reach the agent (no validation/test leakage), and that a candidate with a different setup gets no historical support.
 */
import { describe, expect, it } from "vitest";
import { deriveFeatures } from "@twins/historical";
import { HISTORICAL_PATTERN_AGENT_ID, historicalPatternAgent, parseOutcomesFile, parsePatternsFile } from "../../../packages/agents/src/index";
import { buildKnowledge, toSnapshotFiles, type KnowledgeSample } from "../../../packages/quant/src/index";
import { evalAgents, inputs, NOW } from "../../support/agentFixtures";
import { rulesWithHistory, trendingBars } from "../../support/agentHistoryFixtures";
import { ohlc } from "../../support/ohlcFixtures";

const WEEK = 7 * 86_400_000, FIRST = NOW.getTime() - 110 * WEEK; // Mondays at the same minute as NOW, 110 weeks back: every sample shares the candidate's weekday and time of day
const RECORD = { market: "NSE", instrumentType: "equity" as const, underlying: "ACME", optionType: null, side: "BUY" as const, entry: { type: "above", price: 100 }, stopLoss: 98, targets: [104], expiryDate: null };
function sample(i: number, win: boolean): KnowledgeSample {
  const at = new Date(FIRST + i * WEEK).toISOString(), exit = new Date(FIRST + i * WEEK + 3_600_000).toISOString();
  return { signalId: `s${String(i).padStart(4, "0")}`, channel: "Desk A", at, outcome: win ? "TARGET_1_HIT" : "STOPLOSS_HIT", reason: null, netPnl: win ? 40 : -20, record: RECORD,
    evidence: { regime: "STRONG_UPTREND", quantity: 10, initialStop: "98", entry: { fillPrice: "100" }, legs: [{ at: exit }], excursion: { mfeR: win ? 2.2 : 0.4, maeR: win ? 0.3 : 1 } } };
}
const features = (side: "BUY" | "SELL" = "BUY") => deriveFeatures({ ...RECORD, side, entry: { type: "above", price: 100 }, timestamp: new Date(NOW) });

async function published(ss: KnowledgeSample[]) {
  const m = await buildKnowledge(ss), files = toSnapshotFiles(m, "knowledge-abcdef12", new Date(NOW.getTime() - 86_400_000));
  return { m, files, patterns: parsePatternsFile(JSON.parse(JSON.stringify(files.patterns))), outcomes: parseOutcomesFile(JSON.parse(JSON.stringify(files.outcomes))) };
}
const assess = async (p: Awaited<ReturnType<typeof published>>, side: "BUY" | "SELL" = "BUY") =>
  (await evalAgents([historicalPatternAgent(rulesWithHistory(), p.patterns, p.outcomes, ohlc(trendingBars(), { symbol: "ACME" }), null)], inputs({ sf: features(side) as unknown as Record<string, unknown> }), {}, [], NOW)).byId(HISTORICAL_PATTERN_AGENT_ID);

describe("published knowledge reaches an independent candidate's research", () => {
  it("a setup that held out of sample is cited by name and key, with its TRAINING statistics only", async () => {
    const p = await published(Array.from({ length: 100 }, (_, i) => sample(i, i % 3 !== 0)));
    const r = await assess(p);
    expect(r).toMatchObject({ status: "COMPLETED", verdict: "SUPPORTIVE" });
    expect(r.outputSnapshot).toMatchObject({ patternProvider: "file:knowledge-abcdef12", evidenceStatus: "SUFFICIENT", patternLevel: 4 });
    expect(r.evidence.some((e) => e.kind === "historical_pattern" && String(e.ref).startsWith("historical_pattern:file:knowledge-abcdef12#L4_"))).toBe(true);
    const key = String(r.outputSnapshot["patternKey"]), pat = (p.files.patterns["patterns"] as Record<string, { sample_size: number; last_observed: string }>)[key]!;
    expect(pat.sample_size).toBe(p.m.split.counts.TRAIN); // validation and test outcomes never reach the agent
    expect(Date.parse(pat.last_observed)).toBeLessThanOrEqual(Date.parse(p.m.split.trainEnd as string));
  });
  it("a setup that failed out of sample is never support; a different setup finds no history at all", async () => {
    const flip = await published(Array.from({ length: 100 }, (_, i) => sample(i, i < 60 ? i % 3 !== 0 : i % 4 === 0)));
    expect((await assess(flip)).verdict).not.toBe("SUPPORTIVE"); // LOW_QUALITY_EVIDENCE in the file: CAUTION at best
    const good = await published(Array.from({ length: 100 }, (_, i) => sample(i, i % 3 !== 0)));
    const sell = await assess(good, "SELL"); expect(sell.verdict).not.toBe("SUPPORTIVE"); expect(sell.status).not.toBe("COMPLETED");
  });
});
