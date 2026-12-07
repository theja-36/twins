import { sql } from "drizzle-orm";
import type { AiTask } from "./tasks.js";

/**
 * Telegram AI compliance gate (owner directive, 3 Dec 2026; docs/twins/TELEGRAM_RECOVERY_AUDIT_2026-12-03.md, decision T1).
 *
 * Telegram's Terms of Service for Content Licensing and AI Scraping (made binding for API use by the Telegram API Terms, section 1.5) prohibit the use of data
 * obtained from Telegram for the "development, enhancement, benchmarking or deployment" of AI and machine-learning models. Whether inference counts as
 * "deployment" is not settled, so until the owner records a compliant basis NO Telegram-sourced content reaches any AI model:
 *   - tasks whose input is Telegram content by nature (TELEGRAM_EXTRACTION, SIGNAL_CLASSIFICATION: every TWINS signal comes from Telegram) are refused, and
 *     their routes cannot be enabled;
 *   - any run whose evidence includes news evidence from a Telegram channel (news source `telegram:<chatId>`) is refused.
 * A refused run is recorded as BLOCKED with TELEGRAM_AI_PROHIBITED before the route, the budget or any model is consulted: nothing is sent.
 * Deterministic processing (the regex signal parser, rule-based annotation) and human review are NOT affected.
 * Lifting this gate is a code change, made only on the owner's explicit, recorded decision.
 */
export const TELEGRAM_AI_BLOCK = "TELEGRAM_AI_PROHIBITED";
export const TELEGRAM_AI_REASON = "telegram_ai_prohibited";
export const TELEGRAM_AI_MESSAGE = "Telegram-sourced content may not be sent to AI models (Telegram's AI terms; owner decision pending)";
export const TELEGRAM_SOURCED_TASKS: ReadonlySet<AiTask> = new Set<AiTask>(["TELEGRAM_EXTRACTION", "SIGNAL_CLASSIFICATION"]);

export const isTelegramSourcedTask = (task: unknown): boolean => typeof task === "string" && TELEGRAM_SOURCED_TASKS.has(task as AiTask);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const rowsOf = (r: unknown): unknown[] => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? []));

/** True when any `news_evidence` reference comes from a Telegram channel. Fails CLOSED: an unreadable check counts as Telegram content. */
export async function hasTelegramEvidence(db: { execute(q: ReturnType<typeof sql>): Promise<unknown> }, refs: ReadonlyArray<{ kind: string; id: string }>): Promise<boolean> {
  const ids = refs.filter((r) => r.kind === "news_evidence").map((r) => r.id);
  if (ids.length === 0) return false;
  if (!ids.every((id) => UUID.test(id))) return true;
  try {
    const res = await db.execute(sql`select 1 from news_evidence e join news_sources s on s.id = e.news_source_id where e.id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)}) and s.name like 'telegram:%' limit 1`);
    return rowsOf(res).length > 0;
  } catch {
    return true;
  }
}
