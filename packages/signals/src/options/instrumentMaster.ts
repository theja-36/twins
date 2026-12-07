import { createHash } from "node:crypto";
import type { ContractQuery, ContractVerification, OptionsContractMaster, ReferenceInfo, SnapshotProvenance, VerifiedContract } from "./master";
import { SNAPSHOT_SCHEMA_VERSION, type ProviderSnapshotFile, type SnapshotProvider } from "./providerSnapshot";
import type { OptionType } from "./types";

/**
 * STORED CONTRACT MASTER (step 45, requirement MD-03): the update path of a provider's instruments dump, as pure functions. No I/O, no clock, no network.
 * Stored in `options_contract_master_imports` / `options_contract_master` (migration 0104); read and written through `instrumentMasterService.ts`.
 *
 * WHAT IT IS. One row per option contract (provider, exchange, underlying, expiry, strike, CE/PE) and START DATE, holding what the provider's file listed for it: segment, lot size, tick size
 * (verbatim), the provider's own token and trading symbol. Every row belongs to one import, and the import carries the provenance: provider, file format, SHA-256 of the file, the DATA DATE
 * (the IST calendar day the file describes), when it was retrieved and which administrator imported it.
 * WHAT IT IS NOT. It is PROVIDER-LISTED data ({@link INSTRUMENT_MASTER_AUTHORITY}), never an exchange circular. It is kept BESIDE the official sizing terms (`quant_sizing_terms`) and is never
 * read by sizing: a lot size seen here sizes nothing. {@link crossCheckSizingTerms} only REPORTS where the two disagree.
 *
 * THE UPDATE RULE (append-only, effective-dated).
 *   ADDED       a contract the master does not hold           -> one new row, effective from the data date
 *   CHANGED     a held contract whose terms differ            -> one new row, effective from the data date, naming the row it supersedes and the fields that changed; the old row stays
 *   UNCHANGED   a held contract with identical terms          -> nothing is written
 *   MISSING     a held contract the file no longer lists      -> nothing is written and NOTHING IS DELETED; counted (already expired = expected, still unexpired = reported by name)
 * "Effective from" is therefore the first data date on which the provider's file showed those terms: what TWINS KNEW from that day. It is not the exchange's legal effective date.
 * RESOLUTION (historical versus current). For a contract and an IST day, the row with the LATEST start date on or before that day decides. Before the first row there is no answer
 * ("not yet known"), never a later row read backwards.
 * A file can be applied only with a data date LATER than the last applied import of that provider, so an older file can never be slipped in underneath the history
 * (the database refuses it too). ONE file per provider and day: the file is expected to be the provider's whole list, so a partial file (one exchange only) shows the
 * other exchange's contracts as "missing"; they are reported and kept.
 */
export const INSTRUMENT_MASTER_AUTHORITY = "PROVIDER_LISTED";
export const INSTRUMENT_MASTER_DIFF_VERSION = "instrument-master-diff-v1";
export const INSTRUMENT_MASTER_STATEMENT =
  "Provider-listed only: the contract master records what a provider's instruments file listed on its data date. It is NOT an exchange circular, NOT official sizing terms and NOT proof that a contract is tradable. Sizing never reads it.";

export const MASTER_FIELDS = ["segment", "lotSize", "tickSizeRaw", "providerToken", "tradingSymbol"] as const;
export type MasterField = (typeof MASTER_FIELDS)[number];

