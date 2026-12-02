/**
 * EXPLICIT, OFFLINE import of a Kite Connect v3 instruments dump (`GET /instruments`, CSV) that YOU obtained through your own Kite connection
 * (26 Nov 2026). This command never downloads anything, never calls Kite, never runs in the background and is never invoked at startup. It reads one
 * local CSV, keeps the supported index options, and writes a provider snapshot JSON (default: data/options-snapshots/, git-ignored) that the worker
 * can use as its options contract master.
 *
 *   npm run options:import-kite -- --csv <local file> [--retrieved-at <ISO instant>] [--out <snapshot path>]
 *                                  [--compare-with <an OLDER snapshot written by this command> [--data-date <YYYY-MM-DD>]]
 *
 * Step 45 (MD-03). `--compare-with` adds an OFFLINE DRY RUN: what changed between the older snapshot and this file (added / changed / unchanged / missing contracts, with the changed
 * fields), computed by the same rule the stored contract master applies. It reads two local files, writes nothing more and touches no database. `--data-date` is the IST day this file
 * describes (default: the IST day it was retrieved). To UPDATE the stored contract master, an administrator imports the CSV (or the snapshot this command writes) on Platform datasets:
 * that import shows the same diff against the stored master and applies it only after it is confirmed.
 *
 * Without --retrieved-at the file's modification time is used and the snapshot says so (an ESTIMATE). Enable the
 * snapshot only by explicit configuration: TWINS_OPTIONS_PROVIDER_SNAPSHOT=<path> for the worker, or
 * `--provider-snapshot <path>` for options:preview. Provider-listed is NOT exchange-independent verification, live
 * entitlement or proof of current tradability. Exit codes: 0 imported, 1 import failed, 2 usage error.
 */
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { enforceLiveTradingGuard } from "../packages/config/src/liveGuard";
import { installNetworkGuard } from "../tests/support/networkGuard";
import { buildKiteSnapshot, KiteImportError } from "../packages/signals/src/options/kiteImport";
import { contractsOfSnapshot, diffInstrumentMaster, isYmd, istDayOf, viewInstrumentMasterDiff, type StoredMasterContract } from "../packages/signals/src/options/instrumentMaster";
import { parseProviderSnapshotFile, type ProviderSnapshotFile } from "../packages/signals/src/options/providerSnapshot";

installNetworkGuard();

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** OFFLINE dry run: the older snapshot stands in for the master as it was on the IST day that file was retrieved. Prints; writes nothing. */
function printComparison(older: ProviderSnapshotFile, snapshot: ProviderSnapshotFile, dataDate: string): void {
  const olderDay = istDayOf(new Date(older.source.retrievedAt));
  const master: StoredMasterContract[] = contractsOfSnapshot(older).map((c, n): StoredMasterContract => ({ ...c, id: `older-file-row-${n + 1}`, importId: "older-file", effectiveFrom: olderDay, changeKind: "ADDED", changedFields: [], supersedesId: null }));
  const diff = diffInstrumentMaster({ snapshot, dataDate, master, lastImport: { id: "older-file", dataDate: olderDay }, today: istDayOf(new Date()) }), v = viewInstrumentMasterDiff(diff, contractsOfSnapshot(snapshot), { sample: 10, maxChanged: 50 });
  console.log(`Dry run against the older snapshot (${older.source.contentSha256.slice(0, 12)}, IST day ${olderDay}); this file as of ${dataDate}. Nothing is written.`);
  console.log(`  added ${v.counts.added}, changed ${v.counts.changed}, unchanged ${v.counts.unchanged}, missing but unexpired ${v.counts.missingListed}, missing and expired ${v.counts.missingExpired} (of ${v.counts.inDump} in this file, ${v.basis.contractsInMaster} in the older one)`);
  console.log(`  changed fields: ${JSON.stringify(v.changedFieldCounts)}`);
  for (const c of v.changed.rows) console.log(`  CHANGED ${c.contract}: ${c.fields.map((f) => `${f.field} ${JSON.stringify(f.from)} -> ${JSON.stringify(f.to)}`).join(", ")}`);
  if (v.changed.truncated) console.log(`  ... and ${v.counts.changed - v.changed.rows.length} more changed contract(s)`);
  if (v.added.sample.length > 0) console.log(`  ADDED (first ${v.added.sample.length}): ${v.added.sample.join("; ")}${v.added.truncated ? "; ..." : ""}`);
  if (v.missingListed.sample.length > 0) console.log(`  MISSING but unexpired (first ${v.missingListed.sample.length}; kept, never deleted): ${v.missingListed.sample.join("; ")}${v.missingListed.truncated ? "; ..." : ""}`);
  for (const l of v.listed) console.log(`  LISTED ${l.exchange} ${l.underlying}: ${l.lots.map((x) => `lot ${x.lotSize} for ${x.firstExpiry}..${x.lastExpiry}`).join(", ")} (${l.contracts} contracts)`);
  for (const b of v.blockers) console.log(`  WOULD NOT BE APPLIED (${b.code}): ${b.detail}`);
  console.log("  NOTE: provider-listed only. A lot size seen here sizes nothing: sizing reads the official sizing terms an administrator enters.");
}

