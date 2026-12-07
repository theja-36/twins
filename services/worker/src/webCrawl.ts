import { hostname } from "node:os";
import { sql, and, eq } from "drizzle-orm";
import type { Queue } from "bullmq";
import { evaluateSafety } from "@twins/runtime-state";
import { describeErrorSafely, type StructuredLogger } from "@twins/shared";
import { computeRetryDelayMs, ingestNewsItems, type RetryPolicy } from "@twins/ingestion";
import { annotateNewsEvidence } from "@twins/entities";
import type { NewsProvider, NormalizedNewsItem } from "@twins/types";
import {
  schema, addCollectionItems, addIngestErrors, approvedRuleVersion, claimCrawlJob, completeCrawlJob, createCrawlJob, failCrawlJob, finishCollectionRun, getApprovedApproval, listTermsEvidence, getCrawlJob, getIntegrationInstance, getRuleVersion,
  knownWebPages, markCrawlJobEnqueued, recordJobOnSource, recordObservations, releaseCrawlJob, renewCrawlLease, startCollectionRun, updateIntegrationInstance, webDueSources, webReconcile, type Db, type ObservationInput,
} from "@twins/database";
import { assessCrawl, crawl, parseAllowlist, rulesSha256, siteMatches, strictEgress, termsMatch, urlKey, validateRules, EXTRACTOR_VERSION, type Baseline, type BrowserOptions, type EgressPolicy, type EngineLimits, type KnownPage, type PageRecord, type WebRules } from "@twins/webintel";

/**
 * Worker side of Web Intelligence (Web Intelligence, 20 Nov 2026). Mirrors the durable intake outbox (./outbox.ts): Redis carries only {jobId, ownerId}; the job row in PostgreSQL is the truth; a worker claims it
 * atomically with a LEASE (renewed while the crawl runs), and the result is COMPLETED, FAILED with backoff + jitter (computeRetryDelayMs, the outbox's own), or DEAD_LETTER (kept). A crawl's evidence goes through
 * the EXISTING ledger (`ingestNewsItems` → news_evidence), its attempt is a row of the EXISTING news_collection_runs, links and item errors go in news_collection_items / news_ingest_errors. Logs: ids, counts, codes.
 * The loop (schedule + reconcile) and the queue worker are OFF unless TWINS_WEB_CRAWL_ENABLED=true, and both stand still while intake is disabled or the kill switch is on.
 */
export const WEB_CRAWL_QUEUE = "web_crawl_queue";
export const WEB_SOURCE_ID = "web-crawl";
export interface WebCrawlJobData { jobType: "web_crawl"; jobId: string; ownerId: string }
/** The BullMQ job id of one delivery. A redelivery after a lost Redis job uses a later time bucket, so it is never swallowed by a finished job of the same attempt. */
export const WEB_BULL_JOB_ID = (jobId: string, attempt: number, at: number = Date.now()): string => `web-${jobId}-${attempt}-${Math.floor(at / 120_000)}`;
export const WEB_WORKER_ID = `${hostname().replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 40)}:${process.pid}`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface WebCrawlConfig { enabled: boolean; concurrency: number; intervalMs: number; jobTimeoutMs: number; browser: BrowserOptions }
export function loadWebCrawlConfig(env: Record<string, string | undefined> = process.env): WebCrawlConfig {
  const flag = env["TWINS_WEB_CRAWL_ENABLED"]; if (flag !== undefined && flag !== "" && flag !== "true" && flag !== "false") throw new Error("TWINS_WEB_CRAWL_ENABLED must be true or false");
  const intIn = (name: string, lo: number, hi: number, dflt: number): number => { const v = env[name]; if (v === undefined || v === "") return dflt; const n = Number(v); if (!Number.isInteger(n) || n < lo || n > hi) throw new Error(`${name} must be an integer between ${lo} and ${hi}`); return n; };
  const channel = env["TWINS_WEB_CRAWL_BROWSER_CHANNEL"]; if (channel !== undefined && channel !== "" && !/^[a-z][a-z-]{1,29}$/.test(channel)) throw new Error("TWINS_WEB_CRAWL_BROWSER_CHANNEL must be a Playwright channel name such as chrome");
  return { enabled: flag === "true", concurrency: intIn("TWINS_WEB_CRAWL_CONCURRENCY", 1, 4, 1), intervalMs: intIn("TWINS_WEB_CRAWL_INTERVAL_MS", 5_000, 3_600_000, 30_000), jobTimeoutMs: intIn("TWINS_WEB_CRAWL_JOB_TIMEOUT_MS", 30_000, 1_800_000, 600_000), browser: { channel: channel || "chrome" } };
}

