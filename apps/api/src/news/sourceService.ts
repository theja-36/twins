import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { eq, and } from "drizzle-orm";
import { schema } from "@twins/database";
import { ingestNewsItems } from "@twins/ingestion";
import { annotateNewsEvidence } from "@twins/entities";
import { PlatformError } from "@twins/types";
import type { NewsProvider, NormalizedNewsItem, SourceTier } from "@twins/types";
import { sourceFacts, reservePlatformBudget, settlePlatformBudget, platformBudgetUsage, addCollectionItems, attachExternalRun, getCollectionRun, addIngestErrors, decideApproval, approveWebTermsWithEvidence, listTermsEvidence, approvalAuditRefs, finishCollectionRun, getApprovedApproval, getActiveIntegrationEnvelope, getApprovalForAdmin, getIntegrationInstance, getWebGovernancePolicy, invalidateRuleVersions, listApprovals, listRecentWebTermsForAdmin, webReviewSites, type ReviewSiteRow, listCollectionRuns, listIngestErrors, listPendingApprovalsForAdmin, newsUsage, requestApproval, revokeApproval, startCollectionRun, updateIntegrationInstance, type ApprovalRow, type TermsEvidenceRow, type TermsEvidenceInput, type CollectionRunRow, type IntegrationInstanceRow } from "@twins/database";
import type { EnvelopeCipher } from "../integrations/secretCipher.js";
import { secretAad } from "../integrations/secretCipher.js";
import { assertSafeUrl } from "../integrations/safeUrl.js";
import { createApifyClient, isActorId, TERMINAL, type ActorDetail, type ActorSummary, type ApifyRun } from "../integrations/adapters/apify.js";
import { discoveryVerdict, siteConcerns, type SiteConcern } from "./actorReview.js";
import { feedHostsFor } from "../integrations/adapters/newsFeed.js";
import { fetchFeed, type FeedFetchDeps } from "./feedFetch.js";
import { normaliseCandidates, type NormalisedNews, type RawCandidate, type RejectReason } from "./pipeline.js";
import { NEWS_SOURCES, accessBlocks, collectable, sourceById, sourceForHost, type NewsSourceDef } from "./sourceCatalogue.js";
import { declaredDatesProblem, newTermsSnapshot, parseDeclared, sameWebSite, termsMatch, termsSnapshot, validTermsUrl, webSiteIdentity, type DeclaredDates } from "@twins/webintel";
import { deriveSourceLifecycle, type SourceLifecycle } from "./sourceLifecycle.js";

/** An approval as the API returns it: the deciding administrator is "you" or a short opaque reference, never a full id. */
export type ApprovalView = Omit<ApprovalRow, "decidedBy" | "revokedBy"> & { decidedBySelf: boolean; decidedByRef: string | null; revokedBySelf: boolean; revokedByRef: string | null };
export const approvalView = (a: ApprovalRow, viewerId: string): ApprovalView => { const { decidedBy, revokedBy, ...rest } = a; return { ...rest, decidedBySelf: decidedBy !== null && decidedBy === viewerId, decidedByRef: decidedBy ? decidedBy.slice(0, 8) : null, revokedBySelf: revokedBy !== null && revokedBy === viewerId, revokedByRef: revokedBy ? revokedBy.slice(0, 8) : null }; };
/** 0081: the reviewed terms evidence of a website terms approval, as the API returns it (the text only through the evidence routes). */
export interface EvidenceView { id: string; approvalId: string; sourceUrl: string; termsSha256: string; termsVersion: string; reviewedAt: string; recordedAt: string; recordedBySelf: boolean; recordedByRef: string; chars: number }
export const evidenceView = (e: TermsEvidenceRow, viewerId: string): EvidenceView => ({ id: e.id, approvalId: e.approvalId, sourceUrl: e.sourceUrl, termsSha256: e.termsSha256, termsVersion: e.termsVersion, reviewedAt: e.reviewedAt, recordedAt: e.recordedAt, recordedBySelf: e.recordedBy === viewerId, recordedByRef: e.recordedBy.slice(0, 8), chars: e.chars });
const FORBIDDEN_IN_TERMS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
/** The website a review door row names, in the settings shape the identity helpers read. */
const siteConfig = (s: ReviewSiteRow): Record<string, unknown> => ({ start_url: s.startUrl ?? undefined, allowed_domains: s.allowedDomains ?? undefined });
const plain = (v: unknown, n = 500): string | null => (v === undefined || v === null || v === "" ? null : typeof v === "string" && v.length <= n && !/[\u0000-\u001f]/.test(v) ? v : (() => { throw bad(`the text must be plain, at most ${n} characters`); })());
/** The catalogue id every website connection's terms approval is recorded under (one approval per connection). */
export const WEB_TERMS_SUBJECT = "web-crawl";

type Db = Parameters<typeof newsUsage>[0] & { execute: (q: unknown) => Promise<unknown>; select: (...a: never[]) => never };
export interface NewsServiceDeps {
  db: Db; cipher: EnvelopeCipher; now?: () => Date; env?: Record<string, string | undefined>;
  feed?: FeedFetchDeps; apifyFetch?: typeof fetch; sleep?: (ms: number) => Promise<void>;
  /** Persists ONE normalised item to the evidence ledger; default = the existing `ingestNewsItems`. Returns whether it was newly stored, and the evidence id. */
  ingest?: (item: NormalisedNews, src: { name: string; tier: SourceTier }) => Promise<{ outcome: "INSERTED" | "DUPLICATE"; evidenceId: string | null } | { outcome: "REJECTED"; reason: string }>;
  /** How long a collect request waits for a run to finish before returning it as RUNNING (it can be refreshed later). */
  runWaitMs?: number;
  /** Phase 3: annotate new evidence with entities and events (default on; false = off; a function replaces the entity layer's annotator, for tests). */
  annotate?: boolean | ((db: Db, evidenceId: string) => Promise<unknown>);
  /** Web Intelligence: whether a website connection has an APPROVED extraction-rule version (part of its enable gate). */
  webRulesApproved?: (userId: string, instanceId: string) => Promise<boolean>;
}
/** The catalogue source of a connection: Apify and website connections have a fixed one; feeds name theirs in the configuration. */
const sourceOf = (inst: { providerId: string; config: Record<string, unknown> }): string => (inst.providerId === "apify" ? "apify" : inst.providerId === "web-crawler" ? "web-crawl" : String(inst.config["source"] ?? ""));
/** The catalogue source whose ACCESS REVIEW applies to a connection: a feed's own source; a website's publisher when its host is in the register (e.g. Moneycontrol), else the generic website entry. */
export function reviewedSourceOf(inst: { providerId: string; config: Record<string, unknown> }): NewsSourceDef | undefined {
  if (inst.providerId !== "web-crawler") return sourceById(sourceOf(inst));
  const site = webSiteIdentity(inst.config); let host: string | null = null;
  try { host = site ? new URL(site.startUrl).hostname : null; } catch { host = null; }
  return (host ? sourceForHost(host) : undefined) ?? sourceById("web-crawl");
}
/** An administrator-declared reading of publication times (format + fixed UTC offset) carried by a feed's licence request; null when absent or invalid. */
const declaredDatesOf = (permitted: Record<string, unknown> | null | undefined): DeclaredDates | null => { const d = permitted?.["dates"]; return d && !declaredDatesProblem(d) ? (d as DeclaredDates) : null; };
const KEY = /^[A-Za-z0-9_.:-]{8,128}$/, OUTFIELD = /^[A-Za-z][A-Za-z0-9_.]{0,60}$/;
const money = (n: unknown): number | null => (typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.round(n * 10000) / 10000 : null);
const bad = (m: string, d?: string[]): PlatformError => new PlatformError("VALIDATION", m, d);

