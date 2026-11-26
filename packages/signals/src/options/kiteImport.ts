import { createHash } from "node:crypto";
import { SUPPORTED_UNDERLYINGS } from "./types";
import { parseCsv, expiryDatePart } from "./dhanImport";
import { KITE_IMPORTER_VERSION, PROVIDER_LISTED_STATEMENT, SNAPSHOT_SCHEMA_VERSION, type ProviderContractRow, type ProviderSnapshotFile } from "./providerSnapshot";

/**
 * Pure, offline importer for a Kite Connect v3 instruments dump (`GET /instruments`, CSV) the owner obtained through their own Kite connection
 * (26 Nov 2026, final completion mission, Phase 7). It turns the dump into a PROVIDER SNAPSHOT, the contract master format the worker already accepts
 * (`TWINS_OPTIONS_PROVIDER_SNAPSHOT`), so Telegram option claims can be checked against what Kite listed. The feed's own instrument reference cannot do
 * this: it keeps no strike, tick size or token.
 *
 * Columns are Kite's documented dump columns. Only index options of the supported underlyings are kept (segment NFO-OPT / BFO-OPT, instrument_type CE/PE,
 * name NIFTY / BANKNIFTY / SENSEX); everything else is skipped, not rejected. A kept row needs a whole-number strike, a YYYY-MM-DD expiry, a positive whole
 * lot size; the tick size is kept verbatim; `instrument_token` is kept as the provider's contract id. Nothing is guessed: a malformed row is rejected
 * with a fixed reason and counted. Provider-listed is NOT exchange-independent verification, live entitlement or proof of current tradability.
 */
export const KITE_DUMP_COLUMNS = ["instrument_token", "exchange_token", "tradingsymbol", "name", "last_price", "expiry", "strike", "tick_size", "lot_size", "instrument_type", "segment", "exchange"] as const;
const OPTION_SEGMENTS = new Set(["NFO-OPT", "BFO-OPT"]);
const POS_NUMBER = /^\d+(\.\d+)?$/;

export class KiteImportError extends Error {}

export interface KiteImportInput {
  csvText: string;
  retrievedAt: string;
  retrievalTimeSource: "owner_supplied" | "file_mtime_estimate";
  importedAt: string;
  synthetic?: boolean;
}

export function buildKiteSnapshot(input: KiteImportInput): ProviderSnapshotFile {
  if (Number.isNaN(new Date(input.retrievedAt).getTime())) throw new KiteImportError("retrievedAt must be a valid ISO instant");
  const rows = parseCsv(input.csvText);
  const header = rows[0]?.map((x) => x.trim());
  if (!header) throw new KiteImportError("CSV is empty");
  const missing = KITE_DUMP_COLUMNS.filter((c) => !header.includes(c));
  if (missing.length > 0) throw new KiteImportError(`CSV header is not Kite's documented instruments dump (missing ${missing.join(", ")}); refusing to guess columns`);
  const idx = (n: (typeof KITE_DUMP_COLUMNS)[number]) => header.indexOf(n);
  const skipped: Record<string, number> = {}, rejected: Record<string, number> = {};
  const bump = (m: Record<string, number>, k: string) => { m[k] = (m[k] ?? 0) + 1; };
  const contracts: ProviderContractRow[] = [];
  for (const cells of rows.slice(1)) {
    const get = (n: (typeof KITE_DUMP_COLUMNS)[number]) => (cells[idx(n)] ?? "").trim();
    if (cells.length !== header.length) { bump(rejected, "column_count_mismatch"); continue; }
    const segment = get("segment"), optionType = get("instrument_type");
    if (!OPTION_SEGMENTS.has(segment) || (optionType !== "CE" && optionType !== "PE")) { bump(skipped, "not_index_option"); continue; }
    const underlying = get("name").toUpperCase();
    if (!SUPPORTED_UNDERLYINGS.includes(underlying as never)) { bump(skipped, "underlying_not_supported"); continue; }
    const expiryRaw = get("expiry"), expiryDate = expiryDatePart(expiryRaw);
    if (!expiryDate) { bump(rejected, "expiry_unrecognised"); continue; }
    const strikeRaw = get("strike"), strikeNum = POS_NUMBER.test(strikeRaw) ? Number(strikeRaw) : NaN;
    if (!Number.isInteger(strikeNum) || strikeNum <= 0) { bump(rejected, "strike_invalid_or_not_integer"); continue; }
    const lotRaw = get("lot_size"), lotSize = POS_NUMBER.test(lotRaw) ? Number(lotRaw) : NaN;
    if (!Number.isInteger(lotSize) || lotSize <= 0) { bump(rejected, "lot_size_invalid"); continue; }
    const exchange = get("exchange"), token = get("instrument_token"), symbol = get("tradingsymbol"), tick = get("tick_size");
    if (!exchange) { bump(rejected, "exchange_missing"); continue; }
    if (!/^\d{1,12}$/.test(token)) { bump(rejected, "instrument_token_invalid"); continue; }
    const row: ProviderContractRow = { provider: "kite", exchange, segment, instrument: "OPTIDX", securityId: token, underlyingSymbol: underlying, strike: strikeNum, optionType, expiryDate, expiryRaw, lotSize };
    if (symbol) { row.symbolName = symbol; row.displayName = symbol; }
    if (tick !== "" && POS_NUMBER.test(tick) && Number(tick) > 0) row.tickSizeRaw = tick;
    else if (tick !== "") { bump(rejected, "tick_size_invalid"); continue; }
    contracts.push(row);
  }
  return {
    referenceKind: "provider_instrument_snapshot", provider: "kite", snapshotSchemaVersion: SNAPSHOT_SCHEMA_VERSION, importerVersion: KITE_IMPORTER_VERSION,
    synthetic: input.synthetic ?? false, liveMarketData: false, statement: PROVIDER_LISTED_STATEMENT, importedAt: input.importedAt,
    source: { sourceUrl: "https://api.kite.trade/instruments", retrievedAt: input.retrievedAt, retrievalTimeSource: input.retrievalTimeSource, contentSha256: createHash("sha256").update(input.csvText).digest("hex"), csvFormat: "kite-instruments-v3", columnsSeen: header },
    counts: { rowsRead: rows.length - 1, kept: contracts.length, skipped, rejected },
    contracts,
  };
}
