import { describe, expect, it } from "vitest";
import { exactTitle, formatDecimal, formatIst, formatMoney, formatPrice, formatQty, isDecimalString, roundDecimalString, signOf } from "./format";

describe("display formatting (string handling only; no arithmetic)", () => {
  it("groups Indian-style from the exact string", () => {
    expect(formatDecimal("1100920.00")).toBe("11,00,920.00"); expect(formatDecimal("999")).toBe("999"); expect(formatDecimal("1000")).toBe("1,000"); expect(formatDecimal("12345678.9")).toBe("1,23,45,678.9"); expect(formatDecimal("0.0001")).toBe("0.0001");
  });
  it("keeps every digit of a long decimal (no float rounding)", () => { expect(formatDecimal("123456789012345678.123456789")).toBe("1,23,45,67,89,01,23,45,678.123456789"); });
  it("negative values use a true minus sign", () => { expect(formatDecimal("-2260.00")).toBe("−2,260.00"); expect(formatMoney("-310.5")).toBe("−₹ 310.50"); }); // money shows two decimals (design system v3)
  it("money carries the rupee symbol; other currencies their code", () => { expect(formatMoney("1100920.00")).toBe("₹ 11,00,920.00"); expect(formatMoney("5", "USD")).toBe("USD 5.00"); });
  it("numbers from the wire are formatted without arithmetic", () => { expect(formatDecimal(700)).toBe("700"); expect(formatDecimal(1481.2)).toBe("1,481.2"); });
  it("anything that is not a plain decimal is shown as unavailable, never guessed", () => { for (const v of ["", "abc", "1e5", "1,000", "NaN", "Infinity", "--1", "1.", ".5", null, undefined]) expect(formatDecimal(v as never), String(v)).toBe("—"); expect(formatMoney(null)).toBe("—"); });
  it("sign comes from the characters: -0.00 and 0.00 are flat", () => { expect(signOf("3810.00")).toBe("gain"); expect(signOf("-2260.00")).toBe("loss"); expect(signOf("0.00")).toBe("flat"); expect(signOf("-0.00")).toBe("flat"); expect(signOf("x")).toBe("flat"); expect(signOf(null)).toBe("flat"); });
  it("isDecimalString", () => { expect(isDecimalString("12.50")).toBe(true); expect(isDecimalString(12.5)).toBe(false); });
  it("timestamps show IST", () => { expect(formatIst("2031-01-06T05:00:00Z")).toContain("10:30"); expect(formatIst("2031-01-06T05:00:00Z")).toContain("IST"); expect(formatIst("junk")).toBe("—"); expect(formatIst(null)).toBe("—"); });
});

describe("two-decimal display (design system v3): money and prices round to two places on the digits, quantities keep every significant digit, the source is never changed", () => {
  it("rounds half away from zero on the digits, with carries, and pads short values", () => {
    expect(roundDecimalString("100.0500000000000000")).toBe("100.05"); expect(roundDecimalString("100.005")).toBe("100.01"); expect(roundDecimalString("99.995")).toBe("100.00"); expect(roundDecimalString("9.999")).toBe("10.00");
    expect(roundDecimalString("-2.345")).toBe("-2.35"); expect(roundDecimalString("-0.004")).toBe("0.00"); expect(roundDecimalString("5")).toBe("5.00"); expect(roundDecimalString("12.5")).toBe("12.50"); expect(roundDecimalString("abc")).toBe("abc");
    expect(roundDecimalString("123456789012345678.125")).toBe("123456789012345678.13"); // far beyond float precision: still exact digits
  });
  it("money and prices show two decimals; quantities trim trailing zeros only", () => {
    expect(formatMoney("1100920")).toBe("₹ 11,00,920.00"); expect(formatMoney("-310.5")).toBe("−₹ 310.50"); expect(formatPrice("100.05000000")).toBe("100.05"); expect(formatPrice(95)).toBe("95.00");
    expect(formatQty("4500.00000000")).toBe("4,500"); expect(formatQty("2.50")).toBe("2.5"); expect(formatQty("0.000")).toBe("0"); expect(formatQty("1250")).toBe("1,250"); expect(formatPrice(null)).toBe("—"); expect(formatQty("x")).toBe("—");
  });
  it("names the exact source value whenever the display differs from it, and only then", () => {
    expect(exactTitle("100.0500000000000000", formatPrice("100.0500000000000000"))).toBe("Exact value 100.0500000000000000"); expect(exactTitle("100.05", "100.05")).toBeUndefined();
    expect(exactTitle("2500000", formatMoney("2500000"))).toBe("Exact value 25,00,000"); expect(exactTitle("2500000.00", formatMoney("2500000.00"))).toBeUndefined(); expect(exactTitle("-310.50", formatMoney("-310.50"))).toBeUndefined(); expect(exactTitle(null, "—")).toBeUndefined();
  });
});
