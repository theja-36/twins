import { sql } from "drizzle-orm";
import type { Db } from "@twins/database";

/**
 * R2 closure D-R2-1: the audit trail of every STATE-CHANGING operation on the legacy operator book through a platform credential (the shared service key, the admin key). Written to the append-only,
 * hash-chained audit_events table IN THE SAME TRANSACTION as the operation, so an operation without its audit row cannot exist. The row carries fixed codes, identifiers and the outcome only - never a key,
 * token, card text, reason text or snapshot. `credential` names WHICH credential class authorised it (the key value itself is never known here).
 */
export type PlatformCredential = "service_key" | "admin_key";
export interface PlatformAuditEvent {
  type: "legacy.approval_card_requested" | "legacy.risk_approval_requested" | "legacy.paper_switch_requested";
  entityType: "risk_decision" | "paper_switch";
  entityId: string | null;
  credential: PlatformCredential;
  detail: Record<string, string | number | boolean | null>;
}
const CODE = /^[A-Za-z0-9_.:-]{0,80}$/;
export async function recordPlatformAudit(db: Pick<Db, "execute">, e: PlatformAuditEvent): Promise<void> {
  const detail: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(e.detail)) detail[k] = typeof v === "string" ? (CODE.test(v) ? v : "redacted") : v; // codes only: free text never reaches the audit row
  await db.execute(sql`insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata)
    values (gen_random_uuid(), ${e.type}, ${e.entityType}, ${e.entityId}::uuid, 'system'::actor_type, ${`platform:${e.credential}`}, ${JSON.stringify(detail)}::jsonb)`);
}
