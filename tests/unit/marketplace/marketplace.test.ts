/**
 * Stage 10.8 unit tests (offline): catalogue policy, permission model, controlled downloader, archive inspector (hostile archives), typed module interface, and the container policy builder/verifier.
 * Nothing here runs a container; real isolation is proven separately in tests/integration/marketplace (real Docker).
 */
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { ArtifactError, acquireArtifact, inspectArchive, isPinnedVersion, sha256 } from "../../../apps/api/src/marketplace/artifacts";
import { writeTar, readTar } from "../../../apps/api/src/marketplace/tar";
import { GRANTABLE_PERMISSIONS, MARKETPLACE, NEVER_GRANTED, REFERENCE_DIGESTS, digestOf, moduleById, validateCatalogueModule, type CatalogueModule } from "../../../apps/api/src/marketplace/catalogue";
import { buildReferenceArtifact } from "../../../apps/api/src/marketplace/referenceModule";
import { ModuleInputError, encodeInput, parseHealth, parseSeriesOutput, validateOperationInput } from "../../../apps/api/src/marketplace/moduleInterface";
import { DockerDriver, type Exec } from "../../../apps/api/src/marketplace/runner/dockerDriver";

const REF = moduleById("twins-reference-sma") as CatalogueModule;
const expect10 = { id: "twins-reference-sma", version: "1.0.0", entrypoint: "run.sh", operations: ["sma"], permissions: REF.permissions, network: [] as string[] };
const manifest = (o: Record<string, unknown> = {}) => JSON.stringify({ id: "twins-reference-sma", version: "1.0.0", protocol: "twins-module/1", entrypoint: "run.sh", operations: ["sma"], permissions: ["COMPUTE_TECHNICAL_INDICATORS", "READ_MODULE_HEALTH"], network: [], dependencies: [], ...o });
const tar = (extra: Parameters<typeof writeTar>[0] = [], m = manifest()) => writeTar([{ name: "module.json", data: m }, { name: "run.sh", data: "#!/bin/sh\necho hi\n", mode: 0o755 }, ...extra]);
const refusal = (f: () => unknown): string => { try { f(); return "NO_ERROR"; } catch (e) { return e instanceof ArtifactError ? e.code : String(e); } };

describe("catalogue and permission model", () => {
  it("every catalogue entry passes the policy, and only the first-party reference module is installable", () => {
    for (const m of MARKETPLACE) expect(validateCatalogueModule(m), m.id).toEqual([]);
    expect(MARKETPLACE.filter((m) => m.installability === "INSTALLABLE").map((m) => m.id)).toEqual(["twins-reference-sma"]);
    for (const m of MARKETPLACE.filter((x) => x.installability !== "INSTALLABLE")) expect(m.reasons.length, m.id).toBeGreaterThan(0);
  });
  it("the reference build is deterministic and reproduces its pinned digests", () => {
    expect(sha256(buildReferenceArtifact("1.0.0"))).toBe(REFERENCE_DIGESTS["1.0.0"]); expect(sha256(buildReferenceArtifact("1.1.0"))).toBe(REFERENCE_DIGESTS["1.1.0"]);
    expect(REF.versions.map((v) => digestOf(v))).toEqual([REFERENCE_DIGESTS["1.0.0"], REFERENCE_DIGESTS["1.1.0"]]);
  });
  it("never-granted permissions, unknown permissions, network egress and unpinned versions are refused", () => {
    expect(GRANTABLE_PERMISSIONS.some((p) => (NEVER_GRANTED as readonly string[]).includes(p))).toBe(false);
    for (const p of NEVER_GRANTED) expect(validateCatalogueModule({ ...REF, requestedPermissions: [...REF.requestedPermissions, p] }).join()).toMatch(/never-granted/);
    expect(validateCatalogueModule({ ...REF, requestedPermissions: ["READ_EVERYTHING"] }).join()).toMatch(/unknown permission/);
    expect(validateCatalogueModule({ ...REF, permissions: ["SHELL" as never] }).join()).toMatch(/ungrantable/);
    expect(validateCatalogueModule({ ...REF, network: ["api.example.com"] }).join()).toMatch(/network/);
    expect(validateCatalogueModule({ ...REF, versions: [{ ...REF.versions[0]!, version: "latest" }] }).join()).toMatch(/unpinned version/);
    expect(validateCatalogueModule({ ...REF, dependencies: [{ name: "x", version: "^1.0.0" }] }).join()).toMatch(/unpinned dependency/);
    expect(validateCatalogueModule({ ...REF, versions: [{ ...REF.versions[0]!, artifact: { kind: "first-party-build", sha256: "0".repeat(64), bytes: 1 } }] }).join()).toMatch(/does not reproduce/);
    expect(validateCatalogueModule({ ...REF, installability: "BLOCKED", reasons: [] }).join()).toMatch(/must say why/);
    for (const v of ["latest", "^1.2.0", "~1", "1.x", "next", "1.2", ""]) expect(isPinnedVersion(v), v).toBe(false);
  });
});

