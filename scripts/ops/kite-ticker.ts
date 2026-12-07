/**
 * The Kite market-data feed process (P0-3). READY BUT OFF: nothing starts it (compose profile `kite`, no timer enables it) until the owner decides to buy the Connect plan and approves a live run.
 *
 *   kite-ticker check-config     validates everything offline and prints a redacted summary (names and booleans, never values). No network. Exit 0, or 2 (configuration), 3 (plan is not
 *                                `connect`), 4 (no usable stored token).
 *   kite-ticker run              the market-day loop: sleeps outside the feed window (weekdays, 08:55-15:40 IST minus configured holidays), then loads the instruments dump and the index candles
 *                                (REST), connects the WebSocket ticker, and publishes one strict snapshot generation per interval (all-or-nothing). Stops when the token is rejected (exit 5).
 *
 * Reads: TWINS_KITE_API_KEY, TWINS_KITE_TOKEN_FILE (the 0600 file written by kite-login), TWINS_KITE_PLAN (must be `connect`), TWINS_KITE_HOLIDAYS, TWINS_KITE_UNDERLYINGS (default NIFTY,BANKNIFTY,SENSEX),
 * TWINS_KITE_OPTION_EXPIRIES (1-3, default 1), TWINS_KITE_EXPORT_INTERVAL_SECONDS (10-600, default 60 - UNAPPROVED), the wiring names of packages/kite, and TWINS_AGENT_SNAPSHOT_DIR /
 * TWINS_AGENT_SNAPSHOT_REQUIRED (where the generation is published). The shared live-trading guard runs first. Read-only: no order, GTT or portfolio path can be sent.
 *
 * Phase C (MD-05): `TWINS_KITE_TICKER_MODE=persistent` connects the ticker to the persistent instance's REAL inputs instead of the stand-alone ones above:
 *   - the token is the FEED OWNER's Kite connection in the Integration Hub (`TWINS_MARKET_FEED_OWNER`; read-only, `kite-ticker-hub.ts`), not the `kite-login` token file; the API key is that
 *     connection's own `api_key`, so TWINS_KITE_API_KEY / TWINS_KITE_TOKEN_FILE are not read;
 *   - each strict, all-or-nothing generation is published into `$TWINS_OWNER_FEED_DIR/ticker-generation`, and ONLY after it is published complete are its quote documents copied (each file
 *     atomically) to the files the worker and API already read: owner-feed.{instrument-reference,last-price,quotes,option-quotes,option-chain}.json. The 15-minute bars
 *     (owner-feed.ohlc.json) stay with the hub's "Refresh my market feed" button: the ticker loads its candles once a day, so it never writes them;
 *   - OFF BY DEFAULT: `run` refuses (exit 6) unless `TWINS_KITE_TICKER_ENABLED=true` (owner decision D23, continuous feed). `check-config` works either way and makes no Kite call.
 *   - a rejected token is never removed from the hub: the ticker stops (exit 5) and the owner signs in again in the hub.
 */
