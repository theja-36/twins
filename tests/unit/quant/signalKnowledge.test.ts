/** Historical signal knowledge (pure): chronological split with purging, out-of-sample confirmation, fingerprints, channel profiles, and snapshot files the research agent's own strict parsers accept. SYNTHETIC samples. */
import { describe, expect, it } from "vitest";
import { buildKnowledge, fingerprint, netR, stats, toSnapshotFiles, type KnowledgeSample } from "../../../packages/quant/src/index";
import { parseOutcomesFile, parsePatternsFile } from "../../../packages/agents/src/index";

const T0 = Date.UTC(2028, 0, 3, 4, 0);
/** A BUY breakout on ACME at 100 with a 98 stop, entered at 100, quantity 10; `win` decides a +4 or -2 net result (+2R / -1R). Each sample one day after the previous; closed the same hour. */
function sample(i: number, win: boolean | null, o: Partial<KnowledgeSample> = {}, regime = "STRONG_UPTREND"): KnowledgeSample {
  const at = new Date(T0 + i * 86_400_000).toISOString(), exit = new Date(T0 + i * 86_400_000 + 3_600_000).toISOString();
  return { signalId: `s${String(i).padStart(4, "0")}`, channel: "Desk A", at, outcome: win === null ? "UNVERIFIABLE" : win ? "TARGET_1_HIT" : "STOPLOSS_HIT", reason: win === null ? "NO_MARKET_DATA" : null, netPnl: win === null ? null : win ? 40 : -20,
    record: { market: "NSE", instrumentType: "equity", underlying: "ACME", optionType: null, side: "BUY", entry: { type: "above", price: 100 }, stopLoss: 98, targets: [104], expiryDate: null },
    evidence: win === null ? { regime: null } : { regime, quantity: 10, initialStop: "98", entry: { fillPrice: "100" }, legs: [{ at: exit }], excursion: { mfeR: win ? 2.2 : 0.4, maeR: win ? 0.3 : 1 } }, ...o };
}
describe("historical signal knowledge", () => {
  it("net R uses the money at risk; unverifiable signals are counted, never wins or losses", () => {
    expect(netR(sample(0, true))).toBe(2); expect(netR(sample(0, false))).toBe(-1); expect(netR(sample(0, null))).toBeNull();
    const st = stats([sample(0, true), sample(1, false), sample(2, null)]); expect(st).toMatchObject({ evaluable: 3, entered: 2, wins: 1, losses: 1, unverifiable: 1, meanR: 0.5, meanMfeR: 1.3 });
  });
  it("splits chronologically 60/20/20 and confirms a pattern only when out-of-sample agrees", async () => {
    const ss = Array.from({ length: 100 }, (_, i) => sample(i, i % 3 !== 0)); // two wins in three, throughout
    const m = await buildKnowledge(ss); expect(m.split.counts).toEqual({ TRAIN: 60, VALIDATION: 20, TEST: 20 }); expect(m.split.purged).toBe(0);
    const l1 = m.patterns.find((p) => p.level === 1)!; expect(l1).toMatchObject({ status: "SUFFICIENT" }); expect(l1.train.entered).toBe(60);
    expect(m.datasetSha256).toMatch(/^[0-9a-f]{64}$/); expect((await buildKnowledge([...ss].reverse())).datasetSha256).toBe(m.datasetSha256); // order does not change the dataset
  });
  it("a pattern that works in training but fails out of sample is LOW_QUALITY, and one without enough out-of-sample trades is INSUFFICIENT", async () => {
    const flip = Array.from({ length: 100 }, (_, i) => sample(i, i < 60 ? i % 3 !== 0 : i % 4 === 0)); // wins two in three, then one in four
    expect((await buildKnowledge(flip)).patterns.find((p) => p.level === 1)).toMatchObject({ status: "LOW_QUALITY_EVIDENCE", why: expect.stringContaining("contradicts") });
    const short = Array.from({ length: 40 }, (_, i) => sample(i, i % 3 !== 0)); // 24 train trades: below the minimum of 30
    expect((await buildKnowledge(short)).patterns.find((p) => p.level === 1)).toMatchObject({ status: "INSUFFICIENT_EVIDENCE" });
    expect((await buildKnowledge(short, { minSample: 10, minOos: 20 })).patterns.find((p) => p.level === 1)).toMatchObject({ status: "INSUFFICIENT_EVIDENCE", why: expect.stringContaining("out-of-sample") }); // 8 + 8 = 16 out of sample: below 20
  });
  it("purges a trade still open when the next segment began (its result was not knowable at the boundary)", async () => {
    const ss = Array.from({ length: 10 }, (_, i) => sample(i, true)); ss[5] = { ...ss[5]!, evidence: { ...ss[5]!.evidence, legs: [{ at: new Date(T0 + 30 * 86_400_000).toISOString() }] } }; // closes long after
    const m = await buildKnowledge(ss); expect(m.split.purged).toBe(1); expect(m.split.counts.TRAIN).toBe(5);
  });
  it("fingerprints carry evidence and alternatives; a channel's dominant strategy needs enough signals and a majority; event-driven is never inferred", async () => {
    expect(fingerprint(sample(0, true))).toMatchObject({ strategy: "BREAKOUT", confidence: 0.75, alternatives: ["MOMENTUM_TREND"] });
    expect(fingerprint(sample(0, true, { record: { ...sample(0, true).record, entry: { type: "below", price: 100 } } }, "SIDEWAYS"))).toMatchObject({ strategy: "MEAN_REVERSION" });
    expect(fingerprint(sample(0, true, { record: { ...sample(0, true).record, entry: { type: "unspecified" } } }, "UNCERTAIN"))).toMatchObject({ strategy: "UNCLASSIFIED", confidence: 0.2 });
    const m = await buildKnowledge(Array.from({ length: 30 }, (_, i) => sample(i, true))); expect(m.channels[0]).toMatchObject({ channel: "Desk A", dominant: "BREAKOUT", dominantShare: 1 });
    expect((await buildKnowledge(Array.from({ length: 5 }, (_, i) => sample(i, true)))).channels[0]).toMatchObject({ dominant: null }); expect(m.notAssessed.join(" ")).toMatch(/event-driven/);
    expect(m.table.find((r) => r.strategy === "BREAKOUT" && r.regime === "STRONG_UPTREND")).toMatchObject({ thin: true });
  });
  it("the snapshot files are accepted by the research agent's own strict parsers and say what was learned", async () => {
    const m = await buildKnowledge(Array.from({ length: 100 }, (_, i) => sample(i, i % 3 !== 0))), f = toSnapshotFiles(m, "signal-knowledge:test", new Date(T0 + 200 * 86_400_000));
    const pats = parsePatternsFile(f.patterns), outs = parseOutcomesFile(f.outcomes), key = m.patterns.find((p) => p.level === 1)!.keyText;
    expect((await pats.patterns({ keys: [key] }))[0]).toMatchObject({ status: "SUFFICIENT", sampleSize: 60, regimeMix: { TRENDING: 1 }, volatilityMix: { NORMAL: 1 } });
    expect(await outs.outcomes({ keyText: key })).toMatchObject({ entered: 60, wins: 40, losses: 20, netExpectancyR: 1 });
  });
});