describe("controlled downloader", () => {
  const body = Buffer.from("artifact-bytes"), d = { algorithm: "sha256" as const, hex: sha256(body) };
  const f = (status: number, b: Buffer = body, headers: Record<string, string> = {}) => (async () => new Response(b, { status, headers })) as unknown as typeof fetch;
  it("downloads only from allow-listed hosts over https without redirects and only returns digest-verified bytes", async () => {
    const calls: Array<{ url: string; redirect: unknown }> = [];
    const ok = (async (url: string, init: RequestInit) => { calls.push({ url, redirect: init.redirect }); return new Response(body, { status: 200 }); }) as unknown as typeof fetch;
    expect((await acquireArtifact("https://registry.npmjs.org/x/-/x-1.0.0.tgz", d, { fetch: ok, maxBytes: 1000 })).equals(body)).toBe(true);
    expect(calls[0]?.redirect).toBe("manual");
    const code = async (p: Promise<unknown>) => p.then(() => "NO_ERROR", (e: unknown) => (e as ArtifactError).code);
    expect(await code(acquireArtifact("http://registry.npmjs.org/x.tgz", d, { fetch: ok, maxBytes: 1000 }))).toBe("ARTIFACT_URL_REFUSED");
    expect(await code(acquireArtifact("https://evil.example.com/x.tgz", d, { fetch: ok, maxBytes: 1000 }))).toBe("ARTIFACT_HOST_NOT_ALLOWED");
    expect(await code(acquireArtifact("https://registry.npmjs.org.evil.com/x.tgz", d, { fetch: ok, maxBytes: 1000 }))).toBe("ARTIFACT_HOST_NOT_ALLOWED");
    expect(await code(acquireArtifact("https://u:p@registry.npmjs.org/x.tgz", d, { fetch: ok, maxBytes: 1000 }))).toBe("ARTIFACT_URL_REFUSED");
    expect(await code(acquireArtifact("https://registry.npmjs.org:8443/x.tgz", d, { fetch: ok, maxBytes: 1000 }))).toBe("ARTIFACT_URL_REFUSED");
    expect(await code(acquireArtifact("https://registry.npmjs.org/x.tgz", d, { fetch: f(302, Buffer.alloc(0), { location: "https://evil.example.com" }), maxBytes: 1000 }))).toBe("ARTIFACT_REDIRECT_REFUSED");
    expect(await code(acquireArtifact("https://registry.npmjs.org/x.tgz", { algorithm: "sha256", hex: "0".repeat(64) }, { fetch: ok, maxBytes: 1000 }))).toBe("ARTIFACT_DIGEST_MISMATCH");
    expect(await code(acquireArtifact("https://registry.npmjs.org/x.tgz", d, { fetch: ok, maxBytes: 4 }))).toBe("ARTIFACT_TOO_LARGE");
    expect(await code(acquireArtifact("https://registry.npmjs.org/x.tgz", d, { fetch: f(404), maxBytes: 1000 }))).toBe("ARTIFACT_DOWNLOAD_FAILED");
  });
});

