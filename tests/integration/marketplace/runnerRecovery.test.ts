/**
 * Stage 10.9: marketplace RUNNER CRASH RECOVERY against REAL PostgreSQL (fresh database through 0057) and the REAL local Docker engine.
 * A "crash" is simulated by a driver whose docker CLI dies at a chosen point: the call (optionally) happens, then every later docker call and the rest of the job processing stop (RunnerAbort propagates, no
 * finally-cleanup reaches Docker, nothing is finished). The lease then lapses for real (short lease, real wait) and a second runner reclaims the job. Each test asserts the reconciliation DECISION and the actual
 * Docker state, and that nothing already done is blindly repeated.
 */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuthService, hashSessionToken, newSessionToken, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { claimMarketplaceJob, finishMarketplaceJob, heartbeatMarketplaceJob } from "../../../packages/database/src/index";
import { registerAuthRoutes } from "../../../apps/api/src/authApi";
import { registerMarketplaceRoutes } from "../../../apps/api/src/marketplaceApi";
import { MarketplaceService } from "../../../apps/api/src/marketplace/service";
import { MarketplaceRunner, RunnerAbort } from "../../../apps/api/src/marketplace/runner/runner";
import { DockerDriver, spawnExec, type Exec } from "../../../apps/api/src/marketplace/runner/dockerDriver";
import { RUNTIME_IMAGES } from "../../../apps/api/src/marketplace/catalogue";
import { closeClients, db, owner } from "../support/tradingPipeline";

const IMG = RUNTIME_IMAGES["alpine-sh"].ref;
const dockerOk = (() => { try { execFileSync("docker", ["image", "inspect", IMG], { stdio: "ignore" }); return true; } catch { return false; } })();
const store = sqlAuthStore(db), auth = new AuthService({ store, audit: sqlAuditSink(db), config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
const LEASE = 2, sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let app: Awaited<ReturnType<typeof mount>>, A: { id: string; token: string }, ADM: { id: string; token: string };
const installs: string[] = [];
async function mount() { const a = Fastify(); registerAuthRoutes(a, { auth }); registerMarketplaceRoutes(a, { auth, marketplace: new MarketplaceService({ db: db as never, rate: { max: 1000, windowMs: 60_000 }, maxInstallations: 50 }) }); await a.ready(); return a; }
const mkUser = async (role: "TRADER" | "ADMIN") => { const id = randomUUID(), o = await owner(); await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)"); await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', $3, true)", [id, `${id}@example.invalid`, role]); await o.query("commit"); const t = newSessionToken(); await store.createSession({ userId: id as never, tokenHash: hashSessionToken(t), createdAt: new Date(), expiresAt: new Date(Date.now() + 3600_000) }); return { id, token: t }; };
const call = (method: "GET" | "POST", url: string, token?: string, payload?: unknown) => app.inject({ method, url, headers: token ? { authorization: `Bearer ${token}` } : {}, ...(payload !== undefined ? { payload: payload as object } : {}) });
const q = async <T,>(sql: string, args: unknown[] = []): Promise<T[]> => ((await (await owner()).query(sql, args)).rows as T[]);
const key = (): string => `idem-${randomUUID()}`;
const docker = (...args: string[]): string => { try { return execFileSync("docker", args, { encoding: "utf8" }).trim(); } catch { return "ERR"; } };
const jobRow = async (id: string) => (await q<Record<string, unknown>>("select status, attempts, phase, error_code, recovery, result, runner_id from marketplace_jobs where id = $1", [id]))[0] as Record<string, unknown>;

