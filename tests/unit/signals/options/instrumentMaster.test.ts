/**
 * Step 45 (MD-03): the stored contract master's update path as pure functions - the dry-run DIFF of a provider's instruments file against the master, the append-only apply plan,
 * historical-versus-current resolution, the report against the sizing terms, and the year-less expiry resolver that stays OFF (open decision C3).
 * EVERY instrument row below is a hand-made TEST FIXTURE in the column layout of Kite's instruments dump (made-up tokens, lot sizes and strikes): nothing was fetched from Kite or any
 * exchange, and no value here is a real contract term. The "store" is an in-memory array that only ever appends, as the tables of migration 0104 do.
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  buildKiteSnapshot, contractsOfSnapshot, createStoredContractMaster, crossCheckSizingTerms, diffInstrumentMaster, INSTRUMENT_MASTER_AUTHORITY, INSTRUMENT_MASTER_IMPORT_FORMAT, InstrumentMasterImportError, istDayOf,
  latestPerContract, loadYearlessExpiryPolicy, planInstrumentMasterApply, prepareContractMasterImport, resolveMasterContractAt, resolveYearlessExpiry, summariseListedLots, viewInstrumentMasterDiff, YEARLESS_EXPIRY_ENV,
  type InstrumentMasterDiff, type MasterImportRecord, type ProviderSnapshotFile, type StoredMasterContract,
} from "../../../../packages/signals/src/options/index";

// ── FIXTURE files ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const HEADER = "instrument_token,exchange_token,tradingsymbol,name,last_price,expiry,strike,tick_size,lot_size,instrument_type,segment,exchange";
interface Fx { token: number; und: string; expiry: string; strike: number; type: "CE" | "PE"; lot: number; tick?: string; seg?: string; exch?: string }
const line = (f: Fx): string => `${f.token},${f.token % 100000},${f.und}FIXTURE${f.strike}${f.type},"${f.und}",0,${f.expiry},${f.strike}.0,${f.tick ?? "0.05"},${f.lot},${f.type},${f.seg ?? "NFO-OPT"},${f.exch ?? "NFO"}`;
const csv = (rows: Fx[]): string => `${[HEADER, ...rows.map(line), '256265,1001,NIFTY 50,"NIFTY 50",0,,0.0,0.0,0,EQ,INDICES,NSE'].join("\n")}\n`;
const N1: Fx = { token: 9000001, und: "NIFTY", expiry: "2026-12-29", strike: 24500, type: "CE", lot: 75 };
const N2: Fx = { token: 9000002, und: "NIFTY", expiry: "2026-12-29", strike: 24500, type: "PE", lot: 75 };
const N3: Fx = { token: 9000003, und: "NIFTY", expiry: "2026-12-08", strike: 24500, type: "CE", lot: 75 }; // a weekly that expires between the two later files
const B1: Fx = { token: 9000004, und: "BANKNIFTY", expiry: "2026-12-30", strike: 56000, type: "CE", lot: 35 };
const S1: Fx = { token: 9000005, und: "SENSEX", expiry: "2026-12-24", strike: 82000, type: "CE", lot: 20, seg: "BFO-OPT", exch: "BFO" };
const DAY1 = [N1, N2, N3, B1, S1];
/** Day 2: the NIFTY December lot is listed as 65 (was 75), a January contract is new, the SENSEX contract is no longer listed (though unexpired); BANKNIFTY and the weekly are as before. */
const N4: Fx = { token: 9000006, und: "NIFTY", expiry: "2027-01-26", strike: 24500, type: "CE", lot: 65 };
const DAY2 = [{ ...N1, lot: 65 }, { ...N2, lot: 65 }, N3, B1, N4];
/** Day 3 (after the weekly expired): the weekly is gone, one token was re-issued and one tick size is listed differently. */
const DAY3 = [{ ...N1, lot: 65, token: 9100001 }, { ...N2, lot: 65 }, { ...B1, tick: "0.10" }, N4];

const snap = (rows: Fx[], retrievedAt: string, synthetic = false): ProviderSnapshotFile => buildKiteSnapshot({ csvText: csv(rows), retrievedAt, retrievalTimeSource: "owner_supplied", importedAt: retrievedAt, synthetic });

