/** Plain words for a trader-management audit event (Traders screen), from its type and the facts the server recorded. Display only. */
import type { TraderActivityT } from "@/api/traderTypes";
import { formatIst } from "@/lib/format";

export function activityText(e: TraderActivityT): { title: string; tone: "neutral" | "accent" | "warn" | "alert" } {
  const f = e.facts as Record<string, string | number | boolean | undefined>, n = (k: string) => (typeof f[k] === "number" ? (f[k] as number) : null);
  switch (e.type) {
    case "trader.request_created": return { title: "Asked for an account with your Admin ID", tone: "neutral" };
    case "trader.request_approved": return { title: "Request approved", tone: "accent" };
    case "trader.request_rejected": return { title: "Request rejected", tone: "warn" };
    case "trader.created_by_admin": return { title: "Account created directly", tone: "accent" };
    case "auth.user_created": return { title: "Account created", tone: "neutral" };
    case "trader.access_code_issued": return { title: `Access Code issued${typeof f["expiresAt"] === "string" ? `, valid until ${formatIst(f["expiresAt"] as string)}` : ""}`, tone: "accent" };
    case "trader.access_code_rotated": { const until = typeof f["expiresAt"] === "string" ? `, valid until ${formatIst(f["expiresAt"] as string)}` : ""; return { title: f["firstIssue"] === true ? `Access Code issued${until}` : `New Access Code issued${until}; the previous code stopped working${n("sessionsRevoked") ? ` and ${n("sessionsRevoked")} session${n("sessionsRevoked") === 1 ? "" : "s"} ended` : ""}`, tone: "accent" }; }
    case "trader.access_code_revoked": return { title: `Access Code revoked${typeof f["reason"] === "string" ? `: ${f["reason"]}` : ""}`, tone: "alert" };
    case "auth.active_changed": return f["isActive"] === false ? { title: "Suspended", tone: "warn" } : { title: "Reactivated", tone: "accent" };
    case "trader.policy_set": return { title: `Permissions and limits set${n("version") ? ` (version ${n("version")})` : ""}`, tone: "neutral" };
    case "trader.profile_updated": return { title: `Name changed${typeof f["displayName"] === "string" ? ` to ${f["displayName"]}` : ""}`, tone: "neutral" };
    case "trader.portfolio_viewed": return { title: "Paper portfolio viewed (read-only)", tone: "neutral" };
    case "auth.trader_login": return { title: "Signed in", tone: "neutral" };
    case "auth.sessions_revoked": return { title: `Sessions ended${n("count") !== null ? ` (${n("count")})` : ""}`, tone: "warn" };
    case "auth.logout": return { title: "Signed out", tone: "neutral" };
    default: return { title: e.type.replaceAll("_", " "), tone: "neutral" };
  }
}

/* ── plain labels for the server's codes (Traders and System screens). Display only. ── */
type Tone = "ok" | "bad" | "warn" | "info" | "off";
export const REQUEST_STATUS: Record<string, { text: string; tone: Tone }> = {
  PENDING_APPROVAL: { text: "Waiting for you", tone: "warn" }, PENDING_VERIFICATION: { text: "Confirming their e-mail", tone: "off" },
  APPROVED: { text: "Approved", tone: "ok" }, REJECTED: { text: "Rejected", tone: "bad" }, EXPIRED: { text: "Expired unanswered", tone: "off" },
};
export const APPROVED_VIA: Record<string, string> = { ADMIN_APPROVAL: "Approved by an administrator", OWNER_APPROVAL: "Approved by the platform owner", OWNER_INVITATION: "Invited by the platform owner", ADMIN_CREATED: "Created directly" };
export const INVITE_STATUS: Record<string, { text: string; tone: Tone; next: string }> = {
  OPEN: { text: "Waiting to be accepted", tone: "warn", next: "They confirm their e-mail address to accept, or you can revoke it." },
  ACCEPTED: { text: "Accepted", tone: "ok", next: "They are an administrator now." },
  REVOKED: { text: "Revoked", tone: "off", next: "Nothing more to do." },
  EXPIRED: { text: "Expired", tone: "off", next: "Invite them again if they still need access." },
  LOCKED: { text: "Locked after too many attempts", tone: "bad", next: "Invite them again if they still need access." },
};
/** Who acted, for an audit-log row. */
export const ACTOR_TYPE: Record<string, string> = { USER: "A person", ADMIN: "An administrator", TRADER: "A trader", SYSTEM: "TWINS (automatic)", SERVICE: "A TWINS service", WORKER: "A TWINS worker", ANONYMOUS: "Someone not signed in" };
/** "trader.access_code_issued" → "Trader: access code issued". Display only; the code itself stays one click away. */
export function eventText(type: string): string {
  const [family = "", ...rest] = type.split("."), what = rest.join(" ").replace(/[_.]/g, " ").trim();
  const fam = family ? family.charAt(0).toUpperCase() + family.slice(1).replace(/_/g, " ") : "Event";
  return what ? `${fam}: ${what}` : fam;
}
