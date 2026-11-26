/** Web Intelligence through the REAL relay handlers with a fetch double for the backend: strict bodies (rebuilt upstream), stripped responses, reads, refusals passed through, origin/CSRF enforced. */
import { describe, expect, it } from "vitest";
import { relay, relayWrite } from "./handlers";
import { WindowCounter } from "./throttle";
import { WEB_RELAY_SCHEMAS, WEB_WRITE_BODIES } from "./schemas.web";
import { CSRF, ORIGIN, cfgHost, fakeFetch, sessionCookie } from "@/test/helpers";

const SID = "11111111-1111-4111-8111-111111111111", JID = "22222222-2222-4222-8222-222222222222", VID = "33333333-3333-4333-8333-333333333333", KEY = "idem-0123456789abcdef", T = "2026-11-20T10:00:00.000Z";
const HDR = { cookie: sessionCookie, origin: ORIGIN, "content-type": "application/json", "x-csrf-token": CSRF, "sec-fetch-site": "same-origin" };
const seg = (p: string): string[] => p.split("/").filter(Boolean);
const write = (path: string, body: unknown, answer: () => { status: number; body?: unknown }, headers: Record<string, string> = HDR) => { const f = fakeFetch(answer); return relayWrite(new Request(`${ORIGIN}/api/session${path}`, { method: "POST", headers, body: JSON.stringify(body) }), seg(path), { cfg: cfgHost(), fetcher: f.fetcher, writes: new WindowCounter({ max: 1000, windowMs: 60_000 }) }).then((res) => ({ res, f })); };
const read = (path: string, answer: () => { status: number; body?: unknown }) => { const f = fakeFetch(answer); return relay(new Request(`${ORIGIN}/api/session${path}`, { headers: { cookie: sessionCookie } }), seg(path), { cfg: cfgHost(), fetcher: f.fetcher }).then((res) => ({ res, f })); };
const job = { id: JID, instanceId: SID, ruleVersionId: VID, trigger: "MANUAL", idempotencyKey: KEY, replayOf: null, status: "PENDING", outcome: null, attemptCount: 0, maxAttempts: 4, availableAt: T, enqueuedAt: null, leaseExpiresAt: null, finishedAt: null, lastError: null, lastRunId: null, stats: {}, createdAt: T, updatedAt: T };
const version = { id: VID, version: 1, status: "DRAFT", rules: { schema: 1 }, rulesSha256: "a".repeat(64), baseline: null, note: null, basedOnVersion: null, createdAt: T, decidedAt: null, decisionNote: null, supersededAt: null, decidedBySelf: false };
const RULES = { schema: 1, discovery: { mode: "LISTING", startUrls: ["https://www.example.org/news/"] }, fetch: { mode: "HTTP" }, extract: { title: [{ from: "css", selector: "h1" }], publishedAt: [{ from: "meta", selector: "article:published_time" }] } };

describe("web intelligence writes", () => {
  it("crawl, propose, decide, preview, resume, retry, cancel and replay reach exactly their routes with rebuilt bodies; a worker's host name or a raw page never comes back", async () => {
    const c = await write(`/web/sources/${SID}/crawl`, { idempotencyKey: KEY }, () => ({ status: 201, body: { job: { ...job, lockedBy: "worker-host:1234", rawHtml: "SHOULD-NOT-PASS" }, created: true, reason: "CREATED", queued: true } }));
    expect(c.res.status).toBe(201); const text = await c.res.text(); expect(text).not.toContain("SHOULD-NOT-PASS"); expect(text).not.toContain("worker-host"); expect(c.f.seen[0]!.url).toBe(`http://api.invalid:3000/web/sources/${SID}/crawl`);
    const p = await write(`/web/sources/${SID}/versions`, { rules: RULES, note: "first" }, () => ({ status: 200, body: { version, baselineCaptured: true, previewStop: null } })); expect(p.res.status).toBe(200); expect(JSON.parse(p.f.seen[0]!.body ?? "{}")).toEqual({ rules: RULES, note: "first" });
    expect((await write(`/web/sources/${SID}/versions/${VID}/decide`, { decision: "APPROVED" }, () => ({ status: 200, body: { version: { ...version, status: "APPROVED" } } }))).f.seen[0]!.url).toContain(`/versions/${VID}/decide`);
    const pv = await write(`/web/sources/${SID}/preview`, { rules: RULES }, () => ({ status: 200, body: { issues: [], result: { stop: null, feedHint: null, robots: [], stats: { requests: 3 }, baseline: {}, pages: [], items: [{ url: "https://www.example.org/a", missing: [], publishedAt: T, publishedProblem: null, fields: { title: { value: "Headline", from: 0 } }, metadata: {}, found: { title: true }, html: "SHOULD-NOT-PASS" }] } } }));
    expect(pv.res.status).toBe(200); expect(await pv.res.text()).not.toContain("SHOULD-NOT-PASS");
    expect((await write(`/web/sources/${SID}/resume`, { note: "checked the listing page" }, () => ({ status: 200, body: { resumed: true, previousHold: "STRUCTURE_CHANGED" } }))).res.status).toBe(200);
    for (const a of ["retry", "cancel"]) expect((await write(`/web/jobs/${JID}/${a}`, {}, () => ({ status: 200, body: { job } }))).f.seen[0]!.url).toBe(`http://api.invalid:3000/web/jobs/${JID}/${a}`);
    expect((await write(`/web/jobs/${JID}/replay`, { idempotencyKey: KEY }, () => ({ status: 201, body: { job: { ...job, trigger: "REPLAY", replayOf: JID }, created: true } }))).res.status).toBe(201);
    const refused = await write(`/web/sources/${SID}/crawl`, { idempotencyKey: KEY }, () => ({ status: 409, body: { error: "CONFLICT", message: "the source is on hold", reasons: ["source_on_hold"] } })); expect(refused.res.status).toBe(409); expect(await refused.res.json()).toMatchObject({ reasons: ["source_on_hold"] });
  });
  it("bodies are strict: bad keys, unknown or identity fields, oversized rules, a bad decision or a non-UUID path are refused with no backend call", async () => {
    const cases: Array<[string, unknown]> = [[`/web/sources/${SID}/crawl`, { idempotencyKey: "short" }], [`/web/sources/${SID}/crawl`, { idempotencyKey: KEY, userId: SID }], [`/web/sources/${SID}/versions`, { rules: { big: "x".repeat(13_000) } }], [`/web/sources/${SID}/versions`, {}],
      [`/web/sources/${SID}/versions/${VID}/decide`, { decision: "MAYBE" }], [`/web/sources/${SID}/preview`, { versionId: "nope" }], [`/web/jobs/${JID}/retry`, { x: 1 }], [`/web/sources/${SID}/resume`, { note: "a\u0000b" }], [`/web/sources/not-a-uuid/crawl`, { idempotencyKey: KEY }]];
    for (const [path, b] of cases) { const r = await write(path, b, () => ({ status: 200, body: {} })); expect([404, 422], `${path} ${JSON.stringify(b).slice(0, 60)}`).toContain(r.res.status); expect(r.f.seen).toHaveLength(0); }
    expect(Object.keys(WEB_WRITE_BODIES).sort()).toEqual(["admin.webGovernance.set", "admin.webRules.decide", "web.cancel", "web.crawl", "web.decide", "web.preview", "web.propose", "web.replay", "web.resume", "web.retry"]);
  });
  it("origin and CSRF are enforced like every other write", async () => {
    for (const h of [{ ...HDR, origin: "https://evil.example" }, { ...HDR, "x-csrf-token": "wrong" }]) { const r = await write(`/web/sources/${SID}/crawl`, { idempotencyKey: KEY }, () => ({ status: 200, body: {} }), h); expect([401, 403]).toContain(r.res.status); expect(r.f.seen).toHaveLength(0); }
  });
});

