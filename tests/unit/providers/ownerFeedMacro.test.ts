import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseMacroContext } from "../../../packages/agents/src/index";
import { ALL_PROVIDERS, FILES, indexContexts, OWNER_FEED_FILES, parseExporterArgs, readSnapshots, runProviders, type RunContext } from "../../../packages/providers/src/index";

/** FRED world data on the VPS (7 Dec 2026): the macro exporter reads the OWNER FEED's files (15-minute bars) and the exporter loop runs only the named providers. No network: fakes only. */
const NOW = new Date("2026-11-05T05:00:00.000Z"); // Thursday 10:30 IST
const tmp = (): string => mkdtempSync(join(tmpdir(), "providers-of-"));
const IST = 330 * 60_000;
/** 15-minute bars of one IST trading day, 09:15-15:15 IST (25 bars), closes rising by 1 from `base`; `until` (IST HH:MM) cuts a partial day. */
function day(date: string, base: number, until = "15:15"): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (let m = 9 * 60 + 15, i = 0; m <= Number(until.slice(0, 2)) * 60 + Number(until.slice(3)); m += 15, i += 1) {
    const t = new Date(Date.parse(`${date}T00:00:00Z`) + m * 60_000 - IST).toISOString();
    out.push({ t, o: base + i - 0.5, h: base + i + 2, l: base + i - 2, c: base + i });
  }
  return out;
}
const DAYS = ["2026-10-28", "2026-10-29", "2026-10-30", "2026-11-02", "2026-11-03", "2026-11-04"];
const ohlcDoc = () => ({ format: "twins-ohlc-v1", source: "kite-historical", as_of: "2026-11-05T04:59:00.000Z", series: {
  "NSE:NIFTY": { interval_seconds: 900, bars: [...DAYS.flatMap((d, k) => day(d, 24000 + k * 100)), ...day("2026-11-05", 24700, "10:15")] },
} });
const lastDoc = (asOf = "2026-11-05T04:59:00.000Z") => ({ format: "twins-last-price-v1", source: "kite-historical", as_of: asOf, prices: { "NSE:NIFTY": { price: 24710, as_of: asOf } } });
function ownerFeed(o: { ohlc?: unknown; last?: unknown } = {}): string {
  const d = tmp();
  if (o.ohlc !== null) writeFileSync(join(d, OWNER_FEED_FILES.ohlc), JSON.stringify(o.ohlc ?? ohlcDoc()));
  if (o.last !== null) writeFileSync(join(d, OWNER_FEED_FILES.last), JSON.stringify(o.last ?? lastDoc()));
  return d;
}
const noNetwork = (async () => { throw new Error("no network in this test"); }) as unknown as typeof fetch;
const ctx = (o: Partial<RunContext> = {}): RunContext => ({ providersDir: join(tmp(), "out"), snapshotDir: ownerFeed(), snapshotLayout: "owner-feed", now: () => NOW, fetchFn: noNetwork, sleep: async () => undefined, ...o });

describe("intraday (owner feed) bars: daily figures", () => {
  it("previous close = the close of yesterday's LAST bar, open = today's FIRST bar, recent closes = one close per IST day (not per 15-minute bar)", () => {
    const [n] = indexContexts(ohlcDoc(), lastDoc(), NOW);
    expect(n).toMatchObject({ symbol: "NIFTY", market: "NSE", level: 24710, previousClose: 24524, open: 24699.5, recentCloses: [24024, 24124, 24224, 24324, 24424, 24524] });
    expect(n!.changePct1d).toBe(0.758); // (24710 / 24524 - 1) x 100, rounded to 3 places
  });
  it("daily bars give the same result as before (one bar per day = that bar)", () => {
    const daily = { format: "twins-ohlc-v1", series: { "NSE:NIFTY": { bars: [{ t: "2026-11-03T00:00:00+05:30", o: 24000, c: 24050 }, { t: "2026-11-04T00:00:00+05:30", o: 24060, c: 24200 }, { t: "2026-11-05T00:00:00+05:30", o: 24250, c: 24400 }] } } };
    expect(indexContexts(daily, lastDoc(), NOW)[0]).toMatchObject({ previousClose: 24200, open: 24250, recentCloses: [24050, 24200] });
  });
});

