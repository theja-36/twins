/**
 * Step 45: the host disk guard (host-disk-policy-v1). The policy and the alert rules are pure; the probe is tested with an injected reader and once against the real file system (read only).
 * The numbers are SYNTHETIC except where the test says it reads the real disk.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_HOST_DISK_POLICY, GIB, gibText, HOST_DISK_DEFAULTS, HOST_DISK_ENV, HOST_DISK_POLICY_VERSION, hostDiskVerdict, hostDiskVerdict as verdict, loadHostDiskPolicy, type HostDiskFacts } from "../../../packages/shared/src/ops/hostDisk";
import { hostDiskReader, loadHostDiskConfig, probeHostDisk, type StatfsReader } from "../../../packages/shared/src/ops/hostDiskProbe";
import { evaluateOpsAlerts, HOST_DISK_ALERT, OPS_ALERT_RULES, RULE } from "../../../packages/shared/src/ops/alertRules";
import { worstState } from "../../../packages/shared/src/ops/health";
import { buildAlert } from "../../../packages/alerting/src/payload";

const TOTAL = 228 * GIB; // the owner's disk
const facts = (freeGib: number, totalBytes = TOTAL): HostDiskFacts => ({ readable: true, freeBytes: freeGib * GIB, totalBytes });
const NOW = Date.parse("2026-12-02T06:00:00Z");
/** the percentage rule as a host may set it (off by default since 2 Dec 2026: 10% of a 228 GiB disk refused a deploy at 11 GiB free) */
const PCT = loadHostDiskPolicy({ TWINS_DISK_WARN_FREE_PERCENT: "10", TWINS_DISK_CRITICAL_FREE_PERCENT: "5" });
const base = { now: NOW, components: [], queues: [], schedules: [], budgets: [], backup: { exported: true, lastOkAt: "2026-12-02T01:00:00Z", lastAttemptOk: true }, redisOk: true };

