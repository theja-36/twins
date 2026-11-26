import { sql } from "drizzle-orm";
import { EVIDENCE_GUARDS_SQL, raiseAlert, type Db as DatabaseDb } from "@twins/database";
import type { StructuredLogger } from "@twins/shared";

/**
 * Phase 2.1 (migration 0081): the worker's security monitor. Every interval it
 *  1. runs the database's own integrity check (twins_security_integrity(): governed triggers ALWAYS and as reviewed, RLS flags, governed functions and policies, the event triggers) and keeps the
 *     CRITICAL operations alert `security.integrity_failed` open while anything fails (resolved when everything matches the reviewed baseline again);
 *  2. copies every NEW `security.*` audit row (id, type, chain index, chained hash) into the worker's own log, and the audit trail's head (chain index and hash) at start and hourly. That copy lives
 *     OUTSIDE the database: a database superuser who rewrites the trail and its hashes consistently cannot also rewrite this log, so the anchor shows it;
 *  3. resolves the WARNING alert `security.privileged_change` (opened by the database's event triggers) once no privileged change has been recorded for 24 hours.
 * Phase 3.1 (migration 0082): the same CRITICAL alert also covers the evidence-ledger and entity-registry guards (each must exist and fire ALWAYS), which are outside 0081's baseline.
 * What it cannot do: stop a superuser, or notice anything while the worker is stopped (the database's own records and the integrity check remain; verify-db runs the same check).
 */
type Db = Pick<DatabaseDb, "execute">;
const rowsOf = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? r : ((r as { rows?: unknown[] })?.rows ?? [])) as Array<Record<string, unknown>>;
const HOUR = 3_600_000, DAY = 24 * HOUR;

export interface SecurityTick { ok: boolean; failures: Array<{ check: string; detail: string }>; newEvents: number; head: { chainIndex: number; eventHash: string } | null }

export function createSecurityMonitor(d: { db: Db; logger: StructuredLogger; now?: () => Date }) {
  const now = d.now ?? (() => new Date());
  let lastSeen: number | null = null, lastOk: boolean | null = null, lastAnchor = 0;
  return async function tick(): Promise<SecurityTick> {
    const checks = [...rowsOf(await d.db.execute(sql`select check_name, ok, detail from twins_security_integrity()`)),
      ...rowsOf(await d.db.execute(sql.raw(EVIDENCE_GUARDS_SQL))).map((g) => ({ check_name: `evidence_guard:${String(g["guard"])}`, ok: g["ok"], detail: g["detail"] }))];
    const failures = checks.filter((c) => c["ok"] !== true).map((c) => ({ check: String(c["check_name"]).slice(0, 200), detail: String(c["detail"] ?? "").slice(0, 250) }));
    const ok = checks.length > 0 && failures.length === 0;
    const headRow = rowsOf(await d.db.execute(sql`select chain_index, event_hash from audit_events order by chain_index desc limit 1`))[0];
    const head = headRow ? { chainIndex: Number(headRow["chain_index"]), eventHash: String(headRow["event_hash"]) } : null;

    // 2. the external copy: new security rows since the last tick (on the first tick only the newest one, so a restart does not replay history)
    const events = rowsOf(await d.db.execute(lastSeen === null
      ? sql`select id, event_type, chain_index, event_hash from audit_events where event_type like 'security.%' order by chain_index desc limit 1`
      : sql`select id, event_type, chain_index, event_hash from audit_events where event_type like 'security.%' and chain_index > ${lastSeen} order by chain_index limit 100`));
    for (const e of events) d.logger.warn("security.event_recorded", { id: String(e["id"]), type: String(e["event_type"]).slice(0, 60), chainIndex: Number(e["chain_index"]), eventHash: String(e["event_hash"]) });
    if (lastSeen === null) lastSeen = head?.chainIndex ?? 0; else if (events.length) lastSeen = Math.max(...events.map((e) => Number(e["chain_index"])));
    const t = now().getTime();
    if (head && t - lastAnchor >= HOUR) { d.logger.info("security.audit_anchor", { chainIndex: head.chainIndex, eventHash: head.eventHash }); lastAnchor = t; }

    // 1. integrity: the alert stays open while anything fails; a change of state is logged (outside the database too)
    if (!ok) {
      await raiseAlert(d.db, { ruleId: "security.integrity_failed", subject: "database", severity: "CRITICAL", summary: "A database protection no longer matches the reviewed baseline.",
        details: { failures: failures.length, first: `${failures[0]?.check ?? "no integrity result"}: ${failures[0]?.detail ?? ""}`.slice(0, 250) }, cooldownMs: 15 * 60_000, deliveryWanted: true, senderConfigured: false });
      if (lastOk !== false) d.logger.warn("security.integrity_failed", { failures: failures.length, checks: failures.slice(0, 10).map((f) => `${f.check} (${f.detail})`).join("; ").slice(0, 1500) });
    } else {
      await d.db.execute(sql`update ops_alerts set state = 'RESOLVED', resolved_at = now() where rule_id = 'security.integrity_failed' and state = 'OPEN'`);
      if (lastOk === false) d.logger.info("security.integrity_restored", { checks: checks.length });
    }
    lastOk = ok;

    // 3. a privileged change stays flagged for a day after the last one
    const last = rowsOf(await d.db.execute(sql`select max(created_at) as at from audit_events where event_type = 'security.privileged_change'`))[0]?.["at"];
    if (!last || t - new Date(last as string).getTime() > DAY) await d.db.execute(sql`update ops_alerts set state = 'RESOLVED', resolved_at = now() where rule_id = 'security.privileged_change' and state = 'OPEN'`);
    return { ok, failures, newEvents: events.length, head };
  };
}