export interface MasterContractKey { provider: SnapshotProvider; exchange: string; underlying: string; expiryDate: string; strike: number; optionType: OptionType }
export interface MasterTerms { segment: string; lotSize: number; tickSizeRaw: string | null; providerToken: string | null; tradingSymbol: string | null }
export interface MasterContract extends MasterContractKey, MasterTerms {}
/** A row as stored. `effectiveFrom` is its import's data date; `supersedesId` is the row it replaced from that day (null for a contract's first row). */
export interface StoredMasterContract extends MasterContract { id: string; importId: string; effectiveFrom: string; changeKind: "ADDED" | "CHANGED"; changedFields: MasterField[]; supersedesId: string | null }
/** One applied import: the provenance of every row it wrote. */
export interface MasterImportRecord {
  id: string; provider: SnapshotProvider; authority: typeof INSTRUMENT_MASTER_AUTHORITY; sourceUrl: string; sourceFormat: string; importerVersion: string; contentSha256: string;
  dataDate: string; retrievedAt: string; retrievalTimeSource: "owner_supplied" | "file_mtime_estimate"; importedBy: string; importedAt: string; diffSha256: string;
  counts: { rowsRead: number; rowsKept: number; added: number; changed: number; unchanged: number; missingListed: number; missingExpired: number };
}

export const masterKey = (c: MasterContractKey): string => `${c.provider}|${c.exchange}|${c.underlying}|${c.expiryDate}|${c.strike}|${c.optionType}`;
const YMD = /^\d{4}-\d{2}-\d{2}$/;
export const isYmd = (s: unknown): s is string => typeof s === "string" && YMD.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
/** The exchange's calendar day (IST, UTC+05:30, no daylight saving) of an instant. */
export const istDayOf = (at: Date): string => new Date(at.getTime() + 330 * 60_000).toISOString().slice(0, 10);

/** The contracts of an imported provider snapshot, in master shape. Nothing is converted: the tick size stays the provider's own text. */
export function contractsOfSnapshot(file: ProviderSnapshotFile): MasterContract[] {
  return file.contracts.map((c) => ({ provider: c.provider, exchange: c.exchange, underlying: c.underlyingSymbol, expiryDate: c.expiryDate, strike: c.strike, optionType: c.optionType,
    segment: c.segment, lotSize: c.lotSize, tickSizeRaw: c.tickSizeRaw ?? null, providerToken: c.securityId ?? null, tradingSymbol: c.symbolName ?? null }));
}

/** The row that decides for each contract on `asOfDay` (the latest start on or before it); with no day, each contract's newest row. */
export function latestPerContract<T extends MasterContractKey & { effectiveFrom: string }>(rows: readonly T[], asOfDay?: string): Map<string, T> {
  const out = new Map<string, T>();
  for (const r of rows) {
    if (asOfDay !== undefined && r.effectiveFrom > asOfDay) continue;
    const k = masterKey(r), cur = out.get(k);
    if (!cur || cur.effectiveFrom < r.effectiveFrom) out.set(k, r);
  }
  return out;
}

export type MasterBlockerCode = "SYNTHETIC_DUMP" | "NO_CONTRACTS" | "DUPLICATE_CONTRACT" | "DATA_DATE_INVALID" | "DATA_DATE_IN_FUTURE" | "DATA_DATE_NOT_LATER" | "RETRIEVED_BEFORE_DATA_DATE" | "CONTRACT_EXPIRED_BEFORE_DATA_DATE";
export interface MasterBlocker { code: MasterBlockerCode; detail: string }
export interface MasterFieldChange { field: MasterField; from: string | number | null; to: string | number | null }
export interface MasterChange { contract: MasterContract; previous: { id: string; effectiveFrom: string }; fields: MasterFieldChange[] }
export interface InstrumentMasterDiff {
  diffVersion: typeof INSTRUMENT_MASTER_DIFF_VERSION; provider: SnapshotProvider; authority: typeof INSTRUMENT_MASTER_AUTHORITY; contentSha256: string; dataDate: string;
  /** What the file was compared against: the provider's last applied import (null = the master holds nothing of this provider yet). */
  basis: { lastImportId: string | null; lastDataDate: string | null; /** contracts the file was compared against */ contractsInMaster: number };
  counts: { inDump: number; added: number; changed: number; unchanged: number; missingListed: number; missingExpired: number };
  changedFieldCounts: Record<MasterField, number>;
  added: MasterContract[]; changed: MasterChange[];
  /** Held, not yet expired on the data date, and absent from the file. Reported, never deleted. */
  missingListed: MasterContract[];
  /** A diff with a blocker can be shown but never applied. */
  blockers: MasterBlocker[];
  /** SHA-256 over the whole decision (file, data date, basis, every added and changed row). Applying requires the administrator to send back exactly this value. */
  diffSha256: string;
}