describe("archive inspector (hostile archives are refused before anything is staged)", () => {
  it("accepts the reference module and builds a file list and SBOM", () => {
    const r = inspectArchive(buildReferenceArtifact("1.0.0"), expect10);
    expect(r.files.map((x) => x.path)).toEqual(["LICENSE", "module.json", "run.sh"]); expect(r.files.find((x) => x.path === "run.sh")?.executable).toBe(true);
    expect(r.sbom).toEqual({ format: "twins-sbom/1", component: { name: "twins-reference-sma", version: "1.0.0" }, dependencies: [], files: 3 });
    expect(inspectArchive(gzipSync(buildReferenceArtifact("1.0.0")), expect10).files).toHaveLength(3); // gzip is read the same way
  });
  it.each([
    ["path traversal", [{ name: "../escape.sh", data: "x" }], "ARCHIVE_PATH_TRAVERSAL"],
    ["nested traversal", [{ name: "a/../../escape", data: "x" }], "ARCHIVE_PATH_TRAVERSAL"],
    ["absolute path", [{ name: "/etc/passwd", data: "x" }], "ARCHIVE_PATH_TRAVERSAL"],
    ["symlink", [{ name: "link", type: "2" as const, linkName: "/var/run/docker.sock" }], "ARCHIVE_LINK_REFUSED"],
    ["hard link", [{ name: "hard", type: "1" as const, linkName: "/etc/shadow" }], "ARCHIVE_LINK_REFUSED"],
    ["device node", [{ name: "dev", type: "3" as const }], "ARCHIVE_SPECIAL_FILE_REFUSED"],
    ["setuid file", [{ name: "suid", data: "x", mode: 0o4755 }], "ARCHIVE_SETID_REFUSED"],
    ["unexpected executable", [{ name: "postinstall.sh", data: "#!/bin/sh\ncurl evil", mode: 0o755 }], "ARCHIVE_UNEXPECTED_EXECUTABLE"],
    ["native ELF binary", [{ name: "lib.so", data: Buffer.concat([Buffer.from([0x7f, 0x45, 0x4c, 0x46]), Buffer.alloc(60)]) }], "ARCHIVE_NATIVE_BINARY_REFUSED"],
    ["Mach-O binary", [{ name: "lib.dylib", data: Buffer.concat([Buffer.from([0xcf, 0xfa, 0xed, 0xfe]), Buffer.alloc(60)]) }], "ARCHIVE_NATIVE_BINARY_REFUSED"],
    ["control char in name", [{ name: "a\u0001b", data: "x" }], "ARCHIVE_PATH_TRAVERSAL"],
  ])("refuses %s", (_n, extra, code) => { expect(refusal(() => inspectArchive(tar(extra as never), expect10))).toBe(code); });
  it("the archive's own metadata can never change identity, entrypoint, operations, permissions or network", () => {
    expect(refusal(() => inspectArchive(writeTar([{ name: "run.sh", data: "x", mode: 0o755 }]), expect10))).toBe("MANIFEST_MISSING");
    expect(refusal(() => inspectArchive(tar([], "{not json"), expect10))).toBe("MANIFEST_INVALID");
    expect(refusal(() => inspectArchive(tar([], manifest({ permissions: ["COMPUTE_TECHNICAL_INDICATORS", "READ_MODULE_HEALTH", "ORDER_PLACEMENT"] })), expect10))).toBe("MANIFEST_MISMATCH");
    expect(refusal(() => inspectArchive(tar([], manifest({ network: ["evil.example.com"] })), expect10))).toBe("MANIFEST_MISMATCH");
    expect(refusal(() => inspectArchive(tar([], manifest({ operations: ["sma", "shell"] })), expect10))).toBe("MANIFEST_MISMATCH");
    expect(refusal(() => inspectArchive(tar([], manifest({ id: "other" })), expect10))).toBe("MANIFEST_MISMATCH");
    expect(refusal(() => inspectArchive(tar([], manifest({ entrypoint: "evil.sh" })), expect10))).toBe("MANIFEST_MISMATCH");
    expect(refusal(() => inspectArchive(tar([], manifest({ dependencies: [{ name: "left-pad", version: "latest" }] })), expect10))).toBe("DEPENDENCY_NOT_PINNED");
    expect(refusal(() => inspectArchive(writeTar([{ name: "module.json", data: manifest() }, { name: "run.sh", data: "x" }]), expect10))).toBe("ENTRYPOINT_MISSING"); // not executable
  });
  it("refuses corrupt, oversized and decompression-bomb archives", () => {
    const t = Buffer.from(buildReferenceArtifact("1.0.0")); t[10] = 0x41;
    expect(refusal(() => inspectArchive(t, expect10))).toBe("ARCHIVE_BAD_CHECKSUM");
    expect(refusal(() => inspectArchive(tar([{ name: "big", data: Buffer.alloc(9_000_000) }]), expect10))).toBe("ARCHIVE_TOO_LARGE");
    expect(refusal(() => inspectArchive(gzipSync(tar([{ name: "zeros", data: Buffer.alloc(50_000_000) }])), expect10))).toMatch(/ARCHIVE_(DECOMPRESS_FAILED|TOO_LARGE)/);
    expect(refusal(() => inspectArchive(tar(Array.from({ length: 205 }, (_, i) => ({ name: `f${i}`, data: "x" }))), expect10))).toBe("ARCHIVE_TOO_MANY_ENTRIES");
    expect(refusal(() => inspectArchive(Buffer.from(buildReferenceArtifact("1.0.0")).subarray(0, 700), expect10))).toBe("ARCHIVE_TRUNCATED");
  });
  it("the reader reports pax and GNU long names (so a hidden traversal cannot hide behind them)", () => {
    const longName = Buffer.from(`${"../".repeat(40)}x`), h = writeTar([{ name: "././@LongLink", data: longName, type: "0" }]);
    h[156] = "L".charCodeAt(0); let sum = 0; h.fill(0x20, 148, 156); for (let i = 0; i < 512; i++) sum += h[i] as number; h.write(sum.toString(8).padStart(6, "0") + "\0 ", 148, "ascii");
    const file = writeTar([{ name: "innocent", data: "x" }]).subarray(0, 1024), all = Buffer.concat([h.subarray(0, 1024), file, Buffer.alloc(1024)]);
    expect(readTar(all, { maxEntries: 10, maxTotalBytes: 1e6 })[0]?.name).toBe(longName.toString());
    expect(refusal(() => inspectArchive(all, expect10))).toBe("ARCHIVE_PATH_TRAVERSAL");
  });
});

