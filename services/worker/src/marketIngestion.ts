/**
 * Phase C (MD-06, MD-08): the worker's STORED market-data ingestion, OFF BY DEFAULT. Two sources may be switched on, each by its own explicit setting:
 *
 *   TWINS_MARKET_STORE_OWNER_FEED_BARS=on   keeps the owner feed's COMPLETED 15-minute bars (the `owner-feed.ohlc.json` file the hub's refresh button writes; no provider call) in
 *                                           `market_observations` under the document's own source name (`kite-owner-feed`). File: TWINS_OWNER_FEED_BARS_FILE, else the worker's
 *                                           `TWINS_AGENT_OHLC_PROVIDER=reload:<path>`. OWNER DECISION: the owner feed was designed transient (licensing; see packages/providers/src/ownerFeedBars.ts).
 *   TWINS_MARKET_INGEST_UPSTOX=on           requests Upstox 15-minute candles (an EXTERNAL call) for the indices whose Upstox key the canonical registry marks VERIFIED (none today), with the
 *                                           access token read from TWINS_UPSTOX_TOKEN_FILE (an absolute, private 0600 file of this user, re-read on every run). Source name `upstox`.
 *
 * Both go through the existing pipeline (`runIngestionJob` + `ingestMarketBars`: jobs row, provider health, validation, de-duplication, conflict flag), so a second stored source lets stored
 * reconciliation compare two providers. Anything other than unset, empty, `off` or `on` stops the worker at start-up: a typo never silently enables an external call.
 */
import { lstatSync, readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { CANONICAL_INDICES } from "@twins/shared";
import { ingestMarketBars, runIngestionJob, type Db } from "@twins/ingestion";
import { UpstoxMarketDataProvider, UPSTOX_PROVIDER_NAME } from "@twins/adapter-market";
import { OwnerFeedBarsProvider, OWNER_FEED_BARS_PROVIDER } from "@twins/providers";
import type { MarketDataProvider } from "@twins/types";

export const MARKET_INGESTION_ENV = { ownerFeedBars: "TWINS_MARKET_STORE_OWNER_FEED_BARS", ownerFeedBarsFile: "TWINS_OWNER_FEED_BARS_FILE", upstox: "TWINS_MARKET_INGEST_UPSTOX", upstoxTokenFile: "TWINS_UPSTOX_TOKEN_FILE" } as const;
/** How often an enabled source is ingested, and how far back each run asks (covers a long weekend; re-reading is idempotent: same key and values = duplicate). */
export const MARKET_INGESTION_INTERVAL_MS = 15 * 60_000;
export const MARKET_INGESTION_LOOKBACK_MS = 5 * 86_400_000;
/** The stored identity of each index ("EXCHANGE:SYMBOL" of the `instruments` row the owner feed uses) -> its canonical id (the same map as the API's FEED_INSTRUMENTS). */
export const STORED_INDEX_IDENTITY: Readonly<Record<string, string>> = { "NSE:NIFTY": "NSE:NIFTY 50", "NSE:BANKNIFTY": "NSE:NIFTY BANK", "BSE:SENSEX": "BSE:SENSEX" };

export class MarketIngestionConfigError extends Error { constructor(m: string) { super(m); this.name = "MarketIngestionConfigError"; } }
export interface MarketIngestionConfig { ownerFeedBars: { file: string } | null; upstox: { tokenFile: string; keys: Record<string, string> } | null }

const onOff = (env: Record<string, string | undefined>, name: string): boolean => {
  const v = env[name];
  if (v === undefined || v === "" || v === "off") return false;
  if (v === "on") return true;
  throw new MarketIngestionConfigError(`${name} must be off or on`);
};
/** The Upstox keys of the VERIFIED canonical indices only, keyed by stored identity. Unverified keys are never requested. */
export function verifiedUpstoxKeys(indices = CANONICAL_INDICES): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [stored, canonical] of Object.entries(STORED_INDEX_IDENTITY)) { const u = indices.find((i) => i.id === canonical)?.providers.upstox; if (u?.verified) out[stored] = u.key; }
  return out;
}

