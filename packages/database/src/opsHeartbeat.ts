import { randomBytes } from "node:crypto";
import { hostname } from "node:os";
import type { Db } from "./client";
import { upsertHeartbeat, type HeartbeatInput } from "./stores/opsStore";

/**
 * R3: the process heartbeat writer used by the API, the worker, the scheduler and the marketplace runner. Every `intervalMs` it upserts the process's OWN row in ops_process_heartbeats with the
 * bounded progress details `collect()` returns. A failed write is counted and logged by class only; it never throws into the process (a heartbeat must not take a service down) and the reader sees
 * the gap as a late heartbeat, which is the truth. stop() writes a final STOPPED (or DRAINING) beat.
 */
export interface HeartbeatHandle { readonly instanceId: string; readonly startedAt: Date; beatNow(state?: HeartbeatInput["state"]): Promise<boolean>; stop(final?: "STOPPED" | "DRAINING"): Promise<void>; failures(): number }
export interface HeartbeatOptions { db: Pick<Db, "execute">; component: string; intervalMs?: number; version?: string | null; collect?: () => Record<string, unknown>; log?: (event: string, fields: Record<string, unknown>) => void; instanceId?: string }

export const instanceIdFor = (component: string): string => `${component}:${hostname().replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 24) || "host"}:${process.pid}:${randomBytes(2).toString("hex")}`.slice(0, 80);

export function startHeartbeat(o: HeartbeatOptions): HeartbeatHandle {
  const intervalMs = Math.max(1000, Math.min(o.intervalMs ?? 15_000, 300_000));
  const instanceId = (o.instanceId ?? instanceIdFor(o.component)).replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 80);
  const startedAt = new Date(); let failed = 0; let state: HeartbeatInput["state"] = "STARTING"; let inFlight = false;
  const version = o.version && /^[A-Za-z0-9_.+-]{1,40}$/.test(o.version) ? o.version : null;
  const beat = async (s: HeartbeatInput["state"]): Promise<boolean> => {
    if (inFlight) return false; inFlight = true;
    try {
      let details: Record<string, unknown> = { intervalMs };
      try { details = { ...(o.collect?.() ?? {}), intervalMs }; } catch { details = { intervalMs, notes: ["COLLECT_FAILED"] }; }
      await upsertHeartbeat(o.db, { component: o.component, instanceId, pid: process.pid, version, startedAt, state: s, details });
      return true;
    } catch (e) { failed += 1; o.log?.("ops.heartbeat.write_failed", { component: o.component, errorName: e instanceof Error ? e.name : "Error", failures: failed }); return false; }
    finally { inFlight = false; }
  };
  void beat("STARTING").then(() => { state = "RUNNING"; });
  const timer = setInterval(() => { void beat(state); }, intervalMs); timer.unref?.();
  return {
    instanceId, startedAt,
    beatNow: (s) => beat(s ?? state),
    stop: async (final = "STOPPED") => { clearInterval(timer); state = final; await beat(final); },
    failures: () => failed,
  };
}