export interface WebCrawlDeps {
  db: Db; logger: StructuredLogger; workerId?: string; now?: () => Date; random?: () => number; retryPolicy?: RetryPolicy;
  /** The egress policy for a source's allowlist. Production: `strictEgress`. Tests pass the fixture policy. */
  egressFor?: (allowedDomains: readonly string[]) => EgressPolicy;
  limits?: Partial<EngineLimits>; browser?: BrowserOptions; leaseSeconds?: number;
  /** Phase 3: annotate new evidence with entities and events (default on; tests may switch it off). */
  annotate?: boolean;
  /** Phase 3.1: the pool that holds the cross-process domain locks (default: the database's own pool; null = this process only, for unit tests). */
  domainLockPool?: DomainLockPool | null;
  /** Phase 3.1: how long a job waits for another worker process to finish crawling the same website before it is retried later (default: the job timeout). */
  domainWaitMs?: number;
}
export type WebJobOutcome = "completed" | "not_claimable" | "retry_scheduled" | "dead_lettered" | "lease_lost" | "released" | "invalid";
const RETRY: RetryPolicy = { baseMs: 60_000, maxMs: 6 * 3_600_000 };

type Tx = { execute: (q: unknown) => Promise<unknown> };
const audit = async (db: Db, userId: string, event: string, entityId: string, meta: Record<string, string | number | boolean | null>): Promise<void> => {
  await (db as unknown as Tx).execute(sql`insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) values (gen_random_uuid(), ${event}, 'integration_instance', ${entityId}::uuid, 'system', ${"worker:web-intel"}, ${JSON.stringify(meta)}::jsonb)`);
};

/**
 * Phase 3: per-domain serialisation. Each allow-listed domain (a wildcard counts as its base domain) is a lock; a job takes the locks of all its domains in sorted order (no deadlock) and holds
 * them for its crawl only, so every site gets ONE crawl at a time across all sources and owners.
 * Phase 3.1: two layers. In this process, a promise chain per domain (waiting jobs queue in order). ACROSS worker processes, a PostgreSQL session advisory lock per domain, taken with
 * pg_try_advisory_lock on ONE dedicated connection held for the crawl and polled (a blocking lock would hit the runtime role's statement timeout). The server releases it if that connection
 * or the process dies, so a crash never leaves a site locked. A job that cannot get a site within `waitMs` fails with DOMAIN_BUSY and is retried later (it is not a source failure: no
 * back-off, no hold). Exported for tests.
 */
export interface DomainLockClient { query: (text: string, values?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>; release: (destroy?: boolean) => void }
export interface DomainLockPool { connect: () => Promise<DomainLockClient> }
export interface SharedDomainLocks { pool: DomainLockPool; waitMs: number; pollMs?: number; sleep?: (ms: number) => Promise<void> }
export class DomainBusyError extends Error { readonly code = "DOMAIN_BUSY"; constructor() { super("another worker process is crawling this website"); this.name = "DomainBusyError"; } }
export const domainLockKey = (domain: string): string => `twins:web-domain:${domain}`;
const domainTails = new Map<string, Promise<void>>();
async function takeSharedLocks(keys: readonly string[], o: SharedDomainLocks, onWait: () => void): Promise<() => Promise<void>> {
  const client = await o.pool.connect(), sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))), deadline = Date.now() + o.waitMs;
  const unlockAll = async (): Promise<void> => { try { await client.query("select pg_advisory_unlock_all()"); client.release(); } catch { client.release(true); } };
  try {
    for (const k of keys) {
      for (;;) {
        if ((await client.query("select pg_try_advisory_lock(hashtextextended($1, 0)) as got", [domainLockKey(k)])).rows[0]?.["got"] === true) break;
        onWait();
        if (Date.now() >= deadline) throw new DomainBusyError();
        await sleep(o.pollMs ?? 2_000);
      }
    }
  } catch (e) { await unlockAll(); throw e; }
  return unlockAll;
}
export async function withDomainLocks<T>(domains: readonly string[], fn: () => Promise<T>, onWait?: () => void, shared?: SharedDomainLocks | null): Promise<T> {
  const keys = [...new Set(domains.map((x) => x.replace(/^\*\./, "").toLowerCase()))].sort();
  const releases: Array<() => void> = []; let waited = false; let unlockShared: (() => Promise<void>) | null = null;
  const wait = (): void => { if (!waited) { waited = true; onWait?.(); } };
  try {
    for (const k of keys) {
      const busy = domainTails.has(k), prev = domainTails.get(k) ?? Promise.resolve(); let release!: () => void;
      const mine = new Promise<void>((r) => { release = r; }), tail = prev.then(() => mine);
      domainTails.set(k, tail);
      releases.push(() => { release(); if (domainTails.get(k) === tail) domainTails.delete(k); });
      if (busy) wait();
      await prev;
    }
    if (shared) unlockShared = await takeSharedLocks(keys, shared, wait);
    return await fn();
  } finally { if (unlockShared) await unlockShared(); for (const r of releases.reverse()) r(); }
}
/** The drizzle handle's own pool (node-postgres), when it has one. */
const poolOf = (db: unknown): DomainLockPool | null => { const c = (db as { $client?: { connect?: unknown } } | null)?.$client; return c && typeof c.connect === "function" ? (c as unknown as DomainLockPool) : null; };
export const domainLocksHeld = (): number => domainTails.size;