export interface DiffInput {
  snapshot: ProviderSnapshotFile;
  /** The IST calendar day the file describes (YYYY-MM-DD), stated by the administrator. */
  dataDate: string;
  /**
   * The stored rows of this provider to compare against. Every row may be given; it is enough to give each contract's rows that had not expired on the last import's data date
   * (an older contract cannot be in a valid later file: see CONTRACT_EXPIRED_BEFORE_DATA_DATE), which is what the service loads.
   */
  master: readonly StoredMasterContract[];
  /** The provider's last applied import, or null. */
  lastImport: Pick<MasterImportRecord, "id" | "dataDate"> | null;
  /** Today's IST day, from the caller's clock. */
  today: string;
}

/** The fields of `b` that differ from `a` (empty: identical terms). */
const termChanges = (a: MasterTerms, b: MasterTerms): MasterFieldChange[] => MASTER_FIELDS.filter((f) => a[f] !== b[f]).map((f) => ({ field: f, from: a[f], to: b[f] }));
const byKey = (a: MasterContractKey, b: MasterContractKey): number => (masterKey(a) < masterKey(b) ? -1 : masterKey(a) > masterKey(b) ? 1 : 0);
const plainContract = (c: MasterContract): MasterContract => ({ provider: c.provider, exchange: c.exchange, underlying: c.underlying, expiryDate: c.expiryDate, strike: c.strike, optionType: c.optionType, segment: c.segment, lotSize: c.lotSize, tickSizeRaw: c.tickSizeRaw, providerToken: c.providerToken, tradingSymbol: c.tradingSymbol });

