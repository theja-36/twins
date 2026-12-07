/** Stage 10.4: the Source Manager through the REAL relay handlers with a fetch double for the backend: strict bodies, rebuilt upstream bodies, stripped responses, reads, admin decisions. */
import { describe, expect, it } from "vitest";
import { relay, relayWrite } from "./handlers";
import { WindowCounter } from "./throttle";
import { NEWS_RELAY_SCHEMAS } from "./schemas.news";
import { CSRF, ORIGIN, TOKEN, cfgHost, fakeFetch, sessionCookie } from "@/test/helpers";

const ID = "11111111-1111-4111-8111-111111111111", RID = "22222222-2222-4222-8222-222222222222", AID = "33333333-3333-4333-8333-333333333333", KEY = "idem-0123456789abcdef";
const HDR = { cookie: sessionCookie, origin: ORIGIN, "content-type": "application/json", "x-csrf-token": CSRF, "sec-fetch-site": "same-origin" };
const req = (path: string, body: unknown, headers: Record<string, string> = HDR): Request => new Request(`${ORIGIN}/api/session${path}`, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });
const seg = (p: string): string[] => p.split("/").filter(Boolean);
const write = (path: string, body: unknown, answer: () => { status: number; body?: unknown } | Error, headers?: Record<string, string>) => { const f = fakeFetch(answer); return relayWrite(req(path, body, headers), seg(path), { cfg: cfgHost(), fetcher: f.fetcher, writes: new WindowCounter({ max: 1000, windowMs: 60_000 }) }).then((res) => ({ res, f })); };
const read = (path: string, answer: () => { status: number; body?: unknown }) => { const f = fakeFetch(answer); return relay(new Request(`${ORIGIN}/api/session${path}`, { headers: { cookie: sessionCookie } }), seg(path.split("?")[0] ?? path), { cfg: cfgHost(), fetcher: f.fetcher }).then((res) => ({ res, f })); };
const approval = { id: AID, instanceId: ID, kind: "ACTOR", subject: "u~a", permittedInput: { q: 1 }, outputMap: { title: "t" }, maxItems: 5, maxCostUsd: 0.5, timeoutSecs: 60, status: "PENDING", requestedAt: "2026-11-02T04:00:00.000Z", decidedAt: null, note: null };
const run = { id: RID, instanceId: ID, sourceId: "apify", trigger: "MANUAL", status: "SUCCEEDED", startedAt: "2026-11-02T04:00:00.000Z", finishedAt: null, fetched: 1, inserted: 1, duplicates: 0, rejected: 0, errorCode: null, provenance: "LIVE", externalRunId: "RUN1", actorId: "u~a", costCapUsd: 0.5, estimatedCostUsd: null, actualCostUsd: 0.1 };
const ACTOR = { apifyActor: "u~a", input: { startUrls: [{ url: "https://e.org" }] }, outputMap: { title: "t", url: "u", publishedAt: "p" }, maxItems: 5, maxCostUsd: 0.5, timeoutSecs: 60 };

