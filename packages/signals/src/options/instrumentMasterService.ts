import { applyContractMasterImport, contractMasterBasis, contractMasterHistory, contractMasterInForce, listContractMasterImports, type ContractMasterBasis, type ContractMasterImportRow, type ContractMasterRow, type Db } from "@twins/database";
import {
  contractsOfSnapshot, crossCheckSizingTerms, diffInstrumentMaster, INSTRUMENT_MASTER_AUTHORITY, INSTRUMENT_MASTER_STATEMENT, istDayOf, planInstrumentMasterApply, resolveMasterContractAt, summariseListedLots, viewInstrumentMasterDiff,
  type InstrumentMasterDiff, type InstrumentMasterDiffView, type ListedLots, type MasterContractQuery, type MasterResolution, type SizingCrossCheck, type SizingTermFact, type StoredMasterContract,
} from "./instrumentMaster";
import { prepareContractMasterImport, type PreparedMasterImport } from "./instrumentMasterImport";
import type { SnapshotProvider } from "./providerSnapshot";

/**
 * The stored contract master's UPDATE PATH against the database (step 45, MD-03; migration 0104). An administrator imports a provider's instruments FILE; nothing here fetches anything.
 *
 *   dry run   `previewContractMasterImport`  reads the file and the master, returns the DIFF (added / changed / unchanged / missing, the changed fields, blockers, and `diffSha256`). Writes nothing.
 *   apply     `applyContractMaster`          needs the dry run's `diffSha256` sent back. Under the provider's lock it recomputes the diff from the state it locked; a different checksum
 *                                            (the master or the file changed since the dry run) or any blocker refuses it. Then one import row and the added / changed rows are appended.
 *
 * The same file again is EXISTS (nothing written). Who may apply is decided by the DATABASE (an active ADMIN only). Provider-listed data: sizing never reads it.
 */
type Tx = Pick<Db, "transaction">;
export type MasterApplyRefusal = "DIFF_REQUIRED" | "DIFF_MISMATCH" | "DIFF_BLOCKED";
export class InstrumentMasterApplyError extends Error {
  constructor(readonly code: MasterApplyRefusal, readonly detail: string) { super(`${code}: ${detail}`); this.name = "InstrumentMasterApplyError"; }
}
export interface StoredImportView { id: string; provider: SnapshotProvider; authority: typeof INSTRUMENT_MASTER_AUTHORITY; dataDate: string; contentSha256: string; sourceFormat: string; retrievedAt: string; retrievalTimeSource: string; importedBy: string; importedAt: string; counts: ContractMasterImportRow["counts"] }
const importView = (m: ContractMasterImportRow): StoredImportView => ({ id: m.id, provider: m.provider, authority: INSTRUMENT_MASTER_AUTHORITY, dataDate: m.dataDate, contentSha256: m.contentSha256, sourceFormat: m.sourceFormat, retrievedAt: m.retrievedAt, retrievalTimeSource: m.retrievalTimeSource, importedBy: m.importedBy, importedAt: m.importedAt, counts: m.counts });
const stored = (rows: readonly ContractMasterRow[]): StoredMasterContract[] => rows as StoredMasterContract[]; // the store's row is the pure module's row, field for field

function diffAgainst(p: PreparedMasterImport, basis: ContractMasterBasis, now: Date): InstrumentMasterDiff {
  return diffInstrumentMaster({ snapshot: p.snapshot, dataDate: p.dataDate, master: stored(basis.rows), lastImport: basis.lastImport ? { id: basis.lastImport.id, dataDate: basis.lastImport.dataDate } : null, today: istDayOf(now) });
}

export type ContractMasterPreview =
  | { status: "DIFF"; carriedAs: PreparedMasterImport["carriedAs"]; file: { rowsRead: number; kept: number; skipped: Record<string, number>; rejected: Record<string, number> }; diff: InstrumentMasterDiffView }
  | { status: "EXISTS"; import: StoredImportView };
/** DRY RUN. Throws `InstrumentMasterImportError` for a document or file that cannot be read. Writes nothing. */
export async function previewContractMasterImport(db: Tx, userId: string, raw: unknown, now: Date = new Date()): Promise<ContractMasterPreview> {
  const p = prepareContractMasterImport(raw, now), basis = await contractMasterBasis(db, userId, { provider: p.provider, contentSha256: p.snapshot.source.contentSha256 });
  if (basis.sameContent) return { status: "EXISTS", import: importView(basis.sameContent) };
  const diff = diffAgainst(p, basis, now);
  return { status: "DIFF", carriedAs: p.carriedAs, file: { rowsRead: p.snapshot.counts.rowsRead, kept: p.snapshot.counts.kept, skipped: p.snapshot.counts.skipped, rejected: p.snapshot.counts.rejected }, diff: viewInstrumentMasterDiff(diff, contractsOfSnapshot(p.snapshot)) };
}

export type ContractMasterApplied = { status: "CREATED"; import: StoredImportView; rowsWritten: number } | { status: "EXISTS"; import: StoredImportView };
/**
 * APPLY. Throws `InstrumentMasterImportError` (unreadable document or file) or `InstrumentMasterApplyError`:
 *   DIFF_REQUIRED  no `expectedDiffSha256` was sent (a file is never applied without its dry run);
 *   DIFF_MISMATCH  the diff computed now is not the one that was confirmed;
 *   DIFF_BLOCKED   the diff has a blocker (data date not later than the last file, synthetic file, duplicated contract, ...).
 */
