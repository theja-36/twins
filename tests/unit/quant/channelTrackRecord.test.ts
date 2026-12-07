/** TR-01: the pure parts of the signal-history -> track-record bridge: the point-in-time as-of instant, the archive label, and the measured playbook's out-of-sample plan and its refusals. */
import { describe, expect, it } from "vitest";
import { archiveChatId, planMeasuredPlaybook, trackRecordAsOf, type MeasuredCall } from "../../../packages/quant/src/index";

const DAY = 86_400_000, T = Date.UTC(2029, 0, 1, 4, 28);
const call = (i: number, netR: number | null): MeasuredCall => ({
  id: `c${String(i).padStart(3, "0")}`, signalAt: new Date(T + i * 7 * DAY), resolvedAt: netR === null ? null : new Date(T + i * 7 * DAY + 3_600_000), netR, outcome: netR === null ? "NO_ENTRY" : netR > 0 ? "WIN_T2" : "LOSS_SL",
  signal: { id: `c${i}`, at: new Date(T + i * 7 * DAY), underlying: "NIFTY", optionType: "CE", action: "buy", entryKind: "above", setup: "breakout", horizon: "LT_30M", sessionBucket: "OPENING", riskProfile: "1_2", stopPresent: true, stopDistancePct: 25, firstTargetDistancePct: 25, rewardToRisk: [1, 2], targetCount: 2, levelBasisStated: true },
});
/** wins and losses interleaved evenly (no drift) */
const record = (n: number, winShare: number): MeasuredCall[] => Array.from({ length: n }, (_, i) => call(i, (i * winShare) % 1 < winShare ? 1.95 : -1.05));

describe("signal history -> track record (TR-01)", () => {
  it("is as of the start of the UTC day, never later than now", () => {
    const now = new Date("2026-12-05T16:20:00Z");
    expect(trackRecordAsOf(now).toISOString()).toBe("2026-12-05T00:00:00.000Z");
    expect(trackRecordAsOf(now).getTime()).toBeLessThanOrEqual(now.getTime());
  });
  it("reads the chat id of an archive label only", () => {
    expect(archiveChatId("telegram:-1001234567890")).toBe("-1001234567890");
    expect(archiveChatId("tg_chat_-1001234567890")).toBeNull();
    expect(archiveChatId("telegram:12345")).toBeNull();
  });
  it("describes the style on the oldest 30% and evaluates out of sample on every later call", () => {
    const calls = record(70, 0.6), p = planMeasuredPlaybook(calls, new Date(T + 1000 * DAY), 0.05);
    expect(p.profileCalls).toBe(21);
    expect(p.profileWindowEnd).toBe(calls[20]?.signalAt.toISOString());
    expect(p.evaluation).toMatchObject({ outOfSample: true, resolved: 49, driftFlag: false });
    expect(p.refusals).toEqual([]);
    expect(p.evaluation.metrics).toMatchObject({ method: "signal-history-playbook-v1", profileCalls: 21, costPerTradeR: 0.05 });
  });
  it("is point in time: calls after the instant are not counted", () => {
    const calls = record(70, 0.6), cut = new Date(T + 40 * 7 * DAY - 1); // only calls 0..39 were known
    expect(planMeasuredPlaybook(calls.filter((c) => c.signalAt <= cut), cut, 0.05).evaluation.resolved).toBe(28);
  });
  it("refuses a thin history (fewer than 30 resolved out-of-sample calls) and an empty one", () => {
    expect(planMeasuredPlaybook(record(8, 0.75), new Date(T + 1000 * DAY), 0.05).refusals).toContain("evaluation_sample_too_small");
    expect(planMeasuredPlaybook([], new Date(T), 0.05)).toMatchObject({ profileCalls: 0, refusals: ["evaluation_sample_too_small"] });
  });
  it("counts a call that never traded as unresolved, not as a loss", () => {
    const calls = [...record(60, 0.6), ...Array.from({ length: 10 }, (_, i) => call(60 + i, null))], p = planMeasuredPlaybook(calls, new Date(T + 1000 * DAY), 0.05);
    expect(p.evaluation.resolved).toBe(60 - 21);
  });
});
