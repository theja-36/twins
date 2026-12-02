/**
 * Phase C (IN-04, BE-26, BE-28, BE-25, restore rehearsal): the launcher's supervision, scheduled backup, retention and rehearsal additions.
 * The launcher itself is never executed here. The ops library (tools/local-persistent/twins-local-ops.sh) is sourced into a bash with STUBBED launcher functions, and only its
 * DRY-RUN paths run (they print a plan; launchctl, docker and the Keychain are never called). Everything else is a precise text check.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const launcher = readFileSync("tools/local-persistent/twins-local.sh", "utf8");
const ops = readFileSync("tools/local-persistent/twins-local-ops.sh", "utf8");
const templates = "tools/local-persistent/launchd";

function dryRun(cmd: string, env: Record<string, string> = {}): string {
  const home = mkdtempSync(join(tmpdir(), "phc-infra-home-"));
  const script = `set -euo pipefail
die() { echo "die: $*" >&2; exit 1; }
INSTANCE=local; ROOT="$PWD"; STATE="$HOME/.twins-local/local"; LOGS="$STATE/logs"; BACKUPS="$STATE/backups"; API_PORT=4100; FE_PORT=3180; MARK=--twins-instance=local
launchctl() { echo "LAUNCHCTL CALLED" >&2; exit 9; }; docker() { echo "DOCKER CALLED" >&2; exit 9; }; security() { echo "KEYCHAIN CALLED" >&2; exit 9; }
. tools/local-persistent/twins-local-ops.sh
${cmd}`;
  return execFileSync("bash", ["-c", script], { env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin", HOME: home, ...env }, encoding: "utf8" });
}

describe("launchd templates", () => {
  it("one per service and timer; services restart only on a crash, throttled; timers run daily; nothing starts at load by default", () => {
    expect(readdirSync(templates).sort()).toEqual(["com.twins.api.plist.template", "com.twins.audit-verify.plist.template", "com.twins.backup.plist.template", "com.twins.frontend.plist.template", "com.twins.scheduler.plist.template", "com.twins.worker.plist.template"]);
    for (const c of ["api", "worker", "scheduler", "frontend"]) {
      const t = readFileSync(join(templates, `com.twins.${c}.plist.template`), "utf8");
      expect(t, c).toContain(`<string>serve</string>\n    <string>${c}</string>`);
      expect(t, c).toMatch(/<key>KeepAlive<\/key>\s*<dict><key>SuccessfulExit<\/key><false\/><\/dict>/);
      expect(t, c).toContain("<key>ThrottleInterval</key><integer>30</integer>");
      expect(t, c).toContain("<key>RunAtLoad</key><@RUNATLOAD@/>");
      expect(t, c).toContain(`<key>StandardOutPath</key><string>@LOGS@/launchd-${c}.log</string>`);
    }
    for (const [c, arg] of [["backup", "backup-scheduled"], ["audit-verify", "audit-verify"]] as const) {
      const t = readFileSync(join(templates, `com.twins.${c}.plist.template`), "utf8");
      expect(t, c).toContain(`<string>${arg}</string>`); expect(t, c).toContain("<key>StartCalendarInterval</key>"); expect(t, c).toContain("<key>RunAtLoad</key><false/>");
      expect(t, c).not.toContain("KeepAlive");
    }
  });
});

describe("supervise-install / -uninstall are DRY RUNS without --yes", () => {
  it("prints the plan and touches neither launchd, Docker, the Keychain nor ~/Library", () => {
    const out = dryRun("supervise_install_cmd");
    expect(out).toMatch(/com\.twins\.local\.api {2}->  .*\/Library\/LaunchAgents\/com\.twins\.local\.api\.plist/);
    expect(out).toMatch(/com\.twins\.local\.frontend/); expect(out).not.toMatch(/com\.twins\.local\.backup/); // timers only when named
    expect(out).toMatch(/services start at login: false/);
    expect(out).toMatch(/every backup is kept \(TWINS_BACKUP_KEEP_DAYS not set\)/);
    expect(out).toMatch(/DRY RUN: nothing was installed or changed/);
    const timers = dryRun("supervise_install_cmd backup audit-verify --at-login", { TWINS_BACKUP_KEEP_DAYS: "30" });
    expect(timers).toMatch(/com\.twins\.local\.backup .*\n.*DAILY 19:05/); expect(timers).toMatch(/keep 30 days \(prune DRY RUN only\)/); expect(timers).toMatch(/at login: true/);
    expect(dryRun("supervise_uninstall_cmd")).toMatch(/DRY RUN: nothing was changed/);
  });
  it("refuses an unknown component", () => {
    expect(() => dryRun("supervise_install_cmd telegram")).toThrow(/unknown argument 'telegram'/);
  });
});

describe("the launcher wiring", () => {
  it("sources the ops library and dispatches the new commands", () => {
    expect(launcher).toContain('. "$ROOT/tools/local-persistent/twins-local-ops.sh"');
    for (const c of ["supervise-install", "supervise-uninstall", "supervise-status", "serve", "backup-scheduled", "backup-prune", "offhost-backup", "restore-rehearsal", "audit-verify"]) expect(launcher, c).toMatch(new RegExp(`\\n  [^\\n]*\\b${c}\\) `));
  });
  it("`up` never installs supervision; starts go through launchd only when the owner installed it; stops boot supervised services out first", () => {
    const up = /\nup\(\) \{([\s\S]*?)\n\}/.exec(launcher)![1]!;
    expect(up).not.toMatch(/supervise|launchctl|bootstrap/);
    for (const s of ["api", "worker", "scheduler", "frontend"]) expect(launcher, s).toContain(`if ! sup_start ${s}; then ( ${s}_exec nohup ) & fi`);
    expect(launcher).toMatch(/stop_services\(\) \{\n  sup_stop_all/);
    expect(ops).toMatch(/sup_start\(\) \{\n  sup_installed "\$1" \|\| return 1/);
  });
  it("every backup writes the status file the ops.backup rules read, and proves the dump readable", () => {
    expect(launcher).toMatch(/backup_status --ok --file/); expect(launcher).toMatch(/backup_status --failed --step/);
    expect(launcher).toContain('pg_restore --list <"$out.partial"');
    expect(ops).toContain('backup_local status --dir "$STATE/status"');
  });
  it("the scheduled backup prunes only when the owner set a window, applies only when told, and copies off-host only when a destination is configured", () => {
    expect(ops).toMatch(/\[ -n "\$\{TWINS_BACKUP_KEEP_DAYS:-\}" \]; then backup_prune_cmd \$\(\[ "\$\{TWINS_BACKUP_PRUNE_APPLY:-\}" = yes \] && echo --apply\)/);
    expect(ops).toMatch(/offhost_configured\(\) \{ \[ -f "\$OFFHOST_ENV" \] && kc_has offhost-s3-access-key-id && kc_has offhost-s3-secret-access-key; \}/);
    expect(ops).toMatch(/NOT CONFIGURED \(owner decision O4/);
  });
  it("the restore rehearsal uses a throwaway tmpfs container on a random loopback port and always removes it", () => {
    expect(ops).toMatch(/docker run -d --name "\$rcn" [^\n]*--tmpfs \/var\/lib\/postgresql\/data:rw,size=2g -p 127\.0\.0\.1::5432/);
    expect(ops).toMatch(/trap 'docker rm -f "'"\$rcn"'" >\/dev\/null 2>&1 \|\| true' EXIT/);
    expect(ops).toMatch(/\) \|\| rc=\$\?\n  docker rm -f "\$rcn"/);
    expect(ops).not.toMatch(/pg_restore [^\n]*-d "\$DB"/); // never the live database
  });
  it("the launcher's containers cap their Docker logs", () => {
    expect(launcher.match(/--log-opt max-size=10m --log-opt max-file=3/g)?.length).toBe(2);
  });
});
