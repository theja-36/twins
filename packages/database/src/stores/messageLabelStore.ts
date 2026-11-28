/**
 * TG-10 (Phase 9 step 32): samples of live Telegram messages and a PERSON's labels of them (telegram_label_samples, telegram_message_labels, migration 0096; append-only, platform data like
 * telegram_messages). Typing and evaluation are pure (`@twins/quant` labelling.ts); this file only reads and writes rows. The message a labeller is shown carries no rule result.
 */
import { sql } from "drizzle-orm";
import type { Db } from "../client";

type Dbx = Pick<Db, "execute">;
const rowsOf = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Array<Record<string, unknown>>;
const iso = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(v as string).toISOString());
const PARSE = new Set(["claim", "ambiguous", "unsupported"]);
const replyOf = (v: unknown): number | null => (typeof v === "string" && /^[1-9][0-9]{0,14}$/.test(v) ? Number(v) : null);
const channel = sql`coalesce(c.title, c.username, s.display_name, s.channel_identifier)`;

export interface LabelCandidate { id: string; text: string; isEdit: boolean; replyTo: number | null; parse: "claim" | "ambiguous" | "unsupported" | null }
const typingFields = sql`m.id, left(m.raw_text, 1000) as text, m.external_message_id !~ '^[0-9]{1,15}$' as is_edit, m.raw_payload -> 'message' -> 'replyTo' ->> 'messageId' as reply_to,
  (select k.result_kind from options_claims k where k.telegram_message_id = m.id order by k.created_at desc, k.id desc limit 1) as parse`;
const candidateOf = (r: Record<string, unknown>): LabelCandidate => ({ id: r["id"] as string, text: String(r["text"] ?? ""), isEdit: r["is_edit"] === true, replyTo: replyOf(r["reply_to"]), parse: (PARSE.has(String(r["parse"])) ? r["parse"] : null) as LabelCandidate["parse"] });

/** The stored messages of a window that have text, every channel, newest first (at most `limit`), with what typing needs. `storedBy` (step 35): only messages already stored at that time. */
export async function labelPopulation(db: Dbx, o: { from: Date; to: Date; limit: number; storedBy?: Date }): Promise<LabelCandidate[]> {
  return rowsOf(await db.execute(sql`select ${typingFields} from telegram_messages m where m.message_timestamp >= ${o.from} and m.message_timestamp < ${o.to} and coalesce(length(trim(m.raw_text)), 0) > 0
    ${o.storedBy ? sql`and m.received_at <= ${o.storedBy}` : sql``} order by m.message_timestamp desc, m.id desc limit ${o.limit}`)).map(candidateOf);
}
export interface LabelSampleRow { id: string; version: string; createdBy: string; seed: string; windowFrom: string; windowTo: string; requested: number; size: number; strata: Record<string, { population: number; drawn: number }>; createdAt: string;
  /** step 35 (the TG-10 pilot) */ kind: "PILOT" | "EVALUATION"; asOf: string | null; expected: number | null; agreementSet: number; labelledByMe?: number; labellers?: number; labels?: number }
const sampleOf = (r: Record<string, unknown>): LabelSampleRow => ({ id: r["id"] as string, version: String(r["version"]), createdBy: r["created_by"] as string, seed: String(r["seed"]), windowFrom: iso(r["window_from"]) ?? "", windowTo: iso(r["window_to"]) ?? "",
  requested: Number(r["requested"]), size: Number(r["size"]), strata: (r["strata"] ?? {}) as LabelSampleRow["strata"], createdAt: iso(r["created_at"]) ?? "",
  kind: r["kind"] === "PILOT" ? "PILOT" : "EVALUATION", asOf: iso(r["as_of"]), expected: r["expected"] === null || r["expected"] === undefined ? null : Number(r["expected"]), agreementSet: Number(r["agreement_set"] ?? 0),
  ...(r["labelled_by_me"] !== undefined ? { labelledByMe: Number(r["labelled_by_me"]), labellers: Number(r["labellers"]), labels: Number(r["labels"]) } : {}) });
