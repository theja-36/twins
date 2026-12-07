/**
 * EX-06 / RE-06 (Phase 9 step 38): the owner's MANAGEMENT POLICY (management-policy-v1, migration 0099). ADMIN session only: a TRADER, or anyone else, is refused (403).
 *   GET  /admin/management-policy   the version new positions bind (or FIXED_RULES_ONLY), what each choice means, and the version history
 *   POST /admin/management-policy   approve a new version { rules: { onReviewPass, lockR, onReviewFail, onInvalidation, minMinutesLeft }, note, expectedVersion }: every field from its closed set
 *                                   (nothing is filled in); expectedVersion is the version the administrator saw (0 = none), so a policy they did not read is never overwritten (409).
 * A new version binds positions opened AFTER it; an open position keeps the version it was opened under (D-027: the management-policy version is part of the mandate).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { PlatformError, toErrorBody } from "@twins/types";
import type { AuthService } from "@twins/auth";
import { approveManagementPolicy, latestManagementPolicy, listManagementPolicies, ManagementPolicyError, type Db, type ManagementPolicyRow } from "@twins/database";
import { describeManagementRules, MANAGEMENT_POLICY_VERSION, validateManagementRules } from "@twins/execution";
import { requireAdmin, requireSession } from "./authApi.js";
import { body, query } from "./userApi.js";

export const MANAGEMENT_MEANING = {
  onReviewPass: { NONE: "Keep the fixed rules (breakeven after the first target, a one-risk trail).", BREAKEVEN: "Move the stop to the entry at once.", LOCK_R: "Move the stop to the entry plus the stated share of the initial risk." },
  onReviewFail: { HOLD_UNDER_RULES: "Keep the fixed rules.", EXIT_REMAINING: "Exit what remains of the position." },
  onInvalidation: { ALERT_ONLY: "Alert once; the stop still decides.", EXIT_REMAINING: "Exit what remains of the position." },
  checks: { THESIS_INTACT: "The price is not at or beyond the thesis invalidation level the candidate recorded.", TIME_LEFT: "At least the stated minutes remain to the position's holding deadline." },
} as const;

export function registerManagementPolicyRoutes(app: FastifyInstance, d: { auth: AuthService; db: Pick<Db, "execute" | "transaction"> }): void {
  const send = (reply: FastifyReply, e: unknown): FastifyReply => { const { status, body: b } = toErrorBody(e); return reply.code(status).send(b); };
  const admin = async (req: FastifyRequest): Promise<string> => { const p = requireAdmin(await requireSession(d.auth, req)); if (p.kind !== "user") throw new PlatformError("FORBIDDEN", "not permitted"); return p.userId; };
  /** security review 2 Dec 2026 (finding 1): the rule applies to every administrator's traders, so only the platform owner (SUPER_ADMIN) may change it; any administrator may read it */
  const owner = async (req: FastifyRequest): Promise<string> => { const p = requireAdmin(await requireSession(d.auth, req)); if (p.kind !== "user") throw new PlatformError("FORBIDDEN", "not permitted"); if (!p.roles.includes("SUPER_ADMIN")) throw new PlatformError("FORBIDDEN", "only the platform owner changes this platform-wide rule"); return p.userId; };
  const view = (me: string) => (p: ManagementPolicyRow | null) => p && { version: p.version, rules: { onReviewPass: p.onReviewPass, lockR: p.lockR, onReviewFail: p.onReviewFail, onInvalidation: p.onInvalidation, minMinutesLeft: p.minMinutesLeft }, approvedAt: p.approvedAt, approvedByMe: p.approvedBy === me, note: p.note };

  app.get("/admin/management-policy", async (req, reply) => {
    try {
      const me = await admin(req); query(req as never, []);
      const [cur, history] = await Promise.all([latestManagementPolicy(d.db), listManagementPolicies(d.db, 20)]);
      reply.header("cache-control", "no-store");
      return { ...describeManagementRules(cur), current: view(me)(cur), history: history.map((h) => view(me)(h)), meaning: MANAGEMENT_MEANING,
        notes: ["A new version applies to positions opened after it; an open position keeps the version it was opened under.", "With no version, positions are managed by the fixed rules alone.", "At each target other than the last, a continuation review is stored with its checks; only the action this policy permits follows. A stop only ever tightens."] };
    } catch (e) { return send(reply, e); }
  });
  app.post("/admin/management-policy", async (req, reply) => {
    try {
      const me = await owner(req), b = body(req as never, ["rules", "note", "expectedVersion"], ["rules", "note", "expectedVersion"]);
      const v = validateManagementRules(b["rules"]); if (!v.ok) throw new PlatformError("VALIDATION", "invalid field", v.problems);
      if (typeof b["note"] !== "string" || b["note"].trim().length < 10 || b["note"].trim().length > 300) throw new PlatformError("VALIDATION", "invalid field", ["note: 10-300 characters saying why"]);
      const ev = b["expectedVersion"]; if (typeof ev !== "number" || !Number.isInteger(ev) || ev < 0 || ev > 1_000_000) throw new PlatformError("VALIDATION", "invalid field", ["expectedVersion: the version you saw (0 when none)"]);
      try {
        const p = await approveManagementPolicy(d.db, { approvedBy: me, rules: v.rules, note: b["note"], expectedLatest: ev });
        return reply.code(201).header("cache-control", "no-store").send({ policy: view(me)(p), policyVersion: MANAGEMENT_POLICY_VERSION });
      } catch (e) { if (e instanceof ManagementPolicyError && e.code === "CONCURRENT_CHANGE") throw new PlatformError("CONFLICT", "the policy changed since you read it: nothing was written", ["concurrent_change"]); throw e; }
    } catch (e) { return send(reply, e); }
  });
}
