import { spawn } from "node:child_process";

/**
 * The ONLY component that talks to the container runtime (Stage 10.8). It runs in the SEPARATE marketplace runner process, never in the API. Every docker invocation is an argument ARRAY passed to spawn (no
 * shell), built from fixed flags plus values TWINS generated (volume and container names from UUIDs, the pinned image digest). No caller-supplied string ever becomes a flag, path, image or command.
 *
 * Isolation policy for module containers (verified with `docker inspect` BEFORE every start; a mismatch refuses the run):
 *   no network (--network none) · read-only root filesystem · /tmp tmpfs noexec,nosuid, 16 MB · uid/gid 65534 (nobody) · all capabilities dropped · no-new-privileges · default seccomp profile
 *   pids, memory (= memory+swap) and CPU limits · nofile/nproc ulimits · private IPC · no host mounts, no docker socket, no devices, no published ports · empty environment (image PATH only)
 *   the module volume mounted READ-ONLY at /module · a wall-clock kill · bounded stdout/stderr · the image is pinned by digest and never pulled (--pull never).
 */
export interface Limits { memoryMb: number; pids: number; cpus: number; wallMs: number; outputBytes: number; tmpfsMb: number; nofile: number }
export const DEFAULT_LIMITS: Limits = { memoryMb: 64, pids: 64, cpus: 0.5, wallMs: 10_000, outputBytes: 65_536, tmpfsMb: 16, nofile: 64 };
export interface ExecResult { code: number | null; stdout: string; stderr: string; timedOut: boolean; overflow: boolean }
export type Exec = (args: string[], o?: { stdin?: Buffer | string; timeoutMs?: number; maxBytes?: number; onTimeout?: () => Promise<void> }) => Promise<ExecResult>;
export class RuntimeError extends Error { constructor(readonly code: string, message?: string) { super(message ?? code); this.name = "RuntimeError"; } }

const NAME = /^[a-z0-9][a-z0-9_.-]{1,120}$/;
/** Minimal environment for the docker CLI itself (never forwarded into containers: docker passes no host environment unless told to with -e, which this driver never does). */
const cliEnv = (): NodeJS.ProcessEnv => { const e: NodeJS.ProcessEnv = {}; for (const k of ["PATH", "HOME", "DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_CONFIG"]) if (process.env[k]) e[k] = process.env[k]; return e; };

export function spawnExec(bin = "docker"): Exec {
  return (args, o = {}) => new Promise((resolve) => {
    const child = spawn(bin, args, { shell: false, env: cliEnv(), stdio: ["pipe", "pipe", "pipe"] });
    const max = o.maxBytes ?? 1_048_576; let out: Buffer = Buffer.alloc(0), err: Buffer = Buffer.alloc(0), overflow = false, timedOut = false, done = false, stopped = false;
    const stop = (): void => { if (stopped) return; stopped = true; void (o.onTimeout ? o.onTimeout() : Promise.resolve(child.kill("SIGKILL"))); };
    const cap = (b: Buffer, add: Buffer): Buffer => { if (b.length + add.length > max) { overflow = true; return Buffer.concat([b, add.subarray(0, Math.max(0, max - b.length))]); } return Buffer.concat([b, add]); };
    child.stdout.on("data", (d: Buffer) => { out = cap(out, d); if (overflow) stop(); }); // output beyond the cap stops the run
    child.stderr.on("data", (d: Buffer) => { err = Buffer.concat([err, d]).subarray(0, 16_384); });
    const timer = o.timeoutMs ? setTimeout(() => { timedOut = true; stop(); }, o.timeoutMs) : null;
    child.on("error", () => { if (done) return; done = true; if (timer) clearTimeout(timer); resolve({ code: null, stdout: "", stderr: "docker CLI unavailable", timedOut, overflow }); });
    child.on("close", (code) => { if (done) return; done = true; if (timer) clearTimeout(timer); resolve({ code, stdout: out.toString("utf8"), stderr: err.toString("utf8"), timedOut, overflow }); });
    child.stdin.on("error", () => undefined);
    if (o.stdin !== undefined) child.stdin.end(o.stdin); else child.stdin.end();
  });
}

export interface PreflightCheck { id: string; ok: boolean; detail: string }
export interface Preflight { status: "READY" | "BLOCKED"; checks: PreflightCheck[]; rootless: boolean; engine: string | null; checkedAt: string }

