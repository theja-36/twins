/**
 * Graceful shutdown for the API process (27 Nov 2026 acceptance audit, D-1).
 *
 * On SIGTERM or SIGINT the server is closed, which runs every Fastify `onClose` hook. The heartbeat's final STOPPED beat is one of those hooks. The process then exits 0.
 *
 * Before this, the API had no signal handler. A `pkill` (the launcher's `restart-api`, `up` and `down`) ended it at once, so its heartbeat row stayed RUNNING for ever. The Operations Centre then judged every such row FAILED.
 *
 * Two safety valves:
 * - a close that takes longer than `graceMs` exits anyway, with code 1, so a hung connection cannot keep a restart waiting;
 * - a second signal exits at once.
 */
export interface ShutdownOptions {
  close: () => Promise<unknown>;
  log: (event: string, fields: Record<string, string | number | boolean>) => void;
  exit?: (code: number) => void;
  graceMs?: number;
  proc?: Pick<NodeJS.EventEmitter, "on">;
}

export function installGracefulShutdown(o: ShutdownOptions): { trigger: (signal: string) => Promise<void> } {
  const exit = o.exit ?? ((code: number) => process.exit(code));
  const graceMs = Math.max(100, o.graceMs ?? 10_000);
  let closing: Promise<void> | null = null;
  const trigger = (signal: string): Promise<void> => {
    if (closing) { o.log("api.shutdown.forced", { signal }); exit(1); return closing; }
    o.log("api.shutdown.started", { signal, graceMs });
    const timer = setTimeout(() => { o.log("api.shutdown.timeout", { signal, graceMs }); exit(1); }, graceMs);
    timer.unref?.();
    closing = o.close().then(
      () => { clearTimeout(timer); o.log("api.shutdown.done", { signal }); exit(0); },
      (e: unknown) => { clearTimeout(timer); o.log("api.shutdown.failed", { signal, errorName: e instanceof Error ? e.name : "Error" }); exit(1); },
    );
    return closing;
  };
  const proc = o.proc ?? process;
  proc.on("SIGTERM", () => { void trigger("SIGTERM"); });
  proc.on("SIGINT", () => { void trigger("SIGINT"); });
  return { trigger };
}
