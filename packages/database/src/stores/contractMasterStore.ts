/**
 * Step 45 (MD-03, migration 0104): persistence of the STORED options contract master, the effective-dated record of what a provider's instruments file listed.
 * `options_contract_master_imports` holds one row per applied file (its provenance); `options_contract_master` one row per contract and start date. Both are append-only: this file has
 * no update and no delete. Every call runs under `withUser`, so row-level security decides: any bound user reads, only an ACTIVE ADMINISTRATOR adds (the database refuses anyone else).
 * PROVIDER-LISTED data. Sizing never reads these tables (it reads `quant_sizing_terms`); nothing here writes an order, a fill, a position, a decision or a sizing term.
 */
import { sql } from "drizzle-orm";
import type { Db } from "../client";
import { withUser, type UserTx } from "../withUser";

type X = Pick<Db, "execute">;
type Tx = Pick<Db, "transaction">;
const x = (tx: unknown): X => tx as X;
const rowsOf = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Array<Record<string, unknown>>;
const iso = (v: unknown): string => new Date(v as string).toISOString();
const txt = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

export type ContractMasterProvider = "kite" | "dhan";
export type ContractMasterField = "segment" | "lotSize" | "tickSizeRaw" | "providerToken" | "tradingSymbol";
export interface ContractMasterImportRow {
  id: string; provider: ContractMasterProvider; authority: "PROVIDER_LISTED"; sourceUrl: string; sourceFormat: string; importerVersion: string; contentSha256: string; dataDate: string;
  retrievedAt: string; retrievalTimeSource: "owner_supplied" | "file_mtime_estimate"; importedBy: string; importedAt: string; diffSha256: string;
  counts: { rowsRead: number; rowsKept: number; added: number; changed: number; unchanged: number; missingListed: number; missingExpired: number };
}
export interface ContractMasterRow {
  id: string; importId: string; provider: ContractMasterProvider; exchange: string; underlying: string; expiryDate: string; strike: number; optionType: "CE" | "PE"; segment: string; lotSize: number;
  tickSizeRaw: string | null; providerToken: string | null; tradingSymbol: string | null; effectiveFrom: string; changeKind: "ADDED" | "CHANGED"; changedFields: ContractMasterField[]; supersedesId: string | null;
}
export type ContractMasterImportInsert = Omit<ContractMasterImportRow, "id" | "authority" | "importedBy" | "importedAt">;
export type ContractMasterInsert = Omit<ContractMasterRow, "id" | "importId" | "provider" | "effectiveFrom">;

const IMPORT_COLS = sql`id, imported_by, provider, authority, source_url, source_format, importer_version, content_sha256, data_date::text as data_date_t, retrieved_at, retrieval_time_source, diff_sha256, rows_read, rows_kept, added, changed, unchanged, missing_listed, missing_expired, imported_at`;
const importOf = (r: Record<string, unknown>): ContractMasterImportRow => ({
  id: r["id"] as string, provider: r["provider"] as ContractMasterProvider, authority: "PROVIDER_LISTED", sourceUrl: r["source_url"] as string, sourceFormat: r["source_format"] as string, importerVersion: r["importer_version"] as string,
  contentSha256: r["content_sha256"] as string, dataDate: String(r["data_date_t"]).slice(0, 10), retrievedAt: iso(r["retrieved_at"]), retrievalTimeSource: r["retrieval_time_source"] as ContractMasterImportRow["retrievalTimeSource"],
  importedBy: r["imported_by"] as string, importedAt: iso(r["imported_at"]), diffSha256: r["diff_sha256"] as string,
  counts: { rowsRead: Number(r["rows_read"]), rowsKept: Number(r["rows_kept"]), added: Number(r["added"]), changed: Number(r["changed"]), unchanged: Number(r["unchanged"]), missingListed: Number(r["missing_listed"]), missingExpired: Number(r["missing_expired"]) },
});
const ROW_COLS = sql`id, import_id, provider, exchange, underlying, expiry::text as expiry_t, strike, option_type, segment, lot_size, tick_size_raw, provider_token, trading_symbol, effective_from::text as effective_from_t, change_kind, changed_fields, supersedes_id`;
const rowOf = (r: Record<string, unknown>): ContractMasterRow => ({
  id: r["id"] as string, importId: r["import_id"] as string, provider: r["provider"] as ContractMasterProvider, exchange: r["exchange"] as string, underlying: r["underlying"] as string, expiryDate: String(r["expiry_t"]).slice(0, 10),
  strike: Number(r["strike"]), optionType: r["option_type"] as "CE" | "PE", segment: r["segment"] as string, lotSize: Number(r["lot_size"]), tickSizeRaw: txt(r["tick_size_raw"]), providerToken: txt(r["provider_token"]), tradingSymbol: txt(r["trading_symbol"]),
  effectiveFrom: String(r["effective_from_t"]).slice(0, 10), changeKind: r["change_kind"] as "ADDED" | "CHANGED", changedFields: (Array.isArray(r["changed_fields"]) ? r["changed_fields"] : []) as ContractMasterField[], supersedesId: txt(r["supersedes_id"]),
});