/** DRY RUN: what applying this file would do. Writes nothing; the result is the same for the same inputs (sorted, hashed). */
export function diffInstrumentMaster(i: DiffInput): InstrumentMasterDiff {
  const provider = i.snapshot.provider, blockers: MasterBlocker[] = [];
  const mine = i.master.filter((r) => r.provider === provider), current = latestPerContract(mine);
  const dump = contractsOfSnapshot(i.snapshot), seen = new Map<string, MasterContract>();
  let duplicates = 0;
  for (const c of dump) { const k = masterKey(c); if (seen.has(k)) duplicates += 1; else seen.set(k, c); }

  if (i.snapshot.synthetic) blockers.push({ code: "SYNTHETIC_DUMP", detail: "the file is marked synthetic (a fixture): it can be compared but never stored" });
  if (dump.length === 0) blockers.push({ code: "NO_CONTRACTS", detail: "the file holds no supported index-option contract" });
  if (duplicates > 0) blockers.push({ code: "DUPLICATE_CONTRACT", detail: `${duplicates} row(s) repeat a contract already in the file: an ambiguous file is not applied` });
  const dateOk = isYmd(i.dataDate);
  if (!dateOk) blockers.push({ code: "DATA_DATE_INVALID", detail: "the data date must be a calendar day (YYYY-MM-DD)" });
  else {
    if (i.dataDate > i.today) blockers.push({ code: "DATA_DATE_IN_FUTURE", detail: `the data date ${i.dataDate} is after today (${i.today}, IST)` });
    if (i.lastImport && i.dataDate <= i.lastImport.dataDate) blockers.push({ code: "DATA_DATE_NOT_LATER", detail: `the last applied ${provider} file has data date ${i.lastImport.dataDate}; a file must be later than it (history is never rewritten underneath)` });
    if (istDayOf(new Date(i.snapshot.source.retrievedAt)) < i.dataDate) blockers.push({ code: "RETRIEVED_BEFORE_DATA_DATE", detail: "the file was retrieved before the day it is said to describe" });
    const expired = dump.filter((c) => c.expiryDate < i.dataDate).length;
    if (expired > 0) blockers.push({ code: "CONTRACT_EXPIRED_BEFORE_DATA_DATE", detail: `${expired} contract(s) in the file expired before ${i.dataDate}: the stated data date does not fit the file` });
  }

  const added: MasterContract[] = [], changed: MasterChange[] = [], changedFieldCounts = Object.fromEntries(MASTER_FIELDS.map((f) => [f, 0])) as Record<MasterField, number>;
  let unchanged = 0;
  for (const [k, c] of seen) {
    const held = current.get(k);
    if (!held) { added.push(c); continue; }
    const fields = termChanges(held, c);
    if (fields.length === 0) { unchanged += 1; continue; }
    for (const f of fields) changedFieldCounts[f.field] += 1;
    changed.push({ contract: c, previous: { id: held.id, effectiveFrom: held.effectiveFrom }, fields });
  }
  const missing = [...current.values()].filter((r) => !seen.has(masterKey(r)));
  const missingListed = dateOk ? missing.filter((r) => r.expiryDate >= i.dataDate).map(plainContract).sort(byKey) : [], missingExpired = missing.length - missingListed.length;
  added.sort(byKey); changed.sort((a, b) => byKey(a.contract, b.contract));

  const basis = { lastImportId: i.lastImport?.id ?? null, lastDataDate: i.lastImport?.dataDate ?? null, contractsInMaster: current.size };
  const counts = { inDump: seen.size, added: added.length, changed: changed.length, unchanged, missingListed: missingListed.length, missingExpired };
  const diffSha256 = createHash("sha256").update(JSON.stringify([INSTRUMENT_MASTER_DIFF_VERSION, provider, i.snapshot.source.contentSha256, i.dataDate, basis.lastImportId, counts,
    added.map((c) => [masterKey(c), c.segment, c.lotSize, c.tickSizeRaw, c.providerToken, c.tradingSymbol]),
    changed.map((c) => [masterKey(c.contract), c.previous.id, c.fields.map((f) => [f.field, f.from, f.to])]), missingListed.map(masterKey), blockers.map((b) => b.code)])).digest("hex");
  return { diffVersion: INSTRUMENT_MASTER_DIFF_VERSION, provider, authority: INSTRUMENT_MASTER_AUTHORITY, contentSha256: i.snapshot.source.contentSha256, dataDate: i.dataDate, basis, counts, changedFieldCounts, added, changed, missingListed, blockers, diffSha256 };
}

export interface PlannedMasterRow extends MasterContract { effectiveFrom: string; changeKind: "ADDED" | "CHANGED"; changedFields: MasterField[]; supersedesId: string | null }
/** The rows applying a diff appends. Unchanged and missing contracts produce none. A diff with a blocker produces an error, not a plan. */
export function planInstrumentMasterApply(diff: InstrumentMasterDiff): PlannedMasterRow[] {
  if (diff.blockers.length > 0) throw new Error(`the diff cannot be applied: ${diff.blockers.map((b) => b.code).join(", ")}`);
  return [
    ...diff.added.map((c): PlannedMasterRow => ({ ...plainContract(c), effectiveFrom: diff.dataDate, changeKind: "ADDED", changedFields: [], supersedesId: null })),
    ...diff.changed.map((c): PlannedMasterRow => ({ ...plainContract(c.contract), effectiveFrom: diff.dataDate, changeKind: "CHANGED", changedFields: c.fields.map((f) => f.field), supersedesId: c.previous.id })),
  ];
}

/**
 * The diff as it is SHOWN (a first file adds thousands of rows; a screen and a response need the numbers and a bounded sample, not every row). Counts are always complete; `added` and
 * `missingListed` are the first `sample` in contract order with `truncated` saying whether more exist; EVERY changed contract is listed up to `maxChanged` (a change is what a person must read).
 * `listed` is what the FILE lists per underlying on its data date (lot sizes by expiry range). `diffSha256` is the full diff's, unchanged: it is what apply must be sent.
 */
