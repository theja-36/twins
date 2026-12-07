/**
 * CL-01 (Phase 9 step 27): the TYPE of a live channel message, by fixed rules (`telegram-message-type-v1`). Pure and deterministic; it decides nothing and changes nothing.
 *   REVISION           an edit of a stored message (a revision row), or a REPLY that moves the entry or the stop of the call it answers
 *   CANCEL             a reply that cancels the call it answers
 *   EXIT_UPDATE        a reply that exits, or books part of, the call it answers
 *   TARGET_UPDATE      a reply that changes the targets of the call it answers
 *   PERFORMANCE_CLAIM  the channel's own result claim ("target 1 hit"), a reply or not: a claim is recorded, it never decides an outcome
 *   NEW_SIGNAL         a message the options parser read as a complete claim, that is not a reply carrying follow-up wording
 *   COMMENTARY         no claim and no follow-up wording
 *   UNCLASSIFIED       anything uncertain, with its reason: an AMBIGUOUS parse; an UNSUPPORTED parse (an options-shaped call on an underlying the parser does not read:
 *                      a call, but not one TWINS can read completely); follow-up wording that is NOT a reply (it cannot be linked to a call without guessing); or a claim
 *                      that also carries follow-up wording without being a reply (a new call AND an unlinked change).
 *                      An uncertain message is never defaulted to NEW_SIGNAL.
 * The follow-up wording is the signal-history reconstruction's own (`followUpOf`), so a live message and an imported one are typed by the same words.
 */
import { followUpOf } from "./signals";

export const MESSAGE_TYPE_VERSION = "telegram-message-type-v1";
export const MESSAGE_TYPES = ["NEW_SIGNAL", "REVISION", "CANCEL", "EXIT_UPDATE", "TARGET_UPDATE", "PERFORMANCE_CLAIM", "COMMENTARY", "UNCLASSIFIED"] as const;
export type MessageType = (typeof MESSAGE_TYPES)[number];
export type UnclassifiedReason = "PARSE_AMBIGUOUS" | "PARSE_UNSUPPORTED" | "FOLLOW_UP_NOT_A_REPLY" | "CLAIM_WITH_FOLLOW_UP_WORDING";
/** What is known of one stored message. `parse` is the stored options-parser result kind (null: no parse stored, e.g. a message without a claim attempt). */
export interface LiveMessage { text: string; isEdit: boolean; replyTo: number | null; parse: "claim" | "ambiguous" | "unsupported" | null }
export interface TypedMessage { type: MessageType; reason: UnclassifiedReason | null; relation: string | null }

const OF_REPLY: Record<string, MessageType> = { CANCELLATION: "CANCEL", EXIT: "EXIT_UPDATE", PARTIAL_BOOKING: "EXIT_UPDATE", TARGET_UPDATE: "TARGET_UPDATE", STOP_UPDATE: "REVISION", ENTRY_UPDATE: "REVISION", OUTCOME_CLAIM: "PERFORMANCE_CLAIM" };

export function liveMessageType(m: LiveMessage): TypedMessage {
  if (m.isEdit) return { type: "REVISION", reason: null, relation: "EDIT" };
  if (m.parse === "ambiguous") return { type: "UNCLASSIFIED", reason: "PARSE_AMBIGUOUS", relation: null };
  const f = followUpOf(m.text);
  if (f && m.replyTo !== null) return { type: OF_REPLY[f.relation] ?? "UNCLASSIFIED", reason: OF_REPLY[f.relation] ? null : "FOLLOW_UP_NOT_A_REPLY", relation: f.relation };
  if (f && m.parse === "claim") return { type: "UNCLASSIFIED", reason: "CLAIM_WITH_FOLLOW_UP_WORDING", relation: f.relation }; // e.g. "cancel the earlier one, BUY ...": a new call AND an unlinked change
  if (f && f.relation === "OUTCOME_CLAIM") return { type: "PERFORMANCE_CLAIM", reason: null, relation: f.relation };
  if (f) return { type: "UNCLASSIFIED", reason: "FOLLOW_UP_NOT_A_REPLY", relation: f.relation };
  if (m.parse === "claim") return { type: "NEW_SIGNAL", reason: null, relation: null };
  if (m.parse === "unsupported") return { type: "UNCLASSIFIED", reason: "PARSE_UNSUPPORTED", relation: null };
  return { type: "COMMENTARY", reason: null, relation: null };
}

/** A confusion table over labelled examples: rows are the labels, columns what the rules gave. */
export function confusionTable(examples: ReadonlyArray<{ label: MessageType; message: LiveMessage }>): { table: Record<MessageType, Record<MessageType, number>>; correct: number; total: number } {
  const table = Object.fromEntries(MESSAGE_TYPES.map((r) => [r, Object.fromEntries(MESSAGE_TYPES.map((c) => [c, 0]))])) as Record<MessageType, Record<MessageType, number>>;
  let correct = 0;
  for (const e of examples) { const got = liveMessageType(e.message).type; table[e.label][got] += 1; if (got === e.label) correct += 1; }
  return { table, correct, total: examples.length };
}