/** A URL as the observation ledger can hold it: whitespace and control characters percent-encoded, at most 2048 characters; a refused string too short to be a URL is kept, marked, rather than dropped. */
export const recordableUrl = (u: string): string => { const t = u.replace(/[\u0000-\u0020\u007f]/g, (c) => `%${c.charCodeAt(0).toString(16).padStart(2, "0").toUpperCase()}`).slice(0, 2048); return t.length >= 8 ? t : `invalid:${t}`.padEnd(8, "_"); };

/** One crawl job. Safe under re-delivery: the claim is atomic and every write is keyed (run idempotency key per attempt, evidence dedupe, append-only observations). */
export async function processWebCrawlJob(data: Partial<WebCrawlJobData> | undefined, d: WebCrawlDeps): Promise<WebJobOutcome> {
  const jobId = data?.jobId, owner = data?.ownerId, now = d.now ?? (() => new Date()), workerId = d.workerId ?? WEB_WORKER_ID;
  if (typeof jobId !== "string" || !UUID.test(jobId) || typeof owner !== "string" || !UUID.test(owner)) return "invalid";
  if (await evaluateSafety("intake", "worker.web_crawl")) { d.logger.info("web.crawl.held_by_safety", { jobId }); return "released"; } // not claimed: the row stays due and the reconciler re-offers it
  const timeoutMs = d.limits?.jobTimeoutMs ?? 600_000, leaseSeconds = d.leaseSeconds ?? Math.ceil(timeoutMs / 1000) + 120;
  const job = await claimCrawlJob(d.db, owner, jobId, workerId, leaseSeconds);
  if (!job) { const ex = await getCrawlJob(d.db, owner, jobId); d.logger.info("web.crawl.claim_skipped", { jobId, status: ex?.status ?? "missing" }); return "not_claimable"; }
  const log = d.logger.child({ jobId, instanceId: job.instanceId, attempt: job.attemptCount });
  log.info("web.crawl.claimed", { trigger: job.trigger, maxAttempts: job.maxAttempts });
  const renew = setInterval(() => { void renewCrawlLease(d.db, owner, jobId, workerId, leaseSeconds).catch(() => undefined); }, 30_000); renew.unref();
  let runId: string | null = null;
  try {
    // a re-check at run time: the connection may have been disabled, its licence approval revoked, or its rules replaced since the job was queued
    const inst = await getIntegrationInstance(d.db, owner, job.instanceId), version = await getRuleVersion(d.db, owner, job.ruleVersionId);
    // nothing is fetched; the schedule continues at the source's own pace, so a fixed condition shows up in the job history rather than silently stopping the source
    const finishEarly = async (outcome: string): Promise<WebJobOutcome> => { await completeCrawlJob(d.db, owner, jobId, workerId, { outcome, stats: {}, runId: null }); await recordJobOnSource(d.db, owner, job.instanceId, { success: false, hold: null, holdDetail: null, jobId, nextDueAt: new Date(now().getTime() + Math.max(30, Number(inst?.config["frequency_minutes"] ?? 60) || 60) * 60_000) }); log.info("web.crawl.not_run", { outcome }); return "completed"; };
    if (!inst || inst.providerId !== "web-crawler") return finishEarly("SOURCE_MISSING");
    if (inst.disconnectedAt !== null || inst.adminState !== "ENABLED") return finishEarly("SOURCE_DISABLED");
    if (!version || version.status !== "APPROVED") return finishEarly("RULES_NOT_APPROVED"); // superseded, rejected or INVALIDATED since the job was queued: never run
    // 0080: the rules must have been written for the website the connection points at NOW (a job queued before a change of website cannot run old rules against it)
    if (!siteMatches({ startUrl: version.siteStartUrl, allowedDomains: version.siteAllowedDomains }, inst.config)) return finishEarly("RULES_STALE");
    // the website's terms approval counts only for the website it was requested for (start page and allowed domains as they are now)
    const lic = await getApprovedApproval(d.db, owner, inst.id, "LICENCE", WEB_SOURCE_ID); if (!lic || !termsMatch(lic.permittedInput, inst.config)) return finishEarly("LICENCE_APPROVAL_REQUIRED");
    // 0081: and only with the deciding administrator's reviewed terms text on record (checked here independently of the API)
    if (!(await listTermsEvidence(d.db, owner, [lic.id])).length) return finishEarly("LICENCE_APPROVAL_REQUIRED");
    const domains = parseAllowlist(inst.config["allowed_domains"]); if (!domains) return finishEarly("BAD_ALLOWLIST");
    const egress = (d.egressFor ?? ((a) => strictEgress(a)))(domains);
    const valid = validateRules(version.rules, (u) => egress.check(u), { browserAllowed: domains.every((x) => !x.startsWith("*.")) });
    if (!valid.ok) return finishEarly("RULES_INVALID"); // stored rules are re-validated before every run (defence in depth)
    const rules: WebRules = valid.rules;
    const started = await startCollectionRun(d.db, owner, { instanceId: inst.id, sourceId: WEB_SOURCE_ID, idempotencyKey: `webjob:${jobId}:${job.attemptCount}`, trigger: job.trigger === "SCHEDULE" ? "SCHEDULE" : "MANUAL" });
    runId = started?.run.id ?? null;
    const known = new Map<string, KnownPage>((await knownWebPages(d.db, owner, inst.id)).map((k) => [k.urlSha256, { url: k.url, etag: k.etag, lastModified: k.lastModified, contentSha256: k.contentSha256, evidenceId: k.evidenceId, firstSeenAt: k.firstSeenAt }]));
    // Phase 3 / 3.1: one crawl per domain at a time across every worker process, whatever source (and owner) the job belongs to, so two sources on one site never add up their request rates
    const lockPool = d.domainLockPool === undefined ? poolOf(d.db) : d.domainLockPool;
    const result = await withDomainLocks(domains, () => crawl({ rules, egress, known, now, limits: { ...d.limits, jobTimeoutMs: timeoutMs }, ...(d.browser ? { browser: d.browser } : {}) }), () => log.info("web.crawl.waiting_for_domain", { domains: domains.length }),
      lockPool ? { pool: lockPool, waitMs: d.domainWaitMs ?? timeoutMs } : null);
    const keywords = String(inst.config["keywords"] ?? "").split(",").map((k) => k.trim().toLowerCase()).filter(Boolean).slice(0, 20);
    const a = assessCrawl({ result, rules, ruleVersion: version.version, rulesSha256: version.rulesSha256 || rulesSha256(rules), baseline: (version.baseline as Baseline | null) ?? null, keywords, now: now(), sourceId: inst.id, jobId, attempt: job.attemptCount, checkUrl: (u) => egress.check(u).ok });

    // evidence: through the existing ledger, one item at a time; a page that changed after it became evidence is recorded, never re-ingested or overwritten
    const host = (() => { try { return new URL(rules.discovery.startUrls[0] as string).hostname; } catch { return "site"; } })(), sourceName = `web:${host}`;
    const pageStatus = new Map<number, { status: string; reason: string | null; evidenceId: string | null }>(), links: Array<{ evidenceId: string; outcome: "INSERTED" | "DUPLICATE" }> = [];
    const annotated = { rows: 0, mentions: 0, failed: 0 };
    let inserted = 0, duplicates = 0, changed = 0;
    for (const c of a.candidates) {
      const prev = result.items.find((i) => i.pageIndex === c.pageIndex)?.previous ?? null;
      if (prev?.evidenceId) { changed++; pageStatus.set(c.pageIndex, { status: "CHANGED_AFTER_EVIDENCE", reason: null, evidenceId: prev.evidenceId }); continue; }
      const r = await ingestOne(d.db, { sourceName, item: c, provenance: { ...c.provenance, provenance: egress.provenance } });
      if (r.outcome === "REJECTED") { pageStatus.set(c.pageIndex, { status: "REJECTED", reason: "LEDGER_REJECTED", evidenceId: null }); a.rejected.push({ pageIndex: c.pageIndex, ref: c.url.slice(0, 120), reason: "LEDGER_REJECTED" }); continue; }
      if (r.outcome === "INSERTED") inserted++; else duplicates++;
      if (r.evidenceId) links.push({ evidenceId: r.evidenceId, outcome: r.outcome });
      // Phase 3 (Part D): a NEW evidence row is annotated (entities, event, event type) with the existing entity layer; best effort, the evidence is already stored either way
      if (r.outcome === "INSERTED" && r.evidenceId && d.annotate !== false) { try { const an = await annotateNewsEvidence(d.db as never, r.evidenceId); annotated.mentions += an.mentions; annotated.rows++; } catch (e) { annotated.failed++; log.warn("web.evidence.annotate_failed", { ...describeErrorSafely(e) }); } }
      pageStatus.set(c.pageIndex, { status: r.outcome === "INSERTED" ? "EVIDENCE_NEW" : "EVIDENCE_DUPLICATE", reason: null, evidenceId: r.evidenceId });
    }
    for (const rj of a.rejected) if (!pageStatus.has(rj.pageIndex)) pageStatus.set(rj.pageIndex, { status: "REJECTED", reason: rj.reason, evidenceId: null });
    for (const it of result.items) if (!pageStatus.has(it.pageIndex)) pageStatus.set(it.pageIndex, { status: "NOT_RELEVANT", reason: null, evidenceId: null });

    // provenance of every fetch (append-only)
    const obs: ObservationInput[] = result.pages.map((p: PageRecord, i) => {
      const ps = pageStatus.get(i), prev = known.get(urlKey(p.url)) ?? null;
      const status = ps?.status ?? (p.status === "EXTRACTED" ? "REJECTED" : p.status);
      const evidenceId = ps?.evidenceId ?? ((p.status === "UNCHANGED" || p.status === "NOT_MODIFIED") ? (prev?.evidenceId ?? null) : null);
      const fields: Record<string, unknown> = {}; if (p.extraction) { fields["found"] = p.extraction.structure.found; fields["from"] = Object.fromEntries(Object.entries(p.extraction.fields).filter(([k]) => k !== "metadata").map(([k, v]) => [k, (v as { from: number }).from])); if (p.extraction.structure.skeletonSha256) fields["skeleton"] = p.extraction.structure.skeletonSha256.slice(0, 16); }
      if (p.linksFound !== undefined) fields["links"] = p.linksFound; if (p.itemsFound !== undefined) fields["items"] = p.itemsFound;
      return { instanceId: inst.id, jobId, runId, attempt: job.attemptCount, url: recordableUrl(p.url), urlSha256: urlKey(p.url), kind: p.kind, fetchedAt: p.fetchedAt, httpStatus: p.httpStatus, bodySha256: p.bodySha256, contentSha256: p.extraction?.contentSha256 ?? null, bytes: p.bytes, etag: p.etag, lastModified: p.lastModified, ruleVersion: version.version, extractorVersion: EXTRACTOR_VERSION, status: status === "EXTRACTED" ? "REJECTED" : status, reason: ps?.reason ?? (p.reason && /^[A-Z0-9_]{2,60}$/.test(p.reason) ? p.reason : null), newsEvidenceId: evidenceId, publishedAt: p.extraction?.publishedAt ?? null, fields, durationMs: p.durationMs };
    });
    await recordObservations(d.db, owner, obs);

    // the collection run (existing ledger)
    const failedPages = result.pages.filter((p) => ["FETCH_FAILED", "POLICY_BLOCKED", "ACCESS_DENIED", "BLOCKED_BY_SITE", "RATE_LIMITED", "ROBOTS_DISALLOWED", "EXTRACTION_FAILED"].includes(p.status) && p.kind !== "ARTICLE" || (p.kind === "ARTICLE" && ["FETCH_FAILED", "POLICY_BLOCKED", "ROBOTS_DISALLOWED", "ACCESS_DENIED", "BLOCKED_BY_SITE", "RATE_LIMITED"].includes(p.status)));
    const errors = [...a.rejected.map((r) => ({ ref: r.ref, reason: r.reason })), ...failedPages.map((p) => ({ ref: p.url.slice(0, 120), reason: p.reason && /^[A-Z0-9_]{2,60}$/.test(p.reason) ? p.reason : p.status }))];
    if (runId) {
      await addCollectionItems(d.db, owner, runId, links); await addIngestErrors(d.db, owner, runId, errors);
      const accepted = inserted + duplicates, blocked = ["ROBOTS_DISALLOWED", "ACCESS_DENIED", "BLOCKED_BY_SITE", "POLICY_BLOCKED"].includes(a.outcome);
      const runStatus = blocked ? "BLOCKED" : accepted > 0 ? (a.rejected.length ? "PARTIAL" : "SUCCEEDED") : a.outcome === "NO_NEW_ITEMS" ? "SUCCEEDED" : "FAILED";
      await finishCollectionRun(d.db, owner, runId, { status: runStatus, fetched: result.items.length, inserted, duplicates, rejected: a.rejected.length, errorCode: runStatus === "SUCCEEDED" || runStatus === "PARTIAL" ? null : a.outcome.slice(0, 60), provenance: accepted > 0 ? egress.provenance : "UNAVAILABLE" });
    }
    const stats = { ...result.stats, inserted, duplicates, annotated: annotated.rows, entityMentions: annotated.mentions, annotationFailures: annotated.failed, changedAfterEvidence: changed, rejected: a.rejected.length, notRelevant: a.notRelevant, holdDetail: a.structure.detail, skeletonChanged: a.structure.skeletonChanged, robots: result.robots.map((r) => r.reason).slice(0, 5), feedHint: !!result.feedHint };
    const success = ["SUCCEEDED", "PARTIAL", "NO_NEW_ITEMS", "BYTE_BUDGET"].includes(a.outcome), freqMin = Math.max(30, Number(inst.config["frequency_minutes"] ?? 60) || 60);
    const nextDueAt = a.hold ? null : new Date(now().getTime() + freqMin * 60_000);
    let outcome: WebJobOutcome = "completed";
    if (a.permanent || a.retryable) {
      const res = await failCrawlJob(d.db, owner, jobId, workerId, { code: a.outcome, outcome: a.outcome, permanent: a.permanent, delayMs: computeRetryDelayMs(job.attemptCount, d.random, d.retryPolicy ?? RETRY), stats, runId });
      outcome = res === null ? "lease_lost" : res === "DEAD_LETTER" ? "dead_lettered" : "retry_scheduled";
    } else if (!(await completeCrawlJob(d.db, owner, jobId, workerId, { outcome: a.outcome, stats, runId }))) outcome = "lease_lost";
    await recordJobOnSource(d.db, owner, inst.id, { success, hold: a.hold, holdDetail: a.hold ? (a.structure.detail ?? a.outcome).slice(0, 60) : null, jobId, nextDueAt: outcome === "retry_scheduled" ? new Date(now().getTime() + freqMin * 60_000) : nextDueAt, failureBaseMinutes: freqMin }); // Phase 3: failures back off (×2 each, ≤ 24 h)
    // the connection's health dimensions and its activity log (existing control plane)
    const accepted = inserted + duplicates, ingestion = accepted > 0 ? "RECEIVING" : success ? inst.ingestionState : (inst.ingestionState === "RECEIVING" ? "DELAYED" : inst.ingestionState);
    const quality = a.hold === "STRUCTURE_CHANGED" || a.hold === "EXTRACTION_FAILING" ? "INVALID" : a.rejected.length > accepted && a.rejected.length > 0 ? "DEGRADED" : success ? "OK" : inst.qualityState;
    await updateIntegrationInstance(d.db, owner, inst.id, { dims: { ingestionState: ingestion as never, qualityState: quality as never }, errorCode: success ? null : a.outcome.slice(0, 60), ...(accepted > 0 ? { dataAt: now() } : {}),
      events: [{ kind: `WEB_CRAWL_${a.outcome}`.slice(0, 41), dimension: "INGESTION", from: inst.ingestionState, to: ingestion, detail: { jobId, inserted, duplicates, rejected: a.rejected.length, pages: result.stats.pagesFetched, hold: a.hold }, actor: "system:web-intel" }] });
    await audit(d.db, owner, a.hold ? "WEB_SOURCE_HELD" : "WEB_CRAWL_FINISHED", inst.id, { jobId, outcome: a.outcome, inserted, duplicates, rejected: a.rejected.length, hold: a.hold, attempt: job.attemptCount });
    log.info("web.crawl.done", { outcome: a.outcome, jobResult: outcome, inserted, duplicates, changed, rejected: a.rejected.length, pages: result.stats.pagesFetched, requests: result.stats.requests, bytes: result.stats.bytes, durationMs: result.stats.durationMs, hold: a.hold });
    return outcome;
  } catch (e) {
    // an unexpected failure (database, programming error): the attempt fails with backoff; the run row, if any, is closed as FAILED with a fixed code
    if (runId) await finishCollectionRun(d.db, owner, runId, { status: "FAILED", fetched: 0, inserted: 0, duplicates: 0, rejected: 0, errorCode: e instanceof DomainBusyError ? "DOMAIN_BUSY" : "WORKER_ERROR", provenance: "UNAVAILABLE" }).catch(() => undefined);
    const res = await failCrawlJob(d.db, owner, jobId, workerId, { code: (e as { code?: string })?.code && /^[A-Za-z0-9_]{1,40}$/.test(String((e as { code?: string }).code)) ? String((e as { code?: string }).code) : (e instanceof Error ? e.name : "Error"), outcome: e instanceof DomainBusyError ? "DOMAIN_BUSY" : "WORKER_ERROR", permanent: false, delayMs: computeRetryDelayMs(job.attemptCount, d.random, d.retryPolicy ?? RETRY), stats: {}, runId }).catch(() => null);
    log.warn("web.crawl.failed", { result: res, ...describeErrorSafely(e) });
    return res === "DEAD_LETTER" ? "dead_lettered" : res === "FAILED" ? "retry_scheduled" : "lease_lost";
  } finally { clearInterval(renew); }
}