describe("owner-feed snapshot layout", () => {
  it("is read only when selected; the default layout still requires the Kite generation marker", () => {
    const d = ownerFeed();
    expect(readSnapshots(d, "owner-feed")).not.toBe("snapshot_incomplete");
    expect(readSnapshots(d)).toBe("snapshot_incomplete"); expect(readSnapshots(d, "kite-snapshot")).toBe("snapshot_incomplete");
  });
  it("a missing file or a wrong format is snapshot_incomplete (the macro file is not published)", async () => {
    for (const o of [{ ohlc: null }, { last: null }, { ohlc: { ...ohlcDoc(), format: "x" } }, { last: { ...lastDoc(), format: "x" } }]) {
      expect(readSnapshots(ownerFeed(o), "owner-feed")).toBe("snapshot_incomplete");
      const r = await runProviders(["macro"], ctx({ snapshotDir: ownerFeed(o) }));
      expect(r).toEqual([{ provider: "macro", status: "skipped", reason: "snapshot_incomplete" }]);
    }
  });
  it("without a FRED key: the calendar is skipped (key_missing) and the macro file carries the Indian indices only, accepted by the agents' parser; nothing is fetched", async () => {
    const c = ctx();
    const r = await runProviders(["calendar", "macro"], c);
    expect(r.map((x) => (x.status === "skipped" ? `${x.provider}:${x.reason}` : `${x.provider}:${x.status}`))).toEqual(["calendar:key_missing", "macro:published"]);
    const doc = JSON.parse(readFileSync(join(c.providersDir, FILES.macro), "utf8"));
    expect(doc.contexts["NSE:NIFTY"].index).toEqual({ symbol: "NIFTY", level: 24710, previous_close: 24524, open: 24699.5, recent_closes: [24024, 24124, 24224, 24324, 24424, 24524] });
    expect(doc.contexts["NSE:NIFTY"].global).toBeUndefined(); expect(doc.as_of).toBe("2026-11-05T04:59:00.000Z");
    expect(() => parseMacroContext(doc)).not.toThrow();
  });
  it("a stale owner feed (no market sign-in) publishes no macro file: the previous one is left to age out (the agent then reports it too old)", async () => {
    const r = await runProviders(["macro"], ctx({ snapshotDir: ownerFeed({ last: lastDoc("2026-11-03T10:00:00.000Z") }) }));
    expect(r).toEqual([{ provider: "macro", status: "skipped", reason: "no_fresh_index" }]);
  });
});

describe("provider-exporter command line", () => {
  it("loop runs only the named providers (default: all, unchanged) at the given interval", () => {
    expect(parseExporterArgs(["loop", "--every-min", "60", "calendar", "macro"])).toEqual({ cmd: "loop", everyMin: 60, names: ["calendar", "macro"] });
    expect(parseExporterArgs(["loop", "calendar", "--every-min", "45"])).toEqual({ cmd: "loop", everyMin: 45, names: ["calendar"] });
    expect(parseExporterArgs(["loop"])).toEqual({ cmd: "loop", everyMin: 60, names: [...ALL_PROVIDERS] });
    expect(parseExporterArgs(["loop", "--every-min", "90"])).toEqual({ cmd: "loop", everyMin: 90, names: [...ALL_PROVIDERS] });
    expect(parseExporterArgs(["loop", "macro", "macro"])).toEqual({ cmd: "loop", everyMin: 60, names: ["macro"] });
  });
  it("run is unchanged; an unknown provider, an unknown command or an interval under 30 minutes is a usage error", () => {
    expect(parseExporterArgs([])).toEqual({ cmd: "run", names: [...ALL_PROVIDERS] });
    expect(parseExporterArgs(["run", "macro"])).toEqual({ cmd: "run", names: ["macro"] });
    for (const bad of [["loop", "--every-min", "10", "macro"], ["loop", "--every-min"], ["loop", "fred"], ["run", "nope"], ["serve"]]) expect(parseExporterArgs(bad).cmd, bad.join(" ")).toBe("usage");
  });
});