export interface InstrumentMasterDiffView {
  diffVersion: typeof INSTRUMENT_MASTER_DIFF_VERSION; provider: SnapshotProvider; authority: typeof INSTRUMENT_MASTER_AUTHORITY; statement: string; contentSha256: string; dataDate: string; diffSha256: string;
  basis: InstrumentMasterDiff["basis"]; counts: InstrumentMasterDiff["counts"]; changedFieldCounts: Record<MasterField, number>; blockers: MasterBlocker[]; appliable: boolean; rowsToWrite: number;
  added: { sample: string[]; truncated: boolean }; missingListed: { sample: string[]; truncated: boolean };
  changed: { rows: Array<{ contract: string; previousFrom: string; fields: MasterFieldChange[] }>; truncated: boolean };
  listed: ListedLots[];
}
/** `NFO NIFTY 2026-12-29 24500 CE`: a contract as a person reads it (the provider is the diff's own). */
export const contractLabel = (c: MasterContractKey): string => `${c.exchange} ${c.underlying} ${c.expiryDate} ${c.strike} ${c.optionType}`;
export function viewInstrumentMasterDiff(diff: InstrumentMasterDiff, dump: readonly MasterContract[], o: { sample?: number; maxChanged?: number } = {}): InstrumentMasterDiffView {
  const sample = o.sample ?? 20, maxChanged = o.maxChanged ?? 200, cut = (cs: readonly MasterContract[]) => ({ sample: cs.slice(0, sample).map(contractLabel), truncated: cs.length > sample });
  return { diffVersion: diff.diffVersion, provider: diff.provider, authority: diff.authority, statement: INSTRUMENT_MASTER_STATEMENT, contentSha256: diff.contentSha256, dataDate: diff.dataDate, diffSha256: diff.diffSha256,
    basis: diff.basis, counts: diff.counts, changedFieldCounts: diff.changedFieldCounts, blockers: diff.blockers, appliable: diff.blockers.length === 0, rowsToWrite: diff.blockers.length === 0 ? diff.added.length + diff.changed.length : 0,
    added: cut(diff.added), missingListed: cut(diff.missingListed),
    changed: { rows: diff.changed.slice(0, maxChanged).map((c) => ({ contract: contractLabel(c.contract), previousFrom: c.previous.effectiveFrom, fields: c.fields })), truncated: diff.changed.length > maxChanged },
    listed: isYmd(diff.dataDate) ? summariseListedLots(dump, diff.dataDate) : [] };
}

// ── historical versus current resolution ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export type MasterResolution =
  | { status: "found"; row: StoredMasterContract; /** true when no later row exists for this contract */ current: boolean; versions: number }
  | { status: "not_yet_known"; firstKnownFrom: string }
  | { status: "not_in_master" }
  | { status: "ambiguous"; candidates: number };
export interface MasterContractQuery { underlying: string; expiryDate: string; strike: number; optionType: OptionType; provider?: SnapshotProvider; exchange?: string }
/** The terms the master held for an exactly named contract on an IST day. Exact matching only; two listings (two exchanges or providers) of the same contract are "ambiguous", never chosen between. */
export function resolveMasterContractAt(rows: readonly StoredMasterContract[], q: MasterContractQuery, asOfDay: string): MasterResolution {
  const hits = rows.filter((r) => r.underlying === q.underlying && r.expiryDate === q.expiryDate && r.strike === q.strike && r.optionType === q.optionType && (q.provider === undefined || r.provider === q.provider) && (q.exchange === undefined || r.exchange === q.exchange));
  if (hits.length === 0) return { status: "not_in_master" };
  const keys = new Set(hits.map(masterKey));
  if (keys.size > 1) return { status: "ambiguous", candidates: keys.size };
  const sorted = [...hits].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom)), known = sorted.filter((r) => r.effectiveFrom <= asOfDay), row = known[known.length - 1];
  if (!row) return { status: "not_yet_known", firstKnownFrom: (sorted[0] as StoredMasterContract).effectiveFrom };
  return { status: "found", row, current: row === sorted[sorted.length - 1], versions: sorted.length };
}

