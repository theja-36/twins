import { assertSafeUrl } from "@twins/shared";
import { parseAllowlist } from "./egress";

/**
 * Website terms approval (Phase 1, 21 Nov 2026). An administrator's approval of a website's terms is recorded on the EXISTING licence approval (news_source_approvals, kind LICENCE, subject
 * `web-crawl`). The request carries a snapshot of the website it is for (start page, allowed domains, connection name) and the terms page the administrator is asked to read, in its
 * `permitted_input`, which the database never lets change after the request is made. An approval counts only while that snapshot still matches the connection's current settings, so an
 * approval for one website can never carry over to another. TWINS never fetches the terms page: a person reads it.
 */
export interface WebSiteIdentity { startUrl: string; allowedDomains: string[] }
export interface TermsSnapshot extends WebSiteIdentity { connectionName: string; termsUrl: string }

/** The website a connection points at, normalised so the same site always compares equal (URL serialisation, no fragment; domains lower-case, unique, sorted). Null when the settings are not valid. */
export function webSiteIdentity(config: Readonly<Record<string, unknown>>): WebSiteIdentity | null {
  const raw = config["start_url"], domains = parseAllowlist(config["allowed_domains"]);
  if (typeof raw !== "string" || !domains) return null;
  let u: URL; try { u = new URL(raw.trim()); } catch { return null; }
  if (u.protocol !== "https:") return null;
  u.hash = "";
  return { startUrl: u.href, allowedDomains: [...domains].sort() };
}

/** The terms page an administrator is asked to read: a public https address of at most 500 characters (no credentials, no private or local host). Returns the normalised address, or null. */
export function validTermsUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 500 || /[\u0000- \u007f]/.test(raw)) return null;
  try { const u = assertSafeUrl(raw); return u.href.length <= 500 ? u.href : null; } catch { return null; }
}

/** The snapshot a terms request recorded, or null when it has none (a request made before Phase 1, or not a website request). */
export function termsSnapshot(permitted: Readonly<Record<string, unknown>> | null | undefined): TermsSnapshot | null {
  if (!permitted) return null;
  const { startUrl, allowedDomains, connectionName, termsUrl } = permitted as Record<string, unknown>;
  if (typeof startUrl !== "string" || typeof termsUrl !== "string" || typeof connectionName !== "string" || !Array.isArray(allowedDomains) || allowedDomains.length === 0 || !allowedDomains.every((d) => typeof d === "string")) return null;
  return { startUrl, allowedDomains: [...(allowedDomains as string[])].sort(), connectionName, termsUrl };
}

/** The value stored with a new terms request (connection name capped at 80 characters, as the hub caps it). */
export function newTermsSnapshot(site: WebSiteIdentity, connectionName: string, termsUrl: string): TermsSnapshot {
  return { startUrl: site.startUrl, allowedDomains: [...site.allowedDomains], connectionName: connectionName.slice(0, 80), termsUrl };
}

/** True when the request's snapshot names exactly the website the connection points at now. */
export function termsMatch(permitted: Readonly<Record<string, unknown>> | null | undefined, config: Readonly<Record<string, unknown>>): boolean {
  const s = termsSnapshot(permitted), id = webSiteIdentity(config);
  return !!s && !!id && s.startUrl === id.startUrl && s.allowedDomains.join(",") === id.allowedDomains.join(",");
}

/**
 * Phase 2 (0080): a rule version records the website it was written for. True when that record names exactly the website the connection points at now (both sides normalised, so a version recorded from raw
 * settings before 0080 compares the same way). A version without a record never matches.
 */
export function siteMatches(site: { startUrl: string | null; allowedDomains: readonly string[] | null } | null | undefined, config: Readonly<Record<string, unknown>>): boolean {
  if (!site || !site.startUrl || !site.allowedDomains || site.allowedDomains.length === 0) return false;
  const rec = webSiteIdentity({ start_url: site.startUrl, allowed_domains: site.allowedDomains.join(",") }), cur = webSiteIdentity(config);
  return !!rec && !!cur && rec.startUrl === cur.startUrl && rec.allowedDomains.join(",") === cur.allowedDomains.join(",");
}

/** True when two configurations point at the same website (used to revoke an approval when the settings move to another site). */
export function sameWebSite(a: Readonly<Record<string, unknown>>, b: Readonly<Record<string, unknown>>): boolean {
  const x = webSiteIdentity(a), y = webSiteIdentity(b);
  if (!x || !y) return x === y;
  return x.startUrl === y.startUrl && x.allowedDomains.join(",") === y.allowedDomains.join(",");
}
