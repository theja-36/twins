/**
 * Web Intelligence (Crawlee, 20 Nov 2026): STRICT relay schemas. Responses: undeclared fields are stripped (a worker's host name, a raw page or a secret can never reach the browser). Requests: the BFF rebuilds the
 * body from the parsed values; nothing here can name a user. Extraction rules travel as bounded plain JSON: the backend validates them field by field and an administrator approves exactly what was stored.
 */
import { z } from "zod";
import { TermsEvidence } from "./schemas.news";

const txt = (n = 300) => z.string().max(n), id = z.string().max(64), ts = z.string().max(40), KEY = /^[A-Za-z0-9_.:-]{8,128}$/, num = z.number();
const Bounded = (max: number) => z.record(z.string(), z.unknown()).refine((v) => { try { return JSON.stringify(v).length <= max; } catch { return false; } }, "too large");
const Hold = z.enum(["NONE", "STRUCTURE_CHANGED", "EXTRACTION_FAILING", "BLOCKED_BY_SITE", "ACCESS_DENIED", "ROBOTS_DISALLOWED", "POLICY_BLOCKED"]);
export const WebJob = z.object({
  id, instanceId: id, ruleVersionId: id, trigger: z.enum(["MANUAL", "SCHEDULE", "REPLAY"]), idempotencyKey: txt(128), replayOf: id.nullable(), status: z.enum(["PENDING", "PROCESSING", "COMPLETED", "FAILED", "DEAD_LETTER", "CANCELLED"]),
  outcome: txt(40).nullable(), attemptCount: z.number().int(), maxAttempts: z.number().int(), availableAt: ts, enqueuedAt: ts.nullable(), leaseExpiresAt: ts.nullable(), finishedAt: ts.nullable(), lastError: txt(60).nullable(), lastRunId: id.nullable(),
  stats: Bounded(4096), createdAt: ts, updatedAt: ts,
});
export const WebQueue = z.object({ byStatus: z.record(z.string(), num), oldestDueSeconds: num.nullable(), processing: num, deadLetters: num, redis: z.record(z.string(), num).nullable(), note: txt(400) });
const SourceView = z.object({
  id, name: txt(80), adminState: txt(20), configState: txt(30), ingestionState: txt(20), qualityState: txt(20), connectivityState: txt(30), disconnected: z.boolean(), lastErrorCode: txt(60).nullable(),
  startUrl: txt(300).nullable(), allowedDomains: z.array(txt(253)).max(10), frequencyMinutes: num, keywords: txt(200).nullable(),
  /** Phase 3: OFFICIAL (issuer / regulator / exchange domain) or UNVERIFIED: how the agents weigh this source's evidence */
  evidenceClass: z.enum(["OFFICIAL", "UNVERIFIED"]).default("UNVERIFIED"),
});
const Site = z.object({ startUrl: txt(300), allowedDomains: z.array(txt(253)).max(10) });
/** The website-terms state of a source: the latest terms request, which website it names, and whether it still names the one the connection points at. */
export const WebTerms = z.object({
  status: z.enum(["NONE", "PENDING", "APPROVED", "REJECTED", "REVOKED"]), approvalId: id.nullable(), requestedAt: ts.nullable(), decidedAt: ts.nullable(), decidedBySelf: z.boolean(), decidedByRef: txt(16).nullable(), note: txt(500).nullable(),
  termsUrl: txt(500).nullable(), requestedFor: Site.nullable(), current: Site.nullable(), matchesCurrent: z.boolean(), approved: z.boolean(),
  revokedAt: ts.nullable().default(null), revokedBySelf: z.boolean().default(false), revokedByRef: txt(16).nullable().default(null), revocationReason: txt(500).nullable().default(null), secondAdminRequired: z.boolean().default(true),
  /** 0081: where the recorded decider comes from; the reviewed terms (summary); whether TWINS may contact the website now (nothing is fetched before its terms are approved with the text on record) */
  decidedBySource: z.enum(["RECORDED", "AUDIT_TRAIL", "NOT_RECORDED"]).nullable().default(null), evidence: TermsEvidence.nullable().default(null),
  fetchAllowed: z.boolean().default(false), fetchRefusal: z.enum(["NOT_A_WEBSITE", "DISCONNECTED", "SETTINGS_INVALID", "TERMS_NOT_APPROVED", "TERMS_OUTDATED", "TERMS_EVIDENCE_MISSING"]).nullable().default(null),
});
/** The last connection test, with the fixed code of the check it stopped at (settings, robots.txt, the site's answer, the address policy). */
const LastTest = z.object({ at: ts.nullable(), ok: z.boolean().nullable(), errorCode: txt(60).nullable(), check: txt(40).nullable(), httpStatus: txt(16).nullable() });
export const WebSourceRow = SourceView.extend({ lastTest: LastTest.nullable().default(null), terms: WebTerms, licenceApproved: z.boolean(), approvedVersion: z.object({ id, version: num, mode: txt(20), fetchMode: txt(20) }).nullable(), draftVersion: z.object({ id, version: num }).nullable(), hold: Hold, nextDueAt: ts.nullable(), lastSuccessAt: ts.nullable(), lastJob: WebJob.nullable() });
export const WebEngine = z.object({ extractorVersion: txt(40), httpAvailable: z.boolean(), browserAvailable: z.boolean(), limits: z.record(z.string(), num) });
export const WebSourcesRelay = z.object({ sources: z.array(WebSourceRow).max(100), queue: WebQueue, engine: WebEngine });
export const WebVersion = z.object({ id, version: num, status: z.enum(["DRAFT", "APPROVED", "SUPERSEDED", "REJECTED", "INVALIDATED"]), rules: Bounded(16_384), rulesSha256: txt(64), baseline: Bounded(4096).nullable(), note: txt(500).nullable(), basedOnVersion: num.nullable(), createdAt: ts, decidedAt: ts.nullable(), decisionNote: txt(500).nullable(), supersededAt: ts.nullable(), decidedBySelf: z.boolean(),
  /** 0080: the website this version was written for; whether that is still the connection's website; who decided (a reference); an invalidation (who, when, why) */
  decidedByRef: txt(16).nullable().default(null), createdBySelf: z.boolean().default(false), siteStartUrl: txt(300).nullable().default(null), siteAllowedDomains: z.array(txt(253)).max(10).default([]), stale: z.boolean().default(false),
  invalidatedAt: ts.nullable().default(null), invalidatedByRef: txt(16).nullable().default(null), invalidatedBySelf: z.boolean().default(false), invalidationReason: txt(500).nullable().default(null) });
