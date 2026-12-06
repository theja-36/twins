/**
 * Signal history (5 Dec 2026), PURE parts: the shared rule vocabulary, decoding a synthetic two-year channel history, scoring calls on synthetic premium bars, performance per pattern, rule
 * learning with a chronological holdout, the scanner's use of an active rule set, and the capture client's archive page against the API's validator. Synthetic data only; no database.
 */
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { entryStyleOf, matchesRule, rewardRiskBucketOf, ruleKeyOf, runOpportunityScan, setupFeatures, timeOfDayIst, type ActiveLearnedRules } from "../../../packages/opportunity/src/index";
import {
  DEFAULT_LEARNING_METHOD, decodeChannel, evaluateCall, learnRules, performanceBy, resolveLearningMethod, samplesOf, DEFAULT_SIGNAL_EVAL_CONFIG, evaluationVersion,
  type EvaluatedCall, type StoredSeries,
} from "../../../packages/quant/src/index";
import { parseArchivePage } from "../../../apps/api/src/internalCapture";
import { cfg, provider, series } from "../opportunity/fixtures";
import { expectedTrades, synthHistory, type SynthHistory } from "../../support/signalHistoryFixtures";

const START = new Date("2024-12-09T00:00:00Z"); // a Monday
const H: SynthHistory = synthHistory(START, 104);
const LABEL = "telegram:-1001111111111";
const AS_OF = new Date("2026-12-05T12:00:00Z");
const archived = H.messages.map((m) => ({ messageId: String(m.id), at: new Date(m.date * 1000), editedAt: m.editDate ? new Date(m.editDate * 1000) : null, replyTo: m.replyToMessageId ? String(m.replyToMessageId) : null, text: m.text }));
const storedOf = (skipW: boolean): StoredSeries[] => H.calls.filter((c) => !(skipW && c.group === "W")).map((c, i) => ({
  id: `s${i}`, kind: "option_premium", symbol: "NIFTY", market: "NSE", strike: c.series.strike, optionType: c.series.optionType, expiry: c.series.expiry, intervalSeconds: 900, allowedGapSeconds: 345_600,
  bars: c.series.bars.map((b) => ({ ts: new Date(b.t), open: b.o, high: b.h, low: b.l, close: b.c, volume: null, openInterest: null, impliedVolatility: null })),
}));
function evaluateAll(skipW: boolean): Array<EvaluatedCall & { messageId: string }> {
  const d = decodeChannel(LABEL, archived, "NSE"), s = storedOf(skipW);
  return d.calls.map((c) => { const e = evaluateCall(c, LABEL, s, DEFAULT_SIGNAL_EVAL_CONFIG, AS_OF); return { id: c.messageId, messageId: c.messageId, signalAt: c.signalAt, resolvedAt: e.resolvedAt, outcome: e.outcome, rMultiple: e.rMultiple, state: e.state, features: e.features }; });
}

describe("the shared rule vocabulary (learned-rule-features-v1)", () => {
  it("time of day in IST, entry style, reward:risk and exact matching", () => {
    expect(timeOfDayIst(new Date("2026-01-06T04:01:00Z"))).toBe("OPENING"); // 09:31 IST
    expect(timeOfDayIst(new Date("2026-01-06T06:31:00Z"))).toBe("MIDDAY");
    expect(timeOfDayIst(new Date("2026-01-06T09:00:00Z"))).toBe("CLOSING");
    expect(timeOfDayIst(new Date("2026-01-06T03:00:00Z"))).toBe("PRE_MARKET");
    expect([entryStyleOf("above", true), entryStyleOf("below", true), entryStyleOf("below", false), entryStyleOf("at", true), entryStyleOf("market", null), entryStyleOf(null, true)]).toEqual(["breakout", "pullback", "breakout", "level", "market", "unspecified"]);
    expect([rewardRiskBucketOf(120, 90, 150, true), rewardRiskBucketOf(100, 95, 120, true), rewardRiskBucketOf(100, 105, 90, false), rewardRiskBucketOf(100, 105, 120, true), rewardRiskBucketOf(null, 1, 2, true)]).toEqual(["1_2", "GTE_3", "2_3", "INVALID", "UNKNOWN"]);
    const f = setupFeatures("nifty", { setup: "BREAKOUT_LONG", side: "BUY", entry: 100, stop: 98, targets: [103] }, new Date("2026-01-06T04:16:00Z"));
    expect(f).toEqual({ direction: "BULLISH", entryStyle: "breakout", timeOfDay: "OPENING", rewardRisk: "1_2", underlying: "NIFTY" });
    expect(matchesRule(f, { conditions: { entryStyle: "breakout", timeOfDay: "OPENING" } })).toBe(true);
    expect(matchesRule(f, { conditions: { entryStyle: "breakout", timeOfDay: "MIDDAY" } })).toBe(false);
    expect(matchesRule(f, { conditions: {} })).toBe(false); // an empty rule never matches everything
    expect(ruleKeyOf({ timeOfDay: "OPENING", direction: "BULLISH" })).toBe("direction=BULLISH&timeOfDay=OPENING");
  });
});

