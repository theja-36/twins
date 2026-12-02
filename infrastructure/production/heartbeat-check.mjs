// Phase C (production compose): the container health check of a process WITHOUT an HTTP surface (worker, scheduler). Healthy = THIS container's process wrote its heartbeat row
// (ops_process_heartbeats, component + "<component>:<this container's hostname>:" prefix, written every 15 s by packages/database/src/opsHeartbeat.ts) within the last 90 seconds and is not STOPPED.
// A process that is alive but stuck (no beat), or whose database is gone, is UNHEALTHY; Docker's restart policy and the operator see it. Reads one row with the service's own role
// (every runtime role may read ops_process_heartbeats). Prints nothing secret; exit 0 healthy, 1 unhealthy.
//   node /opt/twins/heartbeat-check.mjs worker
import { createRequire } from "node:module";
import { hostname } from "node:os";

const component = process.argv[2] ?? "";
if (!/^[a-z][a-z0-9_-]{1,40}$/.test(component)) { console.error("usage: heartbeat-check.mjs <component>"); process.exit(1); }
const pg = createRequire("/app/package.json")("pg"); // the image's dependencies, not this mounted file's directory
const host = hostname().replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 24) || "host";
const client = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 3000, statement_timeout: 3000, application_name: "twins-healthcheck" });
client.on("error", () => undefined);
try {
  await client.connect();
  const r = await client.query("select count(*)::int as n from ops_process_heartbeats where component = $1 and starts_with(instance_id, $2) and state <> 'STOPPED' and last_beat_at > now() - interval '90 seconds'", [component, `${component}:${host}:`]);
  const ok = (r.rows[0]?.n ?? 0) > 0;
  console.log(ok ? "healthy: fresh heartbeat" : "unhealthy: no fresh heartbeat from this container");
  process.exitCode = ok ? 0 : 1;
} catch (e) {
  console.log(`unhealthy: ${e && typeof e === "object" && "code" in e ? String(e.code).slice(0, 12) : "database unreachable"}`);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => undefined);
}