const State = z.object({ instanceId: id, hold: Hold, holdSince: ts.nullable(), holdJobId: id.nullable(), holdDetail: txt(60).nullable(), nextDueAt: ts.nullable(), lastJobAt: ts.nullable(), lastSuccessAt: ts.nullable(), consecutiveFailures: num, updatedAt: ts });
export const WebHealth = z.object({ jobs: z.record(z.string(), num), outcomes: z.record(z.string(), num), successRate: num.nullable(), avgDurationMs: num.nullable(), p95DurationMs: num.nullable(), pagesFetched: num, bytes: num, requests: num, evidenceNew: num, evidenceDuplicate: num,
  reasons: z.array(z.object({ reason: txt(60), n: num })).max(20), perDay: z.array(z.object({ day: txt(10), evidence: num, failed: num })).max(31), lastSuccessAt: ts.nullable() });
export const WebSourceDetailRelay = z.object({ source: SourceView.extend({ lastTest: LastTest.nullable().default(null) }), terms: WebTerms, licenceApproved: z.boolean(), secondAdminRequired: z.boolean().default(true), usableVersionId: id.nullable().default(null), versions: z.array(WebVersion).max(200), state: State.nullable(), jobs: z.array(WebJob).max(100), health: WebHealth, defaults: Bounded(16_384).nullable() });
export const WebVersionsRelay = z.object({ versions: z.array(WebVersion).max(200) });
export const WebJobsRelay = z.object({ jobs: z.array(WebJob).max(200) });
const Obs = z.object({ id, jobId: id, runId: id.nullable(), attempt: num, url: txt(2048), kind: txt(20), fetchedAt: ts, httpStatus: num.nullable(), bodySha256: txt(64).nullable(), contentSha256: txt(64).nullable(), bytes: num.nullable(), etag: txt(200).nullable(), lastModified: txt(64).nullable(), ruleVersion: num, extractorVersion: txt(40), status: txt(40), reason: txt(60).nullable(), newsEvidenceId: id.nullable(), publishedAt: ts.nullable(), fields: Bounded(2048), durationMs: num.nullable() });
const Run = z.object({ id, status: txt(20), startedAt: ts, finishedAt: ts.nullable(), fetched: num, inserted: num, duplicates: num, rejected: num, errorCode: txt(60).nullable(), provenance: txt(20) });
export const WebJobDetailRelay = z.object({ job: WebJob, runs: z.array(Run).max(20), observations: z.array(Obs).max(1000) });
const Issue = z.object({ path: txt(80), code: txt(60), message: txt(200) });
const Field = z.object({ value: txt(320).nullable(), from: num });
export const WebPreviewRelay = z.object({ issues: z.array(Issue).max(50), result: z.object({
  stop: z.object({ code: txt(40), url: txt(2048).nullable() }).nullable(), feedHint: txt(2048).nullable(), robots: z.array(z.object({ origin: txt(300), status: txt(20), reason: txt(60), crawlDelaySecs: num.nullable() })).max(10), stats: z.record(z.string(), num), baseline: Bounded(4096),
  pages: z.array(z.object({ url: txt(2048), kind: txt(20), status: txt(40), reason: txt(60).nullable(), httpStatus: num.nullable(), linksFound: num.nullable(), itemsFound: num.nullable() })).max(30),
  items: z.array(z.object({ url: txt(2048), missing: z.array(txt(20)).max(6), publishedAt: ts.nullable(), publishedProblem: txt(40).nullable(), fields: z.record(z.string(), Field), metadata: z.record(z.string(), txt(130).nullable()), found: z.record(z.string(), z.boolean()) })).max(10),
}).nullable() });
export const WebQueueRelay = WebQueue;
/** 0080: the owner's governance policy (the platform owner alone changes it; every version kept) */
export const AdminWebGovernanceRelay = z.object({
  policy: z.object({ requireSecondAdmin: z.boolean(), version: num, changeReason: txt(500).nullable(), updatedAt: ts, updatedBySelf: z.boolean(), updatedByRef: txt(16).nullable() }), isPlatformOwner: z.boolean(),
  history: z.array(z.object({ version: num, requireSecondAdmin: z.boolean(), changeReason: txt(500).nullable(), changedAt: ts, changedBySelf: z.boolean(), changedByRef: txt(16).nullable() })).max(100),
});
/** 0080: every administrator's draft rule versions, for a second administrator to decide */
export const AdminWebRule = WebVersion.extend({ ownerRef: txt(16), ownProposal: z.boolean(), ownConnection: z.boolean(), connection: z.object({ id, name: txt(80), startUrl: txt(300), allowedDomains: z.array(txt(253)).max(10), adminState: txt(20) }).nullable(), approvable: z.boolean(), blockedReason: z.enum(["CONNECTION_GONE", "OUTDATED", "SECOND_ADMIN_REQUIRED"]).nullable() });
export const AdminWebRulesRelay = z.object({ versions: z.array(AdminWebRule).max(100), requireSecondAdmin: z.boolean() });
export const WEB_RELAY_SCHEMAS = { "web.sources": WebSourcesRelay, "web.source": WebSourceDetailRelay, "web.versions": WebVersionsRelay, "web.jobs": WebJobsRelay, "web.job": WebJobDetailRelay, "web.queue": WebQueueRelay, "admin.webGovernance.get": AdminWebGovernanceRelay, "admin.webRules.list": AdminWebRulesRelay } as const;

