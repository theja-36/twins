/** Phase C (infrastructure item 10): static checks of the production compose. Nothing is built, started or deployed here; no YAML parser is a dependency, so these are precise text checks. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const dir = "infrastructure/production";
const compose = readFileSync(join(dir, "docker-compose.production.yml"), "utf8");
const service = (name: string): string => {
  const m = new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [a-z][a-z-]*:\\n|\\nnetworks:|$)`).exec(compose);
  if (!m) throw new Error(`service ${name} not found`);
  return m[1] ?? "";
};

describe("production compose", () => {
  it("has the web app, a TLS edge with ACME and the host name from the environment, and publishes ports ONLY on the edge", () => {
    for (const s of ["postgres", "redis", "migrate", "audit-verify", "alert-relay", "api", "worker", "scheduler", "frontend", "edge"]) expect(service(s).length, s).toBeGreaterThan(50);
    expect(service("edge")).toMatch(/image: caddy:2\.8\.4-alpine/);
    expect(service("edge")).toContain('ports: ["80:80", "443:443", "443:443/udp"]');
    expect(compose.match(/\n\s+ports:/g)?.length).toBe(1);
    const caddy = readFileSync(join(dir, "Caddyfile"), "utf8");
    expect(caddy).toMatch(/\n\{\$TWINS_HOSTNAME\} \{/); expect(caddy).toMatch(/email \{\$TWINS_ACME_EMAIL\}/); expect(caddy).toMatch(/admin off/);
    expect(caddy).toMatch(/\n\treverse_proxy frontend:3000 \{/);
    expect(caddy).not.toMatch(/\n\treverse_proxy api/); // the API is never routed publicly (the webhook line is a comment)
    expect(service("frontend")).toContain("TWINS_COOKIE_MODE: host");
    expect(service("frontend")).not.toMatch(/ALLOW_INSECURE/);
  });
  it("takes every credential from secret files: none in the compose file, the vault key ring included", () => {
    expect(service("api")).toMatch(/"TWINS_SECRET_KEYS=vault_keys", "TWINS_SECRET_ACTIVE_KEY=vault_active_key"/);
    expect(compose).toMatch(/vault_keys: \{ file: "\$\{TWINS_SECRETS_DIR:-\/etc\/twins\/secrets\}\/vault_keys" \}/);
    expect(compose).not.toMatch(/TWINS_SECRET_KEYS:/);
    expect(compose).not.toMatch(/(PASSWORD|_KEY|_SECRET|DATABASE_URL|REDIS_URL): \$\{(?!TWINS_ALERT)/); // no credential interpolated from the environment (only the optional alert relay settings)
    expect(compose).not.toMatch(/postgresql:\/\//);
    expect(service("postgres")).toContain("POSTGRES_PASSWORD_FILE: /run/secrets/postgres_password");
    const ws = readFileSync(join(dir, "with-secrets.sh"), "utf8");
    expect(ws).toMatch(/\[ -s "\$f" \] \|\| \{ echo "with-secrets: secret '\$name' is missing or empty" >&2; exit 78; \}/);
  });
  it("with-secrets.sh exports the named files and execs; a missing secret stops the start", () => {
    const d = mkdtempSync(join(tmpdir(), "phc-infra-secrets-"));
    writeFileSync(join(d, "x"), "value-1");
    const script = readFileSync(join(dir, "with-secrets.sh"), "utf8").replace(/\/run\/secrets/g, d);
    const f = join(d, "ws.sh"); writeFileSync(f, script);
    expect(execFileSync("sh", [f, "MY_VAR=x", "--", "sh", "-c", 'printf %s "$MY_VAR"'], { encoding: "utf8" })).toBe("value-1");
    let code = 0; try { execFileSync("sh", [f, "MY_VAR=missing", "--", "true"], { stdio: "pipe" }); } catch (e) { code = (e as { status: number }).status; }
    expect(code).toBe(78);
  });
  it("health checks: API readiness, worker and scheduler heartbeats, the web app, PostgreSQL, Redis and the edge", () => {
    expect(service("api")).toContain("fetch('http://127.0.0.1:4000/health/ready')");
    expect(service("worker")).toContain('["CMD", "node", "/opt/twins/heartbeat-check.mjs", "worker"]');
    expect(service("scheduler")).toContain('["CMD", "node", "/opt/twins/heartbeat-check.mjs", "scheduler"]');
    for (const s of ["frontend", "postgres", "redis", "edge", "alert-relay"]) expect(service(s), s).toContain("healthcheck:");
    expect(readFileSync(join(dir, "heartbeat-check.mjs"), "utf8")).toMatch(/last_beat_at > now\(\) - interval '90 seconds'/);
  });
  it("limits resources, rotates logs, hardens every service, keeps the safety posture literal, and runs the scheduler provider-free", () => {
    for (const s of ["postgres", "redis", "migrate", "audit-verify", "alert-relay", "api", "worker", "scheduler", "frontend", "edge"]) expect(service(s), s).toMatch(/mem_limit: \d+[mg]\n\s+cpus: [\d.]+/);
    expect(compose).toMatch(/x-logging: &logging\n  driver: json-file\n  options: \{ max-size: "10m", max-file: "3" \}/);
    expect(compose).toMatch(/LIVE_TRADING: "false"/); expect(compose).not.toMatch(/LIVE_TRADING: "?true/);
    expect(compose).toMatch(/TRADING_MODE: paper/);
    expect(service("scheduler")).toContain('TWINS_SCHEDULER_PROVIDER_JOBS: "off"'); expect(service("scheduler")).toContain('profiles: ["scheduler"]');
    expect(service("redis")).toContain("--maxmemory-policy noeviction");
    expect(service("worker")).toContain("networks: [backend]");
    expect(compose).toMatch(/backend: \{ internal: true \}/);
  });
  it("the frontend image is built from the repository root without dev output", () => {
    const df = readFileSync(join(dir, "Dockerfile.frontend"), "utf8");
    expect(df).toMatch(/FROM node:22-bookworm-slim@sha256:[0-9a-f]{64} AS build/);
    expect(df).toContain("COPY packages/api-contracts ./packages/api-contracts");
    expect(df).toContain("USER node");
    expect(readFileSync(".dockerignore", "utf8")).toMatch(/\nfrontend\/\.next\n/);
  });
});
