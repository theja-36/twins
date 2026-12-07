import { buildDhanSnapshot, DhanImportError } from "./dhanImport";
import { isYmd } from "./instrumentMaster";
import { buildKiteSnapshot, KiteImportError } from "./kiteImport";
import { parseProviderSnapshotFile, ProviderSnapshotError, type ProviderSnapshotFile, type SnapshotProvider } from "./providerSnapshot";

/**
 * The document an administrator imports to update the stored contract master (step 45, MD-03). Pure: it reads no file and calls nobody.
 *
 *   { format: "twins-contract-master-import-v1", provider: "kite" | "dhan", dataDate: "YYYY-MM-DD",
 *     csv: "<the provider's instruments file, as text>", retrievedAt: "<when YOU downloaded it, ISO instant>", sourceUrl?: "<https, Dhan only>"
 *       - or -
 *     snapshot: { ...the provider snapshot written by `npm run options:import-kite` / `options:import-dhan` from that file... },
 *     expectedDiffSha256?: "<the dry run's diffSha256; required to APPLY, ignored by a dry run>" }
 *
 * EXACTLY ONE of `csv` and `snapshot`. With `csv` the SHA-256 is computed here, over the text received. With `snapshot` the checksum, retrieval time and counts are the ones the offline
 * command recorded when it read the file (use it when the file is too large to send). `dataDate` is the IST calendar day the file describes, stated by the administrator: it becomes the
 * start date of every row the import writes. Strict: an unknown field, a malformed value or a file the provider's importer refuses is an error; nothing is repaired or guessed.
 */
export const INSTRUMENT_MASTER_IMPORT_FORMAT = "twins-contract-master-import-v1";
export type MasterImportErrorCode = "UNKNOWN_FORMAT" | "BAD_FIELD" | "FILE_REFUSED";
export class InstrumentMasterImportError extends Error {
  constructor(readonly code: MasterImportErrorCode, readonly detail: string) { super(`${code}: ${detail}`); this.name = "InstrumentMasterImportError"; }
}
export interface PreparedMasterImport { provider: SnapshotProvider; dataDate: string; snapshot: ProviderSnapshotFile; expectedDiffSha256: string | null; /** how the file arrived: its text (checksum computed here) or the offline command's snapshot */ carriedAs: "csv" | "snapshot" }

const FIELDS = ["format", "provider", "dataDate", "csv", "retrievedAt", "sourceUrl", "snapshot", "expectedDiffSha256"];
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
/** Kite's whole instruments file is about 10 MB of text; a larger text is not this file. */
export const MASTER_IMPORT_MAX_CSV_CHARS = 20_000_000;

export function prepareContractMasterImport(raw: unknown, importedAt: Date): PreparedMasterImport {
  const fail = (code: MasterImportErrorCode, detail: string): never => { throw new InstrumentMasterImportError(code, detail); };
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return fail("UNKNOWN_FORMAT", "not an object");
  const r = raw as Record<string, unknown>;
  if (r["format"] !== INSTRUMENT_MASTER_IMPORT_FORMAT) return fail("UNKNOWN_FORMAT", `format must be ${INSTRUMENT_MASTER_IMPORT_FORMAT}`);
  for (const k of Object.keys(r)) if (!FIELDS.includes(k)) fail("BAD_FIELD", k);
  const provider: SnapshotProvider = r["provider"] === "kite" || r["provider"] === "dhan" ? r["provider"] : fail("BAD_FIELD", "provider");
  const dataDate: string = isYmd(r["dataDate"]) ? r["dataDate"] : fail("BAD_FIELD", "dataDate");
  const exp = r["expectedDiffSha256"], expectedDiffSha256: string | null = exp === undefined || exp === null ? null : typeof exp === "string" && /^[0-9a-f]{64}$/.test(exp) ? exp : fail("BAD_FIELD", "expectedDiffSha256");
  const hasCsv = r["csv"] !== undefined, hasSnapshot = r["snapshot"] !== undefined;
  if (hasCsv === hasSnapshot) fail("BAD_FIELD", "exactly one of csv and snapshot");
  if (hasSnapshot) {
    if (r["retrievedAt"] !== undefined || r["sourceUrl"] !== undefined) fail("BAD_FIELD", "retrievedAt and sourceUrl belong to csv; a snapshot carries its own");
    let snapshot: ProviderSnapshotFile;
    try { snapshot = parseProviderSnapshotFile(r["snapshot"]); } catch (e) { return fail("FILE_REFUSED", e instanceof ProviderSnapshotError ? e.message : "the snapshot could not be read"); }
    if (snapshot.provider !== provider) fail("BAD_FIELD", `the snapshot is ${snapshot.provider}'s, not ${provider}'s`);
    return { provider, dataDate, snapshot, expectedDiffSha256, carriedAs: "snapshot" };
  }
  const csv = r["csv"];
  if (typeof csv !== "string" || csv.length === 0 || csv.length > MASTER_IMPORT_MAX_CSV_CHARS) return fail("BAD_FIELD", "csv");
  const at = r["retrievedAt"];
  if (typeof at !== "string" || !ISO_INSTANT.test(at) || Number.isNaN(Date.parse(at))) return fail("BAD_FIELD", "retrievedAt");
  const retrievedAt = new Date(at).toISOString(), stamp = importedAt.toISOString();
  try {
    if (provider === "kite") {
      if (r["sourceUrl"] !== undefined) fail("BAD_FIELD", "sourceUrl (Kite's file has one fixed source)");
      return { provider, dataDate, snapshot: buildKiteSnapshot({ csvText: csv, retrievedAt, retrievalTimeSource: "owner_supplied", importedAt: stamp }), expectedDiffSha256, carriedAs: "csv" };
    }
    const url = r["sourceUrl"];
    if (typeof url !== "string" || !/^https:\/\/[^\s]{4,300}$/.test(url)) return fail("BAD_FIELD", "sourceUrl");
    return { provider, dataDate, snapshot: buildDhanSnapshot({ csvText: csv, sourceUrl: url, retrievedAt, retrievalTimeSource: "owner_supplied", importedAt: stamp }), expectedDiffSha256, carriedAs: "csv" };
  } catch (e) {
    if (e instanceof InstrumentMasterImportError) throw e;
    return fail("FILE_REFUSED", e instanceof KiteImportError || e instanceof DhanImportError ? e.message : "the file could not be read as the provider's instruments file");
  }
}