// ── an append-only in-memory "store" (what applyContractMasterImport does in one transaction) ──────────────────────────────────────────────────────────────────────────────────────────────
interface Mem { rows: StoredMasterContract[]; imports: MasterImportRecord[] }
const mem = (): Mem => ({ rows: [], imports: [] });
const lastOf = (m: Mem) => { const i = m.imports[m.imports.length - 1]; return i ? { id: i.id, dataDate: i.dataDate } : null; };
const dry = (m: Mem, s: ProviderSnapshotFile, dataDate: string, today = "2026-12-20"): InstrumentMasterDiff => diffInstrumentMaster({ snapshot: s, dataDate, master: m.rows, lastImport: lastOf(m), today });
function apply(m: Mem, s: ProviderSnapshotFile, diff: InstrumentMasterDiff, importedBy = "admin-fixture"): number {
  const before = JSON.stringify(m.rows), id = `imp-${m.imports.length + 1}`, planned = planInstrumentMasterApply(diff);
  m.imports.push({ id, provider: s.provider, authority: INSTRUMENT_MASTER_AUTHORITY, sourceUrl: s.source.sourceUrl, sourceFormat: s.source.csvFormat, importerVersion: s.importerVersion, contentSha256: s.source.contentSha256, dataDate: diff.dataDate, retrievedAt: s.source.retrievedAt,
    retrievalTimeSource: s.source.retrievalTimeSource, importedBy, importedAt: s.importedAt, diffSha256: diff.diffSha256, counts: { rowsRead: s.counts.rowsRead, rowsKept: diff.counts.inDump, added: diff.counts.added, changed: diff.counts.changed, unchanged: diff.counts.unchanged, missingListed: diff.counts.missingListed, missingExpired: diff.counts.missingExpired } });
  planned.forEach((p, n) => m.rows.push({ ...p, id: `${id}-row-${n + 1}`, importId: id }));
  expect(JSON.stringify(m.rows.slice(0, JSON.parse(before).length))).toBe(before); // every earlier row is still there, byte for byte: an update never rewrites history
  return planned.length;
}
const key = (r: { exchange: string; underlying: string; expiryDate: string; strike: number; optionType: string }) => `${r.exchange} ${r.underlying} ${r.expiryDate} ${r.strike} ${r.optionType}`;
/** Three files applied on three days. */
function threeDays(): { m: Mem; d1: InstrumentMasterDiff; d2: InstrumentMasterDiff; d3: InstrumentMasterDiff } {
  const m = mem(), s1 = snap(DAY1, "2026-12-01T03:10:00Z"), d1 = dry(m, s1, "2026-12-01"); apply(m, s1, d1);
  const s2 = snap(DAY2, "2026-12-03T03:10:00Z"), d2 = dry(m, s2, "2026-12-03"); apply(m, s2, d2);
  const s3 = snap(DAY3, "2026-12-10T03:10:00Z"), d3 = dry(m, s3, "2026-12-10"); apply(m, s3, d3);
  return { m, d1, d2, d3 };
}

