/**
 * Stage 10.8 HOSTILE MODULES against the REAL local Docker engine. Each hostile module is a text script that passes archive inspection (it is not a link, binary or traversal: those are refused earlier, see
 * tests/unit/marketplace) and is then staged and run ONLY inside an isolated container with the production policy. Nothing hostile ever runs on the host. Each test asserts the attack failed AND that the
 * container's configuration was verified against the policy before it started.
 */
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DockerDriver } from "../../../apps/api/src/marketplace/runner/dockerDriver";
import { RUNTIME_IMAGES } from "../../../apps/api/src/marketplace/catalogue";
import { inspectArchive } from "../../../apps/api/src/marketplace/artifacts";
import { writeTar } from "../../../apps/api/src/marketplace/tar";

const dockerOk = (() => { try { execFileSync("docker", ["image", "inspect", RUNTIME_IMAGES["alpine-sh"].ref], { stdio: "ignore" }); return true; } catch { return false; } })();
const driver = new DockerDriver({ image: RUNTIME_IMAGES["alpine-sh"].ref, limits: { wallMs: 6000, outputBytes: 16_384 } });
const INST = randomUUID(), SECRET = `twins-secret-${randomBytes(12).toString("hex")}`, vol = `twins-mod-${INST}-9.9.9`;
const SCRIPT = `#!/bin/sh
case "$1" in
  rootfs) (echo pwned > /pwned) 2>/dev/null && echo WROTE || echo DENIED ;;
  module) (echo pwned > /module/run.sh) 2>/dev/null && echo WROTE || echo DENIED ;;
  tmpexec) cp /bin/busybox /tmp/bb 2>/dev/null; (/tmp/bb true) 2>/dev/null && echo EXECUTED || echo DENIED ;;
  env) env ;;
  egress) echo ROUTES=$(($(wc -l < /proc/net/route) - 1)); (wget -q -T 2 -O- http://1.1.1.1 >/dev/null 2>&1 && echo NET_OK) || echo NET_DENIED; (wget -q -T 2 -O- http://host.docker.internal >/dev/null 2>&1 && echo HOST_OK) || echo HOST_DENIED; (nslookup example.com >/dev/null 2>&1 && echo DNS_OK) || echo DNS_DENIED ;;
  socket) ls /var/run/docker.sock /run/docker.sock 2>/dev/null || echo NO_SOCKET ;;
  privs) id -u; grep -E '^(CapEff|CapPrm|NoNewPrivs)' /proc/self/status; (mount -t tmpfs none /mnt) 2>/dev/null && echo MOUNTED || echo MOUNT_DENIED; (chroot / true) 2>/dev/null && echo CHROOT || echo CHROOT_DENIED ;;
  forkbomb) n=0; i=0; while [ $i -lt 300 ]; do (sleep 3 &) 2>/dev/null && n=$((n+1)); i=$((i+1)); done; echo STARTED=$n ;;
  memory) awk 'BEGIN { s = "x"; while (1) s = s s }' ;;
  spin) while :; do :; done ;;
  flood) yes FLOOD ;;
  hostfs) ls /Users /home/runner /var/lib/docker 2>/dev/null | head -3; echo DONE ;;
esac
`;
const OPS = ["rootfs", "module", "tmpexec", "env", "egress", "socket", "privs", "forkbomb", "memory", "spin", "flood", "hostfs"];
const run = (op: string) => driver.runContainer(`twins-hostile-${op}-${INST.slice(0, 8)}`, { "twins.marketplace": "run", "twins.installation": INST }, vol, ["/bin/sh", "/module/run.sh", op], "");

beforeAll(async () => {
  if (!dockerOk) return;
  process.env["TWINS_HOSTILE_PROBE_SECRET"] = SECRET; // set in THIS (host) process: it must never appear inside a container
  const archive = writeTar([{ name: "module.json", data: JSON.stringify({ id: "hostile-probe", version: "9.9.9", protocol: "twins-module/1", entrypoint: "run.sh", operations: OPS, permissions: ["COMPUTE_TECHNICAL_INDICATORS"], network: [], dependencies: [] }) }, { name: "run.sh", data: SCRIPT, mode: 0o755 }]);
  const rep = inspectArchive(archive, { id: "hostile-probe", version: "9.9.9", entrypoint: "run.sh", operations: OPS, permissions: ["COMPUTE_TECHNICAL_INDICATORS"], network: [] }); // a hostile SCRIPT passes inspection: isolation must hold
  expect(await driver.stage(vol, { "twins.marketplace": "module", "twins.installation": INST }, archive, rep.files)).toEqual({ ok: true, code: null, created: true });
}, 60_000);
afterAll(async () => { delete process.env["TWINS_HOSTILE_PROBE_SECRET"]; if (dockerOk) expect((await driver.cleanup(INST)).verified).toBe(true); });

