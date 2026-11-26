/**
 * 26 Nov 2026: Kite instruments dump → provider snapshot (the worker's options contract master). The CSV is a SYNTHETIC TEST FIXTURE with Kite's documented
 * dump columns; no request is made to Kite. Provider-listed is not exchange-independent verification.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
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
});
