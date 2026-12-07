import { sql } from "drizzle-orm";
import type { Db } from "../client";
import { withUser } from "../withUser";

/** Persistence for the Integration Expert framework (Stage 10.7, migration 0055). Diagnoses are owner-only and immutable once finished; settings change only for an ADMIN (database guard). */
type X = Pick<Db, "execute">;
const x = (tx: unknown): X => tx as X;
const rowsOf = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Array<Record<string, unknown>>;
const iso = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(v as string).toISOString());

export interface ExpertSettingRow { agentId: string; enabled: boolean; note: string | null; updatedAt: string; updatedBy: string | null }
export async function listExpertSettings(db: Pick<Db, "transaction">, userId: string): Promise<ExpertSettingRow[]> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select * from expert_agent_settings order by agent_id`)).map((r) => ({ agentId: r["agent_id"] as string, enabled: r["enabled"] === true, note: (r["note"] as string | null) ?? null, updatedAt: iso(r["updated_at"]) as string, updatedBy: r["updated_by"] ? String(r["updated_by"]).slice(0, 8) : null })));
}
export async function setExpertSetting(db: Pick<Db, "transaction">, adminId: string, agentId: string, enabled: boolean, note: string | null): Promise<void> {
  await withUser(db, adminId, async (tx) => { await x(tx).execute(sql`insert into expert_agent_settings (agent_id, enabled, note) values (${agentId}, ${enabled}, ${note}) on conflict (agent_id) do update set enabled = excluded.enabled, note = excluded.note`); });
}
export interface DiagnosisRow { id: string; agentId: string; agentVersion: string; connectionId: string | null; question: string; status: "RUNNING" | "COMPLETED" | "BLOCKED" | "FAILED" | "OUTPUT_REJECTED"; toolCalls: Array<Record<string, unknown>>; evidence: Array<Record<string, unknown>>; aiRunId: string | null; diagnosis: Record<string, unknown> | null; label: "AI_DERIVED"; errorCode: string | null; createdAt: string; completedAt: string | null }
const map = (r: Record<string, unknown>): DiagnosisRow => ({ id: r["id"] as string, agentId: r["agent_id"] as string, agentVersion: r["agent_version"] as string, connectionId: (r["connection_id"] as string | null) ?? null, question: r["question"] as string, status: r["status"] as DiagnosisRow["status"], toolCalls: (r["tool_calls"] ?? []) as Array<Record<string, unknown>>, evidence: (r["evidence"] ?? []) as Array<Record<string, unknown>>, aiRunId: (r["ai_run_id"] as string | null) ?? null, diagnosis: (r["diagnosis"] ?? null) as Record<string, unknown> | null, label: "AI_DERIVED", errorCode: (r["error_code"] as string | null) ?? null, createdAt: iso(r["created_at"]) as string, completedAt: iso(r["completed_at"]) });
export async function startDiagnosis(db: Pick<Db, "transaction">, userId: string, o: { agentId: string; agentVersion: string; idempotencyKey: string; connectionId: string | null; question: string }): Promise<{ row: DiagnosisRow; created: boolean }> {
  return withUser(db, userId, async (tx) => {
    const ins = rowsOf(await x(tx).execute(sql`insert into expert_diagnoses (id, user_id, agent_id, agent_version, idempotency_key, connection_id, question) values (gen_random_uuid(), ${userId}::uuid, ${o.agentId}, ${o.agentVersion}, ${o.idempotencyKey}, ${o.connectionId}::uuid, ${o.question}) on conflict (user_id, idempotency_key) do nothing returning *`));
    if (ins[0]) return { row: map(ins[0]), created: true };
    return { row: map(rowsOf(await x(tx).execute(sql`select * from expert_diagnoses where user_id = ${userId}::uuid and idempotency_key = ${o.idempotencyKey}`))[0] as Record<string, unknown>), created: false };
  });
}
export async function finishDiagnosis(db: Pick<Db, "transaction">, userId: string, id: string, o: { status: Exclude<DiagnosisRow["status"], "RUNNING">; toolCalls: unknown[]; evidence: unknown[]; aiRunId: string | null; diagnosis: Record<string, unknown> | null; errorCode: string | null }): Promise<DiagnosisRow | null> {
  return withUser(db, userId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`update expert_diagnoses set status = ${o.status}, tool_calls = ${JSON.stringify(o.toolCalls)}::jsonb, evidence = ${JSON.stringify(o.evidence)}::jsonb, ai_run_id = ${o.aiRunId}::uuid, diagnosis = ${o.diagnosis === null ? null : JSON.stringify(o.diagnosis)}::jsonb, error_code = ${o.errorCode}, completed_at = now() where id = ${id}::uuid and user_id = ${userId}::uuid and status = 'RUNNING' returning *`)); return r[0] ? map(r[0]) : null; });
}
export async function listDiagnoses(db: Pick<Db, "transaction">, userId: string, limit = 30): Promise<DiagnosisRow[]> { return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select * from expert_diagnoses where user_id = ${userId}::uuid order by created_at desc, id limit ${limit}`)).map(map)); }
export async function expertUsage(db: Pick<Db, "transaction">, userId: string): Promise<Array<{ agentId: string; status: string; diagnoses: number; toolCalls: number }>> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select * from twins_expert_usage()`)).map((r) => ({ agentId: r["agent_id"] as string, status: r["status"] as string, diagnoses: Number(r["diagnoses"]), toolCalls: Number(r["tool_calls"]) })));
}
/** Event types and times only (no metadata) for ONE entity the caller has already shown to be their own. */
export async function auditSummaryForEntity(db: Pick<Db, "execute">, entityId: string, limit = 20): Promise<Array<{ at: string; eventType: string }>> {
  return rowsOf(await db.execute(sql`select event_type, created_at from audit_events where entity_id = ${entityId}::uuid order by created_at desc limit ${limit}`)).map((r) => ({ at: iso(r["created_at"]) as string, eventType: String(r["event_type"]).slice(0, 60) }));
}
