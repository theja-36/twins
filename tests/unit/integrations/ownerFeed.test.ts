import { mkdtempSync, readFileSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { OWNER_FEED_VERSION, SNAPSHOT_FILES, atomicSnapshotWriter, refreshOwnerFeed, type FeedBar, type OwnerFeedRequest, type OwnerFeedSource } from "../../../apps/api/src/integrations/ownerFeed";
import { parseLastPriceFile, parseOhlcFile } from "../../../packages/agents/src/index";
import { runOpportunityScan } from "../../../packages/opportunity/src/index";
import type { MarketFeedScope } from "../../../packages/shared/src/index";
import { NOW, breakoutUp, cfg } from "../opportunity/fixtures";

/**
 * Owner decision D3, stage 2: the owner feed. NO PROVIDER IS CONTACTED HERE: the "connection" is a test double returning hand-made bars. What is proven is the module's own behaviour:
 * it runs only under the gate and only for the owner, repairs nothing, passes off nothing stale, and writes documents the engines' own parsers accept and the real scanner can scan.
 */
const OWNER = "0b6f2d4e-1c3a-4f5b-8d7e-9a1b2c3d4e5f", OTHER = "11111111-2222-4333-8444-555555555555";
const SCOPE: MarketFeedScope = { mode: "OWNER_ONLY", ownerUserId: OWNER };
const fixture = breakoutUp("AAA"), INTERVAL = fixture.intervalSeconds;
const BARS: FeedBar[] = fixture.bars.map((b) => ({ t: b.t, o: b.open, h: b.high, l: b.low, c: b.close, v: b.volume }));
const source = (by: Record<string, FeedBar[] | "throw">, seen: unknown[] = []): OwnerFeedSource => ({ provider: "fake-broker", bars: async (q) => { seen.push(q); const v = by[q.instrument]; if (v === "throw") throw new Error("SECRET upstream detail"); return v ?? []; } });
function req(o: Partial<OwnerFeedRequest> = {}): { r: OwnerFeedRequest; files: Record<string, string> } {
  const files: Record<string, string> = {};
  return { files, r: { scope: SCOPE, userId: OWNER, source: source({ "NSE:AAA": BARS }), instruments: ["NSE:AAA"], intervalSeconds: INTERVAL, lookbackBars: 300, maxBarAgeSeconds: 1800, now: NOW, write: async (n, j) => { files[n] = j; }, ...o } };
}

describe("owner feed: only under the gate, only for the owner", () => {
  it.each([
    ["no feed owner is configured", { scope: { mode: "UNSCOPED", ownerUserId: null } as MarketFeedScope }, "NO_FEED_OWNER"], ["the caller is not the feed owner", { userId: OTHER }, "NOT_THE_FEED_OWNER"],
    ["no connection is available", { source: null }, "NO_SOURCE"], ["no instrument is asked for", { instruments: [] }, "BAD_REQUEST"], ["the lookback is absurd", { lookbackBars: 1_000_000 }, "BAD_REQUEST"],
  ])("refuses when %s, reads nothing and writes nothing", async (_n, over, reason) => {
    const seen: unknown[] = [], { r, files } = req({ source: source({ "NSE:AAA": BARS }, seen), ...(over as Partial<OwnerFeedRequest>) });
    expect(await refreshOwnerFeed(r)).toEqual({ status: "REFUSED", reason, version: OWNER_FEED_VERSION });
    expect(seen).toEqual([]); expect(files).toEqual({});
  });
});

describe("owner feed: what it writes", () => {
  it("writes both snapshots; the engines' own parsers accept them; every bar is exactly what the connection returned", async () => {
    const seen: Array<{ instrument: string; from: Date; to: Date }> = [], { r, files } = req({ source: source({ "NSE:AAA": BARS }, seen) });
    const out = await refreshOwnerFeed(r);
    expect(out).toMatchObject({ status: "WRITTEN", provider: "fake-broker", asOf: NOW.toISOString(), written: ["ohlc", "last-price"], instruments: [{ instrument: "NSE:AAA", status: "OK", bars: BARS.length }] });
    expect(seen).toHaveLength(1); expect(seen[0]?.to).toEqual(NOW); expect(seen[0]?.from.getTime()).toBe(NOW.getTime() - INTERVAL * 1000 * 300); // one bounded read per instrument
    const ohlc = JSON.parse(files["ohlc"] as string) as { format: string; source: string; as_of: string; series: Record<string, { interval_seconds: number; bars: FeedBar[] }> };
    expect([ohlc.format, ohlc.source, ohlc.as_of]).toEqual(["twins-ohlc-v1", "fake-broker-owner-feed", NOW.toISOString()]);
    expect(ohlc.series["NSE:AAA"]).toEqual({ interval_seconds: INTERVAL, bars: BARS }); // nothing added, dropped, resampled or rounded
    const lp = JSON.parse(files["last-price"] as string) as { prices: Record<string, { price: number; as_of: string }> }, last = BARS[BARS.length - 1] as FeedBar;
    expect(lp.prices["NSE:AAA"]?.price).toBe(last.c); // the last price is the newest bar's close, dated at that bar's end (never later than now)
    expect(Date.parse(lp.prices["NSE:AAA"]?.as_of as string)).toBe(Math.min(Date.parse(last.t) + INTERVAL * 1000, NOW.getTime()));
    expect(await parseOhlcFile(ohlc).candles({ market: "NSE", symbol: "AAA", limit: 500, to: NOW.toISOString() })).not.toBeNull();
    expect(await parseLastPriceFile(lp).price({ market: "NSE", symbol: "AAA" })).toMatchObject({ price: last.c });
  });
  it("the REAL scanner runs on the written snapshot and finds the setup that is in the bars", async () => {
    const { r, files } = req(); await refreshOwnerFeed(r);
    const scan = await runOpportunityScan({ universe: [{ underlying: "AAA", eligible: true }], ohlc: parseOhlcFile(JSON.parse(files["ohlc"] as string)), regime: null, config: cfg({ universe: ["AAA"], minRankScore: 20 }), now: NOW, slotKey: "owner-feed-test" });
    expect(scan).toMatchObject({ status: "COMPLETED", errorKind: null, scanned: 1, providerName: "file:fake-broker-owner-feed" }); expect(scan.drafts.length).toBeGreaterThanOrEqual(1);
  });
});

describe("owner feed: nothing repaired, nothing stale passed off", () => {
  const bad = (f: (b: FeedBar[]) => FeedBar[]): FeedBar[] => f(BARS.map((b) => ({ ...b })));
  it("each instrument is judged on its own: a good one is written, the others are reported with the reason and left out", async () => {
    const old = BARS.map((b) => ({ ...b, t: new Date(Date.parse(b.t) - 7 * 86_400_000).toISOString() }));
    const { r, files } = req({ instruments: ["NSE:AAA", "NSE:UNSORTED", "NSE:HIGHLOW", "NSE:OLD", "NSE:EMPTY", "NSE:DOWN", "nse:lower", "NSE:AAA"], source: source({
      "NSE:AAA": BARS, "NSE:UNSORTED": bad((b) => [b[1] as FeedBar, b[0] as FeedBar, ...b.slice(2)]), "NSE:HIGHLOW": bad((b) => { (b[5] as FeedBar).h = (b[5] as FeedBar).l - 1; return b; }), "NSE:OLD": old, "NSE:EMPTY": [], "NSE:DOWN": "throw" }) });
    const out = await refreshOwnerFeed(r);
    if (out.status === "REFUSED") throw new Error(out.reason);
    expect(out.status).toBe("WRITTEN");
    expect(Object.fromEntries(out.instruments.map((i) => [i.instrument, i.status]))).toEqual({ "NSE:AAA": "OK", "NSE:UNSORTED": "MALFORMED", "NSE:HIGHLOW": "MALFORMED", "NSE:OLD": "STALE", "NSE:EMPTY": "NO_DATA", "NSE:DOWN": "PROVIDER_ERROR", "nse:lower": "BAD_INSTRUMENT" });
    expect(out.instruments).toHaveLength(7); // the repeated instrument was read once
    expect(Object.keys((JSON.parse(files["ohlc"] as string) as { series: object }).series)).toEqual(["NSE:AAA"]);
    expect(Object.keys((JSON.parse(files["last-price"] as string) as { prices: object }).prices)).toEqual(["NSE:AAA"]);
    expect(JSON.stringify(out)).not.toContain("SECRET"); // a provider's own error text is never kept
  });
  it("when nothing usable was read, NO file is written: the previous snapshot is left to age out, never overwritten with an empty one", async () => {
    const { r, files } = req({ instruments: ["NSE:EMPTY", "NSE:DOWN"], source: source({ "NSE:EMPTY": [], "NSE:DOWN": "throw" }) });
    expect(await refreshOwnerFeed(r)).toMatchObject({ status: "NOTHING_USABLE", written: [], instruments: [{ status: "NO_DATA" }, { status: "PROVIDER_ERROR" }] });
    expect(files).toEqual({});
  });
  it("a bar dated in the future is refused, and a newest bar older than the limit is stale by its END, not its start", async () => {
    const future = bad((b) => { (b[b.length - 1] as FeedBar).t = new Date(NOW.getTime() + 3_600_000).toISOString(); return b; });
    expect((await refreshOwnerFeed(req({ source: source({ "NSE:AAA": future }) }).r))).toMatchObject({ status: "NOTHING_USABLE", instruments: [{ status: "MALFORMED" }] });
    const lastEnd = Date.parse((BARS[BARS.length - 1] as FeedBar).t) + INTERVAL * 1000, age = (NOW.getTime() - lastEnd) / 1000;
    expect((await refreshOwnerFeed(req({ maxBarAgeSeconds: age + 1 }).r)).status).toBe("WRITTEN");
    if (age > 1) expect((await refreshOwnerFeed(req({ maxBarAgeSeconds: age - 1 }).r))).toMatchObject({ status: "NOTHING_USABLE", instruments: [{ status: "STALE" }] });
  });
});

describe("the snapshot writer", () => {
  it("replaces each file atomically, leaves no temporary file, and keeps the files private to the service account", async () => {
    const dir = mkdtempSync(join(tmpdir(), "twins-owner-feed-")), write = atomicSnapshotWriter(join(dir, "feed"));
    const { r } = req({ write }); await refreshOwnerFeed(r); await refreshOwnerFeed(r); // twice: the second replaces the first
    const names = readdirSync(join(dir, "feed")).sort();
    expect(names).toEqual([SNAPSHOT_FILES["last-price"], SNAPSHOT_FILES.ohlc].sort()); // only the two snapshots: no history accumulates, no .tmp remains
    for (const n of names) expect(statSync(join(dir, "feed", n)).mode & 0o077, n).toBe(0);
    expect(() => parseOhlcFile(JSON.parse(readFileSync(join(dir, "feed", SNAPSHOT_FILES.ohlc), "utf8")))).not.toThrow();
  });
});
