/**
 * Provider exporter CLI: fetches news, sentiment, macro, calendar and market data (see docs/twins/PROVIDERS.md) and publishes the files the research agents read.
 *   provider-exporter run [provider ...]     one pass (default: all); exit 0 even if a provider failed (the report says which)
 *   provider-exporter loop [--every-min N] [provider ...]   repeat every N minutes (default 60, minimum 30) until SIGTERM / SIGINT; only the named providers (default: all)
 * Environment: TWINS_PROVIDERS_DIR (/var/lib/twins-providers), TWINS_AGENT_SNAPSHOT_DIR (/var/lib/twins-snapshots, read only), TWINS_PROVIDERS_SNAPSHOT_LAYOUT (kite-snapshot (default) | owner-feed:
 * the owner feed's owner-feed.ohlc.json + owner-feed.last-price.json), TWINS_FRED_API_KEY (optional; calendar and global macro are skipped without it), TWINS_PROVIDERS_WATCH (JSON watch list), TWINS_HOLIDAYS_CSV + TWINS_HOLIDAYS_MARKET/FROM/TO, TWINS_CONSTITUENTS_CSV + TWINS_CONSTITUENTS_INDEX (comma-separated, same count, one file per index; optional TWINS_CONSTITUENTS_SOURCE labels the provenance).
 * It reads no broker credential, makes requests only to the allow-listed provider hosts, and logs fixed codes and counts only.
 */
import { readFileSync } from "node:fs";
import { enforceLiveTradingGuard } from "@twins/config";
import { ALL_PROVIDERS, parseExporterArgs, runProviders, SNAPSHOT_LAYOUTS, type ProviderName, type RunContext, type SnapshotLayout, type WatchEntry } from "../../packages/providers/src/index";

enforceLiveTradingGuard("provider-exporter"); // first statement of every TWINS process: refuses to start unless live trading is locked

const log = (event: string, fields: Record<string, unknown> = {}) => console.log(JSON.stringify({ ts: new Date().toISOString(), service: "provider-exporter", event, ...fields }));
const env = process.env;

function buildContext(): RunContext {
  const ctx: RunContext = { providersDir: env["TWINS_PROVIDERS_DIR"] || "/var/lib/twins-providers", snapshotDir: env["TWINS_AGENT_SNAPSHOT_DIR"] || "/var/lib/twins-snapshots", now: () => new Date() };
  const layout = env["TWINS_PROVIDERS_SNAPSHOT_LAYOUT"];
  if (layout) { if (!(SNAPSHOT_LAYOUTS as readonly string[]).includes(layout)) throw new Error("TWINS_PROVIDERS_SNAPSHOT_LAYOUT must be kite-snapshot or owner-feed"); ctx.snapshotLayout = layout as SnapshotLayout; }
  const key = env["TWINS_FRED_API_KEY"];
  if (key) ctx.fredApiKey = key;
  const watch = env["TWINS_PROVIDERS_WATCH"];
  if (watch) { const w = JSON.parse(watch) as WatchEntry[]; if (!Array.isArray(w) || w.some((e) => typeof e.symbol !== "string" || typeof e.market !== "string" || !Array.isArray(e.keywords))) throw new Error("TWINS_PROVIDERS_WATCH is malformed"); ctx.watch = w; }
  const h = env["TWINS_HOLIDAYS_CSV"];
  if (h) ctx.holidays = { csv: readFileSync(h, "utf8"), market: env["TWINS_HOLIDAYS_MARKET"] || "NSE", from: env["TWINS_HOLIDAYS_FROM"] || `${new Date().getUTCFullYear()}-01-01`, to: env["TWINS_HOLIDAYS_TO"] || `${new Date().getUTCFullYear()}-12-31` };
  const c = env["TWINS_CONSTITUENTS_CSV"];
  if (c) {
    const files = c.split(",").map((x) => x.trim()).filter(Boolean);
    const names = (env["TWINS_CONSTITUENTS_INDEX"] || "NIFTY").split(",").map((x) => x.trim()).filter(Boolean);
    if (files.length !== names.length) throw new Error("TWINS_CONSTITUENTS_CSV and TWINS_CONSTITUENTS_INDEX must list the same number of entries");
    const source = env["TWINS_CONSTITUENTS_SOURCE"];
    ctx.constituents = files.map((f, i) => ({ csv: readFileSync(f, "utf8"), index: names[i]!, ...(source ? { source } : {}) }));
  }
  return ctx;
}

async function pass(names: readonly ProviderName[]): Promise<void> {
  const results = await runProviders(names, buildContext());
  for (const r of results) log(`provider.${r.status}`, r.status === "published" ? { provider: r.provider, file: r.file, count: r.count, bytes: r.bytes } : { provider: r.provider, reason: r.reason });
}

async function main(argv: string[]): Promise<number> {
  const a = parseExporterArgs(argv);
  if (a.cmd === "usage") { log("usage", { error: a.error, commands: ["run", "loop"], providers: ALL_PROVIDERS }); return 2; }
  if (a.cmd === "run") { await pass(a.names); return 0; }
  const { everyMin, names } = a;
  let stop = false;
  for (const s of ["SIGTERM", "SIGINT"] as const) process.on(s, () => { stop = true; });
  log("loop.started", { everyMin, providers: names });
  while (!stop) {
    try { await pass(names); } catch { log("pass.failed", { reason: "unexpected" }); }
    for (let waited = 0; waited < everyMin * 60 && !stop; waited += 1) await new Promise((r) => setTimeout(r, 1000));
  }
  log("stopped");
  return 0;
}
void main(process.argv.slice(2)).then((code) => process.exit(code), () => { log("fatal"); process.exit(1); });