export function loadMarketIngestionConfig(env: Record<string, string | undefined>, indices = CANONICAL_INDICES): MarketIngestionConfig {
  let ownerFeedBars: MarketIngestionConfig["ownerFeedBars"] = null, upstox: MarketIngestionConfig["upstox"] = null;
  if (onOff(env, MARKET_INGESTION_ENV.ownerFeedBars)) {
    const explicit = env[MARKET_INGESTION_ENV.ownerFeedBarsFile], reload = env["TWINS_AGENT_OHLC_PROVIDER"]?.startsWith("reload:") ? env["TWINS_AGENT_OHLC_PROVIDER"].slice("reload:".length) : undefined;
    const file = explicit || reload;
    if (!file || !isAbsolute(file)) throw new MarketIngestionConfigError(`${MARKET_INGESTION_ENV.ownerFeedBars}=on needs an absolute ${MARKET_INGESTION_ENV.ownerFeedBarsFile} (or TWINS_AGENT_OHLC_PROVIDER=reload:<path>)`);
    ownerFeedBars = { file };
  }
  if (onOff(env, MARKET_INGESTION_ENV.upstox)) {
    const tokenFile = env[MARKET_INGESTION_ENV.upstoxTokenFile];
    if (!tokenFile || !isAbsolute(tokenFile)) throw new MarketIngestionConfigError(`${MARKET_INGESTION_ENV.upstox}=on needs an absolute ${MARKET_INGESTION_ENV.upstoxTokenFile}`);
    upstox = { tokenFile, keys: verifiedUpstoxKeys(indices) };
  }
  return { ownerFeedBars, upstox };
}

/** Reads the access token from a private file: a regular file (never a symlink), owned by this user, not readable by group or others. Null otherwise; the value is never logged. */
export function readPrivateToken(path: string): string | null {
  try {
    const st = lstatSync(path);
    if (st.isSymbolicLink() || !st.isFile() || (st.mode & 0o077) !== 0) return null;
    if (typeof process.getuid === "function" && st.uid !== process.getuid()) return null;
    const t = readFileSync(path, "utf8").trim();
    return /^[A-Za-z0-9._-]{20,2048}$/.test(t) ? t : null;
  } catch { return null; }
}

export interface MarketIngestionTarget { provider: MarketDataProvider; providerName: string; instruments: Array<{ symbol: string; exchange: string; timeframe: string }> }
/** The providers and instruments an enabled configuration ingests (empty when everything is off). `fetch` and `readFile` are seams for fixtures. */
export function marketIngestionTargets(cfg: MarketIngestionConfig, seams: { fetch?: typeof fetch; read?: (p: string) => string; token?: (p: string) => string | null; now?: () => Date } = {}): MarketIngestionTarget[] {
  const out: MarketIngestionTarget[] = [];
  if (cfg.ownerFeedBars) {
    const p = new OwnerFeedBarsProvider({ file: cfg.ownerFeedBars.file, ...(seams.read ? { read: seams.read } : {}), ...(seams.now ? { now: seams.now } : {}) });
    out.push({ provider: p, providerName: OWNER_FEED_BARS_PROVIDER, instruments: [] }); // resolved from the file at each run
  }
  if (cfg.upstox && Object.keys(cfg.upstox.keys).length > 0) {
    const tokenFile = cfg.upstox.tokenFile, readToken = seams.token ?? readPrivateToken;
    const p = new UpstoxMarketDataProvider({ keys: cfg.upstox.keys, accessToken: async () => readToken(tokenFile), ...(seams.fetch ? { fetch: seams.fetch } : {}), ...(seams.now ? { now: seams.now } : {}) });
    out.push({ provider: p, providerName: UPSTOX_PROVIDER_NAME, instruments: Object.keys(cfg.upstox.keys).map((k) => { const [exchange, symbol] = k.split(":") as [string, string]; return { exchange, symbol, timeframe: "15m" }; }) });
  }
  return out;
}