describe("the dry-run diff of an instruments file against the stored master", () => {
  it("a first file: every contract is ADDED from the data date; nothing is unchanged, changed or missing", () => {
    const m = mem(), s = snap(DAY1, "2026-12-01T03:10:00Z"), d = dry(m, s, "2026-12-01");
    expect(d.counts).toEqual({ inDump: 5, added: 5, changed: 0, unchanged: 0, missingListed: 0, missingExpired: 0 });
    expect(d).toMatchObject({ provider: "kite", authority: "PROVIDER_LISTED", dataDate: "2026-12-01", contentSha256: s.source.contentSha256, basis: { lastImportId: null, lastDataDate: null, contractsInMaster: 0 }, blockers: [] });
    expect(d.diffSha256).toMatch(/^[0-9a-f]{64}$/);
    const planned = planInstrumentMasterApply(d);
    expect(planned.map((p) => `${key(p)} lot ${p.lotSize} ${p.changeKind} from ${p.effectiveFrom}`)).toEqual([
      "BFO SENSEX 2026-12-24 82000 CE lot 20 ADDED from 2026-12-01", "NFO BANKNIFTY 2026-12-30 56000 CE lot 35 ADDED from 2026-12-01", "NFO NIFTY 2026-12-08 24500 CE lot 75 ADDED from 2026-12-01",
      "NFO NIFTY 2026-12-29 24500 CE lot 75 ADDED from 2026-12-01", "NFO NIFTY 2026-12-29 24500 PE lot 75 ADDED from 2026-12-01"]);
    expect(planned.every((p) => p.supersedesId === null && p.changedFields.length === 0 && p.tickSizeRaw === "0.05")).toBe(true);
    expect(planned[3]).toMatchObject({ providerToken: "9000001", tradingSymbol: "NIFTYFIXTURE24500CE", segment: "NFO-OPT" }); // the provider's own identifiers, verbatim
  });

  it("a later file: a changed lot size is a NEW row from the new data date naming the row it supersedes; an unchanged contract writes nothing; a missing contract is reported and kept", () => {
    const m = mem(), s1 = snap(DAY1, "2026-12-01T03:10:00Z"); apply(m, s1, dry(m, s1, "2026-12-01"));
    const s2 = snap(DAY2, "2026-12-03T03:10:00Z"), d = dry(m, s2, "2026-12-03");
    expect(d.counts).toEqual({ inDump: 5, added: 1, changed: 2, unchanged: 2, missingListed: 1, missingExpired: 0 });
    expect(d.changedFieldCounts).toEqual({ segment: 0, lotSize: 2, tickSizeRaw: 0, providerToken: 0, tradingSymbol: 0 });
    expect(d.changed.map((c) => ({ contract: key(c.contract), previousFrom: c.previous.effectiveFrom, fields: c.fields }))).toEqual([
      { contract: "NFO NIFTY 2026-12-29 24500 CE", previousFrom: "2026-12-01", fields: [{ field: "lotSize", from: 75, to: 65 }] },
      { contract: "NFO NIFTY 2026-12-29 24500 PE", previousFrom: "2026-12-01", fields: [{ field: "lotSize", from: 75, to: 65 }] }]);
    expect(d.added.map(key)).toEqual(["NFO NIFTY 2027-01-26 24500 CE"]);
    expect(d.missingListed.map(key)).toEqual(["BFO SENSEX 2026-12-24 82000 CE"]); // still unexpired on the data date and absent from the file: named, never deleted
    expect(d.basis).toEqual({ lastImportId: "imp-1", lastDataDate: "2026-12-01", contractsInMaster: 5 });
    const rowsBefore = m.rows.length, written = apply(m, s2, d);
    expect([written, m.rows.length - rowsBefore]).toEqual([3, 3]); // 1 added + 2 changed; the 2 unchanged and the 1 missing wrote nothing
    const changed = m.rows.filter((r) => r.changeKind === "CHANGED");
    expect(changed.map((r) => [key(r), r.lotSize, r.effectiveFrom, r.changedFields, r.supersedesId])).toEqual([["NFO NIFTY 2026-12-29 24500 CE", 65, "2026-12-03", ["lotSize"], "imp-1-row-4"], ["NFO NIFTY 2026-12-29 24500 PE", 65, "2026-12-03", ["lotSize"], "imp-1-row-5"]]);
    expect(m.rows.filter((r) => r.underlying === "SENSEX")).toHaveLength(1); // the missing contract's row is still stored
    expect(m.rows.find((r) => r.id === "imp-1-row-4")).toMatchObject({ lotSize: 75, effectiveFrom: "2026-12-01" }); // the superseded row is unchanged
    expect(m.imports[1]).toMatchObject({ provider: "kite", authority: "PROVIDER_LISTED", dataDate: "2026-12-03", contentSha256: s2.source.contentSha256, importedBy: "admin-fixture", diffSha256: d.diffSha256, sourceFormat: "kite-instruments-v3",
      counts: { rowsKept: 5, added: 1, changed: 2, unchanged: 2, missingListed: 1, missingExpired: 0 } }); // provenance: provider, file checksum, data date, who imported
  });

  it("a third file: an expired contract that left the file is counted apart from one that is still listed; a re-issued token and a different tick size are changes with their fields", () => {
    const { m, d3 } = threeDays();
    expect(d3.counts).toEqual({ inDump: 4, added: 0, changed: 2, unchanged: 2, missingListed: 1, missingExpired: 1 }); // the 8 December weekly expired (expected); SENSEX is still unexpired and still missing
    expect(d3.changedFieldCounts).toEqual({ segment: 0, lotSize: 0, tickSizeRaw: 1, providerToken: 1, tradingSymbol: 0 });
    expect(d3.changed.map((c) => [key(c.contract), c.previous.effectiveFrom, c.fields])).toEqual([
      ["NFO BANKNIFTY 2026-12-30 56000 CE", "2026-12-01", [{ field: "tickSizeRaw", from: "0.05", to: "0.10" }]],
      ["NFO NIFTY 2026-12-29 24500 CE", "2026-12-03", [{ field: "providerToken", from: "9000001", to: "9100001" }]]]); // compared with the row in force (the 3 December one), not the first
    expect(m.rows).toHaveLength(5 + 3 + 2);
    expect(m.rows.filter((r) => key(r) === "NFO NIFTY 2026-12-29 24500 CE").map((r) => [r.effectiveFrom, r.lotSize, r.providerToken, r.supersedesId])).toEqual([["2026-12-01", 75, "9000001", null], ["2026-12-03", 65, "9000001", "imp-1-row-4"], ["2026-12-10", 65, "9100001", "imp-2-row-2"]]);
  });

  it("the same file compared with the master it produced changes nothing (a confirmation: no row would be written)", () => {
    const m = mem(), s1 = snap(DAY1, "2026-12-01T03:10:00Z"); apply(m, s1, dry(m, s1, "2026-12-01"));
    const again = dry(m, snap(DAY1, "2026-12-02T03:10:00Z"), "2026-12-02");
    expect(again.counts).toEqual({ inDump: 5, added: 0, changed: 0, unchanged: 5, missingListed: 0, missingExpired: 0 }); expect(again.blockers).toEqual([]); expect(planInstrumentMasterApply(again)).toEqual([]);
  });

  it("the diff checksum is the same for the same decision whatever the order of the file's rows, and different when anything that would be written differs", () => {
    const a = dry(mem(), snap(DAY1, "2026-12-01T03:10:00Z"), "2026-12-01").diffSha256;
    expect(dry(mem(), snap(DAY1, "2026-12-01T03:10:00Z"), "2026-12-01").diffSha256).toBe(a);
    const reordered = diffInstrumentMaster({ snapshot: { ...snap(DAY1, "2026-12-01T03:10:00Z"), contracts: [...snap(DAY1, "2026-12-01T03:10:00Z").contracts].reverse() }, dataDate: "2026-12-01", master: [], lastImport: null, today: "2026-12-20" });
    expect(reordered.diffSha256).toBe(a); // same file checksum, same contracts, another order
    expect(dry(mem(), snap(DAY1, "2026-12-01T03:10:00Z"), "2026-12-02").diffSha256).not.toBe(a); // another data date
    expect(dry(mem(), snap([{ ...N1, lot: 50 }, N2, N3, B1, S1], "2026-12-01T03:10:00Z"), "2026-12-01").diffSha256).not.toBe(a); // another lot size
    const m = mem(), s1 = snap(DAY1, "2026-12-01T03:10:00Z"); apply(m, s1, dry(m, s1, "2026-12-01"));
    const s2 = snap(DAY2, "2026-12-03T03:10:00Z"), confirmed = dry(m, s2, "2026-12-03").diffSha256; apply(m, s2, dry(m, s2, "2026-12-03"));
    expect(dry(m, snap(DAY3, "2026-12-10T03:10:00Z"), "2026-12-10").diffSha256).not.toBe(confirmed); // the master moved on: an old confirmation no longer matches
  });
});

