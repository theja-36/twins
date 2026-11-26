// @vitest-environment jsdom
/** Stage 10.8: Marketplace (trader) and Marketplace Review (admin) against a fetch double for the BFF: honest runtime state, non-installable reasons, approval-gated install, typed run, exact request bodies. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Marketplace } from "./Marketplace";
import { AdminMarketplaceScreen } from "@/components/admin/AdminMarketplaceScreen";

const T = "2026-11-14T10:00:00.000Z", IID = "11111111-1111-4111-8111-111111111111", JID = "22222222-2222-4222-8222-222222222222", SHA = "a3893589d0004010a7c22bf1a68f7c95bbac5443706676a0a335b6f070de6f64";
const ops = (ids: string[]) => ids.map((id) => ({ id, title: id === "sma" ? "Simple moving average" : "Exponential moving average", description: "d" }));
const ref = (approved: boolean) => ({ id: "twins-reference-sma", name: "TWINS reference indicators", summary: "First-party reference module.", category: "INDICATORS", publisher: "TWINS", firstParty: true, sourceUrl: "first-party source in this repository", registry: "first-party", licence: { spdx: null, osiApproved: null, summary: "First-party." }, maintenance: "Maintained with TWINS.", runtime: { id: "alpine-sh", description: "Alpine", image: "alpine@sha256:x" }, runtimeNeeded: "sh", permissions: [{ id: "COMPUTE_TECHNICAL_INDICATORS", description: "Compute indicators." }], requestedPermissions: ["COMPUTE_TECHNICAL_INDICATORS"], network: [], versions: [{ version: "1.0.0", sha256: SHA, sha512Integrity: null, bytes: 3072, artifactUrl: null, source: "first-party-build", operations: ops(["sma"]), releasedAt: null, approval: approved ? { id: JID, decidedAt: T, permissions: ["COMPUTE_TECHNICAL_INDICATORS"] } : null }], installability: "INSTALLABLE", reasons: [], evidence: ["Deterministic tar."], dependencies: [], policyViolations: [] });
const vbt = { ...ref(false), id: "vectorbt", name: "vectorbt", firstParty: false, publisher: "polakowo", registry: "PyPI", licence: { spdx: null, osiApproved: false, summary: "Commons Clause." }, runtime: null, installability: "REJECTED", reasons: ["Licence is not open source (Commons Clause restriction)."], versions: [{ ...ref(false).versions[0]!, version: "1.2.1", source: "registry", operations: [] }] };
const INST = { id: IID, moduleId: "twins-reference-sma", version: "1.0.0", sha256: SHA, approvalId: JID, previousVersion: null, status: "INSTALLED", enabled: true, lastHealth: null, sbom: { format: "twins-sbom/1", component: { name: "twins-reference-sma", version: "1.0.0" }, dependencies: [], files: 3 }, files: [{ path: "run.sh", sha256: SHA, size: 400, executable: true }], createdAt: T, updatedAt: T };
const RUNTIME = { status: "NOT_RUNNING", reportedAt: null, checks: [], engine: null, rootless: null, limits: null, reconcile: null, runnerId: null, detail: "No marketplace runner has reported." };
const POLICY = { grantable: [], neverGranted: ["CREDENTIALS", "ORDER_PLACEMENT", "SHELL"] };
const JOB = { id: JID, installationId: IID, kind: "EXECUTE", status: "SUCCEEDED", targetVersion: null, operation: "sma", result: { output: [null, 11, 12], label: "MODULE_COMPUTED" }, errorCode: null, createdAt: T, startedAt: T, finishedAt: T, attempts: 1, maxAttempts: 3, phase: "FINISHING", lease: null, heartbeatAt: T, recovery: [] as Array<{ at: string; decision: string; code: string | null }> };
const HELD = { ...JOB, id: "33333333-3333-4333-8333-333333333333", kind: "INSTALL", status: "RECOVERY_REQUIRED", operation: null, result: null, errorCode: "VOLUME_IDENTITY_MISMATCH", attempts: 2, recovery: [{ at: T, decision: "RECOVERY_REQUIRED", code: "VOLUME_IDENTITY_MISMATCH" }] };
const QUEUED = { ...JOB, id: "44444444-4444-4444-8444-444444444444", kind: "HEALTH", status: "QUEUED", operation: null, result: null, attempts: 0 };
interface Req { url: string; method: string; body: Record<string, unknown> }
function serve(o: { approved?: boolean; installed?: boolean; runtime?: unknown } = {}) {
  const reqs: Req[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: { method?: string; body?: string } = {}) => {
    reqs.push({ url, method: init.method ?? "GET", body: JSON.parse(init.body ?? "{}") });
    const ok = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s });
    if (init.method === "POST") {
      if (url.endsWith("/marketplace/installations")) return ok({ installation: { ...INST, status: "PENDING", version: null, sha256: null, enabled: false, files: [], sbom: null }, job: { ...JOB, kind: "INSTALL", status: "QUEUED", result: null }, created: true }, 202);
      if (url.endsWith("/jobs")) return ok({ job: { ...JOB, status: "QUEUED", result: null }, created: true }, 202);
      if (url.endsWith("/cancel")) return ok({ job: { ...QUEUED, status: "CANCELLED", errorCode: "CANCELLED_BY_OWNER" } });
      return ok({ approval: { id: JID, moduleId: "twins-reference-sma", version: "1.0.0", artifactSha256: SHA, permissions: [], status: "APPROVED", note: null, decidedBy: "abcd", decidedAt: T, revokedAt: null } });
    }
    if (url.includes("/marketplace/jobs/")) return ok({ job: JOB });
    if (url.includes("/marketplace/installations/")) return ok({ installation: INST, jobs: [JOB, HELD, QUEUED], events: [{ id: JID, event: "INSTALLED", createdAt: T, detail: {} }] });
    if (url.endsWith("/admin/marketplace")) return ok({ modules: [ref(o.approved ?? false), vbt], approvals: [], usage: [], queue: { queued: 1, running: 0, expiredLeases: 1, recoveryRequired: 2, failed24h: 3, succeeded24h: 9, oldestQueuedAt: T, lastHeartbeatAt: T }, runtime: { ...RUNTIME, status: "READY", reportedAt: T, rootless: false, reconcile: { at: T, removed: 1, checked: 4 }, runnerId: "marketplace-runner" }, policy: POLICY });
    if (url.endsWith("/marketplace/modules")) return ok({ modules: [ref(o.approved ?? false), vbt], installations: o.installed ? [INST] : [], runtime: o.runtime ?? RUNTIME, policy: POLICY });
    return ok({}, 404);
  }));
  return reqs;
}
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute("open", ""); };
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute("open"); };
const wrap = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>{ui}</QueryClientProvider>);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Marketplace", () => {
  it("says honestly when no runner is running or the host cannot isolate; nothing is installed by default; never-granted permissions are listed", async () => {
    serve(); wrap(<Marketplace />); await screen.findByRole("table", { name: "Marketplace catalogue" });
    expect(screen.getByText(/RUNTIME NOT RUNNING/)).toBeTruthy(); expect(screen.getByText(/You have no modules installed/)).toBeTruthy(); expect(screen.getByText(/order placement/)).toBeTruthy();
    cleanup(); serve({ runtime: { ...RUNTIME, status: "BLOCKED", checks: [{ id: "rootless", ok: false, detail: "engine is not rootless" }] } }); wrap(<Marketplace />);
    expect(await screen.findByText(/RUNTIME BLOCKED/)).toBeTruthy(); expect(screen.getByText(/rootless \(engine is not rootless\)/)).toBeTruthy();
  });
  it("a rejected module explains why and offers no install; an unapproved version cannot be installed; an approved one posts exactly module, version and key", async () => {
    serve(); wrap(<Marketplace />); fireEvent.click(await screen.findByRole("button", { name: "Review vectorbt" }));
    let d = await screen.findByTestId("module-detail"); expect(within(d).getByText(/Commons Clause restriction/)).toBeTruthy(); expect(within(d).queryByRole("button", { name: /Install/ })).toBeNull();
    cleanup(); serve(); wrap(<Marketplace />); fireEvent.click(await screen.findByRole("button", { name: "Review TWINS reference indicators" }));
    d = await screen.findByTestId("module-detail"); expect((within(d).getByRole("button", { name: "Install TWINS reference indicators 1.0.0" }) as HTMLButtonElement).disabled).toBe(true); expect(within(d).getByText(/must approve an exact version/)).toBeTruthy();
    cleanup(); const reqs = serve({ approved: true }); wrap(<Marketplace />); fireEvent.click(await screen.findByRole("button", { name: "Review TWINS reference indicators" }));
    d = await screen.findByTestId("module-detail"); fireEvent.click(within(d).getByRole("button", { name: "Install TWINS reference indicators 1.0.0" }));
    await waitFor(() => expect(reqs.some((r) => r.method === "POST")).toBe(true)); const p = reqs.find((r) => r.method === "POST")!;
    expect(p.url).toBe("/api/session/marketplace/installations"); expect(Object.keys(p.body).sort()).toEqual(["idempotencyKey", "moduleId", "version"]); expect(p.body).toMatchObject({ moduleId: "twins-reference-sma", version: "1.0.0" });
    expect(await within(d).findByText(/DISABLED until you enable it/)).toBeTruthy();
  });
  it("runs a declared operation with typed numbers and shows the module-computed result; uninstall asks first", async () => {
    const reqs = serve({ approved: true, installed: true }); wrap(<Marketplace />); fireEvent.click(await screen.findByRole("button", { name: "Manage twins-reference-sma" }));
    const m = await screen.findByTestId("module-manage"); fireEvent.change(within(m).getByLabelText(/Values/), { target: { value: "10, 11 12" } }); fireEvent.change(within(m).getByLabelText("Period"), { target: { value: "2" } });
    fireEvent.click(within(m).getByRole("button", { name: "Run in sandbox" }));
    await waitFor(() => expect(reqs.some((r) => r.method === "POST")).toBe(true)); const p = reqs.find((r) => r.method === "POST")!;
    expect(p.url).toBe(`/api/session/marketplace/installations/${IID}/jobs`); expect(p.body).toMatchObject({ kind: "EXECUTE", operation: "sma", input: { period: 2, values: [10, 11, 12] } }); expect(Object.keys(p.body).sort()).toEqual(["idempotencyKey", "input", "kind", "operation"]);
    expect((await within(m).findByTestId("job-output")).textContent).toBe("–, 11.0000, 12.0000"); expect(within(m).getByText(/not market data, not advice/)).toBeTruthy();
    fireEvent.click(within(m).getByRole("button", { name: "Uninstall" })); expect(await screen.findByText(/verifies the cleanup/)).toBeTruthy(); expect(reqs.filter((r) => r.method === "POST")).toHaveLength(1);
  });
  it("a job held for review says why, that a retry will not help and that an administrator must act; only a queued job offers Cancel, which posts an empty body and shows the result only after the backend confirms", async () => {
    const reqs = serve({ approved: true, installed: true }); wrap(<Marketplace />); fireEvent.click(await screen.findByRole("button", { name: "Manage twins-reference-sma" }));
    const t = await screen.findByRole("table", { name: "Jobs" }); await within(t).findByText("HELD FOR REVIEW");
    const text = t.textContent ?? ""; expect(text).toMatch(/Held for review: The runtime holds files under this module's name that belong to something else/); expect(text).toMatch(/Retrying will not help/); expect(text).toMatch(/An administrator must act/); expect(text).toMatch(/Attempt 2 of 3/);
    expect(within(t).getAllByRole("button", { name: /^Cancel/ })).toHaveLength(1);
    fireEvent.click(within(t).getByRole("button", { name: "Cancel HEALTH job" })); await waitFor(() => expect(reqs.some((r) => r.url.endsWith("/cancel"))).toBe(true));
    const p = reqs.find((r) => r.url.endsWith("/cancel"))!; expect(p.url).toBe(`/api/session/marketplace/jobs/${QUEUED.id}/cancel`); expect(p.body).toEqual({});
  });
});

describe("Marketplace Review (admin)", () => {
  it("approves an exact version with the module and version only; non-installable entries show why and cannot be approved", async () => {
    const reqs = serve(); wrap(<AdminMarketplaceScreen />); const t = await screen.findByRole("table", { name: "Catalogue versions" });
    expect(within(t).getByText(/REJECTED: Licence is not open source/)).toBeTruthy(); expect(within(t).queryByRole("button", { name: "Approve vectorbt 1.2.1" })).toBeNull();
    fireEvent.click(within(t).getByRole("button", { name: "Approve TWINS reference indicators 1.0.0" }));
    await waitFor(() => expect(reqs.some((r) => r.method === "POST")).toBe(true)); const p = reqs.find((r) => r.method === "POST")!;
    expect(p.url).toBe("/api/session/admin/marketplace/decisions"); expect(p.body).toEqual({ moduleId: "twins-reference-sma", version: "1.0.0", decision: "APPROVED" });
  });
  it("shows the runner and queue state from the backend: heartbeat, reconciliation, expired leases and jobs held for review, with what to do", async () => {
    serve(); wrap(<AdminMarketplaceScreen />); const ops = await screen.findByTestId("admin-market-ops");
    expect(ops.textContent).toMatch(/1 orphan\(s\) removed of 4 checked/); expect(ops.textContent).toMatch(/engine not rootless/);
    const q = within(ops).getByRole("table", { name: "Marketplace job queue" }); expect(q.textContent).toMatch(/Held for review/);
    expect(within(ops).getByText(/were not repeated because the runtime state was ambiguous/)).toBeTruthy(); expect(within(ops).getByText(/A runner stopped while holding a job/)).toBeTruthy();
  });
});

describe("asynchronous job completion (Stage 10.10, D-05)", () => {
  it("when the runner finishes an uninstall, the module list refreshes and the module disappears (no stale row)", async () => {
    let done = false, moduleReads = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: { method?: string } = {}) => {
      const ok = (b: unknown, st = 200) => new Response(JSON.stringify(b), { status: st });
      if (init.method === "POST") return ok({ job: { ...JOB, kind: "UNINSTALL", status: "QUEUED", operation: null, result: null }, created: true }, 202);
      if (url.includes("/marketplace/jobs/")) { const r = ok({ job: { ...JOB, kind: "UNINSTALL", operation: null, result: done ? { cleanup: { verified: true, containersRemoved: 0, volumesRemoved: 1 } } : null, status: done ? "SUCCEEDED" : "QUEUED" } }); done = true; return r; }
      if (url.includes("/marketplace/installations/")) return ok({ installation: INST, jobs: [], events: [] });
      if (url.endsWith("/marketplace/modules")) { moduleReads++; return ok({ modules: [ref(true)], installations: moduleReads >= 3 ? [] : [INST], runtime: RUNTIME, policy: POLICY }); }
      return ok({}, 404);
    }));
    wrap(<Marketplace />); fireEvent.click(await screen.findByRole("button", { name: "Manage twins-reference-sma" }));
    const m = await screen.findByTestId("module-manage"); fireEvent.click(within(m).getByRole("button", { name: "Uninstall" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Uninstall module?" })).getByRole("button", { name: "Uninstall" }));
    expect(await screen.findByText("You have no modules installed.", {}, { timeout: 6000 })).toBeTruthy();
  }, 10_000);
});

