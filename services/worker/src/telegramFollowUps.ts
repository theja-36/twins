/**
 * TG-06 / SC-01 (Phase 9 step 19): channel FOLLOW-UPS that end a call. A reply in the same channel to a message whose claim has an ACTIVE Telegram candidate is classified by the same fixed
 * wording the signal-history reconstruction uses (`followUpOf`, quant). A CANCELLATION, an EXIT, or a change of the entry, stop or targets makes the plan TWINS evaluated stale, so the candidate
 * is WITHDRAWN (audited by the candidate lifecycle trigger, with the reply's id in the reason). The decision cycle then cancels a pending decision on it and invalidates an approved, unopened one
 * (step 18); an open position is managed by its own stop. A partial booking or a result claim changes nothing. TWINS never adopts the new levels by itself.
 * Off by default: TWINS_TELEGRAM_FOLLOWUPS_ENABLED = "true" | "false" (strict). Switching it on is the owner's decision.
 */
import { listFollowUpReplies, withdrawCandidate, type Db } from "@twins/database";
import { followUpOf } from "@twins/quant";

export const FOLLOW_UP_POLICY_VERSION = "telegram-follow-up-v1";
export const ENDING_RELATIONS: ReadonlySet<string> = new Set(["CANCELLATION", "EXIT", "ENTRY_UPDATE", "STOP_UPDATE", "TARGET_UPDATE"]);
export interface FollowUpConfig { enabled: boolean; lookbackHours: number; intervalMs: number }
export function loadFollowUpConfig(env: Record<string, string | undefined> = process.env): FollowUpConfig {
  const e = env["TWINS_TELEGRAM_FOLLOWUPS_ENABLED"]; if (e !== undefined && e !== "" && e !== "true" && e !== "false") throw new Error('TWINS_TELEGRAM_FOLLOWUPS_ENABLED must be exactly "true" or "false"');
  const h = env["TWINS_TELEGRAM_FOLLOWUPS_LOOKBACK_HOURS"], hours = h === undefined || h === "" ? 24 : Number(h); if (!Number.isInteger(hours) || hours < 1 || hours > 168) throw new Error("TWINS_TELEGRAM_FOLLOWUPS_LOOKBACK_HOURS must be an integer between 1 and 168");
  const v = env["TWINS_TELEGRAM_FOLLOWUPS_INTERVAL_MS"], ms = v === undefined || v === "" ? 60_000 : Number(v); if (!Number.isInteger(ms) || ms < 10_000 || ms > 3_600_000) throw new Error("TWINS_TELEGRAM_FOLLOWUPS_INTERVAL_MS must be an integer between 10000 and 3600000");
  return { enabled: e === "true", lookbackHours: hours, intervalMs: ms };
}
export interface FollowUpReport { skipped: "DISABLED" | null; examined: number; withdrawn: number; ignored: Record<string, number> }
export async function runFollowUpCycle(d: { db: Pick<Db, "execute">; config: FollowUpConfig; now: () => Date; sourceIds?: readonly string[] }): Promise<FollowUpReport> {
  const out: FollowUpReport = { skipped: null, examined: 0, withdrawn: 0, ignored: {} };
  if (!d.config.enabled) return { ...out, skipped: "DISABLED" };
  const now = d.now(), rows = await listFollowUpReplies(d.db, { since: new Date(now.getTime() - d.config.lookbackHours * 3_600_000), limit: 500, ...(d.sourceIds ? { sourceIds: d.sourceIds } : {}) });
  for (const r of rows) {
    out.examined++;
    const f = followUpOf(r.replyText), rel = f?.relation ?? "NONE";
    if (!ENDING_RELATIONS.has(rel)) { out.ignored[rel] = (out.ignored[rel] ?? 0) + 1; continue; }
    if (await withdrawCandidate(d.db, r.candidateId, `${FOLLOW_UP_POLICY_VERSION}: the channel's reply ${r.replyExternalId} to message ${r.parentExternalId} is a ${rel}`.slice(0, 300), now)) out.withdrawn++;
  }
  return out;
}
