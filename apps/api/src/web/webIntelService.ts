import { webFetchEligibility, WEB_FETCH_REFUSAL_TEXT } from "./fetchEligibility.js";
import { hostOf, isOfficialHost } from "@twins/agents";
import { evidenceView, type EvidenceView } from "../news/sourceService.js";
import { sql } from "drizzle-orm";
import { PlatformError } from "@twins/types";
import {
  approvedRuleVersion, cancelCrawlJob, crawlJobRuns, createCrawlJob, decideRuleVersion, getCrawlJob, getIntegrationInstance, getRuleVersion, getRuleVersionForAdmin, getSourceState, getWebGovernancePolicy, decideRuleVersionAsAdmin, listApprovals, listTermsEvidence, listCrawlJobs, listDraftRuleVersionsForAdmin, listIntegrationEvents, listIntegrationInstances, listWebGovernanceHistory, setWebGovernancePolicy, webReviewSites,
  listObservations, listRuleVersions, markCrawlJobEnqueued, proposeRuleVersion, resumeSource, retryCrawlJobNow, webQueueSummary, webSourceHealth, type AdminRuleVersionRow, type CrawlJobRow, type IntegrationInstanceRow, type ReviewSiteRow, type RuleVersionRow,
} from "@twins/database";
import { baselineFrom, crawl, DEFAULT_RULES, EXTRACTOR_VERSION, LIMITS, loadPlaywright, parseAllowlist, rulesSha256, siteMatches, strictEgress, termsMatch, termsSnapshot, validateRules, webSiteIdentity, type BrowserOptions, type CrawlResult, type EgressPolicy, type RuleIssue, type WebRules } from "@twins/webintel";

/**
 * Web Intelligence service (API side). Administrators only (the routes apply `requireIntelligenceOperator`, D25); identity is always the verified session. It validates and QUEUES: crawling runs in the worker. The only
 * network call made in the API process is the bounded PREVIEW of one source (a few pages, under the same egress policy, robots.txt and limits as a crawl), which writes nothing to the evidence ledger.
 */
type Db = Parameters<typeof getIntegrationInstance>[0] & { execute: (q: unknown) => Promise<unknown> };
export interface WebQueue { add(name: string, data: unknown, opts: Record<string, unknown>): Promise<unknown>; getJobCounts?: (...types: string[]) => Promise<Record<string, number>> }
export interface WebIntelDeps { db: Db; queue: WebQueue | null; now?: () => Date; egressFor?: (domains: readonly string[]) => EgressPolicy; browser?: BrowserOptions; previewIntervalMs?: number }
const KEY = /^[A-Za-z0-9_.:-]{8,128}$/;
const bad = (m: string, d?: string[]): PlatformError => new PlatformError("VALIDATION", m, d);
const conflict = (m: string, code: string): PlatformError => new PlatformError("CONFLICT", m, [code]);
/** The website-terms state of one source, as the hub shows it (the latest terms request of this connection; the deciding administrator only as "you" or a short reference). */
export interface WebTermsView {
  status: "NONE" | "PENDING" | "APPROVED" | "REJECTED" | "REVOKED"; approvalId: string | null; requestedAt: string | null; decidedAt: string | null; decidedBySelf: boolean; decidedByRef: string | null; note: string | null;
  termsUrl: string | null; requestedFor: { startUrl: string; allowedDomains: string[] } | null; current: { startUrl: string; allowedDomains: string[] } | null; matchesCurrent: boolean; approved: boolean;
  /** 0080: a revocation is kept apart from the approval it withdrew */ revokedAt: string | null; revokedBySelf: boolean; revokedByRef: string | null; revocationReason: string | null;
  /** 0080: the owner's policy requires a second administrator to approve (the requester cannot) */ secondAdminRequired: boolean;
  /** 0081: where the recorded decider comes from; the reviewed terms evidence (summary) of this approval; whether TWINS may contact the website now (and why not) */
  decidedBySource: "RECORDED" | "AUDIT_TRAIL" | "NOT_RECORDED" | null; evidence: EvidenceView | null; fetchAllowed: boolean; fetchRefusal: string | null;
}
const TEST_EVENTS = new Set(["TEST_PASSED", "TEST_FAILED"]);
/** 0080: a version's recorded website, in the shape `siteMatches` reads. */
const siteOf = (v: RuleVersionRow): { startUrl: string | null; allowedDomains: string[] | null } => ({ startUrl: v.siteStartUrl, allowedDomains: v.siteAllowedDomains });
/**
 * Website governance (0080): the approved rule version of a website connection, ONLY while it was written for the website the connection points at now AND still validates against its current allowlist.
 * Used by the enable gate, Crawl now, replay and the source view; the worker makes the same check itself before every crawl.
 */