describe("news writes", () => {
  it("collect: the upstream body is rebuilt, the session token forwarded, a 201 passes through and undeclared (secret-like) fields are stripped", async () => {
    const r = await write(`/news/connections/${ID}/collect`, { idempotencyKey: KEY, apifyActor: "u~a" }, () => ({ status: 201, body: { run: { ...run, token: "SHOULD-NOT-PASS" }, created: true, api_token: "SHOULD-NOT-PASS" } }));
    expect(r.res.status).toBe(201); const text = await r.res.text(); expect(text).not.toContain("SHOULD-NOT-PASS"); const u = r.f.seen[0]!; expect(u.url).toBe(`http://api.invalid:3000/news/connections/${ID}/collect`); expect(u.headers["authorization"]).toBe(`Bearer ${TOKEN}`); expect(JSON.parse(u.body ?? "{}")).toEqual({ idempotencyKey: KEY, apifyActor: "u~a" });
  });
  it("bodies are strict: bad keys, bad actors, unknown fields, identity fields, out-of-range caps, a mapping that names no publication time are refused with no backend call", async () => {
    const cases: Array<[string, unknown]> = [[`/news/connections/${ID}/collect`, { idempotencyKey: "short" }], [`/news/connections/${ID}/collect`, { idempotencyKey: KEY, apifyActor: "../x" }], [`/news/connections/${ID}/collect`, { idempotencyKey: KEY, userId: ID }], [`/news/connections/${ID}/collect`, { idempotencyKey: KEY, extra: 1 }],
      [`/news/connections/${ID}/actor-request`, { ...ACTOR, maxCostUsd: 5000 }], [`/news/connections/${ID}/actor-request`, { ...ACTOR, maxItems: 0 }], [`/news/connections/${ID}/actor-request`, { ...ACTOR, timeoutSecs: 5 }], [`/news/connections/${ID}/actor-request`, { ...ACTOR, outputMap: { title: "t; drop", url: "u", publishedAt: "p" } }], [`/news/connections/${ID}/actor-request`, { ...ACTOR, outputMap: { owner: "x" } }], [`/news/connections/${ID}/actor-request`, { ...ACTOR, owner: ID }],
      [`/news/connections/${ID}/actor-request`, { ...ACTOR, input: { big: "x".repeat(4000) } }], [`/news/connections/${ID}/licence-request`, { x: 1 }], [`/news/connections/${ID}/licence-request`, { termsUrl: "http://www.example.org/terms" }], [`/news/connections/${ID}/licence-request`, { termsUrl: "https://www.example.org/a b" }], [`/news/connections/${ID}/licence-request`, { termsUrl: `https://www.example.org/${"x".repeat(500)}` }], [`/news/connections/${ID}/licence-request`, { termsUrl: "https://www.example.org/terms", userId: ID }], [`/admin/news-approvals/${AID}/decide`, { decision: "MAYBE" }], [`/admin/news-approvals/${AID}/decide`, { decision: "APPROVED", note: "a\u0000b" }], [`/admin/news-approvals/${AID}/decide`, { decision: "APPROVED", userId: ID }]];
    for (const [p, b] of cases) { const r = await write(p, b, () => ({ status: 200, body: {} })); expect(r.res.status, `${p} ${JSON.stringify(b).slice(0, 60)}`).toBe(422); expect(r.f.seen).toHaveLength(0); }
  });
  it("actor request, licence request, revoke, refresh and the admin decision reach exactly their routes; refusals pass through as bounded fields", async () => {
    expect((await write(`/news/connections/${ID}/actor-request`, ACTOR, () => ({ status: 201, body: { approval, created: true } }))).res.status).toBe(201);
    expect((await write(`/news/connections/${ID}/licence-request`, {}, () => ({ status: 201, body: { approval: { ...approval, kind: "LICENCE" }, created: true } }))).res.status).toBe(201);
    // a website's terms request carries the terms page (rebuilt from the parsed value); the deciding administrator leaves the API only as "you" or a short reference
    const lic = await write(`/news/connections/${ID}/licence-request`, { termsUrl: "https://www.example.org/terms" }, () => ({ status: 201, body: { approval: { ...approval, kind: "LICENCE", subject: "web-crawl", decidedBySelf: false, decidedByRef: null, decidedBy: "SHOULD-NOT-PASS" }, created: true } }));
    expect(lic.res.status).toBe(201); expect(JSON.parse(lic.f.seen[0]!.body ?? "{}")).toEqual({ termsUrl: "https://www.example.org/terms" }); expect(await lic.res.text()).not.toContain("SHOULD-NOT-PASS");
    const rv = await write(`/news/connections/${ID}/approvals/${AID}/revoke`, {}, () => ({ status: 200, body: { approval: { ...approval, status: "REVOKED" } } })); expect(rv.res.status).toBe(200); expect(rv.f.seen[0]!.url).toBe(`http://api.invalid:3000/news/connections/${ID}/approvals/${AID}/revoke`);
    expect((await write(`/news/connections/${ID}/runs/${RID}/refresh`, {}, () => ({ status: 200, body: { run } }))).f.seen[0]!.url).toContain(`/runs/${RID}/refresh`);
    const d = await write(`/admin/news-approvals/${AID}/decide`, { decision: "APPROVED", note: "ok" }, () => ({ status: 200, body: { approval: { ...approval, status: "APPROVED" } } })); expect(d.res.status).toBe(200); expect(JSON.parse(d.f.seen[0]!.body ?? "{}")).toEqual({ decision: "APPROVED", note: "ok" });
    // 0081: approving a website's terms carries the reviewed text (up to 200 000 characters: this one route has a larger body limit), its version and when it was read; nothing else passes
    const text = "Terms of use.\n\tSection 4: automated collection of headlines is permitted. ".repeat(2500).slice(0, 199_000);
    const ev = await write(`/admin/news-approvals/${AID}/decide`, { decision: "APPROVED", note: "section 4 allows it", termsText: text, termsVersion: "v3 (1 Oct 2026)", reviewedAt: "2026-11-21T10:00:00.000Z" }, () => ({ status: 200, body: { approval: { ...approval, status: "APPROVED", decidedBySource: "RECORDED", evidence: { id: RID, approvalId: AID, sourceUrl: "https://www.example.org/terms", termsSha256: "a".repeat(64), termsVersion: "v3 (1 Oct 2026)", reviewedAt: "2026-11-21T10:00:00.000Z", recordedAt: "2026-11-21T10:01:00.000Z", recordedBySelf: true, recordedByRef: "abcd1234", chars: text.length, termsText: "MUST NOT PASS" } } } }));
    expect(ev.res.status).toBe(200); expect(JSON.parse(ev.f.seen[0]!.body ?? "{}")).toEqual({ decision: "APPROVED", note: "section 4 allows it", termsText: text, termsVersion: "v3 (1 Oct 2026)", reviewedAt: "2026-11-21T10:00:00.000Z" });
    const back = await ev.res.json(); expect(back.approval.evidence.termsSha256).toBe("a".repeat(64)); expect(JSON.stringify(back)).not.toContain("MUST NOT PASS"); // the text never rides along in a summary
    for (const bad of [{ termsText: "x".repeat(199) }, { termsText: `${"x".repeat(300)}\u0001` }, { termsText: "x".repeat(200_001) }, { termsVersion: "a\nb" }, { reviewedAt: "yesterday" }, { termsUrl: "https://elsewhere.example/terms" }]) {
      const r = await write(`/admin/news-approvals/${AID}/decide`, { decision: "APPROVED", note: "section 4 allows it", ...bad }, () => ({ status: 200, body: {} })); expect(r.res.status, JSON.stringify(bad).slice(0, 60)).toBe(422); expect(r.f.seen).toHaveLength(0);
    }
    const refused = await write(`/news/connections/${ID}/collect`, { idempotencyKey: KEY }, () => ({ status: 409, body: { error: "CONFLICT", message: "the connection is disabled", reasons: ["disabled"] } })); expect(refused.res.status).toBe(409); expect(await refused.res.json()).toMatchObject({ reasons: ["disabled"] });
    expect((await write(`/news/connections/not-a-uuid/collect`, { idempotencyKey: KEY }, () => ({ status: 200, body: {} }))).res.status).toBe(404); // path ids must be UUIDs
  });
  it("origin, CSRF and session are enforced like every other write", async () => {
    for (const h of [{ ...HDR, origin: "https://evil.example" }, { ...HDR, "x-csrf-token": "wrong" }, { "content-type": "application/json", origin: ORIGIN, "x-csrf-token": CSRF, "sec-fetch-site": "same-origin" }]) { const r = await write(`/news/connections/${ID}/collect`, { idempotencyKey: KEY }, () => ({ status: 200, body: {} }), h as Record<string, string>); expect([401, 403]).toContain(r.res.status); expect(r.f.seen).toHaveLength(0); }
  });
});