describe("host-disk-policy-v1: the thresholds", () => {
  it("are named constants in one place: WARN below 10 GiB, CRITICAL below 5 GiB; the percentage rule is off (0) by default", () => {
    expect(HOST_DISK_DEFAULTS).toEqual({ warnFreeGb: 10, warnFreePercent: 0, criticalFreeGb: 5, criticalFreePercent: 0 });
    expect(DEFAULT_HOST_DISK_POLICY).toMatchObject({ version: "host-disk-policy-v1", warnFreeBytes: 10 * GIB, warnFreePercent: 0, criticalFreeBytes: 5 * GIB, criticalFreePercent: 0 });
    expect(hostDiskVerdict(facts(16)).level).toBe("OK"); expect(hostDiskVerdict(facts(9)).level).toBe("WARN"); expect(hostDiskVerdict(facts(4.9)).level).toBe("CRITICAL"); // the owner's 228 GiB disk under the defaults
    expect(HOST_DISK_POLICY_VERSION).toBe("host-disk-policy-v1");
  });
  it("with a percentage rule set (10% / 5%), EITHER condition is enough, so on a 228 GiB disk the percentage binds: 23 GiB is OK, 22 GiB WARN, 11 GiB CRITICAL", () => {
    const hostDiskVerdict = (f: HostDiskFacts) => verdict(f, PCT);
    expect(hostDiskVerdict(facts(100))).toMatchObject({ level: "OK", state: "HEALTHY", reasons: [], freeBytes: 100 * GIB, totalBytes: TOTAL, freePercent: 43.9 });
    expect(hostDiskVerdict(facts(23)).level).toBe("OK"); // 10.09%
    expect(hostDiskVerdict(facts(22))).toMatchObject({ level: "WARN", state: "DEGRADED", reasons: ["FREE_PERCENT_BELOW_WARN"] }); // 9.6%, although 22 GiB > 10 GiB
    expect(hostDiskVerdict(facts(12)).level).toBe("WARN"); // 5.26%
    expect(hostDiskVerdict(facts(11))).toMatchObject({ level: "CRITICAL", state: "FAILED", reasons: ["FREE_PERCENT_BELOW_CRITICAL"] }); // 4.8%
    expect(hostDiskVerdict(facts(3.4))).toMatchObject({ level: "CRITICAL", reasons: ["FREE_BYTES_BELOW_CRITICAL", "FREE_PERCENT_BELOW_CRITICAL"], freePercent: 1.5 }); // the disk as it was on 1 Dec 2026
  });
  it("on a small disk the size binds: 9 GiB free of 40 GiB (22%) is WARN, 4 GiB CRITICAL; 'below' is strict at every boundary", () => {
    const small = 40 * GIB;
    expect(hostDiskVerdict(facts(9, small))).toMatchObject({ level: "WARN", reasons: ["FREE_BYTES_BELOW_WARN"] });
    expect(hostDiskVerdict(facts(4, small))).toMatchObject({ level: "CRITICAL", reasons: ["FREE_BYTES_BELOW_CRITICAL"] });
    expect(hostDiskVerdict(facts(10, small)).level).toBe("OK"); // exactly 10 GiB is not below it
    expect(hostDiskVerdict(facts(5, small)).level).toBe("WARN"); // exactly 5 GiB is not below CRITICAL, but is below WARN
    expect(hostDiskVerdict({ readable: true, freeBytes: 10 * GIB - 1, totalBytes: small }).level).toBe("WARN");
    const big = 1000 * GIB; // exactly 10% and exactly 5% free, under a percentage rule
    expect(verdict(facts(100, big), PCT).level).toBe("OK"); expect(verdict(facts(50, big), PCT).level).toBe("WARN"); expect(verdict({ readable: true, freeBytes: 50 * GIB - 1, totalBytes: big }, PCT).level).toBe("CRITICAL");
  });
  it("an unreadable or unusable reading is UNKNOWN, never OK, and UNKNOWN is never the best state", () => {
    for (const reason of ["NOT_CONFIGURED", "UNREADABLE", "INVALID", "TIMEOUT"] as const) expect(hostDiskVerdict({ readable: false, reason })).toEqual({ version: "host-disk-policy-v1", level: "UNKNOWN", state: "UNKNOWN", freeBytes: null, totalBytes: null, freePercent: null, reasons: [`PROBE_${reason}`] });
    for (const bad of [{ freeBytes: NaN, totalBytes: TOTAL }, { freeBytes: 1, totalBytes: 0 }, { freeBytes: -1, totalBytes: TOTAL }, { freeBytes: TOTAL + 1, totalBytes: TOTAL }, { freeBytes: Infinity, totalBytes: Infinity }])
      expect(hostDiskVerdict({ readable: true, ...bad })).toMatchObject({ level: "UNKNOWN", state: "UNKNOWN", reasons: ["PROBE_INVALID"] });
    expect(worstState(["HEALTHY", "UNKNOWN"])).toBe("UNKNOWN");
  });
  it("gibText rounds down, so a figure never reads better than the disk is", () => { expect(gibText(3.49 * GIB)).toBe("3.4"); expect(gibText(9.99 * GIB)).toBe("9.9"); expect(gibText(228 * GIB)).toBe("228.0"); expect(gibText(0)).toBe("0.0"); });
});

