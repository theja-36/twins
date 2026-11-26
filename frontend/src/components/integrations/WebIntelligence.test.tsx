// @vitest-environment jsdom
/** Web Intelligence inside the Integration Hub (Advanced → Web intelligence). The fetch double stands in for the BFF; every control is asserted to call a real route with the right body; holds are never folded. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebIntelligence, webStatus } from "./WebIntelligence";

vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));

const S = "11111111-1111-4111-8111-111111111111", H = "44444444-4444-4444-8444-444444444444", J = "22222222-2222-4222-8222-222222222222", V = "33333333-3333-4333-8333-333333333333", D = "55555555-5555-4555-8555-555555555555", A = "66666666-6666-4666-8666-666666666666", T = "2026-11-20T10:00:00.000Z";
const job = (o: Record<string, unknown> = {}) => ({ id: J, instanceId: S, ruleVersionId: V, trigger: "MANUAL", idempotencyKey: "k-00000001", replayOf: null, status: "COMPLETED", outcome: "SUCCEEDED", attemptCount: 1, maxAttempts: 4, availableAt: T, enqueuedAt: null, leaseExpiresAt: null, finishedAt: T, lastError: null, lastRunId: null, stats: { inserted: 3, requests: 6, bytes: 20480, durationMs: 4000, pagesFetched: 5 }, createdAt: T, updatedAt: T, ...o });
const SITE = { startUrl: "https://www.example.org/news/", allowedDomains: ["www.example.org"] };
const terms = (o: Record<string, unknown> = {}) => ({ status: "APPROVED", approvalId: A, requestedAt: T, decidedAt: T, decidedBySelf: true, decidedByRef: "abcd1234", note: "terms allow headlines and links", termsUrl: "https://www.example.org/terms", requestedFor: SITE, current: SITE, matchesCurrent: true, approved: true, fetchAllowed: true, fetchRefusal: null, decidedBySource: "RECORDED", evidence: null, ...o });
const TERMS_TEXT = "TERMS OF USE. You may read this site. Automated collection of headlines, links and short excerpts for research is permitted when robots.txt is respected and requests are spaced out. ".repeat(2);
const NO_TERMS = { status: "NONE", approvalId: null, requestedAt: null, decidedAt: null, decidedBySelf: false, decidedByRef: null, note: null, termsUrl: null, requestedFor: null, current: SITE, matchesCurrent: false, approved: false, fetchAllowed: false, fetchRefusal: "TERMS_NOT_APPROVED", decidedBySource: null, evidence: null };
const PASSED = { at: T, ok: true, errorCode: null, check: "REACHED", httpStatus: null };
const row = (o: Record<string, unknown> = {}) => ({ id: S, name: "RBI notes", adminState: "ENABLED", configState: "CONFIGURED", ingestionState: "RECEIVING", qualityState: "OK", connectivityState: "CONNECTED", disconnected: false, lastErrorCode: null, startUrl: "https://www.example.org/news/", allowedDomains: ["www.example.org"], frequencyMinutes: 60, keywords: null, lastTest: PASSED, terms: terms(), licenceApproved: true, approvedVersion: { id: V, version: 1, mode: "LISTING", fetchMode: "HTTP" }, draftVersion: null, hold: "NONE", nextDueAt: T, lastSuccessAt: T, lastJob: job(), ...o });
const ver = (o: Record<string, unknown> = {}) => ({ id: V, version: 1, status: "APPROVED", rules: { schema: 1, discovery: { mode: "LISTING", startUrls: ["https://www.example.org/news/"], linkSelector: "a[href]", maxArticlesPerRun: 30, recheckHours: 24 }, fetch: { mode: "HTTP" }, extract: { title: [{ from: "meta", selector: "og:title" }], publishedAt: [{ from: "meta", selector: "article:published_time" }] }, metadata: [], validation: { minTitleChars: 10, minBodyChars: 0, maxAgeDays: null }, politeness: { requestsPerMinute: 12, maxConcurrency: 1 } }, rulesSha256: "a".repeat(64), baseline: { found: { title: true } }, note: null, basedOnVersion: null, createdAt: T, decidedAt: T, decisionNote: null, supersededAt: null, decidedBySelf: true, ...o });
const health = { jobs: { COMPLETED: 2 }, outcomes: { SUCCEEDED: 2 }, successRate: 1, avgDurationMs: 4000, p95DurationMs: 5000, pagesFetched: 10, bytes: 40960, requests: 12, evidenceNew: 6, evidenceDuplicate: 0, reasons: [], perDay: [{ day: "2026-11-20", evidence: 6, failed: 0 }], lastSuccessAt: T };
const state = (o: Record<string, unknown> = {}) => ({ instanceId: S, hold: "NONE", holdSince: null, holdJobId: null, holdDetail: null, nextDueAt: T, lastJobAt: T, lastSuccessAt: T, consecutiveFailures: 0, updatedAt: T, ...o });
const src = (o: Record<string, unknown> = {}) => ({ id: S, name: "RBI notes", adminState: "ENABLED", configState: "CONFIGURED", ingestionState: "RECEIVING", qualityState: "OK", connectivityState: "CONNECTED", disconnected: false, lastErrorCode: null, startUrl: "https://www.example.org/news/", allowedDomains: ["www.example.org"], frequencyMinutes: 60, keywords: null, ...o });
interface Post { url: string; body: Record<string, unknown> }
function serve(o: { rows?: unknown[]; detail?: Record<string, unknown>; approvals?: unknown[]; post?: (url: string) => { status: number; json: unknown } | undefined } = {}) {
  const posts: Post[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: { method?: string; body?: string } = {}) => {
    if (init.method === "POST") { posts.push({ url, body: JSON.parse(init.body ?? "{}") }); const r = o.post?.(url) ?? { status: 200, json: { job: job({ status: "PENDING", outcome: null }), created: true, reason: "CREATED", queued: true, version: ver({ status: "DRAFT", version: 2 }), baselineCaptured: true, previewStop: null, resumed: true, previousHold: "STRUCTURE_CHANGED", instance: { id: H } } }; return new Response(JSON.stringify(r.json), { status: r.status }); }
    if (url.endsWith("/web/sources")) return new Response(JSON.stringify({ sources: o.rows ?? [row()], queue: { byStatus: { PENDING: 1, DEAD_LETTER: 1 }, oldestDueSeconds: 120, processing: 0, deadLetters: 1, redis: null, note: "n" }, engine: { extractorVersion: "twins-webintel/1", httpAvailable: true, browserAvailable: false, limits: {} } }), { status: 200 });
    if (url.includes("/web/sources/")) return new Response(JSON.stringify({ source: src(), terms: terms(), licenceApproved: true, versions: [ver()], state: state(), jobs: [job(), job({ id: D, status: "DEAD_LETTER", outcome: "RATE_LIMITED", attemptCount: 4, lastError: "RATE_LIMITED" })], health, defaults: null, ...o.detail }), { status: 200 });
    if (url.includes("/web/jobs/")) return new Response(JSON.stringify({ job: job(), runs: [{ id: A, status: "SUCCEEDED", startedAt: T, finishedAt: T, fetched: 3, inserted: 3, duplicates: 0, rejected: 0, errorCode: null, provenance: "LIVE" }], observations: [{ id: A, jobId: J, runId: A, attempt: 1, url: "https://www.example.org/news/a1.html", kind: "ARTICLE", fetchedAt: T, httpStatus: 200, bodySha256: "b".repeat(64), contentSha256: "c".repeat(64), bytes: 900, etag: null, lastModified: null, ruleVersion: 1, extractorVersion: "twins-webintel/1", status: "EVIDENCE_NEW", reason: null, newsEvidenceId: A, publishedAt: T, fields: {}, durationMs: 20 }] }), { status: 200 });
    if (url.includes("/news/connections/") && url.endsWith("/approvals")) return new Response(JSON.stringify({ approvals: o.approvals ?? [] }), { status: 200 });
    if (url.endsWith("/integrations/instances")) return new Response(JSON.stringify({ instances: [{ id: S, lastTest: { at: T, ok: true, errorCode: null } }] }), { status: 200 });
    return new Response("{}", { status: 404 });
  }));
  return posts;
}
const wrap = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}><WebIntelligence /></QueryClientProvider>);
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute("open", ""); };
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute("open"); };
beforeEach(() => { window.history.replaceState(null, "", "/"); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("the list (simple by default)", () => {
  it("one status per website from server facts, the queue in one line, and Add a website creates a web-crawler connection", async () => {
    const posts = serve({ rows: [row(), row({ id: H, name: "Busy site", hold: "STRUCTURE_CHANGED" })] }); wrap();
    expect(await screen.findByTestId(`web-status-${S}`)).toHaveProperty("textContent", "On"); expect(screen.getByTestId(`web-status-${H}`).textContent).toBe("On hold");
    expect(screen.getByTestId("web-queue").textContent).toMatch(/1 waiting · 0 running · 0 retrying · 1 failed for good/);
    fireEvent.click(screen.getByRole("button", { name: "Add a website" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "SEBI circulars" } }); fireEvent.change(screen.getByLabelText("Start page (https)"), { target: { value: "https://www.sebi.gov.in/circulars/" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(posts.at(-1)?.url).toBe("/api/session/integrations/instances"));
    expect(posts.at(-1)?.body).toEqual({ providerId: "web-crawler", name: "SEBI circulars", config: { start_url: "https://www.sebi.gov.in/circulars/", allowed_domains: "www.sebi.gov.in", frequency_minutes: 60 } });
  });
  it("the status never upgrades: missing approvals, off, disconnected", () => {
    expect(webStatus(row({ licenceApproved: false, terms: NO_TERMS }) as never).text).toBe("Needs terms approval"); expect(webStatus(row({ approvedVersion: null }) as never).text).toBe("Needs approved rules");
    expect(webStatus(row({ licenceApproved: false, terms: terms({ status: "PENDING", approved: false, decidedAt: null }) }) as never).text).toBe("Terms review waiting");
    expect(webStatus(row({ licenceApproved: false, terms: terms({ status: "PENDING", approved: false, matchesCurrent: false }) }) as never).text).toBe("Needs terms approval"); // a request for another website is not "waiting"
    expect(webStatus(row({ adminState: "DISABLED" }) as never).text).toBe("Off"); expect(webStatus(row({ disconnected: true, hold: "BLOCKED_BY_SITE" }) as never).text).toBe("Disconnected");
  });
});

describe("a source", () => {
  it("setup: every unfinished step shows its own action (a failed test does not hide the terms or the rules); the test says which check failed; Turn on waits for the others", async () => {
    const failed = { at: T, ok: false, errorCode: "PERMISSION_DENIED", check: "ROBOTS_REFUSED", httpStatus: "403" };
    serve({ rows: [row({ licenceApproved: false, terms: NO_TERMS, approvedVersion: null, adminState: "DISABLED", lastTest: failed })], detail: { source: src({ adminState: "DISABLED", lastTest: failed }), terms: NO_TERMS, licenceApproved: false, versions: [] } });
    vi.stubGlobal("fetch", ((orig) => vi.fn(async (url: string, init?: { method?: string; body?: string }) => (url.endsWith("/integrations/instances") ? new Response(JSON.stringify({ instances: [{ id: S, lastTest: { at: T, ok: false, errorCode: "PERMISSION_DENIED" } }] }), { status: 200 }) : orig(url, init))))(globalThis.fetch as (u: string, i?: unknown) => Promise<Response>));
    wrap(); fireEvent.click(await screen.findByRole("button", { name: "Open RBI notes" }));
    const setup = await screen.findByTestId("web-setup");
    // Phase 2.1: the terms come first; the test (which contacts the site) waits for them, the rules can be opened, Turn on waits for everything
    for (const b of ["Review the terms", "Open the rules"]) expect(within(setup).getByRole("button", { name: b })).toHaveProperty("disabled", false);
    expect(within(setup).getByRole("button", { name: "Test connection" })).toHaveProperty("disabled", true); expect(setup.textContent).toContain("after the terms are approved");
    expect(within(setup).getAllByRole("listitem")[0]?.textContent).toMatch(/^Website terms approved/);
    expect(within(setup).getByRole("button", { name: "Turn on" })).toHaveProperty("disabled", true); expect(setup.textContent).toContain("after the steps above");
    expect((await screen.findByTestId("web-fetch-refusal")).textContent).toMatch(/contacts this website only after an administrator approves its terms/);
    expect(within(setup).getByTestId("web-test-why").textContent).toBe("The last test failed: the site refused to serve its robots.txt, and TWINS then treats the site as not to be crawled (HTTP 403).");
  });
  it("Phase 3: the overview says how the agents weigh this source's evidence (decided by its domain, not a setting)", async () => {
    serve({ detail: { source: src({ evidenceClass: "OFFICIAL" }) } }); wrap(); fireEvent.click(await screen.findByRole("button", { name: "Open RBI notes" }));
    expect((await screen.findByTestId("web-evidence-class")).textContent).toMatch(/official source.*can add caution, never support a trade; TWINS never infers sentiment/);
    cleanup(); vi.unstubAllGlobals();
    serve({ detail: { source: src() } }); wrap(); fireEvent.click(await screen.findByRole("button", { name: "Open RBI notes" }));
    expect((await screen.findByTestId("web-evidence-class")).textContent).toMatch(/unverified.*context only: they never support, caution or stop a trade/);
  });
  it("terms: the request names the terms page (sent to the licence-request route); TWINS never claims to read it", async () => {
    const posts = serve({ rows: [row({ licenceApproved: false, terms: NO_TERMS })], detail: { terms: NO_TERMS, licenceApproved: false } }); wrap();
    fireEvent.click(await screen.findByRole("button", { name: "Open RBI notes" }));
    const card = await screen.findByTestId("web-terms"); expect(within(card).getByTestId("web-terms-status").textContent).toBe("Not requested"); expect(card.textContent).toContain("https://www.example.org/news/");
    const ask = within(card).getByRole("button", { name: "Request terms review" }); expect(ask).toHaveProperty("disabled", true);
    fireEvent.change(within(card).getByLabelText("Terms page of this website (https)"), { target: { value: "http://www.example.org/terms" } }); expect(ask).toHaveProperty("disabled", true); // https only
    fireEvent.change(within(card).getByLabelText("Terms page of this website (https)"), { target: { value: " https://www.example.org/terms " } }); fireEvent.click(ask);
    await waitFor(() => expect(posts.at(-1)?.url).toBe(`/api/session/news/connections/${S}/licence-request`)); expect(posts.at(-1)?.body).toEqual({ termsUrl: "https://www.example.org/terms" });
  });
  it("terms: approving needs the confirmation and a note of at least 10 characters, and goes to the administrator's decision route", async () => {
    const pending = terms({ status: "PENDING", decidedAt: null, decidedBySelf: false, decidedByRef: null, note: null, approved: false });
    const posts = serve({ rows: [row({ licenceApproved: false, terms: pending })], detail: { terms: pending, licenceApproved: false } }); wrap();
    fireEvent.click(await screen.findByRole("button", { name: "Open RBI notes" }));
    const card = await screen.findByTestId("web-terms"); expect(within(card).getByTestId("web-terms-status").textContent).toBe("Waiting for an administrator");
    expect(within(card).getByRole("link", { name: "https://www.example.org/terms" }).getAttribute("rel")).toContain("noopener");
    fireEvent.click(within(card).getByRole("button", { name: "Approve the terms…" }));
    const dlg = await screen.findByRole("dialog", { name: "Approve the website terms" }), go = within(dlg).getByRole("button", { name: "Approve" });
    expect(go).toHaveProperty("disabled", true);
    fireEvent.click(within(dlg).getByRole("checkbox")); expect(go).toHaveProperty("disabled", true); // a note is still needed
    fireEvent.change(within(dlg).getByLabelText("What you checked (at least 10 characters)"), { target: { value: "too short" } }); expect(go).toHaveProperty("disabled", true);
    fireEvent.change(within(dlg).getByLabelText("What you checked (at least 10 characters)"), { target: { value: "section 4 allows headline aggregation" } }); expect(go).toHaveProperty("disabled", true); // 0081: the reviewed text is needed too
    fireEvent.change(within(dlg).getByLabelText("Terms text you reviewed (200 to 200 000 characters)"), { target: { value: "x".repeat(150) } }); fireEvent.change(within(dlg).getByLabelText("Terms version or date, as the page shows it (or “not stated”)"), { target: { value: "Last updated 1 Oct 2026" } });
    expect(go).toHaveProperty("disabled", true); // fewer than 200 characters
    fireEvent.change(within(dlg).getByLabelText("Terms text you reviewed (200 to 200 000 characters)"), { target: { value: TERMS_TEXT } }); fireEvent.click(go);
    await waitFor(() => expect(posts.at(-1)?.url).toBe(`/api/session/admin/news-approvals/${A}/decide`));
    const body = posts.at(-1)?.body as Record<string, unknown>;
    expect(body).toMatchObject({ decision: "APPROVED", note: "section 4 allows headline aggregation", termsText: TERMS_TEXT, termsVersion: "Last updated 1 Oct 2026" }); expect(Object.keys(body).sort()).toEqual(["decision", "note", "reviewedAt", "termsText", "termsVersion"]);
    expect(Math.abs(Date.parse(body["reviewedAt"] as string) - Date.now())).toBeLessThan(5 * 60_000);
  });
  it("terms: a request made for another website is flagged and can only be rejected; an approval shows who decided and can be revoked", async () => {
    const other = terms({ status: "PENDING", decidedAt: null, note: null, approved: false, matchesCurrent: false, requestedFor: { startUrl: "https://old.example.org/", allowedDomains: ["old.example.org"] } });
    serve({ rows: [row({ licenceApproved: false, terms: other })], detail: { terms: other, licenceApproved: false } }); wrap();
    fireEvent.click(await screen.findByRole("button", { name: "Open RBI notes" }));
    const card = await screen.findByTestId("web-terms"); expect(card.textContent).toMatch(/OUTDATED.*https:\/\/old\.example\.org\/.*now points at https:\/\/www\.example\.org\/news\//s);
    expect(within(card).queryByRole("button", { name: "Approve the terms…" })).toBeNull(); expect(within(card).getByRole("button", { name: "Reject the request…" })).toBeTruthy();
    cleanup(); vi.unstubAllGlobals();
    const posts = serve(); wrap(); fireEvent.click(await screen.findByRole("button", { name: "Open RBI notes" }));
    const ok = await screen.findByTestId("web-terms"); expect(within(ok).getByTestId("web-terms-status").textContent).toBe("Approved"); expect(ok.textContent).toContain("by you · “terms allow headlines and links”");
    fireEvent.click(within(ok).getByRole("button", { name: "Revoke the approval…" })); fireEvent.click(within(await screen.findByRole("dialog", { name: "Revoke the terms approval" })).getByRole("button", { name: "Revoke" }));
    await waitFor(() => expect(posts.at(-1)?.url).toBe(`/api/session/news/connections/${S}/approvals/${A}/revoke`));
  });
  it("0080: under the owner's policy the requester's own terms request shows no Approve; a revocation keeps who approved and records why", async () => {
    const pending = terms({ status: "PENDING", decidedAt: null, decidedBySelf: false, decidedByRef: null, note: null, approved: false, secondAdminRequired: true });
    serve({ rows: [row({ licenceApproved: false, terms: pending })], detail: { terms: pending, licenceApproved: false, secondAdminRequired: true } }); wrap();
    fireEvent.click(await screen.findByRole("button", { name: "Open RBI notes" }));
    const card = await screen.findByTestId("web-terms"); expect(within(card).queryByRole("button", { name: "Approve the terms…" })).toBeNull(); expect(within(card).getByTestId("web-terms-second-admin").textContent).toMatch(/second administrator/);
    expect(within(card).getByRole("button", { name: "Reject the request…" })).toBeTruthy();
    cleanup(); vi.unstubAllGlobals();
    const revoked = terms({ status: "REVOKED", approved: false, decidedBySelf: false, decidedByRef: "bbbb2222", revokedAt: T, revokedBySelf: true, revokedByRef: "aaaa1111", revocationReason: "the terms page changed" });
    serve({ rows: [row({ licenceApproved: false, terms: revoked })], detail: { terms: revoked, licenceApproved: false } }); wrap(); fireEvent.click(await screen.findByRole("button", { name: "Open RBI notes" }));
    const c2 = await screen.findByTestId("web-terms"); expect(c2.textContent).toMatch(/Approved.*by another administrator \(bbbb2222\) · “terms allow headlines and links”/s); expect(within(c2).getByTestId("web-terms-revoked").textContent).toMatch(/by you · the terms page changed/);
    cleanup(); vi.unstubAllGlobals();
    const posts = serve(); wrap(); fireEvent.click(await screen.findByRole("button", { name: "Open RBI notes" }));
    fireEvent.click(within(await screen.findByTestId("web-terms")).getByRole("button", { name: "Revoke the approval…" })); const dlg = await screen.findByRole("dialog", { name: "Revoke the terms approval" });
    fireEvent.change(within(dlg).getByLabelText("Why (recorded with the revocation)"), { target: { value: "the site's terms changed" } }); fireEvent.click(within(dlg).getByRole("button", { name: "Revoke" }));
    await waitFor(() => expect(posts.at(-1)?.url).toBe(`/api/session/news/connections/${S}/approvals/${A}/revoke`)); expect(posts.at(-1)?.body).toEqual({ reason: "the site's terms changed" });
  });
  it("0080: rule versions show the website they were written for; the proposer's own draft cannot be approved under the policy; an outdated draft and an invalidated version say why", async () => {
    const draft = ver({ id: D, version: 2, status: "DRAFT", decidedAt: null, createdBySelf: true, siteStartUrl: "https://www.example.org/news/", siteAllowedDomains: ["www.example.org"] });
    const inval = ver({ status: "INVALIDATED", decidedByRef: "bbbb2222", invalidatedAt: T, invalidatedBySelf: true, invalidationReason: "website changed: https://old.example.org/ -> https://www.example.org/news/", siteStartUrl: "https://old.example.org/" });
    serve({ detail: { versions: [draft, inval], secondAdminRequired: true } }); wrap(); fireEvent.click(await screen.findByRole("button", { name: "Open RBI notes" })); fireEvent.click(await screen.findByRole("tab", { name: "Rules" }));
    const d = await screen.findByTestId("web-draft"); expect(within(d).getByRole("button", { name: "Approve version 2" })).toHaveProperty("disabled", true); expect(screen.getByTestId("web-rules-second-admin").textContent).toMatch(/second administrator/);
    const t = screen.getByRole("table", { name: "Rule versions" }); expect(t.textContent).toMatch(/invalidated/); expect(t.textContent).toMatch(/invalidated .* by you: website changed: https:\/\/old\.example\.org\//); expect(t.textContent).toContain("https://old.example.org/");
    cleanup(); vi.unstubAllGlobals();
    serve({ detail: { versions: [ver({ id: D, version: 2, status: "DRAFT", decidedAt: null, stale: true, siteStartUrl: "https://old.example.org/" })], secondAdminRequired: false } }); wrap(); fireEvent.click(await screen.findByRole("button", { name: "Open RBI notes" })); fireEvent.click(await screen.findByRole("tab", { name: "Rules" }));
    const d2 = await screen.findByTestId("web-draft"); expect(d2.textContent).toMatch(/OUTDATED.*written for https:\/\/old\.example\.org\//s); expect(within(d2).getByRole("button", { name: "Approve version 2" })).toHaveProperty("disabled", true);
  });
  it("a hold is shown in full, never folded; resume asks for what was checked and calls the route", async () => {
    const posts = serve({ rows: [row({ hold: "STRUCTURE_CHANGED" })], detail: { state: state({ hold: "STRUCTURE_CHANGED", holdSince: T, holdJobId: J, holdDetail: "LISTING_HAS_NO_LINKS" }) } }); wrap();
    fireEvent.click(await screen.findByRole("button", { name: "Open RBI notes" }));
    const hold = await screen.findByTestId("web-hold"); await waitFor(() => expect(hold.textContent).toMatch(/listing page/)); expect(hold.textContent).toMatch(/site changed shape.*listing page has no article links.*approved rules were not changed/i); expect(hold.closest("details")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Resume after review" })); const resumeBtn = screen.getByRole("button", { name: "Resume" }) as HTMLButtonElement; expect(resumeBtn.disabled).toBe(true); // Phase 3.1: no resume without a written review
    fireEvent.change(screen.getByLabelText("What you checked (required, at least 10 characters)"), { target: { value: "too short" } }); expect(resumeBtn.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("What you checked (required, at least 10 characters)"), { target: { value: "layout restored" } });
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(posts.at(-1)).toEqual({ url: `/api/session/web/sources/${S}/resume`, body: { note: "layout restored" } }));
  });
  it("overview: Crawl now sends an idempotency key; health facts come from the server", async () => {
    const posts = serve(); wrap(); fireEvent.click(await screen.findByRole("button", { name: "Open RBI notes" }));
    const ov = await screen.findByTestId("web-overview"); expect(ov.textContent).toMatch(/New evidence \(30 days\)6/);
    fireEvent.click(within(ov).getByRole("button", { name: "Crawl now" }));
    await waitFor(() => expect(posts.at(-1)?.url).toBe(`/api/session/web/sources/${S}/crawl`)); expect(String(posts.at(-1)?.body["idempotencyKey"])).toMatch(/^[A-Za-z0-9_.:-]{8,128}$/);
  });
  it("rules: preview on the live site, show the server's issues, save as a new version based on the approved one, and approve a draft", async () => {
    const posts = serve({ detail: { versions: [ver({ id: D, version: 2, status: "DRAFT", decidedAt: null, decidedBySelf: false }), ver()] }, post: (u) => (u.endsWith("/preview") ? { status: 200, json: { issues: [{ path: "discovery.linkSelector", code: "BAD_SELECTOR", message: "this is not a valid CSS selector" }], result: null } } : undefined) }); wrap();
    fireEvent.click(await screen.findByRole("button", { name: "Open RBI notes" })); fireEvent.click(await screen.findByRole("tab", { name: "Rules" }));
    const editor = await screen.findByTestId("web-rule-editor");
    fireEvent.change(within(editor).getByLabelText("Links to follow (CSS selector)"), { target: { value: "a.story[" } });
    fireEvent.click(within(editor).getByRole("button", { name: "Preview on the live site" }));
    expect((await screen.findByTestId("web-rule-issues")).textContent).toMatch(/discovery.linkSelector: this is not a valid CSS selector/);
    expect(posts.at(-1)?.url).toBe(`/api/session/web/sources/${S}/preview`); expect((posts.at(-1)?.body["rules"] as { discovery: Record<string, unknown> }).discovery["linkSelector"]).toBe("a.story[");
    fireEvent.click(within(editor).getByRole("button", { name: "Save as a new version" }));
    await waitFor(() => expect(posts.at(-1)?.url).toBe(`/api/session/web/sources/${S}/versions`)); expect(posts.at(-1)?.body["basedOnVersion"]).toBe(1);
    fireEvent.click(within(screen.getByTestId("web-draft")).getByRole("button", { name: "Approve version 2" }));
    await waitFor(() => expect(posts.at(-1)).toEqual({ url: `/api/session/web/sources/${S}/versions/${D}/decide`, body: { decision: "APPROVED" } }));
  });
  it("crawls: replay a dead-lettered crawl, and every page a crawl fetched is one click away", async () => {
    const posts = serve(); wrap(); fireEvent.click(await screen.findByRole("button", { name: "Open RBI notes" })); fireEvent.click(await screen.findByRole("tab", { name: "Crawls" }));
    const jobs = await screen.findByTestId("web-jobs"); expect(jobs.textContent).toMatch(/The site asked us to slow down/);
    fireEvent.click(within(jobs).getAllByRole("button", { name: "Replay crawl" })[1]!);
    await waitFor(() => expect(posts.at(-1)?.url).toBe(`/api/session/web/jobs/${D}/replay`)); expect(String(posts.at(-1)?.body["idempotencyKey"])).toMatch(/^[A-Za-z0-9_.:-]{8,128}$/);
    fireEvent.click(within(jobs).getAllByRole("button", { name: /^Details/ })[0]!);
    const detail = await screen.findByTestId("web-job-detail"); expect(await within(detail).findByText("https://www.example.org/news/a1.html")).toBeTruthy(); expect(detail.textContent).toMatch(/New evidence/); expect(within(detail).getByTestId("web-job-usage").textContent).toMatch(/6 requests · 20 KB · 4 s · 5 pages/);
  });
});
