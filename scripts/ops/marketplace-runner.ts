/**
 * Stage 10.8 MARKETPLACE RUNNER. A separate, long-running process: the only TWINS component with container-runtime access. It connects to the database as the SYSTEM role (system-role.sql), claims queued
 * marketplace jobs and performs them under the isolation policy (apps/api/src/marketplace/runner). The API never needs the docker socket.
 *
 *   DATABASE_URL=... REDIS_URL=... npx tsx scripts/ops/marketplace-runner.ts [--once] [--preflight]   (REDIS_URL: the shared configuration loader requires it; the runner itself does not use Redis)
 *   TWINS_MARKETPLACE_REQUIRE_ROOTLESS=1   refuse to run modules unless the engine is rootless (reported as BLOCKED otherwise)
 *   TWINS_MARKETPLACE_RUNNER_ID            runner name prefix (default: marketplace-runner); each process gets a UNIQUE id (prefix:host:pid:random) so a lease is never shared across restarts
 *   TWINS_MARKETPLACE_LEASE_SECONDS        job lease (default 60; renewed by heartbeat; a crashed runner's jobs are reclaimed after it lapses)
 */
import { randomBytes } from "node:crypto";
import { hostname } from "node:os";
import { pathToFileURL } from "node:url";
import { createBoundedDb, startHeartbeat } from "../../packages/database/src/index";
import { enforceLiveTradingGuard } from "../../packages/config/src/liveGuard";
import { DockerDriver } from "../../apps/api/src/marketplace/runner/dockerDriver";
import { MarketplaceRunner, RunnerAbort } from "../../apps/api/src/marketplace/runner/runner";
import { RUNTIME_IMAGES } from "../../apps/api/src/marketplace/catalogue";

export async function runRunner(argv: string[], env: NodeJS.ProcessEnv, log: (l: string) => void): Promise<number> {
  const url = env["DATABASE_URL"]; if (!url) { log("DATABASE_URL is not set"); return 1; }
  const prefix = env["TWINS_MARKETPLACE_RUNNER_ID"] ?? "marketplace-runner"; if (!/^[A-Za-z0-9_.-]{1,24}$/.test(prefix)) { log("invalid TWINS_MARKETPLACE_RUNNER_ID"); return 2; }
  const runnerId = `${prefix}:${hostname().replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 16)}:${process.pid}:${randomBytes(3).toString("hex")}`;
  const leaseSeconds = Number(env["TWINS_MARKETPLACE_LEASE_SECONDS"] ?? "60"); if (!Number.isInteger(leaseSeconds) || leaseSeconds < 10 || leaseSeconds > 3600) { log("TWINS_MARKETPLACE_LEASE_SECONDS must be 10-3600"); return 2; }
  let handle: ReturnType<typeof createBoundedDb>;
  try { handle = createBoundedDb(url, { max: 2, idleTimeoutMillis: 5000 }); } catch (e) { log(`runner failed to start: ${e instanceof Error ? e.message.slice(0, 200) : "configuration error"}`); return 1; } // never exit silently
  const driver = new DockerDriver({ image: RUNTIME_IMAGES["alpine-sh"].ref, requireRootless: env["TWINS_MARKETPLACE_REQUIRE_ROOTLESS"] === "1" });
  const runner = new MarketplaceRunner({ db: handle.db as never, runnerId, driver, leaseSeconds });
  let stop = false; process.once("SIGTERM", () => { stop = true; }); process.once("SIGINT", () => { stop = true; });
  // R3: the runner's heartbeat (ops_process_heartbeats) with its claim-loop progress; not for a one-shot preflight
  const loop = { name: "claim", intervalMs: 2000, ticks: 0, failures: 0, lastTickAt: null as string | null, lastOkAt: null as string | null, lastFailureCode: null as string | null, running: false };
  let processed = 0, abandoned = 0, runtimeStatus = "UNKNOWN";
  const hb = argv.includes("--preflight") ? null : startHeartbeat({ db: handle.db as never, component: "marketplace-runner", instanceId: runnerId, intervalMs: 15_000, collect: () => ({ loops: [loop], notes: [`RUNTIME_${runtimeStatus}`], processed, abandoned }), log: (e) => log(e) });
  try {
    const swept = await runner.reconcileOrphans(); if (swept.removed) log(`removed ${swept.removed} orphaned container(s) left by an earlier crash`);
    let lastReconcile = Date.now();
    const p = await runner.preflight(true); runtimeStatus = /^[A-Z_]{2,30}$/.test(p.status) ? p.status : "UNKNOWN"; log(`runtime ${p.status}: ${p.checks.map((c) => `${c.id}=${c.ok ? "ok" : "FAIL"}`).join(" ")}`);
    if (argv.includes("--preflight")) return p.status === "READY" ? 0 : 3;
    do {
      let id: string | null = null;
      loop.ticks += 1; loop.lastTickAt = new Date().toISOString();
      try { id = await runner.processOnce(); loop.lastOkAt = loop.lastTickAt; } catch (e) { loop.failures += 1; loop.lastFailureCode = e instanceof RunnerAbort ? "RUNNER_ABORT" : (e instanceof Error ? e.name : "ERROR").replace(/[^A-Za-z0-9_]/g, "").slice(0, 60) || "ERROR"; if (!(e instanceof RunnerAbort)) throw e; abandoned += 1; log(`job abandoned: ${e.reason} (left for reconciliation)`); continue; }
      if (id) { processed += 1; log(`processed job ${id}`); } else if (argv.includes("--once")) break; else await new Promise((r) => setTimeout(r, 2000));
      if (Date.now() - lastReconcile > 300_000) { await runner.reconcileOrphans(); await runner.preflight(true); lastReconcile = Date.now(); } // periodic orphan sweep + heartbeat report
    } while (!stop);
    return 0;
  } catch (e) { log(`runner failed: ${e instanceof Error ? e.name : "Error"}`); return 1; } finally { await hb?.stop("STOPPED").catch(() => undefined); await handle.close().catch(() => undefined); }
}
const invokedDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) { enforceLiveTradingGuard("marketplace-runner"); runRunner(process.argv.slice(2), process.env, (l) => console.log(l)).then((c) => process.exit(c), (e: unknown) => { console.error(`runner failed: ${e instanceof Error ? e.name : "Error"}`); process.exit(1); }); }