describe("decode: the existing reconstruction over a synthetic two-year channel", () => {
  const d = decodeChannel(LABEL, archived, "NSE");
  it("reads every call; links cancels and claims; refuses late edits and duplicates with the reason", () => {
    expect(d.stats.messages).toBe(H.messages.length);
    const scored = H.calls.filter((c) => !(c.group === "D" && c.style === "breakout")); // the two late-edited calls are not scored
    expect(d.calls.map((c) => c.messageId).sort()).toEqual(scored.map((c) => String(c.id)).sort());
    expect(d.notEvaluable.filter((n) => n.reason === "EDITED_AFTER_POSTING")).toHaveLength(2);
    expect(d.notEvaluable.filter((n) => n.reason === "DUPLICATE_OF_EARLIER_CALL")).toHaveLength(1);
    expect(d.calls.filter((c) => c.endReason === "CANCELLATION")).toHaveLength(4);
    expect(d.stats.claims).toBe(H.messages.filter((m) => m.text.startsWith("Target 1 hit")).length);
    expect(d.stats.followUpsLinked).toBeGreaterThanOrEqual(4 + d.stats.claims);
  });
});

describe("evaluate: the existing outcome evaluator on stored premium bars", () => {
  const all = evaluateAll(true), by = new Map(all.map((e) => [e.messageId, e]));
  it("a win reaches T2 (+2R), a loss is -1R, a cancelled call is CANCELLED_BEFORE_ENTRY, a call without its series WAITS and names it", () => {
    for (const c of H.calls) {
      const e = by.get(String(c.id));
      if (c.group === "D" && c.style === "breakout") { expect(e).toBeUndefined(); continue; }
      if (c.group === "W") { expect(e).toMatchObject({ state: "WAITING_MARKET_DATA", outcome: null }); continue; }
      if (c.group === "C") { expect(e).toMatchObject({ state: "EVALUATED", outcome: "CANCELLED_BEFORE_ENTRY", rMultiple: null }); continue; }
      expect(e, String(c.id)).toMatchObject(c.win ? { state: "EVALUATED", outcome: "WIN_T2", rMultiple: 2 } : { state: "EVALUATED", outcome: "LOSS_SL", rMultiple: -1 });
      expect(e?.features).toMatchObject({ timeOfDay: c.timeOfDay, entryStyle: c.style, direction: c.direction, instrumentType: "OPTION", underlying: "NIFTY", rewardRisk: "1_2", channel: LABEL });
      expect(e?.features["holding"]).toBe("30M_2H"); // entry 15 minutes after the call; T2 an hour later, the stop 30 minutes later
    }
    const w = evaluateCall(decodeChannel(LABEL, archived, "NSE").calls.find((c) => H.calls.find((x) => x.group === "W" && String(x.id) === c.messageId)) as never, LABEL, storedOf(true), DEFAULT_SIGNAL_EVAL_CONFIG, AS_OF);
    expect(w.dataNeeded).toMatchObject({ kind: "OPTION_PREMIUM", symbol: "NIFTY", optionType: "CE", source: "FILE_UPLOAD" });
  });
  it("with the series stored, the waiting calls are scored too; performance per pattern equals the designed history", () => {
    const done = evaluateAll(false), cost = DEFAULT_SIGNAL_EVAL_CONFIG.costPerTradeR;
    expect(done.filter((e) => e.state === "WAITING_MARKET_DATA")).toEqual([]);
    const tod = performanceBy("timeOfDay", done, cost), opening = tod.find((g) => g.value === "OPENING"), midday = tod.find((g) => g.value === "MIDDAY");
    const eo = expectedTrades(H, (c) => c.timeOfDay === "OPENING"), em = expectedTrades(H, (c) => c.timeOfDay === "MIDDAY");
    expect(opening).toMatchObject({ traded: eo.traded, wins: eo.wins, losses: eo.traded - eo.wins, reliability: "HIGH" });
    expect(opening?.winRate).toBeCloseTo(eo.wins / eo.traded, 4);
    expect(opening?.expectancyR).toBeCloseTo((eo.wins * (2 - cost) + (eo.traded - eo.wins) * (-1 - cost)) / eo.traded, 4);
    expect(opening?.notTraded).toBe(4); // the four cancelled calls: evaluated, never traded
    expect(midday).toMatchObject({ traded: em.traded, wins: em.wins });
    expect(opening?.winRateInterval?.lower).toBeLessThan(opening?.winRate as number);
    expect(evaluationVersion(DEFAULT_SIGNAL_EVAL_CONFIG)).toBe("signal-history-eval-v1");
    expect(evaluationVersion({ ...DEFAULT_SIGNAL_EVAL_CONFIG, horizonDays: 5 })).toMatch(/^signal-history-eval-v1\+[0-9a-f]{8}$/);
  });
});

