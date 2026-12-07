/**
 * Phase 9 step 17 (GR-12, migration 0094): the append-only HISTORY of the owner feed's option-quote snapshot. PLATFORM market data (no user, no row-level security, like the opportunity
 * candidates); the worker's provider-free snapshot cycle writes it and the options analytics read it. A snapshot is stored once: the same content or the same data time again is NOT stored.
 */
import { sql } from "drizzle-orm";
import type { Db } from "../client";

type Dbx = Pick<Db, "execute">;
export interface StoredSnapshotContract { premium: number | null; openInterest: number | null; iv: number | null; bid: number | null; ask: number | null; volume: number | null }
export interface OptionSnapshotRow { id: string; feedFile: string; provider: string | null; dataAsOf: string; contentSha256: string; contracts: number; capturedAt: string }
const rowOf = (r: Record<string, unknown>): OptionSnapshotRow => ({ id: r["id"] as string, feedFile: r["feed_file"] as string, provider: (r["provider"] ?? null) as string | null, dataAsOf: new Date(r["data_as_of"] as string).toISOString(), contentSha256: r["content_sha256"] as string, contracts: Number(r["contracts"]), capturedAt: new Date(r["captured_at"] as string).toISOString() });

/** STORED when new; DUPLICATE when this content or this data time is already stored (re-reading an unchanged file, or the same data rewritten). */
export async function recordOptionSnapshot(db: Dbx, s: { feedFile: string; version: string; provider: string | null; dataAsOf: string; contentSha256: string; contracts: number; rows: Record<string, StoredSnapshotContract>; chainIv: Record<string, number | null> }): Promise<{ status: "STORED" | "DUPLICATE"; snapshot: OptionSnapshotRow | null }> {
  const r = await db.execute(sql`insert into market_option_snapshots (version, feed_file, provider, data_as_of, content_sha256, contracts, rows, chain_iv) values (${s.version}, ${s.feedFile}, ${s.provider}, ${s.dataAsOf}::timestamptz, ${s.contentSha256}, ${s.contracts}, ${JSON.stringify(s.rows)}::jsonb, ${JSON.stringify(s.chainIv)}::jsonb)
    on conflict do nothing returning id, feed_file, provider, data_as_of, content_sha256, contracts, captured_at`);
  const row = r.rows[0] as Record<string, unknown> | undefined;
  return row ? { status: "STORED", snapshot: rowOf(row) } : { status: "DUPLICATE", snapshot: null };
}
/** The newest stored snapshot strictly BEFORE a data time, with its contracts: the "previous observation" of OI buildup. */
export async function optionSnapshotBefore(db: Dbx, feedFile: string, before: Date): Promise<{ snapshot: OptionSnapshotRow; rows: Record<string, StoredSnapshotContract> } | null> {
  const r = (await db.execute(sql`select id, feed_file, provider, data_as_of, content_sha256, contracts, captured_at, rows from market_option_snapshots where feed_file = ${feedFile} and data_as_of < ${before.toISOString()}::timestamptz order by data_as_of desc limit 1`)).rows[0] as Record<string, unknown> | undefined;
  return r ? { snapshot: rowOf(r), rows: r["rows"] as Record<string, StoredSnapshotContract> } : null;
}
/** Each stored snapshot's per-chain reference IV in a window, oldest first (IV rank history). Only the small chain_iv column is read. */
export async function optionIvHistory(db: Dbx, feedFile: string, o: { from: Date; before: Date; limit: number }): Promise<Array<{ dataAsOf: string; chainIv: Record<string, number | null> }>> {
  const rs = (await db.execute(sql`select data_as_of, chain_iv from market_option_snapshots where feed_file = ${feedFile} and data_as_of >= ${o.from.toISOString()}::timestamptz and data_as_of < ${o.before.toISOString()}::timestamptz order by data_as_of limit ${Math.min(Math.max(o.limit, 1), 5000)}`)).rows as Array<Record<string, unknown>>;
  return rs.map((r) => ({ dataAsOf: new Date(r["data_as_of"] as string).toISOString(), chainIv: r["chain_iv"] as Record<string, number | null> }));
}
/** Count and time range of the stored history (shown with the analytics). */
export async function optionSnapshotCoverage(db: Dbx, feedFile: string): Promise<{ snapshots: number; first: string | null; last: string | null }> {
  const r = (await db.execute(sql`select count(*)::int n, min(data_as_of) f, max(data_as_of) l from market_option_snapshots where feed_file = ${feedFile}`)).rows[0] as Record<string, unknown>;
  return { snapshots: Number(r["n"] ?? 0), first: r["f"] ? new Date(r["f"] as string).toISOString() : null, last: r["l"] ? new Date(r["l"] as string).toISOString() : null };
}