export async function usableRuleVersion(db: Db, userId: string, instanceId: string, egressFor: (domains: readonly string[]) => EgressPolicy = (d) => strictEgress(d)): Promise<RuleVersionRow | null> {
  const inst = await getIntegrationInstance(db, userId, instanceId); if (!inst || inst.providerId !== "web-crawler") return null;
  const v = await approvedRuleVersion(db, userId, instanceId), domains = parseAllowlist(inst.config["allowed_domains"]); if (!v || !domains) return null;
  if (!siteMatches(siteOf(v), inst.config)) return null;
  const e = egressFor(domains); return validateRules(v.rules, (u) => e.check(u), { browserAllowed: domains.every((x) => !x.startsWith("*.")) }).ok ? v : null;
}
/** Phase 3.1: the written review an administrator must give to lift a hold. */
export const MIN_REVIEW_NOTE = 10;
const note = (v: unknown): string | null => { if (v === undefined || v === null || v === "") return null; if (typeof v !== "string" || v.length > 500 || /[\u0000-\u001f]/.test(v)) throw bad("the note must be plain text of at most 500 characters"); return v; };
const short = (s: string | undefined, n: number): string | null => (s === undefined ? null : s.length > n ? `${s.slice(0, n)}…` : s);

export class WebIntelService {
  private readonly now: () => Date; private readonly previewAt = new Map<string, number>(); private previewing = new Set<string>();
  constructor(private readonly d: WebIntelDeps) { this.now = d.now ?? (() => new Date()); }
  private egress(domains: readonly string[]): EgressPolicy { return (this.d.egressFor ?? ((x) => strictEgress(x)))(domains); }
  private async audit(userId: string, event: string, entityId: string, meta: Record<string, string | number | boolean | null>): Promise<void> {
    await this.d.db.execute(sql`insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) values (gen_random_uuid(), ${event}, 'integration_instance', ${entityId}::uuid, 'user', ${userId}, ${JSON.stringify(meta)}::jsonb)`);
  }
  private async source(userId: string, id: string): Promise<{ inst: IntegrationInstanceRow; domains: string[] }> {
    const inst = await getIntegrationInstance(this.d.db, userId, id); if (!inst || inst.providerId !== "web-crawler") throw new PlatformError("NOT_FOUND", "not found");
    const domains = parseAllowlist(inst.config["allowed_domains"]); if (!domains) throw conflict("the connection's allowed domains are not valid: correct them in the connection settings", "bad_allowlist");
    return { inst, domains };
  }
  /** Phase 2.1 (0081): every fetch of the website (preview, baseline) is preceded by the eligibility check; a refusal is audited (nothing was contacted) and returned as a conflict. */
  private async fetchGate(userId: string, inst: IntegrationInstanceRow, purpose: "preview" | "propose"): Promise<{ approvalId: string; termsSha256: string }> {
    const e = await webFetchEligibility(this.d.db, userId, inst);
    if (!e.ok) { await this.audit(userId, "WEB_FETCH_REFUSED", inst.id, { purpose, reason: e.reason }); throw conflict(WEB_FETCH_REFUSAL_TEXT[e.reason], e.reason.toLowerCase()); }
    return { approvalId: e.approvalId, termsSha256: e.termsSha256 };
  }
  private check(rules: unknown, domains: string[]): { ok: true; rules: WebRules } | { ok: false; issues: RuleIssue[] } { const e = this.egress(domains); return validateRules(rules, (u) => e.check(u), { browserAllowed: domains.every((x) => !x.startsWith("*.")) }); }
  private async enqueue(userId: string, job: CrawlJobRow): Promise<boolean> {
    if (!this.d.queue) return false; // the row is durable: the worker's loop queues it (within its interval) when the API has no queue connection
    try { await this.d.queue.add("web_crawl_queue", { jobType: "web_crawl", jobId: job.id, ownerId: userId }, { jobId: `web-${job.id}-${job.attemptCount}-${Math.floor(this.now().getTime() / 120_000)}`, attempts: 1, removeOnComplete: 1000, removeOnFail: 1000 }); await markCrawlJobEnqueued(this.d.db, userId, job.id); return true; } catch { return false; }
  }
  private view(inst: IntegrationInstanceRow) { return { id: inst.id, name: inst.name, adminState: inst.adminState, configState: inst.configState, ingestionState: inst.ingestionState, qualityState: inst.qualityState, connectivityState: inst.connectivityState, disconnected: inst.disconnectedAt !== null, lastErrorCode: inst.lastErrorCode, startUrl: typeof inst.config["start_url"] === "string" ? inst.config["start_url"] : null, allowedDomains: parseAllowlist(inst.config["allowed_domains"]) ?? [], frequencyMinutes: Number(inst.config["frequency_minutes"] ?? 60), keywords: typeof inst.config["keywords"] === "string" ? inst.config["keywords"] : null,
    // Phase 3: how its evidence will be weighted by the agents (packages/agents/src/ledgerNews.ts): an issuer / regulator / exchange domain is OFFICIAL, anything else is UNVERIFIED unless another source corroborates it
    evidenceClass: isOfficialHost(typeof inst.config["start_url"] === "string" ? hostOf(inst.config["start_url"]) : null) ? "OFFICIAL" : "UNVERIFIED" }; }
  /** The website-terms state: the open request (waiting or approved) when there is one, else the most recent decision. Approved counts only while it names the website the connection points at now. */
  private async terms(userId: string, inst: IntegrationInstanceRow): Promise<WebTermsView> {
    const all = (await listApprovals(this.d.db, userId, inst.id)).filter((a) => a.kind === "LICENCE" && a.subject === "web-crawl");
    const a = all.find((x) => x.status === "PENDING" || x.status === "APPROVED") ?? all[0] ?? null, snap = a ? termsSnapshot(a.permittedInput) : null, cur = webSiteIdentity(inst.config);
    const matches = !!a && termsMatch(a.permittedInput, inst.config);
    return { status: a?.status ?? "NONE", approvalId: a?.id ?? null, requestedAt: a?.requestedAt ?? null, decidedAt: a?.decidedAt ?? null, decidedBySelf: !!a && a.decidedBy !== null && a.decidedBy === userId, decidedByRef: a?.decidedBy ? a.decidedBy.slice(0, 8) : null, note: a?.note ?? null,
      termsUrl: snap?.termsUrl ?? null, requestedFor: snap ? { startUrl: snap.startUrl, allowedDomains: snap.allowedDomains } : null, current: cur, matchesCurrent: matches, approved: a?.status === "APPROVED" && matches,
      revokedAt: a?.revokedAt ?? null, revokedBySelf: !!a && a.revokedBy !== null && a.revokedBy === userId, revokedByRef: a?.revokedBy ? a.revokedBy.slice(0, 8) : null, revocationReason: a?.revocationReason ?? null,
      secondAdminRequired: (await getWebGovernancePolicy(this.d.db, userId)).policy.requireSecondAdmin,
      decidedBySource: a?.decidedBySource ?? null, evidence: a ? ((await listTermsEvidence(this.d.db, userId, [a.id])).map((e) => evidenceView(e, userId))[0] ?? null) : null,
      ...(await webFetchEligibility(this.d.db, userId, inst).then((e) => ({ fetchAllowed: e.ok, fetchRefusal: e.ok ? null : e.reason }))) };
  }
  /** The last connection test, with the web adapter's fixed check code when it recorded one (which check failed: settings, robots.txt, the site's answer, the address policy). */
  private async lastTest(userId: string, inst: IntegrationInstanceRow): Promise<{ at: string | null; ok: boolean | null; errorCode: string | null; check: string | null; httpStatus: string | null }> {
    const ev = inst.lastTestAt ? (await listIntegrationEvents(this.d.db, userId, inst.id, 30)).find((e) => TEST_EVENTS.has(e.kind)) ?? null : null;
    const str = (v: unknown): string | null => (typeof v === "string" && /^[A-Z0-9_]{1,40}$/.test(v) ? v : null);
    return { at: inst.lastTestAt, ok: inst.lastTestOk, errorCode: inst.lastErrorCode, check: str(ev?.detail["ev_webCheck"]), httpStatus: str(ev?.detail["ev_webHttpStatus"]) };
  }
  /** A version as the hub shows it; with the connection's settings it also says whether the version was written for the website the connection points at now (`stale` when not). */
  private versionView(v: RuleVersionRow, viewerId?: string, config?: Record<string, unknown>) {
    return { id: v.id, version: v.version, status: v.status, rules: v.rules, rulesSha256: v.rulesSha256, baseline: v.baseline, note: v.note, basedOnVersion: v.basedOnVersion, createdAt: v.createdAt, decidedAt: v.decidedAt, decisionNote: v.decisionNote, supersededAt: v.supersededAt,
      decidedBySelf: v.decidedBy !== null && v.decidedBy === v.createdBy, decidedByRef: v.decidedBy ? v.decidedBy.slice(0, 8) : null, createdBySelf: viewerId !== undefined && v.createdBy === viewerId, siteStartUrl: v.siteStartUrl, siteAllowedDomains: v.siteAllowedDomains ?? [],
      stale: config !== undefined && (v.status === "DRAFT" || v.status === "APPROVED") && !siteMatches(siteOf(v), config), invalidatedAt: v.invalidatedAt, invalidatedByRef: v.invalidatedBy ? v.invalidatedBy.slice(0, 8) : null, invalidatedBySelf: viewerId !== undefined && v.invalidatedBy === viewerId, invalidationReason: v.invalidationReason };
  }

