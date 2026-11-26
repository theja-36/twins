/**
 * Phase 3.1 (migration 0082): the triggers that make the news evidence ledger and the entity registry immutable. Each must exist and fire ALWAYS (also under session_replication_role =
 * replica). These tables are deliberately outside 0081's governed baseline (widening it would itself raise a security alert on every deployment), so this list is what the worker's security
 * monitor and verify-db check instead. Plain data and SQL text: no database client is imported here.
 */
export const EVIDENCE_GUARD_TRIGGERS: readonly string[] = [
  "news_evidence.news_evidence_no_update_delete", "news_evidence.news_evidence_no_truncate",
  "entities.entities_no_update_delete", "entities.entities_no_truncate",
  "entity_aliases.entity_aliases_no_update_delete", "entity_aliases.entity_aliases_no_truncate",
  "entity_relationships.entity_relationships_no_update_delete", "entity_relationships.entity_relationships_no_truncate",
];
/** One row per expected guard: `guard` (table.trigger) and `ok` (exists and enabled ALWAYS), `detail` ("missing" | "enabled=<O|R|D>" | "ALWAYS"). Read-only; any role may run it. */
export const EVIDENCE_GUARDS_SQL = `select g.guard, coalesce(t.tgenabled::text = 'A', false) as ok, case when t.oid is null then 'missing' when t.tgenabled::text = 'A' then 'ALWAYS' else 'enabled=' || t.tgenabled::text end as detail
  from unnest(array[${EVIDENCE_GUARD_TRIGGERS.map((g) => `'${g}'`).join(", ")}]::text[]) g(guard)
  left join pg_class c on c.relnamespace = 'public'::regnamespace and c.relname = split_part(g.guard, '.', 1)
  left join pg_trigger t on t.tgrelid = c.oid and t.tgname = split_part(g.guard, '.', 2) and not t.tgisinternal
  order by g.guard`;
