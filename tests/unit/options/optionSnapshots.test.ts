/**
 * Phase 9 step 17 (GR-12): the compact option-quote snapshot record and the worker's configuration. Synthetic documents only (FIXTURE): not market data.
 */
import { describe, expect, it } from "vitest";
import { chainKeyOf, chainReferenceIv, optionSnapshotOf, OPTION_SNAPSHOT_VERSION } from "../../../packages/shared/src/index";
import { loadOptionSnapshotConfig } from "../../../services/worker/src/optionSnapshots";

const doc = (quotes: Record<string, unknown>, as_of: unknown = "2031-01-06T05:00:00Z") => ({ format: "twins-option-quotes-v1", source: "kite-rest", as_of, quotes });
const Q = (o: Record<string, unknown> = {}) => ({ premium: 100, bid: 99.5, ask: 100.5, iv: null, open_interest: 1000, volume: 10, underlying_price: 25040, ...o });

describe("option-snapshot-v1: one feed document -> the stored record", () => {
  it("keeps the contracts exactly, keys sorted, with the chain's reference IV", () => {
    const r = optionSnapshotOf(doc({ "NSE:NIFTY:2031-01-08:25100:CE": Q({ iv: 0.14 }), "NSE:NIFTY:2031-01-08:25000:CE": Q({ iv: 0.13, open_interest: "1200" }), "NSE:BANKNIFTY:2031-01-08:52000:PE": Q() }));
    expect(r.ok).toBe(true); if (!r.ok) return;
    expect(r.snapshot).toMatchObject({ version: OPTION_SNAPSHOT_VERSION, dataAsOf: "2031-01-06T05:00:00.000Z", provider: "kite-rest", contracts: 3 });
    expect(Object.keys(r.snapshot.rows)).toEqual(["NSE:BANKNIFTY:2031-01-08:52000:PE", "NSE:NIFTY:2031-01-08:25000:CE", "NSE:NIFTY:2031-01-08:25100:CE"]);
    expect(r.snapshot.rows["NSE:NIFTY:2031-01-08:25000:CE"]).toEqual({ premium: 100, openInterest: 1200, iv: 0.13, bid: 99.5, ask: 100.5, volume: 10 });
    expect(r.snapshot.chainIv).toEqual({ "NSE:BANKNIFTY:2031-01-08": null, "NSE:NIFTY:2031-01-08": 0.13 }); // the first contract in key order with a provider IV
  });
  it("never repairs a value: a negative, non-numeric or zero price becomes null; a bad key is not a contract", () => {
    const r = optionSnapshotOf(doc({ "NSE:NIFTY:2031-01-08:25000:CE": Q({ premium: 0, open_interest: -5, iv: "x", bid: null, volume: "7" }), "NIFTY-25000-CE": Q(), "NSE:NIFTY:2031-01-08:25000:XX": Q() }));
    expect(r.ok && r.snapshot.contracts).toBe(1); if (!r.ok) return;
    expect(r.snapshot.rows["NSE:NIFTY:2031-01-08:25000:CE"]).toEqual({ premium: null, openInterest: null, iv: null, bid: null, ask: 100.5, volume: 7 });
  });
  it.each([
    ["no data time", doc({ "NSE:NIFTY:2031-01-08:25000:CE": Q() }, null), "no valid data time (as_of)"],
    ["an unreadable data time", doc({ "NSE:NIFTY:2031-01-08:25000:CE": Q() }, "yesterday"), "no valid data time (as_of)"],
    ["no contract", doc({ "oops": Q() }), "no contract with a valid key"],
    ["not an object", [1, 2], "not a JSON object"],
  ])("refuses %s, storing nothing", (_w, d, reason) => { expect(optionSnapshotOf(d)).toEqual({ ok: false, reason }); });
  it("the chain reference IV rule is the same whatever the order the feed lists contracts in", () => {
    expect(chainReferenceIv([["B:X:2031-01-08:2:CE", { iv: 0.2 }], ["A:X:2031-01-08:1:CE", { iv: 0.1 }]])).toBe(0.1);
    expect(chainReferenceIv([["A:X:2031-01-08:1:CE", { iv: null }], ["A:X:2031-01-08:2:CE", { iv: 0 }]])).toBeNull();
    expect(chainKeyOf("NSE:NIFTY:2031-01-08:25000:CE")).toBe("NSE:NIFTY:2031-01-08");
  });
});

describe("the worker's snapshot configuration is strict", () => {
  it("is off by default and needs an absolute owner-feed file when on", () => {
    expect(loadOptionSnapshotConfig({})).toEqual({ enabled: false, file: null, intervalMs: 300_000 });
    expect(loadOptionSnapshotConfig({ TWINS_OPTION_SNAPSHOTS_ENABLED: "true", TWINS_OPTION_SNAPSHOT_FILE: "/feed/owner-feed.option-quotes.json", TWINS_OPTION_SNAPSHOTS_INTERVAL_MS: "60000" })).toEqual({ enabled: true, file: "/feed/owner-feed.option-quotes.json", intervalMs: 60_000 });
    for (const env of [{ TWINS_OPTION_SNAPSHOTS_ENABLED: "yes" }, { TWINS_OPTION_SNAPSHOTS_ENABLED: "true" }, { TWINS_OPTION_SNAPSHOT_FILE: "owner-feed.option-quotes.json" }, { TWINS_OPTION_SNAPSHOT_FILE: "/etc/passwd" }, { TWINS_OPTION_SNAPSHOTS_INTERVAL_MS: "1000" }])
      expect(() => loadOptionSnapshotConfig(env), JSON.stringify(env)).toThrow();
  });
});
