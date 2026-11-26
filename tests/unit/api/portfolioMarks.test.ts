import { describe, expect, it } from "vitest";
import { summariseOpenMarks } from "../../../apps/api/src/userApi";

const A = "acc-a", B = "acc-b", m = (asOf: string, source = "LIVE") => ({ asOf, source });
describe("portfolio open-position valuation (server-side, exact decimals)", () => {
  it("sums only the marked positions of THIS account, in exact decimals, and counts the unmarked ones", () => {
    const r = summariseOpenMarks([
      { accountId: A, mark: m("2026-11-19T10:00:00.000Z"), unrealizedPnl: "1250.10" }, { accountId: A, mark: m("2026-11-19T09:58:00.000Z"), unrealizedPnl: "-300.05" },
      { accountId: A, mark: null, unrealizedPnl: null }, { accountId: B, mark: m("2026-11-19T09:00:00.000Z"), unrealizedPnl: "99999.99" },
      { accountId: A, mark: m("2026-11-19T09:59:00.000Z", "FIXTURE"), unrealizedPnl: "0.10" }], A);
    expect(r).toEqual({ positions: 4, marked: 3, unmarked: 1, unrealizedPnl: "950.15", oldestMarkAt: "2026-11-19T09:58:00.000Z", sources: ["FIXTURE", "LIVE"] });
  });
  it("no mark at all is null, never zero; no position is an empty summary", () => {
    expect(summariseOpenMarks([{ accountId: A, mark: null, unrealizedPnl: null }], A)).toMatchObject({ positions: 1, marked: 0, unrealizedPnl: null });
    expect(summariseOpenMarks([], A)).toEqual({ positions: 0, marked: 0, unmarked: 0, unrealizedPnl: null, oldestMarkAt: null, sources: [] });
    expect(summariseOpenMarks([{ accountId: A, mark: m("2026-11-19T10:00:00.000Z"), unrealizedPnl: "0.1" }, { accountId: A, mark: m("2026-11-19T10:00:00.000Z"), unrealizedPnl: "0.2" }], A).unrealizedPnl).toBe("0.30"); // no binary floating-point error
  });
});
