/**
 * Phase 10 step 42: the administrator's AUTO-RELEASE rule at the review gate (migration 0100). ADMIN session only: a TRADER, or anyone else, is refused (403).
 *   GET  /admin/auto-release   the rule in force (or none: every signal waits for a manual review), its history, and the most recent automatic releases with their strength
 *   POST /admin/auto-release   a new version { enabled, minStrength (1-100), note, expectedVersion }: the version the administrator saw (0 = none), so a rule they did not read is never overwritten
 * The strength is the candidate's confidence strength (0-100): a strength, not a probability of profit, and not yet calibrated on real outcomes. A signal whose research is not SUPPORTIVE or NEUTRAL, or
 * is halted, always waits for the administrator; a person's review always wins.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { PlatformError, toErrorBody } from "@twins/types";
import type { AuthService } from "@twins/auth";
import { approveAutoReleasePolicy, AutoRuleError, latestAutoReleasePolicy, listAutoReleasePolicies, listRecentAutoReleases, type AutoReleasePolicyRow, type Db } from "@twins/database";
import { CONFIDENCE_MODEL_VERSION } from "@twins/confidence";
import { requireAdmin, requireSession } from "./authApi.js";
import { body, query } from "./userApi.js";

export const AUTO_RELEASE_VERSION = "auto-release-v1";
export function registerAutoReleaseRoutes(app: FastifyInstance, d: { auth: AuthService; db: Pick<Db, "execute" | "transaction"> }): void {
  const send = (reply: FastifyReply, e: unknown): FastifyReply => { const { status, body: b } = toErrorBody(e); return reply.code(status).send(b); };
  const admin = async (req: FastifyRequest): Promise<string> => { const p = requireAdmin(await requireSession(d.auth, req)); if (p.kind !== "user") throw new PlatformError("FORBIDDEN", "not permitted"); return p.userId; };
  /** security review 2 Dec 2026 (finding 1): the rule applies to every administrator's traders, so only the platform owner (SUPER_ADMIN) may change it; any administrator may read it */
  const owner = async (req: FastifyRequest): Promise<string> => { const p = requireAdmin(await requireSession(d.auth, req)); if (p.kind !== "user") throw new PlatformError("FORBIDDEN", "not permitted"); if (!p.roles.includes("SUPER_ADMIN")) throw new PlatformError("FORBIDDEN", "only the platform owner changes this platform-wide rule"); return p.userId; };
  const view = (me: string) => (p: AutoReleasePolicyRow | null) => p && { version: p.version, enabled: p.enabled, minStrength: p.minStrength, approvedAt: p.approvedAt, approvedByMe: p.approvedBy === me, note: p.note };
  app.get("/admin/auto-release", async (req, reply) => {
    try {
      const me = await admin(req); query(req as never, []);
      const [cur, history, recent] = await Promise.all([latestAutoReleasePolicy(d.db), listAutoReleasePolicies(d.db, 20), listRecentAutoReleases(d.db, 20)]);
      reply.header("cache-control", "no-store");
      return { version: AUTO_RELEASE_VERSION, strengthModel: CONFIDENCE_MODEL_VERSION, status: cur?.enabled ? "ON" : "OFF", current: view(me)(cur), history: history.map((h) => view(me)(h)),
        recent: recent.map((x) => ({ candidateId: x.candidateId, underlying: x.underlying, source: x.source, side: x.side, strength: x.strength, minStrength: x.minStrength, ruleVersion: x.policyVersion, releasedAt: x.releasedAt })),
        notes: ["A signal at or above the minimum strength reaches traders without your manual review; below it, it waits for you as now.", "A signal whose research is not supportive or neutral, or was halted, always waits for you; your review always wins.", "The strength (0-100) is a strength, not a probability of profit, and is not yet calibrated on real outcomes."] };
    } catch (e) { return send(reply, e); }
  });
  app.post("/admin/auto-release", async (req, reply) => {
    try {
      const me = await owner(req), b = body(req as never, ["enabled", "minStrength", "note", "expectedVersion"], ["enabled", "minStrength", "note", "expectedVersion"]);
      if (typeof b["enabled"] !== "boolean") throw new PlatformError("VALIDATION", "invalid field", ["enabled: true or false"]);
      const ms = b["minStrength"]; if (typeof ms !== "number" || !Number.isInteger(ms) || ms < 1 || ms > 100) throw new PlatformError("VALIDATION", "invalid field", ["minStrength: a whole number 1-100"]);
      if (typeof b["note"] !== "string" || b["note"].trim().length < 10 || b["note"].trim().length > 300) throw new PlatformError("VALIDATION", "invalid field", ["note: 10-300 characters saying why"]);
      const ev = b["expectedVersion"]; if (typeof ev !== "number" || !Number.isInteger(ev) || ev < 0 || ev > 1_000_000) throw new PlatformError("VALIDATION", "invalid field", ["expectedVersion: the version you saw (0 when none)"]);
      try {
        const p = await approveAutoReleasePolicy(d.db, { approvedBy: me, enabled: b["enabled"], minStrength: ms, note: b["note"], expectedLatest: ev });
        return reply.code(201).header("cache-control", "no-store").send({ rule: view(me)(p), version: AUTO_RELEASE_VERSION });
      } catch (e) { if (e instanceof AutoRuleError && e.code === "CONCURRENT_CHANGE") throw new PlatformError("CONFLICT", "the rule changed since you read it: nothing was written", ["concurrent_change"]); throw e; }
    } catch (e) { return send(reply, e); }
  });
}