  async engine(): Promise<{ extractorVersion: string; httpAvailable: true; browserAvailable: boolean; limits: typeof LIMITS }> { return { extractorVersion: EXTRACTOR_VERSION, httpAvailable: true, browserAvailable: (await loadPlaywright()) !== null, limits: LIMITS }; }

  async list(userId: string) {
    const all = (await listIntegrationInstances(this.d.db, userId)).filter((i) => i.providerId === "web-crawler");
    const sources = [];
    for (const inst of all) {
      const versions = await listRuleVersions(this.d.db, userId, inst.id), state = await getSourceState(this.d.db, userId, inst.id), jobs = await listCrawlJobs(this.d.db, userId, { instanceId: inst.id, limit: 1 });
      const approved = await usableRuleVersion(this.d.db, userId, inst.id, (d) => this.egress(d)), draft = versions.find((v) => v.status === "DRAFT") ?? null, terms = await this.terms(userId, inst);
      sources.push({ ...this.view(inst), lastTest: await this.lastTest(userId, inst), licenceApproved: terms.approved, terms, approvedVersion: approved ? { id: approved.id, version: approved.version, mode: String((approved.rules["discovery"] as Record<string, unknown>)?.["mode"] ?? ""), fetchMode: String((approved.rules["fetch"] as Record<string, unknown>)?.["mode"] ?? "") } : null, draftVersion: draft ? { id: draft.id, version: draft.version } : null, hold: state?.hold ?? "NONE", nextDueAt: state?.nextDueAt ?? null, lastSuccessAt: state?.lastSuccessAt ?? null, lastJob: jobs[0] ?? null });
    }
    return { sources, queue: await this.queue(userId), engine: await this.engine() };
  }
  async queue(userId: string) {
    const db = await webQueueSummary(this.d.db, userId); let redis: Record<string, number> | null = null;
    if (this.d.queue?.getJobCounts) { try { redis = await this.d.queue.getJobCounts("waiting", "active", "delayed", "failed", "completed"); } catch { redis = null; } }
    return { ...db, redis, note: "Database counts are this administrator's own jobs (the queue of record). Redis counts are the shared transport queue (all owners, ids only), shown when the API can reach it." };
  }
  async detail(userId: string, id: string) {
    const { inst } = await this.source(userId, id);
    const terms = await this.terms(userId, inst);
    const second = (await getWebGovernancePolicy(this.d.db, userId)).policy.requireSecondAdmin;
    return { source: { ...this.view(inst), lastTest: await this.lastTest(userId, inst) }, licenceApproved: terms.approved, terms, secondAdminRequired: second, usableVersionId: (await usableRuleVersion(this.d.db, userId, inst.id, (d) => this.egress(d)))?.id ?? null, versions: (await listRuleVersions(this.d.db, userId, inst.id)).map((v) => this.versionView(v, userId, inst.config)), state: await getSourceState(this.d.db, userId, inst.id), jobs: await listCrawlJobs(this.d.db, userId, { instanceId: inst.id, limit: 30 }), health: await webSourceHealth(this.d.db, userId, inst.id), defaults: inst.config["start_url"] ? DEFAULT_RULES(String(inst.config["start_url"])) : null };
  }

