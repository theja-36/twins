import { eq } from "drizzle-orm";
import { schema } from "@twins/database";
import type { Db } from "./db";
import { clusterNewsIntoEvent } from "./events";
import { resolveNewsEntityMentions } from "./newsMentions";

/**
 * Phase 3 (Part D): annotate ONE new evidence row with the existing Phase 7 machinery: the entities its headline / excerpt names (exact alias match; an ambiguous phrase is not linked), then
 * its event (an existing event when a company / macro entity it names is shared inside the time window, else a new event with the deterministic event type). The evidence row itself is never
 * changed except for its `news_event_id` link (migration 0082 enforces that in the database); the annotation is idempotent (the registry's unique keys), so a backfill or a retry cannot duplicate
 * anything. It is ATOMIC (Phase 3.1): mentions, the event, its AFFECTS links and the evidence's event link are written in ONE transaction (a savepoint when the caller is already in one), so a failure
 * leaves nothing behind: no mention without its event, no orphan event.
 *
 * Callers treat this as BEST EFFORT: it runs after the evidence is stored, and a failure here never removes, delays or rejects evidence. Both callers record a failure (the worker's log and run
 * stats; the API's collection-run errors as ANNOTATION_FAILED); the backfill command retries it.
 */
export interface Annotation { evidenceId: string; mentions: number; ambiguous: number; eventId: string | null; eventType: string | null; eventCreated: boolean; clusterAmbiguous: boolean }
export async function annotateNewsEvidence(db: Db, evidenceId: string): Promise<Annotation> {
  return db.transaction(async (txn) => {
    const tx = txn as unknown as Db;
    const m = await resolveNewsEntityMentions(tx, evidenceId);
    const c = await clusterNewsIntoEvent(tx, evidenceId);
    let eventType: string | null = null;
    if (c.eventId) { const [e] = await tx.select({ t: schema.newsEvents.eventType }).from(schema.newsEvents).where(eq(schema.newsEvents.id, c.eventId)); eventType = e?.t ?? null; }
    return { evidenceId, mentions: m.resolved.length, ambiguous: m.ambiguous.length, eventId: c.eventId || null, eventType, eventCreated: c.created, clusterAmbiguous: c.ambiguous };
  });
}

/**
 * Annotates up to `limit` evidence rows that were never annotated (oldest first): no event link AND no mention. For the backfill command; idempotent. Because annotation is atomic, such a row was
 * never annotated or its annotation failed (and left nothing). A row whose clustering was AMBIGUOUS (its mentions are stored, two existing events matched, so it was deliberately left unclustered) is
 * NOT retried on every run: only with `includeAmbiguous` (e.g. after the owner reviewed the events).
 */
export async function annotatePending(db: Db, o: { limit?: number; since?: Date; includeAmbiguous?: boolean } = {}): Promise<{ annotated: number; failed: number; mentions: number; ambiguous: number }> {
  const { and, gte, isNull, asc, sql } = await import("drizzle-orm");
  const neverAnnotated = sql`not exists (select 1 from entity_relationships r where r.subject_type = 'news_evidence' and r.subject_id = ${schema.newsEvidence.id} and r.relationship_type = 'MENTIONS')`;
  const rows = await db.select({ id: schema.newsEvidence.id }).from(schema.newsEvidence)
    .where(and(isNull(schema.newsEvidence.newsEventId), o.includeAmbiguous ? undefined : neverAnnotated, o.since ? gte(schema.newsEvidence.receivedAt, o.since) : undefined))
    .orderBy(asc(schema.newsEvidence.receivedAt)).limit(Math.min(Math.max(o.limit ?? 500, 1), 5000));
  let annotated = 0, failed = 0, mentions = 0, ambiguous = 0;
  for (const r of rows) { try { const a = await annotateNewsEvidence(db, r.id); annotated++; mentions += a.mentions; if (a.clusterAmbiguous) ambiguous++; } catch { failed++; } }
  return { annotated, failed, mentions, ambiguous };
}
