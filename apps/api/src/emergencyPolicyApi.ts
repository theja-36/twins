/**
 * EX-12 (Phase 9 step 37): the owner's EMERGENCY-POSITION POLICY (emergency-position-policy-v1, migration 0098). ADMIN session only: a TRADER, or anyone else, is refused (403).
 *   GET  /admin/emergency-policy   the policy in force (or POLICY_MISSING), what each mode and action means, the kill switch now, and the version history
 *   POST /admin/emergency-policy   approve a new version { actions: { KILL_SWITCH, DAILY_LOSS_HALT, DRAWDOWN_HALT }, note, expectedVersion }: every mode needs an action from the closed set
 *                                  (a partial policy is refused, never filled in); expectedVersion is the version the administrator saw (0 = none), so a policy they did not read is never
 *                                  overwritten (409 CONCURRENT_CHANGE). The version and its audit row are written in one transaction.
 * Nothing else changes here: the monitor reads the newest version on its next run. With no version recorded an emergency takes NO action (D-035): it reports POLICY_MISSING and alerts.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { PlatformError, toErrorBody } from "@twins/types";
import type { AuthService } from "@twins/auth";
import { approveEmergencyPolicy, EmergencyPolicyError, latestEmergencyPolicy, listEmergencyPolicies, type Db } from "@twins/database";
import { describeEmergencyPolicy, EMERGENCY_ACTIONS, EMERGENCY_MODES, EMERGENCY_POLICY_VERSION, validatePolicyActions } from "@twins/execution";
import { currentRuntimeState } from "@twins/runtime-state";
import { requireAdmin, requireSession } from "./authApi.js";
import { body, query } from "./userApi.js";

export const EMERGENCY_MODE_MEANING: Record<(typeof EMERGENCY_MODES)[number], string> = {
  KILL_SWITCH: "The platform kill switch is on (every new entry is already refused).",
  DAILY_LOSS_HALT: "A trader's own daily-loss halt is in force (their new entries are already refused).",
  DRAWDOWN_HALT: "A trader's own drawdown halt is in force (their new entries are already refused).",
};
export const EMERGENCY_ACTION_MEANING: Record<(typeof EMERGENCY_ACTIONS)[number], string> = {
  LEAVE_PROTECTION: "Open positions keep their own stop, targets and time exits, exactly as before.",
  TIGHTEN_TO_BREAKEVEN: "A position in profit has its stop moved to its entry (validated by the stop-loss rule); one not in profit is left as it is.",
  CLOSE_ALL: "Every open position is closed at the next fresh price (paper).",
};

export function registerEmergencyPolicyRoutes(app: FastifyInstance, d: { auth: AuthService; db: Pick<Db, "execute" | "transaction"> }): void {
  const send = (reply: FastifyReply, e: unknown): FastifyReply => { const { status, body: b } = toErrorBody(e); return reply.code(status).send(b); };
  const admin = async (req: FastifyRequest): Promise<string> => { const p = requireAdmin(await requireSession(d.auth, req)); if (p.kind !== "user") throw new PlatformError("FORBIDDEN", "not permitted"); return p.userId; };
  /** security review 2 Dec 2026 (finding 1): the rule applies to every administrator's traders, so only the platform owner (SUPER_ADMIN) may change it; any administrator may read it */
  const owner = async (req: FastifyRequest): Promise<string> => { const p = requireAdmin(await requireSession(d.auth, req)); if (p.kind !== "user") throw new PlatformError("FORBIDDEN", "not permitted"); if (!p.roles.includes("SUPER_ADMIN")) throw new PlatformError("FORBIDDEN", "only the platform owner changes this platform-wide rule"); return p.userId; };
  const view = (me: string) => (p: Awaited<ReturnType<typeof latestEmergencyPolicy>>) => p && { version: p.version, actions: p.actions, approvedAt: p.approvedAt, approvedByMe: p.approvedBy === me, note: p.note };

  app.get("/admin/emergency-policy", async (req, reply) => {
    try {
      const me = await admin(req); query(req as never, []);
      const [cur, history] = await Promise.all([latestEmergencyPolicy(d.db), listEmergencyPolicies(d.db, 20)]);
      const ks = await currentRuntimeState().snapshot().then((s) => s.killSwitchActive, () => null);
      reply.header("cache-control", "no-store");
      return { ...describeEmergencyPolicy(cur && { version: cur.version, actions: cur.actions, approvedBy: cur.approvedBy, approvedAt: cur.approvedAt, note: cur.note }), current: view(me)(cur), history: history.map((h) => view(me)(h)),
        modeMeaning: EMERGENCY_MODE_MEANING, actionMeaning: EMERGENCY_ACTION_MEANING, killSwitchActive: ks,
        notes: ["With no policy, an emergency changes nothing: it is reported as POLICY_MISSING and alerted, and every position keeps its own protection.", "When several modes are in force, the most protective configured action applies.", "Paper positions only. A policy never widens a stop, adds quantity or opens anything."] };
    } catch (e) { return send(reply, e); }
  });
  app.post("/admin/emergency-policy", async (req, reply) => {
    try {
      const me = await owner(req), b = body(req as never, ["actions", "note", "expectedVersion"], ["actions", "note", "expectedVersion"]);
      const v = validatePolicyActions(b["actions"]); if (!v.ok) throw new PlatformError("VALIDATION", "invalid field", v.problems);
      if (typeof b["note"] !== "string" || b["note"].trim().length < 10 || b["note"].trim().length > 300) throw new PlatformError("VALIDATION", "invalid field", ["note: 10-300 characters saying why"]);
      const ev = b["expectedVersion"]; if (typeof ev !== "number" || !Number.isInteger(ev) || ev < 0 || ev > 1_000_000) throw new PlatformError("VALIDATION", "invalid field", ["expectedVersion: the version you saw (0 when none)"]);
      try {
        const p = await approveEmergencyPolicy(d.db, { approvedBy: me, actions: v.actions, note: b["note"], expectedLatest: ev });
        return reply.code(201).header("cache-control", "no-store").send({ policy: view(me)(p), policyVersion: EMERGENCY_POLICY_VERSION });
      } catch (e) { if (e instanceof EmergencyPolicyError && e.code === "CONCURRENT_CHANGE") throw new PlatformError("CONFLICT", "the policy changed since you read it: nothing was written", ["concurrent_change"]); throw e; }
    } catch (e) { return send(reply, e); }
  });
}
