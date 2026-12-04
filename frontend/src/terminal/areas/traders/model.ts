/**
 * Pure helpers of the Traders area. Wording and rules are those of the classic Trader Management screen (src/components/admin/TraderManagementScreen.tsx), copied here so the terminal area
 * imports no classic visual module. Nothing here calculates a financial figure: limits are shown as the server sent them and the policy body keeps the strings the administrator typed.
 */
import type { AdminTradersT, DeliveryT, TraderActivityT, TraderPolicyBodyT } from "@/api/traderTypes";
import { formatIst } from "@/lib/format";
import type { Tone } from "@/ds/components";

export type Trader = AdminTradersT["traders"][number];
export type CodeState = "ACTIVE" | "EXPIRED" | "REVOKED" | "NONE";
export type Status = "ACTIVE" | "SUSPENDED" | "DISABLED";

const FIELD: Record<string, string> = { signalsEnabled: "Receives signals", sources: "Origins", underlyings: "Instruments", maxRiskPct: "Most risk per trade", maxDailyLoss: "Most loss in a day", maxLots: "Most lots per trade", maxCapital: "Capital ceiling", paperAllowed: "Paper trading", note: "Note", email: "Email", expiresInHours: "Valid for", displayName: "Name", reason: "Reason", active: "Initial status" };
export const reasonText = (r: string): string => { const [f, c] = r.split(":"); return f && FIELD[f] ? `${FIELD[f]}: ${c === "INVALID" ? "not valid" : (c ?? "").toLowerCase()}` : r.replaceAll("_", " "); };
export const nameOf = (t: Trader): string => t.displayName ?? t.email;
/** The code state as the server reports it; an older server without the field: a held code is ACTIVE, otherwise NONE. */
export const codeOf = (t: Trader): CodeState => t.accessCodeState ?? (t.accessCodeIssuedAt ? "ACTIVE" : "NONE");
/** Disabled = suspended AND no working Access Code. Suspended = inactive with the code kept. */
export const statusOf = (t: Trader): Status => (t.isActive ? "ACTIVE" : codeOf(t) === "ACTIVE" ? "SUSPENDED" : "DISABLED");
export const canSignIn = (t: Trader): boolean => t.isActive && codeOf(t) === "ACTIVE";
export const STATUS_TEXT: Record<Status, string> = { ACTIVE: "Active", SUSPENDED: "Suspended", DISABLED: "Disabled" };
export const STATUS_TONE: Record<Status, Tone> = { ACTIVE: "ok", SUSPENDED: "warn", DISABLED: "off" };
export const CODE_TEXT: Record<CodeState, string> = { ACTIVE: "Access Code active", EXPIRED: "Access Code expired", REVOKED: "Access Code revoked", NONE: "No Access Code yet" };
export const CODE_TONE: Record<CodeState, Tone> = { ACTIVE: "ok", EXPIRED: "bad", REVOKED: "bad", NONE: "warn" };
/** D52: how long a new Access Code works. "Until replaced" is the default. */
export const VALID_DAYS: Array<[number | null, string]> = [[null, "Until replaced"], [7, "7 days"], [30, "30 days"], [90, "90 days"]];
export const VALIDITY: Array<[number, string]> = [[24, "1 day"], [72, "3 days"], [168, "7 days"], [336, "14 days"], [720, "30 days"]];

export const receives = (t: Trader): string => { const p = t.policy; if (!p) return "Platform default"; if (!p.signalsEnabled) return "Paused"; if (!p.paperAllowed) return "Paper trading off"; return [p.sources ? p.sources.map((s) => (s === "TELEGRAM" ? "Telegram" : "Independent")).join(" + ") : "All origins", p.underlyings ? p.underlyings.join(", ") : "all instruments"].join(" · "); };
const rupees = (v: number): string => `₹${v.toLocaleString("en-IN")}`;
export const limits = (t: Trader): string => { const p = t.policy; if (!p) return "—"; const x = [p.maxCapital != null ? `capital ≤ ${rupees(p.maxCapital)}` : null, p.maxRiskPct !== null ? `${p.maxRiskPct}% a trade` : null, p.maxDailyLoss !== null ? `${rupees(p.maxDailyLoss)} a day` : null, p.maxLots !== null ? `${p.maxLots} lots` : null].filter(Boolean); return x.length ? x.join(" · ") : "No ceiling"; };

/** How a message left the server, in words that never claim a delivery that did not happen. */
export function deliveryText(d: DeliveryT | null | undefined, what: string): string {
  if (!d) return "No e-mail was sent.";
  if (!d.sent && d.queued) return `The mail server did not answer yet: the e-mail with ${what} is queued and retried automatically for a few minutes.`;
  if (!d.sent) return `Sending the e-mail with ${what} FAILED: nothing reached the person.`;
  return d.channel === "SMTP" ? `The e-mail with ${what} was handed to the mail server.` : `The e-mail with ${what} was written to this server's local outbox only: it has NOT reached the person's inbox. Configure SMTP to deliver e-mail.`;
}