export class DockerDriver {
  readonly limits: Limits;
  constructor(private readonly o: { image: string; exec?: Exec; limits?: Partial<Limits>; requireRootless?: boolean; now?: () => Date }) {
    this.limits = { ...DEFAULT_LIMITS, ...(o.limits ?? {}) };
    if (!/^[a-z0-9./-]+@sha256:[0-9a-f]{64}$/.test(o.image)) throw new RuntimeError("IMAGE_NOT_PINNED", "the runtime image must be referenced by digest");
  }
  private get exec(): Exec { return this.o.exec ?? (this._exec ??= spawnExec()); }
  private _exec?: Exec;

  /** The fixed policy flags for a module container. Exposed for tests (and asserted against `docker inspect`). */
  policyArgs(name: string, labels: Record<string, string>, volume: string | null): string[] {
    if (!NAME.test(name) || (volume !== null && !NAME.test(volume))) throw new RuntimeError("NAME_INVALID");
    const L = this.limits, mem = `${L.memoryMb}m`;
    return [
      "--name", name, "--pull", "never", "--network", "none", "--read-only", "--tmpfs", `/tmp:rw,noexec,nosuid,nodev,size=${L.tmpfsMb}m`,
      "--user", "65534:65534", "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--ipc", "none",
      "--pids-limit", String(L.pids), "--memory", mem, "--memory-swap", mem, "--cpus", String(L.cpus),
      "--ulimit", `nofile=${L.nofile}:${L.nofile}`, "--ulimit", `nproc=${L.pids}:${L.pids}`, "--ulimit", "core=0:0",
      "--log-driver", "none", "--workdir", volume ? "/module" : "/", "-i",
      ...Object.entries(labels).flatMap(([k, v]) => ["--label", `${k}=${v}`]),
      ...(volume ? ["--mount", `type=volume,source=${volume},target=/module,readonly`] : []),
    ];
  }

  /** Checks a created container's real configuration against the policy. Returns the list of violations. */
  verifyInspect(info: Record<string, unknown>, volume: string | null): string[] {
    const h = (info["HostConfig"] ?? {}) as Record<string, unknown>, c = (info["Config"] ?? {}) as Record<string, unknown>, L = this.limits, v: string[] = [];
    if (h["NetworkMode"] !== "none") v.push("network");
    if (h["ReadonlyRootfs"] !== true) v.push("rootfs-writable");
    if (h["Privileged"] !== false) v.push("privileged");
    if (!Array.isArray(h["CapDrop"]) || !(h["CapDrop"] as string[]).some((x) => x.toUpperCase() === "ALL")) v.push("capabilities");
    if (Array.isArray(h["CapAdd"]) && (h["CapAdd"] as unknown[]).length) v.push("cap-add");
    if (!Array.isArray(h["SecurityOpt"]) || !(h["SecurityOpt"] as string[]).some((x) => x.startsWith("no-new-privileges"))) v.push("no-new-privileges");
    if ((h["SecurityOpt"] as string[] | null)?.some((x) => /seccomp[=:]unconfined|apparmor[=:]unconfined/.test(x))) v.push("seccomp-unconfined");
    if (h["PidsLimit"] !== L.pids) v.push("pids-limit");
    if (h["Memory"] !== L.memoryMb * 1_048_576 || h["MemorySwap"] !== L.memoryMb * 1_048_576) v.push("memory-limit");
    if (h["NanoCpus"] !== Math.round(L.cpus * 1e9)) v.push("cpu-limit");
    if (h["PidMode"] && h["PidMode"] !== "") v.push("pid-namespace");
    if (h["UsernsMode"] === "host") v.push("userns-host");
    if (h["IpcMode"] !== "none") v.push("ipc");
    if ((h["Binds"] as unknown[] | null)?.length) v.push("host-bind");
    if ((h["Devices"] as unknown[] | null)?.length) v.push("devices");
    if (h["PublishAllPorts"] === true || Object.keys((h["PortBindings"] as object | null) ?? {}).length) v.push("ports");
    const tmpfs = (h["Tmpfs"] ?? {}) as Record<string, string>; if (Object.keys(tmpfs).join(",") !== "/tmp" || !/noexec/.test(tmpfs["/tmp"] ?? "") || !/nosuid/.test(tmpfs["/tmp"] ?? "")) v.push("tmpfs");
    if (c["User"] !== "65534:65534") v.push("user");
    if (((c["Env"] as string[] | null) ?? []).some((e) => !e.startsWith("PATH="))) v.push("environment");
    const mounts = (info["Mounts"] ?? []) as Array<Record<string, unknown>>;
    if (volume === null ? mounts.length !== 0 : !(mounts.length === 1 && mounts[0]?.["Type"] === "volume" && mounts[0]?.["Name"] === volume && mounts[0]?.["Destination"] === "/module" && mounts[0]?.["RW"] === false)) v.push("mounts");
    if (mounts.some((m) => String(m["Source"] ?? "").includes("docker.sock"))) v.push("docker-socket");
    return v;
  }