describe("news reads", () => {
  it("sources, runs, errors, approvals and the admin list are relayed with strict response schemas", async () => {
    const src = { id: "apify", name: "Apify", category: "COLLECTION_SERVICE", provider: "Apify", accessMethod: "x", collector: "APIFY_ACTOR", integrationProviderId: "apify", docUrl: "https://docs.apify.com/api/v2", licence: { status: "UNKNOWN", note: "n" }, permittedUse: "p", restrictions: "r", auth: "API_TOKEN", coverage: { regions: [], topics: [], instruments: "i" }, rateLimit: "r", minFrequencyMinutes: 60, defaultFrequencyMinutes: 360, provenance: "LIVE_WHEN_COLLECTED", allowedHosts: [], approvalRequired: true, paid: true, collectable: true, connections: [], leak: "NOPE" };
    const usage = { runsToday: 0, monthActualUsd: 0, monthReservedUsd: 0, monthCommittedUsd: 0, platformActualUsd: 0, platformReservedUsd: 0, platformRunCapUsd: 5, platformMonthlyCeilingUsd: 100, note: "n" };
    const s = await read("/news/sources", () => ({ status: 200, body: { sources: [src], usage } })); expect(s.res.status).toBe(200); const sj = await s.res.json(); expect(JSON.stringify(sj)).not.toContain("NOPE"); expect(sj.sources[0].licence.status).toBe("UNKNOWN");
    expect((await read(`/news/connections/${ID}/runs`, () => ({ status: 200, body: { runs: [run] } }))).res.status).toBe(200);
    expect((await read(`/news/connections/${ID}/errors`, () => ({ status: 200, body: { errors: [{ runId: RID, at: "2026-11-02T04:00:00.000Z", ref: "#1", reason: "MISSING_TIMESTAMP" }] } }))).res.status).toBe(200);
    expect((await read(`/news/connections/${ID}/approvals`, () => ({ status: 200, body: { approvals: [approval] } }))).res.status).toBe(200);
    const adm = await read("/admin/news-approvals", () => ({ status: 200, body: { approvals: [{ ...approval, requesterRef: "abcd1234" }] } })); expect(adm.res.status).toBe(200); expect((await adm.res.json()).approvals[0].requesterRef).toBe("abcd1234");
    expect((await read("/news/sources", () => ({ status: 200, body: { sources: [{ id: 1 }] } }))).res.status).toBeGreaterThanOrEqual(500); // a malformed backend answer is never forwarded
    expect(Object.keys(NEWS_RELAY_SCHEMAS)).toEqual(["news.sources", "news.actorStore", "news.actorStoreDetail", "news.approvalEvidence", "admin.webTerms.evidence", "news.runs", "news.errors", "news.approvals", "admin.newsApprovals.list", "admin.webTerms.history"]);
  });
});