import { closeSync, fsyncSync, openSync, renameSync, rmSync, writeSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import { loadAgentRulesConfig } from "../../packages/agents/src/agents/rules";
import { loadSnapshotConfig } from "../../packages/agents/src/snapshots";
import { enforceLiveTradingGuard } from "../../packages/config/src/liveGuard";
import {
  DEFAULT_FEED, KiteClient, KiteRuntimeRecorder, assessKiteReadiness, emptyRuntime, writeRuntimeStatus, KiteError, KiteFeedService, KiteTicker, KiteTokenStore, Session, SUPPORTED_UNDERLYINGS, builtinWebSocketFactory, getCandles, loadKiteConfig, loadKitePlan,
  loadKiteWiringConfig, loadMarketHours, marketState, publishGeneration, runFeedLoop, sleepUnlessStopped, websocketSource,
  type FeedLoopDeps, type KiteInstrument, type KiteUnderlying, type LoopEnd, type QuoteSource, type WsFactory, type ExportResult, type PublishResult,
} from "../../packages/kite/src/index";
import type { SnapshotConfig } from "../../packages/agents/src/snapshots";
import { DEFAULT_TOKEN_FILE } from "./kite-login";
import { hubTokenReader, type HubTokenReader } from "./kite-ticker-hub";

/** Phase C (MD-05): where the ticker takes its token and writes its output. `standalone` (default) is the behaviour above, unchanged. */
export const TICKER_MODE_ENV = "TWINS_KITE_TICKER_MODE";
/** Phase C (MD-05): the explicit switch for `run` in persistent mode. OFF unless exactly `true` (owner decision D23). */
export const TICKER_ENABLED_ENV = "TWINS_KITE_TICKER_ENABLED";
/** The generation directory inside the persistent feed directory, and the documents copied to the owner-feed files after a complete generation. */
export const PERSISTENT_GENERATION_SUBDIR = "ticker-generation";
export const PERSISTENT_MIRROR_KINDS = ["instrument-reference", "last-price", "quotes", "option-quotes", "option-chain"] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Writes one file atomically (private temp file in the same directory, fsync, rename), readable by the service account only: the rule the hub's own feed writer follows. */
function writeAtomic(dir: string, name: string, text: string): void {
  const tmp = join(dir, `.${name}.${randomBytes(6).toString("hex")}.tmp`);
  const fd = openSync(tmp, "wx", 0o600);
  try { const b = Buffer.from(text); let off = 0; while (off < b.length) off += writeSync(fd, b, off, b.length - off); fsyncSync(fd); }
  catch (e) { closeSync(fd); rmSync(tmp, { force: true }); throw e; }
  closeSync(fd);
  renameSync(tmp, join(dir, name));
}
/** Publishes the generation strictly; only a generation published COMPLETE is copied to the owner-feed files the persistent instance reads. Returns how many files were copied. */
export function publishAndMirror(feedDir: string, cfg: SnapshotConfig, result: ExportResult, opts: { now: Date; requireComplete: boolean }, log: (e: string, f?: Record<string, unknown>) => void,
  publish: typeof publishGeneration = publishGeneration, write: (dir: string, name: string, text: string) => void = writeAtomic): PublishResult {
  const r = publish(cfg, result, opts);
  if (!r.published || !r.complete) return r;
  let copied = 0, failed = 0;
  for (const kind of PERSISTENT_MIRROR_KINDS) {
    const doc = result.documents[kind];
    if (doc === undefined || !r.kinds.includes(kind)) continue;
    try { write(feedDir, `owner-feed.${kind}.json`, JSON.stringify(doc)); copied += 1; } catch { failed += 1; }
  }
  log(failed ? "kite.feed.mirror_failed" : "kite.feed.mirrored", { generation: r.generation, copied, failed });
  return r;
}

export interface TickerDeps {
  env: Record<string, string | undefined>;
  out: (line: string) => void;
  err: (line: string) => void;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  fetch?: typeof fetch;
  wsFactory?: WsFactory;
  shouldStop?: () => boolean;
  /** Phase C (MD-05) test seam: the hub token reader used in persistent mode (default: the real reader over DATABASE_URL and the key ring). */
  hubToken?: HubTokenReader;
  /** Test seam: replaces the real loop (which only ever sleeps and calls the service). */
  runLoop?: (deps: FeedLoopDeps) => Promise<LoopEnd>;
  log?: (event: string, fields?: Record<string, unknown>) => void;
}
const USAGE = "usage: kite-ticker check-config | run";
const EXIT = { ok: 0, failed: 1, config: 2, plan: 3, token: 4, authRejected: 5, off: 6 } as const;

function parseUnderlyings(raw: string | undefined): KiteUnderlying[] {
  const list = (raw && raw.trim() ? raw : SUPPORTED_UNDERLYINGS.join(",")).split(",").map((x) => x.trim().toUpperCase()).filter(Boolean);
  if (list.length === 0 || list.some((u) => !(SUPPORTED_UNDERLYINGS as readonly string[]).includes(u)) || new Set(list).size !== list.length) throw new KiteError("CONFIG");
  return list as KiteUnderlying[];
}
function intEnv(raw: string | undefined, def: number, min: number, max: number): number {
  if (raw === undefined || raw === "") return def;
  if (!/^[0-9]{1,5}$/.test(raw) || Number(raw) < min || Number(raw) > max) throw new KiteError("CONFIG");
  return Number(raw);
}

export async function main(argv: string[], deps: TickerDeps): Promise<number> {
  const [cmd, ...rest] = argv;
  if ((cmd !== "check-config" && cmd !== "run") || rest.length > 0) { deps.err(USAGE); return EXIT.config; }
  const now = deps.now ?? (() => new Date());
  const baseLog = deps.log ?? (() => undefined);
  let recorder: KiteRuntimeRecorder | null = null; // Stage 10.1: the feed's own events also fold into the runtime status file the API reads; a failure to record never affects the feed
  const log = (e: string, f?: Record<string, unknown>): void => { baseLog(e, f); try { recorder?.handle(e, f); } catch { /* the status file is evidence, never a dependency */ } };
  let apiKey: string, plan, hours, wiring, snapshotCfg, underlyings, optionExpiries, intervalSeconds, store: KiteTokenStore | null = null, persistent: { feedOwner: string; feedDir: string; enabled: boolean } | null = null;
  try {
    const mode = deps.env[TICKER_MODE_ENV] ?? "";
    if (mode !== "" && mode !== "standalone" && mode !== "persistent") throw new KiteError("CONFIG");
    let env = deps.env;
    if (mode === "persistent") {
      const feedOwner = deps.env["TWINS_MARKET_FEED_OWNER"] ?? "", feedDir = deps.env["TWINS_OWNER_FEED_DIR"] ?? "", sw = deps.env[TICKER_ENABLED_ENV];
      if (!UUID.test(feedOwner) || !isAbsolute(feedDir) || (sw !== undefined && sw !== "" && sw !== "true" && sw !== "false")) throw new KiteError("CONFIG");
      persistent = { feedOwner, feedDir, enabled: sw === "true" };
      env = { ...deps.env, TWINS_AGENT_SNAPSHOT_DIR: join(feedDir, PERSISTENT_GENERATION_SUBDIR) }; // one output location: inside the feed directory the instance reads
      apiKey = "";
    } else apiKey = loadKiteConfig(deps.env).apiKey;
    plan = loadKitePlan(env);
    hours = loadMarketHours(env);
    wiring = loadKiteWiringConfig(loadAgentRulesConfig(env), env);
    if (!env["TWINS_AGENT_SNAPSHOT_DIR"]) throw new KiteError("CONFIG"); // the feed publishes snapshots: a directory is mandatory
    snapshotCfg = loadSnapshotConfig(env);
    underlyings = parseUnderlyings(env["TWINS_KITE_UNDERLYINGS"]);
    optionExpiries = intEnv(env["TWINS_KITE_OPTION_EXPIRIES"], DEFAULT_FEED.optionExpiries, 1, 3);
    intervalSeconds = intEnv(env["TWINS_KITE_EXPORT_INTERVAL_SECONDS"], 60, 10, 600);
    if (!persistent) store = new KiteTokenStore(deps.env["TWINS_KITE_TOKEN_FILE"] || DEFAULT_TOKEN_FILE, now);
  } catch (e) { deps.err(JSON.stringify({ failed: true, stage: "configuration", code: e instanceof KiteError ? e.code : "ERROR" })); return EXIT.config; }

  // persistent mode is OFF by default: `run` refuses before any token is read, any socket is created or any file is touched
  if (persistent && cmd === "run" && !persistent.enabled) { log("kite.feed.ticker_off", { setting: TICKER_ENABLED_ENV }); deps.err(JSON.stringify({ failed: true, code: "TICKER_OFF", setting: TICKER_ENABLED_ENV })); return EXIT.off; }
  if (cmd === "run" && store) {
    const rt = deps.env["TWINS_KITE_RUNTIME_FILE"] || (deps.env["TWINS_PROVIDERS_DIR"] ? `${deps.env["TWINS_PROVIDERS_DIR"]}/kite-runtime.json` : null);
    if (rt && rt.startsWith("/")) { const ready = assessKiteReadiness({ env: deps.env, token: store.status() }); recorder = new KiteRuntimeRecorder(now, (d) => writeRuntimeStatus(rt, d), emptyRuntime(now(), ready)); try { writeRuntimeStatus(rt, recorder.current); } catch { recorder = null; } }
  }
  if (plan !== "connect") { log("kite.feed.plan_restricted", { plan }); deps.err(JSON.stringify({ failed: true, code: "PLAN_RESTRICTED", plan })); return EXIT.plan; }
  let accessToken: string, tokenSummary: Record<string, unknown>;
  if (persistent) {
    const got = await (deps.hubToken ?? hubTokenReader(deps.env, now))(persistent.feedOwner).catch(() => ({ ok: false as const, reason: "store_unavailable" as const }));
    if (!got.ok) { log("kite.session.invalidated", { reason: got.reason, source: "hub" }); deps.err(JSON.stringify({ failed: true, code: "NO_USABLE_TOKEN", reason: got.reason, source: "hub" })); return EXIT.token; }
    apiKey = got.token.apiKey; accessToken = got.token.accessToken; tokenSummary = { present: true, source: "hub" };
  } else {
    const st = store as KiteTokenStore, status = st.status();
    const stored = status.present && !status.advisoryExpired ? st.load(apiKey) : null;
    if (!stored) {
      const reason = !status.present ? status.reason : status.advisoryExpired ? "token_expired" : "token_for_another_key";
      log("kite.session.invalidated", { reason });
      deps.err(JSON.stringify({ failed: true, code: "NO_USABLE_TOKEN", reason }));
      return EXIT.token;
    }
    accessToken = stored.accessToken; tokenSummary = { present: true, ...("advisoryExpiresAt" in status ? { advisoryExpiresAt: status.advisoryExpiresAt } : {}) };
  }
  if (cmd === "check-config") {
    deps.out(JSON.stringify({ ok: true, plan, underlyings, optionExpiries, exportIntervalSeconds: intervalSeconds, marketStateNow: marketState(now(), hours), holidays: hours.holidays.size, token: tokenSummary, snapshotDirConfigured: true, wiringProvenance: wiring.provenance,
      ...(persistent ? { mode: "persistent", enabled: persistent.enabled, mirrors: PERSISTENT_MIRROR_KINDS } : {}) }));
    return EXIT.ok;
  }

  // ── run ──
  const session = new Session(now, (reason) => {
    if (!store) { log("kite.session.invalidated", { reason, source: "hub", hubChanged: false }); return; } // the hub is never written from here: the owner signs in again there
    let cleared = true;
    try { store.clear(); } catch { cleared = false; } // the token directory is mounted read-only here: the file stays, the in-memory token is dropped either way
    log("kite.session.invalidated", { reason, tokenFileCleared: cleared });
  });
  session.setToken(accessToken);
  const client = new KiteClient({ apiKey, session, plan, ...(deps.fetch ? { fetch: deps.fetch } : {}) });
  const holder: { ticker?: KiteTicker; source?: QuoteSource } = {};
  const source: QuoteSource = {
    kind: "websocket", name: "kite-websocket",
    read: (i) => (holder.source ? holder.source.read(i) : { status: "unusable", source: "websocket", reason: "ticker_not_started" }),
  };
  const service = new KiteFeedService({ underlyings, optionExpiries, candleInterval: DEFAULT_FEED.candleInterval, candleLookbackDays: DEFAULT_FEED.candleLookbackDays, wiring }, {
    now, log, snapshotCfg, source,
    fetchInstrumentsCsv: () => client.getText("/instruments"),
    fetchCandles: (i: KiteInstrument, from, to, interval) => getCandles(client, i, { interval, from, to }, now),
    onCatalog: (catalog) => {
      holder.ticker?.dispose();
      holder.ticker = new KiteTicker({ apiKey, session, catalog, plan, factory: deps.wsFactory ?? builtinWebSocketFactory(), log, checkSession: () => client.verifySession(), maxInstruments: 400 });
      holder.source = websocketSource(holder.ticker, { maxAgeMs: wiring.quoteMaxAgeMs });
      holder.ticker.start();
    },
    subscribe: (instruments) => holder.ticker?.subscribe(instruments, "full"),
    ...(persistent ? { publish: (c: SnapshotConfig, r: ExportResult, o: { now: Date; requireComplete: boolean }) => publishAndMirror((persistent as { feedDir: string }).feedDir, c, r, o, log) } : {}),
  });
  const shouldStop = deps.shouldStop ?? (() => false);
  const loopDeps: FeedLoopDeps = {
    service, hours, now, log, intervalMs: intervalSeconds * 1000,
    sleep: deps.sleep ?? ((ms) => sleepUnlessStopped(ms, shouldStop)), // a stop request must not wait out the export interval
    shouldStop,
    onWindowClose: () => holder.ticker?.stop(),
    health: () => { const s = holder.ticker?.state(); return s === "auth_failed" ? "auth_failed" : s === "failed" ? "ticker_failed" : null; },
  };
  const end = await (deps.runLoop ?? runFeedLoop)(loopDeps);
  if (holder.ticker) log("ticker.summary", { ...holder.ticker.stats() });
  holder.ticker?.dispose();
  if (end === "stopped") return EXIT.ok;
  deps.err(JSON.stringify({ stopped: true, reason: end.stoppedBecause }));
  return end.stoppedBecause === "auth_failed" ? EXIT.authRejected : EXIT.failed;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  enforceLiveTradingGuard("kite-ticker");
  let stop = false;
  for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => { stop = true; });
  void main(process.argv.slice(2), { env: process.env, out: (l) => console.log(l), err: (l) => console.error(l), shouldStop: () => stop, log: (e, f) => console.error(JSON.stringify({ level: "info", event: e, ...f })) }).then((c) => process.exit(c));
}
