import { describe, expect, it } from "vitest";
import { CHAIN_ANALYTICS_VERSION, analyseChain, type ChainRow } from "../../../packages/shared/src/options/chain";

/** Every expected figure below is worked out by hand in the comment beside it, not taken from the code under test. */
const row = (strike: number, kind: "CE" | "PE", openInterest: number | null, iv: number | null = null, volume: number | null = null): ChainRow => ({ strike, kind, openInterest, volume, iv });

// Underlying 100. Five strikes, both sides.
const CHAIN: ChainRow[] = [
  row(90, "CE", 100, 22, 10), row(95, "CE", 200, 19, 20), row(100, "CE", 500, 16, 300), row(105, "CE", 900, 15, 400), row(110, "CE", 300, 15.5, 70),
  row(90, "PE", 400, 23, 50), row(95, "PE", 800, 20, 250), row(100, "PE", 600, 17, 350), row(105, "PE", 100, 16, 30), row(110, "PE", 100, 16.5, 20),
];

describe("option-chain analytics", () => {
  const a = analyseChain({ underlyingPrice: 100, years: 9 / 365, rows: CHAIN }, { minStrikesPerSide: 3, skewMoneynessPct: 5, maxStrikeGapPct: 1.5 });

  it("totals open interest and the put/call ratios", () => {
    expect(a.version).toBe(CHAIN_ANALYTICS_VERSION);
    expect(a.totalCallOpenInterest).toBe(2000); // 100+200+500+900+300
    expect(a.totalPutOpenInterest).toBe(2000); // 400+800+600+100+100
    expect(a.putCallRatioOpenInterest).toBe(1);
    expect(a.putCallRatioVolume).toBeCloseTo(700 / 800, 12); // puts 50+250+350+30+20 = 700; calls 10+20+300+400+70 = 800
    expect(a.coverage).toEqual({ rows: 10, strikes: 5, withOpenInterest: 10, withVolume: 10, withIv: 10 });
  });

  it("finds the max-pain strike by total payout", () => {
    // payout to holders if the underlying settles at each strike (calls pay S-K above their strike, puts pay K-S below):
    //  90: calls 0;                                   puts 800*5 + 600*10 + 100*15 + 100*20 = 13 500                -> 13 500
    //  95: calls 100*5 = 500;                         puts 600*5 + 100*10 + 100*15 = 5 500                          ->  6 000
    // 100: calls 100*10 + 200*5 = 2 000;              puts 100*5 + 100*10 = 1 500                                   ->  3 500
    // 105: calls 100*15 + 200*10 + 500*5 = 6 000;     puts 100*5 = 500                                              ->  6 500
    // 110: calls 100*20 + 200*15 + 500*10 + 900*5 = 14 500; puts 0                                                  -> 14 500
    expect(a.maxPain).toEqual({ strike: 100, payout: 3500, distancePct: 0 });
  });

  it("names the open-interest walls on the right side of the underlying", () => {
    expect(a.callWall).toEqual({ strike: 105, openInterest: 900, sharePct: 45 }); // largest call OI at or above 100; 900 of 2000
    expect(a.putWall).toEqual({ strike: 95, openInterest: 800, sharePct: 40 }); // largest put OI at or below 100; 800 of 2000
  });

  it("reads at-the-money volatility, skew and the implied move", () => {
    expect(a.atmStrike).toBe(100);
    expect(a.atmIv).toBe(16.5); // mean of 16 (call) and 17 (put)
    expect(a.skew).toEqual({ putStrike: 95, callStrike: 105, putIv: 20, callIv: 15, points: 5 }); // 5% wings: put at 95, call at 105
    expect(a.expectedMovePct).toBeCloseTo(16.5 * Math.sqrt(9 / 365), 12); // one standard deviation to expiry = 2.59%
    expect(a.notes).toEqual([]);
  });

  it("is deterministic and does not depend on row order", () => {
    const shuffled = [...CHAIN].reverse();
    expect(analyseChain({ underlyingPrice: 100, years: 9 / 365, rows: shuffled }, { minStrikesPerSide: 3, skewMoneynessPct: 5, maxStrikeGapPct: 1.5 })).toEqual(a);
  });
});