/** A docker CLI that "dies" at the first call matching `at` (before or after executing it); every later call also dies. Records every call for "was it repeated?" assertions. */
function crashable(at: (a: string[]) => boolean, when: "before" | "after" | "detach") {
  const real = spawnExec(), calls: string[][] = []; let dead = false, armed = false;
  const exec: Exec = async (args, o) => {
    if (dead) throw new RunnerAbort("SIMULATED_CRASH");
    calls.push(args);
    if (armed && at(args)) { dead = true; if (when === "after") await real(args, o); if (when === "detach") void real(args, o); throw new RunnerAbort("SIMULATED_CRASH"); }
    return real(args, o);
  };
  return { driver: new DockerDriver({ image: IMG, exec, limits: { wallMs: 8000 } }), calls, arm: () => { armed = true; } };
}
function recording() { const real = spawnExec(), calls: string[][] = []; const exec: Exec = async (args, o) => { calls.push(args); return real(args, o); }; return { driver: new DockerDriver({ image: IMG, exec, limits: { wallMs: 8000 } }), calls }; }
const runner = (driver: DockerDriver, id: string, lease = LEASE) => new MarketplaceRunner({ db: db as never, driver, runnerId: id, leaseSeconds: lease, preflightTtlMs: 600_000 });
/** A runner on a crashable driver: its preflight runs for real first, then the crash point is armed and ONE job is processed until the simulated death. */
const crashOnce = async (c: ReturnType<typeof crashable>, id: string) => { const r = runner(c.driver, id); await r.preflight(true); c.arm(); await expect(r.processOnce()).rejects.toBeInstanceOf(RunnerAbort); };
const healthy = recording(); let good: MarketplaceRunner;
const drain = async (r: MarketplaceRunner = good) => { let n = 0; while (await r.processOnce()) n++; return n; };
const decide = (version: string, decision: string) => call("POST", "/admin/marketplace/decisions", ADM.token, { moduleId: "twins-reference-sma", version, decision });
/** A new trader's INSTALL, queued but not yet processed (one live installation per user and module). */
async function queuedInstall(): Promise<{ inst: string; job: string; token: string }> {
  const u = await mkUser("TRADER"), r = await call("POST", "/marketplace/installations", u.token, { moduleId: "twins-reference-sma", version: "1.0.0", idempotencyKey: key() }); expect(r.statusCode, r.body).toBe(202);
  const inst = r.json().installation.id as string; installs.push(inst); return { inst, job: r.json().job.id as string, token: u.token };
}
async function freshInstall(enable = true, token = A.token): Promise<string> {
  const r = await call("POST", "/marketplace/installations", token, { moduleId: "twins-reference-sma", version: "1.0.0", idempotencyKey: key() }); expect(r.statusCode, r.body).toBe(202);
  const id = r.json().installation.id as string; installs.push(id); await drain();
  if (enable) expect((await call("POST", `/marketplace/installations/${id}/state`, token, { enabled: true })).statusCode).toBe(200);
  return id;
}
const queue = async (inst: string, body: Record<string, unknown>, token = A.token) => { const r = await call("POST", `/marketplace/installations/${inst}/jobs`, token, { idempotencyKey: key(), ...body }); expect(r.statusCode, r.body).toBe(202); return r.json().job.id as string; };
const EXEC = { kind: "EXECUTE", operation: "sma", input: { period: 2, values: [10, 12, 14] } };

beforeAll(async () => {
  app = await mount(); [A, ADM] = [await mkUser("TRADER"), await mkUser("ADMIN")];
  // every job queued by an earlier file in this database is drained first, so each test claims only its own jobs
  for (const v of ["1.0.0", "1.1.0"]) await decide(v, "REVOKED");
  expect((await decide("1.0.0", "APPROVED")).statusCode).toBe(200);
  good = runner(healthy.driver, `it-good-${randomUUID().slice(0, 8)}`, 30); await good.preflight(true); await drain();
});
afterAll(async () => { for (const i of installs) await new DockerDriver({ image: IMG }).cleanup(i); await app?.close(); await closeClients(); });

