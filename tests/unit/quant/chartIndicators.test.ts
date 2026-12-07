/** Server-side chart indicators: textbook values on small hand-checked series, no look-ahead, nulls where history is short, levels and timeframe aggregation. */
import { describe, expect, it } from "vitest";
import { chartIndicators as ci } from "../../../packages/quant/src/index";

const bar = (i: number, c: number, o = c, h = c + 1, l = c - 1, v: number | null = 100) => ({ t: new Date(Date.UTC(2031, 0, 6, 3, 45) + i * 900_000).toISOString(), o, h, l, c, v });
describe("chart indicators", () => {
  it("SMA and EMA: exact values, null until enough history", () => {
    expect(ci.sma([1, 2, 3, 4, 5], 3)).toEqual([null, null, 2, 3, 4]);
    expect(ci.ema([1, 2, 3, 4, 5], 3)).toEqual([null, null, 2, 3, 4]); // seeded by SMA(3)=2, alpha 0.5: 4*0.5+2*0.5=3, 5*0.5+3*0.5=4
  });
  it("Bollinger bands use the population deviation; RSI is 100 on a rising series and 0 on a falling one (Wilder)", () => {
    const b = ci.bollinger([2, 4, 4, 4, 5, 5, 7, 9], 8, 2); expect(b.middle.at(-1)).toBe(5); expect(b.upper.at(-1)).toBe(9); expect(b.lower.at(-1)).toBe(1); // sd = 2
    const up = Array.from({ length: 20 }, (_, i) => i + 1), dn = up.map((x) => 21 - x);
    expect(ci.rsi(up, 14)[13]).toBeNull(); expect(ci.rsi(up, 14)[14]).toBe(100); expect(ci.rsi(dn, 14).at(-1)).toBe(0);
  });
  it("no look-ahead: a value at bar i never changes when later bars are added", () => {
    const cs = Array.from({ length: 80 }, (_, i) => bar(i, 100 + Math.sin(i / 5) * 3)), a = ci.indicators(cs.slice(0, 60)), b = ci.indicators(cs);
    for (const k of Object.keys(a) as Array<keyof typeof a>) expect(b[k].slice(0, 60), k).toEqual(a[k]);
  });
  it("MACD = EMA12 - EMA26, its signal and histogram start only when defined; ATR and VWAP behave", () => {
    const cs = Array.from({ length: 60 }, (_, i) => bar(i, 100 + i)), x = ci.indicators(cs);
    expect(x.macd[24]).toBeNull(); expect(x.macd[25]).not.toBeNull(); expect(x.macdSignal[32]).toBeNull(); expect(x.macdSignal[33]).not.toBeNull();
    expect(x.atr14[14]).toBe(2); // every true range is 2 (high-low 2; gaps of 1 never exceed it)
    expect(x.vwap[0]).toBe(100); expect(ci.vwap([{ ...bar(0, 100), v: null }])).toEqual([null]); // no volume, no VWAP
    const nextDay = { ...bar(0, 50), t: "2031-01-07T03:45:00.000Z" }; expect(ci.vwap([bar(0, 100), nextDay]).at(-1)).toBe(50); // anchored per IST day
  });
  it("support and resistance from fractal pivots, clustered, strongest first", () => {
    const closes = [10, 12, 15, 12, 10, 8, 10, 12, 15.2, 12, 10, 8.1, 10, 12, 14, 12, 10], cs = closes.map((c, i) => bar(i, c, c, c + 0.2, c - 0.2));
    const lv = ci.levels(cs); expect(lv.slice(0, 2).map((l) => [l.kind, l.touches]).sort()).toEqual([["RESISTANCE", 2], ["SUPPORT", 2]]); // a tie on touches: the more recent level first
    expect(lv.find((l) => l.kind === "RESISTANCE")!.price).toBeCloseTo(15.3, 6); expect(lv.find((l) => l.kind === "SUPPORT")!.price).toBeCloseTo(7.85, 6); // the cluster's average pivot
  });
  it("timeframe aggregation: open of the first, extremes over the group, close of the last, summed volume; a partial last group is flagged", () => {
    const at = (i: number) => new Date(Date.UTC(2031, 0, 6, 4, 0) + i * 900_000).toISOString(); // aligned to the hour, so the first four bars form one hourly bar
    const cs = [bar(0, 10, 9, 12, 8), bar(1, 11, 10, 13, 9), bar(2, 12, 11, 14, 7), bar(3, 13, 12, 15, 10), bar(4, 14)].map((b, i) => ({ ...b, t: at(i) }));
    const r = ci.aggregate(cs, 900, 4); expect(r.bars[0]).toMatchObject({ o: 9, h: 15, l: 7, c: 13, v: 400 }); expect(r.partialLast).toBe(true); expect(r.bars).toHaveLength(2);
  });
});

import { excursion } from "../../../packages/quant/src/replay";
import { prepareSeries } from "../../../packages/quant/src/types";
describe("replay excursion (MFE / MAE in R)", () => {
  it("measures from entry to exit on highs and lows, in units of the initial risk; null without positive risk", () => {
    const s = prepareSeries("NSE:ACME", 900, [0, 1, 2].map((i) => ({ t: new Date(Date.UTC(2031, 0, 6, 4, i * 15)).toISOString(), o: "100", h: ["101", "104", "102"][i]!, l: ["99", "97", "98"][i]!, c: "100" })));
    expect(excursion(s, 0, 2, 100, 98, true)).toEqual({ mfeR: 2, maeR: 1.5 }); // high 104: +4 = 2R; low 97: -3 = 1.5R
    expect(excursion(s, 0, 2, 100, 102, false)).toEqual({ mfeR: 1.5, maeR: 2 });
    expect(excursion(s, 0, 2, 100, 100, true)).toBeNull();
  });
});