/** Writes ONE item to the evidence ledger through the existing `ingestNewsItems` (validation, dedupe by source + URL), and returns the evidence row's id. */
async function ingestOne(db: Db, o: { sourceName: string; item: { url: string; headline: string; bodyExcerpt: string | null; publishedAt: string; dedupeKey: string }; provenance: Record<string, unknown> }): Promise<{ outcome: "INSERTED" | "DUPLICATE"; evidenceId: string | null } | { outcome: "REJECTED" }> {
  const item: NormalizedNewsItem = { sourceName: o.sourceName, sourceTier: "D", sourceUrl: o.item.url, headline: o.item.headline, ...(o.item.bodyExcerpt ? { bodyExcerpt: o.item.bodyExcerpt } : {}), sourceTimestamp: new Date(o.item.publishedAt), rawPayload: o.provenance };
  const provider: NewsProvider = { providerName: o.sourceName, sourceTier: "D", getHealth: async () => ({ providerName: o.sourceName, providerType: "news", status: "healthy", checkedAt: new Date() }) as never, fetchLatest: async () => [item] };
  const s = await ingestNewsItems(db as never, provider, {});
  if (s.rejectedInvalid > 0) return { outcome: "REJECTED" };
  const q = db as unknown as { select: (c: unknown) => { from: (t: unknown) => { innerJoin: (t: unknown, on: unknown) => { where: (w: unknown) => Promise<Array<{ id: string }>> } } } };
  const rows = await q.select({ id: schema.newsEvidence.id }).from(schema.newsEvidence).innerJoin(schema.newsSources, eq(schema.newsSources.id, schema.newsEvidence.newsSourceId)).where(and(eq(schema.newsSources.name, o.sourceName), eq(schema.newsEvidence.dedupeHash, o.item.dedupeKey)));
  return { outcome: s.inserted > 0 ? "INSERTED" : "DUPLICATE", evidenceId: rows[0]?.id ?? null };
}

