/**
 * Stage 10.4: STRICT relay schemas for the News & Research Source Manager. Responses: undeclared fields are stripped (so a secret or raw provider text could never reach the browser). Requests: the BFF rebuilds the body from parsed values;
 * nothing here can name a user, a host, a URL to fetch or a cost the user sets for someone else. Actor inputs are plain bounded JSON; the backend re-validates them and an administrator approves exactly what was sent.
 */
import { z } from "zod";

const txt = (n = 300) => z.string().max(n), id = z.string().max(64), ts = z.string().max(40), KEY = /^[A-Za-z0-9_.:-]{8,128}$/;
const Licence = z.enum(["APPROVED_TERMS", "UNKNOWN", "LICENCE_REQUIRED", "NOT_PERMITTED"]);
/** 21 Nov 2026: a feed or website connection's DERIVED lifecycle (the API's source lifecycle): fixed codes and counts only, never provider text. */
const n0 = z.number().int().min(0).max(100_000).nullable(), code = (n = 60) => z.string().regex(/^[A-Z0-9_]{1,80}$/).max(n);
export const SourceLifecycle = z.object({
  state: z.enum(["NOT_CONFIGURED", "CONFIGURED", "CONNECTION_FAILED", "TEST_PASSED", "WAITING_FOR_DATA", "VERIFIED", "WAITING_FOR_LICENCE_APPROVAL", "ACTIVE", "PAUSED", "BLOCKED", "DISCONNECTED"]),
  reason: code(80),
  next: z.enum(["COMPLETE_SETTINGS", "RUN_TEST", "FIX_ADDRESS", "RETRY_LATER", "WAIT_FOR_PUBLISHER", "REQUEST_APPROVAL_WITH_TIME_ZONE", "REQUEST_APPROVAL", "WAIT_FOR_ADMIN", "REQUEST_APPROVAL_AGAIN", "REQUEST_TERMS_REVIEW", "WAIT_FOR_RULES_APPROVAL", "TURN_ON", "COLLECT", "OBTAIN_PERMISSION", "NONE", "RECONNECT"]),
  stages: z.object({
    configured: z.boolean(), reached: z.boolean().nullable(), authentication: z.literal("NOT_REQUIRED"),
    data: z.object({ items: n0, usable: n0, noZone: n0, noTime: n0, badTime: n0 }).nullable(),
    verified: z.boolean().nullable(), approval: z.enum(["NOT_REQUIRED", "NOT_REQUESTED", "PENDING", "APPROVED", "REJECTED", "REVOKED", "NOT_AVAILABLE"]), active: z.boolean(), dataReceived: z.boolean(),
  }),
  test: z.object({ at: ts, passed: z.boolean(), check: code().nullable(), http: z.string().max(10).nullable(), redirectHost: z.string().regex(/^[a-z0-9.-]{1,64}$/).nullable(), redirectAllowed: z.boolean().nullable(), errorCode: code().nullable(), webCheck: code().nullable() }).nullable(),
  collection: z.object({ lastAt: ts.nullable(), lastStatus: z.string().max(20).nullable(), lastHttpStatus: z.number().int().min(100).max(599).nullable(), lastResponseClass: code().nullable(), lastInserted: n0, lastRejected: n0, lastErrorCode: code().nullable(), lastSuccessAt: ts.nullable(), lastDataAt: ts.nullable() }),
  access: z.object({ status: code(40), note: txt(400) }),
});
export type SourceLifecycleT = z.infer<typeof SourceLifecycle>;
export const NewsSource = z.object({
  id: txt(40), name: txt(120), category: z.enum(["OFFICIAL_REGULATOR", "OFFICIAL_ECONOMIC", "AGGREGATOR", "FEED", "NEWS_AGENCY", "COLLECTION_SERVICE", "WEBSITE"]), provider: txt(120), accessMethod: txt(400), collector: z.enum(["RSS_ATOM", "APIFY_ACTOR", "EXISTING_EXPORTER", "CRAWLEE", "NONE"]),
  integrationProviderId: txt(40).nullable(), docUrl: z.string().url().max(200).nullable(), licence: z.object({ status: Licence, note: txt(400) }),
  access: z.object({ status: z.enum(["AVAILABLE", "APPROVED", "APPROVED_WITH_LIMITS", "PERMISSION_REQUIRED", "BLOCKED_BY_ROBOTS", "TERMS_PROHIBIT", "ACCESS_DENIED", "FEED_UNAVAILABLE", "TEMPORARILY_UNAVAILABLE", "NOT_EVALUATED"]), checkedAt: ts.nullable(), note: txt(400) }).optional(), permittedUse: txt(400), restrictions: txt(400), auth: z.enum(["NONE", "API_TOKEN", "LICENSED"]),
  coverage: z.object({ regions: z.array(txt(20)).max(20), topics: z.array(txt(60)).max(20), instruments: txt(200) }), rateLimit: txt(200), minFrequencyMinutes: z.number().int(), defaultFrequencyMinutes: z.number().int(), provenance: z.literal("LIVE_WHEN_COLLECTED"),
  allowedHosts: z.array(txt(100)).max(10), approvalRequired: z.boolean(), paid: z.boolean(), collectable: z.boolean(),
  connections: z.array(z.object({ id, name: txt(80), summary: txt(30), provenance: txt(20), lifecycle: SourceLifecycle.nullable().default(null) })).max(50),
});
export const NewsUsage = z.object({ runsToday: z.number().int(), monthActualUsd: z.number(), monthReservedUsd: z.number(), monthCommittedUsd: z.number(), platformActualUsd: z.number(), platformReservedUsd: z.number(), platformRunCapUsd: z.number(), platformMonthlyCeilingUsd: z.number(), note: txt(300) });
export const NewsSourcesRelay = z.object({ sources: z.array(NewsSource).max(50), usage: NewsUsage });
export const NewsRun = z.object({
  id, instanceId: id, sourceId: txt(40), trigger: txt(20), status: z.enum(["RUNNING", "SUCCEEDED", "PARTIAL", "FAILED", "BLOCKED"]), startedAt: ts, finishedAt: ts.nullable(), fetched: z.number().int(), inserted: z.number().int(), duplicates: z.number().int(), rejected: z.number().int(),
  errorCode: txt(60).nullable(), provenance: z.enum(["LIVE", "DELAYED", "FIXTURE", "SIMULATED", "UNAVAILABLE"]), externalRunId: txt(64).nullable(), actorId: txt(120).nullable(), costCapUsd: z.number().nullable(), estimatedCostUsd: z.number().nullable(), actualCostUsd: z.number().nullable(),
  /** 0084: what the publisher answered (feeds; null before 0084) */
  httpStatus: z.number().int().min(100).max(599).nullable().default(null), responseClass: z.string().regex(/^[A-Z_]{1,40}$/).nullable().default(null), retryAfterSeconds: z.number().int().min(0).max(86_400).nullable().default(null),
});
export const NewsRunsRelay = z.object({ runs: z.array(NewsRun).max(100) });
export const NewsRunRelay = z.object({ run: NewsRun, created: z.boolean().optional() });
export const NewsErrorsRelay = z.object({ errors: z.array(z.object({ runId: id, at: ts, ref: txt(120).nullable(), reason: txt(60) })).max(200) });
/** 0081: what the deciding administrator reviewed: the terms page, the SHA-256 of the text, the version the page showed, when it was read, who recorded it (you / a short reference) */
export const TermsEvidence = z.object({ id, approvalId: id, sourceUrl: txt(500), termsSha256: z.string().regex(/^[0-9a-f]{64}$/), termsVersion: txt(200), reviewedAt: ts, recordedAt: ts, recordedBySelf: z.boolean(), recordedByRef: txt(16), chars: z.number().int() });
export const NewsApproval = z.object({
  id, instanceId: id, kind: z.enum(["LICENCE", "ACTOR"]), subject: txt(160), permittedInput: z.record(z.string(), z.unknown()), outputMap: z.record(z.string(), z.string().max(80)), maxItems: z.number().int().nullable(), maxCostUsd: z.number().nullable(), timeoutSecs: z.number().int().nullable(),
  status: z.enum(["PENDING", "APPROVED", "REJECTED", "REVOKED"]), requestedAt: ts, decidedAt: ts.nullable(), note: txt(500).nullable(),
  /** who decided, as the viewer may see it: "you", or a short opaque reference to another administrator (never an id or e-mail) */
  decidedBySelf: z.boolean().default(false), decidedByRef: txt(16).nullable().default(null),
  /** 0080: a revocation is recorded apart from the approval it withdrew (who, when, why) */
  revokedAt: ts.nullable().default(null), revokedBySelf: z.boolean().default(false), revokedByRef: txt(16).nullable().default(null), revocationReason: txt(500).nullable().default(null),
  /** 0081: where the recorded decider comes from (NOT_RECORDED: an approval revoked before 0080 whose approver was never recorded) */
  decidedBySource: z.enum(["RECORDED", "AUDIT_TRAIL", "NOT_RECORDED"]).nullable().default(null),
  /** 0081: the reviewed terms of a website terms approval (summary; the text only through the evidence routes) */
  evidence: TermsEvidence.nullable().default(null),
});
/** 0080: how a website-terms request stands against its connection as it is NOW, and whether this administrator may approve it (the server decides; the screen only shows it). */
const Review = { site: z.object({ name: txt(80), startUrl: txt(300).nullable(), allowedDomains: z.array(txt(253)).max(10), adminState: txt(20), disconnected: z.boolean() }).nullable().default(null), outdated: z.boolean().default(false), approvable: z.boolean().default(true), blockedReason: z.enum(["NO_SNAPSHOT", "CONNECTION_GONE", "OUTDATED", "SECOND_ADMIN_REQUIRED"]).nullable().default(null) };
export const NewsApprovalsRelay = z.object({ approvals: z.array(NewsApproval).max(100) });
export const NewsApprovalRelay = z.object({ approval: NewsApproval, created: z.boolean().optional() });
export const AdminNewsApproval = NewsApproval.extend({ requesterRef: txt(16), requestedBySelf: z.boolean().default(false), ...Review });
export const AdminNewsApprovalsRelay = z.object({ approvals: z.array(AdminNewsApproval).max(100) });
export const AdminWebTermsHistoryRelay = z.object({ approvals: z.array(AdminNewsApproval).max(100) });
/** 0081: one approval's reviewed terms text with its references (the approval: decision and revocation; the database-written audit rows with their chained hashes) */
export const NewsApprovalEvidenceRelay = z.object({ approval: NewsApproval, evidence: TermsEvidence.extend({ termsText: z.string().max(200_000) }).nullable(), audit: z.array(z.object({ eventType: txt(80), at: ts, eventHash: z.string().regex(/^[0-9a-f]{64}$/).nullable(), chainIndex: z.number().int().nullable() })).max(50) });
/** 26 Nov 2026: Apify Actor discovery. Provider-reported facts only, bounded; TWINS's own site concerns and verdict alongside. Nothing here can start a run. */
const n = z.number().finite().nullable();
const PriceEvent = z.object({ key: txt(60), title: txt(120).nullable(), priceUsd: n, tiered: z.boolean(), primary: z.boolean(), oneTime: z.boolean() });
const Concern = z.object({ site: txt(80), permission: z.enum(["PROHIBITED", "NOT_REVIEWED", "LICENSED_CONTENT", "PERMITTED_WITH_CONDITION"]), note: txt(240) });
const ActorSummary = z.object({
  id: z.string().regex(/^[A-Za-z0-9]{12,24}$/), name: txt(60), username: txt(60), title: txt(160).nullable(), description: txt(500).nullable(), categories: z.array(txt(60)).max(15),
  url: z.string().regex(/^https:\/\/apify\.com\/[A-Za-z0-9_.~/-]{1,140}$/).nullable(), isVerified: z.boolean().nullable(),
  stats: z.object({ totalUsers: n, totalRuns: n, rating: n, reviews: n }), pricing: z.object({ model: txt(40).nullable(), events: z.array(PriceEvent).max(12), platformUsagePaidByUser: z.boolean().nullable() }),
});
const Verdict = z.enum(["BLOCKED_BY_SOURCE_TERMS", "NEEDS_TERMS_REVIEW", "NEEDS_REVIEW"]);
export const NewsActorStoreRelay = z.object({ total: n, dropped: z.number().int().nonnegative(), actors: z.array(ActorSummary.extend({ concerns: z.array(Concern).max(15), verdict: Verdict, approval: txt(30).nullable() })).max(20) });
export const NewsActorDetailRelay = z.object({
  summary: ActorSummary.nullable(), isPublic: z.boolean().nullable(), defaultRunOptions: z.object({ timeoutSecs: n, memoryMbytes: n, maxItems: n, maxTotalChargeUsd: n }),
  input: z.object({ fields: z.array(z.object({ name: txt(80), type: txt(20).nullable(), title: txt(120).nullable(), description: txt(240).nullable(), required: z.boolean(), editor: txt(30).nullable(), hasDefault: z.boolean() })).max(60), truncated: z.boolean() }).nullable(),
  concerns: z.array(Concern).max(15), verdict: Verdict,
});
export const NEWS_RELAY_SCHEMAS = { "news.sources": NewsSourcesRelay, "news.actorStore": NewsActorStoreRelay, "news.actorStoreDetail": NewsActorDetailRelay, "news.approvalEvidence": NewsApprovalEvidenceRelay, "admin.webTerms.evidence": NewsApprovalEvidenceRelay, "news.runs": NewsRunsRelay, "news.errors": NewsErrorsRelay, "news.approvals": NewsApprovalsRelay, "admin.newsApprovals.list": AdminNewsApprovalsRelay, "admin.webTerms.history": AdminWebTermsHistoryRelay } as const;

