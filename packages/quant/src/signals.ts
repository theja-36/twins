/**
 * SIGNAL-HISTORY RECONSTRUCTION (`signal-reconstruction-v1`). Turns a user's own export of a channel's messages into canonical, linked signal records, or says precisely why a message could not be
 * used. PURE and deterministic: no clock, no network, no model. It calls the EXISTING deterministic parser (`normalizeText`, never an LLM) for the trade fields and adds only what a history needs:
 * which message is an original signal, which later messages update it, which are repeats, and how sure each of those statements is.
 *
 * NOTHING IS GUESSED. A level the message does not state stays missing. A follow-up that could belong to more than one open signal stays unlinked (NEEDS_REVIEW). A channel's own "target hit"
 * is recorded as a CLAIM and is never used as an outcome: outcomes come only from replaying the signal against market data (replay.ts).
 *
 *   ORIGINAL         a message the parser reads as a signal with a side. PARSED (complete), PARTIALLY_PARSED (something is missing) or NEEDS_REVIEW (something is ambiguous); RECONSTRUCTED once
 *                    later messages were linked to it; CANCELLED when the channel withdrew it; DUPLICATE when it repeats an earlier original within 24 hours.
 *   follow-ups       ENTRY_UPDATE, STOP_UPDATE, TARGET_UPDATE, PARTIAL_BOOKING, EXIT, CANCELLATION, OUTCOME_CLAIM, recognised by fixed wording. Linked to an original by (1) the reply chain, or
 *                    (2) being the ONLY open original that the text can refer to in the previous five days. Anything else is left unlinked.
 *   edited messages  an export holds only the final text. An original edited more than two minutes after it was posted may show levels that were changed with hindsight: it is flagged and the
 *                    replay refuses to score it.
 *   confidence       a fixed product of stated factors (below), not a probability: 1.0 is "complete, unambiguous, unedited, linked by reply".
 */
import { normalizeText, NORMALIZER_VERSION, PARSER_VERSION } from "@twins/historical";
import { hasResultWording } from "@twins/signals";
import { QuantError, canonicalJson, sha256 } from "./types";

export const RECONSTRUCTION_VERSION = "signal-reconstruction-v1";
export const SIGNAL_FORMAT = "twins-signals-v1";
export const SIGNAL_LIMITS = { maxMessages: 20_000, maxText: 4096, linkWindowMs: 5 * 86_400_000, duplicateWindowMs: 86_400_000, editToleranceMs: 120_000 } as const;
export const CONFIDENCE_FACTORS = { incomplete: 0.6, ambiguous: 0.4, marketAssumed: 0.9, editedLate: 0.5, managementText: 0.9, linkedByReply: 0.95, linkedAsOnlyOpen: 0.6, unlinked: 0.2, valueNotStated: 0.5 } as const;
export type Relation = "ORIGINAL" | "ENTRY_UPDATE" | "STOP_UPDATE" | "TARGET_UPDATE" | "PARTIAL_BOOKING" | "EXIT" | "CANCELLATION" | "OUTCOME_CLAIM" | "NONE";
export type SignalState = "PARSED" | "PARTIALLY_PARSED" | "NEEDS_REVIEW" | "INVALID" | "DUPLICATE" | "CANCELLED" | "RECONSTRUCTED" | "NOT_A_SIGNAL";
export type EntrySpec = { type: "at" | "above" | "below" | "near"; price: number } | { type: "range"; low: number; high: number } | { type: "market" };
/** `method` says how the update came to belong to its signal: by the reply chain, as the only open signal it could refer to, or by a person's recorded review (HAND_REVIEW; see review.ts). */
export interface SignalUpdate { ref: string; at: string; relation: Exclude<Relation, "ORIGINAL" | "NONE">; value: Record<string, unknown>; method: "REPLY" | "ONLY_OPEN_SIGNAL" | "HAND_REVIEW" }
/** The canonical reconstructed trade record of an ORIGINAL signal. Every field is what the message states; `missing` and `ambiguous` list what it does not. */
export interface OriginalRecord {
  kind: "ORIGINAL"; market: string | null; marketSource: string | null; instrumentType: "equity" | "option" | null; underlying: string | null; expiryDate: string | null; strike: number | null; optionType: "CE" | "PE" | null;
  side: "BUY" | "SELL" | null; entry: EntrySpec | null; stopLoss: number | null; targets: number[]; levelBasis: string | null; timeValidity: string | null; missing: string[]; ambiguous: string[]; warnings: string[];
  editedLate: boolean; updates: SignalUpdate[]; duplicateOf: string | null; versions: { reconstruction: string; normalizer: string; parser: string };
}
export interface FollowUpRecord { kind: "FOLLOW_UP"; value: Record<string, unknown>; link: { rootRef: string; method: "REPLY" | "ONLY_OPEN_SIGNAL" } | null; candidates: string[]; note: string | null }
export interface OtherRecord { kind: "OTHER"; note: string; parseStatus: string }
export interface ReconstructedMessage { seq: number; sourceRef: string; messageAt: string; editedAt: string | null; rootRef: string | null; relation: Relation; state: SignalState; confidence: number; record: OriginalRecord | FollowUpRecord | OtherRecord; rawText: string; textSha256: string }
export interface ReconstructedSet { name: string; sourceKind: "TELEGRAM_EXPORT" | "STRUCTURED"; sourceLabel: string; provenance: "REAL" | "FIXTURE" | "SIMULATED"; permissionNote: string; contentSha256: string; algorithmVersion: string; messageCount: number; stats: Record<string, unknown>; messages: ReconstructedMessage[] }
export interface SourceMessage { ref: string; at: number; editedAt: number | null; replyTo: string | null; text: string }

