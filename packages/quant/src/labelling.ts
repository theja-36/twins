/**
 * TG-10 (Phase 9 step 32): measuring the message-typing rules (`telegram-message-type-v1`) against a PERSON's labels. Pure and deterministic.
 *
 * SAMPLE (`label-sample-v1`): from the live messages of a window, `size` are drawn, STRATIFIED by the type the rules gave, with proportional allocation (largest remainder), so the
 *   sample has the window's own mix and its plain accuracy is an unbiased estimate for the window. Inside each stratum the order is sha256(seed:messageId), so the same seed over the same
 *   messages always draws the same sample, and nobody chooses which messages are labelled.
 * LABELLING is BLIND: the labeller sees the message, its channel and its time, never what the rules said. A label is one of the SEVEN real types or UNSURE: UNCLASSIFIED is the rules'
 *   own abstention, so a person who cannot tell says UNSURE.
 * EVALUATION:
 *   reference label   one labeller: theirs. Two or more: the majority; a tie is DISAGREED and left out (counted). UNSURE is left out (counted).
 *   agreement         rules == reference, over every referenced message; the rules' UNCLASSIFIED is never "right" (a person labels the real type, or UNSURE).
 *   typed accuracy    the same, over the messages the rules DID type (not UNCLASSIFIED), with the abstention rate (the share the rules sent to a person) beside it.
 *   per type          support (the person's count), precision and recall of the rules for that type.
 *   inter-labeller    raw agreement and Cohen's kappa of the first two labellers on the messages both labelled (UNSURE included as a label).
 *   Every proportion carries its Wilson 95% interval. Nothing is read as evidence below `minLabelled` referenced messages, and a PILOT (step 35) is never read as evidence,
 *   whatever its size: `preliminary` is true and `enoughToRead` false.
 */
import { createHash } from "node:crypto";
import { wilson95 } from "./metrics";
import { MESSAGE_TYPES, type MessageType } from "./messageTypes";
import { f6 } from "./types";

export const LABEL_SAMPLE_VERSION = "label-sample-v1";
export const LABEL_EVALUATION_VERSION = "label-evaluation-v1";
export const HUMAN_TYPES = ["NEW_SIGNAL", "REVISION", "CANCEL", "EXIT_UPDATE", "TARGET_UPDATE", "PERFORMANCE_CLAIM", "COMMENTARY"] as const satisfies readonly MessageType[];
export const LABELS = [...HUMAN_TYPES, "UNSURE"] as const;
export type Label = (typeof LABELS)[number];
export const LABEL_POLICY = { minLabelled: 100 } as const;

const order = (seed: string, id: string): string => createHash("sha256").update(`${seed}:${id}`).digest("hex");

/** Proportional stratified draw (largest remainder); `strata` reports each type's population and how many were drawn. */
export function drawLabelSample(messages: ReadonlyArray<{ id: string; predicted: MessageType }>, size: number, seed: string): { ids: string[]; strata: Record<string, { population: number; drawn: number }> } {
  const by = new Map<string, string[]>(); for (const m of messages) { const l = by.get(m.predicted) ?? []; l.push(m.id); by.set(m.predicted, l); }
  const total = messages.length, n = Math.min(size, total), strata: Record<string, { population: number; drawn: number }> = {};
  const quota = [...by.entries()].map(([type, ids]) => { const exact = (ids.length * n) / (total || 1); return { type, ids, base: Math.floor(exact), rest: exact - Math.floor(exact) }; });
  let left = n - quota.reduce((a, q) => a + q.base, 0);
  for (const q of [...quota].sort((a, b) => b.rest - a.rest || b.ids.length - a.ids.length || a.type.localeCompare(b.type))) { if (left <= 0) break; q.base += 1; left -= 1; }
  const ids: string[] = [];
  for (const q of quota.sort((a, b) => a.type.localeCompare(b.type))) {
    const take = [...q.ids].sort((a, b) => order(seed, a).localeCompare(order(seed, b))).slice(0, q.base);
    strata[q.type] = { population: q.ids.length, drawn: take.length }; ids.push(...take);
  }
  return { ids: ids.sort((a, b) => order(seed, a).localeCompare(order(seed, b))), strata }; // the labelling order is the seed's order too: no stratum is labelled first
}

