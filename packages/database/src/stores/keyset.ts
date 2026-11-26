import { sql, type SQL } from "drizzle-orm";

/**
 * R2-E keyset (cursor) pagination. A cursor is a POSITION in a list's fixed order (ordering timestamp, id), never an offset and never a filter: every page query still carries `user_id = <bound user>`
 * and runs under row-level security, so a cursor copied from another user's list only positions the caller inside the caller's OWN rows. The timestamp travels as integer epoch MICROSECONDS (PostgreSQL's
 * own precision; a JavaScript Date would drop the microseconds and skip or repeat rows that share a millisecond) and is converted back in SQL with integer arithmetic only.
 *
 * Wire form: `<kind>1.<microseconds>.<uuid>` - at most 58 characters from [a-z0-9.-], inside the browser relay's query-value rule. The kind letter binds a cursor to its list (p positions, o orders,
 * d decisions) so a cursor from one list is refused by another instead of being silently reinterpreted.
 */
export type CursorKind = "p" | "o" | "d";
export interface KeysetCursor { us: string; id: string }
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const RE: Record<CursorKind, RegExp> = { p: new RegExp(`^p1\\.(0|[1-9]\\d{0,17})\\.(${UUID})$`), o: new RegExp(`^o1\\.(0|[1-9]\\d{0,17})\\.(${UUID})$`), d: new RegExp(`^d1\\.(0|[1-9]\\d{0,17})\\.(${UUID})$`) };

export class InvalidCursorError extends Error { constructor() { super("invalid cursor"); this.name = "InvalidCursorError"; } }
export const encodeCursor = (kind: CursorKind, c: KeysetCursor): string => `${kind}1.${c.us}.${c.id}`;
/** Strict: anything that is not exactly a cursor of this list's kind throws InvalidCursorError (the API maps it to VALIDATION, HTTP 422, like every other invalid parameter). */
export function decodeCursor(kind: CursorKind, raw: string): KeysetCursor {
  const m = RE[kind].exec(raw);
  if (!m || BigInt(m[1]!) > 253402300799999999n) throw new InvalidCursorError(); // > 9999-12-31: not a timestamp PostgreSQL can hold
  return { us: m[1]!, id: m[2]! };
}
/** SQL timestamptz for a cursor's microseconds: whole seconds through to_timestamp (exact for integers) plus the microsecond remainder as an interval. No floating-point fraction is ever involved. */
export const tsOf = (c: KeysetCursor): SQL => sql`(to_timestamp((${c.us}::bigint / 1000000)::double precision) + ((${c.us}::bigint % 1000000) * interval '1 microsecond'))`;
/** The select-list expression that yields a row's cursor microseconds as text (exact: extract(epoch) is numeric in PostgreSQL 14+). */
export const usOf = (column: SQL): SQL => sql`((extract(epoch from ${column}) * 1000000)::bigint)::text`;
export interface Page<T> { rows: T[]; next: KeysetCursor | null }
/** Fetches limit+1 rows: the extra row only proves there is a next page; the cursor is the LAST RETURNED row's key. */
export function pageOf<T>(raw: Array<Record<string, unknown>>, limit: number, map: (r: Record<string, unknown>) => T): Page<T> {
  const more = raw.length > limit, kept = more ? raw.slice(0, limit) : raw, last = kept[kept.length - 1];
  return { rows: kept.map(map), next: more && last ? { us: String(last["cursor_us"]), id: String(last["id"]) } : null };
}