export interface MarketIngestionRun { provider: string; instrument: string; timeframe: string; status: "succeeded" | "failed"; inserted: number; duplicates: number; conflicts: number; rejectedInvalid: number }
/** One run over every target: one ingestion job per instrument and timeframe. A failure of one is recorded (jobs, provider health) and does not stop the others. */
export async function runMarketIngestionOnce(db: Db, targets: readonly MarketIngestionTarget[], now: Date, sleep?: (ms: number) => Promise<void>): Promise<MarketIngestionRun[]> {
  const runs: MarketIngestionRun[] = [], from = new Date(now.getTime() - MARKET_INGESTION_LOOKBACK_MS);
  for (const t of targets) {
    let instruments = t.instruments;
    if (t.provider instanceof OwnerFeedBarsProvider) {
      try { instruments = t.provider.read().series.map((s) => ({ exchange: s.exchange, symbol: s.symbol, timeframe: s.timeframe })); } catch { instruments = []; runs.push({ provider: t.providerName, instrument: "-", timeframe: "-", status: "failed", inserted: 0, duplicates: 0, conflicts: 0, rejectedInvalid: 0 }); }
    }
    for (const i of instruments) {
      const out = await runIngestionJob(db, {
        jobType: "market_bars", queueName: "market_queue", providerName: t.providerName, providerType: "market", payload: { instrument: `${i.exchange}:${i.symbol}`, timeframe: i.timeframe, phase: "phase-c-stored-ingestion" }, ...(sleep ? { sleep } : {}),
        execute: () => ingestMarketBars(db, t.provider, { instrument: { symbol: i.symbol, exchange: i.exchange }, timeframe: i.timeframe, from, to: now }, { instrumentType: "index" }),
      });
      runs.push({ provider: t.providerName, instrument: `${i.exchange}:${i.symbol}`, timeframe: i.timeframe, status: out.status, inserted: out.result?.inserted ?? 0, duplicates: out.result?.duplicates ?? 0, conflicts: out.result?.conflicts ?? 0, rejectedInvalid: out.result?.rejectedInvalid ?? 0 });
    }
  }
  return runs;
}

/** Starts the periodic ingestion when something is enabled; returns a stop function (a no-op when nothing is). The timer never keeps the process alive; one run at a time. */
export function startMarketIngestion(db: Db, cfg: MarketIngestionConfig, log: { info: (e: string, f?: Record<string, unknown>) => void; warn: (e: string, f?: Record<string, unknown>) => void }): () => void {
  const targets = marketIngestionTargets(cfg);
  if (cfg.upstox && Object.keys(cfg.upstox.keys).length === 0) log.warn("worker.market_ingestion.upstox_no_verified_keys", { note: "no index has a verified Upstox key; nothing is requested" });
  if (targets.length === 0) { log.info("worker.market_ingestion.off", { settings: Object.values(MARKET_INGESTION_ENV) }); return () => undefined; }
  let running = false;
  const tick = async (): Promise<void> => {
    if (running) return; running = true;
    try { const runs = await runMarketIngestionOnce(db, targets, new Date()); log.info("worker.market_ingestion.run", { runs: runs.length, inserted: runs.reduce((a, r) => a + r.inserted, 0), failed: runs.filter((r) => r.status === "failed").length }); }
    catch (e) { log.warn("worker.market_ingestion.failed", { error: e instanceof Error ? e.name : "Error" }); }
    finally { running = false; }
  };
  log.info("worker.market_ingestion.on", { providers: targets.map((t) => t.providerName), intervalMs: MARKET_INGESTION_INTERVAL_MS });
  void tick();
  const timer = setInterval(() => void tick(), MARKET_INGESTION_INTERVAL_MS); timer.unref?.();
  return () => clearInterval(timer);
}
