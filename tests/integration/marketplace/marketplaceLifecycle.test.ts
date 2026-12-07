/**
 * Stage 10.8 against REAL PostgreSQL (fresh database, migrations through 0056) and the REAL local Docker engine (pinned alpine image, never pulled).
 * Proves: nothing installed/enabled by default; admin approval of an exact digest; install -> verified staging -> disabled; enable -> typed execution in the isolated container; health; update (new approval,
 * disabled again, previous kept); revocation stops execution; rollback; tampered artifact refused; runtime BLOCKED path; uninstall with verified cleanup; owner isolation (RLS); admin-only approvals (DB guard).
 */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuthService, hashSessionToken, newSessionToken, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { registerAuthRoutes } from "../../../apps/api/src/authApi";
import { registerMarketplaceRoutes } from "../../../apps/api/src/marketplaceApi";
import { MarketplaceService } from "../../../apps/api/src/marketplace/service";
import { MarketplaceRunner } from "../../../apps/api/src/marketplace/runner/runner";
import { DockerDriver } from "../../../apps/api/src/marketplace/runner/dockerDriver";
import { RUNTIME_IMAGES } from "../../../apps/api/src/marketplace/catalogue";
import { buildReferenceArtifact } from "../../../apps/api/src/marketplace/referenceModule";
import { closeClients, db, owner, session } from "../support/tradingPipeline";

const dockerOk = (() => { try { execFileSync("docker", ["image", "inspect", RUNTIME_IMAGES["alpine-sh"].ref], { stdio: "ignore" }); return true; } catch { return false; } })();
const store = sqlAuthStore(db), auth = new AuthService({ store, audit: sqlAuditSink(db), config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
const driver = new DockerDriver({ image: RUNTIME_IMAGES["alpine-sh"].ref, limits: { wallMs: 8000 } });
const runner = new MarketplaceRunner({ db: db as never, driver, runnerId: "it-runner" });
let app: Awaited<ReturnType<typeof mount>>, A: { id: string; token: string }, B: { id: string; token: string }, ADM: { id: string; token: string };
const installs: string[] = [];
async function mount() { const a = Fastify(); registerAuthRoutes(a, { auth }); registerMarketplaceRoutes(a, { auth, marketplace: new MarketplaceService({ db: db as never, rate: { max: 500, windowMs: 60_000 } }) }); await a.ready(); return a; }
const mkUser = async (role: "TRADER" | "ADMIN") => { const id = randomUUID(), o = await owner(); await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)"); await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', $3, true)", [id, `${id}@example.invalid`, role]); await o.query("commit"); const t = newSessionToken(); await store.createSession({ userId: id as never, tokenHash: hashSessionToken(t), createdAt: new Date(), expiresAt: new Date(Date.now() + 3600_000) }); return { id, token: t }; };
const call = (method: "GET" | "POST", url: string, token?: string, payload?: unknown) => app.inject({ method, url, headers: token ? { authorization: `Bearer ${token}` } : {}, ...(payload !== undefined ? { payload: payload as object } : {}) });
const key = (): string => `idem-${randomUUID()}`;
const q = async <T,>(sql: string, args: unknown[] = []): Promise<T[]> => ((await (await owner()).query(sql, args)).rows as T[]);
const docker = (...args: string[]): string => { try { return execFileSync("docker", args, { encoding: "utf8" }).trim(); } catch { return "ERR"; } };
const drain = async (): Promise<number> => { let n = 0; while (await runner.processOnce()) n++; return n; };
const job = async (t: string, inst: string, body: Record<string, unknown>) => { const r = await call("POST", `/marketplace/installations/${inst}/jobs`, t, { idempotencyKey: key(), ...body }); expect(r.statusCode, r.body).toBe(202); await drain(); return (await call("GET", `/marketplace/jobs/${r.json().job.id}`, t)).json().job; };
const decide = (version: string, decision: string, token = ADM.token) => call("POST", "/admin/marketplace/decisions", token, { moduleId: "twins-reference-sma", version, decision });
const PRICES = [10, 11, 12, 13, 14, 15];

beforeAll(async () => {
  app = await mount(); [A, B, ADM] = [await mkUser("TRADER"), await mkUser("TRADER"), await mkUser("ADMIN")];
  // a reused database may hold approvals from an earlier run: start from none active
  for (const v of ["1.0.0", "1.1.0"]) await decide(v, "REVOKED");
});
afterAll(async () => { for (const i of installs) await driver.cleanup(i); await app?.close(); await closeClients(); });

