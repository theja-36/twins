import { describeErrorSafely } from "../correlation";

/**
 * Step 45: surviving a Redis or PostgreSQL OUTAGE.
 *
 * On 30 Nov and 1 Dec 2026 the host disk filled up, Docker's virtual machine stopped, and PostgreSQL and Redis vanished. The API process then ENDED on a promise rejection nobody handled
 * (an ioredis MaxRetriesPerRequestError after ECONNREFUSED / EPIPE). Node ends a process on any unhandled rejection, so one floating promise anywhere turned "the queue is down for a while"
 * into "the API is gone until somebody restarts it" (the launcher's services are not supervised).
 *
 * Two small tools, both logging in the code base's style (a safe code and class name, never an error message, at most one line per window so an outage cannot flood the log):
 *  - `throttledErrorLogger`: the listener for an ioredis client's or a BullMQ queue's / worker's `error` event. ioredis keeps reconnecting by itself with its own back-off (50 ms more per
 *    attempt, at most 2 s between attempts); the listener only records that it is happening.
 *  - `installOutageGuard`: a LAST RESORT for the process. A rejection nobody handled that is recognisably a lost Redis / PostgreSQL / network connection is logged and the process keeps
 *    running (its clients reconnect; the request or tick that failed stays failed). ANY OTHER unhandled rejection is logged and then ends the process exactly as before: a programming error
 *    must stay loud. It listens to `unhandledRejection` only, never `uncaughtException` (a process is not safe to continue after a thrown exception nobody caught).
 *
 * What neither does: they do not hide a failed request, mark anything healthy, retry an operation, or restart a service. Health still comes from heartbeats and job progress (./health.ts).
 */
export type OutageKind = "REDIS" | "POSTGRES" | "NETWORK";
export interface OutageClass { kind: OutageKind; code: string }

