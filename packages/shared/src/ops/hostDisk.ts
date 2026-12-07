import type { OpsState } from "./health";

/**
 * Step 45: the HOST DISK guard, policy `host-disk-policy-v1`. PURE: facts in, a verdict out (the probe that reads the facts is ./hostDiskProbe.ts).
 *
 * Why it exists: on 30 Nov 2026 (21:44 UTC) and again on 1 Dec 2026 (07:49 UTC) the host disk filled up. Docker's virtual machine stopped, PostgreSQL and Redis went with it, the API process
 * ended, and nothing had warned anybody: no part of TWINS measured free disk space.
 *
 * The rule, on the file system that holds the TWINS data and backups directory:
 *   WARN      free space below 10 GiB  OR below 10% of the file system
 *   CRITICAL  free space below  5 GiB  OR below  5% of the file system
 * "Below" is strict. EITHER condition is enough, so on a large disk the percentage is the one that binds (10% of a 228 GiB disk is 22.8 GiB). A size is in GiB (2^30 bytes), which is what
 * `df -h` shows on macOS. The four numbers are named constants here and nowhere else in the TypeScript code; the launcher (tools/local-persistent/twins-local.sh) carries the same four defaults
 * for its preflight and passes its own values to the services, so the two always agree on one host.
 *
 * A probe that cannot be read is UNKNOWN, never OK: silence about the disk is exactly what the two outages were.
 */
export const HOST_DISK_POLICY_VERSION = "host-disk-policy-v1";
export const GIB = 1024 ** 3;
/** Percentages default to 0 (off): on the 228 GiB owner Mac 10% would refuse a deploy at 11 GiB free, far above the point where Postgres actually failed (0 bytes). Set them for a small disk. */
export const HOST_DISK_DEFAULTS = { warnFreeGb: 10, warnFreePercent: 0, criticalFreeGb: 5, criticalFreePercent: 0 } as const;
/** The environment variables that override the defaults (whole numbers), and the one that names the directory to measure. */
export const HOST_DISK_ENV = { path: "TWINS_HOST_DISK_PATH", warnFreeGb: "TWINS_DISK_WARN_FREE_GB", warnFreePercent: "TWINS_DISK_WARN_FREE_PERCENT", criticalFreeGb: "TWINS_DISK_CRITICAL_FREE_GB", criticalFreePercent: "TWINS_DISK_CRITICAL_FREE_PERCENT" } as const;
export const HOST_DISK_LIMITS = { minGb: 1, maxGb: 100_000, minPercent: 0, maxPercent: 90 } as const;

export interface HostDiskPolicy {
  version: typeof HOST_DISK_POLICY_VERSION;
  warnFreeBytes: number; warnFreePercent: number; criticalFreeBytes: number; criticalFreePercent: number;
  source: { warnFreeGb: "default" | "env"; warnFreePercent: "default" | "env"; criticalFreeGb: "default" | "env"; criticalFreePercent: "default" | "env" };
}
type Env = Record<string, string | undefined>;
const whole = (env: Env, name: string, min: number, max: number): number | undefined => {
  const raw = env[name];
  if (raw === undefined || raw === "") return undefined;
  if (!/^(0|[1-9][0-9]{0,5})$/.test(raw) || Number(raw) < min || Number(raw) > max) throw new Error(`${name} must be a whole number from ${min} to ${max}`); // no leading zero: the launcher's shell arithmetic would read "010" as octal
  return Number(raw);
};
/** Reads and validates the thresholds. An invalid value THROWS (the process refuses to start with it), like the code base's other configuration; an unset or empty one is the default. */
export function loadHostDiskPolicy(env: Env = process.env): HostDiskPolicy {
  const L = HOST_DISK_LIMITS, E = HOST_DISK_ENV, D = HOST_DISK_DEFAULTS;
  const wg = whole(env, E.warnFreeGb, L.minGb, L.maxGb), wp = whole(env, E.warnFreePercent, L.minPercent, L.maxPercent), cg = whole(env, E.criticalFreeGb, L.minGb, L.maxGb), cp = whole(env, E.criticalFreePercent, L.minPercent, L.maxPercent);
  const warnGb = wg ?? D.warnFreeGb, warnPct = wp ?? D.warnFreePercent, critGb = cg ?? D.criticalFreeGb, critPct = cp ?? D.criticalFreePercent;
  if (critGb > warnGb) throw new Error(`${E.criticalFreeGb} must not be above ${E.warnFreeGb}`);
  if (critPct > warnPct) throw new Error(`${E.criticalFreePercent} must not be above ${E.warnFreePercent}`);
  return {
    version: HOST_DISK_POLICY_VERSION, warnFreeBytes: warnGb * GIB, warnFreePercent: warnPct, criticalFreeBytes: critGb * GIB, criticalFreePercent: critPct,
    source: { warnFreeGb: wg === undefined ? "default" : "env", warnFreePercent: wp === undefined ? "default" : "env", criticalFreeGb: cg === undefined ? "default" : "env", criticalFreePercent: cp === undefined ? "default" : "env" },
  };
}
export const DEFAULT_HOST_DISK_POLICY: HostDiskPolicy = loadHostDiskPolicy({});