describe("host-disk-policy-v1: the environment overrides", () => {
  it("unset or empty is the default; a set value replaces it and says so", () => {
    expect(loadHostDiskPolicy({})).toEqual(DEFAULT_HOST_DISK_POLICY);
    expect(loadHostDiskPolicy({ [HOST_DISK_ENV.warnFreeGb]: "" }).source.warnFreeGb).toBe("default");
    const p = loadHostDiskPolicy({ TWINS_DISK_WARN_FREE_GB: "20", TWINS_DISK_WARN_FREE_PERCENT: "0", TWINS_DISK_CRITICAL_FREE_GB: "8", TWINS_DISK_CRITICAL_FREE_PERCENT: "0" });
    expect(p).toMatchObject({ warnFreeBytes: 20 * GIB, warnFreePercent: 0, criticalFreeBytes: 8 * GIB, criticalFreePercent: 0, source: { warnFreeGb: "env", warnFreePercent: "env", criticalFreeGb: "env", criticalFreePercent: "env" } });
    // percentage 0 switches the percentage rule off: 22 GiB of 228 GiB is then OK, 19 GiB WARN, 7 GiB CRITICAL
    expect([hostDiskVerdict(facts(22), p).level, hostDiskVerdict(facts(19), p).level, hostDiskVerdict(facts(7), p).level]).toEqual(["OK", "WARN", "CRITICAL"]);
  });
  it("an invalid value is refused (the process does not start with it)", () => {
    for (const bad of ["ten", "-1", "1.5", "0", "1000000", " 10", "1e3", "010"]) expect(() => loadHostDiskPolicy({ TWINS_DISK_WARN_FREE_GB: bad }), bad).toThrow(/TWINS_DISK_WARN_FREE_GB must be a whole number from 1 to 100000/);
    for (const bad of ["91", "100", "5%", "-5"]) expect(() => loadHostDiskPolicy({ TWINS_DISK_CRITICAL_FREE_PERCENT: bad }), bad).toThrow(/TWINS_DISK_CRITICAL_FREE_PERCENT must be a whole number from 0 to 90/);
    expect(() => loadHostDiskPolicy({ TWINS_DISK_CRITICAL_FREE_GB: "11" })).toThrow(/TWINS_DISK_CRITICAL_FREE_GB must not be above TWINS_DISK_WARN_FREE_GB/);
    expect(() => loadHostDiskPolicy({ TWINS_DISK_WARN_FREE_PERCENT: "3", TWINS_DISK_CRITICAL_FREE_PERCENT: "5" })).toThrow(/TWINS_DISK_CRITICAL_FREE_PERCENT must not be above TWINS_DISK_WARN_FREE_PERCENT/);
  });
  it("the directory: TWINS_HOST_DISK_PATH, else the status directory, else the working directory; a relative path is refused", () => {
    expect(loadHostDiskConfig({ TWINS_HOST_DISK_PATH: "/data/twins", TWINS_STATUS_DIR: "/data/twins/status" }, "/srv/app").path).toBe("/data/twins");
    expect(loadHostDiskConfig({ TWINS_STATUS_DIR: "/data/twins/status" }, "/srv/app").path).toBe("/data/twins/status");
    expect(loadHostDiskConfig({}, "/srv/app")).toEqual({ path: "/srv/app", policy: DEFAULT_HOST_DISK_POLICY });
    expect(loadHostDiskConfig({ TWINS_STATUS_DIR: "status" }, "/srv/app").path).toBe("/srv/app"); // a relative status directory is not measured
    expect(() => loadHostDiskConfig({ TWINS_HOST_DISK_PATH: "data/twins" }, "/srv/app")).toThrow(/TWINS_HOST_DISK_PATH must be an absolute path/);
  });
});