/**
 * News & Research Source Management service (Stage 10.4). It composes the existing pieces — integration instances/credentials/audit (Stage 10.1), the news evidence ledger (`ingestNewsItems`), the pure pipeline — and adds: licence and actor
 * APPROVAL gating, frozen actor inputs with hard caps, budgets, idempotent runs, and honest run outcomes. Rules:
 *  - the user id always comes from the verified session; an administrator decides approvals under the ADMIN's own identity;
 *  - nothing is collected unless the instance is connected, ENABLED and (for an uncertain licence) approved; revoking an approval stops collection at once;
 *  - a run is recorded BEFORE any external call, with an idempotency key, so a retried request returns the same run and cannot start a second paid run;
 *  - failed or fully-rejected collection never becomes evidence and is reported as FAILED, never as "no news";
 *  - cost fields: `actualCostUsd` is ONLY what the provider reported; `costCapUsd` is the hard cap TWINS sent; nothing else is invented.
 */
export class NewsSourceService {
  private readonly now: () => Date; private readonly env: Record<string, string | undefined>;
  constructor(private readonly d: NewsServiceDeps) { this.now = d.now ?? (() => new Date()); this.env = d.env ?? process.env; }
  private audit(userId: string, eventType: string, entityId: string, meta: Record<string, string | number | boolean | null>): Promise<unknown> {
    return this.d.db.execute(sql`insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) values (gen_random_uuid(), ${eventType}, 'integration_instance', ${entityId}::uuid, 'user', ${userId}, ${JSON.stringify(meta)}::jsonb)`);
  }
  private actor(u: string): string { return `user:${u.slice(0, 8)}`; }
  private platformRunCapUsd(): number { const n = Number(this.env["TWINS_APIFY_MAX_RUN_USD"]); return Number.isFinite(n) && n >= 0 ? n : 5; }
  private platformMonthlyUsd(): number { const n = Number(this.env["TWINS_APIFY_MAX_MONTHLY_USD"]); return Number.isFinite(n) && n >= 0 ? n : 100; }
  private async instance(userId: string, id: string): Promise<{ inst: IntegrationInstanceRow; src: NewsSourceDef }> {
    const inst = await getIntegrationInstance(this.d.db, userId, id); if (!inst) throw new PlatformError("NOT_FOUND", "not found");
    const src = sourceById(sourceOf(inst)); if (!src || !src.integrationProviderId || src.integrationProviderId !== inst.providerId) throw new PlatformError("NOT_FOUND", "not found");
    return { inst, src };
  }

  /**
   * Catalogue entries with this user's connections attached. Licence status is shown as recorded; a source is never presented as approved by default. Each feed or website connection carries
   * its derived LIFECYCLE (sourceLifecycle.ts): state, reason, next permitted action and each stage on its own.
   */
  async sources(userId: string, instances: ReadonlyArray<{ id: string; providerId: string; name: string; summary: string; provenance: string; config: Record<string, unknown>; dimensions?: { config: string; admin: string }; disconnected?: boolean }>) {
    const life = await this.lifecycles(userId, instances);
    return NEWS_SOURCES.map((s) => ({ ...s, collectable: collectable(s), connections: instances.filter((i) => s.integrationProviderId !== null && i.providerId === s.integrationProviderId && sourceOf(i) === s.id).map((i) => ({ id: i.id, name: i.name, summary: i.summary, provenance: i.provenance, lifecycle: life.get(i.id) ?? null })) }));
  }
  /** The derived lifecycle of every feed and website connection among `instances` (others are skipped). */
  async lifecycles(userId: string, instances: ReadonlyArray<{ id: string; providerId: string; config: Record<string, unknown>; dimensions?: { config: string; admin: string }; disconnected?: boolean }>): Promise<Map<string, SourceLifecycle>> {
    const mine = instances.filter((i) => (i.providerId === "news-feed" || i.providerId === "web-crawler") && i.dimensions), out = new Map<string, SourceLifecycle>();
    if (!mine.length) return out;
    const facts = await sourceFacts(this.d.db as never, userId, mine.map((i) => i.id));
    for (const i of mine) {
      const f = facts.get(i.id), reviewed = reviewedSourceOf(i), catalogue = sourceById(sourceOf(i));
      const web = i.providerId === "web-crawler", subject = web ? WEB_TERMS_SUBJECT : (catalogue?.id ?? "");
      const appr = (await listApprovals(this.d.db, userId, i.id)).filter((a) => a.kind === "LICENCE" && a.subject === subject).sort((a, b) => String(b.requestedAt).localeCompare(String(a.requestedAt)))[0] ?? null;
      const withEvidence = web && appr?.status === "APPROVED" ? (await listTermsEvidence(this.d.db, userId, [appr.id])).length > 0 : false;
      const rulesApproved = web ? await (this.d.webRulesApproved ?? (async () => false))(userId, i.id) : null;
      out.set(i.id, deriveSourceLifecycle({
        kind: web ? "WEBSITE" : "FEED", disconnected: i.disconnected === true, configured: i.dimensions?.config === "CONFIGURED", enabled: i.dimensions?.admin === "ENABLED", everEnabled: f?.everEnabled ?? false,
        access: { status: reviewed?.access.status ?? "NOT_EVALUATED", blocks: reviewed ? accessBlocks(reviewed) : false, note: reviewed?.access.note ?? "" },
        licenceStatus: reviewed && (reviewed.licence.status === "NOT_PERMITTED" || reviewed.licence.status === "LICENCE_REQUIRED") ? reviewed.licence.status : (catalogue?.licence.status ?? "UNKNOWN"),
        approval: appr ? { status: appr.status as "PENDING" | "APPROVED" | "REJECTED" | "REVOKED", declaredTimeZone: declaredDatesOf(appr.permittedInput) !== null, withEvidence } : null,
        rulesApproved, lastTest: f?.lastTest ?? null,
        lastRun: f?.lastRun ? { status: f.lastRun.status, at: f.lastRun.finishedAt, inserted: f.lastRun.inserted, rejected: f.lastRun.rejected, errorCode: f.lastRun.errorCode, httpStatus: f.lastRun.httpStatus, responseClass: f.lastRun.responseClass } : null,
        lastSuccessAt: f?.lastSuccessAt ?? null, lastDataAt: f?.lastDataAt ?? null,
      }));
    }
    return out;
  }
  /** T4 (news-auto-enable-v1): what the schedule needs to decide whether an approved feed connection may be turned on by itself (./autoEnable.ts). The owner's own rows only. */
  async autoEnableFacts(userId: string, instanceId: string): Promise<{ approved: boolean; everEnabled: boolean; lastTest: { passed: boolean; at: string } | null }> {
    const { inst, src } = await this.instance(userId, instanceId);
    if (inst.providerId !== "news-feed") return { approved: false, everEnabled: true, lastTest: null }; // never for a website or Apify connection
    const approved = src.licence.status === "LICENCE_REQUIRED" || src.licence.status === "NOT_PERMITTED" || src.licence.status === "APPROVED_TERMS" ? false : (await getApprovedApproval(this.d.db, userId, instanceId, "LICENCE", src.id)) !== null;
    const f = (await sourceFacts(this.d.db, userId, [instanceId])).get(instanceId);
    return { approved, everEnabled: f?.everEnabled ?? false, lastTest: f?.lastTest ? { passed: f.lastTest.passed, at: f.lastTest.at } : null };
  }
  /** The ENABLE gate (wired into the control plane): an uncertain licence needs an administrator's APPROVED licence record for THIS connection. */
  enableGuard = async (userId: string, inst: IntegrationInstanceRow): Promise<string | null> => {
    if (inst.providerId !== "news-feed" && inst.providerId !== "web-crawler") return null;
    const src = sourceById(sourceOf(inst)); if (!src) return "UNKNOWN_SOURCE";
    // the reviewed ACCESS status gates first: a source that refuses automated readers, forbids it in its terms or needs written permission is never turned on, whatever was approved
    const reviewed = reviewedSourceOf(inst) ?? src;
    if (accessBlocks(reviewed)) return `SOURCE_ACCESS_${reviewed.access.status}`;
    if (reviewed.licence.status === "NOT_PERMITTED" || reviewed.licence.status === "LICENCE_REQUIRED") return "LICENCE_NOT_AVAILABLE";
    if (src.licence.status === "LICENCE_REQUIRED" || src.licence.status === "NOT_PERMITTED") return "LICENCE_NOT_AVAILABLE";
    if (src.licence.status !== "APPROVED_TERMS") {
      const lic = await getApprovedApproval(this.d.db, userId, inst.id, "LICENCE", src.id); if (!lic) return "LICENCE_APPROVAL_REQUIRED";
      // a website's terms approval counts only for the website it was requested for (its start page and allowed domains as they are now)
      if (inst.providerId === "web-crawler" && !termsMatch(lic.permittedInput, inst.config)) return "LICENCE_APPROVAL_REQUIRED";
      // 0081: and only with the deciding administrator's reviewed terms text on record (an approval from before 0081 has none: it must be requested again)
      if (inst.providerId === "web-crawler" && !(await listTermsEvidence(this.d.db, userId, [lic.id])).length) return "LICENCE_APPROVAL_REQUIRED";
    }
    // Web Intelligence: a website connection also needs extraction rules an administrator has approved (Integration Hub → Advanced → Web intelligence)
    if (inst.providerId === "web-crawler" && !(await (this.d.webRulesApproved ?? (async () => false))(userId, inst.id))) return "RULES_APPROVAL_REQUIRED";
    return null;
  };

