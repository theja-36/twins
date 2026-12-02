/**
 * Phase C (MD-06, MD-08, MD-09) against REAL PostgreSQL, fixtures only (no network: the Upstox HTTP layer is a stub, the owner feed is a local fixture file):
 *  - the owner feed's COMPLETED 15-minute bars and Upstox's 15-minute candles go through the worker's stored ingestion into `market_observations` under their own source names;
 *  - re-running is idempotent (duplicates, never a second row);
 *  - stored reconciliation then sees TWO providers and compares the bar both hold;
 *  - `selectMarketContext` with no source no longer switches off: it picks by the documented preference and says so; an explicit source still wins; unknown sources are still never guessed.
 * Every run uses its own symbols and a random future Monday, so it never meets another run's rows.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes, randomInt } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { requireTestDatabaseUrl } from "../targetConfig";
import { createDb, schema } from "../../../packages/database/src/index";
import { loadExchangeCalendar } from "../../../packages/shared/src/index";
import { storedProviderReconciliation } from "../../../packages/dataquality/src/storedReconciliation";
import { selectMarketContext, MARKET_SOURCE_PREFERENCE_VERSION } from "../../../packages/signals/src/context/market";
import { marketIngestionTargets, runMarketIngestionOnce } from "../../../services/worker/src/marketIngestion";

const db = createDb(requireTestDatabaseUrl());
const tag = randomBytes(3).toString("hex").toUpperCase(), SYM = `PHCMD${tag}`, OTHER = `PHCMX${tag}`;
const K = randomInt(1, 3000), monday = (hhmmZ: string): Date => new Date(Date.parse(`2031-01-06T${hhmmZ}:00.000Z`) + K * 7 * 86_400_000);
const T1 = monday("04:15"), T2 = monday("04:30"), NOW = monday("04:50"); // bars 09:45 and 10:00 IST; now 10:20 IST (in session); the 10:00 bar completes at 10:15 IST
const ist = (d: Date) => new Date(d.getTime() + 5.5 * 3600_000).toISOString().replace("Z", "+05:30").replace(/\.\d{3}/, "");

const feedDir = mkdtempSync(join(tmpdir(), "phc-md-feed-")), ohlcFile = join(feedDir, "owner-feed.ohlc.json");
writeFileSync(ohlcFile, JSON.stringify({ format: "twins-ohlc-v1", source: "kite-owner-feed", as_of: NOW.toISOString(), series: {
  [`NSE:${SYM}`]: { interval_seconds: 900, bars: [{ t: ist(T1), o: 24100, h: 24160, l: 24090, c: 24150, v: 0 }, { t: ist(T2), o: 24150, h: 24180, l: 24120, c: 24160, v: 0 }, { t: ist(monday("04:45")), o: 24160, h: 24170, l: 24150, c: 24165, v: 0 }] },
} }), { mode: 0o600 });
const upstoxBody = JSON.stringify({ status: "success", data: { candles: [[ist(T2), 24151, 24181, 24121, 24161, 1000, 0], [ist(T1), 24101, 24161, 24091, 24151, 900, 0]] } });
const calls: string[] = [];
const stubFetch = (async (url: string) => { calls.push(String(url)); return new Response(upstoxBody, { status: 200, headers: { "content-type": "application/json" } }); }) as unknown as typeof fetch;
const cfg = { ownerFeedBars: { file: ohlcFile }, upstox: { tokenFile: "/unused", keys: { [`NSE:${SYM}`]: "NSE_INDEX|Nifty 50" } } };
const targets = () => marketIngestionTargets(cfg, { fetch: stubFetch, token: () => "fixture_token_0123456789abcdef", now: () => NOW });

afterAll(async () => {
  const ids = (await db.select({ id: schema.instruments.id }).from(schema.instruments).where(inArray(schema.instruments.symbol, [SYM, OTHER]))).map((r) => r.id);
  if (ids.length) { await db.delete(schema.marketObservations).where(inArray(schema.marketObservations.instrumentId, ids)); await db.delete(schema.instruments).where(inArray(schema.instruments.id, ids)); }
});

describe("Phase C: a second stored provider (fixtures, real PostgreSQL)", () => {
  it("ingests the owner feed's completed bars and Upstox's candles under their own source names; a second run stores nothing new", async () => {
    const first = await runMarketIngestionOnce(db as never, targets(), NOW, async () => undefined);
    expect(first.map((r) => [r.provider, r.instrument, r.timeframe, r.status, r.inserted])).toEqual([["owner-feed-bars", `NSE:${SYM}`, "15m", "succeeded", 2], ["upstox", `NSE:${SYM}`, "15m", "succeeded", 2]]);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatch(/^https:\/\/api\.upstox\.com\/v3\/historical-candle\/NSE_INDEX%7CNifty%2050\/minutes\/15\/\d{4}-\d\d-\d\d\/\d{4}-\d\d-\d\d$/);
    const [inst] = await db.select().from(schema.instruments).where(and(eq(schema.instruments.symbol, SYM), eq(schema.instruments.exchange, "NSE")));
    const rows = await db.select().from(schema.marketObservations).where(eq(schema.marketObservations.instrumentId, inst!.id));
    expect(rows.map((r) => `${r.source}@${r.observedAt.toISOString()}`).sort()).toEqual([`kite-owner-feed@${T1.toISOString()}`, `kite-owner-feed@${T2.toISOString()}`, `upstox@${T1.toISOString()}`, `upstox@${T2.toISOString()}`]);
    expect(rows.every((r) => r.timeframe === "15m")).toBe(true); // the still-forming 10:15 IST bar was NOT stored
    const again = await runMarketIngestionOnce(db as never, targets(), NOW, async () => undefined);
    expect(again.map((r) => [r.inserted, r.duplicates])).toEqual([[0, 2], [0, 2]]);
  });

  it("stored reconciliation sees two providers and compares the newest bar both hold", async () => {
    const r = await storedProviderReconciliation(db as never, { now: NOW, calendar: loadExchangeCalendar({}) });
    expect(r.providers).toEqual(expect.arrayContaining(["kite-owner-feed", "upstox"]));
    const pair = r.pairs.find((p) => p.instrument === `NSE:${SYM}`);
    expect(pair).toMatchObject({ verdict: "MATCH", intervalSeconds: 900, a: { provider: "kite-owner-feed", dataTime: T2.toISOString(), values: { close: "24160" } }, b: { provider: "upstox", values: { close: "24161" } } });
  });

  it("selectMarketContext: two stored sources no longer switch the lookup off; the preference is reported; an explicit source wins", async () => {
    const [inst] = await db.select().from(schema.instruments).where(and(eq(schema.instruments.symbol, SYM), eq(schema.instruments.exchange, "NSE")));
    const auto = await selectMarketContext(db as never, inst!.id, { timeframe: "15m" });
    expect(auto.context?.observation.source).toBe("kite-owner-feed");
    expect(auto.context?.sourceSelection).toEqual({ by: "preference", candidates: ["kite-owner-feed", "upstox"], policy: MARKET_SOURCE_PREFERENCE_VERSION });
    const named = await selectMarketContext(db as never, inst!.id, { timeframe: "15m", source: "upstox" });
    expect(named.context?.observation.source).toBe("upstox");
    expect(named.context?.sourceSelection?.by).toBe("explicit");
  });

  it("sources outside the preference list are still never guessed", async () => {
    const [o] = await db.insert(schema.instruments).values({ symbol: OTHER, exchange: "NSE", instrumentType: "index" }).returning();
    await db.insert(schema.marketObservations).values([{ instrumentId: o!.id, source: "phc-x", timeframe: "15m", observedAt: T1, close: "1" }, { instrumentId: o!.id, source: "phc-y", timeframe: "15m", observedAt: T1, close: "1" }]);
    const r = await selectMarketContext(db as never, o!.id, { timeframe: "15m" });
    expect(r.context).toBeNull();
    expect(r.reason).toMatch(/several eligible market sources \(phc-x, phc-y\).*none was guessed/);
  });
});
