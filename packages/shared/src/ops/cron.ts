/**
 * R3: a small cron evaluator for the scheduler's DURABLE history (missed-run detection, bounded catch-up). Built in-house (no new dependency). It does not schedule anything: node-cron still fires
 * the jobs; this computes which slots SHOULD have fired so the history can be compared with them.
 *
 * Syntax: 5 fields (minute hour day-of-month month day-of-week) or 6 (a leading seconds field that must be ONE fixed value). Each field: `*`, a number, `a-b`, lists `a,b`, steps `* /n` and `a-b/n`;
 * months JAN-DEC and weekdays SUN-SAT by name; weekday 7 = Sunday. Day-of-month and day-of-week are combined with AND, exactly as node-cron 4 does (its TimeMatcher.match), NOT the classic Vixie OR.
 * Anything else (L, W, #, ?, sub-minute seconds) is REFUSED with CronUnsupported: the caller then reports missed-run detection as unavailable for that schedule instead of guessing.
 * Time zones: UTC and the fixed-offset zones listed in FIXED_ZONES (IST has no daylight saving). Others are refused the same way.
 */
export class CronUnsupported extends Error { constructor(readonly code: string) { super(`cron: ${code}`); this.name = "CronUnsupported"; } }

export interface CronSpec { readonly source: string; readonly second: number; readonly minute: ReadonlySet<number>; readonly hour: ReadonlySet<number>; readonly dom: ReadonlySet<number>; readonly month: ReadonlySet<number>; readonly dow: ReadonlySet<number> }

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const DAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
export const FIXED_ZONES: Readonly<Record<string, number>> = { UTC: 0, "Etc/UTC": 0, GMT: 0, "Asia/Kolkata": 330, "Asia/Calcutta": 330 };

function field(raw: string, min: number, max: number, names?: string[]): Set<number> {
  const out = new Set<number>();
  const val = (t: string): number => {
    const up = t.toUpperCase();
    if (names) { const i = names.indexOf(up); if (i >= 0) return i + (min === 1 ? 1 : 0); }
    if (!/^\d{1,2}$/.test(t)) throw new CronUnsupported("SYNTAX");
    return Number(t);
  };
  for (const part of raw.split(",")) {
    if (part === "") throw new CronUnsupported("SYNTAX");
    const [range, stepRaw, extra] = part.split("/");
    if (extra !== undefined) throw new CronUnsupported("SYNTAX");
    const step = stepRaw === undefined ? 1 : /^\d{1,2}$/.test(stepRaw) && Number(stepRaw) > 0 ? Number(stepRaw) : NaN;
    if (Number.isNaN(step)) throw new CronUnsupported("SYNTAX");
    let lo: number, hi: number;
    if (range === "*") { lo = min; hi = max; }
    else if (range!.includes("-")) { const [a, b, c] = range!.split("-"); if (c !== undefined || a === undefined || b === undefined) throw new CronUnsupported("SYNTAX"); lo = val(a); hi = val(b); }
    else { lo = val(range!); hi = stepRaw === undefined ? lo : max; }
    if (lo < min || hi > max || lo > hi) throw new CronUnsupported("RANGE");
    for (let v = lo; v <= hi; v += step) out.add(v);
  }
  return out;
}