  private async inspect(kind: "container" | "volume" | "image", name: string): Promise<Record<string, unknown> | null> {
    const r = await this.exec([kind, "inspect", name]); if (r.code !== 0) return null;
    try { return (JSON.parse(r.stdout) as Array<Record<string, unknown>>)[0] ?? null; } catch { return null; }
  }

  /** Real preflight: engine reachable, security options, pinned image present (never pulled), and a FUNCTIONAL probe that the policy is enforced (no IPv4 route, read-only root, uid 65534, an egress attempt fails). */
  async preflight(): Promise<Preflight> {
    const checks: PreflightCheck[] = [], at = (this.o.now ?? (() => new Date()))().toISOString();
    const info = await this.exec(["info", "--format", "{{json .}}"]);
    let engine: string | null = null, rootless = false;
    if (info.code !== 0) { checks.push({ id: "engine", ok: false, detail: "container engine not reachable" }); return { status: "BLOCKED", checks, rootless, engine, checkedAt: at }; }
    let i: Record<string, unknown> = {}; try { i = JSON.parse(info.stdout) as Record<string, unknown>; } catch { /* checked below */ }
    engine = typeof i["ServerVersion"] === "string" ? `docker ${i["ServerVersion"] as string}` : null;
    const sec = (i["SecurityOptions"] as string[] | undefined) ?? [];
    rootless = sec.some((s) => s.includes("rootless"));
    checks.push({ id: "engine", ok: engine !== null, detail: engine ?? "unknown engine" });
    checks.push({ id: "seccomp", ok: sec.some((s) => /name=seccomp/.test(s) && !/unconfined/.test(s)), detail: sec.find((s) => s.includes("seccomp")) ?? "no seccomp profile" });
    checks.push({ id: "cgroup-v2", ok: i["CgroupVersion"] === "2", detail: `cgroup v${String(i["CgroupVersion"] ?? "?")}` });
    checks.push({ id: "rootless", ok: rootless || !this.o.requireRootless, detail: rootless ? "rootless engine" : this.o.requireRootless ? "engine is not rootless and TWINS_MARKETPLACE_REQUIRE_ROOTLESS is set" : "engine is not rootless (accepted: see limitations)" });
    const img = await this.inspect("image", this.o.image);
    checks.push({ id: "runtime-image", ok: img !== null, detail: img ? `${this.o.image.split("@")[0] as string} present by digest` : "pinned runtime image is not present locally (never pulled automatically)" });
    if (checks.every((c) => c.ok)) {
      const name = `twins-probe-${Math.random().toString(16).slice(2, 10)}`;
      const r = await this.runContainer(name, { "twins.marketplace": "probe" }, null, ["/bin/sh", "-c", "echo ROUTES=$(($(wc -l < /proc/net/route) - 1)); (touch /probe 2>/dev/null && echo ROOT_RW) || echo ROOT_RO; id -u; (wget -q -T 2 -O- http://1.1.1.1 >/dev/null 2>&1 && echo NET_OK) || echo NET_NONE"], "");
      const lines = r.stdout.trim().split("\n");
      const ok = r.violations.length === 0 && r.exitCode === 0 && lines.join(" ") === "ROUTES=0 ROOT_RO 65534 NET_NONE";
      checks.push({ id: "enforcement-probe", ok, detail: ok ? "probe container: no routes, read-only root, uid 65534, egress attempt failed" : `probe failed (${r.violations.join(",") || r.error || lines.join(" ").slice(0, 120)})` });
    }
    return { status: checks.every((c) => c.ok) ? "READY" : "BLOCKED", checks, rootless, engine, checkedAt: at };
  }

