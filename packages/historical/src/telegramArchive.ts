import { and, eq, sql } from "drizzle-orm";
import { schema, type Db } from "@twins/database";
import { CONTRACT_VERSION, validateRawRecord } from "./contract";
import { messageKey, sha256 } from "./identity";
import { normalizeText, NORMALIZER_VERSION, PARSER_VERSION } from "./normalize";
import { buildVersions } from "./prepare";

/**
 * TELEGRAM ARCHIVE IMPORT (5 Dec 2026, `telegram-archive-import-v1`): one page of a followed channel's history, read by the capture client for an administrator's archive job, stored in the
 * EXISTING historical tables (0020: hash-chained, append-only) through the same validation, redaction, identity and normaliser (parser) as a file import. It is NEVER stored in telegram_messages
 * and never enters the outbox, so imported history can never become a live candidate, a risk decision or a paper trade (contrast the registry backfill, final-audit T-4).
 *
 *   channel label   `telegram:<chat id>`; message id = Telegram's server message id; the message time = Telegram's date.
 *   idempotency     identity = (channel, message id, time, redacted text): the same message read twice is a `duplicate`, never a second row. A message whose text CHANGED since an earlier import
 *                   is a new REVISION linked to revision 0, exactly like an edit in a file import.
 *   edits           Telegram returns only the CURRENT text of an edited message, with its edit date. The row records `edited_at` = that edit date, so every evaluation treats the call as known
 *                   only from the edit (no hindsight: a stop moved after the fact is never scored from the original post time).
 *   batch           one historical_import_batches row per archive job (key = sha256 of the job id), created on the first page.
 * Message text is stored (redacted of secret-shaped strings first) and never logged.
 */
export const TELEGRAM_ARCHIVE_IMPORTER_VERSION = "telegram-archive-import-v1";
export const ARCHIVE_ACTOR = "service:telegram-archive";
const LOCK_NS = 1953723; // the file importer's namespace: an archive page and a file import of the same message serialise on the same key
export interface ArchiveMessage { id: number; date: number; editDate?: number | null; text: string; replyToMessageId?: number | null; views?: number | null; forwards?: number | null }
export interface ArchivePageResult { batchId: string; imported: number; duplicates: number; revisions: number; invalid: number; byParseStatus: Record<string, number> }

export const archiveChannelLabel = (chatId: string): string => `telegram:${chatId}`;
export const archiveBatchKey = (jobId: string): string => sha256(`${TELEGRAM_ARCHIVE_IMPORTER_VERSION}|${jobId}`);

export async function ensureArchiveBatch(db: Db, o: { jobId: string; chatId: string; defaultMarket: string | null }): Promise<string> {
  const batchKey = archiveBatchKey(o.jobId);
  const manifest = [{ name: "telegram-archive", format: "telegram_api_history", job: o.jobId, chat: o.chatId }];
  const [made] = await db.insert(schema.historicalImportBatches).values({
    batchKey, label: `telegram-archive ${o.chatId}`.slice(0, 80), format: "telegram_api_history", contractVersion: CONTRACT_VERSION, parserVersion: PARSER_VERSION, defaultMarket: o.defaultMarket,
    manifest, manifestSha256: sha256(JSON.stringify(manifest)), options: { importer: TELEGRAM_ARCHIVE_IMPORTER_VERSION, normalizer: NORMALIZER_VERSION, archiveJobId: o.jobId },
    confirmedSource: "telegram-archive", createdBy: ARCHIVE_ACTOR,
  }).onConflictDoNothing({ target: schema.historicalImportBatches.batchKey }).returning({ id: schema.historicalImportBatches.id });
  if (made) return made.id;
  const [b] = await db.select({ id: schema.historicalImportBatches.id }).from(schema.historicalImportBatches).where(eq(schema.historicalImportBatches.batchKey, batchKey));
  if (!b) throw new Error("archive_batch_not_found");
  return b.id;
}

