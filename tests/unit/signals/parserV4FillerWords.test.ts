/**
 * Parser telegram-regex-v4 (26 Nov 2026): a BUY/SELL directive whose "symbol" is a filler word names no instrument, so no signal is created and no
 * instrument is invented. On the persistent instance, v3 read a real channel message of the shape "…\n\nBuy only above <price>" as the equity symbol
 * ONLY (twice), created an instrument for it and sent a market-data request for it. Every text below is SYNTHETIC (the real message is not copied).
 */
import { describe, expect, it } from "vitest";
import { analyzeTelegramText, analyzeTelegramTextV3, DIRECTIVE_FILLER_WORDS, isDirectiveFillerWord, SHIPPED_TELEGRAM_PARSERS, TELEGRAM_PARSER_VERSION } from "../../../packages/signals/src/index";

const SHAPE_OF_THE_REAL_MESSAGE = "Please wait for the buying level\n\nBuy only above 123";

describe("parser v4: filler words are never instruments", () => {
  it("the message that became the equity 'ONLY' under v3 is no signal under v4, with a reason", () => {
    expect(analyzeTelegramTextV3(SHAPE_OF_THE_REAL_MESSAGE)).toMatchObject({ kind: "signal", signal: { symbol: "ONLY", direction: "buy" } }); // the defect, kept for reparse
    expect(analyzeTelegramText(SHAPE_OF_THE_REAL_MESSAGE)).toEqual({ kind: "none", reason: "no_instrument" });
  });
  it("other directive wording without an instrument is no signal either", () => {
    for (const t of ["Sell now", "BUY ABOVE 120 SL 110 TGT 140", "buy at 250", "Buy on dips near 400", "SELL HALF QTY", "Buy more", "Exit all", "buy cmp 99"]) {
      expect(analyzeTelegramText(t), t).toMatchObject({ kind: "none" });
    }
  });
  it("a real equity directive is unchanged", () => {
    const t = "BUY RELIANCE @ 2500 SL 2450 TGT 2600 2650";
    expect(analyzeTelegramText(t)).toEqual(analyzeTelegramTextV3(t));
    expect(analyzeTelegramText(t)).toMatchObject({ kind: "signal", signal: { symbol: "RELIANCE", direction: "buy", entryPrice: 2500, stopLoss: 2450, targets: [2600, 2650] } });
  });
  it("options claims, result reports and genuinely ambiguous messages are exactly as in v3", () => {
    for (const t of ["BUY NIFTY 24500 CE ABOVE 120 SL 100 TGT 150", "NIFTY 24500 CE PROFIT BOOKED", "BUY TCS @ 3500 SL 3400 TGT 3600 and BUY INFY @ 1500 SL 1450 TGT 1550", "hello"]) {
      expect(analyzeTelegramText(t), t).toEqual(analyzeTelegramTextV3(t));
    }
  });
  it("a message whose every directive is a filler word is no signal (not 'ambiguous')", () => {
    expect(analyzeTelegramTextV3("Buy only above 99. Buy now")).toMatchObject({ kind: "ambiguous" });
    expect(analyzeTelegramText("Buy only above 99. Buy now")).toEqual({ kind: "none", reason: "no_instrument" });
  });
  it("is the current version; every earlier version stays shipped for explicit reparse", () => {
    expect(TELEGRAM_PARSER_VERSION).toBe("telegram-regex-v4");
    expect(Object.keys(SHIPPED_TELEGRAM_PARSERS).sort()).toEqual(["telegram-regex-v1", "telegram-regex-v2", "telegram-regex-v3", "telegram-regex-v4"]);
  });
  it("the filler list is plain words, case-insensitive, and names no supported index underlying", () => {
    for (const w of DIRECTIVE_FILLER_WORDS) expect(w, w).toMatch(/^[A-Z][A-Z-]*$/);
    expect(isDirectiveFillerWord("only")).toBe(true);
    for (const u of ["NIFTY", "BANKNIFTY", "SENSEX", "RELIANCE", "TCS", "INFY"]) expect(isDirectiveFillerWord(u), u).toBe(false);
  });
});