const obj = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const fail = (code: string, detail?: string): never => { throw new QuantError(code, detail); };
const ISO_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;
const REF = /^[A-Za-z0-9_.:-]{1,120}$/;
const iso = (ms: number): string => new Date(ms).toISOString();

/**
 * Reads the two supported source shapes into plain messages, oldest first.
 *   TELEGRAM_EXPORT  Telegram Desktop's "Export chat history" JSON (`result.json`): `messages[]` with `id`, `type`, `date_unixtime`, optional `edited_unixtime`, `reply_to_message_id` and `text`
 *                    (a string, or a list of strings and `{ text }` fragments). Only `type: "message"` entries with text are kept. The export's local `date` has no UTC offset, so the
 *                    unambiguous `date_unixtime` is REQUIRED: a message without it refuses the file.
 *   STRUCTURED       `{ format: "twins-signals-v1", messages: [{ ref, at, editedAt?, replyTo?, text }] }` with ISO-8601 times that carry an explicit offset.
 */
export function readSignalSource(sourceKind: string, content: unknown): { messages: SourceMessage[]; skipped: { service: number; withoutText: number } } {
  const c = obj(content); if (!c) return fail("NOT_AN_OBJECT");
  const list = c["messages"]; if (!Array.isArray(list)) return fail("NO_MESSAGES");
  if (list.length > SIGNAL_LIMITS.maxMessages) fail("TOO_MANY_MESSAGES");
  const out: Array<SourceMessage & { order: number }> = [], seen = new Set<string>(), skipped = { service: 0, withoutText: 0 };
  const unix = (v: unknown, where: string): number => { const n = typeof v === "string" && /^\d{9,11}$/.test(v) ? Number(v) : typeof v === "number" && Number.isInteger(v) && v > 1e8 && v < 1e11 ? v : NaN; return Number.isFinite(n) ? n * 1000 : fail("TIME_WITHOUT_OFFSET", where); };
  list.forEach((item, order) => {
    const m = obj(item), where = `message ${order}`; if (!m) return fail("BAD_MESSAGE", where);
    let ref: string, at: number, editedAt: number | null, replyTo: string | null, text: string;
    if (sourceKind === "TELEGRAM_EXPORT") {
      if (m["type"] !== "message") { skipped.service++; return; }
      const id = m["id"]; if (typeof id !== "number" || !Number.isInteger(id) || id < 0) return fail("BAD_MESSAGE_ID", where);
      ref = String(id); at = unix(m["date_unixtime"], where); editedAt = m["edited_unixtime"] === undefined || m["edited_unixtime"] === null ? null : unix(m["edited_unixtime"], where);
      const rp = m["reply_to_message_id"]; replyTo = typeof rp === "number" && Number.isInteger(rp) && rp >= 0 ? String(rp) : null;
      const t = m["text"]; text = typeof t === "string" ? t : Array.isArray(t) ? t.map((p) => (typeof p === "string" ? p : typeof obj(p)?.["text"] === "string" ? (obj(p) as Record<string, unknown>)["text"] as string : "")).join("") : "";
    } else if (sourceKind === "STRUCTURED") {
      if (c["format"] !== SIGNAL_FORMAT) return fail("UNKNOWN_FORMAT");
      ref = typeof m["ref"] === "string" && REF.test(m["ref"]) ? m["ref"] : fail("BAD_MESSAGE_ID", where);
      const time = (v: unknown): number => (typeof v === "string" && ISO_OFFSET.test(v) && Number.isFinite(Date.parse(v)) ? Date.parse(v) : fail("TIME_WITHOUT_OFFSET", where));
      at = time(m["at"]); editedAt = m["editedAt"] === undefined || m["editedAt"] === null ? null : time(m["editedAt"]);
      replyTo = m["replyTo"] === undefined || m["replyTo"] === null ? null : typeof m["replyTo"] === "string" && REF.test(m["replyTo"]) ? m["replyTo"] : fail("BAD_MESSAGE_ID", where);
      text = typeof m["text"] === "string" ? m["text"] : fail("BAD_MESSAGE", where);
    } else return fail("UNKNOWN_SOURCE_KIND");
    if (text.trim() === "") { skipped.withoutText++; return; }
    if (seen.has(ref)) fail("DUPLICATE_MESSAGE_ID", ref); seen.add(ref);
    if (editedAt !== null && editedAt < at) editedAt = null; // an edit time before the post time is not an edit
    out.push({ ref, at, editedAt, replyTo, text, order });
  });
  out.sort((a, b) => a.at - b.at || a.order - b.order);
  return { messages: out.map(({ order: _order, ...m }) => m), skipped };
}