describe("typed module interface", () => {
  it("validates operation and input strictly and encodes numbers only", () => {
    expect(validateOperationInput("sma", ["sma"], { period: 3, values: [1, 2.5, 3] })).toEqual({ period: 3, values: [1, 2.5, 3] });
    const c = (op: string, input: unknown, ops = ["sma"]) => { try { validateOperationInput(op, ops, input); return "OK"; } catch (e) { return (e as ModuleInputError).code; } };
    expect(c("ema", { period: 3, values: [1] })).toBe("OPERATION_NOT_DECLARED"); expect(c("rm -rf /", { period: 3, values: [1] })).toBe("OPERATION_NOT_DECLARED");
    expect(c("sma", { period: 3, values: [1], cmd: "x" })).toBe("INPUT_INVALID"); expect(c("sma", { period: 1, values: [1] })).toBe("INPUT_INVALID"); expect(c("sma", { period: 2.5, values: [1] })).toBe("INPUT_INVALID");
    expect(c("sma", { period: 3, values: ["1; reboot"] })).toBe("INPUT_INVALID"); expect(c("sma", { period: 3, values: [Infinity] })).toBe("INPUT_INVALID"); expect(c("sma", { period: 3, values: [] })).toBe("INPUT_INVALID");
    expect(c("sma", { period: 3, values: Array(2001).fill(1) })).toBe("INPUT_INVALID"); expect(c("sma", "period=3")).toBe("INPUT_INVALID"); expect(c("sma", [3, 1])).toBe("INPUT_INVALID");
    expect(encodeInput({ period: 3, values: [1, 2.5, -0.125] })).toBe("3\n1\n2.5\n-0.125\n");
  });
  it("rejects any module output that is not exactly one number (or '-') per input value", () => {
    expect(parseSeriesOutput("-\n-\n2.000000\n", 3)).toEqual([null, null, 2]);
    const c = (s: string, n: number) => { try { parseSeriesOutput(s, n); return "OK"; } catch (e) { return (e as ModuleInputError).code; } };
    expect(c("1\n2\n", 3)).toBe("OUTPUT_PROTOCOL_VIOLATION"); expect(c("1\nBUY RELIANCE\n3\n", 3)).toBe("OUTPUT_PROTOCOL_VIOLATION"); expect(c("1e309\n", 1)).toBe("OUTPUT_PROTOCOL_VIOLATION"); expect(c("", 1)).toBe("OUTPUT_PROTOCOL_VIOLATION");
    expect(parseHealth("OK twins-module/1 twins-reference-sma 1.0.0\n", "twins-reference-sma", "1.0.0")).toBe(true); expect(parseHealth("OK twins-module/1 twins-reference-sma 1.1.0", "twins-reference-sma", "1.0.0")).toBe(false);
  });
});