/** The same lock the database's import guard takes (migration 0104): held from BEFORE the master is read until the transaction ends, so two imports of one provider cannot interleave. */
const lockProvider = (tx: UserTx, provider: ContractMasterProvider): Promise<unknown> => x(tx).execute(sql`select pg_advisory_xact_lock(1953745, hashtext(${provider}))`);

const lastImportIn = async (tx: UserTx, provider: ContractMasterProvider): Promise<ContractMasterImportRow | null> => {
  const r = rowsOf(await x(tx).execute(sql`select ${IMPORT_COLS} from options_contract_master_imports where provider = ${provider} order by data_date desc limit 1`))[0];
  return r ? importOf(r) : null;
};
/** Each contract's NEWEST row, for the contracts that had not expired on `notExpiredOn` (null: every contract). This is what a new file is compared against. */
const latestRowsIn = async (tx: UserTx, provider: ContractMasterProvider, notExpiredOn: string | null): Promise<ContractMasterRow[]> =>
  rowsOf(await x(tx).execute(sql`select distinct on (exchange, underlying, expiry, strike, option_type) ${ROW_COLS} from options_contract_master
    where provider = ${provider} and (${notExpiredOn}::date is null or expiry >= ${notExpiredOn}::date) order by exchange, underlying, expiry, strike, option_type, effective_from desc`)).map(rowOf);

export interface ContractMasterBasis { lastImport: ContractMasterImportRow | null; /** the import that already stored this exact file, if any */ sameContent: ContractMasterImportRow | null; rows: ContractMasterRow[] }
const basisIn = async (tx: UserTx, provider: ContractMasterProvider, contentSha256: string): Promise<ContractMasterBasis> => {
  const lastImport = await lastImportIn(tx, provider), same = rowsOf(await x(tx).execute(sql`select ${IMPORT_COLS} from options_contract_master_imports where provider = ${provider} and content_sha256 = ${contentSha256} limit 1`))[0];
  return { lastImport, sameContent: same ? importOf(same) : null, rows: await latestRowsIn(tx, provider, lastImport?.dataDate ?? null) };
};
/** READ ONLY: what a file of this provider would be compared against right now (the dry run). */
export async function contractMasterBasis(db: Tx, userId: string, o: { provider: ContractMasterProvider; contentSha256: string }): Promise<ContractMasterBasis> {
  return withUser(db, userId, (tx) => basisIn(tx, o.provider, o.contentSha256));
}

export type ContractMasterApplyResult =
  | { status: "CREATED"; import: ContractMasterImportRow; rowsWritten: number }
  | { status: "EXISTS"; import: ContractMasterImportRow }
  | { status: "REFUSED"; reason: string };
/**
 * APPLY, in ONE transaction: lock the provider, read the basis, let `decide` compute what to write from THAT basis (so the diff applied is the diff of the state actually locked), then
 * append the import and its rows. `decide` returns the import record and rows, or a refusal (nothing is written). The same file again -> EXISTS, nothing written.
 * The DATABASE decides whether the caller may write (an active ADMIN only), refuses a data date that is not later than the last one, and stamps the import time.
 */
