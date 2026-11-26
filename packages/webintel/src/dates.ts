/**
 * Phase 3: publication times written WITHOUT an offset (e.g. PIB: "Posted On: 21 NOV 2026 5:55PM by PIB Delhi", India Standard Time implied). The ledger's own rule accepts only RFC 822 or
 * ISO 8601 WITH an offset, and TWINS never guesses a zone. An administrator can therefore DECLARE, in the reviewed and approved extraction rules, the format the site uses and the fixed UTC offset
 * it means (`rules.dates`). Only fixed offsets are accepted (no daylight-saving zones), so the declaration is exact; anything that does not match the declared format exactly stays "invalid".
 *
 * Format tokens: D DD (day), M MM (month number), MMM (Jan…Dec, any case), MMMM (January…December), YYYY, H HH (0-23), h hh (1-12, needs A), mm, ss, A (AM / PM). Spaces match any run of
 * white space; the separators : - / , . are literal. The first match anywhere in the extracted text is used (so labels such as "Posted On:" around it are fine).
 */
export interface DeclaredDates { format: string; utcOffset: string }
export const DATE_TOKENS = ["YYYY", "MMMM", "MMM", "MM", "M", "DD", "D", "HH", "H", "hh", "h", "mm", "ss", "A"] as const;
export const OFFSET = /^[+-](?:0\d|1[0-4]):(?:00|30|45)$/;
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const PART: Record<(typeof DATE_TOKENS)[number], string> = {
  YYYY: "(\\d{4})", MMMM: "([A-Za-z]{3,9})", MMM: "([A-Za-z]{3})", MM: "(\\d{2})", M: "(\\d{1,2})", DD: "(\\d{2})", D: "(\\d{1,2})", HH: "(\\d{2})", H: "(\\d{1,2})", hh: "(\\d{2})", h: "(\\d{1,2})", mm: "(\\d{2})", ss: "(\\d{2})", A: "\\s*([AaPp][Mm])",
};

/** Splits a declared format into tokens and literals; null when it holds anything else (letters outside the tokens, or more than 40 characters). */
export function tokenizeFormat(format: string): Array<{ token: (typeof DATE_TOKENS)[number] } | { literal: string }> | null {
  if (typeof format !== "string" || format.length < 4 || format.length > 40) return null;
  const out: Array<{ token: (typeof DATE_TOKENS)[number] } | { literal: string }> = [];
  let i = 0;
  while (i < format.length) {
    const t = DATE_TOKENS.find((k) => format.startsWith(k, i));
    if (t) { out.push({ token: t }); i += t.length; continue; }
    const ch = format[i] as string;
    if (!/[ :\-/,.]/.test(ch)) return null;
    out.push({ literal: ch }); i += 1;
  }
  const has = (k: string) => out.some((p) => "token" in p && p.token === k);
  if (!has("YYYY") || !(has("D") || has("DD")) || !(has("M") || has("MM") || has("MMM") || has("MMMM"))) return null; // a date needs year, month and day
  if ((has("h") || has("hh")) !== has("A")) return null; // a 12-hour clock needs AM/PM and AM/PM needs a 12-hour clock
  return out;
}

/** Problems with a declaration (for rule validation), or null when it is usable. */
export function declaredDatesProblem(d: unknown): string | null {
  if (typeof d !== "object" || d === null || Array.isArray(d)) return "dates must be { format, utcOffset }";
  const o = d as Record<string, unknown>;
  if (Object.keys(o).some((k) => k !== "format" && k !== "utcOffset")) return "dates takes only format and utcOffset";
  if (typeof o["format"] !== "string" || !tokenizeFormat(o["format"])) return "format: use D, DD, M, MM, MMM, MMMM, YYYY, H, HH, h, hh, mm, ss, A with spaces or : - / , . (year, month and day required)";
  if (typeof o["utcOffset"] !== "string" || !OFFSET.test(o["utcOffset"])) return "utcOffset: a fixed offset such as +05:30 or +00:00";
  return null;
}

/** The instant the text states under the declared format and offset, as an ISO string; null when the text does not contain a valid date of that format. */
export function parseDeclared(text: string, d: DeclaredDates): string | null {
  const parts = tokenizeFormat(d.format); if (!parts || !OFFSET.test(d.utcOffset) || typeof text !== "string") return null;
  const order: string[] = [];
  const re = new RegExp(parts.map((p) => { if ("literal" in p) return p.literal === " " ? "\\s+" : `\\${p.literal}`; order.push(p.token); return PART[p.token]; }).join(""), "i");
  const m = re.exec(text.slice(0, 300)); if (!m) return null;
  const v: Record<string, string> = {}; order.forEach((k, i) => { v[k] = m[i + 1] as string; });
  const year = Number(v["YYYY"]);
  const monthName = (v["MMMM"] ?? v["MMM"] ?? "").toLowerCase();
  const month = monthName ? MONTHS.findIndex((n) => (v["MMMM"] ? n === monthName : n.slice(0, 3) === monthName)) + 1 : Number(v["MM"] ?? v["M"]);
  const day = Number(v["DD"] ?? v["D"]);
  let hour = v["HH"] ?? v["H"] ?? v["hh"] ?? v["h"] ?? "0", h = Number(hour);
  if (v["A"] !== undefined) { if (h < 1 || h > 12) return null; const pm = v["A"].toLowerCase() === "pm"; h = (h % 12) + (pm ? 12 : 0); }
  const min = Number(v["mm"] ?? "0"), sec = Number(v["ss"] ?? "0");
  if (!(month >= 1 && month <= 12) || !(day >= 1 && day <= 31) || h > 23 || min > 59 || sec > 59 || year < 1990 || year > 2100) return null;
  hour = String(h).padStart(2, "0");
  const iso = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}T${hour}:${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")}${d.utcOffset}`;
  const t = Date.parse(iso); if (Number.isNaN(t)) return null;
  // a day that does not exist in that month (e.g. 31 APR) would roll over: refuse it
  const local = new Date(t + offsetMinutes(d.utcOffset) * 60_000);
  if (local.getUTCDate() !== day || local.getUTCMonth() + 1 !== month) return null;
  return new Date(t).toISOString();
}
const offsetMinutes = (o: string): number => { const s = o[0] === "-" ? -1 : 1, [hh, mm] = o.slice(1).split(":").map(Number); return s * ((hh as number) * 60 + (mm as number)); };