describe("what can never be applied", () => {
  const applied = (): Mem => { const m = mem(), s = snap(DAY1, "2026-12-03T03:10:00Z"); apply(m, s, dry(m, s, "2026-12-03")); return m; };
  const codes = (d: InstrumentMasterDiff) => d.blockers.map((b) => b.code);
  it("a file dated on or before the last applied file (history is never rewritten underneath)", () => {
    const m = applied();
    for (const day of ["2026-12-03", "2026-12-02", "2026-11-30"]) { const d = dry(m, snap(DAY2, "2026-12-04T03:10:00Z"), day); expect(codes(d), day).toContain("DATA_DATE_NOT_LATER"); expect(() => planInstrumentMasterApply(d)).toThrow(/DATA_DATE_NOT_LATER/); }
    expect(codes(dry(m, snap(DAY2, "2026-12-04T03:10:00Z"), "2026-12-04"))).toEqual([]);
  });
  it("a data date in the future, one that is not a calendar day, or one later than the day the file was retrieved", () => {
    expect(codes(dry(mem(), snap(DAY1, "2026-12-01T03:10:00Z"), "2026-12-21", "2026-12-20"))).toContain("DATA_DATE_IN_FUTURE");
    for (const bad of ["2026-02-30", "01-12-2026", "2026-12-1", ""]) expect(codes(dry(mem(), snap(DAY1, "2026-12-01T03:10:00Z"), bad)), bad).toEqual(["DATA_DATE_INVALID"]);
    expect(codes(dry(mem(), snap(DAY1, "2026-12-01T03:10:00Z"), "2026-12-02"))).toContain("RETRIEVED_BEFORE_DATA_DATE");
    expect(codes(dry(mem(), snap(DAY1, "2026-11-30T19:00:00Z"), "2026-12-01"))).toEqual([]); // 19:00 UTC on 30 November is 00:30 IST on 1 December: the exchange's day decides
    expect(istDayOf(new Date("2026-11-30T18:29:59Z"))).toBe("2026-11-30"); expect(istDayOf(new Date("2026-11-30T18:30:00Z"))).toBe("2026-12-01");
  });
  it("a file whose stated data date does not fit it (it lists a contract that had already expired), a file that repeats a contract, a synthetic file, and a file with no supported contract", () => {
    expect(codes(dry(mem(), snap(DAY1, "2026-12-10T03:10:00Z"), "2026-12-10"))).toEqual(["CONTRACT_EXPIRED_BEFORE_DATA_DATE"]); // the 8 December weekly cannot be in a 10 December file
    expect(codes(dry(mem(), snap([N1, { ...N1, token: 9999999 }, B1], "2026-12-01T03:10:00Z"), "2026-12-01"))).toEqual(["DUPLICATE_CONTRACT"]);
    const synthetic = dry(mem(), snap(DAY1, "2026-12-01T03:10:00Z", true), "2026-12-01"); expect(codes(synthetic)).toEqual(["SYNTHETIC_DUMP"]); expect(synthetic.counts.added).toBe(5); // it can be compared, never stored
    expect(codes(dry(mem(), snap([{ ...N1, und: "RELIANCE" }], "2026-12-01T03:10:00Z"), "2026-12-01"))).toEqual(["NO_CONTRACTS"]);
    for (const d of [synthetic, dry(mem(), snap([N1, { ...N1, token: 9999999 }], "2026-12-01T03:10:00Z"), "2026-12-01")]) expect(() => planInstrumentMasterApply(d)).toThrow(/cannot be applied/);
  });
});

