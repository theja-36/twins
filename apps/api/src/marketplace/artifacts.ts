import { createHash } from "node:crypto";
import { readTar, ArchiveError, type TarEntry } from "./tar.js";

/**
 * Controlled ARTIFACT ACQUISITION and VERIFICATION (Stage 10.8). Nothing here executes anything: it downloads (only from allow-listed hosts, https, no redirects, size-capped), verifies the pinned digest, inspects
 * the archive (refusing traversal, absolute paths, links, device files, set-id bits, unexpected executables and native binaries), checks the embedded manifest against the catalogue (metadata can never widen
 * permissions), and produces a minimal SBOM. Package install scripts are never run: there is no code path that runs them.
 */
export const DOWNLOAD_HOSTS = ["registry.npmjs.org", "files.pythonhosted.org"] as const;
export type Digest = { algorithm: "sha256"; hex: string } | { algorithm: "sha512-integrity"; base64: string };
export class ArtifactError extends Error { constructor(readonly code: string) { super(code); this.name = "ArtifactError"; } }
export const sha256 = (b: Buffer): string => createHash("sha256").update(b).digest("hex");
export function digestMatches(b: Buffer, d: Digest): boolean { return d.algorithm === "sha256" ? sha256(b) === d.hex.toLowerCase() : createHash("sha512").update(b).digest("base64") === d.base64; }
export const isPinnedVersion = (v: string): boolean => /^\d+\.\d+\.\d+(\.\d+)?$/.test(v); // exact versions only: never "latest", ranges or tags

/** Downloads ONE artifact from an allow-listed host. Redirects, other hosts, http, oversize bodies and digest mismatches are refused; nothing is returned unless the digest matches. */
export async function acquireArtifact(url: string, digest: Digest, o: { fetch?: typeof fetch; maxBytes: number; signal?: AbortSignal }): Promise<Buffer> {
  let u: URL; try { u = new URL(url); } catch { throw new ArtifactError("ARTIFACT_BAD_URL"); }
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) throw new ArtifactError("ARTIFACT_URL_REFUSED");
  if (!(DOWNLOAD_HOSTS as readonly string[]).includes(u.hostname)) throw new ArtifactError("ARTIFACT_HOST_NOT_ALLOWED");
  let res: Response; try { res = await (o.fetch ?? fetch)(u.toString(), { redirect: "manual", ...(o.signal ? { signal: o.signal } : {}) }); } catch { throw new ArtifactError("ARTIFACT_DOWNLOAD_FAILED"); }
  if (res.status >= 300 && res.status < 400) throw new ArtifactError("ARTIFACT_REDIRECT_REFUSED");
  if (res.status !== 200) throw new ArtifactError("ARTIFACT_DOWNLOAD_FAILED");
  const len = Number(res.headers.get("content-length")); if (Number.isFinite(len) && len > o.maxBytes) throw new ArtifactError("ARTIFACT_TOO_LARGE");
  const buf = Buffer.from(await res.arrayBuffer()); if (buf.length > o.maxBytes) throw new ArtifactError("ARTIFACT_TOO_LARGE");
  if (!digestMatches(buf, digest)) throw new ArtifactError("ARTIFACT_DIGEST_MISMATCH");
  return buf;
}

export interface ModuleManifest { id: string; version: string; protocol: "twins-module/1"; entrypoint: string; operations: string[]; permissions: string[]; network: string[]; dependencies: Array<{ name: string; version: string }> }
export interface InspectionReport { files: Array<{ path: string; sha256: string; size: number; executable: boolean }>; manifest: ModuleManifest; sbom: { format: "twins-sbom/1"; component: { name: string; version: string }; dependencies: Array<{ name: string; version: string }>; files: number }; totalBytes: number }
const ELF = Buffer.from([0x7f, 0x45, 0x4c, 0x46]), MACHO = [Buffer.from([0xcf, 0xfa, 0xed, 0xfe]), Buffer.from([0xca, 0xfe, 0xba, 0xbe])], PE = Buffer.from("MZ");
/** Inspects an archive WITHOUT extracting it. Every refusal is a fixed code. */
export function inspectArchive(archive: Buffer, expect: { id: string; version: string; entrypoint: string; operations: readonly string[]; permissions: readonly string[]; network: readonly string[] }, limits = { maxEntries: 200, maxTotalBytes: 8_000_000 }): InspectionReport {
  let entries: TarEntry[]; try { entries = readTar(archive, limits); } catch (e) { throw new ArtifactError(e instanceof ArchiveError ? e.code : "ARCHIVE_UNREADABLE"); }
  const files: InspectionReport["files"] = []; let manifestRaw: Buffer | null = null, total = 0;
  for (const e of entries) {
    const n = e.name.replace(/^\.\//, "");
    if (n.startsWith("/") || /^[A-Za-z]:/.test(n) || n.split("/").some((p) => p === "..") || /[\u0000-\u001f\\]/.test(n)) throw new ArtifactError("ARCHIVE_PATH_TRAVERSAL");
    if (e.type === "symlink" || e.type === "hardlink") throw new ArtifactError("ARCHIVE_LINK_REFUSED");
    if (e.type !== "file" && e.type !== "dir") throw new ArtifactError("ARCHIVE_SPECIAL_FILE_REFUSED");
    if (e.mode & 0o7000) throw new ArtifactError("ARCHIVE_SETID_REFUSED");
    if (e.type === "dir") continue;
    const exec = (e.mode & 0o111) !== 0, head = e.data.subarray(0, 4);
    if (head.equals(ELF) || MACHO.some((m) => head.equals(m)) || e.data.subarray(0, 2).equals(PE)) throw new ArtifactError("ARCHIVE_NATIVE_BINARY_REFUSED");
    if (exec && n !== expect.entrypoint) throw new ArtifactError("ARCHIVE_UNEXPECTED_EXECUTABLE");
    if (n === "module.json") manifestRaw = e.data;
    total += e.size; files.push({ path: n, sha256: sha256(e.data), size: e.size, executable: exec });
  }
  if (!manifestRaw) throw new ArtifactError("MANIFEST_MISSING");
  let m: ModuleManifest; try { m = JSON.parse(manifestRaw.toString("utf8")) as ModuleManifest; } catch { throw new ArtifactError("MANIFEST_INVALID"); }
  const same = (a: unknown, b: readonly string[]) => Array.isArray(a) && a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i]);
  // the archive's own metadata can never change identity, entrypoint, operations, permissions or network: it must equal the reviewed catalogue entry exactly
  if (m.id !== expect.id || m.version !== expect.version || m.protocol !== "twins-module/1" || m.entrypoint !== expect.entrypoint || !same(m.operations, expect.operations) || !same(m.permissions, expect.permissions) || !same(m.network, expect.network)) throw new ArtifactError("MANIFEST_MISMATCH");
  if (!files.some((f) => f.path === expect.entrypoint && f.executable)) throw new ArtifactError("ENTRYPOINT_MISSING");
  const deps = Array.isArray(m.dependencies) ? m.dependencies.filter((d) => typeof d?.name === "string" && typeof d?.version === "string").slice(0, 200) : [];
  if (deps.some((d) => !isPinnedVersion(d.version))) throw new ArtifactError("DEPENDENCY_NOT_PINNED");
  return { files: files.sort((a, b) => (a.path < b.path ? -1 : 1)), manifest: m, sbom: { format: "twins-sbom/1", component: { name: m.id, version: m.version }, dependencies: deps, files: files.length }, totalBytes: total };
}