const Json = z.unknown().refine((v) => { try { return JSON.stringify(v).length <= 3500; } catch { return false; } }, "too large");
export const NewsCollectBody = z.object({ idempotencyKey: z.string().regex(KEY), apifyActor: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,59}[~/][A-Za-z0-9][A-Za-z0-9_-]{0,59}$|^[A-Za-z0-9]{12,24}$/).optional() }).strict();
export const NewsActorRequestBody = z.object({
  apifyActor: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,59}[~/][A-Za-z0-9][A-Za-z0-9_-]{0,59}$|^[A-Za-z0-9]{12,24}$/), input: z.record(z.string(), Json), outputMap: z.record(z.string().regex(/^(title|url|publishedAt|summary)$/), z.string().regex(/^[A-Za-z][A-Za-z0-9_.]{0,60}$/)),
  maxItems: z.number().int().min(1).max(200), maxCostUsd: z.number().min(0).max(1000), timeoutSecs: z.number().int().min(10).max(600),
}).strict();
/** 0081: approving a website's terms carries what was reviewed: the terms text (plain text, tabs and line breaks allowed), the version as the page shows it, and when it was read (the backend re-validates and hashes it) */
export const NewsDecideBody = z.object({ decision: z.enum(["APPROVED", "REJECTED"]), note: z.string().max(500).regex(/^[^\u0000-\u001f]*$/).optional(),
  termsText: z.string().min(200).max(200_000).regex(/^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]*$/).optional(), termsVersion: z.string().min(1).max(200).regex(/^[^\u0000-\u001f\u007f]*$/).optional(), reviewedAt: z.string().max(40).regex(/^\d{4}-\d{2}-\d{2}T[0-9:.]+Z$/).optional() }).strict();
