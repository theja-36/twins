import { sql } from "drizzle-orm";
import { telegramNewsSourceName } from "@twins/database";
import type { Db } from "./db";
import { ingestNewsItems } from "./news";

/**
 * ADR-030: a message from a Telegram NEWS channel becomes news EVIDENCE (the same ledger as feeds and websites), never a signal. One evidence row per message VERSION:
 *  - the original publication time is Telegram's own message date (UTC, exact); an edit keeps that publication time and records when it was edited;
 *  - the reference is the message's own Telegram link (t.me/<username>/<id>, or t.me/c/<internal id>/<id> for a channel without a public name); an edited version carries `?edit=<unix>` so each
 *    version is its own immutable row and the original is never overwritten (`versionOf` names the original version's evidence row when it exists);
 *  - the headline is the message's first non-empty line (at most 280 characters), the excerpt the text after it (at most 2 000): nothing is summarised, rewritten or inferred;
 *  - publisher = the channel (source `telegram:<chat id>`, tier E); the channel name never makes it official: the exporter classes a t.me item UNVERIFIED, and two Telegram channels never
 *    corroborate each other (same host);
 *  - forward origin and media METADATA are kept in the raw payload (no file is downloaded).
 * Returns the evidence id so the caller can annotate it (entities, event). A message without text is not evidence (SKIPPED, reason NO_TEXT).
 */
export interface TelegramNewsInput {
  chatId: string; username: string | null; messageId: string; text: string; publishedAt: Date; editedAt: Date | null; telegramMessageId: string;
  forward?: unknown; media?: unknown;
}
export type TelegramNewsOutcome = { outcome: "INSERTED" | "DUPLICATE"; evidenceId: string; sourceUrl: string; versionOf: string | null } | { outcome: "SKIPPED"; reason: "NO_TEXT" | "BAD_IDENTITY" | "REJECTED" };
const CHAT = /^-100([0-9]{9,13})$/, USER = /^[A-Za-z][A-Za-z0-9_]{3,31}$/, MSG = /^[1-9][0-9]{0,15}$/;
export function telegramMessageUrl(chatId: string, username: string | null, messageId: string, editedAt: Date | null): string | null {
  const c = CHAT.exec(chatId); if (!c || !MSG.test(messageId)) return null;
  const base = username && USER.test(username) ? `https://t.me/${username}/${messageId}` : `https://t.me/c/${c[1]}/${messageId}`;
  return editedAt ? `${base}?edit=${Math.floor(editedAt.getTime() / 1000)}` : base;
}
export function splitTelegramText(text: string): { headline: string; excerpt: string | null } {
  const lines = text.replace(/\r\n?/g, "\n").split("\n").map((l) => l.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim());
  const i = lines.findIndex((l) => l.length > 0); if (i < 0) return { headline: "", excerpt: null };
  const headline = (lines[i] as string).slice(0, 280), rest = lines.slice(i + 1).filter(Boolean).join(" ").slice(0, 2000);
  return { headline, excerpt: rest || null };
}
const rowsOf = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Array<Record<string, unknown>>;
export async function recordTelegramNewsEvidence(db: Db, m: TelegramNewsInput): Promise<TelegramNewsOutcome> {
  const { headline, excerpt } = splitTelegramText(m.text);
  if (!headline) return { outcome: "SKIPPED", reason: "NO_TEXT" };
  const url = telegramMessageUrl(m.chatId, m.username, m.messageId, m.editedAt), original = telegramMessageUrl(m.chatId, m.username, m.messageId, null);
  if (!url || !original) return { outcome: "SKIPPED", reason: "BAD_IDENTITY" };
  const source = telegramNewsSourceName(m.chatId);
  const versionOf = m.editedAt ? ((rowsOf(await (db as unknown as Pick<Db, "execute">).execute(sql`select e.id from news_evidence e join news_sources s on s.id = e.news_source_id where s.name = ${source} and e.source_url = ${original} limit 1`))[0]?.["id"] as string | undefined) ?? null) : null;
  const rawPayload = { collector: "telegram-capture", channel: { chatId: m.chatId, username: m.username }, messageId: m.messageId, telegramMessageId: m.telegramMessageId,
    publishedAt: m.publishedAt.toISOString(), editedAt: m.editedAt ? m.editedAt.toISOString() : null, version: m.editedAt ? Math.floor(m.editedAt.getTime() / 1000) : 0, versionOf,
    ...(m.forward !== undefined ? { forward: m.forward } : {}), ...(m.media !== undefined ? { media: m.media } : {}), verification: "UNVERIFIED" };
  const provider = { providerName: source, sourceTier: "E" as const, getHealth: async () => ({ providerName: source, providerType: "news", status: "healthy", checkedAt: new Date() }) as never,
    fetchLatest: async () => [{ sourceName: source, sourceTier: "E" as const, sourceUrl: url, headline, bodyExcerpt: excerpt, sourceTimestamp: m.publishedAt, rawPayload }] };
  const s = await ingestNewsItems(db, provider as never, {} as never);
  if (s.rejectedInvalid > 0) return { outcome: "SKIPPED", reason: "REJECTED" };
  const id = rowsOf(await (db as unknown as Pick<Db, "execute">).execute(sql`select e.id from news_evidence e join news_sources s on s.id = e.news_source_id where s.name = ${source} and e.source_url = ${url} limit 1`))[0]?.["id"] as string | undefined;
  if (!id) return { outcome: "SKIPPED", reason: "REJECTED" };
  return { outcome: s.inserted > 0 ? "INSERTED" : "DUPLICATE", evidenceId: id, sourceUrl: url, versionOf };
}
