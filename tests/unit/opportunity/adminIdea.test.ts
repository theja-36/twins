import { describe, expect, it } from "vitest";
import type { OhlcSeries } from "../../../packages/agents/src/index";
import { ADMIN_IDEA_POLICY_VERSION, DEFAULT_OPPORTUNITY_CONFIG, adminIdeaKey, checkAdminIdeaLevels, evaluateAdminIdea, parseAdminIdea, type AdminIdeaInput } from "../../../packages/opportunity/src/index";
import { LAST_BAR, NOW, breakoutUp, series } from "./fixtures";

/** Phase 7 step 9, GR-04: an administrator's own idea passes the same level rules and structure screen as a scanner candidate. SYNTHETIC levels and series; no provider is called. */
const AUTHOR = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const body = (o: Record<string, unknown> = {}) => ({ underlying: "aaa", side: "BUY", entryKind: "range", entryLow: 104, entryHigh: 105, stopLoss: 102, targets: [110, 114], invalidationPrice: 102,
  invalidationCondition: "a close below 102 voids the idea", thesis: "AAA holds its breakout above the range and the index trend is up", timeframe: "POSITIONAL", ttlMinutes: 240, ...o });
const idea = (o: Record<string, unknown> = {}): AdminIdeaInput => { const p = parseAdminIdea(body(o)); if (!p.ok) throw new Error(p.problems.join()); return p.idea; };
const cfg = DEFAULT_OPPORTUNITY_CONFIG;
const noMarket = { series: null, seriesProblem: "the feed's bars are stale", peers: new Map<string, OhlcSeries>(), active: [] };

describe("parsing", () => {
  it("normalises the instrument, defaults the exchange to NSE, and names every malformed field", () => {
    expect(idea()).toMatchObject({ underlying: "AAA", exchange: "NSE", family: null });
    const bad = parseAdminIdea({ underlying: "a b", side: "LONG", entryKind: "market", entryLow: -1, entryHigh: "105", stopLoss: 0, targets: [], invalidationPrice: 1, invalidationCondition: "short", thesis: "too short", timeframe: "WEEKLY", ttlMinutes: 2.5, family: "ASTROLOGY" });
    expect(bad.ok).toBe(false);
    expect(!bad.ok && bad.problems).toEqual(["underlying:INVALID", "side:INVALID", "entryKind:INVALID", "entryLow:INVALID", "entryHigh:INVALID", "stopLoss:INVALID", "targets:INVALID", "thesis:LENGTH_20_TO_1000", "invalidationCondition:LENGTH_10_TO_300", "timeframe:INVALID", "ttlMinutes:5_TO_10080", "family:INVALID"]);
    expect(parseAdminIdea(body({ thesis: "contains a control char \u0007 inside it, long enough" })).ok).toBe(false);
  });
});