  /**
   * Request an administrator's licence approval for ONE connection. A website connection must name the terms page the administrator is asked to read; the request records which website it is for
   * (start page, allowed domains, connection name) and that page, and the database never lets the request change afterwards. TWINS does not fetch the terms page.
   */
  async requestLicence(userId: string, instanceId: string, o: { termsUrl?: unknown; dates?: unknown } = {}): Promise<{ approval: ApprovalView; created: boolean }> {
    const { inst, src } = await this.instance(userId, instanceId);
    if (src.integrationProviderId !== "news-feed" && src.integrationProviderId !== "web-crawler") throw new PlatformError("CONFLICT", "this source does not need a licence approval", ["not_applicable"]);
    if (src.licence.status === "LICENCE_REQUIRED" || src.licence.status === "NOT_PERMITTED") throw new PlatformError("CONFLICT", "this source cannot be approved: no licence is available", ["licence_not_available"]);
    const reviewed = reviewedSourceOf(inst) ?? src;
    if (accessBlocks(reviewed) || reviewed.licence.status === "NOT_PERMITTED" || reviewed.licence.status === "LICENCE_REQUIRED") throw new PlatformError("CONFLICT", `this source cannot be approved: ${reviewed.access.note}`.slice(0, 400), ["source_access_blocked", reviewed.access.status.toLowerCase()]);
    let permittedInput: Record<string, unknown> | undefined;
    if (inst.providerId === "web-crawler") {
      const site = webSiteIdentity(inst.config); if (!site) throw new PlatformError("CONFLICT", "set the connection's start page (https) and allowed domains first", ["bad_settings"]);
      const termsUrl = validTermsUrl(o.termsUrl); if (!termsUrl) throw bad("name the website's terms page: a public https address of at most 500 characters");
      permittedInput = { ...newTermsSnapshot(site, inst.name, termsUrl) };
    } else if (o.termsUrl !== undefined) throw bad("a terms page address applies to website connections only");
    // a feed whose publication times carry no zone: the requester may DECLARE the publisher's format and fixed offset; the administrator approves it with the source (never guessed by TWINS)
    if (o.dates !== undefined && o.dates !== null) {
      if (inst.providerId !== "news-feed") throw bad("a declared time format applies to feed connections only");
      const problem = declaredDatesProblem(o.dates); if (problem) throw bad(`declared time format: ${problem}`);
      const dd = o.dates as DeclaredDates; permittedInput = { dates: { format: dd.format, utcOffset: dd.utcOffset } };
    }
    const r = await requestApproval(this.d.db, userId, { instanceId, kind: "LICENCE", subject: src.id, ...(permittedInput ? { permittedInput } : {}) });
    if (r.created) await this.audit(userId, "NEWS_LICENCE_APPROVAL_REQUESTED", instanceId, { sourceId: src.id, ...(permittedInput ? { startUrl: String(permittedInput["startUrl"]), termsUrl: String(permittedInput["termsUrl"]) } : {}) });
    return { approval: approvalView(r.approval, userId), created: r.created };
  }
  /**
   * ACTOR DISCOVERY (26 Nov 2026): search the Apify Store through the connection's own token. GET only: nothing is run, nothing is approved, nothing is stored but an audit row (the search text
   * and the result count). Each result carries what TWINS knows about the sites it names (actorReview.ts) and whether this connection already has an approval request for it. Adding an Actor
   * to collection is the existing route: requestActor (a frozen input and caps) → an administrator decides → collect.
   */
  async discoverActors(userId: string, instanceId: string, q: unknown): Promise<{ total: number | null; actors: Array<ActorSummary & { concerns: SiteConcern[]; verdict: string; approval: string | null }>; dropped: number }> {
    const { inst } = await this.instance(userId, instanceId); if (inst.providerId !== "apify") throw new PlatformError("CONFLICT", "actor discovery applies to Apify connections only", ["not_applicable"]);
    if (typeof q !== "string" || !/^[A-Za-z0-9 _.,:-]{2,100}$/.test(q)) throw new PlatformError("VALIDATION", "search with 2 to 100 letters, digits, spaces or . , : - _");
    const token = await this.token(userId, inst); if (!token) throw new PlatformError("CONFLICT", "add the Apify token to this connection first", ["no_credential"]);
    const client = createApifyClient({ token, ...(this.d.apifyFetch ? { fetch: this.d.apifyFetch } : {}), ...(this.d.sleep ? { sleep: this.d.sleep } : {}) });
    const r = await client.storeSearch(q, 20); if (!r.ok) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "the Apify Store did not answer", [r.code.toLowerCase()]);
    await this.audit(userId, "NEWS_ACTOR_DISCOVERY", inst.id, { search: q, results: r.value.items.length });
    const existing = await this.approvals(userId, instanceId);
    const statusFor = (a: ActorSummary): string | null => existing.find((x) => x.kind === "ACTOR" && (x.subject === a.id || x.subject === `${a.username}~${a.name}` || x.subject === `${a.username}/${a.name}`))?.status ?? null;
    return { total: r.value.total, dropped: r.value.dropped, actors: r.value.items.map((a) => { const c = siteConcerns(a); return { ...a, concerns: c, verdict: discoveryVerdict(a, c), approval: statusFor(a) }; }) };
  }
  /** One Actor's public facts and its input schema (GET only). Audited by id. */
  async actorDetail(userId: string, instanceId: string, actorId: unknown): Promise<ActorDetail & { concerns: SiteConcern[]; verdict: string }> {
    const { inst } = await this.instance(userId, instanceId); if (inst.providerId !== "apify") throw new PlatformError("CONFLICT", "actor discovery applies to Apify connections only", ["not_applicable"]);
    if (typeof actorId !== "string" || !/^[A-Za-z0-9]{12,24}$/.test(actorId)) throw new PlatformError("VALIDATION", "actor must be an Apify Actor id");
    const token = await this.token(userId, inst); if (!token) throw new PlatformError("CONFLICT", "add the Apify token to this connection first", ["no_credential"]);
    const client = createApifyClient({ token, ...(this.d.apifyFetch ? { fetch: this.d.apifyFetch } : {}), ...(this.d.sleep ? { sleep: this.d.sleep } : {}) });
    const r = await client.actorDetail(actorId); if (!r.ok) throw new PlatformError(r.code === "NOT_SUPPORTED" ? "NOT_FOUND" : "DEPENDENCY_UNAVAILABLE", r.code === "NOT_SUPPORTED" ? "no such Actor" : "Apify did not answer", [r.code.toLowerCase()]);
    await this.audit(userId, "NEWS_ACTOR_INSPECTED", inst.id, { actorId });
    const c = r.value.summary ? siteConcerns(r.value.summary) : [];
    return { ...r.value, concerns: c, verdict: r.value.summary ? discoveryVerdict(r.value.summary, c) : "NEEDS_REVIEW" };
  }
  /** Request approval of ONE actor with a frozen input, an output mapping and hard caps. Nothing is run until an administrator approves exactly this. */
  async requestActor(userId: string, instanceId: string, o: { actorId: unknown; input: unknown; outputMap: unknown; maxItems: unknown; maxCostUsd: unknown; timeoutSecs: unknown }): Promise<{ approval: ApprovalRow; created: boolean }> {
    const { inst } = await this.instance(userId, instanceId); if (inst.providerId !== "apify") throw new PlatformError("CONFLICT", "actors apply to Apify connections only", ["not_applicable"]);
    if (typeof o.actorId !== "string" || !isActorId(o.actorId)) throw bad("the actor id must look like username~actor-name");
    const input = o.input, map = o.outputMap as Record<string, unknown>;
    if (typeof input !== "object" || input === null || Array.isArray(input) || JSON.stringify(input).length > 3500) throw bad("the actor input must be a JSON object of at most 3500 characters");
    this.checkInput(input, 0);
    if (typeof map !== "object" || map === null || Array.isArray(map)) throw bad("the output mapping must be an object");
    const outputMap: Record<string, string> = {};
    for (const [k, v] of Object.entries(map)) { if (!["title", "url", "publishedAt", "summary"].includes(k) || typeof v !== "string" || !OUTFIELD.test(v)) throw bad(`invalid output mapping for ${k.slice(0, 20)}`); outputMap[k] = v; }
    if (!outputMap["title"] || !outputMap["url"] || !outputMap["publishedAt"]) throw bad("the output mapping must name the title, url and publishedAt fields (a publication time is required; none is invented)");
    const items = Number(o.maxItems), cost = Number(o.maxCostUsd), timeout = Number(o.timeoutSecs);
    if (!Number.isInteger(items) || items < 1 || items > 200) throw bad("maxItems must be 1-200");
    if (!Number.isFinite(cost) || cost < 0 || cost > this.platformRunCapUsd()) throw bad(`maxCostUsd must be between 0 and the platform per-run cap (${this.platformRunCapUsd()})`);
    if (!Number.isInteger(timeout) || timeout < 10 || timeout > 600) throw bad("timeoutSecs must be 10-600");
    const r = await requestApproval(this.d.db, userId, { instanceId, kind: "ACTOR", subject: o.actorId, permittedInput: input as Record<string, unknown>, outputMap, maxItems: items, maxCostUsd: cost, timeoutSecs: timeout });
    if (r.created) await this.audit(userId, "NEWS_ACTOR_APPROVAL_REQUESTED", instanceId, { actorId: o.actorId, maxCostUsd: cost, maxItems: items });
    return r;
  }
  /** Inputs are plain bounded JSON; any string that looks like a URL must be public https (the ACTOR will fetch it, so SSRF-style targets are refused up front). */
  private checkInput(v: unknown, depth: number): void {
    if (depth > 4) throw bad("the actor input is nested too deeply");
    if (typeof v === "string") { if (v.length > 500 || /[\u0000-\u001f]/.test(v)) throw bad("an input string is too long or has control characters"); if (/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) { try { assertSafeUrl(v); } catch { throw bad("an input URL must be a public https address"); } } return; }
    if (v === null || typeof v === "number" || typeof v === "boolean") { if (typeof v === "number" && !Number.isFinite(v)) throw bad("invalid number in actor input"); return; }
    if (Array.isArray(v)) { if (v.length > 50) throw bad("an input list is too long"); v.forEach((x) => this.checkInput(x, depth + 1)); return; }
    if (typeof v === "object") { const e = Object.entries(v as object); if (e.length > 40) throw bad("an input object has too many fields"); for (const [k, x] of e) { if (!/^[A-Za-z][A-Za-z0-9_]{0,60}$/.test(k) || ["__proto__", "constructor", "prototype"].includes(k)) throw bad("invalid input field name"); this.checkInput(x, depth + 1); } return; }
    throw bad("unsupported value in actor input");
  }
  async approvals(userId: string, instanceId: string): Promise<Array<ApprovalView & { evidence: EvidenceView | null }>> {
    await this.instance(userId, instanceId);
    const rows = await listApprovals(this.d.db, userId, instanceId), ev = await this.evidenceFor(userId, rows);
    return rows.map((a) => ({ ...approvalView(a, userId), evidence: ev.get(a.id) ?? null }));
  }
  /** 0081: the evidence summaries (no text) of the website terms approvals among `rows`. */
  private async evidenceFor(viewerId: string, rows: readonly ApprovalRow[]): Promise<Map<string, EvidenceView>> {
    const ids = rows.filter((a) => a.kind === "LICENCE" && a.subject === WEB_TERMS_SUBJECT && a.status !== "PENDING").map((a) => a.id);
    return new Map((await listTermsEvidence(this.d.db, viewerId, ids)).map((e) => [e.approvalId, evidenceView(e, viewerId)]));
  }
  /** 0081: one website terms approval's reviewed text with its references: the approval (decision, revocation) and the database-written audit rows (type, time, chained hash). Owner of the connection or an administrator. */
  async termsEvidence(viewerId: string, approvalId: string, o: { instanceId?: string; admin?: boolean } = {}) {
    let a: ApprovalRow | null = null;
    if (o.admin) a = await getApprovalForAdmin(this.d.db, viewerId, approvalId).catch(() => null);
    else if (o.instanceId) { await this.instance(viewerId, o.instanceId); a = (await listApprovals(this.d.db, viewerId, o.instanceId)).find((x) => x.id === approvalId) ?? null; }
    if (!a || a.kind !== "LICENCE" || a.subject !== WEB_TERMS_SUBJECT) throw new PlatformError("NOT_FOUND", "not found");
    const e = (await listTermsEvidence(this.d.db, viewerId, [a.id], { withText: true }))[0];
    return { approval: approvalView(a, viewerId), evidence: e ? { ...evidenceView(e, viewerId), termsText: e.termsText ?? "" } : null, audit: await approvalAuditRefs(this.d.db, viewerId, a.id) };
  }
  async revokeApprovalFor(userId: string, approvalId: string, instanceId: string, reason?: unknown): Promise<ApprovalView> {
    await this.instance(userId, instanceId); const why = plain(reason) ?? "revoked by its owner";
    const own = (await listApprovals(this.d.db, userId, instanceId)).find((a) => a.id === approvalId); if (!own) throw new PlatformError("NOT_FOUND", "not found");
    const r = await revokeApproval(this.d.db, userId, approvalId, why); if (!r) throw new PlatformError("CONFLICT", "only an approved item can be revoked", ["not_approved"]);
    await this.audit(userId, "NEWS_APPROVAL_REVOKED", instanceId, { kind: r.kind, subject: r.subject, reason: why.slice(0, 200) }); return approvalView(r, userId);
  }
  /**
   * Called by the control plane after a connection's settings change. When a website connection now points at a different website (start page or allowed domains), its terms approval is
   * revoked (by its owner, which the database allows) so it can never carry over to another site; the new website needs its own request and decision.
   */
  afterConfigure = async (userId: string, before: IntegrationInstanceRow, after: IntegrationInstanceRow): Promise<void> => {
    if (after.providerId !== "web-crawler" || sameWebSite(before.config, after.config)) return;
    const was = webSiteIdentity(before.config), now = webSiteIdentity(after.config);
    const why = `website changed: ${was ? `${was.startUrl} (${was.allowedDomains.join(", ")})` : "invalid settings"} -> ${now ? `${now.startUrl} (${now.allowedDomains.join(", ")})` : "invalid settings"}`.slice(0, 500);
    const lic = await getApprovedApproval(this.d.db, userId, after.id, "LICENCE", WEB_TERMS_SUBJECT);
    const r = lic ? await revokeApproval(this.d.db, userId, lic.id, why) : null;
    if (r) await this.audit(userId, "NEWS_APPROVAL_REVOKED", after.id, { kind: r.kind, subject: r.subject, reason: "website_changed" });
    // 0080: the extraction rules were written for the old website too: the approved and draft versions are invalidated (kept, with who / when / why)
    const v = await invalidateRuleVersions(this.d.db, userId, after.id, why);
    if (v.length) await this.audit(userId, "WEB_RULES_INVALIDATED", after.id, { versions: v.map((x) => x.version).join(","), reason: "website_changed" });
  };
  /** ADMIN: the current website of every website connection (0080 review door), by connection id. */
  private async sites(adminId: string): Promise<Map<string, ReviewSiteRow>> { return new Map((await webReviewSites(this.d.db, adminId)).map((s) => [s.instanceId, s])); }
  /** ADMIN: how a website-terms request stands against the connection as it is now, and whether this administrator may approve it under the governance policy. */
  private reviewOf(a: { kind: string; subject: string; instanceId: string; permittedInput: Record<string, unknown>; requestedBySelf: boolean }, sites: Map<string, ReviewSiteRow>, secondAdmin: boolean) {
    if (a.kind !== "LICENCE" || a.subject !== WEB_TERMS_SUBJECT) return { site: null, outdated: false, approvable: true, blockedReason: null as string | null };
    const s = sites.get(a.instanceId) ?? null, snap = termsSnapshot(a.permittedInput), cur = s ? webSiteIdentity(siteConfig(s)) : null;
    const outdated = !s || !snap || !termsMatch(a.permittedInput, siteConfig(s));
    const blockedReason = !snap ? "NO_SNAPSHOT" : !s ? "CONNECTION_GONE" : outdated ? "OUTDATED" : secondAdmin && a.requestedBySelf ? "SECOND_ADMIN_REQUIRED" : null;
    return { site: s ? { name: s.name, startUrl: cur?.startUrl ?? s.startUrl, allowedDomains: cur?.allowedDomains ?? [], adminState: s.adminState, disconnected: s.disconnected } : null, outdated, approvable: blockedReason === null, blockedReason };
  }
  /** ADMIN side. The permission check is made by the route; the database guard independently refuses anyone who is not an active ADMIN. */
  async pendingForAdmin(adminId: string) {
    const rows = await listPendingApprovalsForAdmin(this.d.db, adminId), web = rows.some((a) => a.subject === WEB_TERMS_SUBJECT);
    const sites = web ? await this.sites(adminId) : new Map<string, ReviewSiteRow>(), second = (await getWebGovernancePolicy(this.d.db, adminId)).policy.requireSecondAdmin;
    return rows.map((a) => ({ ...approvalView(a, adminId), requesterRef: a.requesterRef, requestedBySelf: a.requestedBySelf, ...this.reviewOf(a, sites, second) }));
  }
  /** ADMIN: the latest decided website-terms requests (approved, rejected, revoked) with who decided and who revoked (0080). */
  async webTermsHistory(adminId: string) {
    const rows = await listRecentWebTermsForAdmin(this.d.db, adminId), sites = rows.length ? await this.sites(adminId) : new Map<string, ReviewSiteRow>();
    const ev = await this.evidenceFor(adminId, rows);
    return rows.map((a) => ({ ...approvalView(a, adminId), requesterRef: a.requesterRef, requestedBySelf: a.requestedBySelf, ...this.reviewOf(a, sites, false), approvable: false, blockedReason: null, evidence: ev.get(a.id) ?? null }));
  }
  /** 0081: what the deciding administrator reviewed: the terms text (as they read it on the terms page the request names), the version the page shows, and when they read it. The SHA-256 is computed here
   *  and again by the database, which refuses a mismatch. */
  private termsEvidenceInput(v: unknown, sourceUrl: string): TermsEvidenceInput {
    const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>, text = o["termsText"], version = o["termsVersion"], at = o["reviewedAt"];
    if (typeof text !== "string" || text.trim().length < 200 || text.length > 200_000 || FORBIDDEN_IN_TERMS.test(text)) throw bad("paste the full terms text you reviewed (plain text, 200 to 200 000 characters)", ["terms_text"]);
    if (typeof version !== "string" || !version.trim() || version.length > 200 || /[\u0000-\u001f\u007f]/.test(version)) throw bad("give the terms version or date as the page shows it, or \"not stated\" (at most 200 characters)", ["terms_version"]);
    const t = typeof at === "string" && /^\d{4}-\d{2}-\d{2}T/.test(at) ? Date.parse(at) : NaN, now = this.now().getTime();
    if (!Number.isFinite(t) || t > now + 60_000 || t < now - 30 * 86_400_000) throw bad("say when you read the terms (within the last 30 days, not in the future)", ["reviewed_at"]);
    return { sourceUrl, termsText: text, termsSha256: createHash("sha256").update(text, "utf8").digest("hex"), termsVersion: version.trim(), reviewedAt: new Date(t).toISOString() };
  }
  async decide(adminId: string, approvalId: string, decision: "APPROVED" | "REJECTED", note: unknown, evidence?: unknown): Promise<ApprovalView & { evidence: EvidenceView | null }> {
    const n = note === undefined || note === null || note === "" ? null : typeof note === "string" && note.length <= 500 && !/[\u0000-\u001f]/.test(note) ? note : (() => { throw bad("the note must be plain text of at most 500 characters"); })();
    // a website's terms: the request must name the website and its terms page, and an approval must say what was checked (a rejection may be bare)
    const cur = await getApprovalForAdmin(this.d.db, adminId, approvalId).catch(() => null); if (!cur || cur.status !== "PENDING") throw new PlatformError("NOT_FOUND", "not found");
    const web = cur.kind === "LICENCE" && cur.subject === WEB_TERMS_SUBJECT, snap = web ? termsSnapshot(cur.permittedInput) : null;
    if (web && decision === "APPROVED") {
      if (!snap) throw new PlatformError("CONFLICT", "this request does not name the website and its terms page: reject it and request the review again", ["terms_snapshot_missing"]);
      if (!n || n.trim().length < 10) throw bad("say what you checked in the website's terms (at least 10 characters)");
      // 0080: the owner's policy may require a second administrator; a request for a website the connection no longer points at is never approved
      if ((await getWebGovernancePolicy(this.d.db, adminId)).policy.requireSecondAdmin && cur.requestedBySelf) throw new PlatformError("CONFLICT", "a second administrator must approve a website's terms (website governance policy)", ["second_admin_required"]);
      const site = (await this.sites(adminId)).get(cur.instanceId);
      if (!site) throw new PlatformError("CONFLICT", "the website connection of this request no longer exists", ["connection_gone"]);
      if (!termsMatch(cur.permittedInput, siteConfig(site))) throw new PlatformError("CONFLICT", "this request is for a website the connection no longer points at: reject it, then request a review of the current website", ["outdated_request"]);
    }
    // the reviewed ACCESS status of the source gates every approval: a blocked source (terms forbid it, robots / HTTP 418 refusal, written permission still needed) is only ever rejected
    if (decision === "APPROVED" && cur.kind === "LICENCE") {
      let host: string | null = null; try { host = snap ? new URL(snap.startUrl).hostname : null; } catch { host = null; }
      const reviewed = web ? (host ? sourceForHost(host) : undefined) : sourceById(cur.subject);
      if (reviewed && (accessBlocks(reviewed) || reviewed.licence.status === "NOT_PERMITTED" || reviewed.licence.status === "LICENCE_REQUIRED")) throw new PlatformError("CONFLICT", `this source cannot be approved: ${reviewed.access.note}`.slice(0, 400), ["source_access_blocked", reviewed.access.status.toLowerCase()]);
    }
    const ev = web && decision === "APPROVED" && snap ? this.termsEvidenceInput(evidence, snap.termsUrl) : null;
    let r: ApprovalRow | null, e: TermsEvidenceRow | null = null;
    try {
      if (ev) { const x = await approveWebTermsWithEvidence(this.d.db, adminId, approvalId, n, ev); r = x?.approval ?? null; e = x?.evidence ?? null; }
      else r = await decideApproval(this.d.db, adminId, approvalId, decision, n);
    } catch { throw new PlatformError("NOT_FOUND", "not found"); } // a non-admin binding is refused by the database: indistinguishable from "no such request"
    if (!r) throw new PlatformError("NOT_FOUND", "not found");
    await this.d.db.execute(sql`insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) values (gen_random_uuid(), ${"NEWS_APPROVAL_" + decision}, 'news_source_approval', ${approvalId}::uuid, 'user', ${adminId}, ${JSON.stringify({ kind: r.kind, subject: r.subject.slice(0, 80), maxCostUsd: r.maxCostUsd, ...(snap ? { instanceId: r.instanceId, startUrl: snap.startUrl, termsUrl: snap.termsUrl, ownRequest: cur.requestedBySelf } : {}), ...(e ? { evidenceId: e.id, termsSha256: e.termsSha256, termsVersion: e.termsVersion.slice(0, 200), reviewedAt: e.reviewedAt } : {}) })}::jsonb)`);
    return { ...approvalView(r, adminId), evidence: e ? evidenceView(e, adminId) : null };
  }

  async runs(userId: string, instanceId: string): Promise<CollectionRunRow[]> { await this.instance(userId, instanceId); return listCollectionRuns(this.d.db, userId, instanceId); }
  async errors(userId: string, instanceId: string) { await this.instance(userId, instanceId); return listIngestErrors(this.d.db, userId, instanceId); }
  async usage(userId: string) {
    const u = await newsUsage(this.d.db, userId), p = await platformBudgetUsage(this.d.db, userId);
    return { ...u, platformActualUsd: p.actualUsd, platformReservedUsd: p.reservedUsd, platformRunCapUsd: this.platformRunCapUsd(), platformMonthlyCeilingUsd: this.platformMonthlyUsd(), note: "actualUsd is what the provider reported; reservedUsd is the hard cap of runs whose cost is not yet reported. Nothing else is estimated." };
  }

  private defaultIngest = async (item: NormalisedNews, src: { name: string; tier: SourceTier }) => {
    const provider: NewsProvider = { providerName: src.name, sourceTier: src.tier, getHealth: async () => ({ providerName: src.name, providerType: "news", status: "healthy", checkedAt: this.now() } as never),
      fetchLatest: async (): Promise<NormalizedNewsItem[]> => [{ sourceName: src.name, sourceTier: src.tier, sourceUrl: item.sourceUrl, headline: item.headline, ...(item.bodyExcerpt ? { bodyExcerpt: item.bodyExcerpt } : {}), sourceTimestamp: new Date(item.publishedAt), rawPayload: { collector: "twins-news-source-manager", externalId: item.externalId } }] };
    const s = await ingestNewsItems(this.d.db as never, provider, {});
    if (s.rejectedInvalid > 0) return { outcome: "REJECTED" as const, reason: "LEDGER_REJECTED" };
    const db = this.d.db as never as { select: (c: unknown) => { from: (t: unknown) => { innerJoin: (t: unknown, on: unknown) => { where: (w: unknown) => Promise<Array<{ id: string }>> } } } };
    const rows = await db.select({ id: schema.newsEvidence.id }).from(schema.newsEvidence).innerJoin(schema.newsSources, eq(schema.newsSources.id, schema.newsEvidence.newsSourceId)).where(and(eq(schema.newsSources.name, src.name), eq(schema.newsEvidence.dedupeHash, item.dedupeKey)));
    return { outcome: s.inserted > 0 ? ("INSERTED" as const) : ("DUPLICATE" as const), evidenceId: rows[0]?.id ?? null };
  };

  /** Normalises → deduplicates → writes evidence → links the run → finishes it. A collection that produced no valid evidence from a non-empty fetch is FAILED, never "ok". */
  private async ingestBatch(userId: string, run: CollectionRunRow, cands: readonly RawCandidate[], o: { sourceName: string; tier: SourceTier; allowedHosts: readonly string[]; keywords: readonly string[]; maxItems: number; provenance: "LIVE"; externalRunId?: string | null; actualCostUsd?: number | null; declaredDates?: DeclaredDates | null; fetch?: Parameters<typeof finishCollectionRun>[3]["fetch"] }, pre: { runError?: string | null } = {}): Promise<CollectionRunRow> {
    const dd = o.declaredDates ?? null;
    const n = normaliseCandidates(cands, { now: this.now(), maxItems: o.maxItems, allowedHosts: o.allowedHosts, keywords: o.keywords, ...(dd ? { declaredTime: (raw: string) => parseDeclared(raw, dd) } : {}) });
    const errors: Array<{ ref: string | null; reason: string }> = n.rejected.map((r) => ({ ref: r.ref, reason: r.reason }));
    const links: Array<{ evidenceId: string; outcome: "INSERTED" | "DUPLICATE" }> = []; let inserted = 0, dup = n.rejected.filter((r) => r.reason === "DUPLICATE_IN_BATCH").length, rejected = n.rejected.filter((r) => r.reason !== "DUPLICATE_IN_BATCH" && r.reason !== "NOT_RELEVANT" && r.reason !== "TOO_MANY_ITEMS").length;
    const ingest = this.d.ingest ?? this.defaultIngest;
    for (const item of n.items) {
      const r = await ingest(item, { name: o.sourceName, tier: o.tier });
      if (r.outcome === "REJECTED") { rejected++; errors.push({ ref: item.sourceUrl.slice(0, 120), reason: r.reason }); continue; }
      if (r.outcome === "INSERTED") inserted++; else dup++;
      if (r.evidenceId) links.push({ evidenceId: r.evidenceId, outcome: r.outcome });
      // Phase 3 (Part D): a NEW evidence row is annotated (entities, event, event type) by the existing entity layer; best effort, the evidence is stored either way
      // a failed annotation never affects the evidence or the run's status; it is recorded with the run's errors (fixed code, never the error text) and the backfill command retries it
      if (r.outcome === "INSERTED" && r.evidenceId && this.d.annotate !== false) {
        const annotate = typeof this.d.annotate === "function" ? this.d.annotate : (db: Db, id: string) => annotateNewsEvidence(db as never, id);
        try { await annotate(this.d.db, r.evidenceId); } catch { errors.push({ ref: item.sourceUrl.slice(0, 120), reason: "ANNOTATION_FAILED" }); }
      }
    }
    const accepted = inserted + dup, relevantFetched = n.fetched - n.rejected.filter((r) => r.reason === "NOT_RELEVANT").length;
    const status = pre.runError ? "FAILED" : n.fetched > 0 && relevantFetched > 0 && accepted === 0 ? "FAILED" : rejected > 0 ? "PARTIAL" : "SUCCEEDED";
    const errorCode = pre.runError ?? (status === "FAILED" ? "ALL_ITEMS_REJECTED" : null);
    await addCollectionItems(this.d.db, userId, run.id, links); await addIngestErrors(this.d.db, userId, run.id, errors);
    const done = await finishCollectionRun(this.d.db, userId, run.id, { status, fetched: n.fetched, inserted, duplicates: dup, rejected, errorCode, provenance: accepted > 0 ? o.provenance : "UNAVAILABLE", externalRunId: o.externalRunId ?? null, actualCostUsd: o.actualCostUsd ?? null, ...(o.fetch ? { fetch: o.fetch } : {}) });
    return done ?? run;
  }
  private async block(userId: string, run: CollectionRunRow, code: string, instanceId: string): Promise<CollectionRunRow> {
    const done = await finishCollectionRun(this.d.db, userId, run.id, { status: "BLOCKED", fetched: 0, inserted: 0, duplicates: 0, rejected: 0, errorCode: code, provenance: "UNAVAILABLE" });
    await this.audit(userId, "NEWS_COLLECTION_BLOCKED", instanceId, { code }); return done ?? run;
  }
  private async reflect(userId: string, inst: IntegrationInstanceRow, run: CollectionRunRow, freqMin: number): Promise<void> {
    const ok = run.status === "SUCCEEDED" || run.status === "PARTIAL", total = run.inserted + run.duplicates + run.rejected;
    const quality = run.status === "FAILED" ? "INVALID" : total > 0 && run.rejected / total > 0.5 ? "DEGRADED" : ok ? "OK" : inst.qualityState;
    const ingestion = ok && run.inserted + run.duplicates > 0 ? "RECEIVING" : run.status === "FAILED" ? (inst.ingestionState === "RECEIVING" ? "DELAYED" : inst.ingestionState) : inst.ingestionState;
    void freqMin;
    await updateIntegrationInstance(this.d.db, userId, inst.id, { dims: { ingestionState: ingestion as never, qualityState: quality as never }, errorCode: run.errorCode, ...(run.inserted > 0 ? { dataAt: this.now() } : {}), events: [{ kind: "COLLECTION_" + run.status, dimension: "INGESTION", from: inst.ingestionState, to: ingestion, detail: { inserted: run.inserted, duplicates: run.duplicates, rejected: run.rejected, code: run.errorCode }, actor: this.actor(userId) }] });
  }

  /** Collect now. `actorId` is required (and must be approved) for Apify; feeds take none. Returns the (possibly pre-existing, for a repeated key) run. */
  async collect(userId: string, instanceId: string, o: { idempotencyKey: unknown; actorId?: unknown; trigger?: "MANUAL" | "SCHEDULE" }): Promise<{ run: CollectionRunRow; created: boolean }> {
    if (typeof o.idempotencyKey !== "string" || !KEY.test(o.idempotencyKey)) throw bad("idempotencyKey must be 8-128 characters (letters, digits, _ . : -)");
    const { inst, src } = await this.instance(userId, instanceId);
    if (!collectable(src)) throw new PlatformError("CONFLICT", "this source has no permitted collection method", ["not_collectable"]);
    if (src.collector === "CRAWLEE") throw new PlatformError("CONFLICT", "website sources are crawled from Web intelligence (queued crawl jobs), not collected here", ["use_web_intelligence"]);
    if (inst.disconnectedAt !== null) throw new PlatformError("CONFLICT", "reconnect the connection first", ["disconnected"]);
    if (inst.adminState !== "ENABLED") throw new PlatformError("CONFLICT", "the connection is disabled", ["disabled"]);
    if (inst.configState !== "CONFIGURED") throw new PlatformError("CONFLICT", "complete the configuration first", ["not_configured"]);
    const apify = src.id === "apify"; let actor: ApprovalRow | null = null;
    if (o.trigger === "SCHEDULE" && (apify || src.collector !== "RSS_ATOM")) throw new PlatformError("CONFLICT", "only RSS/Atom feeds are collected on a schedule", ["not_schedulable"]); // NW-02: never a paid actor run
    if (apify) {
      if (typeof o.actorId !== "string" || !isActorId(o.actorId)) throw bad("actorId is required");
      actor = await getApprovedApproval(this.d.db, userId, instanceId, "ACTOR", o.actorId);
    }
    const started = await startCollectionRun(this.d.db, userId, { instanceId, sourceId: src.id, idempotencyKey: o.idempotencyKey, trigger: o.trigger === "SCHEDULE" ? "SCHEDULE" : "MANUAL", actorId: apify ? String(o.actorId) : null, costCapUsd: actor?.maxCostUsd ?? null });
    if (!started) throw new PlatformError("CONFLICT", "could not record the run", ["run_not_recorded"]);
    if (!started.created) return { run: started.run, created: false }; // a retry of the same request: never executes twice
    let run = started.run; await this.audit(userId, "NEWS_COLLECTION_STARTED", instanceId, { sourceId: src.id, apify });
    // licence gate, re-checked at collection time (an approval may have been revoked since enabling)
    if (await this.enableGuard(userId, inst)) return { run: await this.block(userId, run, "LICENCE_APPROVAL_REQUIRED", instanceId), created: true };
    const freq = Number(inst.config["frequency_minutes"] ?? src.defaultFrequencyMinutes), keywords = String(inst.config["keywords"] ?? "").split(",").map((k) => k.trim().toLowerCase()).filter(Boolean).slice(0, 20);
    const runsNow = await listCollectionRuns(this.d.db, userId, instanceId, 5);
    const recent = runsNow.find((r) => r.id !== run.id && (r.status === "SUCCEEDED" || r.status === "PARTIAL" || r.status === "RUNNING") && this.now().getTime() - Date.parse(r.startedAt) < Math.max(freq, src.minFrequencyMinutes) * 60_000);
    if (recent) return { run: await this.block(userId, run, "TOO_SOON", instanceId), created: true };
    // the publisher's own Retry-After (429 / 503) is honoured: nothing is fetched before it has passed
    const lastFetch = runsNow.find((r) => r.id !== run.id && r.status !== "BLOCKED" && r.status !== "RUNNING");
    if (lastFetch?.retryAfterSeconds && lastFetch.finishedAt && this.now().getTime() < Date.parse(lastFetch.finishedAt) + lastFetch.retryAfterSeconds * 1000) return { run: await this.block(userId, run, "RETRY_AFTER", instanceId), created: true };
    if (!apify) {
      const hosts = feedHostsFor(inst.config["source"]) ?? [], url = inst.config["feed_url"];
      if (typeof url !== "string") return { run: await this.block(userId, run, "NOT_CONFIGURED", instanceId), created: true };
      // conditional request: the validators of the last successful collection of THIS address (none after a settings change), so an unchanged feed answers 304
      const validators = (await sourceFacts(this.d.db as never, userId, [instanceId])).get(instanceId)?.validators ?? {};
      const f = await fetchFeed(url, hosts, this.d.feed ?? {}, validators);
      const lic = src.licence.status === "APPROVED_TERMS" ? null : await getApprovedApproval(this.d.db, userId, instanceId, "LICENCE", src.id);
      const fetchFacts = { httpStatus: f.status, responseClass: f.responseClass, etag: f.ok ? f.etag : null, lastModified: f.ok ? f.lastModified : null, retryAfterSeconds: f.ok ? null : f.retryAfterSeconds };
      const tier: SourceTier = src.category === "OFFICIAL_REGULATOR" || src.category === "OFFICIAL_ECONOMIC" ? "A" : "D";
      const host = (() => { try { return new URL(url).hostname; } catch { return "feed"; } })();
      run = f.ok ? await this.ingestBatch(userId, run, f.items, { sourceName: src.id === "rss-generic" ? `feed:${host}` : src.name, tier, allowedHosts: hosts, keywords, maxItems: 200, provenance: "LIVE", declaredDates: declaredDatesOf(lic?.permittedInput), fetch: fetchFacts })
        : await this.ingestBatch(userId, run, [], { sourceName: src.name, tier, allowedHosts: hosts, keywords, maxItems: 1, provenance: "LIVE", fetch: fetchFacts }, { runError: f.reason.replace(/[^A-Z0-9_]/g, "_").slice(0, 50) });
      await this.audit(userId, "NEWS_COLLECTION_FINISHED", instanceId, { status: run.status, inserted: run.inserted, code: run.errorCode }); await this.reflect(userId, inst, run, freq);
      return { run, created: true };
    }
    return { run: await this.startActorRun(userId, inst, run, actor, freq, keywords), created: true };
  }

  private async token(userId: string, inst: IntegrationInstanceRow): Promise<string | null> {
    const env = await getActiveIntegrationEnvelope(this.d.db, userId, inst.id); if (!env || !this.d.cipher.configured) return null;
    try { return this.d.cipher.open(env.envelope, secretAad({ userId, instanceId: inst.id, version: env.version, providerId: inst.providerId }))["api_token"] ?? null; } catch { return null; }
  }
  private async startActorRun(userId: string, inst: IntegrationInstanceRow, run: CollectionRunRow, actor: ApprovalRow | null, freq: number, keywords: string[]): Promise<CollectionRunRow> {
    if (!actor || actor.maxCostUsd === null || actor.maxItems === null || actor.timeoutSecs === null) return this.block(userId, run, "ACTOR_NOT_APPROVED", inst.id);
    const u = await newsUsage(this.d.db, userId), budget = Math.min(Number(inst.config["monthly_budget_usd"] ?? 0), this.platformMonthlyUsd()), dailyLimit = Number(inst.config["daily_run_limit"] ?? 0);
    // `u` already counts THIS run's own reserved cap (it was recorded first), so it is subtracted once before comparing
    if (u.runsToday > dailyLimit) return this.block(userId, run, "DAILY_RUN_LIMIT", inst.id);
    if (u.monthCommittedUsd > budget + 1e-9) return this.block(userId, run, "BUDGET_EXCEEDED", inst.id);
    if (actor.maxCostUsd > this.platformRunCapUsd()) return this.block(userId, run, "PLATFORM_RUN_CAP", inst.id);
    const token = await this.token(userId, inst); if (!token) return this.block(userId, run, "NO_CREDENTIAL", inst.id);
    // PLATFORM-WIDE ceiling: reserve this run's hard cap atomically (one global lock) BEFORE anything is started. A repeat of the same run is ALREADY (idempotent).
    const rsv = await reservePlatformBudget(this.d.db, userId, { runId: run.id, capUsd: actor.maxCostUsd, ceilingUsd: this.platformMonthlyUsd() });
    if (rsv === "EXCEEDED" || rsv === "DENIED") { await this.audit(userId, "NEWS_BUDGET_REJECTED", inst.id, { runId: run.id, capUsd: actor.maxCostUsd, result: rsv }); return this.block(userId, run, rsv === "EXCEEDED" ? "PLATFORM_BUDGET_EXCEEDED" : "BUDGET_DENIED", inst.id); }
    await this.audit(userId, "NEWS_BUDGET_RESERVED", inst.id, { runId: run.id, capUsd: actor.maxCostUsd, result: rsv });
    const client = createApifyClient({ token, ...(this.d.apifyFetch ? { fetch: this.d.apifyFetch } : {}), ...(this.d.sleep ? { sleep: this.d.sleep } : {}) });
    await this.audit(userId, "NEWS_ACTOR_RUN_START", inst.id, { actorId: actor.subject, capUsd: actor.maxCostUsd });
    const started = await client.startRun(actor.subject, actor.permittedInput, { timeoutSecs: actor.timeoutSecs, memoryMbytes: 1024, maxItems: actor.maxItems, maxTotalChargeUsd: actor.maxCostUsd });
    if (!started.ok) { const neverStarted = ["AUTH_FAILED", "PERMISSION_DENIED", "NOT_SUPPORTED", "RATE_LIMITED"].includes(started.code); if (neverStarted) await this.settleBudget(userId, inst.id, run.id, null, true); else await this.audit(userId, "NEWS_BUDGET_UNCERTAIN", inst.id, { runId: run.id, code: started.code }); const done = await finishCollectionRun(this.d.db, userId, run.id, { status: "FAILED", fetched: 0, inserted: 0, duplicates: 0, rejected: 0, errorCode: started.code, provenance: "UNAVAILABLE" }); await this.reflect(userId, inst, done ?? run, freq); return done ?? run; }
    // the external run id is recorded immediately (the run row is RUNNING until finalised); the wait below is bounded
    await attachExternalRun(this.d.db, userId, run.id, started.value.id);
    const sleep = this.d.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))), deadline = this.now().getTime() + (this.d.runWaitMs ?? 20_000);
    let cur: ApifyRun = started.value;
    // bounded by BOTH the wait budget and a poll count: a frozen clock or a provider that never finishes can never keep a request open forever
    for (let polls = 0; !TERMINAL.includes(cur.status) && polls < 12 && this.now().getTime() < deadline; polls++) { await sleep(2000); const r = await client.run(cur.id); if (!r.ok) break; cur = r.value; }
    if (!TERMINAL.includes(cur.status)) return { ...run, externalRunId: cur.id }; // still running: `refresh` finishes it later; the run row stays RUNNING (never reported as done)
    return this.finalizeActor(userId, inst, run, actor, cur, freq, keywords, client);
  }
  /** Reconciles a run's reservation and audits it. A timeout/network error on the start call is UNCERTAIN (the provider may have started a run), so only provable non-starts are released. */
  private async settleBudget(userId: string, instanceId: string, runId: string, actual: number | null, release: boolean): Promise<void> {
    const r = await settlePlatformBudget(this.d.db, userId, { runId, actualUsd: actual, release });
    await this.audit(userId, release ? "NEWS_BUDGET_RELEASED" : "NEWS_BUDGET_SETTLED", instanceId, { runId, actualUsd: actual, result: r });
  }
  /** Polls a still-RUNNING actor run once and, if it has finished, ingests its dataset and completes the run. Safe to repeat: a finished run is returned unchanged. */
  async refresh(userId: string, instanceId: string, runId: string): Promise<CollectionRunRow> {
    const { inst, src } = await this.instance(userId, instanceId); if (src.id !== "apify") throw new PlatformError("CONFLICT", "only actor runs can be refreshed", ["not_applicable"]);
    const run = await getCollectionRun(this.d.db, userId, runId); if (!run || run.instanceId !== instanceId) throw new PlatformError("NOT_FOUND", "not found");
    if (run.status !== "RUNNING") return run;
    if (!run.externalRunId || !run.actorId) throw new PlatformError("CONFLICT", "the run has not been started with the provider", ["not_started"]);
    const actor = await getApprovedApproval(this.d.db, userId, instanceId, "ACTOR", run.actorId);
    const token = await this.token(userId, inst); if (!token || !actor) throw new PlatformError("CONFLICT", "the credential or approval is no longer available", ["no_credential_or_approval"]);
    const client = createApifyClient({ token, ...(this.d.apifyFetch ? { fetch: this.d.apifyFetch } : {}), ...(this.d.sleep ? { sleep: this.d.sleep } : {}) });
    const r = await client.run(run.externalRunId); if (!r.ok) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "the provider could not be reached", [r.code.toLowerCase()]);
    if (!TERMINAL.includes(r.value.status)) return run;
    const freq = Number(inst.config["frequency_minutes"] ?? src.defaultFrequencyMinutes), keywords = String(inst.config["keywords"] ?? "").split(",").map((k) => k.trim().toLowerCase()).filter(Boolean).slice(0, 20);
    return this.finalizeActor(userId, inst, run, actor, r.value, freq, keywords, client);
  }
  private async finalizeActor(userId: string, inst: IntegrationInstanceRow, run: CollectionRunRow, actor: ApprovalRow, ar: ApifyRun, freq: number, keywords: string[], client: ReturnType<typeof createApifyClient>): Promise<CollectionRunRow> {
    const actual = money(ar.usageTotalUsd);
    await this.settleBudget(userId, inst.id, run.id, actual, false); // reconcile the reservation with what the provider reported (null stays reserved at the cap)
    if (ar.status !== "SUCCEEDED" || !ar.defaultDatasetId) {
      const done = await finishCollectionRun(this.d.db, userId, run.id, { status: "FAILED", fetched: 0, inserted: 0, duplicates: 0, rejected: 0, errorCode: ar.status === "SUCCEEDED" ? "NO_DATASET" : "ACTOR_" + ar.status.replace(/-/g, "_"), provenance: "UNAVAILABLE", externalRunId: ar.id, actualCostUsd: actual });
      await this.audit(userId, "NEWS_ACTOR_RUN_FINISHED", inst.id, { status: ar.status, usageUsd: actual }); await this.reflect(userId, inst, done ?? run, freq); return done ?? run;
    }
    const cands: RawCandidate[] = [], map = actor.outputMap; let offset = 0, page = 0;
    while (cands.length < (actor.maxItems ?? 0) && page++ < 20) { // bounded pagination
      const p = await client.items(ar.defaultDatasetId, { offset, limit: Math.min(100, (actor.maxItems ?? 0) - cands.length) });
      if (!p.ok) { const done = await finishCollectionRun(this.d.db, userId, run.id, { status: "FAILED", fetched: cands.length, inserted: 0, duplicates: 0, rejected: 0, errorCode: p.code, provenance: "UNAVAILABLE", externalRunId: ar.id, actualCostUsd: actual }); await this.reflect(userId, inst, done ?? run, freq); return done ?? run; }
      for (const it of p.value.items) cands.push({ title: it[map["title"] as string], url: it[map["url"] as string], publishedAt: it[map["publishedAt"] as string], summary: map["summary"] ? it[map["summary"]] : undefined });
      offset += p.value.items.length; if (p.value.items.length === 0 || (p.value.total !== null && offset >= p.value.total)) break;
    }
    const done = await this.ingestBatch(userId, run, cands, { sourceName: `apify:${actor.subject}`, tier: "D", allowedHosts: [], keywords, maxItems: actor.maxItems ?? 100, provenance: "LIVE", externalRunId: ar.id, actualCostUsd: actual });
    await this.audit(userId, "NEWS_ACTOR_RUN_FINISHED", inst.id, { status: ar.status, usageUsd: actual, inserted: done.inserted }); await this.reflect(userId, inst, done, freq); return done;
  }
}
void ({} as unknown as RejectReason);