/**
 * The stored master as an options contract master (the interface claim verification already uses). `lookup` answers with the terms in force TODAY (the caller's clock); `lookupAt` with those of a
 * past day. A hit is reported as a provider snapshot, with the provenance of the import that wrote the deciding row: provider-listed, never exchange verification.
 * This factory is NOT wired into the worker: the worker's master is still chosen only by its two explicit settings.
 */
export interface StoredContractMaster extends OptionsContractMaster { lookupAt(q: ContractQuery, asOfDay: string): Promise<ContractVerification> }
export function createStoredContractMaster(o: { provider: SnapshotProvider; contracts: readonly StoredMasterContract[]; imports: readonly MasterImportRecord[]; today: () => string }): StoredContractMaster {
  const rows = o.contracts.filter((r) => r.provider === o.provider), imports = new Map(o.imports.map((m) => [m.id, m]));
  const isoOf = (e: ContractQuery["expiry"]) => `${e.year}-${String(e.month).padStart(2, "0")}-${String(e.day).padStart(2, "0")}`, name = `stored-master:${o.provider}`;
  const lookupAt = async (q: ContractQuery, asOfDay: string): Promise<ContractVerification> => {
    if (rows.length === 0) return { status: "reference_empty" };
    const r = resolveMasterContractAt(rows, { underlying: q.underlying, expiryDate: isoOf(q.expiry), strike: q.strike, optionType: q.optionType }, asOfDay);
    if (r.status === "ambiguous") return { status: "ambiguous", candidates: r.candidates };
    if (r.status !== "found") return { status: "not_found" };
    const row = r.row, imp = imports.get(row.importId);
    if (!imp) return { status: "not_found" }; // a row without its import has no provenance: it is not used
    const snapshot: SnapshotProvenance = { provider: imp.provider, sourceUrl: imp.sourceUrl, retrievedAt: imp.retrievedAt, retrievalTimeSource: imp.retrievalTimeSource, contentSha256: imp.contentSha256, importerVersion: imp.importerVersion, snapshotSchemaVersion: SNAPSHOT_SCHEMA_VERSION, importedAt: imp.importedAt, csvFormat: imp.sourceFormat };
    const reference: ReferenceInfo = { kind: "provider_snapshot", version: `${imp.provider}-master:${imp.contentSha256.slice(0, 12)}@${row.effectiveFrom}`, source: `Stored contract master (${imp.provider} instruments file, data date ${imp.dataDate})`, collectedAsOf: imp.dataDate, synthetic: false, entryCount: rows.length, snapshot };
    const identity: NonNullable<VerifiedContract["providerIdentity"]> = { provider: row.provider, exchange: row.exchange, segment: row.segment, instrument: "OPTIDX" };
    if (row.providerToken) identity.securityId = row.providerToken;
    if (row.tradingSymbol) identity.symbolName = row.tradingSymbol;
    const contract: VerifiedContract = { expiryDate: row.expiryDate, lotSize: row.lotSize, providerIdentity: identity };
    if (row.providerToken) contract.contractId = row.providerToken;
    if (row.tickSizeRaw) contract.tickSizeRaw = row.tickSizeRaw;
    return { status: "verified", masterName: name, testFixture: false, reference, contract };
  };
  return { name, isTestFixture: false, lookup: (q) => lookupAt(q, o.today()), lookupAt };
}