describe("learn: rules with minimum samples, walk-forward folds and a chronological holdout", () => {
  const samples = samplesOf(evaluateAll(false), DEFAULT_SIGNAL_EVAL_CONFIG.costPerTradeR);
  const r = learnRules(samples);
  it("validates the edge that lasts and rejects the one that faded in the holdout, with reasons", () => {
    expect(r.refusal).toBeNull();
    expect(r.train.trades + r.holdout.trades + r.embargoed).toBe(samples.length);
    expect(Date.parse(r.train.to as string)).toBeLessThan(Date.parse(r.holdout.from as string)); // the holdout is strictly later
    const opening = r.rules.find((x) => x.ruleKey === "entryStyle=breakout&timeOfDay=OPENING");
    expect(opening).toMatchObject({ status: "VALIDATED", reasons: [] });
    expect(opening?.holdout.trades).toBeGreaterThanOrEqual(DEFAULT_LEARNING_METHOD.minHoldoutTrades);
    expect(opening?.train.lowerBoundR).toBeGreaterThan(0);
    const midday = r.rules.find((x) => x.ruleKey === "timeOfDay=MIDDAY");
    expect(midday?.status).toBe("REJECTED");
    expect(midday?.reasons).toContain("HOLDOUT_EXPECTANCY_NOT_POSITIVE");
    expect((midday?.train.expectancyR ?? 0)).toBeGreaterThan(1); // it looked excellent on the training years
    const everything = r.rules.find((x) => x.ruleKey === "underlying=NIFTY");
    expect(everything?.status).toBe("REJECTED");
    expect(r.rules.every((x) => x.status === "REJECTED" || (x.holdout.expectancyR ?? 0) > 0)).toBe(true);
    expect(r.rules.every((x) => x.train.trades >= DEFAULT_LEARNING_METHOD.minTrainTrades)).toBe(true); // thinner slices are never even stored
  });
  it("is deterministic, refuses thin history, and its safeguards cannot be switched off", () => {
    expect(learnRules([...samples].reverse()).contentSha256).toBe(r.contentSha256);
    const thin = learnRules(samples.slice(0, 20));
    expect(thin.refusal).toMatch(/^NOT_ENOUGH_HISTORY/); expect(thin.rules).toEqual([]);
    expect(() => resolveLearningMethod({ minTrainTrades: 5 })).toThrow();
    expect(() => resolveLearningMethod({ holdoutFraction: 0.05 })).toThrow();
    expect(() => resolveLearningMethod({ minHoldoutTrades: 3 })).toThrow();
  });
});

