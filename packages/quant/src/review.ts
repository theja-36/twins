import { createHash } from "node:crypto";
import type { FollowUpRecord, OriginalRecord, SignalState, SignalUpdate } from "./signals";
import type { ReplaySignal } from "./replay";

/**
 * Hand review of reconstructed signal messages (`signal-review-v1`, master roadmap WS-6). PURE.
 *
 * Reconstruction never guesses: a follow-up that could belong to more than one open signal, or an ambiguous original, is left NEEDS_REVIEW and the replay refuses to score on it. A PERSON may resolve such a
 * message in one of two ways, each with a written reason:
 *   LINK_TO_SIGNAL   this follow-up belongs to that earlier original. Its stated update then takes effect in a replay from the first bar after its OWN message time, exactly like a machine-linked one.
 *   NOT_A_SIGNAL     this message is not a trade signal (or not a usable update). It leaves the review queue.
 * WHAT A REVIEW CAN NEVER DO: change the stored text, hash, parse or state of a message; supply a level the message does not state; make a validation gate easier to pass. An original marked NOT_A_SIGNAL is
 * still counted as an unverifiable original (reason HAND_MARKED_NOT_A_SIGNAL), so marking messages cannot raise the scoreable share. Every hand-linked update is labelled HAND_REVIEW in the replay's evidence,
 * and a replay reports how many it used. A person choosing a link can see what happened next, so hand-linked results are a person's reading, not the channel's own record: they are counted separately for that reason.
 */
export const REVIEW_VERSION = "signal-review-v1";
export const REVIEW_RESOLUTIONS = ["LINK_TO_SIGNAL", "NOT_A_SIGNAL"] as const;
export type ReviewResolution = (typeof REVIEW_RESOLUTIONS)[number];
export interface SignalReview { sourceRef: string; resolution: ReviewResolution; linkToRef: string | null }
/** What a review needs to know about a stored message. */
export interface ReviewableMessage { sourceRef: string; messageAt: string; relation: string; state: SignalState; record: { kind: string } & Record<string, unknown> }
export type ReviewProblem = "MESSAGE_NOT_FOUND" | "NOT_AWAITING_REVIEW" | "RESOLUTION_UNKNOWN" | "LINK_TARGET_REQUIRED" | "LINK_TARGET_NOT_ALLOWED" | "ONLY_A_FOLLOW_UP_CAN_BE_LINKED" | "LINK_TARGET_NOT_FOUND" | "LINK_TARGET_NOT_AN_ORIGINAL" | "LINK_TARGET_NOT_USABLE" | "LINK_TARGET_NOT_EARLIER";

/** Why a review cannot be recorded, or null. `byRef` holds the set's messages (at least the reviewed one and the link target). */
export function reviewProblem(byRef: ReadonlyMap<string, ReviewableMessage>, r: SignalReview): ReviewProblem | null {
  const m = byRef.get(r.sourceRef);
  if (!m) return "MESSAGE_NOT_FOUND";
  if (m.state !== "NEEDS_REVIEW") return "NOT_AWAITING_REVIEW"; // only what reconstruction itself left open can be resolved by hand
  if (!(REVIEW_RESOLUTIONS as readonly string[]).includes(r.resolution)) return "RESOLUTION_UNKNOWN";
  if (r.resolution === "NOT_A_SIGNAL") return r.linkToRef === null ? null : "LINK_TARGET_NOT_ALLOWED";
  if (r.linkToRef === null) return "LINK_TARGET_REQUIRED";
  if (m.record.kind !== "FOLLOW_UP") return "ONLY_A_FOLLOW_UP_CAN_BE_LINKED";
  const t = byRef.get(r.linkToRef);
  if (!t) return "LINK_TARGET_NOT_FOUND";
  if (t.record.kind !== "ORIGINAL" || t.relation !== "ORIGINAL") return "LINK_TARGET_NOT_AN_ORIGINAL";
  if (t.state !== "PARSED" && t.state !== "PARTIALLY_PARSED" && t.state !== "CANCELLED" && t.state !== "RECONSTRUCTED") return "LINK_TARGET_NOT_USABLE"; // never onto a duplicate, an invalid message or another open question
  if (!(Date.parse(t.messageAt) < Date.parse(m.messageAt))) return "LINK_TARGET_NOT_EARLIER"; // an update cannot precede the signal it updates
  return null;
}

export interface ReviewSummary { version: typeof REVIEW_VERSION; reviews: number; linkedUpdates: number; signalsWithHandLinks: number; markedNotASignal: number; ignored: number; digest: string }
/**
 * Applies the reviews in force (one per message: the caller passes the latest) to the originals a replay will score. Returns NEW signals (the inputs are not changed) and a summary.
 * A review that no longer fits (its message or target is not among the inputs) is IGNORED and counted, never forced.
 */
export function applyReviews(i: { originals: readonly ReplaySignal[]; followUps: ReadonlyArray<{ sourceRef: string; messageAt: string; relation: string; state: SignalState; record: FollowUpRecord }>; reviews: readonly SignalReview[] }): { signals: ReplaySignal[]; summary: ReviewSummary } {
  const byRef = new Map<string, ReviewableMessage>();
  for (const o of i.originals) byRef.set(o.sourceRef, { sourceRef: o.sourceRef, messageAt: new Date(o.messageAt).toISOString(), relation: "ORIGINAL", state: o.state, record: o.record as unknown as ReviewableMessage["record"] });
  for (const f of i.followUps) byRef.set(f.sourceRef, { sourceRef: f.sourceRef, messageAt: f.messageAt, relation: f.relation, state: f.state, record: f.record as unknown as ReviewableMessage["record"] });
  const extra = new Map<string, SignalUpdate[]>(), excluded = new Set<string>();
  let linked = 0, notSignal = 0, ignored = 0;
  const reviews = [...i.reviews].sort((a, b) => a.sourceRef.localeCompare(b.sourceRef)); // order-independent result
  for (const r of reviews) {
    if (reviewProblem(byRef, r) !== null) { ignored++; continue; }
    if (r.resolution === "NOT_A_SIGNAL") { notSignal++; if (byRef.get(r.sourceRef)?.relation === "ORIGINAL") excluded.add(r.sourceRef); continue; }
    const f = i.followUps.find((x) => x.sourceRef === r.sourceRef) as (typeof i.followUps)[number];
    const u: SignalUpdate = { ref: f.sourceRef, at: f.messageAt, relation: f.relation as SignalUpdate["relation"], value: f.record.value, method: "HAND_REVIEW" };
    (extra.get(r.linkToRef as string) ?? extra.set(r.linkToRef as string, []).get(r.linkToRef as string) as SignalUpdate[]).push(u); linked++;
  }
  const signals = i.originals.map((o): ReplaySignal => {
    const add = extra.get(o.sourceRef);
    const record: OriginalRecord = add ? { ...o.record, updates: [...o.record.updates, ...add].sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.ref.localeCompare(b.ref)) } : o.record;
    return { ...o, record, ...(excluded.has(o.sourceRef) ? { handExcluded: true } : {}) };
  });
  const digest = createHash("sha256").update(JSON.stringify(reviews.map((r) => [r.sourceRef, r.resolution, r.linkToRef]))).digest("hex");
  return { signals, summary: { version: REVIEW_VERSION, reviews: reviews.length, linkedUpdates: linked, signalsWithHandLinks: extra.size, markedNotASignal: notSignal, ignored, digest } };
}