const NETWORK_CODES = new Set(["ECONNREFUSED", "ECONNRESET", "EPIPE", "ETIMEDOUT", "EHOSTUNREACH", "ENETUNREACH", "ECONNABORTED", "ENOTCONN", "EAI_AGAIN"]);
const PG_SHUTDOWN_CODES = new Set(["57P01", "57P02", "57P03"]); // admin_shutdown, crash_shutdown, cannot_connect_now
const REDIS_MESSAGES: ReadonlyArray<readonly [RegExp, string]> = [[/^Connection is closed\.?$/, "CONNECTION_CLOSED"], [/^Stream isn't writeable and enableOfflineQueue options is false$/, "STREAM_NOT_WRITEABLE"], [/^Reached the max retries per request limit/, "MAX_RETRIES_PER_REQUEST"]];
const PG_MESSAGES: ReadonlyArray<readonly [RegExp, string]> = [[/^Connection terminated/, "CONNECTION_TERMINATED"], [/^timeout exceeded when trying to connect$/, "CONNECT_TIMEOUT"], [/^Client has encountered a connection error and is not queryable$/, "CLIENT_NOT_QUERYABLE"], [/^Client was closed and is not queryable$/, "CLIENT_CLOSED"]];
const str = (v: unknown): string => (typeof v === "string" ? v : "");

function classifyOne(e: unknown): OutageClass | null {
  if (typeof e !== "object" || e === null) return null;
  const x = e as { name?: unknown; code?: unknown; message?: unknown };
  const name = str(x.name), code = str(x.code), message = str(x.message);
  if (name === "MaxRetriesPerRequestError") return { kind: "REDIS", code: "MAX_RETRIES_PER_REQUEST" };
  if (name === "ClusterAllFailedError") return { kind: "REDIS", code: "CLUSTER_ALL_FAILED" };
  if (/^08[0-9A-Z]{3}$/.test(code) || PG_SHUTDOWN_CODES.has(code)) return { kind: "POSTGRES", code }; // SQLSTATE class 08: connection exception
  if (NETWORK_CODES.has(code)) return { kind: "NETWORK", code };
  for (const [rx, c] of REDIS_MESSAGES) if (rx.test(message)) return { kind: "REDIS", code: c };
  for (const [rx, c] of PG_MESSAGES) if (rx.test(message)) return { kind: "POSTGRES", code: c };
  return null;
}
/**
 * Is this error a lost connection to Redis, PostgreSQL or the network under them? Looks at the error, its `cause` chain (a query wrapper keeps the driver's error there) and the members of an
 * AggregateError (Node reports a refused localhost connection as one error per address family), to a small fixed depth. Null: not recognisably an outage.
 */
export function classifyOutageError(err: unknown, depth = 0): OutageClass | null {
  const own = classifyOne(err);
  if (own || depth >= 4 || typeof err !== "object" || err === null) return own;
  const x = err as { cause?: unknown; errors?: unknown };
  if (x.cause !== undefined && x.cause !== err) { const c = classifyOutageError(x.cause, depth + 1); if (c) return c; }
  if (Array.isArray(x.errors)) for (const m of x.errors.slice(0, 4)) { const c = classifyOutageError(m, depth + 1); if (c) return c; }
  return null;
}

type Fields = Record<string, string | number | boolean>;
/** A listener for an `error` event that logs a safe description at most once per window, with how many it suppressed since the last line. It never throws. */
export function throttledErrorLogger(log: (fields: Fields) => void, windowMs = 10_000, now: () => number = Date.now): (err: unknown) => void {
  let lastLoggedAt = Number.NEGATIVE_INFINITY, suppressed = 0;
  return (err) => {
    try {
      const t = now();
      if (t - lastLoggedAt < windowMs) { suppressed += 1; return; }
      const fields = { ...describeErrorSafely(err), suppressedSinceLast: suppressed };
      lastLoggedAt = t; suppressed = 0;
      log(fields);
    } catch { /* a listener must never throw: it would be an uncaught exception on the emitter */ }
  };
}

export interface OutageGuardOptions {
  service: string;
  log: (event: string, fields: Fields) => void;
  /** Where to listen; the real process by default. */
  proc?: Pick<NodeJS.EventEmitter, "on">;
  windowMs?: number;
  now?: () => number;
  /** What "end the process as before" means. Default: rethrow from the listener, which Node treats as an uncaught exception (stack printed, exit code 1): the behaviour without this guard. */
  fatal?: (reason: unknown) => void;
}
export interface OutageGuard { handle(reason: unknown): "SURVIVED" | "FATAL"; survived(): number }

export function installOutageGuard(o: OutageGuardOptions): OutageGuard {
  let survived = 0;
  const windowMs = o.windowMs ?? 10_000, now = o.now ?? Date.now;
  const fatal = o.fatal ?? ((reason: unknown) => { throw reason instanceof Error ? reason : new Error("unhandled rejection with a non-error reason"); });
  const logged = new Map<OutageKind, { lastAt: number; suppressed: number }>(); // one line per kind per window
  const handle = (reason: unknown): "SURVIVED" | "FATAL" => {
    const c = classifyOutageError(reason);
    if (!c) {
      try { o.log("ops.unhandled_rejection.fatal", { service: o.service, ...describeErrorSafely(reason) }); } catch { /* the process ends below either way */ }
      fatal(reason);
      return "FATAL";
    }
    survived += 1;
    try {
      let s = logged.get(c.kind);
      if (!s) { s = { lastAt: Number.NEGATIVE_INFINITY, suppressed: 0 }; logged.set(c.kind, s); }
      const t = now();
      if (t - s.lastAt < windowMs) { s.suppressed += 1; return "SURVIVED"; }
      const suppressedSinceLast = s.suppressed; s.lastAt = t; s.suppressed = 0;
      o.log("ops.outage.unhandled_rejection", { service: o.service, kind: c.kind, outageCode: c.code, ...describeErrorSafely(reason), suppressedSinceLast, survivedTotal: survived });
    } catch { /* logging must never turn a survived outage into a crash */ }
    return "SURVIVED";
  };
  const proc = o.proc ?? process;
  proc.on("unhandledRejection", (reason: unknown) => { handle(reason); });
  return { handle, survived: () => survived };
}
