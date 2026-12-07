/**
 * Phase 9 step 17 (GR-12, migration 0094) on REAL PostgreSQL: the worker's PROVIDER-FREE option-quote snapshot cycle and the history it gives the options analytics.
 * A synthetic feed directory (FIXTURE, shaped like the owner feed's twins-option-quotes-v1 file): no provider is called, no market data is copied.
 *  - the cycle stores a snapshot once per data time; an unchanged file, or the same data time rewritten, stores nothing; rows are append-only;
 *  - with two stored snapshots, OI buildup is CALCULATED for every contract (the previous observation is the stored one); IV rank says how many observations it still needs;
 *  - off, the cycle reads nothing and stores nothing.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createDb, optionIvHistory, optionSnapshotBefore, optionSnapshotCoverage } from "../../../packages/database/src/index";
import { optionsAnalyticsView, type OptionHistory } from "../../../apps/api/src/feedAnalytics";
import { runOptionSnapshotCycle } from "../../../services/worker/src/optionSnapshots";
import { requireTestDatabaseUrl } from "../targetConfig";
import pg from "pg";

const URL_ = requireTestDatabaseUrl(), db = createDb(URL_), dir = mkdtempSync(join(tmpdir(), "twins-snap-")), FILE = join(dir, "owner-feed.option-quotes.json");
// each run gets its own instrument so the shared test database's earlier rows never meet it
const SYM = `S${Date.now().toString(36).toUpperCase().slice(-6)}`, KEY = (s: number, k: string) => `NSE:${SYM}:2031-01-08:${s}:${k}`;
const cal = { holidays: new Set<string>(), configured: false };
const owner = new pg.Client({ connectionString: URL_ });
afterAll(async () => { rmSync(dir, { recursive: true, force: true }); await owner.end().catch(() => undefined); await (db as unknown as { $client?: { end(): Promise<void> } }).$client?.end?.().catch(() => undefined); });
const write = (asOf: string, oi: number, premium: number) => { const quotes: Record<string, unknown> = {}; for (const s of [25000, 25100]) for (const k of ["CE", "PE"]) quotes[KEY(s, k)] = { premium, bid: premium - 0.5, ask: premium + 0.5, iv: null, open_interest: oi, volume: 10, underlying_price: 25040 }; writeFileSync(FILE, JSON.stringify({ format: "twins-option-quotes-v1", source: "synthetic-test", as_of: asOf, quotes })); };
const on = { enabled: true, file: FILE, intervalMs: 300_000 };
const history = async (asOf: string): Promise<OptionHistory> => { const t = new Date(asOf), p = await optionSnapshotBefore(db, "owner-feed.option-quotes.json", t); return { previous: p ? { at: p.snapshot.dataAsOf, rows: p.rows } : null, ivHistory: await optionIvHistory(db, "owner-feed.option-quotes.json", { from: new Date(t.getTime() - 365 * 86_400_000), before: t, limit: 5000 }), coverage: await optionSnapshotCoverage(db, "owner-feed.option-quotes.json") }; };
// the snapshot file name is shared across runs in one database: use data times no other run uses
const base = Date.parse("2031-01-06T04:00:00Z") + (Date.now() % 1_000_000) * 60_000, at = (min: number) => new Date(base + min * 60_000).toISOString();

describe("option-quote snapshot history (GR-12)", () => {
  it("off: nothing is read and nothing is stored", async () => {
    write(at(0), 1000, 100);
    expect(await runOptionSnapshotCycle({ db, config: { ...on, enabled: false } })).toMatchObject({ status: "DISABLED" });
  });
  it("stores a snapshot once per data time; an unchanged file or a rewrite at the same data time stores nothing; a newer one is stored", async () => {
    expect(await runOptionSnapshotCycle({ db, config: on })).toEqual({ status: "STORED", dataAsOf: at(0), contracts: 4 });
    expect(await runOptionSnapshotCycle({ db, config: on })).toMatchObject({ status: "DUPLICATE" }); // the same file again
    write(at(0), 999, 100); expect(await runOptionSnapshotCycle({ db, config: on })).toMatchObject({ status: "DUPLICATE" }); // different content, same data time: refused by the time key
    write(at(15), 1300, 104); expect(await runOptionSnapshotCycle({ db, config: on })).toEqual({ status: "STORED", dataAsOf: at(15), contracts: 4 });
    writeFileSync(FILE, "{ not json"); expect(await runOptionSnapshotCycle({ db, config: on })).toMatchObject({ status: "INVALID", reason: "not valid JSON" });
    rmSync(FILE); expect(await runOptionSnapshotCycle({ db, config: on })).toMatchObject({ status: "NO_FILE" });
  });
  it("rows are append-only (no update, no delete) and bounded by their checks", async () => {
    await owner.connect();
    await expect(owner.query("update market_option_snapshots set contracts = 1 where data_as_of = $1", [at(0)])).rejects.toThrow();
    await expect(owner.query("delete from market_option_snapshots where data_as_of = $1", [at(0)])).rejects.toThrow();
    await expect(owner.query("insert into market_option_snapshots (version, feed_file, data_as_of, content_sha256, contracts, rows, chain_iv) values ('option-snapshot-v2', 'owner-feed.option-quotes.json', now(), repeat('a', 64), 1, '{}', '{}')")).rejects.toThrow(/version_check/);
    await expect(owner.query("insert into market_option_snapshots (version, feed_file, data_as_of, content_sha256, contracts, rows, chain_iv) values ('option-snapshot-v1', '../etc/passwd', now(), repeat('a', 64), 1, '{}', '{}')")).rejects.toThrow(/file_check/);
  });
  it("with the history, OI buildup is CALCULATED for each contract against the previous stored snapshot; IV rank names what it still needs", async () => {
    write(at(15), 1300, 104); // the current file is the second snapshot
    const h = await history(at(15));
    expect(h.previous?.at).toBe(at(0)); expect(h.coverage.snapshots).toBeGreaterThanOrEqual(2);
    const v = optionsAnalyticsView(dir, new Date(Date.parse(at(15)) + 60_000), cal, h), c = v.chains.find((x) => x.key === `NSE:${SYM}:2031-01-08`);
    expect(c?.oiBuildup).toEqual({ classified: 4, reason: null }); // OI 1000 -> 1300 with the premium 100 -> 104: every contract has its two observations
    expect(v.history).toMatchObject({ previousAt: at(0) });
    expect(c?.ivRank).toMatchObject({ availability: "UNAVAILABLE", reason: "no current implied volatility from the provider" }); // the synthetic feed, like Kite, has no IV
    const none = optionsAnalyticsView(dir, new Date(Date.parse(at(15)) + 60_000), cal, null); // without the history: exactly as before step 17
    expect(none.chains.find((x) => x.key === `NSE:${SYM}:2031-01-08`)?.oiBuildup).toEqual({ classified: 0, reason: "needs two observations of the same contract" }); expect(none.history).toBeNull();
  });
  it("IV rank is ranked against the stored history once there is enough of it", async () => {
    const quotes = (iv: number) => { const q: Record<string, unknown> = {}; q[`NSE:${SYM}IV:2031-01-08:25000:CE`] = { premium: 100, bid: 99.5, ask: 100.5, iv, open_interest: 1000, volume: 1 }; return q; };
    for (let i = 0; i < 61; i++) { writeFileSync(FILE, JSON.stringify({ format: "twins-option-quotes-v1", source: "synthetic-test", as_of: at(100 + i), quotes: quotes(0.10 + (i % 10) / 100) })); expect((await runOptionSnapshotCycle({ db, config: on })).status).toBe("STORED"); }
    writeFileSync(FILE, JSON.stringify({ format: "twins-option-quotes-v1", source: "synthetic-test", as_of: at(200), quotes: quotes(0.19) }));
    const v = optionsAnalyticsView(dir, new Date(Date.parse(at(200)) + 60_000), cal, await history(at(200))), c = v.chains.find((x) => x.key === `NSE:${SYM}IV:2031-01-08`);
    expect(c?.ivRank).toMatchObject({ availability: "AVAILABLE", calculated: true, value: { observations: 61, rank: 100, ivSource: "PROVIDER" } }); // 0.19 is the highest of the window
  }, 120_000);
});
