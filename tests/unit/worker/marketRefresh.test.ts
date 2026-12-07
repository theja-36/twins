/** 26 Nov 2026: the equity-signal path's Yahoo Finance refresh is OFF unless TWINS_SIGNAL_MARKET_REFRESH is exactly "yahoo"; anything else stops the worker. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadSignalMarketRefresh, SignalMarketRefreshConfigError } from "../../../services/worker/src/marketRefresh";

describe("signal market refresh switch", () => {
  it("is off by default and when empty or off", () => {
    for (const v of [undefined, "", "off"]) expect(loadSignalMarketRefresh({ TWINS_SIGNAL_MARKET_REFRESH: v })).toBe("off");
    expect(loadSignalMarketRefresh({})).toBe("off");
  });
  it("is on only for exactly 'yahoo'", () => {
    expect(loadSignalMarketRefresh({ TWINS_SIGNAL_MARKET_REFRESH: "yahoo" })).toBe("yahoo");
  });
  it("refuses anything else (a typo must never enable an external call silently)", () => {
    for (const v of ["Yahoo", "on", "true", "1", " yahoo", "yahoo "]) expect(() => loadSignalMarketRefresh({ TWINS_SIGNAL_MARKET_REFRESH: v }), v).toThrow(SignalMarketRefreshConfigError);
  });
  it("the worker gates the Yahoo refresh on it and the launcher never sets it", () => {
    const worker = readFileSync(new URL("../../../services/worker/src/index.ts", import.meta.url), "utf8");
    expect(worker).toMatch(/if \(marketRefresh !== "yahoo"\) log\.info\("worker\.market_context\.refresh_disabled"/);
    expect(worker).toMatch(/const defaultSignalMarketRefresh = loadSignalMarketRefresh\(process\.env\)/);
    expect(readFileSync(new URL("../../../tools/local-persistent/twins-local.sh", import.meta.url), "utf8")).not.toContain("TWINS_SIGNAL_MARKET_REFRESH");
  });
});