describe("historical versus current resolution", () => {
  const Q = { underlying: "NIFTY", expiryDate: "2026-12-29", strike: 24500, optionType: "CE" as const };
  it("the row with the latest start on or before the day decides; before the first row the answer is 'not yet known', never a later row read backwards", () => {
    const { m } = threeDays();
    expect(resolveMasterContractAt(m.rows, Q, "2026-11-30")).toEqual({ status: "not_yet_known", firstKnownFrom: "2026-12-01" });
    expect(resolveMasterContractAt(m.rows, Q, "2026-12-01")).toMatchObject({ status: "found", current: false, versions: 3, row: { lotSize: 75, effectiveFrom: "2026-12-01" } });
    expect(resolveMasterContractAt(m.rows, Q, "2026-12-02")).toMatchObject({ status: "found", current: false, row: { lotSize: 75 } }); // the day before the change: the old lot
    expect(resolveMasterContractAt(m.rows, Q, "2026-12-03")).toMatchObject({ status: "found", current: false, row: { lotSize: 65, providerToken: "9000001" } }); // the day of the change: the new lot
    expect(resolveMasterContractAt(m.rows, Q, "2026-12-25")).toMatchObject({ status: "found", current: true, row: { lotSize: 65, providerToken: "9100001", effectiveFrom: "2026-12-10" } });
    expect(resolveMasterContractAt(m.rows, { ...Q, strike: 24550 }, "2026-12-25")).toEqual({ status: "not_in_master" }); // exact only: no nearest strike
    expect(resolveMasterContractAt(m.rows, { underlying: "SENSEX", expiryDate: "2026-12-24", strike: 82000, optionType: "CE" }, "2026-12-20")).toMatchObject({ status: "found", current: true, row: { lotSize: 20, effectiveFrom: "2026-12-01" } }); // missing from later files, still answered from its own row
    expect([...latestPerContract(m.rows, "2026-12-02").values()].map((r) => r.lotSize).sort()).toEqual([20, 35, 75, 75, 75]); expect(latestPerContract(m.rows).size).toBe(6);
  });
  it("the same contract listed on two exchanges is ambiguous unless the exchange is named", () => {
    const { m } = threeDays(), twin: StoredMasterContract = { ...(m.rows[3] as StoredMasterContract), id: "x-1", exchange: "XFO" };
    expect(resolveMasterContractAt([...m.rows, twin], Q, "2026-12-25")).toEqual({ status: "ambiguous", candidates: 2 });
    expect(resolveMasterContractAt([...m.rows, twin], { ...Q, exchange: "NFO" }, "2026-12-25")).toMatchObject({ status: "found", row: { exchange: "NFO", lotSize: 65 } });
  });
  it("as an options contract master: today's terms, a past day's terms, each with the provenance of the import that wrote the deciding row; never a test fixture, never 'exchange verified'", async () => {
    const { m } = threeDays(), master = createStoredContractMaster({ provider: "kite", contracts: m.rows, imports: m.imports, today: () => "2026-12-25" });
    const q = { underlying: "NIFTY" as const, strike: 24500, optionType: "CE" as const, expiry: { status: "full" as const, year: 2026, month: 12, day: 29 } } as never;
    const now = await master.lookup(q), then = await master.lookupAt(q, "2026-12-02");
    expect(now).toMatchObject({ status: "verified", masterName: "stored-master:kite", testFixture: false, contract: { lotSize: 65, contractId: "9100001", tickSizeRaw: "0.05", expiryDate: "2026-12-29", providerIdentity: { provider: "kite", exchange: "NFO", segment: "NFO-OPT" } },
      reference: { kind: "provider_snapshot", synthetic: false, collectedAsOf: "2026-12-10", snapshot: { provider: "kite", contentSha256: m.imports[2]?.contentSha256, csvFormat: "kite-instruments-v3" } } });
    expect(then).toMatchObject({ status: "verified", contract: { lotSize: 75, contractId: "9000001" }, reference: { collectedAsOf: "2026-12-01", snapshot: { contentSha256: m.imports[0]?.contentSha256 } } });
    expect((await master.lookupAt(q, "2026-11-30")).status).toBe("not_found");
    expect((await createStoredContractMaster({ provider: "dhan", contracts: m.rows, imports: m.imports, today: () => "2026-12-25" }).lookup(q)).status).toBe("reference_empty"); // one provider's rows never answer for another
    expect((await createStoredContractMaster({ provider: "kite", contracts: m.rows, imports: [], today: () => "2026-12-25" }).lookup(q)).status).toBe("not_found"); // a row without its import has no provenance: not used
  });
});