export async function applyContractMasterImport(db: Tx, adminUserId: string, o: { provider: ContractMasterProvider; contentSha256: string },
  decide: (basis: ContractMasterBasis) => { import: ContractMasterImportInsert; rows: readonly ContractMasterInsert[] } | { refused: string }): Promise<ContractMasterApplyResult> {
  return withUser(db, adminUserId, async (tx): Promise<ContractMasterApplyResult> => {
    await lockProvider(tx, o.provider);
    const basis = await basisIn(tx, o.provider, o.contentSha256);
    if (basis.sameContent) return { status: "EXISTS", import: basis.sameContent };
    const d = decide(basis);
    if ("refused" in d) return { status: "REFUSED", reason: d.refused };
    const m = d.import, c = m.counts;
    const ins = rowsOf(await x(tx).execute(sql`insert into options_contract_master_imports (imported_by, provider, source_url, source_format, importer_version, content_sha256, data_date, retrieved_at, retrieval_time_source, diff_sha256, rows_read, rows_kept, added, changed, unchanged, missing_listed, missing_expired)
      values (${adminUserId}::uuid, ${o.provider}, ${m.sourceUrl}, ${m.sourceFormat}, ${m.importerVersion}, ${o.contentSha256}, ${m.dataDate}::date, ${m.retrievedAt}::timestamptz, ${m.retrievalTimeSource}, ${m.diffSha256}, ${c.rowsRead}, ${c.rowsKept}, ${c.added}, ${c.changed}, ${c.unchanged}, ${c.missingListed}, ${c.missingExpired})
      returning ${IMPORT_COLS}`))[0];
    if (!ins) throw new Error("contract master: the import row was not stored");
    const stored = importOf(ins);
    let rowsWritten = 0;
    for (let i = 0; i < d.rows.length; i += 1000) {
      const chunk = d.rows.slice(i, i + 1000);
      const r = rowsOf(await x(tx).execute(sql`insert into options_contract_master (import_id, provider, exchange, underlying, expiry, strike, option_type, segment, lot_size, tick_size_raw, provider_token, trading_symbol, effective_from, change_kind, changed_fields, supersedes_id)
        select ${stored.id}::uuid, ${o.provider}, j->>'exchange', j->>'underlying', (j->>'expiryDate')::date, (j->>'strike')::int, j->>'optionType', j->>'segment', (j->>'lotSize')::int, j->>'tickSizeRaw', j->>'providerToken', j->>'tradingSymbol', ${stored.dataDate}::date, j->>'changeKind', coalesce(j->'changedFields', '[]'::jsonb), (j->>'supersedesId')::uuid
        from jsonb_array_elements(${JSON.stringify(chunk)}::jsonb) as j returning id`));
      rowsWritten += r.length;
    }
    if (rowsWritten !== d.rows.length) throw new Error("contract master: not every row was stored; nothing is kept"); // the transaction rolls back
    return { status: "CREATED", import: stored, rowsWritten };
  });
}

/** Applied imports, newest data date first. */
export async function listContractMasterImports(db: Tx, userId: string, o: { provider?: ContractMasterProvider; limit?: number } = {}): Promise<ContractMasterImportRow[]> {
  const limit = Math.min(Math.max(o.limit ?? 20, 1), 200);
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select ${IMPORT_COLS} from options_contract_master_imports where (${o.provider ?? null}::text is null or provider = ${o.provider ?? null}) order by data_date desc, provider limit ${limit}`)).map(importOf));
}
/** Each contract's row IN FORCE on an IST day (the latest start on or before it) for the contracts not yet expired on that day. Bounded: `truncated` says the limit cut the answer. */
export async function contractMasterInForce(db: Tx, userId: string, o: { provider: ContractMasterProvider; day: string; underlying?: string; limit?: number }): Promise<{ rows: ContractMasterRow[]; truncated: boolean }> {
  const limit = Math.min(Math.max(o.limit ?? 50_000, 1), 100_000);
  return withUser(db, userId, async (tx) => {
    const rows = rowsOf(await x(tx).execute(sql`select distinct on (exchange, underlying, expiry, strike, option_type) ${ROW_COLS} from options_contract_master
      where provider = ${o.provider} and effective_from <= ${o.day}::date and expiry >= ${o.day}::date and (${o.underlying ?? null}::text is null or underlying = ${o.underlying ?? null})
      order by exchange, underlying, expiry, strike, option_type, effective_from desc limit ${limit + 1}`)).map(rowOf);
    return { rows: rows.slice(0, limit), truncated: rows.length > limit };
  });
}
/** EVERY stored row (all start dates) of one exactly named contract, oldest first: its history, for "what did the master hold on day D". */
export async function contractMasterHistory(db: Tx, userId: string, o: { underlying: string; expiryDate: string; strike: number; optionType: "CE" | "PE"; provider?: ContractMasterProvider }): Promise<ContractMasterRow[]> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select ${ROW_COLS} from options_contract_master where underlying = ${o.underlying} and expiry = ${o.expiryDate}::date and strike = ${o.strike} and option_type = ${o.optionType}
    and (${o.provider ?? null}::text is null or provider = ${o.provider ?? null}) order by provider, exchange, effective_from limit 500`)).map(rowOf));
}