  /** A bounded preview of the CURRENT site under the given (or a stored) rule set: up to 3 articles, 10 pages, 45 seconds. Nothing is stored except an audit row. One at a time per administrator; at most every few seconds per source. */
  async preview(userId: string, id: string, o: { rules?: unknown; versionId?: unknown }): Promise<{ issues: RuleIssue[]; result: ReturnType<WebIntelService["previewView"]> | null }> {
    const { inst, domains } = await this.source(userId, id);
    let raw: unknown = o.rules;
    if (o.versionId !== undefined) { if (typeof o.versionId !== "string") throw bad("versionId must be an id"); const v = await getRuleVersion(this.d.db, userId, o.versionId); if (!v || v.instanceId !== inst.id) throw new PlatformError("NOT_FOUND", "not found"); raw = v.rules; }
    if (raw === undefined) throw bad("give rules or a versionId");
    const v = this.check(raw, domains); if (!v.ok) return { issues: v.issues, result: null };
    const gate = await this.fetchGate(userId, inst, "preview");
    const res = await this.runPreview(userId, inst.id, v.rules, domains);
    await this.audit(userId, "WEB_RULES_PREVIEWED", inst.id, { stop: res.stop?.code ?? null, pages: res.stats.pagesFetched, items: res.items.length, approvalId: gate.approvalId, termsSha256: gate.termsSha256, startUrl: String(inst.config["start_url"] ?? "").slice(0, 300) });
    return { issues: [], result: this.previewView(res) };
  }
  private async runPreview(userId: string, instanceId: string, rules: WebRules, domains: string[]): Promise<CrawlResult> {
    const k = `${userId}:${instanceId}`, last = this.previewAt.get(k) ?? 0, gap = this.d.previewIntervalMs ?? 5_000;
    if (this.previewing.has(userId)) throw new PlatformError("RATE_LIMITED", "a preview is already running");
    if (Date.now() - last < gap) throw new PlatformError("RATE_LIMITED", "wait a few seconds between previews of the same source");
    this.previewing.add(userId); this.previewAt.set(k, Date.now());
    try { return await crawl({ rules, egress: this.egress(domains), known: new Map(), now: this.now, preview: { maxArticles: 3 }, limits: { maxPages: 10, jobTimeoutMs: 45_000, maxTotalBytes: 10_000_000 }, ...(this.d.browser ? { browser: this.d.browser } : {}) }); }
    finally { this.previewing.delete(userId); }
  }
  private previewView(r: CrawlResult) {
    return {
      stop: r.stop, feedHint: r.feedHint, robots: r.robots.map((x) => ({ origin: x.origin, status: x.status, reason: x.reason, crawlDelaySecs: x.crawlDelaySecs })), stats: r.stats, baseline: baselineFrom(r),
      pages: r.pages.slice(0, 30).map((p) => ({ url: p.url, kind: p.kind, status: p.status, reason: p.reason, httpStatus: p.httpStatus, linksFound: p.linksFound ?? null, itemsFound: p.itemsFound ?? null })),
      items: r.items.slice(0, 10).map((i) => ({ url: i.url, missing: i.extraction.missing, publishedAt: i.extraction.publishedAt, publishedProblem: i.extraction.publishedProblem,
        fields: Object.fromEntries(Object.entries(i.extraction.fields).filter(([k]) => k !== "metadata").map(([k, f]) => [k, { value: short((f as { value: string }).value, k === "body" ? 300 : 200), from: (f as { from: number }).from }])),
        metadata: Object.fromEntries(Object.entries(i.extraction.fields.metadata).map(([k, f]) => [k, short(f.value, 120)])), found: i.extraction.structure.found })),
    };
  }