export async function createLabelSample(db: Dbx, o: { createdBy: string; seed: string; from: Date; to: Date; requested: number; messageIds: readonly string[]; strata: Record<string, unknown>; kind?: "PILOT" | "EVALUATION"; asOf?: Date | null; expected?: number | null; agreementSet?: number }): Promise<LabelSampleRow> {
  const r = rowsOf(await db.execute(sql`insert into telegram_label_samples (version, created_by, seed, window_from, window_to, requested, message_ids, strata, kind, as_of, expected, agreement_set)
    values ('label-sample-v1', ${o.createdBy}::uuid, ${o.seed}, ${o.from}, ${o.to}, ${o.requested}, ${`{${o.messageIds.join(",")}}`}::uuid[], ${JSON.stringify(o.strata)}::jsonb, ${o.kind ?? "EVALUATION"}, ${o.asOf ?? null}, ${o.expected ?? null}, ${o.agreementSet ?? 0})
    returning *, cardinality(message_ids) as size`))[0] as Record<string, unknown>;
  return sampleOf(r);
}
/** The newest samples, with how far this labeller and everyone have got. */
export async function listLabelSamples(db: Dbx, labeller: string, limit: number): Promise<LabelSampleRow[]> {
  return rowsOf(await db.execute(sql`select s.*, cardinality(s.message_ids) as size,
      (select count(*) from telegram_message_labels l where l.sample_id = s.id and l.labeller = ${labeller}::uuid) as labelled_by_me,
      (select count(distinct l.labeller) from telegram_message_labels l where l.sample_id = s.id) as labellers, (select count(*) from telegram_message_labels l where l.sample_id = s.id) as labels
    from telegram_label_samples s order by s.created_at desc, s.id limit ${limit}`)).map(sampleOf);
}
export async function getLabelSample(db: Dbx, id: string): Promise<LabelSampleRow | null> {
  const r = rowsOf(await db.execute(sql`select s.*, cardinality(s.message_ids) as size from telegram_label_samples s where s.id = ${id}::uuid`))[0];
  return r ? sampleOf(r) : null;
}
/** BLIND: the next message of the sample (in the sample's own order) that this labeller has not labelled: its text, channel and time only. null when they have labelled every one.
 * `agreementOnly` (step 35): only the sample's agreement set (its first `agreement_set` messages), for a second labeller. */
export async function nextToLabel(db: Dbx, sampleId: string, labeller: string, agreementOnly = false): Promise<{ messageId: string; position: number; text: string; channel: string | null; at: string; isEdit: boolean; isReply: boolean; inAgreementSet: boolean } | null> {
  const r = rowsOf(await db.execute(sql`select u.mid, u.ord, left(m.raw_text, 2000) as text, ${channel} as channel, m.message_timestamp as at, m.external_message_id !~ '^[0-9]{1,15}$' as is_edit,
      (m.raw_payload -> 'message' -> 'replyTo' ->> 'messageId') is not null as is_reply, u.ord <= smp.agreement_set as in_agreement
    from telegram_label_samples smp cross join lateral unnest(smp.message_ids) with ordinality as u(mid, ord)
    join telegram_messages m on m.id = u.mid left join telegram_sources s on s.id = m.telegram_source_id left join telegram_channels c on c.chat_id = s.chat_id and c.state <> 'REMOVED'
   where smp.id = ${sampleId}::uuid and not exists (select 1 from telegram_message_labels l where l.sample_id = smp.id and l.telegram_message_id = u.mid and l.labeller = ${labeller}::uuid)
     ${agreementOnly ? sql`and u.ord <= smp.agreement_set` : sql``}
   order by u.ord limit 1`))[0];
  return r ? { messageId: r["mid"] as string, position: Number(r["ord"]), text: String(r["text"] ?? ""), channel: (r["channel"] ?? null) as string | null, at: iso(r["at"]) ?? "", isEdit: r["is_edit"] === true, isReply: r["is_reply"] === true, inAgreementSet: r["in_agreement"] === true } : null;
}
/** One label, once per labeller and message: a second label of the same message by the same person is DUPLICATE (the first stands; a label is never changed). */
export async function recordMessageLabel(db: Dbx, o: { sampleId: string; messageId: string; labeller: string; label: string; note: string | null }): Promise<"RECORDED" | "DUPLICATE"> {
  const r = rowsOf(await db.execute(sql`insert into telegram_message_labels (sample_id, telegram_message_id, labeller, label, note) values (${o.sampleId}::uuid, ${o.messageId}::uuid, ${o.labeller}::uuid, ${o.label}, ${o.note})
    on conflict (sample_id, telegram_message_id, labeller) do nothing returning id`));
  return r.length ? "RECORDED" : "DUPLICATE";
}
/** Every message of the sample with what typing needs and all its labels (labeller pseudonymised by order of first label: L1, L2, ...). */
export async function labelledSample(db: Dbx, sampleId: string): Promise<Array<LabelCandidate & { labels: Array<{ labeller: string; label: string }> }>> {
  const rows = rowsOf(await db.execute(sql`select ${typingFields}, coalesce((select jsonb_agg(jsonb_build_object('labeller', l.labeller, 'label', l.label, 'at', l.created_at) order by l.created_at, l.id) from telegram_message_labels l where l.sample_id = smp.id and l.telegram_message_id = m.id), '[]'::jsonb) as labels
    from telegram_label_samples smp cross join lateral unnest(smp.message_ids) with ordinality as u(mid, ord) join telegram_messages m on m.id = u.mid where smp.id = ${sampleId}::uuid order by u.ord`));
  const alias = new Map<string, string>();
  for (const r of rows) for (const l of r["labels"] as Array<{ labeller: string }>) if (!alias.has(l.labeller)) alias.set(l.labeller, `L${alias.size + 1}`);
  return rows.map((r) => ({ ...candidateOf(r), labels: (r["labels"] as Array<{ labeller: string; label: string }>).map((l) => ({ labeller: alias.get(l.labeller) as string, label: l.label })) }));
}