describe("Telegram and FRED panels through the relay (Stage 10.5)", () => {
  const status = { instanceId: ID, webhook: { state: "REGISTERED", registeredAt: "2026-11-02T04:00:00.000Z", removedAt: null, baseConfigured: true, host: "hooks.example.org" }, intake: { acceptedCount: 1, replayCount: 0, ignoredCount: 0, rejectedCount: 0, lastUpdateAt: null, lastUpdateAgeSeconds: null, health: "WAITING_FOR_FIRST_UPDATE" }, approvedChats: 1, provider: null, liveError: null };
  it("webhook register/remove are exact empty-body writes; the status never carries a secret, reference, URL or token even if the backend returned one", async () => {
    const leaky = { ...status, webhook: { ...status.webhook, url: "https://hooks.example.org/webhooks/telegram/c/abcdef", secret: "SHOULD-NOT-PASS" }, botToken: "SHOULD-NOT-PASS", publicRef: "SHOULD-NOT-PASS" };
    for (const a of ["register", "remove"]) { const r = await write(`/telegram-connections/${ID}/webhook/${a}`, {}, () => ({ status: 200, body: leaky })); expect(r.res.status).toBe(200); const text = await r.res.text(); expect(text).not.toContain("SHOULD-NOT-PASS"); expect(text).not.toContain("webhooks/telegram"); expect(r.f.seen[0]!.url).toBe(`http://api.invalid:3000/telegram-connections/${ID}/webhook/${a}`); expect(JSON.parse(r.f.seen[0]!.body ?? "{}")).toEqual({}); }
    for (const body of [{ x: 1 }, { userId: ID }, { url: "https://evil.example" }]) { const r = await write(`/telegram-connections/${ID}/webhook/register`, body, () => ({ status: 200, body: status })); expect(r.res.status).toBe(422); expect(r.f.seen).toHaveLength(0); }
  });
  it("status and FRED reads are relayed with their query contracts: live is 0/1 only, search text is bounded plain text, series ids are validated; unknown keys are refused before the backend", async () => {
    expect((await read(`/telegram-connections/${ID}/status?live=1`, () => ({ status: 200, body: status }))).res.status).toBe(200);
    expect((await read(`/telegram-connections/${ID}/status?bogus=1`, () => ({ status: 200, body: status }))).res.status).toBeGreaterThanOrEqual(400);
    const ser = { id: "DGS10", title: "t", frequency: "Daily", units: "Percent", seasonalAdjustment: null, observationStart: null, observationEnd: null, lastUpdated: null, popularity: null };
    expect((await read(`/fred-connections/${ID}/search?q=10-year%20treasury&limit=5`, () => ({ status: 200, body: { query: "x", total: 1, series: [ser], tracked: [] } }))).res.status).toBe(200);
    for (const q of ["a", "x%3Cscript%3E", "a%00b", encodeURIComponent("a".repeat(101))]) expect((await read(`/fred-connections/${ID}/search?q=${q}`, () => ({ status: 200, body: {} }))).res.status, q).toBeGreaterThanOrEqual(400);
    expect((await read(`/fred-connections/${ID}/search`, () => ({ status: 200, body: {} }))).res.status).toBeGreaterThanOrEqual(400); // q is required
    const fr = { state: "FRESH", ageDays: 1, toleranceDays: 5, latestObservation: "2026-11-12", basis: "b" };
    expect((await read(`/fred-connections/${ID}/series?series=DGS10`, () => ({ status: 200, body: { series: ser, observations: [{ date: "2026-11-12", value: null, missing: true }], freshness: fr, tracked: false } }))).res.status).toBe(200);
    expect((await read(`/fred-connections/${ID}/observations?series=DGS10&limit=24`, () => ({ status: 200, body: { seriesId: "DGS10", observations: [], freshness: fr, provenance: "UNAVAILABLE", source: "FRED" } }))).res.status).toBe(200);
    expect((await read(`/fred-connections/${ID}/series`, () => ({ status: 200, body: {} }))).res.status).toBeGreaterThanOrEqual(400);
  });
  it("FRED collect: strict body, a created run passes through with undeclared fields stripped", async () => {
    const ok = await write(`/fred-connections/${ID}/collect`, { idempotencyKey: KEY }, () => ({ status: 201, body: { run: { ...run, apiKey: "SHOULD-NOT-PASS" }, created: true } })); expect(ok.res.status).toBe(201); expect(await ok.res.text()).not.toContain("SHOULD-NOT-PASS");
    for (const b of [{}, { idempotencyKey: "short" }, { idempotencyKey: KEY, extra: 1 }, { idempotencyKey: KEY, series: "X" }]) expect((await write(`/fred-connections/${ID}/collect`, b, () => ({ status: 200, body: {} }))).res.status).toBe(422);
  });
});