  /** Proposes a new DRAFT version. The rules are validated; a preview of the current site is taken and stored as the version's BASELINE (what the rules matched), which the structure-change detector compares against. */
  async propose(userId: string, id: string, o: { rules: unknown; note: unknown; basedOnVersion: unknown }) {
    const { inst, domains } = await this.source(userId, id);
    const v = this.check(o.rules, domains); if (!v.ok) throw new PlatformError("VALIDATION", "the rules are not valid", v.issues.slice(0, 20).map((i) => `${i.path}: ${i.code}`));
    const based = o.basedOnVersion === undefined || o.basedOnVersion === null ? null : Number(o.basedOnVersion); if (based !== null && (!Number.isInteger(based) || based < 1)) throw bad("basedOnVersion must be a version number");
    const gate = await this.fetchGate(userId, inst, "propose"); // the baseline is a preview of the site: proposed rules are written after the terms are approved
    let baseline: Record<string, unknown> | null = null, previewStop: string | null = null;
    try { const r = await this.runPreview(userId, inst.id, v.rules, domains); previewStop = r.stop?.code ?? null; if (!r.stop) baseline = baselineFrom(r) as unknown as Record<string, unknown>; } catch (e) { if (e instanceof PlatformError && e.code === "RATE_LIMITED") throw e; previewStop = "PREVIEW_FAILED"; }
    const site = webSiteIdentity(inst.config); if (!site) throw conflict("the connection's start page (https) and allowed domains must be valid first", "bad_settings");
    const r = await proposeRuleVersion(this.d.db, userId, { instanceId: inst.id, rules: v.rules as unknown as Record<string, unknown>, rulesSha256: rulesSha256(v.rules), baseline, note: note(o.note), basedOnVersion: based, site });
    if (!r.ok) throw conflict("a draft version is already waiting for a decision: approve or reject it first", "draft_exists");
    await this.audit(userId, "WEB_RULES_PROPOSED", inst.id, { version: r.version.version, rulesSha256: r.version.rulesSha256, baseline: baseline !== null, previewStop, approvalId: gate.approvalId, termsSha256: gate.termsSha256 });
    return { version: this.versionView(r.version, userId, inst.config), baselineCaptured: baseline !== null, previewStop };
  }
  /** An administrator's decision on the open draft (the database refuses anyone who is not an active administrator). Approving supersedes the previous approved version; nothing else ever does. */
  async decide(userId: string, id: string, versionId: string, decision: unknown, n: unknown) {
    if (decision !== "APPROVED" && decision !== "REJECTED") throw bad("decision must be APPROVED or REJECTED");
    const { inst } = await this.source(userId, id);
    const cur = await getRuleVersion(this.d.db, userId, versionId); if (!cur || cur.instanceId !== inst.id || cur.status !== "DRAFT") throw new PlatformError("NOT_FOUND", "not found");
    if (decision === "APPROVED") {
      if (!siteMatches(siteOf(cur), inst.config)) throw conflict("these rules were written for a website the connection no longer points at: reject them and propose rules for the current website", "stale_rules");
      if ((await getWebGovernancePolicy(this.d.db, userId)).policy.requireSecondAdmin && cur.createdBy === userId) throw conflict("a second administrator must approve these rules (website governance policy): another administrator decides them in News Source Approvals", "second_admin_required");
    }
    let r: RuleVersionRow | null; try { r = await decideRuleVersion(this.d.db, userId, { instanceId: inst.id, versionId, decision, note: note(n) }); } catch { throw new PlatformError("NOT_FOUND", "not found"); }
    if (!r) throw new PlatformError("NOT_FOUND", "not found");
    await this.audit(userId, decision === "APPROVED" ? "WEB_RULES_APPROVED" : "WEB_RULES_REJECTED", inst.id, { version: r.version, rulesSha256: r.rulesSha256, siteStartUrl: r.siteStartUrl });
    return { version: this.versionView(r, userId, inst.config) };
  }
  // ---------- 0080: a second administrator's queue of extraction rules, and the owner's governance policy ----------
  private adminRuleView(v: AdminRuleVersionRow, sites: Map<string, ReviewSiteRow>, second: boolean, adminId: string) {
    const s = sites.get(v.instanceId) ?? null, cfg = s ? { start_url: s.startUrl ?? undefined, allowed_domains: s.allowedDomains ?? undefined } : null, cur = cfg ? webSiteIdentity(cfg) : null;
    const stale = !cfg || !siteMatches(siteOf(v), cfg), blockedReason = !s ? "CONNECTION_GONE" : stale ? "OUTDATED" : second && v.ownProposal ? "SECOND_ADMIN_REQUIRED" : null;
    return { ...this.versionView(v, adminId, cfg ?? undefined), ownerRef: v.ownerRef, ownProposal: v.ownProposal, ownConnection: v.ownConnection, connection: s ? { id: s.instanceId, name: s.name, startUrl: cur?.startUrl ?? s.startUrl ?? "", allowedDomains: cur?.allowedDomains ?? [], adminState: s.adminState } : null, stale, approvable: blockedReason === null, blockedReason };
  }
  /** ADMIN: every administrator's draft rule versions, with the website each was written for, its connection's current website, and whether this administrator may approve it. */
  async adminRules(adminId: string) {
    const drafts = await listDraftRuleVersionsForAdmin(this.d.db, adminId), sites = new Map((await webReviewSites(this.d.db, adminId)).map((x) => [x.instanceId, x])), second = (await getWebGovernancePolicy(this.d.db, adminId)).policy.requireSecondAdmin;
    return { versions: drafts.map((v) => this.adminRuleView(v, sites, second, adminId)), requireSecondAdmin: second };
  }
  /** ADMIN: a decision on another administrator's draft. Refused when it was written for another website, no longer validates, or (policy) this administrator proposed it. */
  async adminDecideRules(adminId: string, versionId: string, decision: unknown, n: unknown) {
    if (decision !== "APPROVED" && decision !== "REJECTED") throw bad("decision must be APPROVED or REJECTED");
    const v = await getRuleVersionForAdmin(this.d.db, adminId, versionId).catch(() => null); if (!v || v.status !== "DRAFT") throw new PlatformError("NOT_FOUND", "not found");
    if (decision === "APPROVED") {
      const s = (await webReviewSites(this.d.db, adminId)).find((x) => x.instanceId === v.instanceId); if (!s) throw conflict("the website connection of these rules no longer exists", "connection_gone");
      const cfg = { start_url: s.startUrl ?? undefined, allowed_domains: s.allowedDomains ?? undefined }; if (!siteMatches(siteOf(v), cfg)) throw conflict("these rules were written for a website the connection no longer points at: reject them", "stale_rules");
      const domains = parseAllowlist(s.allowedDomains); if (!domains || !this.check(v.rules, domains).ok) throw conflict("these rules do not validate against the connection's current allowed domains: reject them", "rules_invalid");
      if ((await getWebGovernancePolicy(this.d.db, adminId)).policy.requireSecondAdmin && v.ownProposal) throw conflict("a second administrator must approve these rules (website governance policy)", "second_admin_required");
    }
    let r: RuleVersionRow | null; try { r = await decideRuleVersionAsAdmin(this.d.db, adminId, { versionId, decision, note: note(n) }); } catch { throw new PlatformError("NOT_FOUND", "not found"); }
    if (!r) throw new PlatformError("NOT_FOUND", "not found");
    await this.audit(adminId, decision === "APPROVED" ? "WEB_RULES_APPROVED" : "WEB_RULES_REJECTED", r.instanceId, { version: r.version, rulesSha256: r.rulesSha256, siteStartUrl: r.siteStartUrl, ownProposal: v.ownProposal, ownerRef: v.ownerRef });
    return { version: this.versionView(r, adminId) };
  }
  /** ADMIN: the governance policy, whether this administrator is the platform owner (the only one who may change it), and every version so far. */
  async governance(userId: string) {
    const g = await getWebGovernancePolicy(this.d.db, userId), h = await listWebGovernanceHistory(this.d.db, userId), ref = (id: string | null) => (id ? id.slice(0, 8) : null);
    return { policy: { requireSecondAdmin: g.policy.requireSecondAdmin, version: g.policy.version, changeReason: g.policy.changeReason, updatedAt: g.policy.updatedAt, updatedBySelf: g.policy.updatedBy === userId, updatedByRef: ref(g.policy.updatedBy) }, isPlatformOwner: g.isPlatformOwner,
      history: h.map((x) => ({ version: x.version, requireSecondAdmin: x.requireSecondAdmin, changeReason: x.changeReason, changedAt: x.changedAt, changedBySelf: x.changedBy === userId, changedByRef: ref(x.changedBy) })) };
  }
  /** PLATFORM OWNER only (the database refuses anyone else): switch the second-administrator rule, with a reason. The database keeps the version and writes the audit row. */
  async setGovernance(userId: string, requireSecondAdmin: unknown, reason: unknown) {
    if (typeof requireSecondAdmin !== "boolean") throw bad("requireSecondAdmin must be true or false");
    const why = typeof reason === "string" ? reason.trim() : ""; if (why.length < 10 || why.length > 500 || /[\u0000-\u001f]/.test(why)) throw bad("say why the policy changes (10 to 500 characters)");
    const g = await getWebGovernancePolicy(this.d.db, userId); if (!g.isPlatformOwner) throw new PlatformError("FORBIDDEN", "only the platform owner changes the website governance policy");
    if (g.policy.requireSecondAdmin === requireSecondAdmin) throw conflict("the policy already says that", "unchanged");
    try { await setWebGovernancePolicy(this.d.db, userId, requireSecondAdmin, why); } catch { throw new PlatformError("FORBIDDEN", "only the platform owner changes the website governance policy"); }
    return this.governance(userId);
  }
  async versions(userId: string, id: string) { const { inst } = await this.source(userId, id); return { versions: (await listRuleVersions(this.d.db, userId, inst.id)).map((v) => this.versionView(v, userId, inst.config)) }; }