export interface WebLoopOptions { db: Db; logger: StructuredLogger; queue: Pick<Queue, "add">; now?: () => Date; batch?: number; redeliverSeconds?: number }
export interface WebLoopSummary { skipped?: string; scheduled: number; leasesRecovered: number; deadLettered: number; enqueued: number; enqueueFailed: number }
/** One pass: create the jobs of sources whose time has come, recover leases of dead workers, and (re-)queue every due job. Does nothing while intake is disabled or the kill switch is on. */
export async function webCrawlPass(o: WebLoopOptions): Promise<WebLoopSummary> {
  const s: WebLoopSummary = { scheduled: 0, leasesRecovered: 0, deadLettered: 0, enqueued: 0, enqueueFailed: 0 };
  const refusal = await evaluateSafety("intake", "worker.web_crawl_loop"); if (refusal) { o.logger.warn("web.loop.skipped", { reason: refusal.reason }); return { ...s, skipped: refusal.reason }; }
  for (const due of await webDueSources(o.db, o.batch ?? 50)) {
    try {
      const v = await approvedRuleVersion(o.db, due.ownerId, due.instanceId); if (!v) continue;
      const r = await createCrawlJob(o.db, due.ownerId, { instanceId: due.instanceId, ruleVersionId: v.id, trigger: "SCHEDULE", idempotencyKey: `sched:${due.instanceId.slice(0, 8)}:${Math.floor(Date.parse(due.dueAt) / 60_000)}` });
      if (r.created) s.scheduled++;
    } catch (e) { o.logger.warn("web.loop.schedule_failed", { instanceId: due.instanceId, ...describeErrorSafely(e) }); }
  }
  for (const r of await webReconcile(o.db, { redeliverSeconds: o.redeliverSeconds ?? 120, limit: o.batch ?? 100 })) {
    if (r.action === "LEASE_RECOVERED") { s.leasesRecovered++; o.logger.warn("web.loop.lease_recovered", { jobId: r.jobId, attempt: r.attempt }); continue; }
    if (r.action === "DEAD_LETTERED") { s.deadLettered++; o.logger.error("web.loop.dead_lettered", { jobId: r.jobId, attempt: r.attempt, errorCode: "lease_expired" }); continue; }
    try {
      await o.queue.add(WEB_CRAWL_QUEUE, { jobType: "web_crawl", jobId: r.jobId, ownerId: r.ownerId } satisfies WebCrawlJobData, { jobId: WEB_BULL_JOB_ID(r.jobId, r.attempt, (o.now?.() ?? new Date()).getTime()), attempts: 1, removeOnComplete: 1000, removeOnFail: 1000 });
      await markCrawlJobEnqueued(o.db, r.ownerId, r.jobId); s.enqueued++;
    } catch (e) { s.enqueueFailed++; o.logger.warn("web.loop.enqueue_failed", { jobId: r.jobId, ...describeErrorSafely(e) }); }
  }
  return s;
}
export function startWebCrawlLoop(o: WebLoopOptions & { intervalMs: number; tick?: <T>(name: string, intervalMs: number, fn: () => Promise<T>) => Promise<T | undefined> }): { stop: () => void } {
  let running = false; const tick = o.tick ?? (<T>(_n: string, _i: number, fn: () => Promise<T>) => fn());
  const timer = setInterval(() => { if (running) return; running = true; void tick("web_crawl_loop", o.intervalMs, () => webCrawlPass(o).then((r) => { if (r.scheduled + r.enqueued + r.leasesRecovered + r.deadLettered + r.enqueueFailed > 0) o.logger.info("web.loop.pass", { ...r }); return r; }).catch((e: unknown) => { o.logger.error("web.loop.failed", describeErrorSafely(e)); throw e; })).catch(() => undefined).finally(() => { running = false; }); }, o.intervalMs);
  timer.unref(); return { stop: () => clearInterval(timer) };
}
/** Releases a claimed job back to PENDING (used when a safety refusal arrives after the claim). */
export const releaseWebJob = (db: Db, owner: string, jobId: string, workerId = WEB_WORKER_ID): Promise<boolean> => releaseCrawlJob(db, owner, jobId, workerId);