export function parseCron(expr: string): CronSpec {
  if (typeof expr !== "string" || expr.length > 120) throw new CronUnsupported("SYNTAX");
  if (/[LW#?]/i.test(expr.replace(/\b(JUL|WED|SAT|SUN|MON|TUE|THU|FRI|JAN|FEB|MAR|APR|MAY|JUN|AUG|SEP|OCT|NOV|DEC)\b/gi, ""))) throw new CronUnsupported("UNSUPPORTED_TOKEN");
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5 && parts.length !== 6) throw new CronUnsupported("FIELDS");
  let second = 0;
  if (parts.length === 6) { const s = field(parts.shift()!, 0, 59); if (s.size !== 1) throw new CronUnsupported("SUB_MINUTE"); second = [...s][0]!; }
  const [mi, h, d, mo, w] = parts as [string, string, string, string, string];
  const dow = field(w, 0, 7, DAYS); if (dow.has(7)) { dow.delete(7); dow.add(0); }
  return { source: expr, second, minute: field(mi, 0, 59), hour: field(h, 0, 23), dom: field(d, 1, 31), month: field(mo, 1, 12, MONTHS), dow };
}

export function zoneOffsetMinutes(tz: string): number {
  const o = FIXED_ZONES[tz];
  if (o === undefined) throw new CronUnsupported("TIMEZONE");
  return o;
}

const MIN = 60_000;
/** Wall-clock minute index (minutes since the epoch in the zone's local time) -> parts. */
function parts(wallMin: number): { mi: number; h: number; d: number; mo: number; w: number; y: number } {
  const t = new Date(wallMin * MIN);
  return { mi: t.getUTCMinutes(), h: t.getUTCHours(), d: t.getUTCDate(), mo: t.getUTCMonth() + 1, w: t.getUTCDay(), y: t.getUTCFullYear() };
}
const dayStart = (wallMin: number): number => Math.floor(wallMin / 1440) * 1440;
const monthStart = (y: number, mo: number): number => Date.UTC(y, mo - 1, 1) / MIN;

/** Search one direction from `startWall` (inclusive) for a matching wall minute, skipping whole months, days and hours that cannot match. Bounded. */
function search(spec: CronSpec, startWall: number, dir: 1 | -1, limitWall: number): number | null {
  let m = startWall;
  for (let guard = 0; guard < 200_000; guard++) {
    if (dir === 1 ? m > limitWall : m < limitWall) return null;
    const p = parts(m);
    if (!spec.month.has(p.mo)) { m = dir === 1 ? monthStart(p.mo === 12 ? p.y + 1 : p.y, p.mo === 12 ? 1 : p.mo + 1) : monthStart(p.y, p.mo) - 1; continue; }
    if (!spec.dom.has(p.d) || !spec.dow.has(p.w)) { m = dir === 1 ? dayStart(m) + 1440 : dayStart(m) - 1; continue; }
    if (!spec.hour.has(p.h)) { m = dir === 1 ? Math.floor(m / 60) * 60 + 60 : Math.floor(m / 60) * 60 - 1; continue; }
    if (!spec.minute.has(p.mi)) { m += dir; continue; }
    return m;
  }
  return null;
}

const toWall = (at: Date, off: number): number => Math.floor((at.getTime() - 0) / MIN) + off;
const fromWall = (wall: number, off: number, second: number): Date => new Date((wall - off) * MIN + second * 1000);

/** The first fire strictly after `after` (within ~5 years), or null. */
export function nextFire(spec: CronSpec, after: Date, tz = "UTC"): Date | null {
  const off = zoneOffsetMinutes(tz);
  let w = toWall(after, off);
  // the fire inside the current minute counts only if its second is still ahead
  if (fromWall(w, off, spec.second).getTime() <= after.getTime()) w += 1;
  const hit = search(spec, w, 1, w + 5 * 366 * 1440);
  return hit === null ? null : fromWall(hit, off, spec.second);
}

/** The most recent fire at or before `at` (within ~5 years), or null. */
export function previousFire(spec: CronSpec, at: Date, tz = "UTC"): Date | null {
  const off = zoneOffsetMinutes(tz);
  let w = toWall(at, off);
  if (fromWall(w, off, spec.second).getTime() > at.getTime()) w -= 1;
  const hit = search(spec, w, -1, w - 5 * 366 * 1440);
  return hit === null ? null : fromWall(hit, off, spec.second);
}

/** Every fire in (fromExclusive, toInclusive], oldest first, at most `limit` (the NEWEST `limit` when there are more; `truncated` says so). */
export function firesBetween(spec: CronSpec, fromExclusive: Date, toInclusive: Date, tz = "UTC", limit = 100): { fires: Date[]; truncated: boolean } {
  const out: Date[] = [];
  let cur = previousFire(spec, toInclusive, tz);
  while (cur && cur.getTime() > fromExclusive.getTime()) {
    if (out.length === limit) return { fires: out.reverse(), truncated: true };
    out.push(cur);
    cur = previousFire(spec, new Date(cur.getTime() - 1000), tz);
  }
  return { fires: out.reverse(), truncated: false };
}
