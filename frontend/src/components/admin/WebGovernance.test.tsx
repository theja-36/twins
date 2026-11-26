// @vitest-environment jsdom
/** Website governance (Phase 2, migration 0080) on the administrators' News Source Approvals screen: the owner's policy, the second administrator's rules queue, an outdated terms request and the decision history. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminNewsApprovalsScreen } from "./AdminNewsApprovalsScreen";

vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));
const T = "2026-11-21T10:00:00.000Z", A = "11111111-1111-4111-8111-111111111111", V = "22222222-2222-4222-8222-222222222222", I = "33333333-3333-4333-8333-333333333333";
const policy = (o: Record<string, unknown> = {}) => ({ policy: { requireSecondAdmin: true, version: 1, changeReason: "initial policy (migration 0080)", updatedAt: T, updatedBySelf: false, updatedByRef: null }, isPlatformOwner: false, history: [{ version: 1, requireSecondAdmin: true, changeReason: "initial policy (migration 0080)", changedAt: T, changedBySelf: false, changedByRef: null }], ...o });
const web = (o: Record<string, unknown> = {}) => ({ id: A, instanceId: I, kind: "LICENCE", subject: "web-crawl", permittedInput: { startUrl: "https://www.example.org/news/", allowedDomains: ["www.example.org"], connectionName: "Example news", termsUrl: "https://www.example.org/terms" }, outputMap: {}, maxItems: null, maxCostUsd: null, timeoutSecs: null, status: "PENDING", requestedAt: T, decidedAt: null, note: null, decidedBySelf: false, decidedByRef: null, revokedAt: null, revokedBySelf: false, revokedByRef: null, revocationReason: null, requesterRef: "abcd1234", requestedBySelf: false, site: { name: "Example news", startUrl: "https://www.example.org/news/", allowedDomains: ["www.example.org"], adminState: "DISABLED", disconnected: false }, outdated: false, approvable: true, blockedReason: null, ...o });
const rule = (o: Record<string, unknown> = {}) => ({ id: V, version: 2, status: "DRAFT", rules: { schema: 1 }, rulesSha256: "c".repeat(64), baseline: null, note: null, basedOnVersion: 1, createdAt: T, decidedAt: null, decisionNote: null, supersededAt: null, decidedBySelf: false, decidedByRef: null, createdBySelf: false, siteStartUrl: "https://www.example.org/news/", siteAllowedDomains: ["www.example.org"], stale: false, invalidatedAt: null, invalidatedByRef: null, invalidatedBySelf: false, invalidationReason: null, ownerRef: "abcd1234", ownProposal: false, ownConnection: false, connection: { id: I, name: "Example news", startUrl: "https://www.example.org/news/", allowedDomains: ["www.example.org"], adminState: "DISABLED" }, approvable: true, blockedReason: null, ...o });
interface Post { url: string; body: Record<string, unknown> }
function serve(o: { gov?: unknown; pending?: unknown[]; rules?: unknown[]; history?: unknown[]; evidence?: unknown } = {}) {
  const posts: Post[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: { method?: string; body?: string } = {}) => {
    if (init.method === "POST") { posts.push({ url, body: JSON.parse(init.body ?? "{}") }); return new Response(JSON.stringify(url.endsWith("/admin/web-governance") ? policy({ isPlatformOwner: true, policy: { ...policy().policy, requireSecondAdmin: false, version: 2 } }) : { version: rule({ status: "APPROVED" }), approval: web({ status: "APPROVED" }) }), { status: 200 }); }
    if (url.endsWith("/admin/web-governance")) return new Response(JSON.stringify(o.gov ?? policy()), { status: 200 });
    if (url.endsWith("/admin/web-rules")) return new Response(JSON.stringify({ versions: o.rules ?? [], requireSecondAdmin: true }), { status: 200 });
    if (url.endsWith("/admin/web-terms/history")) return new Response(JSON.stringify({ approvals: o.history ?? [] }), { status: 200 });
    if (url.endsWith("/evidence")) return new Response(JSON.stringify(o.evidence ?? {}), { status: 200 });
    if (url.endsWith("/admin/news-approvals")) return new Response(JSON.stringify({ approvals: o.pending ?? [] }), { status: 200 });
    return new Response("{}", { status: 404 });
  }));
  return posts;
}
const wrap = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}><AdminNewsApprovalsScreen /></QueryClientProvider>);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("the website approval policy", () => {
  it("only the platform owner sees the switch; it needs a reason of at least 10 characters and posts exactly the new value and the reason", async () => {
    serve(); wrap(); const pol = await screen.findByTestId("na-policy");
    expect(pol.textContent).toContain("A second administrator must approve"); expect(pol.textContent).toContain("Only the platform owner changes this."); expect(within(pol).queryByRole("button")).toBeNull();
    cleanup(); vi.unstubAllGlobals();
    const posts = serve({ gov: policy({ isPlatformOwner: true }) }); wrap(); const own = await screen.findByTestId("na-policy"), btn = within(own).getByRole("button", { name: "Allow the requester to approve" });
    expect(btn).toHaveProperty("disabled", true); fireEvent.change(within(own).getByLabelText("Why the policy changes (10 to 500 characters)"), { target: { value: "single operator this week" } }); fireEvent.click(btn);
    await waitFor(() => expect(posts.at(-1)?.url).toBe("/api/session/admin/web-governance")); expect(posts.at(-1)?.body).toEqual({ requireSecondAdmin: false, reason: "single operator this week" });
  });
});

describe("website terms requests", () => {
  it("shows the website now; an OUTDATED request and the administrator's own request (policy) cannot be approved, and the screen says why", async () => {
    serve({ pending: [web({ id: A, outdated: true, approvable: false, blockedReason: "OUTDATED", site: { name: "Example news", startUrl: "https://www.example.org/markets/", allowedDomains: ["www.example.org"], adminState: "DISABLED", disconnected: false } }), web({ id: V, requestedBySelf: true, approvable: false, blockedReason: "SECOND_ADMIN_REQUIRED" })] }); wrap();
    const t = await screen.findByRole("table", { name: "Pending approval requests" }); const rows = within(t).getAllByRole("row").slice(1);
    expect(within(rows[0]!).getByTestId("na-website-now").textContent).toContain("now: https://www.example.org/markets/"); expect(within(rows[0]!).getByTestId("na-outdated").textContent).toBe("OUTDATED");
    expect(within(rows[0]!).getByTestId("na-blocked").textContent).toMatch(/now points at another website/); expect(within(rows[1]!).getByTestId("na-blocked").textContent).toMatch(/second administrator must approve/);
    fireEvent.change(screen.getByLabelText("Note (recorded with the decision)"), { target: { value: "section 4 allows headlines" } });
    for (const r of rows) { expect(within(r).getByRole("button", { name: "Approve web-crawl" })).toHaveProperty("disabled", true); expect(within(r).getByRole("button", { name: "Reject web-crawl" })).toHaveProperty("disabled", false); }
  });
  it("the history shows who approved (kept after a revocation) and who revoked, when and why", async () => {
    serve({ history: [web({ status: "REVOKED", decidedAt: T, decidedBySelf: true, decidedByRef: "bbbb2222", note: "section 4 allows headlines", revokedAt: T, revokedBySelf: false, revokedByRef: "aaaa1111", revocationReason: "the terms page changed", approvable: false, site: null })] }); wrap();
    const t = await screen.findByRole("table", { name: "Website terms decisions" });
    expect(within(t).getByTestId("na-hist-decided").textContent).toMatch(/by you · “section 4 allows headlines”/); expect(within(t).getByTestId("na-hist-revoked").textContent).toMatch(/by administrator aaaa1111 · the terms page changed/);
  });
});

describe("the reviewed terms (0081)", () => {
  const EVI = { id: V, approvalId: A, sourceUrl: "https://www.example.org/terms", termsSha256: "d".repeat(64), termsVersion: "Last updated 1 Oct 2026", reviewedAt: T, recordedAt: T, recordedBySelf: false, recordedByRef: "bbbb2222", chars: 1234 };
  it("the history shows what was reviewed (version, time, SHA-256) and loads the text with its audit references only on request; an approval revoked before 0080 says its approver was never recorded", async () => {
    const fetched: string[] = [];
    serve({ history: [web({ status: "APPROVED", decidedAt: T, decidedByRef: "bbbb2222", note: "section 4 allows headlines", decidedBySource: "RECORDED", evidence: EVI, approvable: false, site: null }), web({ id: V, status: "REVOKED", decidedAt: null, decidedByRef: null, decidedBySource: "NOT_RECORDED", evidence: null, revokedAt: T, revokedByRef: "aaaa1111", revocationReason: "revoked before migration 0080", approvable: false, site: null })],
      evidence: { approval: web({ status: "APPROVED" }), evidence: { ...EVI, termsText: "TERMS OF USE: section 4 permits headline aggregation." }, audit: [{ eventType: "db.approval.approved", at: T, eventHash: "e".repeat(64), chainIndex: 7 }] } });
    const f = globalThis.fetch as unknown as { mock: { calls: Array<[string]> } };
    wrap(); const t = await screen.findByRole("table", { name: "Website terms decisions" }), rows = within(t).getAllByRole("row").slice(1);
    expect(within(rows[0]!).getByTestId("terms-evidence").textContent).toMatch(/version “Last updated 1 Oct 2026”.*by administrator bbbb2222 · 1,234 characters · SHA-256 dddddddddddddddd…/);
    expect(f.mock.calls.some(([u]) => u.endsWith("/evidence"))).toBe(false); // the text is not loaded until asked for
    fireEvent.click(within(rows[0]!).getByRole("button", { name: "Show the reviewed text" }));
    expect((await within(rows[0]!).findByTestId("terms-evidence-text")).textContent).toBe("TERMS OF USE: section 4 permits headline aggregation.");
    expect(f.mock.calls.map(([u]) => u).filter((u) => u.endsWith("/evidence"))).toEqual([`/api/session/admin/web-terms/${A}/evidence`]);
    expect(within(rows[0]!).getByRole("list", { name: "Audit trail of this approval" }).textContent).toContain("db.approval.approved");
    expect(within(rows[1]!).getByTestId("terms-approver-not-recorded").textContent).toMatch(/never recorded/); expect(within(rows[1]!).getByTestId("na-hist-decided").textContent).toBe("");
    fetched.push("done");
  });
});

describe("extraction rules waiting (a second administrator)", () => {
  it("shows the website each draft was written for and the connection's website now; approving posts the decision; a blocked draft says why and only rejecting is offered", async () => {
    const posts = serve({ rules: [rule(), rule({ id: A, version: 3, stale: true, approvable: false, blockedReason: "OUTDATED", connection: { id: I, name: "Moved site", startUrl: "https://www.example.org/markets/", allowedDomains: ["www.example.org"], adminState: "DISABLED" } })] }); wrap();
    const t = await screen.findByRole("table", { name: "Extraction rules waiting" }), rows = within(t).getAllByRole("row").slice(1);
    expect(within(rows[0]!).getByTestId("na-rule-site").textContent).toBe("Example news · version 2 · written for https://www.example.org/news/");
    expect(within(rows[1]!).getByTestId("na-rule-site").textContent).toContain("now https://www.example.org/markets/"); expect(within(rows[1]!).getByTestId("na-rule-blocked").textContent).toMatch(/another website/);
    expect(within(rows[1]!).getByRole("button", { name: "Approve rules version 3 of Moved site" })).toHaveProperty("disabled", true);
    fireEvent.change(screen.getByLabelText("Note for the rules decision (optional)"), { target: { value: "matches the site" } }); fireEvent.click(within(rows[0]!).getByRole("button", { name: "Approve rules version 2 of Example news" }));
    await waitFor(() => expect(posts.at(-1)?.url).toBe(`/api/session/admin/web-rules/${V}/decide`)); expect(posts.at(-1)?.body).toEqual({ decision: "APPROVED", note: "matches the site" });
  });
});
