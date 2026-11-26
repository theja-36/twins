/**
 * Display formatting. The frontend DISPLAYS backend values; it performs no financial or risk calculation.
 * Money arrives as decimal strings (or, for some fields, numbers); both are formatted by STRING handling only (grouping, sign, presentation rounding to two places), never by
 * floating-point arithmetic. Money and prices show two decimals; quantities show every significant digit; the exact source value stays available as the element's title.
 */
const DECIMAL = /^-?\d+(\.\d+)?$/;
export const isDecimalString = (v: unknown): v is string => typeof v === "string" && DECIMAL.test(v);

/** Indian digit grouping of an integer digit string: 1100920 -> 11,00,920. */
function groupIndian(digits: string): string {
  if (digits.length <= 3) return digits;
  const head = digits.slice(0, -3), tail = digits.slice(-3);
  return head.replace(/\B(?=(\d{2})+(?!\d))/g, ",") + "," + tail;
}
/** "1100920.00" -> "11,00,920.00". Anything that is not a plain decimal is returned as the unavailable marker, never guessed. */
export function formatDecimal(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return "—";
  const s = typeof v === "number" ? String(v) : v;
  if (!isDecimalString(s)) return "—";
  const neg = s.startsWith("-"), body = neg ? s.slice(1) : s, [int = "0", frac] = body.split(".");
  return `${neg ? "−" : ""}${groupIndian(int)}${frac !== undefined ? `.${frac}` : ""}`;
}
/**
 * Presentation rounding of a decimal STRING to `dp` places, half away from zero, done on the digits (no floating point, so nothing drifts). It changes only what is SHOWN:
 * the source string is untouched and the components below keep it, exactly, as the element's title. Fewer places than `dp` are padded with zeros.
 */
export function roundDecimalString(s: string, dp = 2): string {
  if (!isDecimalString(s)) return s;
  const neg = s.startsWith("-"), body = neg ? s.slice(1) : s, [int = "0", frac = ""] = body.split(".");
  if (frac.length <= dp) return `${neg ? "-" : ""}${int}${dp > 0 ? `.${frac.padEnd(dp, "0")}` : ""}`;
  const digits = (int + frac.slice(0, dp)).split(""), up = frac.charAt(dp) >= "5";
  const NEXT: Record<string, string> = { "0": "1", "1": "2", "2": "3", "3": "4", "4": "5", "5": "6", "6": "7", "7": "8", "8": "9" };
  if (up) { let i = digits.length - 1; for (; i >= 0; i--) { const d = digits[i] ?? "0"; if (d === "9") digits[i] = "0"; else { digits[i] = NEXT[d] ?? d; break; } } if (i < 0) digits.unshift("1"); }
  const whole = digits.slice(0, digits.length - dp).join("") || "0", part = digits.slice(digits.length - dp).join("");
  const out = `${whole}${dp > 0 ? `.${part}` : ""}`;
  return neg && /[1-9]/.test(out) ? `-${out}` : out;
}
/** Removes trailing zeros after the decimal point (exact: "4500.00000000" -> "4500", "2.50" -> "2.5"). Used for quantities, which are never rounded. */
export function trimDecimalString(s: string): string { return isDecimalString(s) && s.includes(".") ? s.replace(/\.?0+$/, "") : s; }
const asString = (v: string | number | null | undefined): string | null => (v === null || v === undefined ? null : typeof v === "number" ? String(v) : v);
/** A price or an amount: two decimals, Indian grouping. */
export function formatPrice(v: string | number | null | undefined): string { const s = asString(v); return s === null || !isDecimalString(s) ? formatDecimal(s) : formatDecimal(roundDecimalString(s, 2)); }
/** A quantity or a count of lots: every significant digit, no trailing zeros. */
export function formatQty(v: string | number | null | undefined): string { const s = asString(v); return s === null || !isDecimalString(s) ? formatDecimal(s) : formatDecimal(trimDecimalString(s)); }
/** The exact source value, grouped, when what is shown differs from it in any digit or in scale; otherwise undefined (no title needed). */
export function exactTitle(v: string | number | null | undefined, shown: string): string | undefined { const s = asString(v); if (s === null || !isDecimalString(s)) return undefined; const exact = formatDecimal(s); return exact === shown.replace(/[^0-9.,−]/g, "") ? undefined : `Exact value ${exact}`; }
/** Money: two decimals with the currency. */
export function formatMoney(v: string | number | null | undefined, currency = "INR"): string {
  const d = formatPrice(v); if (d === "—") return d;
  const sym = currency === "INR" ? "₹" : currency;
  return d.startsWith("−") ? `−${sym} ${d.slice(1)}` : `${sym} ${d}`;
}
export type Sign = "gain" | "loss" | "flat";
/** Presentation sign of a decimal string (for the arrow and colour only): decided from the characters, never from a numeric value. */
export function signOf(v: string | null | undefined): Sign {
  if (!v || !isDecimalString(v)) return "flat";
  if (v.startsWith("-")) return /[1-9]/.test(v) ? "loss" : "flat";
  return /[1-9]/.test(v) ? "gain" : "flat";
}
/** An ISO timestamp shown in IST with the zone named. */
export function formatIst(iso: string | null | undefined): string {
  if (!iso) return "—"; const t = Date.parse(iso); if (!Number.isFinite(t)) return "—";
  return new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(t)) + " IST";
}