function main(argv: string[]): number {
  const opt: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? "";
    if (!["--csv", "--retrieved-at", "--out", "--compare-with", "--data-date"].includes(a)) { console.error(`usage error: unknown argument ${JSON.stringify(a)}`); return 2; }
    opt[a] = argv[++i] ?? "";
  }
  const csv = opt["--csv"];
  if (!csv) { console.error("usage: npm run options:import-kite -- --csv <local file> [--retrieved-at <ISO>] [--out <path>]"); return 2; }
  if (/^[a-z]+:\/\//i.test(csv)) { console.error("usage error: --csv must be a LOCAL file path; this command does not download."); return 2; }
  const compareWith = opt["--compare-with"], dataDateGiven = opt["--data-date"];
  if (compareWith !== undefined && (compareWith === "" || /^[a-z]+:\/\//i.test(compareWith))) { console.error("usage error: --compare-with must be a LOCAL snapshot file written by this command."); return 2; }
  if (dataDateGiven !== undefined && (compareWith === undefined || !isYmd(dataDateGiven))) { console.error("usage error: --data-date is a calendar day (YYYY-MM-DD) and is used only with --compare-with."); return 2; }
  try {
    const csvText = readFileSync(csv, "utf8");
    const given = opt["--retrieved-at"];
    const retrievedAt = given ?? statSync(csv).mtime.toISOString();
    const snapshot = buildKiteSnapshot({ csvText, retrievedAt: new Date(retrievedAt).toISOString(), retrievalTimeSource: given ? "owner_supplied" : "file_mtime_estimate", importedAt: new Date().toISOString() });
    if (snapshot.counts.kept === 0) { console.error("import FAILED: no supported index-option rows were kept; nothing written."); return 1; }
    const out = resolve(opt["--out"] ?? `${root}/data/options-snapshots/kite-${snapshot.source.contentSha256.slice(0, 12)}.snapshot.json`);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify(snapshot, null, 2)}\n`);
    console.log(`Imported ${snapshot.counts.kept} of ${snapshot.counts.rowsRead} rows (${snapshot.source.csvFormat}).`);
    console.log(`  skipped: ${JSON.stringify(snapshot.counts.skipped)}`);
    console.log(`  rejected: ${JSON.stringify(snapshot.counts.rejected)}`);
    console.log(`  sha256: ${snapshot.source.contentSha256}`);
    console.log(`  retrieved: ${snapshot.source.retrievedAt} (${snapshot.source.retrievalTimeSource})`);
    console.log(`  wrote: ${out}`);
    console.log("  NOTE: provider-listed only - not exchange-independent verification, live entitlement or proof of current tradability.");
    console.log("  Not enabled anywhere: set TWINS_OPTIONS_PROVIDER_SNAPSHOT or pass --provider-snapshot explicitly.");
    if (compareWith !== undefined) {
      let older: ProviderSnapshotFile;
      try { older = parseProviderSnapshotFile(JSON.parse(readFileSync(compareWith, "utf8"))); } catch (e) { console.error(`comparison FAILED: the older snapshot could not be read (${e instanceof Error ? e.message.slice(0, 160) : "unknown error"}). The new snapshot above WAS written.`); return 1; }
      if (older.provider !== "kite") { console.error("comparison FAILED: the older snapshot is not a Kite snapshot (providers are never compared with each other). The new snapshot above WAS written."); return 1; }
      printComparison(older, snapshot, dataDateGiven ?? istDayOf(new Date(snapshot.source.retrievedAt)));
    }
    return 0;
  } catch (err) {
    console.error(`import FAILED: ${err instanceof KiteImportError ? err.message : err instanceof Error ? `${err.name}` : "unknown error"}`);
    return 1;
  }
}

enforceLiveTradingGuard("options-import-kite");
process.exit(main(process.argv.slice(2)));