export interface LabelledItem { messageId: string; predicted: MessageType; labels: ReadonlyArray<{ labeller: string; label: Label }> }
export interface LabelEvaluation {
  version: typeof LABEL_EVALUATION_VERSION; sampleSize: number; labelled: number; referenced: number; unsure: number; disagreed: number; enoughToRead: boolean; minLabelled: number; /** step 35: a pilot's figures are never accuracy evidence */ preliminary: boolean;
  agreement: { correct: number; n: number; rate: number | null; ci95: [number, number] | null };
  typedAccuracy: { correct: number; n: number; rate: number | null; ci95: [number, number] | null };
  abstention: { unclassified: number; n: number; rate: number | null; ci95: [number, number] | null };
  perType: Array<{ type: MessageType; support: number; predicted: number; truePositives: number; precision: number | null; recall: number | null }>;
  confusion: Record<string, Record<string, number>>;
  interLabeller: { labellers: number; both: number; agreed: number; rawAgreement: number | null; kappa: number | null };
}
const rate = (k: number, n: number) => ({ correct: k, n, rate: n ? (f6(k / n) as number) : null, ci95: wilson95(k, n) });

export function evaluateLabels(items: readonly LabelledItem[], sampleSize: number, minLabelled: number = LABEL_POLICY.minLabelled, o: { preliminary?: boolean } = {}): LabelEvaluation {
  const confusion: Record<string, Record<string, number>> = Object.fromEntries(HUMAN_TYPES.map((h) => [h, Object.fromEntries(MESSAGE_TYPES.map((r) => [r, 0]))])); // rows: the person; columns: the rules
  let labelled = 0, unsure = 0, disagreed = 0, correct = 0, n = 0, typedCorrect = 0, typedN = 0, unclassified = 0;
  const support = new Map<string, number>(), predicted = new Map<string, number>(), tp = new Map<string, number>();
  for (const it of items) {
    if (it.labels.length === 0) continue; labelled++;
    const counts = new Map<string, number>(); for (const l of it.labels) counts.set(l.label, (counts.get(l.label) ?? 0) + 1);
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1]), ref = top.length > 1 && top[0]![1] === top[1]![1] ? null : top[0]![0];
    if (ref === null) { disagreed++; continue; }
    if (ref === "UNSURE") { unsure++; continue; }
    n++; const h = ref as MessageType, r = it.predicted, ok = h === r;
    (confusion[h] as Record<string, number>)[r] = ((confusion[h] as Record<string, number>)[r] ?? 0) + 1;
    if (ok) correct++;
    if (r === "UNCLASSIFIED") unclassified++; else { typedN++; if (ok) typedCorrect++; }
    support.set(h, (support.get(h) ?? 0) + 1); predicted.set(r, (predicted.get(r) ?? 0) + 1); if (ok) tp.set(h, (tp.get(h) ?? 0) + 1);
  }
  const perType = MESSAGE_TYPES.map((t) => { const s = support.get(t) ?? 0, p = predicted.get(t) ?? 0, k = tp.get(t) ?? 0; return { type: t, support: s, predicted: p, truePositives: k, precision: p ? (f6(k / p) as number) : null, recall: s ? (f6(k / s) as number) : null }; });
  // Cohen's kappa of the first two labellers (by their first appearance) on the messages both labelled
  const order2: string[] = []; for (const it of items) for (const l of it.labels) if (!order2.includes(l.labeller)) order2.push(l.labeller);
  const [a, b] = order2, pairs: Array<[string, string]> = [];
  if (a && b) for (const it of items) { const la = it.labels.find((l) => l.labeller === a), lb = it.labels.find((l) => l.labeller === b); if (la && lb) pairs.push([la.label, lb.label]); }
  let kappa: number | null = null, raw: number | null = null;
  if (pairs.length) {
    const agreed = pairs.filter(([x, y]) => x === y).length, po = agreed / pairs.length; raw = f6(po) as number;
    const ma = new Map<string, number>(), mb = new Map<string, number>(); for (const [x, y] of pairs) { ma.set(x, (ma.get(x) ?? 0) + 1); mb.set(y, (mb.get(y) ?? 0) + 1); }
    let pe = 0; for (const [k, v] of ma) pe += (v / pairs.length) * ((mb.get(k) ?? 0) / pairs.length);
    kappa = pe < 1 ? (f6((po - pe) / (1 - pe)) as number) : null; // all labels identical and one class only: kappa is undefined
  }
  return { version: LABEL_EVALUATION_VERSION, sampleSize, labelled, referenced: n, unsure, disagreed, enoughToRead: o.preliminary !== true && n >= minLabelled, minLabelled, preliminary: o.preliminary === true,
    agreement: rate(correct, n), typedAccuracy: rate(typedCorrect, typedN), abstention: { unclassified, n, rate: n ? (f6(unclassified / n) as number) : null, ci95: wilson95(unclassified, n) },
    perType, confusion, interLabeller: { labellers: order2.length, both: pairs.length, agreed: pairs.filter(([x, y]) => x === y).length, rawAgreement: raw, kappa } };
}
