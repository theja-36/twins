/** Stage 09.6: the four administrator observability reads through the REAL relay handler, with a fetch double for the backend (shapes proved by the backend integration test adminObservability.test.ts). */
import { describe, expect, it } from "vitest";
import { relay } from "./handlers";
import { cfgHost, fakeFetch, get, sessionCookie, TOKEN } from "@/test/helpers";

const ID = "11111111-1111-4111-8111-111111111111", T = "2026-11-13T12:55:35.494Z";
const Q = { name: "signal_queue", available: true, counts: { waiting: 1, active: 0, delayed: 0, failed: 2, completed: 9 }, workers: 1, newestJobAt: T, newestFailedAt: null };
const BODIES: Record<string, unknown> = {
  "/admin/notifications?limit=100": { notifications: [{ id: "ctl:KILL_SWITCH_ACTIVE:2", at: T, kind: "safety_control", severity: "critical", title: "KILL_SWITCH_ACTIVE is ON", detail: "operator reason" }], unavailableSources: ["approval"], note: "System events from audited tables; not the Telegram alert history." },
  "/admin/observability": { asOf: T, queues: [Q, { name: "market_queue", available: false }] },
  "/admin/audit?limit=50": { limit: 50, events: [{ id: ID, at: T, eventType: "auth.login", entityType: "user", entityId: ID, actorType: "user", actorId: ID, chainIndex: 488, hashPrefix: "115ab1b77638" }] },
  "/admin/data-sources": { asOf: T, telegram: { available: true, lastMessageAt: null, lastMessageAgeSeconds: null, messagesLast24h: 0 }, intakeOutbox: { available: true, pending: 0, deadLetter: 0, oldestPendingAt: null, oldestPendingAgeSeconds: null }, scans: { available: true, recent: [{ id: ID, kind: "TEST", status: "RUNNING", dataSource: "LIVE", startedAt: T, completedAt: null, candidateCount: 0, errorKind: null, ageSeconds: -5 }] } },
};
const rel = (path: string, headers: Record<string, string> = { cookie: sessionCookie }) => get(`/api/session${path}`, headers);
const seg = (p: string): string[] => p.split("?")[0]!.split("/").filter(Boolean);
const run = (path: string, body: unknown, status = 200) => { const f = fakeFetch(() => ({ status, body })); return relay(rel(path), seg(path), { cfg: cfgHost(), fetcher: f.fetcher }).then((res) => ({ res, f })); };

describe("administrator observability through the relay", () => {
  for (const [path, body] of Object.entries(BODIES)) it(`${path}: GET with the session token only, and the response is exactly what the schema declares`, async () => {
    const { res, f } = await run(path, body); expect(res.status).toBe(200);
    const u = f.seen[0]!; expect(u.method).toBe("GET"); expect(u.headers["authorization"]).toBe(`Bearer ${TOKEN}`); expect(u.headers["x-api-key"]).toBeUndefined(); expect(await res.json()).toEqual(body);
  });
  it("undeclared fields (a metadata payload, a host path, a job payload) never reach the browser", async () => {
    const audit = (BODIES["/admin/audit?limit=50"] as { events: Array<Record<string, unknown>> }).events[0]!;
    const a = await run("/admin/audit?limit=50", { limit: 50, events: [{ ...audit, metadata: { email: "secret@example.com" }, beforeState: { x: 1 } }] }); expect(JSON.stringify(await a.res.json())).not.toContain("secret@example.com");
    const o = await run("/admin/observability", { asOf: T, queues: [{ ...Q, jobs: [{ data: { token: "SECRET" } }] }] }); expect(JSON.stringify(await o.res.json())).not.toContain("SECRET");
  });
  it("a malformed response is refused with a neutral 502: an unknown severity, a negative count, a non-integer audit chain", async () => {
    expect((await run("/admin/notifications?limit=100", { notifications: [{ id: "x", at: T, kind: "k", severity: "fatal", title: "t", detail: null }], unavailableSources: [], note: "n" })).res.status).toBe(502);
    expect((await run("/admin/observability", { asOf: T, queues: [{ ...Q, counts: { ...Q.counts, failed: -1 } }] })).res.status).toBe(502);
    const audit = (BODIES["/admin/audit?limit=50"] as { events: Array<Record<string, unknown>> }).events[0]!;
    expect((await run("/admin/audit?limit=50", { limit: 50, events: [{ ...audit, chainIndex: 1.5 }] })).res.status).toBe(502);
  });
  it("the audit and notification limits are validated against the catalogue before any backend call", async () => {
    const f = fakeFetch(() => ({ status: 200, body: {} }));
    for (const p of ["/admin/audit?limit=abc!", "/admin/audit?foo=1", "/admin/notifications?limit=1&limit=2"]) expect((await relay(rel(p), seg(p), { cfg: cfgHost(), fetcher: f.fetcher })).status, p).toBe(422);
    expect(f.seen).toHaveLength(0);
  });
  it("a trader's 403 passes through as fixed fields, and a missing session is 401 without a backend call", async () => {
    const d = await run("/admin/observability", { error: "FORBIDDEN", message: "not permitted", reasons: [], stack: "TRACE" }, 403); expect(d.res.status).toBe(403); expect(await d.res.json()).toEqual({ error: "FORBIDDEN", message: "not permitted", reasons: [] });
    const f = fakeFetch(() => ({ status: 200, body: {} })); expect((await relay(rel("/admin/audit?limit=50", {}), ["admin", "audit"], { cfg: cfgHost(), fetcher: f.fetcher })).status).toBe(401); expect(f.seen).toHaveLength(0);
  });
});