export async function applyContractMaster(db: Tx, adminUserId: string, raw: unknown, now: Date = new Date()): Promise<ContractMasterApplied> {
  const p = prepareContractMasterImport(raw, now), src = p.snapshot.source;
  if (p.expectedDiffSha256 === null) throw new InstrumentMasterApplyError("DIFF_REQUIRED", "send the dry run's diffSha256 as expectedDiffSha256");
  const refusal: { error: InstrumentMasterApplyError | null } = { error: null };
  const r = await applyContractMasterImport(db, adminUserId, { provider: p.provider, contentSha256: src.contentSha256 }, (basis) => {
    const diff = diffAgainst(p, basis, now);
    if (diff.blockers.length > 0) { refusal.error = new InstrumentMasterApplyError("DIFF_BLOCKED", diff.blockers.map((b) => b.code).join(", ")); return { refused: "DIFF_BLOCKED" }; }
    if (diff.diffSha256 !== p.expectedDiffSha256) { refusal.error = new InstrumentMasterApplyError("DIFF_MISMATCH", "the contract master or the file changed since the dry run: run it again and confirm the new diff"); return { refused: "DIFF_MISMATCH" }; }
    return {
      import: { provider: p.provider, sourceUrl: src.sourceUrl, sourceFormat: src.csvFormat, importerVersion: p.snapshot.importerVersion, contentSha256: src.contentSha256, dataDate: p.dataDate, retrievedAt: src.retrievedAt, retrievalTimeSource: src.retrievalTimeSource, diffSha256: diff.diffSha256,
        counts: { rowsRead: p.snapshot.counts.rowsRead, rowsKept: diff.counts.inDump, added: diff.counts.added, changed: diff.counts.changed, unchanged: diff.counts.unchanged, missingListed: diff.counts.missingListed, missingExpired: diff.counts.missingExpired } },
      rows: planInstrumentMasterApply(diff).map((x) => ({ exchange: x.exchange, underlying: x.underlying, expiryDate: x.expiryDate, strike: x.strike, optionType: x.optionType, segment: x.segment, lotSize: x.lotSize, tickSizeRaw: x.tickSizeRaw, providerToken: x.providerToken, tradingSymbol: x.tradingSymbol, changeKind: x.changeKind, changedFields: x.changedFields, supersedesId: x.supersedesId })),
    };
  });
  if (r.status === "REFUSED") throw refusal.error ?? new InstrumentMasterApplyError("DIFF_BLOCKED", r.reason);
  return r.status === "CREATED" ? { status: "CREATED", import: importView(r.import), rowsWritten: r.rowsWritten } : { status: "EXISTS", import: importView(r.import) };
}

export interface ContractMasterProviderState { provider: SnapshotProvider; lastImport: StoredImportView; /** whole IST days from the last file's data date to today */ ageDays: number; contractsListed: number; truncated: boolean; listed: ListedLots[]; sizingCrossCheck: SizingCrossCheck[] }
export interface ContractMasterOverview { authority: typeof INSTRUMENT_MASTER_AUTHORITY; statement: string; asOfDay: string; providers: ContractMasterProviderState[]; imports: StoredImportView[] }
/**
 * What the master holds TODAY: per provider, its last applied file, how old it is, what it lists as unexpired per underlying (lot sizes by expiry range), and where that DISAGREES with the
 * option sizing terms in force (`sizingInForce`: pass only the rows that decide today). A report: nothing is written and no sizing term is touched.
 */
export async function contractMasterOverview(db: Tx, userId: string, o: { sizingInForce: readonly SizingTermFact[]; now?: Date }): Promise<ContractMasterOverview> {
  const asOfDay = istDayOf(o.now ?? new Date()), imports = await listContractMasterImports(db, userId, { limit: 20 }), providers: ContractMasterProviderState[] = [];
  for (const provider of ["kite", "dhan"] as const) {
    const last = (await listContractMasterImports(db, userId, { provider, limit: 1 }))[0];
    if (!last) continue;
    const inForce = await contractMasterInForce(db, userId, { provider, day: asOfDay }), listed = summariseListedLots(stored(inForce.rows), asOfDay);
    providers.push({ provider, lastImport: importView(last), ageDays: Math.round((Date.parse(`${asOfDay}T00:00:00Z`) - Date.parse(`${last.dataDate}T00:00:00Z`)) / 86_400_000), contractsListed: inForce.rows.length, truncated: inForce.truncated, listed, sizingCrossCheck: crossCheckSizingTerms(listed, o.sizingInForce) });
  }
  return { authority: INSTRUMENT_MASTER_AUTHORITY, statement: INSTRUMENT_MASTER_STATEMENT, asOfDay, providers, imports: imports.map(importView) };
}

/** HISTORICAL VERSUS CURRENT: the terms the master held for one exactly named contract on an IST day (see `resolveMasterContractAt`). */
export async function contractTermsAt(db: Tx, userId: string, q: MasterContractQuery, asOfDay: string): Promise<MasterResolution> {
  const rows = await contractMasterHistory(db, userId, { underlying: q.underlying, expiryDate: q.expiryDate, strike: q.strike, optionType: q.optionType, ...(q.provider ? { provider: q.provider } : {}) });
  return resolveMasterContractAt(stored(rows), q, asOfDay);
}
