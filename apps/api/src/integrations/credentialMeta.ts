import type { ExpiryBasis } from "@twins/database";
import type { ProviderManifest, TestResult } from "./contract.js";

/**
 * R4.1: NON-SECRET credential metadata. Pure functions; nothing here stores, logs or returns a credential.
 *
 * HINTS. For each stored secret field the hub records either the empty string or, when the manifest marks the field `hint: "LAST4"` AND the value has at least 24 characters, its last four
 * characters, so a person can recognise which credential is stored. Four of at least 24 characters of a random token do not help anyone guess the rest.
 *
 * EXPIRY. Only two bases exist. PROVIDER_REPORTED: the provider stated the time during a test. DOCUMENTED_DAILY_CUTOFF: the provider documents a fixed daily expiry in IST (Kite: "expire at 6 AM
 * on the next day"; Upstox: "until 3:30 AM the following day", and a token created at 02:30 expires at 03:30 the SAME day). The recorded time is the FIRST cutoff after the latest moment the
 * token is known to have worked: the earliest plausible expiry, so a token is never trusted for longer than it can be valid. No expiry is ever invented for a provider that documents none.
 */
export const HINT_MIN_LENGTH = 24;
export function credentialHints(m: Pick<ProviderManifest, "fields">, secret: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of m.fields) { if (!f.secret) continue; const v = secret[f.key]; if (typeof v !== "string") continue; out[f.key] = f.hint === "LAST4" && v.length >= HINT_MIN_LENGTH ? v.slice(-4) : ""; }
  return out;
}
const IST_OFFSET_MS = 330 * 60_000, DAY_MS = 86_400_000;
/** The first instant STRICTLY after `after` at which the IST wall clock reads `hhmm`. Returns null for a malformed time. */
export function nextDailyCutoffIst(after: Date, hhmm: string): Date | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm); if (!m || !Number.isFinite(after.getTime())) return null;
  const ist = after.getTime() + IST_OFFSET_MS, dayStart = ist - (((ist % DAY_MS) + DAY_MS) % DAY_MS), cut = dayStart + (Number(m[1]) * 60 + Number(m[2])) * 60_000;
  return new Date((cut > ist ? cut : cut + DAY_MS) - IST_OFFSET_MS);
}
export interface Expiry { at: Date; basis: ExpiryBasis }
/** Expiry of the active credential as known at `provenAt` (the moment it was stored, issued by a sign-in, or accepted by a test). null = the provider gives no basis: nothing is claimed. */
export function expiryFor(m: Pick<ProviderManifest, "tokenExpiry">, fields: Readonly<Record<string, unknown>>, provenAt: Date, result?: Pick<TestResult, "credentialExpiresAt">): Expiry | null {
  const reported = result?.credentialExpiresAt ? Date.parse(result.credentialExpiresAt) : NaN;
  if (Number.isFinite(reported)) return { at: new Date(reported), basis: "PROVIDER_REPORTED" };
  if (m.tokenExpiry && Object.prototype.hasOwnProperty.call(fields, m.tokenExpiry.field)) { const at = nextDailyCutoffIst(provenAt, m.tokenExpiry.dailyCutoffIst); return at ? { at, basis: "DOCUMENTED_DAILY_CUTOFF" } : null; }
  return null;
}
