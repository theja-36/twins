/** Stage 10.8: the marketplace through the REAL relay. Bodies are rebuilt exactly from strict schemas: no command, package name, path, URL, image, digest, permission or identity can be relayed; responses are stripped to declared fields. */
import { describe, expect, it } from "vitest";
import { relay, relayWrite } from "./handlers";
import { CSRF, ORIGIN, cfgHost, fakeFetch, sessionCookie } from "@/test/helpers";

const KEY = "idem-0123456789abcdef", UID = "11111111-1111-4111-8111-111111111111", T = "2026-11-14T10:00:00.000Z";
const HDR = { cookie: sessionCookie, origin: ORIGIN, "content-type": "application/json", "x-csrf-token": CSRF, "sec-fetch-site": "same-origin" };
const seg = (p: string): string[] => p.split("?")[0]!.split("/").filter(Boolean);
const write = (path: string, body: unknown, answer: () => { status: number; body?: unknown }) => { const f = fakeFetch(answer); return relayWrite(new Request(`${ORIGIN}/api/session${path}`, { method: "POST", headers: HDR, body: JSON.stringify(body) }), seg(path), { cfg: cfgHost(), fetcher: f.fetcher }).then((res) => ({ res, f })); };
const read = (path: string, answer: () => { status: number; body?: unknown }) => { const f = fakeFetch(answer); return relay(new Request(`${ORIGIN}/api/session${path}`, { headers: { cookie: sessionCookie } }), seg(path), { cfg: cfgHost(), fetcher: f.fetcher }).then((res) => ({ res, f })); };
const inst = { id: UID, moduleId: "twins-reference-sma", version: null, sha256: null, approvalId: null, previousVersion: null, status: "PENDING", enabled: false, lastHealth: null, sbom: null, files: [], createdAt: T, updatedAt: T };
const job = { id: UID, installationId: UID, kind: "EXECUTE", status: "SUCCEEDED", targetVersion: null, operation: "sma", result: { output: [null, 2], label: "MODULE_COMPUTED" }, errorCode: null, createdAt: T, startedAt: T, finishedAt: T, attempts: 1, maxAttempts: 3, phase: "FINISHING", lease: null, heartbeatAt: T, recovery: [] };