describe("the probe (statfs)", () => {
  const reader = (answers: Record<string, { bsize: number | bigint; blocks: number | bigint; bavail: number | bigint } | string>): { read: StatfsReader; asked: string[] } => {
    const asked: string[] = [];
    return { asked, read: async (p) => { asked.push(p); const a = answers[p]; if (a === undefined) throw Object.assign(new Error("no such file or directory"), { code: "ENOENT" }); if (typeof a === "string") throw Object.assign(new Error("denied"), { code: a }); return a; } };
  };
  it("reports the space available to an ordinary process and the size of the file system, in bytes (numbers or bigints)", async () => {
    const r = reader({ "/data/twins": { bsize: 4096, blocks: 59_768_832, bavail: 891_289 } }); // 228 GiB, 3.4 GiB free
    expect(await probeHostDisk("/data/twins", r.read)).toEqual({ readable: true, freeBytes: 891_289 * 4096, totalBytes: 59_768_832 * 4096 });
    expect(await probeHostDisk("/big", reader({ "/big": { bsize: 4096n, blocks: 1000n, bavail: 250n } }).read)).toEqual({ readable: true, freeBytes: 250 * 4096, totalBytes: 1000 * 4096 });
  });
  it("a directory that does not exist yet is measured through its nearest existing parent", async () => {
    const r = reader({ "/data": { bsize: 4096, blocks: 1000, bavail: 500 } });
    expect(await probeHostDisk("/data/twins/local/status", r.read)).toEqual({ readable: true, freeBytes: 500 * 4096, totalBytes: 1000 * 4096 });
    expect(r.asked).toEqual(["/data/twins/local/status", "/data/twins/local", "/data/twins", "/data"]);
  });
  it("never throws and never guesses: no path, a relative path, a refused read, unusable numbers and a hung read are each `readable: false` with a code", async () => {
    expect(await probeHostDisk(null)).toEqual({ readable: false, reason: "NOT_CONFIGURED" });
    expect(await probeHostDisk("")).toEqual({ readable: false, reason: "NOT_CONFIGURED" });
    expect(await probeHostDisk("relative/dir")).toEqual({ readable: false, reason: "NOT_CONFIGURED" });
    expect(await probeHostDisk("/secret", reader({ "/secret": "EACCES" }).read)).toEqual({ readable: false, reason: "UNREADABLE" });
    expect(await probeHostDisk("/nowhere/at/all", reader({}).read)).toEqual({ readable: false, reason: "UNREADABLE" }); // nothing exists up to the root
    for (const bad of [{ bsize: 0, blocks: 10, bavail: 1 }, { bsize: 4096, blocks: 0, bavail: 0 }, { bsize: 4096, blocks: 10, bavail: 11 }, { bsize: 4096, blocks: 10, bavail: -1 }, { bsize: NaN, blocks: 10, bavail: 1 }])
      expect(await probeHostDisk("/x", reader({ "/x": bad }).read)).toEqual({ readable: false, reason: "INVALID" });
    expect(await probeHostDisk("/hung", () => new Promise(() => undefined), 60)).toEqual({ readable: false, reason: "TIMEOUT" });
    expect(await probeHostDisk("/boom", () => { throw new Error("synchronous"); })).toEqual({ readable: false, reason: "UNREADABLE" });
  });
  it("hostDiskReader joins the probe and the policy: a reading in, a verdict out; an unreadable one is UNKNOWN", async () => {
    const cfg = { path: "/data/twins", policy: DEFAULT_HOST_DISK_POLICY };
    expect(await hostDiskReader(cfg, reader({ "/data/twins": { bsize: 4096, blocks: 59_768_832, bavail: 891_289 } }).read)()).toMatchObject({ level: "CRITICAL", state: "FAILED", freePercent: 1.5 });
    expect(await hostDiskReader(cfg, reader({ "/data/twins": "EIO" }).read)()).toMatchObject({ level: "UNKNOWN", state: "UNKNOWN", reasons: ["PROBE_UNREADABLE"] });
  });
  it("reads the REAL file system this test runs on (read only): positive sizes, free space not above the total", async () => {
    const f = await probeHostDisk(process.cwd());
    expect(f.readable).toBe(true);
    if (f.readable) { expect(f.totalBytes).toBeGreaterThan(0); expect(f.freeBytes).toBeGreaterThanOrEqual(0); expect(f.freeBytes).toBeLessThanOrEqual(f.totalBytes); expect(["OK", "WARN", "CRITICAL"]).toContain(hostDiskVerdict(f).level); }
  });
});

