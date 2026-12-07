/**
 * R4-E: EXACT decimal handling for market values. A market value travels as a canonical decimal STRING (never a float on the wire or in storage): an optional "-", an integer part without
 * leading zeros, and at most 8 fraction digits without trailing zeros. Comparisons and differences use scaled BigInt arithmetic, so no rounding error can create or hide a disagreement.
 *
 * Provider JSON numbers have already been parsed to IEEE doubles by JSON.parse. They are converted with the shortest round-trip representation (`String(n)`), which reproduces the provider's own
 * digits for any price with up to 15 significant digits. Anything that does not survive that conversion exactly (an exponent form, more than 8 fraction digits, a non-finite value) is REFUSED,
 * never rounded: a value TWINS cannot represent exactly is reported, not approximated. A missing value is reported as missing and is never turned into zero.
 */
export const SCALE_DIGITS = 8;
const SCALE = 10n ** BigInt(SCALE_DIGITS);
const DECIMAL_TEXT = /^(-?)(\d{1,18})(?:\.(\d{1,20}))?$/;

export type DecimalReason = "missing" | "not_decimal" | "too_precise" | "out_of_range";
export type DecimalParse = { ok: true; value: string } | { ok: false; reason: DecimalReason };

/** Normalises "0100.5000" -> "100.5", "-0" -> "0". Assumes the text already matched DECIMAL_TEXT. */
function canonical(sign: string, int: string, frac: string): string {
  const i = int.replace(/^0+(?=\d)/, ""), f = frac.replace(/0+$/, "");
  const body = f ? `${i}.${f}` : i;
  return sign === "-" && body !== "0" ? `-${body}` : body;
}

/** Parses a provider value into a canonical decimal string. `null`/`undefined` are MISSING (reported, never zero). Strings must be plain decimals: no exponent, no whitespace, no "+". */
export function toDecimal(v: unknown): DecimalParse {
  if (v === null || v === undefined) return { ok: false, reason: "missing" };
  let text: string;
  if (typeof v === "number") { if (!Number.isFinite(v)) return { ok: false, reason: "not_decimal" }; text = Object.is(v, -0) ? "0" : String(v); }
  else if (typeof v === "string") text = v;
  else return { ok: false, reason: "not_decimal" };
  const m = DECIMAL_TEXT.exec(text);
  if (!m) return { ok: false, reason: /e/i.test(text) && typeof v === "number" ? "out_of_range" : "not_decimal" };
  const frac = (m[3] ?? "").replace(/0+$/, "");
  if (frac.length > SCALE_DIGITS) return { ok: false, reason: "too_precise" };
  return { ok: true, value: canonical(m[1] ?? "", m[2] ?? "0", frac) };
}

/** A canonical decimal as an integer number of 1e-8 units. Throws on text that is not canonical: callers pass only values produced by `toDecimal`. */
export function scaled(d: string): bigint {
  const m = DECIMAL_TEXT.exec(d);
  if (!m) throw new RangeError("not a canonical decimal");
  const frac = (m[3] ?? "").padEnd(SCALE_DIGITS, "0");
  if (frac.length > SCALE_DIGITS) throw new RangeError("not a canonical decimal");
  const v = BigInt(m[2] ?? "0") * SCALE + BigInt(frac);
  return m[1] === "-" ? -v : v;
}
export const compareDecimal = (a: string, b: string): -1 | 0 | 1 => { const x = scaled(a), y = scaled(b); return x < y ? -1 : x > y ? 1 : 0; };
export const isNegativeDecimal = (d: string): boolean => scaled(d) < 0n;
export const isZeroDecimal = (d: string): boolean => scaled(d) === 0n;
const abs = (x: bigint): bigint => (x < 0n ? -x : x);

/**
 * |a - b| relative to the SMALLER magnitude, in basis points, as a decimal string with 4 fraction digits (rounded DOWN, so a value just over a tolerance is never reported as under it:
 * use `exceedsToleranceBps` for the decision itself, which is exact). Null when either magnitude is zero (a relative difference is undefined there).
 */
export function differenceBps(a: string, b: string): string | null {
  const x = scaled(a), y = scaled(b), base = abs(x) < abs(y) ? abs(x) : abs(y);
  if (base === 0n) return null;
  const q = (abs(x - y) * 10_000n * 10_000n) / base; // bps * 1e4
  const int = q / 10_000n, frac = (q % 10_000n).toString().padStart(4, "0");
  return `${int}.${frac}`;
}
/** Exact: true when |a - b| / min(|a|, |b|) > toleranceBps / 10 000. A zero magnitude on either side with a non-zero difference is always "exceeds". */
export function exceedsToleranceBps(a: string, b: string, toleranceBps: number): boolean {
  if (!Number.isInteger(toleranceBps) || toleranceBps < 0 || toleranceBps > 10_000) throw new RangeError("toleranceBps must be an integer in 0..10000");
  const x = scaled(a), y = scaled(b), base = abs(x) < abs(y) ? abs(x) : abs(y), diff = abs(x - y);
  if (base === 0n) return diff !== 0n;
  return diff * 10_000n > BigInt(toleranceBps) * base;
}
