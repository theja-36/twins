import { statfs } from "node:fs/promises";
import { dirname, isAbsolute } from "node:path";
import { HOST_DISK_ENV, hostDiskVerdict, loadHostDiskPolicy, type HostDiskFacts, type HostDiskPolicy, type HostDiskVerdict } from "./hostDisk";

/**
 * Step 45: the host disk PROBE (node:fs `statfs`). It reads how much of the file system that holds one directory is free to an ordinary process (`bavail`, not `bfree`: the blocks reserved for
 * the superuser are not ours to fill). It reads nothing else, writes nothing, and never throws: a failure is `readable: false` with a code, which the policy turns into UNKNOWN, never OK.
 *
 * Which directory: TWINS_HOST_DISK_PATH (the launcher passes its state directory, ~/.twins-local/<instance>, which holds the backups, the logs and the feed files), else the exported status
 * directory (TWINS_STATUS_DIR), else the process's working directory. On the owner's Mac the Docker virtual machine's disk image is on the same volume, so this one number covers PostgreSQL and
 * Redis as well. A directory that does not exist yet is measured through its nearest existing parent (the file system it would be created on).
 */
export interface StatfsNumbers { bsize: number | bigint; blocks: number | bigint; bavail: number | bigint }
export type StatfsReader = (path: string) => Promise<StatfsNumbers>;
const MAX_PARENTS = 12;
const nodeStatfs: StatfsReader = (p) => statfs(p);

export async function probeHostDisk(path: string | null | undefined, read: StatfsReader = nodeStatfs, timeoutMs = 2000): Promise<HostDiskFacts> {
  if (!path || !isAbsolute(path)) return { readable: false, reason: "NOT_CONFIGURED" };
  const start: string = path;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const attempt = async (): Promise<HostDiskFacts> => {
    let p = start;
    for (let i = 0; i <= MAX_PARENTS; i++) {
      try {
        const s = await read(p);
        const bsize = Number(s.bsize), blocks = Number(s.blocks), bavail = Number(s.bavail);
        if (![bsize, blocks, bavail].every((n) => Number.isFinite(n)) || bsize <= 0 || blocks <= 0 || bavail < 0 || bavail > blocks) return { readable: false, reason: "INVALID" };
        return { readable: true, freeBytes: bavail * bsize, totalBytes: blocks * bsize };
      } catch (e) {
        const parent = dirname(p);
        if ((e as { code?: unknown } | null)?.code !== "ENOENT" || parent === p) return { readable: false, reason: "UNREADABLE" };
        p = parent;
      }
    }
    return { readable: false, reason: "UNREADABLE" };
  };
  try {
    return await Promise.race([attempt(), new Promise<HostDiskFacts>((resolve) => { timer = setTimeout(() => resolve({ readable: false, reason: "TIMEOUT" }), Math.max(50, timeoutMs)); })]);
  } catch { return { readable: false, reason: "UNREADABLE" }; } finally { if (timer) clearTimeout(timer); }
}

export interface HostDiskConfig { path: string; policy: HostDiskPolicy }
/** The directory to measure and the thresholds, from the environment. THROWS on an invalid threshold or a relative TWINS_HOST_DISK_PATH (the process refuses to start with it). */
export function loadHostDiskConfig(env: Record<string, string | undefined> = process.env, cwd: string = process.cwd()): HostDiskConfig {
  const explicit = env[HOST_DISK_ENV.path];
  if (explicit !== undefined && explicit !== "" && (!isAbsolute(explicit) || explicit.length > 1024 || /[\u0000-\u001f]/.test(explicit))) throw new Error(`${HOST_DISK_ENV.path} must be an absolute path`);
  const status = env["TWINS_STATUS_DIR"];
  return { path: explicit || (status && isAbsolute(status) ? status : cwd), policy: loadHostDiskPolicy(env) };
}
/** One reading judged by the policy; the function the API's overview and the scheduler's alert evaluator both call. Never throws. */
export function hostDiskReader(config: HostDiskConfig, read?: StatfsReader): () => Promise<HostDiskVerdict> {
  return async () => hostDiskVerdict(await probeHostDisk(config.path, read), config.policy);
}