describe("web intelligence reads", () => {
  it("sources, source, jobs, job and queue are relayed with strict schemas; a malformed answer is never forwarded", async () => {
    const queue = { byStatus: { PENDING: 1 }, oldestDueSeconds: 12, processing: 0, deadLetters: 0, redis: null, note: "n" };
    const row = { id: SID, name: "Site", adminState: "ENABLED", configState: "CONFIGURED", ingestionState: "RECEIVING", qualityState: "OK", connectivityState: "CONNECTED", disconnected: false, lastErrorCode: null, startUrl: "https://www.example.org/news/", allowedDomains: ["www.example.org"], frequencyMinutes: 60, keywords: null, licenceApproved: true, approvedVersion: { id: VID, version: 1, mode: "LISTING", fetchMode: "HTTP" }, draftVersion: null, hold: "NONE", nextDueAt: T, lastSuccessAt: T, lastJob: job, config: { secret: "SHOULD-NOT-PASS" },
      lastTest: { at: T, ok: false, errorCode: "PERMISSION_DENIED", check: "ROBOTS_REFUSED", httpStatus: "403", raw: "SHOULD-NOT-PASS" },
      terms: { status: "APPROVED", approvalId: VID, requestedAt: T, decidedAt: T, decidedBySelf: false, decidedByRef: "abcd1234", decidedBy: "SHOULD-NOT-PASS-full-admin-id", note: "terms allow it", termsUrl: "https://www.example.org/terms", requestedFor: { startUrl: "https://www.example.org/news/", allowedDomains: ["www.example.org"] }, current: { startUrl: "https://www.example.org/news/", allowedDomains: ["www.example.org"] }, matchesCurrent: true, approved: true } };
    const s = await read("/web/sources", () => ({ status: 200, body: { sources: [row], queue, engine: { extractorVersion: "twins-webintel/1", httpAvailable: true, browserAvailable: false, limits: { rpm: 60 } } } })); expect(s.res.status).toBe(200);
    const sBody = await s.res.text(); expect(sBody).not.toContain("SHOULD-NOT-PASS"); expect(sBody).toContain('"check":"ROBOTS_REFUSED"'); expect(sBody).toContain('"decidedByRef":"abcd1234"');
    expect((await read("/web/sources", () => ({ status: 200, body: { sources: [{ ...row, terms: undefined }], queue, engine: { extractorVersion: "x", httpAvailable: true, browserAvailable: false, limits: {} } } }))).res.status).toBeGreaterThanOrEqual(500); // no terms state: never forwarded
    expect((await read(`/web/sources/${SID}/jobs`, () => ({ status: 200, body: { jobs: [job] } }))).res.status).toBe(200);
    expect((await read(`/web/jobs/${JID}`, () => ({ status: 200, body: { job, runs: [], observations: [] } }))).res.status).toBe(200);
    expect((await read("/web/queue", () => ({ status: 200, body: queue }))).res.status).toBe(200);
    expect((await read("/web/sources", () => ({ status: 200, body: { sources: [{ id: 1 }] } }))).res.status).toBeGreaterThanOrEqual(500);
    expect(Object.keys(WEB_RELAY_SCHEMAS)).toEqual(["web.sources", "web.source", "web.versions", "web.jobs", "web.job", "web.queue", "admin.webGovernance.get", "admin.webRules.list"]);
  });
});