const NUM = String.raw`(\d{1,7}(?:\.\d{1,4})?)`;
const firstNumber = (t: string, after: RegExp): number | null => { const m = after.exec(t); if (!m) return null; const n = new RegExp(NUM).exec(t.slice(m.index + m[0].length)); return n ? Number(n[1]) : null; };
/**
 * Recognises a follow-up by FIXED wording (upper-cased, whitespace collapsed). The order is the order of consequence: a withdrawal outranks an exit, which outranks a partial booking, a stop
 * move, a target change and an entry change; a bare result claim is last. A value the text does not state is `null`: the relation is still recorded, and the replay does not apply it.
 */
export function followUpOf(text: string): { relation: Exclude<Relation, "ORIGINAL" | "NONE">; value: Record<string, unknown> } | null {
  const t = text.toUpperCase().replace(/\s+/g, " ");
  if (/\b(?:CANCEL(?:LED|ED)?|IGNORE (?:THIS|THE|ABOVE)|VOID|DO ?N(?:O|')?T (?:ENTER|TAKE)|AVOID (?:THIS|THE))\b/.test(t)) return { relation: "CANCELLATION", value: {} };
  if (/\b(?:EXIT|SQUARE ?OFF|CLOSE (?:THE )?(?:POSITION|TRADE|CALL)|BOOK (?:FULL|ALL|COMPLETE)|GET OUT)\b/.test(t)) return { relation: "EXIT", value: {} };
  if (/\bBOOK (?:PARTIAL|HALF|50 ?%|SOME)|\bPARTIAL (?:PROFITS?|BOOKING|EXIT)\b/.test(t)) return { relation: "PARTIAL_BOOKING", value: { fraction: /\bHALF\b|\b50 ?%/.test(t) ? 0.5 : null } };
  const stopMove = /\b(?:TRAIL|MOVE|SHIFT|REVISED?|MODIFY|UPDATE|NEW|RAISE|KEEP)\b.{0,24}\b(?:SL|STOP ?LOSS|STOP)\b/.exec(t) ?? /\b(?:SL|STOP ?LOSS)\b.{0,6}\b(?:TO|NOW)\b/.exec(t);
  if (stopMove) { const rest = t.slice(stopMove.index); const cost = /\b(?:COST|ENTRY|BREAK ?EVEN|BE)\b/.test(rest), n = new RegExp(`\\b(?:SL|STOP ?LOSS|STOP)\\b[^0-9]{0,16}${NUM}`).exec(rest); return { relation: "STOP_UPDATE", value: { stop: cost ? "COST" : n ? Number(n[1]) : null } }; }
  const tgt = /\b(?:NEW|REVISED?|NEXT|EXTEND(?:ED)?|RAISE)\b.{0,16}\b(?:TARGETS?|TGT)\b/.exec(t);
  if (tgt) { const nums = t.slice(tgt.index + tgt[0].length).match(new RegExp(NUM, "g")) ?? []; return { relation: "TARGET_UPDATE", value: { targets: nums.slice(0, 3).map(Number) } }; }
  if (/\b(?:NEW|REVISED?|MODIFIED) ENTRY\b|\bRE-?ENT(?:ER|RY)\b|\bENTRY (?:REVISED|CHANGED)\b/.test(t)) return { relation: "ENTRY_UPDATE", value: { entry: firstNumber(t, /\b(?:ENTRY|RE-?ENT(?:ER|RY))\b/) } };
  const stopHit = /\b(?:SL|STOP ?LOSS)\b.{0,20}\b(?:HIT|TRIGGERED)\b/.test(t), tHit = /\b(?:TARGETS?|TGT|T) ?([123])?\b.{0,12}\b(?:HIT|DONE|ACHIEVED)\b/.exec(t);
  if (stopHit) return { relation: "OUTCOME_CLAIM", value: { claim: "STOP" } };
  if (tHit) return { relation: "OUTCOME_CLAIM", value: { claim: "TARGET", index: tHit[1] ? Number(tHit[1]) : null } };
  if (hasResultWording(text)) return { relation: "OUTCOME_CLAIM", value: { claim: "RESULT" } };
  return null;
}

const MANAGEMENT = /\b(?:TRAIL|BOOK (?:PARTIAL|HALF)|AFTER T ?[123])\b/i;
const entryOf = (e: unknown): EntrySpec | null => {
  const r = obj(e); if (!r) return null;
  const p = (k: string): number | null => (typeof r[k] === "number" && Number.isFinite(r[k] as number) && (r[k] as number) > 0 ? (r[k] as number) : null);
  if (r["type"] === "market") return { type: "market" };
  if (r["type"] === "range") { const low = p("low"), high = p("high"); return low !== null && high !== null && high >= low ? { type: "range", low, high } : null; }
  if (r["type"] === "at" || r["type"] === "above" || r["type"] === "below" || r["type"] === "near") { const price = p("price"); return price === null ? null : { type: r["type"], price }; }
  return null;
};
const r6 = (x: number): number => Number(x.toFixed(6));

export function reconstructSignals(raw: unknown): ReconstructedSet {
  const r = obj(raw); if (!r) return fail("NOT_AN_OBJECT");
  for (const k of Object.keys(r)) if (!["name", "sourceKind", "sourceLabel", "provenance", "permissionNote", "defaultMarket", "content"].includes(k)) fail("BAD_FIELD", k);
  const text = (k: string, min: number, max: number): string => { const v = r[k]; return typeof v === "string" && v.trim().length >= min && v.length <= max && !/[\u0000-\u001f]/.test(v) ? v.trim() : fail("BAD_FIELD", k); };
  const name = text("name", 1, 80), sourceLabel = text("sourceLabel", 1, 120), permissionNote = text("permissionNote", 10, 400);
  const sourceKind = r["sourceKind"] === "TELEGRAM_EXPORT" || r["sourceKind"] === "STRUCTURED" ? r["sourceKind"] : fail("UNKNOWN_SOURCE_KIND");
  const provenance = r["provenance"] === "REAL" || r["provenance"] === "FIXTURE" || r["provenance"] === "SIMULATED" ? r["provenance"] : fail("BAD_FIELD", "provenance");
  const defaultMarket = r["defaultMarket"] === undefined || r["defaultMarket"] === null ? null : r["defaultMarket"] === "NSE" || r["defaultMarket"] === "BSE" ? r["defaultMarket"] : fail("BAD_FIELD", "defaultMarket");
  const src = readSignalSource(sourceKind, r["content"]); if (src.messages.length === 0) fail("NO_MESSAGES");

  const out: ReconstructedMessage[] = [], byRef = new Map<string, ReconstructedMessage>(), rootOf = new Map<string, string>();
  const originals: Array<{ m: ReconstructedMessage; rec: OriginalRecord; at: number; key: string; closedAt: number | null }> = [];
  src.messages.forEach((sm, seq) => {
    const tooLong = sm.text.length > SIGNAL_LIMITS.maxText, rawText = tooLong ? sm.text.slice(0, SIGNAL_LIMITS.maxText) : sm.text, base = { seq, sourceRef: sm.ref, messageAt: iso(sm.at), editedAt: sm.editedAt === null ? null : iso(sm.editedAt), rawText, textSha256: sha256(sm.text) };
    const push = (m: ReconstructedMessage): void => { out.push(m); byRef.set(m.sourceRef, m); };
    if (tooLong) return push({ ...base, rootRef: null, relation: "NONE", state: "INVALID", confidence: 0, record: { kind: "OTHER", note: "TEXT_TOO_LONG", parseStatus: "NOT_PARSED" } });
    const n = normalizeText(sm.text, { recordMarket: null, defaultMarket }), fu = followUpOf(sm.text), signalShape = (n.parseStatus === "SIGNAL" || n.parseStatus === "OPTIONS_CLAIM") && (n.side === "buy" || n.side === "sell");
    const replyRoot = sm.replyTo !== null ? rootOf.get(sm.replyTo) ?? null : null;
    // 1. a follow-up: fixed wording, and either a reply to a known signal or not itself a complete signal
    if (fu && (replyRoot !== null || !signalShape)) {
      const mentioned = (o: (typeof originals)[number]): boolean => { const t = sm.text.toUpperCase(); return !!o.rec.underlying && new RegExp(`\\b${o.rec.underlying.replace(/[^A-Z0-9]/g, "")}\\b`).test(t) && (o.rec.strike === null || !/\b\d{3,6}\b/.test(t) || t.includes(String(o.rec.strike))); };
      const open = originals.filter((o) => o.m.state !== "DUPLICATE" && sm.at - o.at <= SIGNAL_LIMITS.linkWindowMs && sm.at >= o.at && (o.closedAt === null || o.closedAt > sm.at));
      const named = open.filter(mentioned), candidates = named.length ? named : /\b[A-Z]{3,}\b/.test(sm.text.toUpperCase().replace(/\b(?:SL|STOP|LOSS|TRAIL|TO|COST|BOOK|PARTIAL|PROFITS?|EXIT|NOW|TARGETS?|TGT|HIT|DONE|ACHIEVED|CANCEL(?:LED)?|THIS|THE|CALL|NEW|ENTRY|REVISED?|HALF|FULL|ALL|AT|AND|MOVE|KEEP|ABOVE|IGNORE|TRADE|POSITION|CLOSE|SQUARE|OFF|TRIGGERED|RAISE|NEXT|UPDATE|SHIFT|MODIFY)\b/g, "")) ? [] : open;
      const root = replyRoot ?? (candidates.length === 1 ? (candidates[0] as (typeof originals)[number]).m.sourceRef : null), method = replyRoot !== null ? "REPLY" as const : "ONLY_OPEN_SIGNAL" as const;
      const stated = !Object.values(fu.value).some((v) => v === null) && !(Array.isArray(fu.value["targets"]) && (fu.value["targets"] as unknown[]).length === 0);
      const conf = (root === null ? CONFIDENCE_FACTORS.unlinked : method === "REPLY" ? CONFIDENCE_FACTORS.linkedByReply : CONFIDENCE_FACTORS.linkedAsOnlyOpen) * (stated ? 1 : CONFIDENCE_FACTORS.valueNotStated);
      const rec: FollowUpRecord = { kind: "FOLLOW_UP", value: fu.value, link: root === null ? null : { rootRef: root, method }, candidates: root === null ? candidates.map((o) => o.m.sourceRef).slice(0, 10) : [], note: root === null ? (candidates.length === 0 ? "NO_OPEN_SIGNAL_TO_LINK" : "SEVERAL_OPEN_SIGNALS") : stated ? null : "VALUE_NOT_STATED" };
      push({ ...base, rootRef: root, relation: fu.relation, state: root === null ? "NEEDS_REVIEW" : stated ? "PARSED" : "PARTIALLY_PARSED", confidence: r6(conf), record: rec });
      if (root !== null) {
        rootOf.set(sm.ref, root);
        const o = originals.find((x) => x.m.sourceRef === root) as (typeof originals)[number];
        o.rec.updates.push({ ref: sm.ref, at: iso(sm.at), relation: fu.relation, value: fu.value, method });
        if (fu.relation === "CANCELLATION") { o.m.state = "CANCELLED"; o.closedAt = sm.at; } else { if (o.m.state !== "CANCELLED" && o.m.state !== "NEEDS_REVIEW") o.m.state = "RECONSTRUCTED"; if (fu.relation === "EXIT") o.closedAt = sm.at; }
      }
      return;
    }
    // 2. an original signal
    if (signalShape) {
      const lateEdit = sm.editedAt !== null && sm.editedAt - sm.at > SIGNAL_LIMITS.editToleranceMs, warnings = [...n.warnings];
      if (lateEdit) warnings.push("EDITED_AFTER_POSTING"); if (MANAGEMENT.test(sm.text)) warnings.push("CONTAINS_MANAGEMENT_TEXT_NOT_APPLIED");
      const rec: OriginalRecord = { kind: "ORIGINAL", market: n.market, marketSource: n.marketSource, instrumentType: n.instrumentType === "option" ? "option" : n.instrumentType === "equity" ? "equity" : null, underlying: n.underlying, expiryDate: n.expiryDate, strike: n.strike, optionType: n.optionType === "CE" || n.optionType === "PE" ? n.optionType : null,
        side: n.side === "buy" ? "BUY" : "SELL", entry: entryOf(n.entry), stopLoss: n.stopLoss, targets: n.targets.filter((x) => Number.isFinite(x) && x > 0).slice(0, 3), levelBasis: n.levelBasis, timeValidity: n.timeValidity, missing: n.missingFields, ambiguous: n.ambiguousFields, warnings, editedLate: lateEdit, updates: [], duplicateOf: null,
        versions: { reconstruction: RECONSTRUCTION_VERSION, normalizer: NORMALIZER_VERSION, parser: PARSER_VERSION } };
      const key = canonicalJson([rec.market, rec.underlying, rec.expiryDate, rec.strike, rec.optionType, rec.side, rec.entry, rec.stopLoss, rec.targets]);
      const earlier = originals.find((o) => o.key === key && o.m.state !== "DUPLICATE" && sm.at - o.at <= SIGNAL_LIMITS.duplicateWindowMs);
      let state: SignalState = n.validationResult === "VALID" ? "PARSED" : n.validationResult === "AMBIGUOUS" ? "NEEDS_REVIEW" : "PARTIALLY_PARSED";
      let conf = (n.validationResult === "VALID" ? 1 : n.validationResult === "AMBIGUOUS" ? CONFIDENCE_FACTORS.ambiguous : CONFIDENCE_FACTORS.incomplete) * (n.marketSource === "record" || n.marketSource === null ? 1 : CONFIDENCE_FACTORS.marketAssumed) * (lateEdit ? CONFIDENCE_FACTORS.editedLate : 1) * (warnings.includes("CONTAINS_MANAGEMENT_TEXT_NOT_APPLIED") ? CONFIDENCE_FACTORS.managementText : 1);
      if (earlier) { state = "DUPLICATE"; rec.duplicateOf = earlier.m.sourceRef; conf = 0; }
      const m: ReconstructedMessage = { ...base, rootRef: earlier ? earlier.m.sourceRef : null, relation: "ORIGINAL", state, confidence: r6(conf), record: rec };
      push(m); originals.push({ m, rec, at: sm.at, key, closedAt: null }); if (!earlier) rootOf.set(sm.ref, sm.ref);
      return;
    }
    // 3. everything else
    const note = n.parseStatus === "AMBIGUOUS" ? "SEVERAL_DIRECTIVES" : n.parseStatus === "UNSUPPORTED" ? "UNSUPPORTED_SHAPE" : n.parseStatus === "NO_SIGNAL" ? "NOT_A_SIGNAL" : "NO_SIDE_STATED";
    push({ ...base, rootRef: replyRoot, relation: "NONE", state: n.parseStatus === "AMBIGUOUS" || note === "NO_SIDE_STATED" ? "NEEDS_REVIEW" : n.parseStatus === "UNSUPPORTED" ? "INVALID" : "NOT_A_SIGNAL", confidence: 0, record: { kind: "OTHER", note, parseStatus: n.parseStatus } });
  });
  const count = (f: (m: ReconstructedMessage) => boolean): number => out.filter(f).length, states: Record<string, number> = {}, relations: Record<string, number> = {};
  for (const m of out) { states[m.state] = (states[m.state] ?? 0) + 1; relations[m.relation] = (relations[m.relation] ?? 0) + 1; }
  const orig = out.filter((m) => m.relation === "ORIGINAL" && m.state !== "DUPLICATE");
  const stats = { states, relations, originals: orig.length, duplicates: count((m) => m.state === "DUPLICATE"), linkedFollowUps: count((m) => m.record.kind === "FOLLOW_UP" && m.rootRef !== null), unlinkedFollowUps: count((m) => m.record.kind === "FOLLOW_UP" && m.rootRef === null),
    editedLate: count((m) => m.record.kind === "ORIGINAL" && m.record.editedLate), skipped: src.skipped, first: (out[0] as ReconstructedMessage).messageAt, last: (out[out.length - 1] as ReconstructedMessage).messageAt,
    meanOriginalConfidence: orig.length ? r6(orig.reduce((a, m) => a + m.confidence, 0) / orig.length) : null, instruments: [...new Set(orig.map((m) => (m.record as OriginalRecord).underlying).filter((x): x is string => !!x))].sort().slice(0, 100) };
  const contentSha256 = sha256(canonicalJson({ sourceKind, sourceLabel, defaultMarket, messages: src.messages.map((m) => [m.ref, m.at, m.editedAt, m.replyTo, m.text]) }));
  return { name, sourceKind, sourceLabel, provenance, permissionNote, contentSha256, algorithmVersion: RECONSTRUCTION_VERSION, messageCount: out.length, stats, messages: out };
}

/** The canonical instrument id a reconstructed signal is replayed on. An option is `NFO:<UNDERLYING><YYMMDD><STRIKE><CE|PE>` (BFO for a BSE underlying); null when the contract is not fully stated. */
export function signalInstrument(rec: Pick<OriginalRecord, "market" | "instrumentType" | "underlying" | "expiryDate" | "strike" | "optionType">): string | null {
  if (!rec.market || !rec.underlying || !/^[A-Z0-9&_.-]{1,30}$/.test(rec.underlying)) return null;
  if (rec.instrumentType === "equity") return `${rec.market}:${rec.underlying}`;
  if (rec.instrumentType !== "option" || !rec.expiryDate || rec.strike === null || !rec.optionType) return null;
  return optionInstrumentId(rec.market === "BSE" ? "BFO" : "NFO", rec.underlying, rec.expiryDate, rec.strike, rec.optionType);
}
export const optionInstrumentId = (exchange: string, underlying: string, expiryDate: string, strike: number | string, optionType: "CE" | "PE"): string => `${exchange}:${underlying}${expiryDate.slice(2, 4)}${expiryDate.slice(5, 7)}${expiryDate.slice(8, 10)}${String(strike).replace(/\.0+$/, "")}${optionType}`;