/** What the probe read. `readable: false` carries WHY as a code only (never a path or an error message). */
export type HostDiskFacts = { readable: true; freeBytes: number; totalBytes: number } | { readable: false; reason: "NOT_CONFIGURED" | "UNREADABLE" | "INVALID" | "TIMEOUT" };
export type HostDiskLevel = "OK" | "WARN" | "CRITICAL" | "UNKNOWN";
export const HOST_DISK_STATE: Readonly<Record<HostDiskLevel, OpsState>> = { OK: "HEALTHY", WARN: "DEGRADED", CRITICAL: "FAILED", UNKNOWN: "UNKNOWN" };
export interface HostDiskVerdict {
  version: typeof HOST_DISK_POLICY_VERSION; level: HostDiskLevel; state: OpsState;
  /** Bytes available to an ordinary process, the size of the file system, and the first as a percentage of the second (one decimal). All null when the probe was not readable. */
  freeBytes: number | null; totalBytes: number | null; freePercent: number | null;
  reasons: string[];
}

/** The verdict for one reading. Facts that are not usable numbers are UNKNOWN (INVALID), never OK. */
export function hostDiskVerdict(facts: HostDiskFacts, policy: HostDiskPolicy = DEFAULT_HOST_DISK_POLICY): HostDiskVerdict {
  const unknown = (reason: string): HostDiskVerdict => ({ version: HOST_DISK_POLICY_VERSION, level: "UNKNOWN", state: HOST_DISK_STATE.UNKNOWN, freeBytes: null, totalBytes: null, freePercent: null, reasons: [reason] });
  if (!facts.readable) return unknown(`PROBE_${facts.reason}`);
  const { freeBytes: free, totalBytes: total } = facts;
  if (!Number.isFinite(free) || !Number.isFinite(total) || total <= 0 || free < 0 || free > total) return unknown("PROBE_INVALID");
  const critical: string[] = [], warn: string[] = [];
  if (free < policy.criticalFreeBytes) critical.push("FREE_BYTES_BELOW_CRITICAL"); else if (free < policy.warnFreeBytes) warn.push("FREE_BYTES_BELOW_WARN");
  // compared as a product so no rounding can move a reading across a threshold
  if (free * 100 < policy.criticalFreePercent * total) critical.push("FREE_PERCENT_BELOW_CRITICAL"); else if (free * 100 < policy.warnFreePercent * total) warn.push("FREE_PERCENT_BELOW_WARN");
  const level: HostDiskLevel = critical.length ? "CRITICAL" : warn.length ? "WARN" : "OK";
  return { version: HOST_DISK_POLICY_VERSION, level, state: HOST_DISK_STATE[level], freeBytes: free, totalBytes: total, freePercent: Math.round((free / total) * 1000) / 10, reasons: [...critical, ...warn] };
}
/** "3.4" for 3.4 GiB: one decimal, rounded DOWN so a figure never reads better than the disk is. */
export const gibText = (bytes: number): string => (Math.floor((bytes / GIB) * 10) / 10).toFixed(1);