  /** create -> inspect + verify policy -> start (attached, stdin) under a wall-clock kill -> inspect exit state -> remove. Always removes the container. */
  async runContainer(name: string, labels: Record<string, string>, volume: string | null, command: string[], stdin: string): Promise<{ exitCode: number | null; stdout: string; stderr: string; timedOut: boolean; oomKilled: boolean; overflow: boolean; violations: string[]; durationMs: number; error: string | null }> {
    const t0 = Date.now();
    const created = await this.exec(["create", ...this.policyArgs(name, labels, volume), this.o.image, ...command]);
    if (created.code !== 0) return { exitCode: null, stdout: "", stderr: "", timedOut: false, oomKilled: false, overflow: false, violations: [], durationMs: Date.now() - t0, error: "CREATE_FAILED" };
    try {
      const info = await this.inspect("container", name), violations = info ? this.verifyInspect(info, volume) : ["inspect"];
      if (violations.length) return { exitCode: null, stdout: "", stderr: "", timedOut: false, oomKilled: false, overflow: false, violations, durationMs: Date.now() - t0, error: "POLICY_VIOLATION" };
      const r = await this.exec(["start", "-a", "-i", name], { stdin, timeoutMs: this.limits.wallMs, maxBytes: this.limits.outputBytes, onTimeout: async () => { await this.exec(["kill", name]); } });
      const after = await this.inspect("container", name), st = (after?.["State"] ?? {}) as Record<string, unknown>;
      return { exitCode: typeof st["ExitCode"] === "number" ? (st["ExitCode"] as number) : r.code, stdout: r.stdout, stderr: r.stderr.slice(0, 2000), timedOut: r.timedOut, oomKilled: st["OOMKilled"] === true, overflow: r.overflow, violations: [], durationMs: Date.now() - t0, error: null };
    } finally { await this.exec(["rm", "-f", "-v", name]); }
  }