/** Stores one page (one transaction). Pure counting of what happened; message text is never returned or logged. */
export async function importArchivePage(db: Db, o: { batchId: string; jobId: string; chatId: string; messages: readonly ArchiveMessage[]; defaultMarket: string | null; now: Date }): Promise<ArchivePageResult> {
  const channel = archiveChannelLabel(o.chatId), fileSha = sha256(`telegram-archive|${o.jobId}`);
  const out: ArchivePageResult = { batchId: o.batchId, imported: 0, duplicates: 0, revisions: 0, invalid: 0, byParseStatus: {} };
  await db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as Db;
    for (const m of o.messages) {
      const v = validateRawRecord({ channel, message_id: m.id, timestamp: m.date, text: m.text, ...(o.defaultMarket ? { market: o.defaultMarket } : {}) }, o.now);
      if (!v.ok) { out.invalid += 1; continue; }
      const editedAt = typeof m.editDate === "number" && m.editDate > m.date ? new Date(m.editDate * 1000) : null;
      const { versions } = buildVersions(v.message);
      const ver = versions[0];
      if (!ver) { out.invalid += 1; continue; }
      await tx.execute(sql`select pg_advisory_xact_lock(${LOCK_NS}, hashtext(${messageKey(channel, String(m.id))}))`);
      const [existing] = await tx.select({ id: schema.historicalSourceRecords.id }).from(schema.historicalSourceRecords).where(eq(schema.historicalSourceRecords.identityKey, ver.identity));
      if (existing) { out.duplicates += 1; continue; }
      const S = schema.historicalSourceRecords;
      const [original] = await tx.select({ id: S.id }).from(S).where(and(eq(S.channelLabel, channel), eq(S.originalMessageId, String(m.id)), eq(S.revisionNo, 0)));
      let revisionNo = 0, editOfId: string | null = null;
      if (original) {
        const [mx] = await tx.select({ n: sql<number>`coalesce(max(${S.revisionNo}), 0)::int` }).from(S).where(and(eq(S.channelLabel, channel), eq(S.originalMessageId, String(m.id))));
        revisionNo = (mx?.n ?? 0) + 1; editOfId = original.id; out.revisions += 1;
      }
      const [row] = await tx.insert(S).values({
        batchId: o.batchId, identityKey: ver.identity, channelLabel: channel, originalMessageId: String(m.id), messageTimestamp: ver.timestamp, author: null, rawText: ver.text, contentSha256: ver.contentSha,
        rawTextRedacted: ver.redactedKinds.length > 0 ? "yes" : "no", mediaRefs: [], editOfId, revisionNo, editedAt, sourceFile: "telegram-archive", sourceFileSha256: fileSha, sourceLine: Math.max(1, Math.min(m.id, 2_147_483_647)),
        provenance: { contractVersion: CONTRACT_VERSION, importer: TELEGRAM_ARCHIVE_IMPORTER_VERSION, archiveJobId: o.jobId, captureMethod: "api_history_archive", telegram: { replyToMessageId: m.replyToMessageId ?? null, editDate: m.editDate ?? null, views: m.views ?? null, forwards: m.forwards ?? null }, redactedKinds: ver.redactedKinds },
        createdBy: ARCHIVE_ACTOR,
      }).returning({ id: S.id });
      const sourceId = (row as { id: string }).id;
      const n = normalizeText(ver.text, { recordMarket: v.message.market, defaultMarket: o.defaultMarket, source: channel });
      await tx.insert(schema.historicalNormalizedRecords).values({
        sourceRecordId: sourceId, parserVersion: PARSER_VERSION, parseStatus: n.parseStatus, market: n.market, marketSource: n.marketSource, instrumentType: n.instrumentType, underlying: n.underlying, expiry: n.expiry, expiryDate: n.expiryDate,
        strike: n.strike === null ? null : String(n.strike), optionType: n.optionType, side: n.side, entry: n.entry, stopLoss: n.stopLoss === null ? null : String(n.stopLoss), levelBasis: n.levelBasis, targets: n.targets, timeValidity: n.timeValidity,
        conditions: n.conditions, missingFields: n.missingFields, ambiguousFields: n.ambiguousFields, validationResult: n.validationResult, stopLossValidation: n.stopLossValidation, parsed: n.parsed, warnings: n.warnings,
      }).onConflictDoNothing({ target: [schema.historicalNormalizedRecords.sourceRecordId, schema.historicalNormalizedRecords.parserVersion] });
      out.imported += 1;
      out.byParseStatus[n.parseStatus] = (out.byParseStatus[n.parseStatus] ?? 0) + 1;
    }
  });
  return out;
}

/** The latest stored version of every archived message of the given channels, oldest first: what the decoder reads. */
export interface ArchivedMessageView { sourceRecordId: string; normalizedRecordId: string | null; channelLabel: string; messageId: string; at: Date; editedAt: Date | null; replyTo: string | null; text: string; revisionNo: number }
export async function loadArchivedMessages(db: Db, channelLabels: readonly string[]): Promise<ArchivedMessageView[]> {
  if (channelLabels.length === 0) return [];
  const r = await db.execute(sql`select distinct on (s.channel_label, s.original_message_id) s.id, s.channel_label, s.original_message_id, s.message_timestamp, s.edited_at, s.raw_text, s.revision_no,
      s.provenance->'telegram'->>'replyToMessageId' as reply_to, n.id as normalized_id
    from historical_source_records s left join historical_normalized_records n on n.source_record_id = s.id and n.parser_version = ${PARSER_VERSION}
    where s.channel_label in (select jsonb_array_elements_text(${JSON.stringify([...channelLabels])}::jsonb))
    order by s.channel_label, s.original_message_id, s.revision_no desc`);
  const rows = ((r as unknown as { rows?: Array<Record<string, unknown>> }).rows ?? []);
  return rows.map((x) => ({
    sourceRecordId: x["id"] as string, normalizedRecordId: (x["normalized_id"] as string | null) ?? null, channelLabel: x["channel_label"] as string, messageId: x["original_message_id"] as string,
    at: new Date(x["message_timestamp"] as string), editedAt: x["edited_at"] ? new Date(x["edited_at"] as string) : null, replyTo: typeof x["reply_to"] === "string" && /^\d{1,15}$/.test(x["reply_to"] as string) ? (x["reply_to"] as string) : null,
    text: x["raw_text"] as string, revisionNo: Number(x["revision_no"]),
  })).sort((a, b) => a.at.getTime() - b.at.getTime() || Number(a.messageId) - Number(b.messageId));
}
/** Channel labels that hold archived (or file-imported) Telegram history. */
export async function archivedChannelLabels(db: Db): Promise<string[]> {
  const r = await db.execute(sql`select distinct channel_label from historical_source_records where channel_label like 'telegram:%' order by 1 limit 200`);
  return (((r as unknown as { rows?: Array<Record<string, unknown>> }).rows ?? [])).map((x) => x["channel_label"] as string);
}
