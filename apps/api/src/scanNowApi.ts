import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { Queue } from "bullmq";
import type { Redis } from "ioredis";
import { PlatformError, authorize, ownerScope, toErrorBody, type Permission } from "@twins/types";
import type { AuthService } from "@twins/auth";
import { NO_FEED_REASON, manualScanSlot, mayUseMarketData, type MarketFeedScope } from "@twins/shared";
import { bearerSessionToken } from "./authApi.js";
import { body } from "./userApi.js";

/**
 * "SCAN NOW" (owner decisions D3 and D13, continued): the feed owner, and nobody else, asks for ONE scan of the configured universe on the snapshot their last refresh wrote. Kept in its own module so the
 * opportunity API (opportunityApi.ts) stays read-only.
 *
 * What it is: one job on the scanner's own queue, the same job the scheduler would add, labelled `manual-<UTC minute>`. What it is not: it reads no provider, changes no setting, chooses no instrument, and creates
 * no order, approval or size. The worker runs the unchanged scan cycle (the safety state is checked there; bars older than the scanner's own limit are refused there).
 *   - ONLY UNDER THE GATE: refused unless a feed owner is configured and the caller is that owner.
 *   - NEVER PARKED: refused when no scanner is consuming the queue, so a request cannot sit and run at a later moment nobody asked for (the worker also skips a manual job that waited too long).
 *   - ONE PER MINUTE: a second request in the same minute answers ALREADY_REQUESTED and adds nothing.
 *   - ONE ATTEMPT: a failed scan is reported in its scan record and is never retried later.
 */
export type ScanRequestOutcome = "QUEUED" | "ALREADY_REQUESTED" | "NO_SCANNER";
export interface ScanQueue { request(o: { slotKey: string; jobId: string }): Promise<ScanRequestOutcome> }
export const SCAN_QUEUE_NAME = "opportunity_queue";

/** The scanner's queue over the API's own Redis connection. The connection is shared and stays open; the queue handle is opened per request and closed. */
export function bullScanQueue(redis: Redis, queueName: string = SCAN_QUEUE_NAME): ScanQueue {
  return {
    async request({ slotKey, jobId }) {
      const q = new Queue(queueName, { connection: redis });
      q.on("error", () => undefined); // step 45: a Redis error on this short-lived handle still rejects the request below (the shared client's own listener logs the outage)
      try {
        if ((await q.getWorkersCount()) < 1) return "NO_SCANNER";
        if (await q.getJob(jobId)) return "ALREADY_REQUESTED";
        await q.add("opportunity_cycle", { jobType: "opportunity_cycle", slotKey }, { jobId, attempts: 1, removeOnComplete: 500, removeOnFail: 500 });
        return "QUEUED";
      } finally { await q.close().catch(() => undefined); }
    },
  };
}

export function registerScanNowRoutes(app: FastifyInstance, deps: { auth: AuthService; /** The market feed scope. Absent or not OWNER_ONLY: nobody can scan by hand. */ marketFeed?: MarketFeedScope; /** The scanner's queue, or null when the API has no queue connection. */ queue?: ScanQueue | null; now?: () => Date; /** Writes the audit row for a request. Called BEFORE the job is queued: if the request cannot be recorded it is not made. Absent only in tests that do not exercise it. */ audit?: (userId: string, event: "OPPORTUNITY_SCAN_REQUESTED" | "OPPORTUNITY_SCAN_NOT_STARTED", meta: { slot: string; outcome?: string }) => Promise<void> }): void {
  const post = (path: string, perm: Permission, h: (u: string, req: FastifyRequest, reply: FastifyReply) => Promise<unknown>): void => {
    app.post(path, async (req, reply) => {
      try { const a = await deps.auth.authenticate(bearerSessionToken(req.headers.authorization)), u = ownerScope(a.principal); authorize(a.principal, perm, u); return await h(u, req, reply); }
      catch (e) { const { status, body: b } = toErrorBody(e); return reply.code(status).send(b); }
    });
  };
  post("/opportunities/scans", "quant:write", async (u, req, reply) => {
    body(req, [], []); // no field is accepted: the caller cannot name a user, a universe, an instrument or a slot
    const scope = deps.marketFeed;
    if (!scope || scope.mode !== "OWNER_ONLY") throw new PlatformError("CONFLICT", "no market feed owner is configured on this server", ["no_feed_owner"]);
    if (!mayUseMarketData(scope, u)) throw new PlatformError("FORBIDDEN", "market-derived data is licensed to another account", [NO_FEED_REASON]);
    if (!deps.queue) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "the scanner's queue is not available", ["scan_queue_unavailable"]);
    const now = (deps.now ?? (() => new Date()))(), slot = manualScanSlot(now);
    if (deps.audit) { try { await deps.audit(u, "OPPORTUNITY_SCAN_REQUESTED", { slot: slot.slotKey }); } catch { throw new PlatformError("DEPENDENCY_UNAVAILABLE", "the request could not be recorded, so nothing was requested", ["audit_unavailable"]); } }
    let outcome: ScanRequestOutcome;
    try { outcome = await deps.queue.request({ slotKey: slot.slotKey, jobId: slot.jobId }); } catch { throw new PlatformError("DEPENDENCY_UNAVAILABLE", "the scanner's queue is not available", ["scan_queue_unavailable"]); } // the queue's own message is never returned
    if (outcome === "NO_SCANNER" && deps.audit) await deps.audit(u, "OPPORTUNITY_SCAN_NOT_STARTED", { slot: slot.slotKey, outcome: "scanner_not_running" }).catch(() => undefined);
    if (outcome === "NO_SCANNER") throw new PlatformError("DEPENDENCY_UNAVAILABLE", "the scanner is not running, so nothing was requested", ["scanner_not_running"]);
    return reply.code(200).send({ status: outcome, slot: slot.slotKey, requestedAt: now.toISOString(), note: "One scan of the configured universe on the latest feed snapshot. It creates research candidates only: no order, approval or size." });
  });
}
