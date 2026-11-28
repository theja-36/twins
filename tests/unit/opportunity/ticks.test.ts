import { describe, expect, it } from "vitest";
import { alignToTick, isOnTick, runOpportunityScan, toTick, type SetupSignal } from "../../../packages/opportunity/src/index";
import { NOW, breakoutUp, cfg, provider } from "./fixtures";

/** V-1 (27 Nov 2026 validation): a setup's levels on the instrument's tick, never in the setup's favour. SYNTHETIC values. */
const long: SetupSignal = { setup: "BREAKOUT_LONG", side: "BUY", timeframeSeconds: 900, entry: 107.76, stop: 106.81, targets: [108.71, 109.66, 110.61], riskPerUnit: 0.95, invalidation: { price: 106.81, breachWhen: "BELOW", condition: "a close below the stop" }, reasons: [], signalBarAt: "2031-01-05T09:30:00.000Z", volumeConfirmed: true };
const short: SetupSignal = { ...long, setup: "BREAKDOWN_SHORT", side: "SELL", entry: 200.12, stop: 201.07, targets: [199.17, 198.22, 197.27], invalidation: { price: 201.07, breachWhen: "ABOVE", condition: "a close above the stop" } };

describe("toTick", () => {
  it("rounds exactly to the tick's decimals in each direction", () => {
    expect([toTick(107.76, 0.05, "round"), toTick(106.81, 0.05, "floor"), toTick(108.71, 0.05, "ceil")]).toEqual([107.75, 106.8, 108.75]);
    expect(toTick(25369.35, 0.05, "floor")).toBe(25369.35); // already on the tick: unchanged
    expect(toTick(0.3, 0.1, "floor")).toBe(0.3); // floating error does not drop a tick
    expect(isOnTick(107.75, 0.05)).toBe(true); expect(isOnTick(107.76, 0.05)).toBe(false);
  });
});
describe("alignToTick", () => {
  it("a long: entry to the nearest tick, the stop DOWN (more risk), targets DOWN (less reward), the invalidation follows the stop", () => {
    const a = alignToTick(long, 0.05, "instrument terms")!;
    expect(a.signal).toMatchObject({ entry: 107.75, stop: 106.8, targets: [108.7, 109.65, 110.6], riskPerUnit: 0.95, invalidation: { price: 106.8, breachWhen: "BELOW" } });
    for (const p of [a.signal.entry, a.signal.stop, ...a.signal.targets]) expect(isOnTick(p, 0.05)).toBe(true);
    expect(a.evidence).toMatchObject({ kind: "tick_alignment", tick: 0.05, source: "instrument terms", droppedTargets: [] });
    expect(a.evidence.moved.map((m) => m.level)).toEqual(["entry", "stop", "target1", "target2", "target3"]);
  });
  it("a short: the stop UP, targets UP; never better than the setup computed", () => {
    const a = alignToTick(short, 0.05, "t")!;
    expect(a.signal).toMatchObject({ entry: 200.1, stop: 201.1, targets: [199.2, 198.25, 197.3], invalidation: { price: 201.1 } });
    expect(a.signal.stop - a.signal.entry).toBeGreaterThanOrEqual(short.stop - short.entry - 0.05); // risk not shrunk by more than the entry's rounding
  });
  it("a target that lands on or behind the entry is dropped; a setup with no target, or whose stop lands on the entry, is void", () => {
    expect(alignToTick({ ...long, entry: 100, stop: 99, targets: [100.04, 102] }, 0.05, "t")).toMatchObject({ signal: { targets: [102] }, evidence: { droppedTargets: [100.04] } });
    expect(alignToTick({ ...long, entry: 100, stop: 99, targets: [100.04] }, 0.05, "t")).toBeNull();
    expect(alignToTick({ ...long, entry: 100.01, stop: 100.0, targets: [101] }, 0.05, "t")).toBeNull(); // entry 100.00, stop 100.00
    expect(alignToTick(long, 0, "t")).toBeNull(); expect(alignToTick(long, Number.NaN, "t")).toBeNull();
  });
});
describe("in a scan", () => {
  const run = (tickSize?: (u: string, ex: string) => Promise<number | null>) => runOpportunityScan({ ...(tickSize ? { tickSize } : {}), universe: [{ underlying: "AAA", eligible: true }], ohlc: provider({ AAA: breakoutUp("AAA") }), regime: null, config: cfg(), now: NOW, slotKey: "s" });
  it("with the instrument's tick every stored level is on it, and the alignment is recorded", async () => {
    const asked: string[] = [], o = await run(async (u, ex) => { asked.push(`${ex}:${u}`); return 0.05; });
    expect(asked).toEqual(["NSE:AAA"]); expect(o.drafts.length).toBeGreaterThan(0);
    for (const d of o.drafts) {
      for (const p of [d.entryLow, d.stopLoss, ...d.targets]) expect(isOnTick(p, 0.05), `${d.setup} ${p}`).toBe(true);
      expect((d.evidence as Array<Record<string, unknown>>).find((e) => e["kind"] === "tick_alignment")).toMatchObject({ tick: 0.05 });
      expect((d.evidence as Array<Record<string, unknown>>).find((e) => e["kind"] === "evidence_balance")?.["missing"]).not.toContain("TICK_SIZE_UNKNOWN");
    }
  });
  it("an unknown tick (none, null, or a failing lookup) moves nothing and is recorded as missing evidence", async () => {
    for (const o of [await run(), await run(async () => null), await run(async () => { throw new Error("terms unavailable"); })]) {
      const d = o.drafts[0]!, ev = d.evidence as Array<Record<string, unknown>>;
      expect(d.entryLow).toBe(107.76); expect(ev.find((e) => e["kind"] === "tick_alignment")).toMatchObject({ tick: null });
      expect(ev.find((e) => e["kind"] === "evidence_balance")?.["missing"]).toContain("TICK_SIZE_UNKNOWN");
    }
  });
});
describe("V-2 interim: the first target at the policy minimum (OWNER TO CONFIRM)", () => {
  it("the ladder: 1 keeps the original [1, 2, 3]; the default 1.5 gives [1.5, 2, 3]; the setting is bounded and part of the config hash", async () => {
    const { targetLadder, loadOpportunityConfig, opportunityConfigSha256, validateOpportunityConfig } = await import("../../../packages/opportunity/src/index");
    expect(targetLadder(1)).toEqual([1, 2, 3]); expect(targetLadder(1.5)).toEqual([1.5, 2, 3]); expect(targetLadder(2)).toEqual([2, 2.5, 3.5]);
    expect(loadOpportunityConfig({}).firstTargetR).toBe(1.5); expect(loadOpportunityConfig({ TWINS_OPPORTUNITY_FIRST_TARGET_R: "1" }).firstTargetR).toBe(1);
    expect(() => loadOpportunityConfig({ TWINS_OPPORTUNITY_FIRST_TARGET_R: "0.5" })).toThrow(); expect(() => validateOpportunityConfig(cfg({ firstTargetR: 6 }))).toThrow(/between 1 and 5/);
    expect(opportunityConfigSha256(cfg({ firstTargetR: 1 }))).not.toBe(opportunityConfigSha256(cfg({ firstTargetR: 1.5 })));
  });
  it("after the tick alignment the first target is kept at or above the minimum on the stored levels; the rest stay beyond it", async () => {
    const { ensureFirstTargetR } = await import("../../../packages/opportunity/src/index");
    const s = ensureFirstTargetR({ ...long, entry: 100, stop: 99, targets: [101.45, 102, 103] }, 1.5, 0.05); // 1.45R after rounding toward the entry
    expect(s.targets).toEqual([101.5, 102, 103]); expect((s.targets[0]! - s.entry) / (s.entry - s.stop)).toBeGreaterThanOrEqual(1.5);
    expect(ensureFirstTargetR({ ...long, entry: 100, stop: 99, targets: [101.45, 101.5] }, 1.5, 0.05).targets).toEqual([101.5]); // a later target not beyond it is dropped
    const sh = ensureFirstTargetR({ ...short, entry: 100, stop: 101, targets: [98.55, 98] }, 1.5, 0.05); expect(sh.targets).toEqual([98.5, 98]);
    const ok = { ...long, entry: 100, stop: 99, targets: [101.6, 103] }; expect(ensureFirstTargetR(ok, 1.5, 0.05)).toBe(ok); // already meets it: unchanged
  });
  it("in a scan every candidate's first target is at least 1.5R on its stored levels, with or without a known tick", async () => {
    for (const tickSize of [undefined, async () => 0.05]) {
      const o = await runOpportunityScan({ ...(tickSize ? { tickSize } : {}), universe: [{ underlying: "AAA", eligible: true }], ohlc: provider({ AAA: breakoutUp("AAA") }), regime: null, config: cfg(), now: NOW, slotKey: "s" });
      for (const d of o.drafts) expect(Math.abs(d.targets[0]! - d.entryLow) / Math.abs(d.entryLow - d.stopLoss) + 1e-9).toBeGreaterThanOrEqual(1.5);
    }
  });
});