  /** Crawl now: one MANUAL job (idempotent per key; one open job per source). Refused, with the reason, unless the source could run. */
  async crawlNow(userId: string, id: string, key: unknown) {
    if (typeof key !== "string" || !KEY.test(key)) throw bad("idempotencyKey must be 8-128 characters (letters, digits, _ . : -)");
    const { inst } = await this.source(userId, id);
    if (inst.disconnectedAt !== null) throw conflict("reconnect the connection first", "disconnected");
    if (inst.configState !== "CONFIGURED") throw conflict("complete the connection settings first", "not_configured");
    // 0081: the same eligibility as every other fetch (approved terms for this website, with the reviewed terms text on record)
    if (!(await webFetchEligibility(this.d.db, userId, inst)).ok) throw conflict("an administrator must approve the website's terms for this connection (as it is now) first", "licence_approval_required");
    if (inst.adminState !== "ENABLED") throw conflict("turn the connection on first", "disabled");
    const v = await usableRuleVersion(this.d.db, userId, inst.id, (d) => this.egress(d)); if (!v) throw conflict("approve a version of the extraction rules written for this website first", "rules_approval_required");
    const st = await getSourceState(this.d.db, userId, inst.id); if (st && st.hold !== "NONE") throw conflict(`the source is on hold (${st.hold}): review it and resume it first`, "source_on_hold");
    const r = await createCrawlJob(this.d.db, userId, { instanceId: inst.id, ruleVersionId: v.id, trigger: "MANUAL", idempotencyKey: key });
    const queued = r.created ? await this.enqueue(userId, r.job) : false;
    if (r.created) await this.audit(userId, "WEB_CRAWL_REQUESTED", inst.id, { jobId: r.job.id, version: v.version, queued });
    return { job: r.job, created: r.created, reason: r.reason, queued };
  }
  async jobs(userId: string, id: string) { const { inst } = await this.source(userId, id); return { jobs: await listCrawlJobs(this.d.db, userId, { instanceId: inst.id, limit: 100 }) }; }
  async job(userId: string, jobId: string) {
    const job = await getCrawlJob(this.d.db, userId, jobId); if (!job) throw new PlatformError("NOT_FOUND", "not found");
    return { job, runs: await crawlJobRuns(this.d.db, userId, jobId), observations: await listObservations(this.d.db, userId, jobId, 500) };
  }
  async retry(userId: string, jobId: string) {
    const j = await retryCrawlJobNow(this.d.db, userId, jobId); if (!j) throw conflict("only a job waiting to retry can be retried now", "not_retryable");
    const queued = await this.enqueue(userId, j); await this.audit(userId, "WEB_CRAWL_RETRY_NOW", j.instanceId, { jobId, attempt: j.attemptCount, queued }); return { job: j, queued };
  }
  async cancel(userId: string, jobId: string) {
    const j = await cancelCrawlJob(this.d.db, userId, jobId); if (!j) throw conflict("only a waiting job can be cancelled (a running crawl finishes or times out)", "not_cancellable");
    await this.audit(userId, "WEB_CRAWL_CANCELLED", j.instanceId, { jobId }); return { job: j };
  }
  /** Manual replay of a finished job (dead-lettered, completed or cancelled): a NEW job that names the one it replays, under the CURRENT approved rules. The original keeps its history. */
  async replay(userId: string, jobId: string, key: unknown) {
    if (typeof key !== "string" || !KEY.test(key)) throw bad("idempotencyKey must be 8-128 characters (letters, digits, _ . : -)");
    const old = await getCrawlJob(this.d.db, userId, jobId); if (!old) throw new PlatformError("NOT_FOUND", "not found");
    if (!["DEAD_LETTER", "COMPLETED", "CANCELLED"].includes(old.status)) throw conflict("only a finished job can be replayed", "not_finished");
    const { inst } = await this.source(userId, old.instanceId);
    if (inst.adminState !== "ENABLED" || inst.disconnectedAt !== null) throw conflict("turn the connection on first", "disabled");
    if (!(await webFetchEligibility(this.d.db, userId, inst)).ok) throw conflict("an administrator must approve the website's terms for this connection (as it is now) first", "licence_approval_required");
    const v = await usableRuleVersion(this.d.db, userId, inst.id, (d) => this.egress(d)); if (!v) throw conflict("approve a version of the extraction rules written for this website first", "rules_approval_required");
    const st = await getSourceState(this.d.db, userId, inst.id); if (st && st.hold !== "NONE") throw conflict(`the source is on hold (${st.hold}): review it and resume it first`, "source_on_hold");
    const r = await createCrawlJob(this.d.db, userId, { instanceId: inst.id, ruleVersionId: v.id, trigger: "REPLAY", idempotencyKey: key, replayOf: old.id });
    const queued = r.created ? await this.enqueue(userId, r.job) : false;
    if (r.created) await this.audit(userId, "WEB_CRAWL_REPLAYED", inst.id, { jobId: r.job.id, replayOf: old.id, version: v.version, sameVersion: v.id === old.ruleVersionId });
    return { job: r.job, created: r.created, reason: r.reason, queued, sameRules: v.id === old.ruleVersionId };
  }
  /**
   * Lifts a hold after an administrator has reviewed the site (and, for a structure change, its rules). Phase 3.1: the review is REQUIRED in writing (what was checked, at least 10 characters) and
   * audited with the previous hold. Resuming never bypasses anything: the next crawl re-checks the terms approval, the rules and robots.txt, and holds the source again if the site still refuses.
   */
  async resume(userId: string, id: string, n: unknown) {
    const { inst } = await this.source(userId, id); const reason = note(n)?.trim() ?? "";
    if (reason.length < MIN_REVIEW_NOTE) throw bad(`say what you checked before resuming (at least ${MIN_REVIEW_NOTE} characters)`);
    const prev = await resumeSource(this.d.db, userId, inst.id); if (!prev) throw conflict("the source is not on hold", "not_on_hold");
    await this.audit(userId, "WEB_SOURCE_RESUMED", inst.id, { previousHold: prev, note: reason.slice(0, 200) });
    return { resumed: true, previousHold: prev };
  }
}