describe("what the provider lists, beside the sizing terms (a report: sizing is not changed)", () => {
  it("lot sizes per underlying by expiry range; a revision shows as two ranges", () => {
    const { m } = threeDays(), listed = summariseListedLots([...latestPerContract(m.rows, "2026-12-11").values()], "2026-12-11");
    expect(listed.map((l) => [l.exchange, l.underlying, l.contracts, l.expiries, l.lots, l.tickSizesRaw])).toEqual([
      ["BFO", "SENSEX", 1, 1, [{ lotSize: 20, expiries: 1, firstExpiry: "2026-12-24", lastExpiry: "2026-12-24" }], ["0.05"]],
      ["NFO", "BANKNIFTY", 1, 1, [{ lotSize: 35, expiries: 1, firstExpiry: "2026-12-30", lastExpiry: "2026-12-30" }], ["0.10"]],
      ["NFO", "NIFTY", 3, 2, [{ lotSize: 65, expiries: 2, firstExpiry: "2026-12-29", lastExpiry: "2027-01-26" }], ["0.05"]]]); // the expired weekly is not listed any more
    const day2 = summariseListedLots(contractsOfSnapshot(snap([N1, N2, N4], "2026-12-03T03:10:00Z")), "2026-12-03").find((l) => l.underlying === "NIFTY");
    expect(day2?.lots).toEqual([{ lotSize: 75, expiries: 1, firstExpiry: "2026-12-29", lastExpiry: "2026-12-29" }, { lotSize: 65, expiries: 1, firstExpiry: "2027-01-26", lastExpiry: "2027-01-26" }]);
  });
  it("AGREES, DIFFERS, NO_SIZING_TERM and SIZING_TERM_AMBIGUOUS; the sizing term is never replaced by what the provider lists", () => {
    const { m } = threeDays(), listed = summariseListedLots([...latestPerContract(m.rows, "2026-12-11").values()], "2026-12-11");
    const term = (underlying: string, lotSize: number, exchange = "NSE", sourceKind = "OFFICIAL") => ({ exchange, underlying, instrumentType: "option", lotSize, sourceKind, effectiveFrom: "2026-01-01" });
    const r = crossCheckSizingTerms(listed, [term("NIFTY", 65), term("BANKNIFTY", 30, "NSE", "OPERATOR_FILE"), { ...term("SENSEX", 20, "BSE"), instrumentType: "future" }]);
    expect(r.map((x) => [x.underlying, x.status, x.sizingLotSize, x.sizingSourceKind, x.listedLotSizes])).toEqual([["SENSEX", "NO_SIZING_TERM", null, null, [20]], ["BANKNIFTY", "DIFFERS", 30, "OPERATOR_FILE", [35]], ["NIFTY", "AGREES", 65, "OFFICIAL", [65]]]);
    expect(r[1]?.detail).toMatch(/says 30; the provider lists 35 for 2026-12-30\.\.2026-12-30\. Sizing keeps using the sizing term/);
    expect(r[0]?.detail).toMatch(/sizing refuses it whatever the provider lists/);
    const two = crossCheckSizingTerms(listed.filter((l) => l.underlying === "NIFTY"), [term("NIFTY", 65, "NSE"), term("NIFTY", 50, "XYZ")]);
    expect(two[0]).toMatchObject({ status: "AGREES", sizingLotSize: 65 }); // NFO's exchange is NSE: that term is the one compared
    expect(crossCheckSizingTerms(listed.filter((l) => l.underlying === "NIFTY"), [term("NIFTY", 65, "AAA"), term("NIFTY", 50, "BBB")])[0]).toMatchObject({ status: "SIZING_TERM_AMBIGUOUS", sizingLotSize: null });
    const split = summariseListedLots(contractsOfSnapshot(snap([N1, N2, N4], "2026-12-03T03:10:00Z")), "2026-12-03");
    expect(crossCheckSizingTerms(split, [term("NIFTY", 65)])[0]).toMatchObject({ status: "DIFFERS", listedLotSizes: [75, 65] }); // two lot sizes listed: not "agrees" with either
  });
});

