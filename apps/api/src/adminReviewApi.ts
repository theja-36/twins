import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { PlatformError, toErrorBody } from "@twins/types";
import type { AuthService } from "@twins/auth";
import type { ReviewDecision, ReviewQueue, ReviewStatus, StoredCandidate } from "@twins/database";
import type { AdminApprovalMode } from "@twins/planning";
import { NO_FEED_REASON, mayUseMarketData, type MarketFeedScope } from "@twins/shared";
import { requireAdmin, requireSession } from "./authApi.js";
import { body } from "./userApi.js";

/**
 * Phase 8 step 10, GR-05: the ADMINISTRATOR'S APPROVAL before a candidate is distributed (migration 0091).
 *   GET  /admin/opportunities/review-queue      the candidates ready for a decision that have no review yet (soonest to expire first), and the most recent reviews, with the gate's mode.
 *   POST /admin/opportunities/:id/review        { decision: APPROVED | REJECTED, reason } one review per candidate, final. A rejection needs a reason (5-300 characters).
 * An ADMIN session only (a TRADER gets 403), and only the feed owner when a feed owner is configured (D3): candidates are market-derived data. The database door refuses anyone who is not an ACTIVE
 * administrator bound as themself, and audits every attempt. An APPROVAL is refused while the runtime safety state refuses new work; a REJECTION is always accepted (it can only withhold).
 * An approval only lets the distribution step offer the candidate to traders whose own policy allows it; each trader's risk gates and own approval still apply. Nothing here sizes or orders.
 */
export interface AdminReviewDeps {
  auth: AuthService; marketFeed?: MarketFeedScope; mode: AdminApprovalMode;
  store: { queue(viewerId: string, o: { limit: number; now: Date }): Promise<ReviewQueue>; review(actorId: string, o: { candidateId: string; decision: ReviewDecision; reason: string | null }): Promise<{ status: ReviewStatus; code: string | null; reviewId: string | null }> };
  /** The runtime safety state; refuses with code `safety_refused`. */
  refuse: (operation: string) => Promise<void>;
  now?: () => Date;
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const summary = (c: StoredCandidate) => ({
  candidateId: c.id, source: c.source, state: c.state, underlying: c.underlying, exchange: c.exchange, side: c.side, setup: c.setup, entryLow: c.entryLow, entryHigh: c.entryHigh, stopLoss: c.stopLoss,
  targets: c.targets, rankScore: c.rankScore, dataSource: c.dataSource, createdAt: c.createdAt.toISOString(), expiresAt: c.expiresAt.toISOString(),
});
const REFUSAL_TEXT: Record<string, string> = {
  ALREADY_REVIEWED: "This candidate already has a review; a review is final.",
  CANDIDATE_NOT_ACTIVE: "This candidate is no longer waiting for a decision (it expired, ended or was superseded).",
};

export function registerAdminReviewRoutes(app: FastifyInstance, deps: AdminReviewDeps): void {
  const now = deps.now ?? (() => new Date());
  const admin = async (req: FastifyRequest): Promise<string> => {
    const p = requireAdmin(await requireSession(deps.auth, req));
    if (p.kind !== "user") throw new PlatformError("FORBIDDEN", "not permitted");
    if (deps.marketFeed && !mayUseMarketData(deps.marketFeed, p.userId)) throw new PlatformError("FORBIDDEN", "market-derived data is licensed to another account", [NO_FEED_REASON]);
    return p.userId;
  };
  app.get("/admin/opportunities/review-queue", async (req: FastifyRequest, reply: FastifyReply) => {
    try {
      const viewer = await admin(req);
      const q = (req.query ?? {}) as Record<string, unknown>;
      for (const k of Object.keys(q)) if (k !== "limit") throw new PlatformError("VALIDATION", "unknown query parameter", [`not allowed: ${k.slice(0, 30)}`]);
      const limit = q["limit"] === undefined ? 50 : Number(q["limit"]);
      if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw new PlatformError("VALIDATION", "limit must be an integer between 1 and 200");
      const out = await deps.store.queue(viewer, { limit, now: now() });
      return reply.code(200).send({
        mode: deps.mode,
        pending: out.pending.map(summary),
        reviewed: out.reviewed.map((r) => ({ reviewId: r.id, candidateId: r.candidateId, decision: r.decision, reason: r.reason, reviewedBy: r.actorId, reviewedAt: r.createdAt, candidateState: r.candidateState, candidateSource: r.candidateSource, candidate: r.candidate ? summary(r.candidate) : null })),
        note: deps.mode === "required" ? "No candidate reaches any trader until you approve it. A rejection withholds it from every trader. A review is final." : "The approval gate is OFF: candidates are distributed by each trader's policy alone. Reviews are still recorded.",
      });
    } catch (e) { const { status, body: x } = toErrorBody(e); return reply.code(status).send(x); }
  });
  app.post("/admin/opportunities/:id/review", async (req: FastifyRequest, reply: FastifyReply) => {
    try {
      const actor = await admin(req);
      const id = String((req.params as { id?: unknown }).id ?? "");
      if (!UUID.test(id)) throw new PlatformError("VALIDATION", "a candidate id is required");
      const b = body(req as never, ["decision", "reason"], ["decision"]);
      const decision = b["decision"], rawReason = b["reason"];
      if (decision !== "APPROVED" && decision !== "REJECTED") throw new PlatformError("VALIDATION", "decision must be APPROVED or REJECTED");
      if (rawReason !== undefined && rawReason !== null && typeof rawReason !== "string") throw new PlatformError("VALIDATION", "reason must be text");
      const reason = typeof rawReason === "string" && rawReason.trim() !== "" ? rawReason.trim() : null;
      if (reason !== null && (reason.length < 3 || reason.length > 300)) throw new PlatformError("VALIDATION", "the reason must be 3 to 300 characters");
      if (decision === "REJECTED" && (reason === null || reason.length < 5)) throw new PlatformError("VALIDATION", "a rejection needs a reason of at least 5 characters");
      if (decision === "APPROVED") {
        try { await deps.refuse("opportunity.admin_approval"); } catch (e) {
          if ((e as { code?: unknown }).code === "safety_refused") throw new PlatformError("CONFLICT", "the runtime safety state refuses new approvals now", ["safety_refused"]);
          throw e;
        }
      }
      const r = await deps.store.review(actor, { candidateId: id, decision, reason });
      if (r.status === "NOT_FOUND") throw new PlatformError("NOT_FOUND", "no such candidate");
      if (r.status === "INVALID") throw new PlatformError("VALIDATION", "the review is malformed");
      if (r.status === "REFUSED") throw new PlatformError("CONFLICT", REFUSAL_TEXT[r.code ?? ""] ?? "the review was refused", [r.code ?? "REFUSED"]);
      return reply.code(200).send({
        state: "APPLIED", reviewId: r.reviewId, candidateId: id, decision,
        note: decision === "APPROVED" ? "Approved. The distribution step offers it to each trader whose own policy allows it; their risk gates and their own approval still apply." : "Rejected. It is withheld from every trader.",
      });
    } catch (e) { const { status, body: x } = toErrorBody(e); return reply.code(status).send(x); }
  });
}
