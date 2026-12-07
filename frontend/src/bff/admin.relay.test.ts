/** Stage 09.5: the two administrator reads through the REAL relay handler, with a fetch double for the backend. The relay forwards the SESSION token only (never a service key), strips undeclared fields and refuses a malformed response. */
import { describe, expect, it } from "vitest";
import { relay } from "./handlers";
import { cfgHost, fakeFetch, get, sessionCookie, TOKEN } from "@/test/helpers";

const USER = { id: "11111111-1111-4111-8111-111111111111", email: "asha@twins.local", displayName: "Asha", role: "TRADER", isActive: true, createdAt: "2026-11-12T23:06:08.884Z" };
const STATUS = { status: "ok", service: "api", uptimeSeconds: 7, database: { ok: true, latencyMs: 1 }, redis: { ok: true, latencyMs: 1 }, runtimeState: { available: true, TRADING_ENABLED: false, INTAKE_ENABLED: true, KILL_SWITCH_ACTIVE: false }, outbox: { available: true, pending: 0, processing: 0, deadLetter: 0, completed: 0 }, lastSuccessfulBackupAt: null, lastSuccessfulAuditVerificationAt: null };
const rel = (path: string, headers: Record<string, string> = { cookie: sessionCookie }) => get(`/api/session${path}`, headers);
const run = (path: string, answer: () => { status: number; body: unknown }) => { const f = fakeFetch(answer); return relay(rel(path), path.split("/").filter(Boolean), { cfg: cfgHost(), fetcher: f.fetcher }).then((res) => ({ res, f })); };

describe("administrator reads through the relay", () => {
  it("/admin/users: GET with the session token only, and the password hash or any extra field never reaches the browser", async () => {
    const { res, f } = await run("/admin/users", () => ({ status: 200, body: { users: [{ ...USER, passwordHash: "scrypt$SECRET", sessions: 3 }] } }));
    expect(res.status).toBe(200); const u = f.seen[0]!; expect(u.method).toBe("GET"); expect(u.headers["authorization"]).toBe(`Bearer ${TOKEN}`); expect(u.headers["x-api-key"]).toBeUndefined(); expect(u.headers["cookie"]).toBeUndefined();
    const body = (await res.json()) as { users: Array<Record<string, unknown>> }; expect(body.users).toEqual([USER]); expect(JSON.stringify(body)).not.toContain("SECRET");
  });
  it("/admin/system: the status passes through exactly as typed, and a stray field is stripped", async () => {
    const { res } = await run("/admin/system", () => ({ status: 200, body: { ...STATUS, hostPath: "/var/secret" } }));
    expect(res.status).toBe(200); expect(await res.json()).toEqual(STATUS);
  });
  it("a malformed response is refused with a neutral error, never forwarded", async () => {
    expect((await run("/admin/users", () => ({ status: 200, body: { users: [{ ...USER, role: "SUPERUSER" }] } }))).res.status).toBe(502);
    expect((await run("/admin/system", () => ({ status: 200, body: { ...STATUS, uptimeSeconds: "7" } }))).res.status).toBe(502);
    expect((await run("/admin/users", () => ({ status: 200, body: { users: "x" } }))).res.status).toBe(502);
  });
  it("a trader's 403 and a missing session are passed through as fixed fields and without calling the backend", async () => {
    const denied = await run("/admin/users", () => ({ status: 403, body: { error: "FORBIDDEN", message: "not permitted", reasons: [], stack: "TRACE" } }));
    expect(denied.res.status).toBe(403); expect(await denied.res.json()).toEqual({ error: "FORBIDDEN", message: "not permitted", reasons: [] });
    const f = fakeFetch(() => ({ status: 200, body: {} })); expect((await relay(rel("/admin/users", {}), ["admin", "users"], { cfg: cfgHost(), fetcher: f.fetcher })).status).toBe(401); expect(f.seen).toHaveLength(0);
  });
  it("only GET is relayed for the administrator paths", async () => {
    const f = fakeFetch(() => ({ status: 200, body: {} }));
    const r = await relay(new Request("http://app.test/api/session/admin/users", { method: "POST", headers: { cookie: sessionCookie } }), ["admin", "users"], { cfg: cfgHost(), fetcher: f.fetcher });
    expect(r.status).toBe(405); expect(f.seen).toHaveLength(0);
  });
});