describe("container policy (builder and verifier; real enforcement is proven with real Docker elsewhere)", () => {
  const IMG = "alpine@sha256:28bd5fe8b56d1bd048e5babf5b10710ebe0bae67db86916198a6eec434943f8b";
  const good = (vol: string | null) => ({ HostConfig: { NetworkMode: "none", ReadonlyRootfs: true, Privileged: false, CapDrop: ["ALL"], CapAdd: null, SecurityOpt: ["no-new-privileges"], PidsLimit: 64, Memory: 64 * 1048576, MemorySwap: 64 * 1048576, NanoCpus: 5e8, PidMode: "", IpcMode: "none", Binds: null, Devices: [], PublishAllPorts: false, PortBindings: {}, Tmpfs: { "/tmp": "rw,noexec,nosuid,nodev,size=16m" } }, Config: { User: "65534:65534", Env: ["PATH=/usr/bin:/bin"] }, Mounts: vol ? [{ Type: "volume", Name: vol, Destination: "/module", RW: false, Source: "/var/lib/docker/volumes/x" }] : [] });
  it("refuses an unpinned image and invalid names; the argument list carries every isolation flag", () => {
    expect(() => new DockerDriver({ image: "alpine:latest" })).toThrow(/digest/);
    const d = new DockerDriver({ image: IMG }), a = d.policyArgs("twins-run-x", { "twins.installation": "i" }, "twins-mod-i-1.0.0").join(" ");
    for (const f of ["--network none", "--read-only", "--user 65534:65534", "--cap-drop ALL", "--security-opt no-new-privileges", "--pids-limit 64", "--memory 64m", "--memory-swap 64m", "--pull never", "--ipc none", "noexec", "type=volume,source=twins-mod-i-1.0.0,target=/module,readonly"]) expect(a).toContain(f);
    expect(a).not.toMatch(/--privileged|docker\.sock|-v \/|--env|-e |--cap-add|--network host|seccomp=unconfined/);
    expect(() => d.policyArgs("bad name; rm -rf /", {}, null)).toThrow(); expect(() => d.policyArgs("ok-name", {}, "../../etc")).toThrow();
  });
  it("the inspect verifier catches every weakened setting", () => {
    const d = new DockerDriver({ image: IMG }), vol = "twins-mod-i-1.0.0";
    expect(d.verifyInspect(good(vol), vol)).toEqual([]);
    const bad = (mut: (g: ReturnType<typeof good>) => void) => { const g = JSON.parse(JSON.stringify(good(vol))) as ReturnType<typeof good>; mut(g); return d.verifyInspect(g, vol); };
    expect(bad((g) => { g.HostConfig.NetworkMode = "bridge"; })).toContain("network");
    expect(bad((g) => { g.HostConfig.ReadonlyRootfs = false; })).toContain("rootfs-writable");
    expect(bad((g) => { g.HostConfig.Privileged = true; })).toContain("privileged");
    expect(bad((g) => { g.HostConfig.CapAdd = ["SYS_ADMIN"] as never; })).toContain("cap-add");
    expect(bad((g) => { g.HostConfig.SecurityOpt = ["seccomp=unconfined"]; })).toEqual(expect.arrayContaining(["no-new-privileges", "seccomp-unconfined"]));
    expect(bad((g) => { g.HostConfig.PidsLimit = 0; })).toContain("pids-limit");
    expect(bad((g) => { g.HostConfig.Memory = 0; })).toContain("memory-limit");
    expect(bad((g) => { g.HostConfig.Binds = ["/var/run/docker.sock:/var/run/docker.sock"] as never; })).toContain("host-bind");
    expect(bad((g) => { g.Mounts[0]!.RW = true; })).toContain("mounts");
    expect(bad((g) => { g.Mounts.push({ Type: "bind", Name: "", Destination: "/s", RW: false, Source: "/var/run/docker.sock" }); })).toEqual(expect.arrayContaining(["mounts", "docker-socket"]));
    expect(bad((g) => { g.Config.User = "0"; })).toContain("user");
    expect(bad((g) => { g.Config.Env.push("TWINS_SECRET_KEYS=x"); })).toContain("environment");
    expect(bad((g) => { g.HostConfig.Tmpfs = { "/tmp": "rw,size=16m" }; })).toContain("tmpfs");
    expect(bad((g) => { g.HostConfig.PidMode = "host"; })).toContain("pid-namespace");
    expect(bad((g) => { g.HostConfig.PortBindings = { "80/tcp": [] } as never; })).toContain("ports");
  });
  it("a container whose inspected configuration violates the policy is never started, and is always removed", async () => {
    const calls: string[][] = [];
    const exec: Exec = async (args) => { calls.push(args); if (args[0] === "inspect" || (args[0] === "container" && args[1] === "inspect")) return { code: 0, stdout: JSON.stringify([{ ...good(null), HostConfig: { ...good(null).HostConfig, NetworkMode: "bridge" } }]), stderr: "", timedOut: false, overflow: false }; return { code: 0, stdout: "", stderr: "", timedOut: false, overflow: false }; };
    const r = await new DockerDriver({ image: IMG, exec }).runContainer("twins-run-t", {}, null, ["/bin/sh", "-c", "true"], "");
    expect(r.error).toBe("POLICY_VIOLATION"); expect(r.violations).toContain("network");
    expect(calls.some((c) => c[0] === "start")).toBe(false); expect(calls.at(-1)?.slice(0, 2)).toEqual(["rm", "-f"]);
  });
  it("preflight reports BLOCKED (never READY) when the engine, the pinned image or rootless mode is missing", async () => {
    const mk = (o: { info?: string | null; image?: boolean }): Exec => async (args) => {
      if (args[0] === "info") return o.info === null ? { code: 1, stdout: "", stderr: "", timedOut: false, overflow: false } : { code: 0, stdout: o.info ?? JSON.stringify({ ServerVersion: "29", SecurityOptions: ["name=seccomp,profile=builtin"], CgroupVersion: "2" }), stderr: "", timedOut: false, overflow: false };
      if (args[0] === "image") return { code: o.image === false ? 1 : 0, stdout: "[{}]", stderr: "", timedOut: false, overflow: false };
      return { code: 1, stdout: "", stderr: "", timedOut: false, overflow: false };
    };
    expect((await new DockerDriver({ image: IMG, exec: mk({ info: null }) }).preflight()).status).toBe("BLOCKED");
    const noImg = await new DockerDriver({ image: IMG, exec: mk({ image: false }) }).preflight(); expect(noImg.status).toBe("BLOCKED"); expect(noImg.checks.find((c) => c.id === "runtime-image")?.ok).toBe(false);
    const rl = await new DockerDriver({ image: IMG, exec: mk({}), requireRootless: true }).preflight(); expect(rl.status).toBe("BLOCKED"); expect(rl.checks.find((c) => c.id === "rootless")?.ok).toBe(false);
    const unconf = await new DockerDriver({ image: IMG, exec: mk({ info: JSON.stringify({ ServerVersion: "29", SecurityOptions: [], CgroupVersion: "2" }) }) }).preflight(); expect(unconf.status).toBe("BLOCKED");
    const probeFails = await new DockerDriver({ image: IMG, exec: mk({}) }).preflight(); expect(probeFails.status).toBe("BLOCKED"); expect(probeFails.checks.find((c) => c.id === "enforcement-probe")?.ok).toBe(false); // the probe container could not be created: never READY on configuration alone
  });
});