export const ACTOR: Record<TraderActivityT["actor"], string> = { YOU: "by you", TRADER: "by the trader", ADMIN: "by another administrator", SYSTEM: "by the system" };
/** One audit event in words. Only the whitelisted facts the server returns are used; nothing secret exists in them. */
export function activityText(e: TraderActivityT): { title: string; tone: Tone } {
  const f = e.facts as Record<string, string | number | boolean | undefined>, n = (k: string) => (typeof f[k] === "number" ? (f[k] as number) : null);
  switch (e.type) {
    case "trader.request_created": return { title: "Asked for an account with your Admin ID", tone: "off" };
    case "trader.request_approved": return { title: "Request approved", tone: "info" };
    case "trader.request_rejected": return { title: "Request rejected", tone: "warn" };
    case "trader.created_by_admin": return { title: "Account created directly", tone: "info" };
    case "auth.user_created": return { title: "Account created", tone: "off" };
    case "trader.access_code_issued": return { title: `Access Code issued${typeof f["expiresAt"] === "string" ? `, valid until ${formatIst(f["expiresAt"] as string)}` : ""}`, tone: "info" };
    case "trader.access_code_rotated": { const until = typeof f["expiresAt"] === "string" ? `, valid until ${formatIst(f["expiresAt"] as string)}` : ""; return { title: f["firstIssue"] === true ? `Access Code issued${until}` : `New Access Code issued${until}; the previous code stopped working${n("sessionsRevoked") ? ` and ${n("sessionsRevoked")} session${n("sessionsRevoked") === 1 ? "" : "s"} ended` : ""}`, tone: "info" }; }
    case "trader.access_code_revoked": return { title: `Access Code revoked${typeof f["reason"] === "string" ? `: ${f["reason"]}` : ""}`, tone: "bad" };
    case "auth.active_changed": return f["isActive"] === false ? { title: "Suspended", tone: "warn" } : { title: "Reactivated", tone: "info" };
    case "trader.policy_set": return { title: `Permissions and limits set${n("version") ? ` (version ${n("version")})` : ""}`, tone: "off" };
    case "trader.profile_updated": return { title: `Name changed${typeof f["displayName"] === "string" ? ` to ${f["displayName"]}` : ""}`, tone: "off" };
    case "trader.portfolio_viewed": return { title: "Paper portfolio viewed (read-only)", tone: "off" };
    case "auth.trader_login": return { title: "Signed in", tone: "off" };
    case "auth.sessions_revoked": return { title: `Sessions ended${n("count") !== null ? ` (${n("count")})` : ""}`, tone: "warn" };
    case "auth.logout": return { title: "Signed out", tone: "off" };
    default: return { title: e.type.replaceAll("_", " "), tone: "off" };
  }
}
/** Rows grouped by IST day, newest first as the server sent them. */
export function byDay<T>(rows: readonly T[], at: (r: T) => string): Array<{ day: string; rows: T[] }> {
  const out: Array<{ day: string; rows: T[] }> = [];
  for (const r of rows) { const f = formatIst(at(r)), day = f.includes(", ") ? f.slice(0, f.indexOf(", ")) : f; const last = out[out.length - 1]; if (last && last.day === day) last.rows.push(r); else out.push({ day, rows: [r] }); }
  return out;
}
export const timeOf = (iso: string): string => { const f = formatIst(iso); return f.includes(", ") ? f.slice(f.indexOf(", ") + 2) : f; };

// ── permissions and limits: one form model for a trader, a group and a new trader ──
export type PolicyForm = { signals: boolean; tg: boolean; ind: boolean; under: string; cap: string; risk: string; loss: string; lots: string; paper: boolean; note: string };
export const policyFormOf = (p: Trader["policy"] | null): PolicyForm => ({ signals: p?.signalsEnabled ?? true, tg: !p?.sources || p.sources.includes("TELEGRAM"), ind: !p?.sources || p.sources.includes("INDEPENDENT"), under: p?.underlyings?.join(", ") ?? "", cap: p?.maxCapital?.toString() ?? "", risk: p?.maxRiskPct?.toString() ?? "", loss: p?.maxDailyLoss?.toString() ?? "", lots: p?.maxLots?.toString() ?? "", paper: p?.paperAllowed ?? true, note: "" });
const DEC = /^\d{1,12}(\.\d{1,6})?$/;
/** Shape checks only (the server and the door decide): a body, or the first problem in words. Values stay the strings the administrator typed. Same body as the classic screen. */
export function policyBodyOf(f: PolicyForm): TraderPolicyBodyT | string {
  if (!f.tg && !f.ind) return "Choose at least one origin.";
  const under = f.under.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean), lots = f.lots.trim() === "" ? null : Number(f.lots.trim());
  if (lots !== null && !(Number.isInteger(lots) && lots >= 1)) return "Most lots per trade must be a whole number above zero, or empty.";
  for (const [v, what] of [[f.cap, "Capital ceiling"], [f.risk, "Most risk per trade"], [f.loss, "Most loss in a day"]] as const) if (v.trim() && !DEC.test(v.trim())) return `${what} must be a number (digits and one decimal point), or empty.`;
  if (f.note.trim().length < 3) return "Add a short note saying why (it is kept with the policy).";
  return { signalsEnabled: f.signals, sources: f.tg && f.ind ? null : f.tg ? ["TELEGRAM"] : ["INDEPENDENT"], underlyings: under.length ? under : null, maxRiskPct: f.risk.trim() || null, maxDailyLoss: f.loss.trim() || null, maxLots: lots, paperAllowed: f.paper, note: f.note.trim(), maxCapital: f.cap.trim() || null };
}
export const EMAIL = /^[^@\s]{1,64}@[^@\s]{1,189}\.[^@\s]{1,63}$/;