  private helperArgs(name: string, volume: string, ro: boolean, labels: Record<string, string>): string[] {
    return ["--name", name, "--pull", "never", "--network", "none", "--read-only", "--user", "0:0", "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--pids-limit", "32", "--memory", "64m", "--memory-swap", "64m", "--log-driver", "none", "-i", "--label", "twins.marketplace=staging", ...Object.entries(labels).flatMap(([k, v]) => ["--label", `${k}=${v}`]), "--mount", `type=volume,source=${volume},target=/m${ro ? ",readonly" : ""}`];
  }
  /** Writes a VERIFIED archive into a fresh labelled volume through a no-network staging container, then re-reads every staged file's sha256 from a second read-only container and compares. Never touches a volume that already exists. */
  async stage(volume: string, labels: Record<string, string>, archive: Buffer, files: Array<{ path: string; sha256: string }>, helperLabels: Record<string, string> = {}): Promise<{ ok: boolean; code: string | null; created: boolean }> {
    if (!NAME.test(volume)) throw new RuntimeError("NAME_INVALID");
    if (await this.inspect("volume", volume)) return { ok: false, code: "VOLUME_EXISTS", created: false };
    const mk = await this.exec(["volume", "create", ...Object.entries(labels).flatMap(([k, v]) => ["--label", `${k}=${v}`]), volume]); if (mk.code !== 0) return { ok: false, code: "VOLUME_CREATE_FAILED", created: false };
    const sname = `twins-stage-${volume}`.slice(0, 120);
    try {
      const x = await this.exec(["run", "--rm", ...this.helperArgs(sname, volume, false, helperLabels), this.o.image, "tar", "-x", "-f", "-", "-C", "/m"], { stdin: archive, timeoutMs: 30_000, onTimeout: async () => { await this.exec(["kill", sname]); } });
      if (x.code !== 0) return { ok: false, code: "STAGING_FAILED", created: true };
    } finally { await this.exec(["rm", "-f", sname]); }
    const v = await this.verifyStaged(volume, files, helperLabels);
    return { ok: v.ok, code: v.code, created: true };
  }
  /** Re-reads every file in a staged volume (read-only helper container) and compares it with the inspected artifact: same set of paths, same sha256, nothing else (no links, devices or extra files). */
  async verifyStaged(volume: string, files: Array<{ path: string; sha256: string }>, helperLabels: Record<string, string> = {}): Promise<{ ok: boolean; code: string | null }> {
    if (!NAME.test(volume)) throw new RuntimeError("NAME_INVALID");
    const vname = `twins-verify-${volume}`.slice(0, 120);
    try {
      const ls = await this.exec(["run", "--rm", ...this.helperArgs(vname, volume, true, helperLabels), this.o.image, "/bin/sh", "-c", "cd /m && find . -type f -exec sha256sum {} + ; echo ---; find . ! -type f ! -type d"], { timeoutMs: 30_000, onTimeout: async () => { await this.exec(["kill", vname]); } });
      if (ls.code !== 0) return { ok: false, code: "STAGING_VERIFY_FAILED" };
      const [sums, others] = ls.stdout.split("---\n") as [string, string | undefined];
      if ((others ?? "").trim() !== "") return { ok: false, code: "STAGED_UNEXPECTED_ENTRY" };
      const got = new Map(sums.trim().split("\n").filter(Boolean).map((l) => { const [h, p] = l.split(/\s+/, 2) as [string, string]; return [p.replace(/^\.\//, ""), h] as const; }));
      return got.size === files.length && files.every((f) => got.get(f.path) === f.sha256) ? { ok: true, code: null } : { ok: false, code: "STAGED_DIGEST_MISMATCH" };
    } finally { await this.exec(["rm", "-f", vname]); }
  }
  /** The labels of a volume, or null when it does not exist (used to confirm a volume really belongs to the installation and version before trusting it). */
  async volumeLabels(volume: string): Promise<Record<string, string> | null> { if (!NAME.test(volume)) return null; const v = await this.inspect("volume", volume); return v ? ((v["Labels"] ?? {}) as Record<string, string>) : null; }
  /** Removes every container labelled with this job (run, staging and verify helpers) and verifies none remain. */
  async removeJobContainers(jobId: string): Promise<{ removed: number; verified: boolean }> {
    const label = `label=twins.job=${jobId}`, ids = (await this.exec(["ps", "-a", "-q", "--filter", label])).stdout.split("\n").filter(Boolean);
    if (ids.length) await this.exec(["rm", "-f", "-v", ...ids]);
    const left = (await this.exec(["ps", "-a", "-q", "--filter", label]));
    return { removed: ids.length, verified: left.code === 0 && left.stdout.trim() === "" };
  }
  async volumeExists(volume: string): Promise<boolean> { return NAME.test(volume) && (await this.inspect("volume", volume)) !== null; }

  /** Removes every container and volume carrying the installation label, then VERIFIES none remain. */
  async cleanup(installationId: string): Promise<{ verified: boolean; containersRemoved: number; volumesRemoved: number }> {
    const label = `label=twins.installation=${installationId}`;
    const cs = (await this.exec(["ps", "-a", "-q", "--filter", label])).stdout.split("\n").filter(Boolean);
    if (cs.length) await this.exec(["rm", "-f", "-v", ...cs]);
    const vs = (await this.exec(["volume", "ls", "-q", "--filter", label])).stdout.split("\n").filter(Boolean);
    for (const v of vs) await this.exec(["volume", "rm", "-f", v]);
    const left = (await this.exec(["ps", "-a", "-q", "--filter", label])).stdout.trim() + (await this.exec(["volume", "ls", "-q", "--filter", label])).stdout.trim();
    return { verified: left === "", containersRemoved: cs.length, volumesRemoved: vs.length };
  }
  /** Orphan sweep: removes run/probe/staging containers OLDER than minAgeSeconds. A live container never lives that long (wall-clock limit, staging timeout), so a concurrent runner's container is never touched. Module volumes are kept. */
  async sweepOrphans(minAgeSeconds = 600, now: () => number = Date.now): Promise<{ removed: number; checked: number }> {
    let removed = 0, checked = 0;
    for (const kind of ["run", "probe", "staging"]) {
      const ids = (await this.exec(["ps", "-a", "-q", "--filter", `label=twins.marketplace=${kind}`])).stdout.split("\n").filter(Boolean);
      for (const id of ids) {
        checked++; const info = await this.inspect("container", id), created = Date.parse(String(info?.["Created"] ?? ""));
        if (Number.isFinite(created) && now() - created >= minAgeSeconds * 1000) { await this.exec(["rm", "-f", "-v", id]); removed++; }
      }
    }
    return { removed, checked };
  }
  async removeVolume(volume: string): Promise<boolean> { if (!NAME.test(volume)) return false; await this.exec(["volume", "rm", "-f", volume]); return !(await this.volumeExists(volume)); }
}
