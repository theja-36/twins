import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { loadConfig, parseAppEnv } from "../../packages/config/src/index";

const REQUIRED = {
  DATABASE_URL: "postgresql://user:pass@localhost:5432/twins_test",
  REDIS_URL: "redis://localhost:6379",
};

describe("loadConfig safety defaults", () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...REQUIRED };
  });

  afterEach(() => {
    process.env = { ...savedEnv };
  });

  it("defaults to paper trading mode and live trading disabled", () => {
    const config = loadConfig();
    expect(config.tradingMode).toBe("paper");
    expect(config.liveTradingEnabled).toBe(false);
  });

  it("treats any non-'true' LIVE_TRADING value as false", () => {
    for (const value of ["1", "yes", "TRUE", "", "maybe"]) {
      process.env.LIVE_TRADING = value;
      expect(loadConfig().liveTradingEnabled).toBe(false);
    }
  });

  it("rejects LIVE_TRADING=true unless TRADING_MODE=live", () => {
    process.env.LIVE_TRADING = "true";
    process.env.TRADING_MODE = "paper";
    expect(() => loadConfig()).toThrow(/Configuration conflict/);
  });

  it("allows LIVE_TRADING=true only when TRADING_MODE=live", () => {
    process.env.LIVE_TRADING = "true";
    process.env.TRADING_MODE = "live";
    const config = loadConfig();
    expect(config.liveTradingEnabled).toBe(true);
    expect(config.tradingMode).toBe("live");
  });

  it("throws when DATABASE_URL is missing", () => {
    delete process.env.DATABASE_URL;
    expect(() => loadConfig()).toThrow(/DATABASE_URL/);
  });

  it("throws when REDIS_URL is missing", () => {
    delete process.env.REDIS_URL;
    expect(() => loadConfig()).toThrow(/REDIS_URL/);
  });

  it("falls back to paper for an unrecognized trading mode", () => {
    process.env.TRADING_MODE = "yolo";
    expect(loadConfig().tradingMode).toBe("paper");
  });

  it("refuses an unrecognized APP_ENV instead of silently becoming development (security review finding 2)", () => {
    process.env.APP_ENV = "not-a-real-env";
    expect(() => loadConfig()).toThrow(/APP_ENV must be/);
    process.env.APP_ENV = "prod";
    expect(() => loadConfig()).toThrow(/APP_ENV must be/);
  });

  it("an unset APP_ENV is development locally but refused under NODE_ENV=production", () => {
    expect(parseAppEnv(undefined, "test")).toBe("development");
    expect(parseAppEnv("", undefined)).toBe("development");
    expect(() => parseAppEnv(undefined, "production")).toThrow(/APP_ENV is required/);
    expect(parseAppEnv("staging", "production")).toBe("staging");
  });
});
