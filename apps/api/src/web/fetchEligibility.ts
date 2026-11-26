import { sql } from "drizzle-orm";
import { getApprovedApproval, listTermsEvidence, type IntegrationInstanceRow } from "@twins/database";
import { parseAllowlist, termsMatch, webSiteIdentity } from "@twins/webintel";

/**
 * Phase 2.1 (0081): whether TWINS may contact a website AT ALL. Checked before every outbound request the API makes for a website connection (the connection test, a rules preview, the baseline preview of a
 * rules proposal); the crawl worker makes the same checks independently from its own reads. Eligible only when:
 *  - the connection is a website connection, not disconnected, with a valid https start page and allowlist (whether the start page is ON the allowlist is checked by each caller's egress policy);
 *  - an administrator APPROVED its terms for exactly the website it points at now (start page and allowed domains; 0080 / Phase 1);
 *  - the deciding administrator's reviewed terms text is on record (0081).
 * Nothing here contacts the website. A refusal is a fixed code the caller audits and shows.
 */
export type WebFetchRefusal = "NOT_A_WEBSITE" | "DISCONNECTED" | "SETTINGS_INVALID" | "TERMS_NOT_APPROVED" | "TERMS_OUTDATED" | "TERMS_EVIDENCE_MISSING";
export type WebFetchEligibility = { ok: true; approvalId: string; evidenceId: string; termsSha256: string; startUrl: string } | { ok: false; reason: WebFetchRefusal };
type Db = Parameters<typeof getApprovedApproval>[0];

export const WEB_FETCH_REFUSAL_TEXT: Record<WebFetchRefusal, string> = {
  NOT_A_WEBSITE: "this is not a website connection",
  DISCONNECTED: "the connection is disconnected",
  SETTINGS_INVALID: "the connection's start page (https) and allowed domains must be valid first",
  TERMS_NOT_APPROVED: "TWINS contacts a website only after an administrator has approved its terms: request a terms review first",
  TERMS_OUTDATED: "the terms approval is for another website than the connection points at now: request a review of the current website",
  TERMS_EVIDENCE_MISSING: "the terms approval has no reviewed terms text on record: request the review again",
};

export async function webFetchEligibility(db: Db, userId: string, inst: IntegrationInstanceRow): Promise<WebFetchEligibility> {
  if (inst.providerId !== "web-crawler") return { ok: false, reason: "NOT_A_WEBSITE" };
  if (inst.disconnectedAt !== null) return { ok: false, reason: "DISCONNECTED" };
  const site = webSiteIdentity(inst.config), domains = parseAllowlist(inst.config["allowed_domains"]);
  if (!site || !domains) return { ok: false, reason: "SETTINGS_INVALID" };
  const lic = await getApprovedApproval(db, userId, inst.id, "LICENCE", "web-crawl");
  if (!lic) return { ok: false, reason: "TERMS_NOT_APPROVED" };
  if (!termsMatch(lic.permittedInput, inst.config)) return { ok: false, reason: "TERMS_OUTDATED" };
  const ev = (await listTermsEvidence(db, userId, [lic.id]))[0];
  if (!ev) return { ok: false, reason: "TERMS_EVIDENCE_MISSING" };
  return { ok: true, approvalId: lic.id, evidenceId: ev.id, termsSha256: ev.termsSha256, startUrl: site.startUrl };
}

/** The Integration Hub's connection-test gate for website connections: before eligibility the test is recorded as failed (webCheck TERMS_*) without any request, and the refusal is audited. */
export function createWebTestGuard(db: Db & { execute: (q: never) => Promise<unknown> }) {
  return async (userId: string, inst: IntegrationInstanceRow): Promise<{ errorCode: "PERMISSION_DENIED"; evidence: Record<string, string> } | null> => {
    if (inst.providerId !== "web-crawler") return null;
    const e = await webFetchEligibility(db, userId, inst); if (e.ok) return null;
    await (db.execute as (q: unknown) => Promise<unknown>)(sql`insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) values (gen_random_uuid(), 'WEB_FETCH_REFUSED', 'integration_instance', ${inst.id}::uuid, 'user', ${userId}, ${JSON.stringify({ purpose: "test", reason: e.reason })}::jsonb)`);
    return { errorCode: "PERMISSION_DENIED", evidence: { webCheck: e.reason === "TERMS_OUTDATED" || e.reason === "TERMS_EVIDENCE_MISSING" ? e.reason : "TERMS_NOT_APPROVED" } };
  };
}