/** 0081: the decide body may carry the reviewed terms text (at most 200 000 characters), so its size limit is raised for that one route */
export const NEWS_BODY_LIMITS: Readonly<Record<string, number>> = { "admin.newsApprovals.decide": 220_000 };
const Empty = z.object({}).strict();
/** 0080: a revocation says why (plain text, at most 500 characters; the server records a default when none is given) */
export const NewsRevokeBody = z.object({ reason: z.string().min(1).max(500).regex(/^[^\u0000-\u001f]*$/).optional() }).strict();
/** A website connection names the terms page an administrator is asked to read (TWINS records it; it never fetches it). Public https only; the backend re-validates it. */
export const NewsLicenceRequestBody = z.object({ termsUrl: z.string().max(500).regex(/^https:\/\/[^\s\u0000-\u001f\u007f]+$/).optional(),
  /** a feed whose times carry no zone: the publisher's format and the fixed offset it means, declared for the administrator to approve (never guessed) */
  dates: z.object({ format: z.string().min(4).max(40).regex(/^[A-Za-z :\-/,.]+$/), utcOffset: z.string().regex(/^[+-](?:0\d|1[0-4]):(?:00|30|45)$/) }).strict().optional() }).strict();
export const NEWS_WRITE_BODIES = { "news.collect": NewsCollectBody, "news.refresh": Empty, "news.licenceRequest": NewsLicenceRequestBody, "news.actorRequest": NewsActorRequestBody, "news.approvalRevoke": NewsRevokeBody, "admin.newsApprovals.decide": NewsDecideBody } as const;
export const NEWS_WRITE_RESPONSES = { "news.collect": NewsRunRelay, "news.refresh": NewsRunRelay, "news.licenceRequest": NewsApprovalRelay, "news.actorRequest": NewsApprovalRelay, "news.approvalRevoke": NewsApprovalRelay, "admin.newsApprovals.decide": NewsApprovalRelay } as const;