describe("what the chain cannot support is null, with the reason", () => {
  it("an empty chain", () => {
    const a = analyseChain({ underlyingPrice: 100, years: 0.1, rows: [] });
    expect(a.notes).toEqual(["NO_ROWS"]);
    expect([a.maxPain, a.putCallRatioOpenInterest, a.atmIv, a.skew, a.expectedMovePct]).toEqual([null, null, null, null, null]);
  });
  it("too few strikes with open interest: no totals, ratio, max pain or walls", () => {
    const a = analyseChain({ underlyingPrice: 100, years: 0.1, rows: [row(95, "CE", 10), row(100, "CE", 10), row(95, "PE", 10), row(100, "PE", 10), row(105, "PE", 10)] });
    expect(a.notes).toContain("TOO_FEW_STRIKES_WITH_OPEN_INTEREST");
    expect([a.totalCallOpenInterest, a.putCallRatioOpenInterest, a.maxPain, a.callWall, a.putWall]).toEqual([null, null, null, null, null]);
  });
  it("no underlying price: open-interest totals and max pain remain; walls, at-the-money and skew do not", () => {
    const a = analyseChain({ underlyingPrice: null, years: 0.1, rows: CHAIN });
    expect(a.notes).toContain("NO_UNDERLYING_PRICE");
    expect(a.maxPain).toEqual({ strike: 100, payout: 3500, distancePct: null });
    expect([a.callWall, a.putWall, a.atmStrike, a.atmIv, a.skew, a.expectedMovePct]).toEqual([null, null, null, null, null, null]);
  });
  it("zero call open interest gives no ratio instead of a division by zero", () => {
    const a = analyseChain({ underlyingPrice: 100, years: 0.1, rows: [row(95, "CE", 0), row(100, "CE", 0), row(105, "CE", 0), row(95, "PE", 5), row(100, "PE", 5), row(105, "PE", 5)] });
    expect(a.putCallRatioOpenInterest).toBeNull(); expect(a.notes).toContain("NO_CALL_OPEN_INTEREST"); expect(a.callWall).toBeNull();
  });
  it("no listed strike near the money, or none with volatility there", () => {
    const far = analyseChain({ underlyingPrice: 100, years: 0.1, rows: [row(80, "CE", 1, 30), row(120, "PE", 1, 30)] });
    expect(far.atmStrike).toBeNull(); expect(far.notes).toContain("NO_STRIKE_NEAR_THE_MONEY");
    const noIv = analyseChain({ underlyingPrice: 100, years: 0.1, rows: [row(100, "CE", 1), row(100, "PE", 1)] });
    expect(noIv.atmStrike).toBe(100); expect(noIv.atmIv).toBeNull(); expect(noIv.notes).toContain("NO_IV_AT_THE_MONEY"); expect(noIv.expectedMovePct).toBeNull();
  });
  it("a skew wing too far from its target strike is not read from a different strike", () => {
    // default policy: 3% wings (targets 97 and 103), at most 1.5% away: 95 and 105 are 2% away -> no skew
    const a = analyseChain({ underlyingPrice: 100, years: 0.1, rows: CHAIN });
    expect(a.skew).toBeNull(); expect(a.notes).toContain("NO_IV_ON_A_SKEW_WING");
  });
  it("no time to expiry: volatility is reported, the implied move is not", () => {
    const a = analyseChain({ underlyingPrice: 100, years: null, rows: CHAIN });
    expect(a.atmIv).toBe(16.5); expect(a.expectedMovePct).toBeNull(); expect(a.notes).toContain("NO_TIME_TO_EXPIRY");
  });
  it("malformed and duplicate rows are dropped and said to be dropped; the first of a duplicate pair is kept", () => {
    const a = analyseChain({ underlyingPrice: 100, years: 0.1, rows: [...CHAIN, row(100, "CE", 99_999), row(-5, "PE", 10), row(100, "PE", -1), { strike: 101, kind: "XX" as "CE", openInterest: 1, volume: null, iv: null }, row(102, "CE", 1, 0)] });
    expect(a.notes).toEqual(expect.arrayContaining(["MALFORMED_ROWS_DROPPED", "DUPLICATE_ROWS_DROPPED"]));
    expect(a.coverage.rows).toBe(10); expect(a.totalCallOpenInterest).toBe(2000);
  });
  it("a max-pain tie goes to the strike nearest the underlying", () => {
    // symmetric chain: settling at 95 or at 105 pays the same; the underlying at 104 makes 105 the nearer one
    const rows = [row(95, "CE", 10), row(100, "CE", 0), row(105, "CE", 0), row(95, "PE", 0), row(100, "PE", 0), row(105, "PE", 10)];
    // payouts: 95 -> puts 10*10 = 100; 100 -> calls 10*5 + puts 10*5 = 100; 105 -> calls 10*10 = 100
    expect(analyseChain({ underlyingPrice: 104, years: 0.1, rows }).maxPain?.strike).toBe(105);
    expect(analyseChain({ underlyingPrice: null, years: 0.1, rows }).maxPain?.strike).toBe(95); // unknown underlying: the lower strike
  });
});
