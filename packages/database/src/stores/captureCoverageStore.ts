/**
 * TG-14 / TG-15 (Phase 9 step 22): the stored rows the capture-coverage report is computed from (packages/shared/src/ops/captureCoverage.ts).
 * Read-only, platform tables (telegram_sources, telegram_messages, telegram_message_events, telegram_channels). Nothing is written.
 *  - messages: ORIGINALS only (a plain numeric external id; revision rows carry an `_edit_` suffix), captured through the User API
 *    (api_live, api_history: channels only, so the ids are one sequence per channel), whose own time falls in the window;
 *    the newest `perSourceLimit` per source, with `truncated` when there were more;
 *  - deletedIds: observed deletions of ids inside each source's id range of the window (a deletion of such an id cannot be observed
 *    before the window starts, so the events are bounded by `observed_at >= from`);
 *  - spans: all-time aggregates per capture method (every method, the Bot API path included);
 *  - ACTIVE registry channels with nothing stored in the window are listed too (with no rows), so silence is shown, never hidden.
 * Five set-based reads, whatever the number of sources.
 */
import { sql } from "drizzle-orm";
import type { Db } from "../client";

type Dbx = Pick<Db, "execute">;
const rowsOf = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Array<Record<string, unknown>>;
const iso = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(v as string).toISOString());
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuidArray = (ids: readonly string[]): string => `{${ids.filter((x) => UUID.test(x)).join(",")}}`;

export type CaptureMethodName = "api_live" | "api_history" | "bot_webhook";
export interface CaptureCoverageRows {
  sourceId: string | null; channel: string; from: string; to: string; truncated: boolean;
  /** Rows of the window that are not checked (the Bot API path: its ids and delay are not measured). */
  uncheckedInWindow: number;
  messages: Array<{ id: number; at: string; method: CaptureMethodName; observedAt: string | null; receivedAt: string; firstSeenEdited: boolean }>;
  deletedIds: number[];
  spans: Array<{ method: CaptureMethodName; messages: number; firstAt: string | null; lastAt: string | null; lowestId: number | null; highestId: number | null; firstSeenEdited: number }>;
}

