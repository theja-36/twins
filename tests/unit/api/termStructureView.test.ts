/** Phase 2 (26 Nov 2026): the IV term structure view over the owner feed's option-chain snapshot. SYNTHETIC files in a temporary directory; nothing here is market data. */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { termStructureView } from "../../../apps/api/src/termStructureView";

const AS_OF = "2026-11-19T09:32:12.000Z";
const rows = (atm: number | null) => [24800, 24900, 25000, 25100, 25200, 25300, 25400].flatMap((k) => (["CE", "PE"] as const).map((t) => ({ strike: k, option_type: t, iv: atm === null ? null : atm + Math.abs(k - 25100) / 100, open_interest: 1000, volume: 10 })));
const file = (chains: Record<string, unknown>) => { const d = mkdtempSync(join(tmpdir(), "ts-")), p = join(d, "owner-feed.option-chain.json"); writeFileSync(p, JSON.stringify({ format: "twins-option-chain-v1", source: "fixture", as_of: AS_OF, chains })); return p; };
const chain = (atm: number | null) => ({ underlying_price: 25100, as_of: AS_OF, rows: rows(atm) });

describe("IV term structure view", () => {
  it("with provider IV: expiries sorted by days from the SNAPSHOT time, a shape and slopes", async () => {
    const v = await termStructureView([file({ "NSE:NIFTY:2026-12-29": chain(15), "NSE:NIFTY:2026-11-26": chain(12) })], new Date("2026-11-26T12:00:00Z"));
    expect(v.status).toBe("OK"); expect(v.asOf).toBe(AS_OF); expect(v.ageSeconds).toBeGreaterThan(6 * 86_400);
    const n = v.underlyings[0]!; expect(n.underlying).toBe("NSE:NIFTY"); expect(n.expiries.map((e) => e.expiry)).toEqual(["2026-11-26", "2026-12-29"]);
    expect(n.expiries.every((e) => e.usable && e.rowsWithIv === 14)).toBe(true); expect(n.shape).toBe("CONTANGO");
  });
  it("like the live Kite chain (no IV on any row): every expiry says NO_IMPLIED_VOLATILITY and no shape is drawn", async () => {
    const v = await termStructureView([file({ "NSE:NIFTY:2026-11-23": chain(null), "NSE:NIFTY:2026-12-01": chain(null) })], new Date("2026-11-26T12:00:00Z"));
    const n = v.underlyings[0]!; expect(n.shape).toBeNull(); expect(n.expiries.map((e) => e.reason)).toEqual(["NO_IMPLIED_VOLATILITY", "NO_IMPLIED_VOLATILITY"]); expect(n.expiries.map((e) => e.rowsWithIv)).toEqual([0, 0]);
  });
  it("an expiry already past at the snapshot is unusable; a missing file is NO_SNAPSHOT; junk is UNREADABLE", async () => {
    const v = await termStructureView([file({ "NSE:NIFTY:2026-11-12": chain(14), "NSE:NIFTY:2026-12-01": chain(15) })], new Date());
    expect(v.underlyings[0]!.expiries.find((e) => e.expiry === "2026-11-12")).toMatchObject({ usable: false, reason: "EXPIRED_AT_SNAPSHOT" });
    expect((await termStructureView([join(tmpdir(), "nope-" + Date.now(), "x.json")], new Date())).status).toBe("NO_SNAPSHOT");
    const d = mkdtempSync(join(tmpdir(), "ts-")), p = join(d, "bad.json"); writeFileSync(p, "{not json"); expect((await termStructureView([p], new Date())).status).toBe("UNREADABLE");
  });
});

describe("option chain view (Phase 3)", () => {
  it("one expiry strike by strike: calls and puts side by side, open-interest shares from the server, the shared analytics; the list of chains comes with it", async () => {
    const { optionChainView } = await import("../../../apps/api/src/termStructureView");
    const f = file({ "NSE:NIFTY:2026-12-01": chain(null), "NSE:NIFTY:2026-12-29": chain(15) });
    const v = await optionChainView([f], new Date("2026-11-26T12:00:00Z"), null);
    expect(v.status).toBe("OK"); expect(v.available).toEqual(["NSE:NIFTY:2026-12-01", "NSE:NIFTY:2026-12-29"]); expect(v.key).toBe("NSE:NIFTY:2026-12-01");
    expect(v.rows.map((r) => r.strike)).toEqual([24800, 24900, 25000, 25100, 25200, 25300, 25400]);
    expect(v.rows[0]!.ce).toMatchObject({ openInterest: 1000, iv: null }); expect(v.rows[0]!.ce!.oiSharePct).toBeCloseTo(14.29, 1);
    expect(v.analytics?.putCallRatioOpenInterest).toBe(1); expect(v.analytics?.atmIv).toBeNull(); // no IV in the rows: none is invented
    const w = await optionChainView([f], new Date(), "NSE:NIFTY:2026-12-29"); expect(w.analytics?.atmIv).not.toBeNull();
  });
  it("an unknown chain is NOT_FOUND with the list; a missing file is NO_SNAPSHOT", async () => {
    const { optionChainView } = await import("../../../apps/api/src/termStructureView");
    const v = await optionChainView([file({ "NSE:NIFTY:2026-12-01": chain(14) })], new Date(), "NSE:BANKNIFTY:2026-12-01"); expect(v).toMatchObject({ status: "NOT_FOUND", available: ["NSE:NIFTY:2026-12-01"] }); expect(v.rows).toEqual([]);
    expect((await optionChainView([join(tmpdir(), "none-" + Date.now() + ".json")], new Date(), null)).status).toBe("NO_SNAPSHOT");
  });
});