describe.skipIf(!dockerOk)("Stage 10.8 marketplace lifecycle (real PostgreSQL + real Docker)", () => {
  it("nothing is installed or enabled by default; the runtime is NOT_RUNNING until a runner reports; only the reference module is installable", async () => {
    const c = (await call("GET", "/marketplace/modules", A.token)).json();
    expect(c.installations).toEqual([]); expect(c.modules).toHaveLength(6);
    expect(c.modules.filter((m: { installability: string }) => m.installability === "INSTALLABLE").map((m: { id: string }) => m.id)).toEqual(["twins-reference-sma"]);
    expect(c.policy.neverGranted).toEqual(expect.arrayContaining(["CREDENTIALS", "ORDER_PLACEMENT", "RISK_LIMITS", "DATABASE", "NETWORK", "SHELL"]));
    if (c.runtime.status !== "NOT_RUNNING") expect(["READY", "BLOCKED"]).toContain(c.runtime.status); // a reused database may hold an earlier report
    const p = await runner.preflight(true); expect(p.status).toBe("READY");
    expect((await call("GET", "/marketplace/modules", A.token)).json().runtime.status).toBe("READY");
  });
  it("install requires an administrator's approval of that exact version; non-installable and unknown modules are refused; the browser cannot name digests, images or commands", async () => {
    expect((await call("POST", "/marketplace/installations", A.token, { moduleId: "twins-reference-sma", version: "1.0.0", idempotencyKey: key() })).statusCode).toBe(409);
    expect((await call("POST", "/marketplace/installations", A.token, { moduleId: "vectorbt", version: "1.2.1", idempotencyKey: key() })).statusCode).toBe(409);
    expect((await call("POST", "/marketplace/installations", A.token, { moduleId: "left-pad", version: "1.0.0", idempotencyKey: key() })).statusCode).toBe(404);
    expect((await call("POST", "/marketplace/installations", A.token, { moduleId: "twins-reference-sma", version: "latest", idempotencyKey: key() })).statusCode).toBe(422);
    for (const extra of [{ sha256: "0".repeat(64) }, { image: "ubuntu:latest" }, { command: "sh -c id" }, { permissions: ["SHELL"] }, { url: "https://evil.example.com/x.tgz" }])
      expect((await call("POST", "/marketplace/installations", A.token, { moduleId: "twins-reference-sma", version: "1.0.0", idempotencyKey: key(), ...extra })).statusCode).toBe(422);
    expect((await decide("1.0.0", "APPROVED", A.token)).statusCode).toBe(403); // a trader is not an administrator (the existing admin-route convention)
    expect((await call("POST", "/admin/marketplace/decisions", ADM.token, { moduleId: "vectorbt", version: "1.2.1", decision: "APPROVED" })).statusCode).toBe(409);
    // the database refuses a non-admin approval even without the API
    const s = await session(A.id); await expect(s.query("insert into marketplace_approvals (module_id, version, artifact_sha256, permissions, status) values ('twins-reference-sma', '1.0.0', $1, '[]', 'APPROVED')", ["a".repeat(64)])).rejects.toThrow(/administrator/);
  });
  it("approve -> install: verified staging into an isolated volume, recorded DISABLED with its SBOM; an administrator gets 404 on trader routes", async () => {
    const ap = await decide("1.0.0", "APPROVED"); expect(ap.statusCode, ap.body).toBe(200); expect(ap.json().approval.artifactSha256).toBe("a3893589d0004010a7c22bf1a68f7c95bbac5443706676a0a335b6f070de6f64");
    expect((await call("GET", "/marketplace/modules", ADM.token)).statusCode).toBe(404);
    const k = key(), r = await call("POST", "/marketplace/installations", A.token, { moduleId: "twins-reference-sma", version: "1.0.0", idempotencyKey: k });
    expect(r.statusCode, r.body).toBe(202); expect(r.json().job.status).toBe("QUEUED"); const id = r.json().installation.id as string; installs.push(id);
    expect((await call("POST", "/marketplace/installations", A.token, { moduleId: "twins-reference-sma", version: "1.0.0", idempotencyKey: k })).statusCode).toBe(200); // idempotent
    expect(await drain()).toBe(1);
    const d = (await call("GET", `/marketplace/installations/${id}`, A.token)).json();
    expect(d.installation).toMatchObject({ status: "INSTALLED", enabled: false, version: "1.0.0", sha256: "a3893589d0004010a7c22bf1a68f7c95bbac5443706676a0a335b6f070de6f64" });
    expect(d.installation.sbom).toMatchObject({ format: "twins-sbom/1", component: { name: "twins-reference-sma", version: "1.0.0" } });
    expect(d.events.map((e: { event: string }) => e.event)).toEqual(["INSTALLED", "INSTALL_REQUESTED"]);
    expect(docker("volume", "inspect", "--format", "{{.Labels}}", `twins-mod-${id}-1.0.0`)).toContain(`twins.installation:${id}`);
    expect((await call("POST", "/marketplace/installations", A.token, { moduleId: "twins-reference-sma", version: "1.0.0", idempotencyKey: key() })).statusCode).toBe(409); // already installed
  });
  it("execution needs the module enabled; runs the declared operation on typed input in the isolated container; health names the exact version", async () => {
    const id = installs[0] as string;
    expect((await call("POST", `/marketplace/installations/${id}/jobs`, A.token, { kind: "EXECUTE", operation: "sma", input: { period: 3, values: PRICES }, idempotencyKey: key() })).statusCode).toBe(409);
    expect((await call("POST", `/marketplace/installations/${id}/state`, A.token, { enabled: true })).json().installation.enabled).toBe(true);
    const j = await job(A.token, id, { kind: "EXECUTE", operation: "sma", input: { period: 3, values: PRICES } });
    expect(j.status, JSON.stringify(j)).toBe("SUCCEEDED"); expect(j.result.output).toEqual([null, null, 11, 12, 13, 14]); expect(j.result.label).toBe("MODULE_COMPUTED");
    for (const bad of [{ operation: "ema", input: { period: 3, values: PRICES } }, { operation: "sma", input: { period: 3, values: ["1;id"] } }, { operation: "sma", input: { period: 3, values: PRICES, argv: ["-c", "id"] } }, { operation: "../../bin/sh", input: {} }])
      expect((await call("POST", `/marketplace/installations/${id}/jobs`, A.token, { kind: "EXECUTE", idempotencyKey: key(), ...bad })).statusCode).toBe(422);
    const h = await job(A.token, id, { kind: "HEALTH" }); expect(h.status).toBe("SUCCEEDED"); expect(h.result).toMatchObject({ ok: true, version: "1.0.0" });
    expect(docker("ps", "-a", "-q", "--filter", `label=twins.installation=${id}`)).toBe(""); // every run container was removed
  });
  it("another user can neither see nor act on the installation (API and RLS)", async () => {
    const id = installs[0] as string;
    expect((await call("GET", `/marketplace/installations/${id}`, B.token)).statusCode).toBe(404);
    expect((await call("POST", `/marketplace/installations/${id}/jobs`, B.token, { kind: "UNINSTALL", idempotencyKey: key() })).statusCode).toBe(404);
    expect((await call("POST", `/marketplace/installations/${id}/state`, B.token, { enabled: false })).statusCode).toBe(404);
    const s = await session(B.id);
    for (const t of ["marketplace_installations", "marketplace_jobs", "marketplace_lifecycle_events"]) expect((await s.query(`select count(*)::int as n from ${t} where user_id = $1`, [A.id])).rows[0].n, t).toBe(0);
  });
  it("update needs its own approval, leaves the module DISABLED and keeps the previous version; revocation stops execution; rollback restores the previous approved version", async () => {
    const id = installs[0] as string;
    expect((await call("POST", `/marketplace/installations/${id}/jobs`, A.token, { kind: "UPDATE", version: "1.1.0", idempotencyKey: key() })).statusCode).toBe(409);
    expect((await decide("1.1.0", "APPROVED")).statusCode).toBe(200);
    const u = await job(A.token, id, { kind: "UPDATE", version: "1.1.0" }); expect(u.status, JSON.stringify(u)).toBe("SUCCEEDED");
    let d = (await call("GET", `/marketplace/installations/${id}`, A.token)).json().installation; expect(d).toMatchObject({ version: "1.1.0", previousVersion: "1.0.0", enabled: false });
    expect(docker("volume", "ls", "-q", "--filter", `label=twins.installation=${id}`).split("\n").sort()).toEqual([`twins-mod-${id}-1.0.0`, `twins-mod-${id}-1.1.0`]);
    await call("POST", `/marketplace/installations/${id}/state`, A.token, { enabled: true });
    const e = await job(A.token, id, { kind: "EXECUTE", operation: "ema", input: { period: 2, values: [10, 12, 14] } }); expect(e.status).toBe("SUCCEEDED");
    expect(e.result.output.map((x: number | null) => (x === null ? null : Number(x.toFixed(4))))).toEqual([null, 11.3333, 13.1111]);
    // revoke 1.1.0 after a run was queued: the runner re-checks and BLOCKS
    const queued = await call("POST", `/marketplace/installations/${id}/jobs`, A.token, { kind: "EXECUTE", operation: "sma", input: { period: 2, values: [1, 2] }, idempotencyKey: key() });
    expect((await decide("1.1.0", "REVOKED")).statusCode).toBe(200); await drain();
    expect((await call("GET", `/marketplace/jobs/${queued.json().job.id}`, A.token)).json().job).toMatchObject({ status: "BLOCKED", errorCode: "APPROVAL_NOT_ACTIVE" });
    await call("POST", `/marketplace/installations/${id}/state`, A.token, { enabled: false });
    expect((await call("POST", `/marketplace/installations/${id}/state`, A.token, { enabled: true })).statusCode).toBe(409); // cannot re-enable a revoked version
    const rb = await job(A.token, id, { kind: "ROLLBACK" }); expect(rb.status, JSON.stringify(rb)).toBe("SUCCEEDED");
    d = (await call("GET", `/marketplace/installations/${id}`, A.token)).json().installation; expect(d).toMatchObject({ version: "1.0.0", previousVersion: "1.1.0", enabled: false });
  });
  it("a tampered artifact is refused before staging and leaves nothing behind", async () => {
    const tampered = Buffer.from(buildReferenceArtifact("1.0.0")); tampered[600] = (tampered[600] as number) ^ 1;
    const evil = new MarketplaceRunner({ db: db as never, driver, runnerId: "it-evil", acquire: async () => tampered });
    const r = await call("POST", "/marketplace/installations", B.token, { moduleId: "twins-reference-sma", version: "1.0.0", idempotencyKey: key() }); const id = r.json().installation.id as string; installs.push(id);
    while (await evil.processOnce()) { /* drain */ }
    const j = (await call("GET", `/marketplace/installations/${id}`, B.token)).json();
    expect(j.installation.status).toBe("FAILED"); expect(j.jobs[0]).toMatchObject({ status: "FAILED", errorCode: "ARTIFACT_DIGEST_MISMATCH" });
    expect(docker("volume", "ls", "-q", "--filter", `label=twins.installation=${id}`)).toBe("");
  });
  it("when the host cannot enforce the policy the job is BLOCKED and nothing is created", async () => {
    const strict = new MarketplaceRunner({ db: db as never, driver: new DockerDriver({ image: RUNTIME_IMAGES["alpine-sh"].ref, requireRootless: true }), runnerId: "it-strict" });
    const id = installs[0] as string, r = await call("POST", `/marketplace/installations/${id}/jobs`, A.token, { kind: "HEALTH", idempotencyKey: key() });
    while (await strict.processOnce()) { /* drain */ }
    expect((await call("GET", `/marketplace/jobs/${r.json().job.id}`, A.token)).json().job).toMatchObject({ status: "BLOCKED", errorCode: "RUNTIME_BLOCKED" });
    expect((await call("GET", "/marketplace/modules", A.token)).json().runtime.status).toBe("BLOCKED"); // the honest latest report
    await runner.preflight(true);
  });
  it("uninstall removes every container and volume and VERIFIES it; the record becomes final; history is append-only; every step is audited", async () => {
    const id = installs[0] as string, u = await job(A.token, id, { kind: "UNINSTALL" });
    expect(u.status, JSON.stringify(u)).toBe("SUCCEEDED"); expect(u.result.cleanup).toMatchObject({ verified: true, volumesRemoved: 2 });
    expect(docker("volume", "ls", "-q", "--filter", `label=twins.installation=${id}`)).toBe(""); expect(docker("ps", "-a", "-q", "--filter", `label=twins.installation=${id}`)).toBe("");
    expect((await call("GET", `/marketplace/installations/${id}`, A.token)).json().installation).toMatchObject({ status: "UNINSTALLED", enabled: false });
    expect((await call("POST", `/marketplace/installations/${id}/jobs`, A.token, { kind: "HEALTH", idempotencyKey: key() })).statusCode).toBe(409);
    await expect(q("update marketplace_lifecycle_events set event = 'X' where installation_id = $1", [id])).rejects.toThrow(/append-only/);
    await expect(q("update marketplace_installations set status = 'INSTALLED' where id = $1", [id])).rejects.toThrow(/final/);
    const ev = (await q<{ event_type: string }>("select event_type from audit_events where entity_id = $1 or (entity_type = 'marketplace_job' and metadata->>'moduleId' = 'twins-reference-sma')", [id])).map((r) => r.event_type);
    expect(ev).toEqual(expect.arrayContaining(["MARKETPLACE_INSTALL_REQUESTED", "MARKETPLACE_MODULE_ENABLED", "MARKETPLACE_UPDATE_REQUESTED", "MARKETPLACE_ROLLBACK_REQUESTED", "MARKETPLACE_UNINSTALL_REQUESTED", "MARKETPLACE_JOB_SUCCEEDED", "MARKETPLACE_JOB_BLOCKED"]));
    const adm = (await call("GET", "/admin/marketplace", ADM.token)).json(); expect(adm.usage.length).toBeGreaterThan(0); expect(JSON.stringify(adm.usage)).not.toContain(A.id);
  });
});
