export type AppEnv = "development" | "staging" | "production";
export type TradingMode = "paper" | "shadow" | "live";

export interface TwinsConfig {
  appEnv: AppEnv;
  tradingMode: TradingMode;
  liveTradingEnabled: boolean;
  databaseUrl: string;
  redisUrl: string;
}

function readEnv(name: string): string | undefined {
  return process.env[name];
}

/**
 * Security review 2 Dec 2026 (finding 2): "development" switches off the database role-separation checks, so it must never be reached by accident.
 * A value that is set but not one of the three (a typo such as "prod") is refused instead of silently becoming development.
 * Phase C SE-09 (2 Dec 2026): an unset APP_ENV means development ONLY when NODE_ENV says so explicitly ("development" or "test", as `npm run dev`, vitest and CI set it). With NODE_ENV unset, or
 * any other value (production included), an unset APP_ENV is refused: development is never the result of two variables both being missing.
 */
export const APP_ENV_DEFAULT_NODE_ENVS: readonly string[] = ["development", "test"];
export function parseAppEnv(raw: string | undefined, nodeEnv: string | undefined = process.env["NODE_ENV"]): AppEnv {
  if (raw === "development" || raw === "staging" || raw === "production") {
    return raw;
  }
  if (raw === undefined || raw === "") {
    if (nodeEnv === undefined || !APP_ENV_DEFAULT_NODE_ENVS.includes(nodeEnv)) throw new Error(`APP_ENV is required when NODE_ENV is ${nodeEnv === undefined || nodeEnv === "" ? "not set" : nodeEnv === "production" ? "production" : "not development or test"} (development, staging or production).`);
    return "development";
  }
  throw new Error("APP_ENV must be development, staging or production.");
}

function parseTradingMode(raw: string | undefined): TradingMode {
  if (raw === "paper" || raw === "shadow" || raw === "live") {
    return raw;
  }
  return "paper";
}

/**
 * LIVE_TRADING must be the literal string "true", set explicitly.
 * Any missing, malformed, or ambiguous value resolves to false.
 * This is the system's default-safe posture (spec section 40).
 */
function parseLiveTrading(raw: string | undefined): boolean {
  return raw === "true";
}

export function loadConfig(): TwinsConfig {
  const appEnv = parseAppEnv(readEnv("APP_ENV"));
  const tradingMode = parseTradingMode(readEnv("TRADING_MODE"));
  const liveTradingEnabled = parseLiveTrading(readEnv("LIVE_TRADING"));

  // Owner decision, 5 Dec 2026: LIVE_TRADING=true is the per-trader live MASTER SWITCH (packages/config/src/liveGuard.ts). The process mode stays
  // paper (the paper engine keeps running for every paper trader); a live order is possible only for a trader who meets every activation condition
  // (packages/brokers/src/activation.ts). The former rule "LIVE_TRADING=true requires TRADING_MODE=live" is withdrawn: TRADING_MODE=live is refused
  // by the shared guard at every process entry.

  const databaseUrl = readEnv("DATABASE_URL");
  const redisUrl = readEnv("REDIS_URL");
  if (!databaseUrl) throw new Error("DATABASE_URL is required.");
  if (!redisUrl) throw new Error("REDIS_URL is required.");

  return {
    appEnv,
    tradingMode,
    liveTradingEnabled,
    databaseUrl,
    redisUrl,
  };
}

export * from "./liveGuard.js";
