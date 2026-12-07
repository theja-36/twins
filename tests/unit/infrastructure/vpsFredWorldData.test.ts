import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** FRED world data on the production VPS (owner decision 7 Dec 2026): the providers service, the generated env lines, and the hidden-prompt secret setter. No network, no Docker. */
const VPS = "infrastructure/vps-hostinger";
const compose = readFileSync(`${VPS}/docker-compose.vps.yml`, "utf8");
const service = (name: string): string => {
  const m = new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n\\n  [a-z#]|\\nnetworks:)`).exec(compose);
  return (m?.[1] ?? "").split("\n").filter((l) => !l.trim().startsWith("#")).join("\n");
};

describe("docker-compose.vps.yml: the providers service", () => {
  const p = service("providers");
  it("runs the exporter loop hourly for calendar + macro over the owner-feed layout, as the app user, hardened, with small limits", () => {
    expect(p).toMatch(/<<: \[\*hardening, \*app-image\]/); expect(p).toMatch(/container_name: twins-providers/); expect(p).toMatch(/user: "1000:1000"/);
    expect(p).toMatch(/command: \["node", "--import", "tsx", "\/app\/scripts\/ops\/provider-exporter\.ts", "loop", "--every-min", "60", "calendar", "macro"\]/);
    expect(p).toMatch(/TWINS_PROVIDERS_DIR: \/var\/lib\/twins-providers/); expect(p).toMatch(/TWINS_AGENT_SNAPSHOT_DIR: \/var\/lib\/twins\/feed/); expect(p).toMatch(/TWINS_PROVIDERS_SNAPSHOT_LAYOUT: owner-feed/);
    expect(p).toMatch(/<<: \*app-env/); // TRADING_MODE=paper, LIVE_TRADING=false literals
    expect(p).toMatch(/mem_limit: \d+m/); expect(p).toMatch(/cpus: 0\.25/);
  });
  it("the FRED key is an OPTIONAL secret file exported by entry.sh, nothing else secret", () => {
    expect(p).toMatch(/entrypoint: \["\/bin\/sh", "\/opt\/twins\/entry\.sh", "TWINS_FRED_API_KEY\?=fred_api_key", "--"\]/); expect(p).toMatch(/secrets: \[fred_api_key\]/);
    expect(compose).toMatch(/\n  fred_api_key: \{ file: "\$\{TWINS_SECRETS_DIR:-\/opt\/twins\/secrets\}\/fred_api_key" \}/);
    expect(p).not.toMatch(/db_url|redis_url|DATABASE_URL|REDIS_URL|vault|KITE|ports:/);
  });
  it("is on its OWN egress network only (no db, backend or web), reads the feed read-only and writes only twins_providers", () => {
    expect(p).toMatch(/networks: \[providers_egress\]/);
    expect(compose).toMatch(/\n  providers_egress: \{ name: twins_providers_egress \}/); expect(compose).not.toMatch(/providers_egress: \{[^}]*internal/);
    expect(p).toMatch(/- twins_feed:\/var\/lib\/twins\/feed:ro/); expect(p).toMatch(/- twins_providers:\/var\/lib\/twins-providers\n/);
    expect(compose).toMatch(/\n  twins_providers: \{ name: twins_providers \}/);
  });
  it("the worker and the API mount the files read-only; init-volumes makes the volume private to the app user", () => {
    expect(service("worker")).toMatch(/- twins_providers:\/var\/lib\/twins-providers:ro/); expect(service("api")).toMatch(/- twins_providers:\/var\/lib\/twins-providers:ro/);
    expect(service("init-volumes")).toMatch(/\/v\/providers; do chown 1000:1000/); expect(service("init-volumes")).toMatch(/"twins_providers:\/v\/providers"/);
    for (const other of ["scheduler", "web", "redis", "alert-relay", "ops"]) expect(service(other), other).not.toMatch(/twins_providers/);
  });
});

describe("lib.sh: secrets, services and the generated env", () => {
  const lib = readFileSync(`${VPS}/lib.sh`, "utf8");
  it("fred_api_key is an optional secret and the providers service starts with the others", () => {
    expect(/SECRETS_OPTIONAL=\(([^)]*)\)/.exec(lib)?.[1]).toMatch(/\bfred_api_key\b/); expect(/SECRETS_REQUIRED=\(([^)]*)\)/.exec(lib)?.[1]).not.toMatch(/fred_api_key/);
    expect(lib).toMatch(/local svc=\(redis alert-relay api worker web providers\)/);
  });
  const render = (switches: string): Record<string, string> => {
    const root = mkdtempSync(join(tmpdir(), "twins-vps-render-"));
    mkdirSync(join(root, "config")); mkdirSync(join(root, "secrets")); writeFileSync(join(root, "config", "switches.env"), switches);
    const r = spawnSync("bash", ["-c", `source ${VPS}/lib.sh; IMAGE_TAG=abc1234; load_switches; render_env false`], { encoding: "utf8", env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin", TWINS_ROOT: root } });
    expect(r.status, r.stderr).toBe(0);
    const out = Object.fromEntries(readdirSync(join(root, "config", "generated")).map((f) => [f, readFileSync(join(root, "config", "generated", f), "utf8")]));
    rmSync(root, { recursive: true, force: true });
    return out;
  };
  it("renders the economic calendar as reload: for the worker and the API; the macro source ONLY with MACRO_AGENT_DATA=on (default off)", () => {
    const off = render("FEED_OWNER=\n");
    expect(off["worker.env"]).toContain("TWINS_AGENT_ECONOMIC_CALENDAR=reload:/var/lib/twins-providers/economic-calendar.json\n");
    expect(off["api.env"]).toContain("TWINS_AGENT_ECONOMIC_CALENDAR=reload:/var/lib/twins-providers/economic-calendar.json\n");
    expect(Object.values(off).join("")).not.toMatch(/TWINS_AGENT_MACRO_PROVIDER/);
    const on = render("FEED_OWNER=\nMACRO_AGENT_DATA=on\n");
    expect(on["worker.env"]).toContain("TWINS_AGENT_MACRO_PROVIDER=reload:/var/lib/twins-providers/macro-context.json\n");
    expect(on["api.env"]).not.toMatch(/TWINS_AGENT_MACRO_PROVIDER/); expect(on["scheduler.env"]).not.toMatch(/TWINS_AGENT_/);
  });
  it("MACRO_AGENT_DATA accepts only on or off", () => {
    const root = mkdtempSync(join(tmpdir(), "twins-vps-render-")); mkdirSync(join(root, "config")); writeFileSync(join(root, "config", "switches.env"), "MACRO_AGENT_DATA=yes\n");
    const r = spawnSync("bash", ["-c", `source ${VPS}/lib.sh; load_switches`], { encoding: "utf8", env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin", TWINS_ROOT: root } });
    expect(r.status).not.toBe(0); expect(r.stderr).toMatch(/MACRO_AGENT_DATA must be on or off/);
    rmSync(root, { recursive: true, force: true });
  });
});

describe("set-secret.sh", () => {
  const FAKE = "abcdef0123456789abcdef0123456789"; // made up, key-shaped
  const me = `${process.getuid?.() ?? 0}:${process.getgid?.() ?? 0}`;
  const sandbox = (): string => mkdtempSync(join(tmpdir(), "twins-set-secret-"));
  const run = (dir: string, args: string[], input: string) => spawnSync("bash", [`${VPS}/set-secret.sh`, ...args], { input, encoding: "utf8", env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin", TWINS_SET_SECRET_DIR: dir, TWINS_SET_SECRET_OWNER: me } });
  it("writes the value (no newline) mode 0400, atomically, and never prints it", () => {
    const d = sandbox(); const r = run(d, ["fred_api_key"], `${FAKE}\n`);
    expect(r.status, r.stderr).toBe(0);
    expect(readFileSync(join(d, "fred_api_key"), "utf8")).toBe(FAKE); expect(statSync(join(d, "fred_api_key")).mode & 0o777).toBe(0o400);
    expect(r.stdout + r.stderr).not.toContain(FAKE); expect(r.stdout).toMatch(/OK: fred_api_key saved \(32 characters, mode 0400/); expect(r.stdout).toContain("docker restart twins-providers");
    expect(readdirSync(d)).toEqual(["fred_api_key"]); // no temp file left behind
  });
  it("replaces an existing (read-only) file, accepts a Windows line ending, and an empty answer means not configured", () => {
    const d = sandbox();
    expect(run(d, ["fred_api_key"], "oldoldoldoldoldoldold12").status).toBe(0);
    expect(run(d, ["fred_api_key"], `${FAKE}\r\n`).status).toBe(0); expect(readFileSync(join(d, "fred_api_key"), "utf8")).toBe(FAKE);
    const e = run(d, ["fred_api_key"], "\n"); expect(e.status).toBe(0); expect(readFileSync(join(d, "fred_api_key"), "utf8")).toBe(""); expect(e.stdout).toMatch(/saved EMPTY \(not configured/);
  });
  it("refuses a name outside the allow-list, extra arguments (the value can never be an argument) and a missing folder; nothing is written", () => {
    const d = sandbox();
    for (const args of [["db_url_owner"], ["vault_keys"], ["../fred_api_key"], [], ["fred_api_key", FAKE]]) {
      const r = run(d, args, `${FAKE}\n`); expect(r.status, args.join(" ")).toBe(2); expect(r.stdout + r.stderr).not.toContain(FAKE);
    }
    expect(readdirSync(d)).toEqual([]);
    expect(run(join(d, "nope"), ["fred_api_key"], FAKE).status).toBe(4);
  });
  it("refuses badly shaped values per name and leaves the existing file alone (the bad value is not echoed)", () => {
    const d = sandbox(); expect(run(d, ["fred_api_key"], FAKE).status).toBe(0);
    for (const [name, bad] of [["fred_api_key", "has space in it 12345678901234567890"], ["fred_api_key", "$(touch /tmp/pwned)abcdefghijklmnop"], ["smtp_port", "99999"], ["smtp_security", "ssl-please"], ["mail_from", "not-an-address"], ["smtp_host", "smtp.example.com;rm"]] as const) {
      const r = run(d, [name], `${bad}\n`); expect(r.status, `${name} ${bad}`).toBe(3); expect(r.stdout + r.stderr).not.toContain(bad);
    }
    expect(readFileSync(join(d, "fred_api_key"), "utf8")).toBe(FAKE); expect(readdirSync(d)).toEqual(["fred_api_key"]);
  });
  it("accepts the mail settings the API understands", () => {
    const d = sandbox();
    for (const [name, v] of [["smtp_host", "smtp.example.com"], ["smtp_port", "587"], ["smtp_security", "starttls"], ["smtp_user", "user@example.com"], ["smtp_password", "p@ss word!"], ["mail_from", "ops@example.com"], ["mail_from_name", "TWINS Desk"], ["alert_email_to", "owner@example.com"]] as const) {
      expect(run(d, [name], `${v}\n`).status, name).toBe(0); expect(readFileSync(join(d, name), "utf8")).toBe(v);
    }
  });
});