describe("the diff as shown, and the import document", () => {
  it("counts are complete; samples are bounded; every changed contract is listed; the checksum is the full diff's", () => {
    const many: Fx[] = Array.from({ length: 30 }, (_, i) => ({ token: 8000000 + i, und: "NIFTY", expiry: "2026-12-29", strike: 20000 + i * 50, type: "CE" as const, lot: 75 }));
    const s = snap(many, "2026-12-01T03:10:00Z"), d = dry(mem(), s, "2026-12-01"), v = viewInstrumentMasterDiff(d, contractsOfSnapshot(s), { sample: 5 });
    expect(v).toMatchObject({ counts: { inDump: 30, added: 30 }, appliable: true, rowsToWrite: 30, diffSha256: d.diffSha256, added: { truncated: true }, changed: { rows: [], truncated: false }, missingListed: { sample: [], truncated: false }, authority: "PROVIDER_LISTED" });
    expect(v.added.sample).toEqual(["NFO NIFTY 2026-12-29 20000 CE", "NFO NIFTY 2026-12-29 20050 CE", "NFO NIFTY 2026-12-29 20100 CE", "NFO NIFTY 2026-12-29 20150 CE", "NFO NIFTY 2026-12-29 20200 CE"]);
    expect(v.listed).toEqual([{ provider: "kite", exchange: "NFO", underlying: "NIFTY", contracts: 30, expiries: 1, lots: [{ lotSize: 75, expiries: 1, firstExpiry: "2026-12-29", lastExpiry: "2026-12-29" }], tickSizesRaw: ["0.05"] }]);
    expect(v.statement).toMatch(/NOT an exchange circular/);
    const blocked = viewInstrumentMasterDiff(dry(mem(), snap(many, "2026-12-01T03:10:00Z", true), "2026-12-01"), contractsOfSnapshot(s));
    expect([blocked.appliable, blocked.rowsToWrite, blocked.blockers.map((b) => b.code)]).toEqual([false, 0, ["SYNTHETIC_DUMP"]]);
    const { m, d2 } = threeDays(); expect(m.rows.length).toBe(10);
    expect(viewInstrumentMasterDiff(d2, contractsOfSnapshot(snap(DAY2, "2026-12-03T03:10:00Z"))).changed.rows).toEqual([
      { contract: "NFO NIFTY 2026-12-29 24500 CE", previousFrom: "2026-12-01", fields: [{ field: "lotSize", from: 75, to: 65 }] }, { contract: "NFO NIFTY 2026-12-29 24500 PE", previousFrom: "2026-12-01", fields: [{ field: "lotSize", from: 75, to: 65 }] }]);
  });
  it("a document with the file's text: the checksum is computed over the text received; with a snapshot: the offline command's; anything else is refused", () => {
    const text = csv(DAY1), now = new Date("2026-12-01T04:00:00Z"), doc = { format: INSTRUMENT_MASTER_IMPORT_FORMAT, provider: "kite", dataDate: "2026-12-01", retrievedAt: "2026-12-01T03:10:00Z", csv: text };
    const p = prepareContractMasterImport(doc, now);
    expect(p).toMatchObject({ provider: "kite", dataDate: "2026-12-01", carriedAs: "csv", expectedDiffSha256: null, snapshot: { synthetic: false, importedAt: "2026-12-01T04:00:00.000Z", counts: { rowsRead: 6, kept: 5 }, source: { retrievalTimeSource: "owner_supplied", retrievedAt: "2026-12-01T03:10:00.000Z" } } });
    expect(p.snapshot.source.contentSha256).toBe(createHash("sha256").update(text).digest("hex"));
    const viaSnapshot = prepareContractMasterImport({ format: INSTRUMENT_MASTER_IMPORT_FORMAT, provider: "kite", dataDate: "2026-12-01", snapshot: JSON.parse(JSON.stringify(p.snapshot)), expectedDiffSha256: "a".repeat(64) }, now);
    expect(viaSnapshot).toMatchObject({ carriedAs: "snapshot", expectedDiffSha256: "a".repeat(64) }); expect(viaSnapshot.snapshot.source.contentSha256).toBe(p.snapshot.source.contentSha256);
    expect(dry(mem(), viaSnapshot.snapshot, "2026-12-01").diffSha256).toBe(dry(mem(), p.snapshot, "2026-12-01").diffSha256); // either way of carrying the file gives the same diff
    const code = (raw: unknown): string => { try { prepareContractMasterImport(raw, now); return "(accepted)"; } catch (e) { return e instanceof InstrumentMasterImportError ? `${e.code}:${e.detail}` : `other:${String(e)}`; } };
    expect(code({ ...doc, format: "something-else" })).toMatch(/^UNKNOWN_FORMAT/); expect(code(null)).toMatch(/^UNKNOWN_FORMAT/); expect(code([doc])).toMatch(/^UNKNOWN_FORMAT/);
    expect(code({ ...doc, importedBy: "someone" })).toBe("BAD_FIELD:importedBy"); // who imported is the signed-in administrator, never a field
    expect(code({ ...doc, provider: "upstox" })).toBe("BAD_FIELD:provider"); expect(code({ ...doc, dataDate: "2026-13-01" })).toBe("BAD_FIELD:dataDate"); expect(code({ ...doc, retrievedAt: "yesterday" })).toBe("BAD_FIELD:retrievedAt");
    expect(code({ ...doc, retrievedAt: undefined })).toBe("BAD_FIELD:retrievedAt"); expect(code({ ...doc, expectedDiffSha256: "abc" })).toBe("BAD_FIELD:expectedDiffSha256");
    expect(code({ ...doc, snapshot: p.snapshot })).toBe("BAD_FIELD:exactly one of csv and snapshot"); expect(code({ ...doc, csv: undefined })).toBe("BAD_FIELD:exactly one of csv and snapshot");
    expect(code({ ...doc, csv: "https://api.kite.trade/instruments" })).toMatch(/^FILE_REFUSED:CSV header is not Kite's documented instruments dump/); // a URL is not a file: nothing is downloaded
    expect(code({ ...doc, sourceUrl: "https://example.invalid/x" })).toMatch(/^BAD_FIELD:sourceUrl/);
    expect(code({ format: INSTRUMENT_MASTER_IMPORT_FORMAT, provider: "dhan", dataDate: "2026-12-01", snapshot: p.snapshot })).toBe("BAD_FIELD:the snapshot is kite's, not dhan's");
    expect(code({ format: INSTRUMENT_MASTER_IMPORT_FORMAT, provider: "kite", dataDate: "2026-12-01", snapshot: { ...p.snapshot, liveMarketData: true } })).toMatch(/^FILE_REFUSED:invalid provider snapshot/);
  });
});

describe("open decision C3 (an expiry written without a year): the resolver exists and is OFF", () => {
  const q = { underlying: "NIFTY", strike: 24500, optionType: "CE" as const, day: 29, month: 12 };
  it("the setting: unset, empty or 'false' is off; only 'true' turns it on; anything else throws", () => {
    for (const v of [undefined, "", "false"]) expect(loadYearlessExpiryPolicy(v === undefined ? {} : { [YEARLESS_EXPIRY_ENV]: v })).toEqual({ enabled: false, maxMasterAgeDays: 7 });
    expect(loadYearlessExpiryPolicy({ [YEARLESS_EXPIRY_ENV]: "true" })).toEqual({ enabled: true, maxMasterAgeDays: 7 });
    for (const v of ["TRUE", "1", "yes", "on"]) expect(() => loadYearlessExpiryPolicy({ [YEARLESS_EXPIRY_ENV]: v }), v).toThrow(/must be "true" or "false"/);
  });
  it("off (the default): every question is answered 'disabled', whatever the master holds", () => {
    const { m } = threeDays();
    expect(resolveYearlessExpiry(m.rows, q, "2026-12-11", "2026-12-10")).toEqual({ status: "disabled" });
    expect(resolveYearlessExpiry(m.rows, q, "2026-12-11", "2026-12-10", loadYearlessExpiryPolicy({}))).toEqual({ status: "disabled" });
  });
  it("on (only if the owner decides so): exactly one listed, unexpired contract with that day and month resolves; two, none, or a stale master do not", () => {
    const { m } = threeDays(), on = { enabled: true, maxMasterAgeDays: 7 };
    expect(resolveYearlessExpiry(m.rows, q, "2026-12-11", "2026-12-10", on)).toEqual({ status: "resolved", year: 2026, expiryDate: "2026-12-29", masterDataDate: "2026-12-10" });
    expect(resolveYearlessExpiry(m.rows, { ...q, day: 28 }, "2026-12-11", "2026-12-10", on)).toEqual({ status: "not_found" }); // no nearest date
    expect(resolveYearlessExpiry(m.rows, q, "2026-12-30", "2026-12-29", on)).toEqual({ status: "not_found" }); // already expired on the day asked about: not "next year"
    const nextYear: StoredMasterContract = { ...(m.rows[3] as StoredMasterContract), id: "y-1", expiryDate: "2027-12-29" };
    expect(resolveYearlessExpiry([...m.rows, nextYear], q, "2026-12-11", "2026-12-10", on)).toEqual({ status: "ambiguous", candidates: 2 });
    expect(resolveYearlessExpiry(m.rows, q, "2026-12-20", "2026-12-10", on)).toEqual({ status: "master_stale", masterDataDate: "2026-12-10" }); // 10 days old: older than the 7 allowed
    expect(resolveYearlessExpiry(m.rows, q, "2026-12-11", null, on)).toEqual({ status: "master_stale", masterDataDate: null });
    expect(resolveYearlessExpiry(m.rows, q, "2026-12-09", "2026-12-10", on)).toEqual({ status: "master_stale", masterDataDate: "2026-12-10" }); // a master dated after the day asked about is not used for it
  });
});