// ── what the provider lists per underlying, and where it disagrees with the official sizing terms (a report; sizing is not changed) ──────────────────────────────────────────────────────────
export interface ListedLots { provider: SnapshotProvider; exchange: string; underlying: string; contracts: number; expiries: number; lots: Array<{ lotSize: number; expiries: number; firstExpiry: string; lastExpiry: string }>; tickSizesRaw: string[] }
/** Per underlying, the lot sizes of the contracts that are still unexpired on `asOfDay`, by expiry range. A lot revision shows as two entries with adjoining expiry ranges. */
export function summariseListedLots(contracts: readonly MasterContract[], asOfDay: string): ListedLots[] {
  const groups = new Map<string, MasterContract[]>();
  for (const c of contracts) if (c.expiryDate >= asOfDay) { const k = `${c.provider}|${c.exchange}|${c.underlying}`; (groups.get(k) ?? groups.set(k, []).get(k) as MasterContract[]).push(c); }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, cs]) => {
    const first = cs[0] as MasterContract, perLot = new Map<number, Set<string>>();
    for (const c of cs) (perLot.get(c.lotSize) ?? perLot.set(c.lotSize, new Set()).get(c.lotSize) as Set<string>).add(c.expiryDate);
    const lots = [...perLot.entries()].map(([lotSize, e]) => { const s = [...e].sort(); return { lotSize, expiries: s.length, firstExpiry: s[0] as string, lastExpiry: s[s.length - 1] as string }; }).sort((a, b) => a.firstExpiry.localeCompare(b.firstExpiry) || a.lotSize - b.lotSize);
    return { provider: first.provider, exchange: first.exchange, underlying: first.underlying, contracts: cs.length, expiries: new Set(cs.map((c) => c.expiryDate)).size, lots, tickSizesRaw: [...new Set(cs.map((c) => c.tickSizeRaw).filter((t): t is string => t !== null))].sort() };
  });
}

export interface SizingTermFact { exchange: string; underlying: string; instrumentType: string; lotSize: number; sourceKind: string; effectiveFrom: string }
export interface SizingCrossCheck { provider: SnapshotProvider; exchange: string; underlying: string; status: "AGREES" | "DIFFERS" | "NO_SIZING_TERM" | "SIZING_TERM_AMBIGUOUS"; sizingLotSize: number | null; sizingSourceKind: string | null; listedLotSizes: number[]; detail: string }
/** A derivatives segment and the exchange it belongs to (a sizing term may be entered under either name). Nothing else is treated as the same exchange. */
const PARENT_EXCHANGE: Readonly<Record<string, string>> = { NFO: "NSE", BFO: "BSE" };
/**
 * Compares the option sizing terms IN FORCE (the caller passes only the rows that decide today) with what the provider lists, per underlying name. A REPORT ONLY: no sizing term is created,
 * changed or overridden, and a disagreement does not stop or alter sizing. AGREES only when every unexpired listed expiry has the sizing term's lot size. When option terms are in force
 * for the same underlying name on more than one exchange, the one on the listing's own exchange (NFO or its exchange NSE; BFO or BSE) is compared; if that does not single one out, the
 * answer is SIZING_TERM_AMBIGUOUS and nothing is compared.
 */
export function crossCheckSizingTerms(listed: readonly ListedLots[], sizingInForce: readonly SizingTermFact[]): SizingCrossCheck[] {
  return listed.map((l): SizingCrossCheck => {
    const named = sizingInForce.filter((t) => t.underlying === l.underlying && t.instrumentType === "option"), lotSizes = l.lots.map((x) => x.lotSize);
    const onExchange = named.filter((t) => t.exchange === l.exchange || t.exchange === PARENT_EXCHANGE[l.exchange]), candidates = named.length <= 1 ? named : onExchange;
    const base = { provider: l.provider, exchange: l.exchange, underlying: l.underlying, listedLotSizes: lotSizes };
    if (named.length === 0) return { ...base, status: "NO_SIZING_TERM", sizingLotSize: null, sizingSourceKind: null, detail: `no option sizing term is in force for ${l.underlying}: sizing refuses it whatever the provider lists` };
    const term = candidates.length === 1 ? candidates[0] : undefined;
    if (!term) return { ...base, status: "SIZING_TERM_AMBIGUOUS", sizingLotSize: null, sizingSourceKind: null, detail: `${named.length} option sizing terms are in force for ${l.underlying} (${named.map((t) => t.exchange).sort().join(", ")}) and none can be matched to ${l.exchange} alone: not compared` };
    const agrees = lotSizes.length === 1 && lotSizes[0] === term.lotSize;
    return { ...base, status: agrees ? "AGREES" : "DIFFERS", sizingLotSize: term.lotSize, sizingSourceKind: term.sourceKind,
      detail: agrees ? `the sizing term (${term.sourceKind}, from ${term.effectiveFrom}) and every listed expiry say ${term.lotSize}` : `the sizing term (${term.sourceKind}, from ${term.effectiveFrom}) says ${term.lotSize}; the provider lists ${l.lots.map((x) => `${x.lotSize} for ${x.firstExpiry}..${x.lastExpiry}`).join(", ")}. Sizing keeps using the sizing term` };
  });
}