describe("the level rules every candidate meets", () => {
  it("accepts protective levels and measures reward:risk on the WORST entry of the range", () => {
    const r = checkAdminIdeaLevels(idea(), 1.5);
    expect(r).toMatchObject({ problems: [], worstEntry: 105, rewardRisk: 3 }); // (114 - 105) / (105 - 102)
  });
  it("refuses a stop on the wrong side, an invalidation beyond the stop, targets on the losing side or out of order, and too little reward", () => {
    expect(checkAdminIdeaLevels(idea({ stopLoss: 106, invalidationPrice: 103 }), 1.5).problems).toEqual(expect.arrayContaining(["stopLoss:NOT_PROTECTIVE", "invalidationPrice:BEYOND_STOP"]));
    expect(checkAdminIdeaLevels(idea({ invalidationPrice: 101 }), 1.5).problems).toContain("invalidationPrice:BEYOND_STOP");
    expect(checkAdminIdeaLevels(idea({ invalidationPrice: 104.5 }), 1.5).problems).toContain("invalidationPrice:WRONG_SIDE");
    expect(checkAdminIdeaLevels(idea({ targets: [103, 110] }), 1.5).problems).toContain("targets:NOT_ON_PROFIT_SIDE");
    expect(checkAdminIdeaLevels(idea({ targets: [114, 110] }), 1.5).problems).toContain("targets:NOT_MOVING_AWAY");
    expect(checkAdminIdeaLevels(idea({ targets: [107, 108] }), 1.5).problems).toEqual(["rewardRisk:BELOW_1.5"]); // (108 - 105) / 3 = 1
    expect(checkAdminIdeaLevels(idea({ entryKind: "at" }), 1.5).problems).toContain("entry:AT_NEEDS_ONE_PRICE");
    expect(checkAdminIdeaLevels(idea({ entryLow: 106 }), 1.5).problems).toContain("entry:LOW_ABOVE_HIGH");
  });
  it("mirrors every rule for a short", () => {
    const s = idea({ side: "SELL", entryLow: 99, entryHigh: 100, stopLoss: 103, invalidationPrice: 103, targets: [95, 90], invalidationCondition: "a close above 103 voids the idea" });
    expect(checkAdminIdeaLevels(s, 1.5)).toMatchObject({ problems: [], worstEntry: 99, rewardRisk: 2.25 }); // (99 - 90) / (103 - 99)
    expect(checkAdminIdeaLevels({ ...s, stopLoss: 98 }, 1.5).problems).toContain("stopLoss:NOT_PROTECTIVE");
  });
});