describe("independent opportunities: the scanner uses only an active set's validated rules", () => {
  const NOW = new Date("2031-01-07T04:16:00Z"); // 09:46 IST: OPENING
  const closes = Array.from({ length: 239 }, (_, i) => 100 + 0.02 * i); closes.push((closes[238] as number) + 3);
  const up = series("AAA", closes, { end: new Date("2031-01-07T04:00:00Z"), volumes: [...Array(239).fill(1000), 2500] });
  const set = (conditions: Record<string, string>): ActiveLearnedRules => ({ ruleSetId: "00000000-0000-4000-8000-000000000001", version: 3, algorithmVersion: "signal-rule-learning-v1", rules: [{ ruleKey: ruleKeyOf(conditions), conditions, holdout: { trades: 31, winRate: 0.7, expectancyR: 1.05 } }] });
  const scan = (learned?: { set: ActiveLearnedRules | null; mode: "off" | "boost" | "require" }) => runOpportunityScan({ ...(learned ? { learned } : {}), universe: [{ underlying: "AAA", eligible: true }], ohlc: provider({ AAA: up }, { asOf: NOW.toISOString() }), regime: null, config: cfg({ minRankScore: 0 }), now: NOW, slotKey: "t" });
  it("a matching setup is proposed with the rule as evidence and the LEARNED_RULE factor; without rules it is unchanged", async () => {
    const base = await scan(), boosted = await scan({ set: set({ entryStyle: "breakout", timeOfDay: "OPENING" }), mode: "boost" });
    expect(base.drafts.length).toBeGreaterThan(0);
    const b0 = base.drafts.find((x) => x.setup === "BREAKOUT"), b1 = boosted.drafts.find((x) => x.setup === "BREAKOUT");
    expect(b0 && b1).toBeTruthy();
    expect(b1?.rankScore).toBe(Math.min(100, (b0?.rankScore ?? 0) + 15));
    const ev = (b1?.evidence ?? []).find((e) => (e as { kind?: string }).kind === "learned_rule") as { ruleSetVersion: number; rules: Array<{ ruleKey: string }> } | undefined;
    expect(ev).toMatchObject({ ruleSetVersion: 3, rules: [{ ruleKey: "entryStyle=breakout&timeOfDay=OPENING" }] });
    expect((b0?.evidence ?? []).some((e) => (e as { kind?: string }).kind === "learned_rule")).toBe(false);
    expect((await scan({ set: set({ entryStyle: "breakout", timeOfDay: "OPENING" }), mode: "off" })).drafts.find((x) => x.setup === "BREAKOUT")?.rankScore).toBe(b0?.rankScore);
  });
  it("in require mode a setup no validated rule backs is not proposed, and says why", async () => {
    const r = await scan({ set: set({ entryStyle: "breakout", timeOfDay: "MIDDAY" }), mode: "require" });
    expect(r.drafts).toEqual([]);
    expect(r.skipped.some((s) => s.reason === "NO_LEARNED_RULE")).toBe(true);
    expect((await scan({ set: null, mode: "require" })).drafts.length).toBeGreaterThan(0); // no active set: the scan as before
  });
});

describe("the capture client's archive page is accepted by the API's validator", () => {
  it("valid pages pass, malformed ones are refused", () => {
    const script = `
import json, sys
sys.path.insert(0, "services/telegram-capture")
from twins_capture import mapping
chat = -1001000000001
def m(i, text, edit=0, reply=None):
    msg = {"id": i << 20, "chat_id": chat, "date": 1760000000 + i, "edit_date": edit, "content": {"@type": "messageText", "text": {"text": text, "entities": []}}, "interaction_info": {"view_count": 5}}
    if reply: msg["reply_to"] = {"@type": "messageReplyToMessage", "chat_id": chat, "message_id": reply << 20}
    return msg
mapped = [mapping.map_message(x)[0] for x in (m(7, "BUY NIFTY 24500 CE 28 MAR 2024 ABOVE 120 SL 90 TGT 150 180 premium", edit=1760000100), m(8, "Cancel this call", reply=7))]
task = {"jobId": "33333333-3333-4333-8333-333333333333", "channelId": "22222222-2222-4222-8222-222222222222", "chatId": chat}
print(json.dumps(mapping.build_archive_payload(task, 1, mapped, 2, 0, 7 << 20, False, 1760000007, 1760000008)))
`;
    const page = JSON.parse(execFileSync("python3", ["-I", "-c", script], { encoding: "utf8" })) as Record<string, unknown>;
    const ok = parseArchivePage(page);
    expect(ok).toMatchObject({ page: 1, read: 2, nextCursor: 7, reachedStart: false, chatId: "-1001000000001" });
    expect(ok?.messages[0]).toMatchObject({ id: 7, editDate: 1760000100 });
    expect(ok?.messages[1]).toMatchObject({ id: 8, replyToMessageId: 7 });
    expect(parseArchivePage({ ...page, extra: 1 })).toBeNull();
    expect(parseArchivePage({ ...page, messages: [{ id: 1, date: 5, text: "x" }] })).toBeNull();
    expect(parseArchivePage({ ...page, chatId: "123" })).toBeNull();
  });
});
