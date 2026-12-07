/**
 * 26 Nov 2026: Kite instruments dump → provider snapshot (the worker's options contract master). The CSV is a SYNTHETIC TEST FIXTURE with Kite's documented
 * dump columns; no request is made to Kite. Provider-listed is not exchange-independent verification.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { buildKiteSnapshot, createProviderSnapshotContractMaster, KiteImportError, parseProviderSnapshotFile } from "../../../../packages/signals/src/options/index";

const CSV_PATH = "tests/fixtures/options/kite-instruments.TEST-FIXTURE.csv", csvText = readFileSync(CSV_PATH, "utf8");
const build = () => buildKiteSnapshot({ csvText, retrievedAt: "2026-11-26T03:50:00.000Z", retrievalTimeSource: "owner_supplied", importedAt: "2026-11-26T04:00:00.000Z", synthetic: true });
const dir = mkdtempSync(join(tmpdir(), "kite-import-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("Kite instruments dump → provider snapshot", () => {
  it("keeps only supported index options with a whole strike and an ISO expiry; skips and rejects the rest with reasons", () => {
    const s = build();
    expect(s.contracts.map((c) => `${c.underlyingSymbol} ${c.strike} ${c.optionType} ${c.expiryDate} lot ${c.lotSize} token ${c.securityId}`)).toEqual([
      "NIFTY 24500 CE 2026-12-29 lot 75 token 12345601", "NIFTY 24500 PE 2026-12-29 lot 75 token 12345602", "BANKNIFTY 56000 CE 2026-12-30 lot 35 token 12345603", "SENSEX 82000 CE 2026-12-24 lot 20 token 12345604",
    ]);
    expect(s.counts).toEqual({ rowsRead: 9, kept: 4, skipped: { not_index_option: 2, underlying_not_supported: 1 }, rejected: { strike_invalid_or_not_integer: 1, expiry_unrecognised: 1 } });
    expect(s).toMatchObject({ provider: "kite", importerVersion: "kite-importer-v1", liveMarketData: false, synthetic: true, source: { csvFormat: "kite-instruments-v3", retrievalTimeSource: "owner_supplied" } });
    expect(s.contracts[0]).toMatchObject({ tickSizeRaw: "0.05", symbolName: "NIFTY26DEC24500CE", exchange: "NFO", segment: "NFO-OPT" });
  });
  it("refuses a CSV that is not Kite's documented dump (never guesses columns)", () => {
    expect(() => buildKiteSnapshot({ csvText: "a,b\n1,2\n", retrievedAt: "2026-11-26T03:50:00Z", retrievalTimeSource: "owner_supplied", importedAt: "2026-11-26T04:00:00Z" })).toThrow(KiteImportError);
  });
  it("round-trips through the worker's snapshot validator and verifies an exact contract; a near miss is not found", async () => {
    const file = parseProviderSnapshotFile(JSON.parse(JSON.stringify(build())));
    const master = createProviderSnapshotContractMaster(file);
    expect(await master.lookup({ underlying: "NIFTY", strike: 24500, optionType: "CE", expiry: { year: 2026, month: 12, day: 29 } } as never)).toMatchObject({ status: "verified", contract: { lotSize: 75, contractId: "12345601", tickSizeRaw: "0.05" } });
    expect((await master.lookup({ underlying: "NIFTY", strike: 24550, optionType: "CE", expiry: { year: 2026, month: 12, day: 29 } } as never)).status).toBe("not_found");
    expect((await master.lookup({ underlying: "NIFTY", strike: 24500, optionType: "CE", expiry: { year: 2026, month: 12, day: 30 } } as never)).status).toBe("not_found");
  });
  it("a snapshot that mixes providers is refused (snapshots are never merged)", () => {
    const s = JSON.parse(JSON.stringify(build())); s.contracts[1].provider = "dhan";
    expect(() => parseProviderSnapshotFile(s)).toThrow(/contracts\[1\]\.provider/);
  });
  it("the script reads a LOCAL file only, writes the snapshot, enables nothing; refuses a URL", () => {
    const out = join(dir, "kite.json"), env = { PATH: process.env["PATH"] ?? "", HOME: process.env["HOME"] ?? "" };
    const r = spawnSync("npx", ["tsx", "scripts/options-import-kite.ts", "--csv", CSV_PATH, "--retrieved-at", "2026-11-26T03:50:00Z", "--out", out], { encoding: "utf8", env });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/Imported 4 of 9 rows \(kite-instruments-v3\)/);
    expect(r.stdout).toMatch(/Not enabled anywhere/);
    expect(JSON.parse(readFileSync(out, "utf8")).provider).toBe("kite");
    expect(spawnSync("npx", ["tsx", "scripts/options-import-kite.ts", "--csv", "https://api.kite.trade/instruments"], { encoding: "utf8", env }).status).toBe(2);
  });
  it("step 45: --compare-with prints the offline dry-run diff against an older snapshot (changed lot size, added, missing) and writes nothing more", () => {
    const env = { PATH: process.env["PATH"] ?? "", HOME: process.env["HOME"] ?? "" }, older = join(dir, "older.json"), newer = join(dir, "newer.json"), newerCsv = join(dir, "newer.TEST-FIXTURE.csv");
    // TEST FIXTURE: the same hand-made rows with the NIFTY lot listed as 65 instead of 75, one new strike, and the SENSEX row removed
    writeFileSync(newerCsv, csvText.split("\n").filter((l) => !l.includes("SENSEX26DEC82000CE")).map((l) => (l.includes("NIFTY26DEC24500") ? l.replace(",75,", ",65,") : l)).join("\n") + '12345609,48233,NIFTY26DEC24700CE,"NIFTY",0,2026-12-29,24700.0,0.05,65,CE,NFO-OPT,NFO\n');
    expect(spawnSync("npx", ["tsx", "scripts/options-import-kite.ts", "--csv", CSV_PATH, "--retrieved-at", "2026-11-26T03:50:00Z", "--out", older], { encoding: "utf8", env }).status).toBe(0);
    const r = spawnSync("npx", ["tsx", "scripts/options-import-kite.ts", "--csv", newerCsv, "--retrieved-at", "2026-11-27T03:50:00Z", "--out", newer, "--compare-with", older], { encoding: "utf8", env });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/Dry run against the older snapshot \([0-9a-f]{12}, IST day 2026-11-26\); this file as of 2026-11-27\. Nothing is written\./);
    expect(r.stdout).toMatch(/added 1, changed 2, unchanged 1, missing but unexpired 1, missing and expired 0 \(of 4 in this file, 4 in the older one\)/);
    expect(r.stdout).toMatch(/CHANGED NFO NIFTY 2026-12-29 24500 CE: lotSize 75 -> 65/); expect(r.stdout).toMatch(/ADDED \(first 1\): NFO NIFTY 2026-12-29 24700 CE/); expect(r.stdout).toMatch(/MISSING but unexpired \(first 1; kept, never deleted\): BFO SENSEX 2026-12-24 82000 CE/);
    expect(r.stdout).toMatch(/LISTED NFO NIFTY: lot 65 for 2026-12-29\.\.2026-12-29 \(3 contracts\)/); expect(r.stdout).toMatch(/A lot size seen here sizes nothing/); expect(r.stdout).not.toMatch(/WOULD NOT BE APPLIED/);
    expect(readdirSync(dir).sort()).toEqual(["kite.json", "newer.TEST-FIXTURE.csv", "newer.json", "older.json"]); // the two snapshots it was asked to write, nothing else
    const bad = spawnSync("npx", ["tsx", "scripts/options-import-kite.ts", "--csv", newerCsv, "--out", newer, "--compare-with", older, "--data-date", "27-11-2026"], { encoding: "utf8", env }); expect(bad.status).toBe(2);
    expect(spawnSync("npx", ["tsx", "scripts/options-import-kite.ts", "--csv", newerCsv, "--out", newer, "--data-date", "2026-11-27"], { encoding: "utf8", env }).status).toBe(2); // a data date without a comparison means nothing here
  });
});
