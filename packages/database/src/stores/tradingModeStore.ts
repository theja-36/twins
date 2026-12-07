/**
 * Trading mode selection (migration 0107). A trader's own versioned mode selection (PAPER only: the table's CHECK refuses anything else) and the platform owner's live-trading authorisation
 * record (read here; nothing in this change writes it). Every attempt to change the mode, including a refused LIVE request, is recorded in audit_events by the bound trader.
 */
import { sql } from "drizzle-orm";
import type { Db } from "../client";
import { withUser } from "../withUser";

type Dbx = Pick<Db, "execute">;
const rowsOf = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Array<Record<string, unknown>>;
const iso = (v: unknown): string => new Date(v as string).toISOString();
export class TradingModeError extends Error { constructor(readonly code: "CONCURRENT_CHANGE", m: string) { super(m); this.name = "TradingModeError"; } }

/** 0110 (owner decision 5 Dec 2026): a selection may now be LIVE; the EFFECTIVE mode is still computed on the server (packages/brokers/src/activation.ts). */
export interface TradingModeSelectionRow { id: string; version: number; requestedMode: "PAPER" | "LIVE"; createdAt: string }
const selOf = (r: Record<string, unknown>): TradingModeSelectionRow => ({ id: String(r["id"]), version: Number(r["version"]), requestedMode: r["requested_mode"] === "LIVE" ? "LIVE" : "PAPER", createdAt: iso(r["created_at"]) });

/** The trader's latest selection, or null (no row = PAPER, the default). */
export async function latestTradingModeSelection(db: Pick<Db, "transaction">, userId: string): Promise<TradingModeSelectionRow | null> {
  return withUser(db, userId, async (tx) => { const r = rowsOf(await (tx as unknown as Dbx).execute(sql`select * from trader_trading_mode_selections where user_id = ${userId}::uuid order by version desc limit 1`))[0]; return r ? selOf(r) : null; });
}

/** Records the trader's PAPER selection as a new version against the version they saw, with its audit row. LIVE is recorded only by the broker module (brokerStore.appendModeSelection), after re-authentication and confirmation. */
export async function selectPaperTradingMode(db: Pick<Db, "transaction">, userId: string, o: { expectedLatest: number; effectiveMode: "PAPER" }): Promise<TradingModeSelectionRow> {
  return withUser(db, userId, async (tx) => {
    const x = tx as unknown as Dbx;
    await x.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"trader_trading_mode_selections:" + userId}, 0))`);
    const cur = Number((rowsOf(await x.execute(sql`select coalesce(max(version), 0) as v from trader_trading_mode_selections where user_id = ${userId}::uuid`))[0] as { v: unknown }).v);
    if (cur !== o.expectedLatest) throw new TradingModeError("CONCURRENT_CHANGE", `your selection is at version ${cur}, not ${o.expectedLatest}: read it again`);
    const row = rowsOf(await x.execute(sql`insert into trader_trading_mode_selections (user_id, version, requested_mode) values (${userId}::uuid, ${cur + 1}, 'PAPER') returning *`))[0] as Record<string, unknown>;
    await x.execute(sql`insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) values (gen_random_uuid(), 'trading_mode.selected', 'trader_trading_mode_selection', ${row["id"] as string}::uuid, 'user', ${userId},
      ${JSON.stringify({ version: cur + 1, requestedMode: "PAPER", effectiveMode: o.effectiveMode, outcome: "RECORDED" })}::jsonb)`);
    return selOf(row);
  });
}

/** Records a REFUSED request for LIVE (nothing else is written): who asked, and which gates were unmet. */
export async function recordRefusedLiveRequest(db: Pick<Db, "transaction">, userId: string, o: { unmetGates: readonly string[]; currentVersion: number }): Promise<void> {
  await withUser(db, userId, async (tx) => {
    await (tx as unknown as Dbx).execute(sql`insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) values (gen_random_uuid(), 'trading_mode.live_refused', 'trader_trading_mode_selection', ${userId}::uuid, 'user', ${userId},
      ${JSON.stringify({ requestedMode: "LIVE", outcome: "REFUSED", effectiveMode: "PAPER", currentVersion: o.currentVersion, unmetGates: o.unmetGates.slice(0, 20) })}::jsonb)`);
  });
}

export interface LiveTradingAuthorisationRow { version: number; authorised: boolean; createdAt: string }
/** The platform owner's latest live-trading authorisation record, or null (none: the gate is NOT_MET). Read-only. */
export async function latestLiveTradingAuthorisation(db: Dbx): Promise<LiveTradingAuthorisationRow | null> {
  const r = rowsOf(await db.execute(sql`select version, authorised, created_at from live_trading_authorisations order by version desc limit 1`))[0];
  return r ? { version: Number(r["version"]), authorised: r["authorised"] === true, createdAt: iso(r["created_at"]) } : null;
}