describe("evaluation into a candidate", () => {
  it("without fresh bars: a NEW, UNVERIFIED candidate whose structure, timeframe and correlation checks are MISSING evidence, never passed", () => {
    const r = evaluateAdminIdea(idea(), { authorUserId: AUTHOR, now: NOW, config: cfg, market: noMarket });
    expect(r.ok).toBe(true); if (!r.ok) return;
    expect(r.draft).toMatchObject({ underlying: "AAA", side: "BUY", entryKind: "range", stopLoss: 102, targets: [110, 114], validationStatus: "UNVERIFIED", setup: "OTHER", provenance: { authorUserId: AUTHOR, policyVersion: ADMIN_IDEA_POLICY_VERSION, via: "admin-api" } });
    expect(r.draft.missingInformation).toEqual(["structureCheck", "multiTimeframe", "correlation", "strategyFamily"]);
    const ev = r.draft.evidence as Array<Record<string, unknown>>;
    expect(ev[0]).toMatchObject({ kind: "admin_idea", origin: "ADMIN_IDEA", ranked: false, statedRewardRisk: 3 });
    expect(ev.find((e) => e["kind"] === "evidence_balance")).toMatchObject({ missing: ["STRUCTURE_UNCHECKED: the feed's bars are stale", "REWARD_RISK_SCREEN_OFF"] });
    expect(ev.some((e) => e["kind"] === "reward_risk_screen")).toBe(false);
    expect(r.draft.expiresAt.getTime() - r.draft.createdAt.getTime()).toBe(240 * 60_000);
    expect(JSON.stringify(r.draft)).not.toMatch(/"(quantity|size|approved|orderId)"/);
  });
  it("a refused level rule is never a candidate", () => {
    expect(evaluateAdminIdea(idea({ stopLoss: 106 }), { authorUserId: AUTHOR, now: NOW, config: cfg, market: noMarket })).toMatchObject({ ok: false, problems: expect.arrayContaining(["stopLoss:NOT_PROTECTIVE"]) });
  });
  it("with fresh bars: the SAME structure screen as a scanner candidate refuses an idea whose path is blocked by an opposing swing", () => {
    // a swing high at 107.5 between the entry (105) and the reference target (114): 0.83R open, under the 1.5R minimum
    const bars = Array.from({ length: 80 }, (_, i) => ({ t: new Date(LAST_BAR.getTime() - (79 - i) * 900_000).toISOString(), open: 104, high: i === 60 ? 107.5 : i === 59 || i === 61 ? 106 : 104.6, low: 103.4, close: 104.2, volume: 1000 }));
    const s: OhlcSeries = { symbol: "AAA", intervalSeconds: 900, bars };
    const r = evaluateAdminIdea(idea(), { authorUserId: AUTHOR, now: NOW, config: cfg, market: { ...noMarket, series: s, seriesProblem: null } });
    expect(r).toEqual({ ok: false, problems: ["structure:BARRIER_TOO_CLOSE_AT_107.5"] });
  });
  it("with fresh bars and a clear path: PARTIALLY_VERIFIED, with the screen, the timeframes, the level justification and the balance recorded", () => {
    const s = breakoutUp("AAA"), last = s.bars[s.bars.length - 1]!.close; // ~107.76
    const i = idea({ entryKind: "at", entryLow: last, entryHigh: last, stopLoss: last - 2, invalidationPrice: last - 2, targets: [last + 3, last + 5], family: "TREND_BREAKOUT" });
    const r = evaluateAdminIdea(i, { authorUserId: AUTHOR, now: NOW, config: cfg, market: { series: s, seriesProblem: null, peers: new Map(), active: [] } });
    expect(r.ok).toBe(true); if (!r.ok) return;
    expect(r.draft).toMatchObject({ validationStatus: "PARTIALLY_VERIFIED", setup: "BREAKOUT", missingInformation: [] });
    const kinds = (r.draft.evidence as Array<Record<string, unknown>>).map((e) => e["kind"]);
    expect(kinds).toEqual(["admin_idea", "reward_risk_screen", "multi_timeframe", "levels", "strategy_family", "evidence_balance", "stop_loss"]);
    const bal = (r.draft.evidence as Array<Record<string, unknown>>).find((e) => e["kind"] === "evidence_balance") as { supporting: Array<{ code: string }> };
    expect(bal.supporting.map((x) => x.code)).toEqual(expect.arrayContaining(["PATH_CLEAR_TO_TARGET", "HTF_ALIGNED"]));
  });
  it("an active candidate on a correlated instrument, same side, is CONTRADICTING evidence (the administrator's deliberate idea is not silently held)", () => {
    const s = breakoutUp("AAA"), last = s.bars[s.bars.length - 1]!.close;
    const peer = { ...s, symbol: "BBB", bars: s.bars.map((b) => ({ ...b, open: b.open * 3, high: b.high * 3, low: b.low * 3, close: b.close * 3 })) };
    const i = idea({ entryKind: "at", entryLow: last, entryHigh: last, stopLoss: last - 2, invalidationPrice: last - 2, targets: [last + 3, last + 5] });
    const r = evaluateAdminIdea(i, { authorUserId: AUTHOR, now: NOW, config: cfg, market: { series: s, seriesProblem: null, peers: new Map([["BBB", peer]]), active: [{ candidateId: "c-1", underlying: "BBB", side: "BUY", rankScore: 60, source: "INDEPENDENT" }] } });
    expect(r.ok).toBe(true); if (!r.ok) return;
    const ev = r.draft.evidence as Array<Record<string, unknown>>;
    expect(ev.find((e) => e["kind"] === "correlated_candidates")).toMatchObject({ activePeers: [{ candidateId: "c-1", underlying: "BBB", correlation: 1 }] });
    expect((ev.find((e) => e["kind"] === "evidence_balance") as { contradicting: Array<{ code: string }> }).contradicting.map((x) => x.code)).toContain("CORRELATED_EXPOSURE_EXISTS");
  });
  it("one idea per author, instrument, side, levels and UTC day", () => {
    const i = idea(), k = adminIdeaKey(AUTHOR, i, NOW);
    expect(adminIdeaKey(AUTHOR, i, new Date(NOW.getTime() + 3600_000))).toBe(k);
    expect(adminIdeaKey(AUTHOR, i, new Date(NOW.getTime() + 86_400_000))).not.toBe(k);
    expect(adminIdeaKey("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", i, NOW)).not.toBe(k);
    expect(adminIdeaKey(AUTHOR, { ...i, stopLoss: 101 }, NOW)).not.toBe(k);
    expect(series("X", [1]).bars).toHaveLength(1); // fixtures sanity
  });
});