export async function captureCoverageRows(db: Dbx, o: { from: Date; to: Date; perSourceLimit: number; maxSources: number; sourceIds?: readonly string[] }): Promise<CaptureCoverageRows[]> {
  const scope = o.sourceIds ? sql`and s.id = any(${uuidArray(o.sourceIds)}::uuid[])` : sql``;
  const listed = rowsOf(await db.execute(sql`
    with recent as (select m.telegram_source_id sid, max(m.message_timestamp) last_at from telegram_messages m
                    where m.message_timestamp >= ${o.from} and m.message_timestamp < ${o.to} group by m.telegram_source_id),
         known as (select s.id sid, coalesce(c.title, c.username, s.display_name, s.channel_identifier) label, r.last_at
                    from telegram_sources s left join recent r on r.sid = s.id
                    left join telegram_channels c on c.chat_id = s.chat_id and c.state <> 'REMOVED'
                    where (r.sid is not null or c.state = 'ACTIVE') ${scope})
    select sid, label, last_at from known
    union all
    select null::uuid, coalesce(c.title, c.username, c.chat_id), null from telegram_channels c
     where c.state = 'ACTIVE' and ${o.sourceIds ? sql`false` : sql`true`} and not exists (select 1 from telegram_sources s where s.chat_id = c.chat_id)
    order by last_at desc nulls last, label limit ${o.maxSources}`));
  const ids = listed.map((s) => s["sid"]).filter((x): x is string => typeof x === "string"), arr = uuidArray(ids);
  const msgs = ids.length === 0 ? [] : rowsOf(await db.execute(sql`
    select sid, id, at, method, observed_at, received_at, first_seen_edited, total from (
      select telegram_source_id sid, external_message_id::bigint id, message_timestamp at, capture_method method, observed_at, received_at, first_seen_edited,
             row_number() over (partition by telegram_source_id order by external_message_id::bigint desc) rn, count(*) over (partition by telegram_source_id) total
        from telegram_messages
       where telegram_source_id = any(${arr}::uuid[]) and message_timestamp >= ${o.from} and message_timestamp < ${o.to}
         and capture_method in ('api_live', 'api_history') and external_message_id ~ '^[0-9]{1,15}$') x
     where rn <= ${o.perSourceLimit}`));
  const dels = ids.length === 0 ? [] : rowsOf(await db.execute(sql`
    select distinct telegram_source_id sid, external_message_id::bigint id from telegram_message_events
     where telegram_source_id = any(${arr}::uuid[]) and event_type = 'deleted_observed' and external_message_id ~ '^[0-9]{1,15}$' and observed_at >= ${o.from}`));
  const spans = ids.length === 0 ? [] : rowsOf(await db.execute(sql`
    select telegram_source_id sid, capture_method method, count(*)::int n, min(message_timestamp) first_at, max(message_timestamp) last_at,
           min(external_message_id::bigint) filter (where external_message_id ~ '^[0-9]{1,15}$') lo, max(external_message_id::bigint) filter (where external_message_id ~ '^[0-9]{1,15}$') hi,
           count(*) filter (where first_seen_edited)::int fse
      from telegram_messages where telegram_source_id = any(${arr}::uuid[]) group by telegram_source_id, capture_method`));
  const unchecked = ids.length === 0 ? [] : rowsOf(await db.execute(sql`
    select telegram_source_id sid, count(*)::int n from telegram_messages
     where telegram_source_id = any(${arr}::uuid[]) and message_timestamp >= ${o.from} and message_timestamp < ${o.to} and capture_method = 'bot_webhook' group by telegram_source_id`));

  const group = <T>(rows: Array<Record<string, unknown>>, f: (r: Record<string, unknown>) => T): Map<string, T[]> => { const m = new Map<string, T[]>(); for (const r of rows) { const k = r["sid"] as string; const l = m.get(k) ?? []; l.push(f(r)); m.set(k, l); } return m; };
  const mBy = group(msgs, (m) => ({ id: Number(m["id"]), at: iso(m["at"]) ?? "", method: m["method"] as CaptureMethodName, observedAt: iso(m["observed_at"]), receivedAt: iso(m["received_at"]) ?? "", firstSeenEdited: m["first_seen_edited"] === true, total: Number(m["total"]) })); // both columns are NOT NULL
  const dBy = group(dels, (r) => Number(r["id"])), uBy = group(unchecked, (r) => Number(r["n"]));
  const sBy = group(spans, (r) => ({ method: r["method"] as CaptureMethodName, messages: Number(r["n"]), firstAt: iso(r["first_at"]), lastAt: iso(r["last_at"]), lowestId: num(r["lo"]), highestId: num(r["hi"]), firstSeenEdited: Number(r["fse"]) }));
  return listed.map((s) => {
    const sid = (s["sid"] ?? null) as string | null, base = { sourceId: sid, channel: String(s["label"] ?? "unknown"), from: o.from.toISOString(), to: o.to.toISOString() };
    if (!sid) return { ...base, truncated: false, uncheckedInWindow: 0, messages: [], deletedIds: [], spans: [] };
    const rows = (mBy.get(sid) ?? []).sort((a, b) => a.id - b.id), lo = rows[0]?.id ?? null, hi = rows[rows.length - 1]?.id ?? null;
    return {
      ...base, truncated: (rows[0]?.total ?? 0) > rows.length, uncheckedInWindow: uBy.get(sid)?.[0] ?? 0,
      messages: rows.map(({ total: _t, ...m }) => m),
      deletedIds: lo === null || hi === null ? [] : (dBy.get(sid) ?? []).filter((x) => x > lo && x < hi).sort((a, b) => a - b),
      spans: sBy.get(sid) ?? [],
    };
  });
}