// ── open decision C3: an expiry written without a year. OFF unless the owner turns it on; this file does not decide it ──────────────────────────────────────────────────────────────────────
export const YEARLESS_EXPIRY_ENV = "TWINS_OPTIONS_YEARLESS_EXPIRY_FROM_MASTER";
export interface YearlessExpiryPolicy { enabled: boolean; /** the master must have been confirmed by an import at most this many days before the day asked about */ maxMasterAgeDays: number }
export const YEARLESS_EXPIRY_OFF: YearlessExpiryPolicy = { enabled: false, maxMasterAgeDays: 7 };
/** `true` turns the resolver on, unset or `false` leaves it off, anything else THROWS (a misspelt setting never becomes either answer). */
export function loadYearlessExpiryPolicy(env: Record<string, string | undefined> = process.env): YearlessExpiryPolicy {
  const v = env[YEARLESS_EXPIRY_ENV];
  if (v === undefined || v === "" || v === "false") return YEARLESS_EXPIRY_OFF;
  if (v === "true") return { enabled: true, maxMasterAgeDays: 7 };
  throw new Error(`${YEARLESS_EXPIRY_ENV} must be "true" or "false"`);
}
export type YearlessExpiryResolution =
  | { status: "disabled" }
  | { status: "master_stale"; masterDataDate: string | null }
  | { status: "not_found" }
  | { status: "ambiguous"; candidates: number }
  | { status: "resolved"; year: number; expiryDate: string; masterDataDate: string };
export interface YearlessExpiryQuery { underlying: string; strike: number; optionType: OptionType; day: number; month: number }
/**
 * Day and month without a year, against the contracts the master lists as unexpired on `asOfDay` (the IST day of the message): resolved ONLY when exactly one expiry date matches the
 * underlying, strike, CE/PE, day and month. No nearest date, no "this year" assumption; with the policy off the answer is always "disabled".
 */
export function resolveYearlessExpiry(rows: readonly StoredMasterContract[], q: YearlessExpiryQuery, asOfDay: string, masterDataDate: string | null, policy: YearlessExpiryPolicy = YEARLESS_EXPIRY_OFF): YearlessExpiryResolution {
  if (!policy.enabled) return { status: "disabled" };
  const age = masterDataDate === null ? null : Math.round((Date.parse(`${asOfDay}T00:00:00Z`) - Date.parse(`${masterDataDate}T00:00:00Z`)) / 86_400_000);
  if (masterDataDate === null || age === null || age < 0 || age > policy.maxMasterAgeDays) return { status: "master_stale", masterDataDate };
  const mmdd = `-${String(q.month).padStart(2, "0")}-${String(q.day).padStart(2, "0")}`;
  const dates = new Set([...latestPerContract(rows, asOfDay).values()].filter((r) => r.underlying === q.underlying && r.strike === q.strike && r.optionType === q.optionType && r.expiryDate >= asOfDay && r.expiryDate.endsWith(mmdd)).map((r) => r.expiryDate));
  if (dates.size === 0) return { status: "not_found" };
  if (dates.size > 1) return { status: "ambiguous", candidates: dates.size };
  const expiryDate = [...dates][0] as string;
  return { status: "resolved", year: Number(expiryDate.slice(0, 4)), expiryDate, masterDataDate };
}