describe("marketplace relay", () => {
  it("install and lifecycle bodies are rebuilt exactly; a queued job (202) is relayed", async () => {
    const ok = await write("/marketplace/installations", { moduleId: "twins-reference-sma", version: "1.0.0", idempotencyKey: KEY }, () => ({ status: 202, body: { installation: inst, job: { ...job, kind: "INSTALL", status: "QUEUED", result: null }, created: true } }));
    expect(ok.res.status).toBe(202); expect(JSON.parse(ok.f.seen[0]!.body ?? "{}")).toEqual({ moduleId: "twins-reference-sma", version: "1.0.0", idempotencyKey: KEY });
    const ex = await write(`/marketplace/installations/${UID}/jobs`, { kind: "EXECUTE", operation: "sma", input: { period: 2, values: [1, 2] }, idempotencyKey: KEY }, () => ({ status: 202, body: { job, created: true } }));
    expect(ex.res.status).toBe(202); expect(JSON.parse(ex.f.seen[0]!.body ?? "{}")).toEqual({ kind: "EXECUTE", operation: "sma", input: { period: 2, values: [1, 2] }, idempotencyKey: KEY });
    expect((await write(`/marketplace/installations/${UID}/state`, { enabled: true }, () => ({ status: 200, body: { installation: inst } }))).res.status).toBe(200);
  });
  it("cancel takes an empty body only and the job id in the path must be a UUID; a held-for-review job is relayed with its recovery history", async () => {
    const ok = await write(`/marketplace/jobs/${UID}/cancel`, {}, () => ({ status: 200, body: { job: { ...job, status: "CANCELLED", errorCode: "CANCELLED_BY_OWNER" } } })); expect(ok.res.status).toBe(200); expect(JSON.parse(ok.f.seen[0]!.body ?? "{}")).toEqual({});
    for (const b of [{ force: true }, { status: "SUCCEEDED" }, { runnerId: "x" }]) { const r = await write(`/marketplace/jobs/${UID}/cancel`, b, () => ({ status: 200, body: {} })); expect(r.res.status).toBe(422); expect(r.f.seen).toHaveLength(0); }
    const bad = await write("/marketplace/jobs/not-a-uuid/cancel", {}, () => ({ status: 200, body: {} })); expect(bad.res.status).toBeGreaterThanOrEqual(400); expect(bad.f.seen).toHaveLength(0);
    const held = await read(`/marketplace/jobs/${UID}`, () => ({ status: 200, body: { job: { ...job, status: "RECOVERY_REQUIRED", errorCode: "VOLUME_IDENTITY_MISMATCH", recovery: [{ at: T, decision: "RECOVERY_REQUIRED", code: "VOLUME_IDENTITY_MISMATCH", runner: "SHOULD-NOT-PASS" }] } } }));
    expect(held.res.status).toBe(200); const t = await held.res.text(); expect(t).toContain("VOLUME_IDENTITY_MISMATCH"); expect(t).not.toContain("SHOULD-NOT-PASS");
  });
  it("refuses commands, package names, paths, URLs, images, digests, permissions, identities, undeclared operations and non-UUID ids before the backend", async () => {
    const bad: Array<[string, unknown]> = [
      ["/marketplace/installations", { moduleId: "twins-reference-sma", version: "1.0.0", idempotencyKey: KEY, sha256: "a".repeat(64) }],
      ["/marketplace/installations", { moduleId: "twins-reference-sma", version: "latest", idempotencyKey: KEY }],
      ["/marketplace/installations", { moduleId: "pip install evil", version: "1.0.0", idempotencyKey: KEY }],
      ["/marketplace/installations", { moduleId: "twins-reference-sma", version: "1.0.0", idempotencyKey: KEY, image: "ubuntu:latest" }],
      ["/marketplace/installations", { moduleId: "twins-reference-sma", version: "1.0.0", idempotencyKey: KEY, url: "https://evil.example/x.tgz" }],
      ["/marketplace/installations", { moduleId: "twins-reference-sma", version: "1.0.0", idempotencyKey: KEY, userId: UID }],
      [`/marketplace/installations/${UID}/jobs`, { kind: "EXECUTE", operation: "sh", input: { period: 2, values: [1] }, idempotencyKey: KEY }],
      [`/marketplace/installations/${UID}/jobs`, { kind: "EXECUTE", operation: "sma", input: { period: 2, values: [1], argv: ["-c", "id"] }, idempotencyKey: KEY }],
      [`/marketplace/installations/${UID}/jobs`, { kind: "EXECUTE", operation: "sma", input: { period: 2, values: ["1;id"] }, idempotencyKey: KEY }],
      [`/marketplace/installations/${UID}/jobs`, { kind: "SHELL", command: "id", idempotencyKey: KEY }],
      [`/marketplace/installations/${UID}/jobs`, { kind: "UNINSTALL", path: "/", idempotencyKey: KEY }],
      [`/marketplace/installations/${UID}/jobs`, { kind: "UPDATE", version: "1.1.0", permissions: ["NETWORK"], idempotencyKey: KEY }],
      [`/marketplace/installations/${UID}/state`, { enabled: true, permissions: ["SHELL"] }],
      ["/admin/marketplace/decisions", { moduleId: "twins-reference-sma", version: "1.0.0", decision: "APPROVED", sha256: "a".repeat(64) }],
      ["/admin/marketplace/decisions", { moduleId: "twins-reference-sma", version: "1.0.0", decision: "APPROVED", permissions: ["ORDER_PLACEMENT"] }],
    ];
    for (const [p, b] of bad) { const r = await write(p, b, () => ({ status: 200, body: {} })); expect(r.res.status, `${p} ${JSON.stringify(b).slice(0, 80)}`).toBeGreaterThanOrEqual(400); expect(r.f.seen).toHaveLength(0); }
    for (const p of ["/marketplace/installations/not-a-uuid/jobs", "/marketplace/installations/..%2F..%2Fadmin/jobs"]) { const r = await write(p, { kind: "HEALTH", idempotencyKey: KEY }, () => ({ status: 200, body: {} })); expect(r.res.status).toBeGreaterThanOrEqual(400); expect(r.f.seen).toHaveLength(0); }
  });
  it("responses are stripped to declared fields; job output must be numbers", async () => {
    const r = await read(`/marketplace/jobs/${UID}`, () => ({ status: 200, body: { job: { ...job, input: { secret: "SHOULD-NOT-PASS" }, runnerId: "SHOULD-NOT-PASS", stderr: "SHOULD-NOT-PASS" } } }));
    expect(r.res.status).toBe(200); expect(await r.res.text()).not.toContain("SHOULD-NOT-PASS");
    expect((await read(`/marketplace/jobs/${UID}`, () => ({ status: 200, body: { job: { ...job, result: { output: ["<script>"] } } } }))).res.status).toBeGreaterThanOrEqual(500);
    expect((await read("/marketplace/modules?q=x", () => ({ status: 200, body: {} }))).res.status).toBeGreaterThanOrEqual(400);
  });
});