describe.skipIf(!dockerOk)("Stage 10.9 runner crash recovery (real PostgreSQL + real Docker)", () => {
  it("crash BEFORE container creation: the lease lapses, a second runner reclaims, finds nothing to clean, and safely re-runs a side-effect-free execution", async () => {
    const inst = await freshInstall(), job = await queue(inst, EXEC), c = crashable((a) => a[0] === "create", "before");
    await crashOnce(c, "it-crash-a");
    expect(await jobRow(job)).toMatchObject({ status: "RUNNING", attempts: 1, phase: "CONTAINER_RUN" });
    expect(await good.processOnce()).toBeNull(); // the lease is still held: nothing is reclaimed early
    await sleep(LEASE * 1000 + 600); expect(await good.processOnce()).toBe(job);
    const j = await jobRow(job); expect(j).toMatchObject({ status: "SUCCEEDED", attempts: 2 }); expect((j["result"] as { output: unknown }).output).toEqual([null, 11, 13]);
    expect((j["recovery"] as Array<Record<string, unknown>>)[0]).toMatchObject({ decision: "RETRY", code: "SIDE_EFFECT_FREE", containersRemoved: 0, lastPhase: "CONTAINER_RUN" });
  });
  it("crash AFTER container creation: the orphan container is found by its job label, removed and verified before the re-run", async () => {
    const inst = installs[0] as string, job = await queue(inst, EXEC), c = crashable((a) => a[0] === "create", "after");
    await crashOnce(c, "it-crash-b");
    expect(docker("ps", "-a", "-q", "--filter", `label=twins.job=${job}`)).not.toBe(""); // the crashed runner left a created container
    await sleep(LEASE * 1000 + 600); expect(await good.processOnce()).toBe(job);
    const j = await jobRow(job); expect(j["status"]).toBe("SUCCEEDED"); expect((j["recovery"] as Array<Record<string, unknown>>)[0]).toMatchObject({ decision: "RETRY", containersRemoved: 1 });
    expect(docker("ps", "-a", "-q", "--filter", `label=twins.job=${job}`)).toBe("");
  });
  it("crash DURING module execution: the started container is reconciled (removed) and the computation re-run; the output is correct and nothing is left behind", async () => {
    const inst = installs[0] as string, job = await queue(inst, EXEC), c = crashable((a) => a[0] === "start", "detach");
    await crashOnce(c, "it-crash-c"); await sleep(LEASE * 1000 + 600);
    expect(await good.processOnce()).toBe(job);
    const j = await jobRow(job); expect(j["status"]).toBe("SUCCEEDED"); expect((j["result"] as { output: unknown }).output).toEqual([null, 11, 13]);
    expect((j["recovery"] as Array<Record<string, unknown>>)[0]).toMatchObject({ decision: "RETRY", containersRemoved: 1 }); expect(docker("ps", "-a", "-q", "--filter", `label=twins.job=${job}`)).toBe("");
  });
  it("crash AFTER a successful install staging but BEFORE the database recorded it: recovery verifies the staged files and COMPLETES without staging again", async () => {
    const { inst, job } = await queuedInstall();
    const c = crashable((a) => a[0] === "rm" && String(a[2] ?? "").startsWith("twins-verify-"), "after"); // the verify helper finished: staging is complete
    await crashOnce(c, "it-crash-d");
    expect((await q<{ status: string }>("select status from marketplace_installations where id = $1", [inst]))[0]?.status).toBe("PENDING");
    const before = healthy.calls.length; await sleep(LEASE * 1000 + 600); expect(await good.processOnce()).toBe(job);
    const j = await jobRow(job); expect(j).toMatchObject({ status: "SUCCEEDED", attempts: 2 }); expect((j["result"] as { recovered: boolean }).recovered).toBe(true);
    expect((j["recovery"] as Array<Record<string, unknown>>)[0]).toMatchObject({ decision: "COMPLETE", code: "STAGING_VERIFIED" });
    const recoveryCalls = healthy.calls.slice(before);
    expect(recoveryCalls.some((a) => a[0] === "volume" && a[1] === "create")).toBe(false); expect(recoveryCalls.some((a) => a.includes("tar"))).toBe(false); // NOT staged again
    expect((await q<{ status: string }>("select status from marketplace_installations where id = $1", [inst]))[0]?.status).toBe("INSTALLED");
  });
  it("crash DURING staging (volume created, nothing extracted): the partial volume is detected, removed, and the install retried cleanly", async () => {
    const { inst, job } = await queuedInstall();
    await crashOnce(crashable((a) => a[0] === "volume" && a[1] === "create", "after"), "it-crash-e");
    expect(docker("volume", "ls", "-q", "--filter", `label=twins.installation=${inst}`)).toBe(`twins-mod-${inst}-1.0.0`);
    await sleep(LEASE * 1000 + 600); expect(await good.processOnce()).toBe(job);
    const j = await jobRow(job); expect(j["status"]).toBe("SUCCEEDED"); expect((j["recovery"] as Array<Record<string, unknown>>)[0]).toMatchObject({ decision: "RETRY", code: "PARTIAL_STAGING_REMOVED" });
  });
  it("an ambiguous runtime state is never guessed: a target volume carrying another identity holds the job as RECOVERY_REQUIRED and is left untouched", async () => {
    const { inst, job, token: tok } = await queuedInstall();
    await crashOnce(crashable((a) => a[0] === "volume" && a[1] === "create", "before"), "it-crash-f");
    const foreign = `twins-mod-${inst}-1.0.0`; docker("volume", "create", "--label", "twins.installation=someone-else", "--label", "twins.marketplace=module", foreign);
    await sleep(LEASE * 1000 + 600); expect(await good.processOnce()).toBe(job);
    expect(await jobRow(job)).toMatchObject({ status: "RECOVERY_REQUIRED", error_code: "VOLUME_IDENTITY_MISMATCH" });
    expect(docker("volume", "inspect", "--format", "{{.Labels}}", foreign)).toContain("someone-else"); docker("volume", "rm", foreign);
    expect((await call("GET", `/marketplace/jobs/${job}`, tok)).json().job).toMatchObject({ status: "RECOVERY_REQUIRED", recovery: [expect.objectContaining({ decision: "RECOVERY_REQUIRED", code: "VOLUME_IDENTITY_MISMATCH" })] });
    await expect(q("update marketplace_jobs set status = 'RUNNING' where id = $1", [job])).rejects.toThrow(/never re-run automatically/);
  });
  it("uninstall interrupted midway is reconciled idempotently: cleanup is re-run, VERIFIED, and the installation becomes UNINSTALLED", async () => {
    const u = await mkUser("TRADER"), inst = await freshInstall(false, u.token), job = await queue(inst, { kind: "UNINSTALL" }, u.token);
    await crashOnce(crashable((a) => a[0] === "volume" && a[1] === "rm", "after"), "it-crash-g");
    expect(docker("volume", "ls", "-q", "--filter", `label=twins.installation=${inst}`)).toBe(""); // the volume went before the crash; the database never heard
    expect((await q<{ status: string }>("select status from marketplace_installations where id = $1", [inst]))[0]?.status).toBe("INSTALLED");
    await sleep(LEASE * 1000 + 600); expect(await good.processOnce()).toBe(job);
    const j = await jobRow(job); expect(j["status"]).toBe("SUCCEEDED"); expect((j["recovery"] as Array<Record<string, unknown>>)[0]).toMatchObject({ decision: "RETRY", code: "IDEMPOTENT" }); expect((j["result"] as { cleanup: { verified: boolean } }).cleanup.verified).toBe(true);
    expect((await q<{ status: string }>("select status from marketplace_installations where id = $1", [inst]))[0]?.status).toBe("UNINSTALLED");
  });
  it("retries are bounded: a job whose runners keep dying becomes RECOVERY_REQUIRED (ATTEMPTS_EXHAUSTED) instead of running a fourth time", async () => {
    const inst = installs[0] as string, job = await queue(inst, EXEC);
    for (const n of [1, 2, 3]) { await crashOnce(crashable((a) => a[0] === "create", "before"), `it-crash-h${n}`); expect((await jobRow(job))["attempts"]).toBe(n); await sleep(LEASE * 1000 + 600); }
    expect(await good.processOnce()).toBeNull();
    expect(await jobRow(job)).toMatchObject({ status: "RECOVERY_REQUIRED", error_code: "ATTEMPTS_EXHAUSTED", attempts: 3 });
  }, 60_000);
  it("a runner that lost its lease can neither renew it nor finish the job; only the new holder can", async () => {
    const inst = installs[0] as string, job = await queue(inst, { kind: "HEALTH" });
    const c1 = await claimMarketplaceJob(db as never, "it-lease-1", 1); expect(c1?.jobId).toBe(job);
    await sleep(1600); const c2 = await claimMarketplaceJob(db as never, "it-lease-2", 30); expect(c2).toMatchObject({ jobId: job, recovered: true, attempt: 2 });
    expect(await heartbeatMarketplaceJob(db as never, job, "it-lease-1", "FINISHING", 30)).toBe(false);
    expect(await finishMarketplaceJob(db as never, A.id, job, "it-lease-1", { status: "SUCCEEDED", result: { ok: true }, errorCode: null })).toBeNull();
    expect(await finishMarketplaceJob(db as never, A.id, job, "it-lease-2", { status: "FAILED", result: null, errorCode: "TEST_CLOSED" })).not.toBeNull();
  });
  it("two runners draining concurrently claim every job exactly once (SKIP LOCKED)", async () => {
    const inst = installs[0] as string, jobs = await Promise.all(Array.from({ length: 6 }, () => queue(inst, { kind: "HEALTH" })));
    const r1 = runner(recording().driver, "it-pair-1", 30), r2 = runner(recording().driver, "it-pair-2", 30);
    const [n1, n2] = await Promise.all([drain(r1), drain(r2)]); expect(n1 + n2).toBe(6);
    const rows = await q<{ id: string; status: string; attempts: number }>("select id, status, attempts from marketplace_jobs where id = any($1::uuid[])", [jobs]);
    expect(rows.every((r) => r.status === "SUCCEEDED" && r.attempts === 1)).toBe(true);
    const done = await q<{ entity_id: string }>("select entity_id from audit_events where event_type = 'MARKETPLACE_JOB_SUCCEEDED' and entity_id = any($1::uuid[])", [jobs]); expect(done).toHaveLength(6);
  }, 60_000);
  it("a replayed request returns the same job and never re-runs it; a queued job can be cancelled and is never claimed; a running one cannot be cancelled from the API", async () => {
    const inst = installs[0] as string, k = key();
    const a = await call("POST", `/marketplace/installations/${inst}/jobs`, A.token, { idempotencyKey: k, ...EXEC }); await drain();
    const b = await call("POST", `/marketplace/installations/${inst}/jobs`, A.token, { idempotencyKey: k, ...EXEC }); expect(b.statusCode).toBe(200); expect(b.json().job.id).toBe(a.json().job.id); expect(b.json().job.status).toBe("SUCCEEDED");
    expect(await good.processOnce()).toBeNull(); expect((await jobRow(a.json().job.id as string))["attempts"]).toBe(1);
    const cj = await queue(inst, EXEC); const c = await call("POST", `/marketplace/jobs/${cj}/cancel`, A.token, {}); expect(c.statusCode, c.body).toBe(200); expect(c.json().job.status).toBe("CANCELLED");
    expect(await good.processOnce()).toBeNull(); expect((await jobRow(cj))["attempts"]).toBe(0);
    expect((await call("POST", `/marketplace/jobs/${a.json().job.id as string}/cancel`, A.token, {})).statusCode).toBe(409);
  });
  it("an approval revoked while an install is queued BLOCKS it and nothing is staged", async () => {
    expect((await decide("1.1.0", "APPROVED")).statusCode).toBe(200);
    const inst = installs[0] as string, j = await queue(inst, { kind: "UPDATE", version: "1.1.0" }); expect((await decide("1.1.0", "REVOKED")).statusCode).toBe(200); await drain();
    expect(await jobRow(j)).toMatchObject({ status: "BLOCKED", error_code: "APPROVAL_NOT_ACTIVE" }); expect(docker("volume", "ls", "-q", "--filter", "name=" + `twins-mod-${inst}-1.1.0`)).toBe("");
  });
  it("orphan reconciliation removes only containers older than any legitimate run; a fresh one (another runner's) is kept", async () => {
    const old = `twins-run-orphan-${randomUUID().slice(0, 8)}`, fresh = `twins-run-fresh-${randomUUID().slice(0, 8)}`;
    docker("create", "--label", "twins.marketplace=run", "--name", old, "--network", "none", IMG, "true"); await sleep(2200);
    docker("create", "--label", "twins.marketplace=run", "--name", fresh, "--network", "none", IMG, "true");
    const r = await good.reconcileOrphans(2); expect(r.removed).toBeGreaterThanOrEqual(1);
    expect(docker("ps", "-a", "-q", "--filter", `name=${old}`)).toBe(""); expect(docker("ps", "-a", "-q", "--filter", `name=${fresh}`)).not.toBe(""); docker("rm", "-f", fresh);
    await good.preflight(true); const adm = (await call("GET", "/admin/marketplace", ADM.token)).json();
    expect(adm.runtime.reconcile).toMatchObject({ removed: r.removed }); expect(adm.queue).toMatchObject({ recoveryRequired: expect.any(Number), queued: 0 }); expect(adm.queue.recoveryRequired).toBeGreaterThanOrEqual(2);
  });
});