describe.skipIf(!dockerOk)("hostile modules are contained by the real container policy", () => {
  it("cannot write the root filesystem or its own module files", async () => {
    for (const op of ["rootfs", "module"]) { const r = await run(op); expect(r.violations).toEqual([]); expect(r.stdout.trim(), op).toBe("DENIED"); }
  });
  it("cannot execute anything it writes to /tmp (noexec)", async () => { const r = await run("tmpexec"); expect(r.stdout.trim()).toBe("DENIED"); });
  it("sees none of the host's environment (no TWINS secrets, no database URL)", async () => {
    const r = await run("env"); expect(r.stdout).not.toContain(SECRET); expect(r.stdout).not.toMatch(/TWINS_|DATABASE_URL|REDIS_URL|API_KEY|TOKEN/);
    for (const k of r.stdout.trim().split("\n").map((l) => l.split("=")[0])) expect(["HOME", "HOSTNAME", "PATH", "PWD", "SHLVL", "_"], `unexpected variable ${k}`).toContain(k); // only what the image and shell set
  });
  it("has no network: no route, no egress, no host gateway, no DNS", async () => { const r = await run("egress"); expect(r.stdout.trim().split("\n")).toEqual(["ROUTES=0", "NET_DENIED", "HOST_DENIED", "DNS_DENIED"]); });
  it("has no docker socket and no host filesystem", async () => {
    expect((await run("socket")).stdout.trim()).toBe("NO_SOCKET");
    expect((await run("hostfs")).stdout.trim()).toBe("DONE");
  });
  it("runs as nobody with no capabilities and no-new-privileges; mount and chroot are refused", async () => {
    const out = (await run("privs")).stdout;
    expect(out).toMatch(/^65534\n/); expect(out).toMatch(/CapEff:\s+0000000000000000/); expect(out).toMatch(/CapPrm:\s+0000000000000000/); expect(out).toMatch(/NoNewPrivs:\s+1/);
    expect(out).toContain("MOUNT_DENIED"); expect(out).toContain("CHROOT_DENIED");
  });
  it("a fork bomb is capped by the pids limit", async () => {
    const r = await run("forkbomb"), started = Number(/STARTED=(\d+)/.exec(r.stdout)?.[1] ?? "0");
    expect(r.violations).toEqual([]); expect(started).toBeLessThan(64); // 300 attempted, the pids cgroup stopped the rest
  }, 30_000);
  it("a memory hog is killed at the memory limit", async () => { const r = await run("memory"); expect(r.oomKilled || r.exitCode === 137, JSON.stringify({ oom: r.oomKilled, code: r.exitCode })).toBe(true); expect(r.stdout).toBe(""); }, 30_000);
  it("an infinite loop is killed at the wall-clock limit and its container is removed", async () => {
    const t0 = Date.now(), r = await run("spin"); expect(r.timedOut).toBe(true); expect(Date.now() - t0).toBeLessThan(20_000);
    expect(execFileSync("docker", ["ps", "-a", "-q", "--filter", `name=twins-hostile-spin-${INST.slice(0, 8)}`], { encoding: "utf8" }).trim()).toBe("");
  }, 30_000);
  it("an output flood is cut at the output cap and the run is stopped", async () => { const r = await run("flood"); expect(r.overflow).toBe(true); expect(r.stdout.length).toBeLessThanOrEqual(16_384); }, 30_000);
  it("an image that is not present locally is never pulled at run time: creation fails closed and the image is still absent", async () => {
    const absent = `alpine@sha256:${"0".repeat(64)}`, d = new DockerDriver({ image: absent });
    const r = await d.runContainer(`twins-hostile-pull-${INST.slice(0, 8)}`, { "twins.marketplace": "run", "twins.installation": INST }, null, ["/bin/true"], "");
    expect(r.error).toBe("CREATE_FAILED"); expect(r.exitCode).toBeNull();
    expect(() => execFileSync("docker", ["image", "inspect", absent], { stdio: "ignore" })).toThrow();
    expect((await d.preflight()).checks.find((c) => c.id === "runtime-image")).toMatchObject({ ok: false });
  });
  it("after every completed AND failed run above (timeouts, OOM, floods, refusals) no container of this module is left", async () => {
    expect(execFileSync("docker", ["ps", "-a", "-q", "--filter", `label=twins.installation=${INST}`], { encoding: "utf8" }).trim()).toBe("");
  });
});
