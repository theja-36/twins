/** 26 Nov 2026: implied-volatility term structure across expiries (packages/shared/src/options/termStructure.ts). SYNTHETIC chains; nothing here is market data. */
import { describe, expect, it } from "vitest";
import { analyseTermStructure, type ExpiryChain } from "../../../packages/shared/src/options/termStructure";

const AT = "2026-11-27T09:00:00.000Z";
/** A chain around spot 24 000 whose at-the-money volatility is `atm` percent, with `days` to expiry. */
function chain(expiry: string, days: number | null, atm: number | null, observedAt = AT): ExpiryChain {
  const rows = [23700, 23800, 23900, 24000, 24100, 24200, 24300].flatMap((k) => (["CE", "PE"] as const).map((kind) => ({ strike: k, kind, openInterest: 1000, volume: 100, iv: atm === null ? null : atm + Math.abs(k - 24000) / 100 })));
  return { expiry, observedAt, chain: { underlyingPrice: 24000, years: days === null ? null : days / 365, rows } };
}
describe("IV term structure", () => {
  it("contango: later expiries dearer; points are sorted by days and slopes are per 30 days", () => {
    const t = analyseTermStructure([chain("2026-12-31", 34, 14), chain("2026-12-04", 7, 12), chain("2027-01-28", 62, 15)]);
    expect(t.points.map((p) => p.expiry)).toEqual(["2026-12-04", "2026-12-31", "2027-01-28"]);
    expect(t.points.map((p) => p.atmIv)).toEqual([12, 14, 15]);
    expect(t.shape).toBe("CONTANGO"); expect(t.frontMinusBackPoints).toBe(-3);
    expect(t.slopesPer30Days[0]).toBeCloseTo((2 / 27) * 30, 6);
  });
  it("backwardation: the nearest expiry dearer (stress or an event before it)", () => {
    expect(analyseTermStructure([chain("2026-12-04", 7, 22), chain("2026-12-31", 34, 16)])).toMatchObject({ shape: "BACKWARDATION", frontMinusBackPoints: 6 });
  });
  it("flat within half a point; humped when it rises then falls", () => {
    expect(analyseTermStructure([chain("a", 7, 14), chain("b", 34, 14.3)]).shape).toBe("FLAT");
    expect(analyseTermStructure([chain("a", 7, 13), chain("b", 34, 16), chain("c", 62, 13.2)]).shape).toBe("HUMPED");
  });
  it("nothing is invented: an expiry with no volatility or no time left is listed unusable; fewer than two usable gives no shape", () => {
    const t = analyseTermStructure([chain("a", 7, 14), chain("b", 34, null), chain("c", null, 15), chain("d", 0, 15)]);
    expect(t.points).toHaveLength(1); expect(t.shape).toBeNull(); expect(t.slopesPer30Days).toEqual([]);
    expect(t.unusable).toEqual([{ expiry: "b", reason: "NO_ATM_IV" }, { expiry: "c", reason: "EXPIRY_PAST_OR_UNKNOWN" }, { expiry: "d", reason: "EXPIRY_PAST_OR_UNKNOWN" }]);
    expect(t.notes).toEqual(expect.arrayContaining(["NO_ATM_IV", "EXPIRY_PAST_OR_UNKNOWN", "FEWER_THAN_TWO_EXPIRIES"]));
  });
  it("snapshots of different times are never mixed; a repeated expiry is dropped and said", () => {
    expect(analyseTermStructure([chain("a", 7, 14), chain("b", 34, 15, "2026-11-27T09:05:00.000Z")])).toMatchObject({ shape: null, points: [], notes: ["MIXED_SNAPSHOTS"] });
    const t = analyseTermStructure([chain("a", 7, 14), chain("a", 7, 20), chain("b", 34, 15)]); expect(t.points.map((p) => p.atmIv)).toEqual([14, 15]); expect(t.notes).toContain("DUPLICATE_EXPIRY_DROPPED");
  });
});