const Rules = Bounded(12_000), Note = z.string().max(500).regex(/^[^\u0000-\u001f]*$/);
export const WebPreviewBody = z.object({ rules: Rules.optional(), versionId: z.string().uuid().optional() }).strict();
export const WebProposeBody = z.object({ rules: Rules, note: Note.optional(), basedOnVersion: z.number().int().min(1).max(100_000).optional() }).strict();
export const WebDecideBody = z.object({ decision: z.enum(["APPROVED", "REJECTED"]), note: Note.optional() }).strict();
export const WebKeyBody = z.object({ idempotencyKey: z.string().regex(KEY) }).strict();
export const WebResumeBody = z.object({ note: Note.refine((s) => s.trim().length >= 10, "say what you checked (at least 10 characters)") }).strict(); // Phase 3.1: the review is required
export const WebGovernanceBody = z.object({ requireSecondAdmin: z.boolean(), reason: z.string().min(10).max(500).regex(/^[^\u0000-\u001f]*$/) }).strict();
const Empty = z.object({}).strict();
export const WebProposeRelay = z.object({ version: WebVersion, baselineCaptured: z.boolean(), previewStop: txt(40).nullable() });
export const WebVersionRelay = z.object({ version: WebVersion });
export const WebJobRelay = z.object({ job: WebJob, created: z.boolean().optional(), reason: z.enum(["CREATED", "SAME_KEY", "OPEN_JOB"]).optional(), queued: z.boolean().optional(), sameRules: z.boolean().optional() });
export const WebResumeRelay = z.object({ resumed: z.boolean(), previousHold: Hold });
export const WEB_WRITE_BODIES = { "web.preview": WebPreviewBody, "web.propose": WebProposeBody, "web.decide": WebDecideBody, "web.crawl": WebKeyBody, "web.resume": WebResumeBody, "web.retry": Empty, "web.cancel": Empty, "web.replay": WebKeyBody, "admin.webGovernance.set": WebGovernanceBody, "admin.webRules.decide": WebDecideBody } as const;
export const WEB_WRITE_RESPONSES = { "web.preview": WebPreviewRelay, "web.propose": WebProposeRelay, "web.decide": WebVersionRelay, "web.crawl": WebJobRelay, "web.resume": WebResumeRelay, "web.retry": WebJobRelay, "web.cancel": WebJobRelay, "web.replay": WebJobRelay , "admin.webGovernance.set": AdminWebGovernanceRelay, "admin.webRules.decide": WebVersionRelay } as const;