describe("the alert rules ops.host.disk_low and ops.host.disk_unreadable", () => {
  it("are declared with a trigger, a threshold that states the numbers, a cooldown and a resolution", () => {
    expect(OPS_ALERT_RULES.map((r) => r.id)).toEqual(expect.arrayContaining(["ops.host.disk_low", "ops.host.disk_unreadable"]));
    expect(RULE["ops.host.disk_low"]).toMatchObject({ severity: "WARNING", external: true, cooldownMs: 30 * 60_000 });
    expect(RULE["ops.host.disk_low"]!.threshold).toBe("WARNING below 10 GiB free; CRITICAL below 5 GiB (host-disk-policy-v1 defaults; a percentage rule can be set per host)");
    expect(RULE["ops.host.disk_unreadable"]).toMatchObject({ severity: "WARNING", external: true });
    for (const id of ["ops.host.disk_low", "ops.host.disk_unreadable"]) { const r = RULE[id]!; expect(r.trigger.length).toBeLessThanOrEqual(300); expect(r.threshold.length).toBeLessThanOrEqual(200); expect(r.resolution.length).toBeLessThanOrEqual(200); } // the relay schema's bounds
    expect(HOST_DISK_ALERT).toEqual({ ruleId: "ops.host.disk_low", subject: "disk" });
  });
  it("no reading given (an older caller) and an OK reading raise nothing", () => {
    expect(evaluateOpsAlerts(base)).toEqual([]);
    expect(evaluateOpsAlerts({ ...base, hostDisk: hostDiskVerdict(facts(100)) })).toEqual([]);
  });
  it("WARN raises ONE ops.host.disk_low WARNING and CRITICAL the same rule and subject as CRITICAL (one row, escalated in place), with the numbers", () => {
    const warn = evaluateOpsAlerts({ ...base, hostDisk: hostDiskVerdict(facts(8)) });
    expect(warn).toEqual([{ ruleId: "ops.host.disk_low", subject: "disk", severity: "WARNING", summary: "The host disk has 8.0 GiB free of 228.0 GiB (3.5%): below the WARNING threshold (host-disk-policy-v1). A full disk stops Docker, PostgreSQL and Redis.",
      details: { freeBytes: 8 * GIB, totalBytes: TOTAL, freePercent: 3.5, reason: "FREE_BYTES_BELOW_WARN" } }]);
    const crit = evaluateOpsAlerts({ ...base, hostDisk: hostDiskVerdict(facts(3.4)) });
    expect(crit).toHaveLength(1);
    expect(crit[0]).toMatchObject({ ruleId: "ops.host.disk_low", subject: "disk", severity: "CRITICAL", details: { freePercent: 1.5, reason: "FREE_BYTES_BELOW_CRITICAL" } });
    expect(crit[0]!.summary).toBe("The host disk has 3.4 GiB free of 228.0 GiB (1.5%): below the CRITICAL threshold (host-disk-policy-v1). A full disk stops Docker, PostgreSQL and Redis.");
    // the external payload (packages/alerting) carries the summary and the numbers unchanged: nothing is redacted or dropped
    const payload = buildAlert({ event: "ops.host.disk_low", severity: crit[0]!.severity, code: "disk_low", summary: crit[0]!.summary, details: { ...crit[0]!.details, kind: crit[0]!.subject } }, { environment: "local-local", service: "scheduler" }, new Date(NOW));
    expect(payload.summary).toBe(crit[0]!.summary);
    expect(payload.details).toEqual({ freeBytes: 3.4 * GIB, totalBytes: TOTAL, freePercent: 1.5, reason: "FREE_BYTES_BELOW_CRITICAL", kind: "disk" });
  });
  it("an unreadable probe raises ops.host.disk_unreadable (never silence, never disk_low)", () => {
    const out = evaluateOpsAlerts({ ...base, hostDisk: hostDiskVerdict({ readable: false, reason: "TIMEOUT" }) });
    expect(out).toEqual([{ ruleId: "ops.host.disk_unreadable", subject: "disk", severity: "WARNING", summary: "The host's free disk space cannot be read: it is unknown, not healthy.", details: { reason: "PROBE_TIMEOUT" } }]);
  });
});
