/** Phase 2 (migration 0089, 26 Nov 2026): a historical dataset records how its instrument universe was chosen. SYNTHETIC bars. */
import { describe, expect, it } from "vitest";
import { DATASET_FORMAT, prepareDataset } from "../../../packages/quant/src/index";

const bars = [{ t: "2026-01-05T09:15:00+05:30", o: "100", h: "100", l: "100", c: "100" }, { t: "2026-01-05T09:20:00+05:30", o: "100.1", h: "100.1", l: "100.1", c: "100.1" }];
const ds = (instruments: string[], universe?: unknown) => ({ format: DATASET_FORMAT, datasetKey: "u1", version: "v1", provider: "p1", provenance: "FIXTURE", licenceNote: "test", ...(universe !== undefined ? { universe } : {}), series: instruments.map((instrument) => ({ instrument, intervalSeconds: 300, bars })) });

describe("dataset universe provenance", () => {
  it("one series is SINGLE_SERIES; several are UNSTATED unless declared", () => {
    expect(prepareDataset(ds(["NSE:A"])).universe).toEqual({ basis: "SINGLE_SERIES", note: null, asOf: null });
    expect(prepareDataset(ds(["NSE:A", "NSE:B"])).universe.basis).toBe("UNSTATED");
  });
  it("a declared point-in-time or current-constituents basis is kept with its note and date", () => {
    expect(prepareDataset(ds(["NSE:A", "NSE:B"], { basis: "POINT_IN_TIME", note: "NSE index membership history, licensed", asOf: "2026-01-01" })).universe).toEqual({ basis: "POINT_IN_TIME", note: "NSE index membership history, licensed", asOf: "2026-01-01" });
    expect(prepareDataset(ds(["NSE:A", "NSE:B"], { basis: "CURRENT_CONSTITUENTS" })).universe.basis).toBe("CURRENT_CONSTITUENTS");
  });
  it("refuses a malformed declaration: unknown basis, SINGLE_SERIES for several series, a bad date or note", () => {
    for (const u of [{ basis: "MAGIC" }, { basis: "POINT_IN_TIME", asOf: "01/01/2026" }, { basis: "POINT_IN_TIME", note: "x\u0001y" }, "text"]) expect(() => prepareDataset(ds(["NSE:A", "NSE:B"], u)), JSON.stringify(u)).toThrow();
    expect(() => prepareDataset(ds(["NSE:A", "NSE:B"], { basis: "SINGLE_SERIES" }))).toThrow();
  });
});
