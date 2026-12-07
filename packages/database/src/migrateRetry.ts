import { migrate } from "drizzle-orm/node-postgres/migrator";
import type { Db } from "./client";

/**
 * The migration runner's answer to a DEADLOCK (27 Nov 2026). drizzle applies every pending migration in ONE transaction.
 *
 * On PostgreSQL 16 an ANALYZE of a table (autovacuum's, or anyone's) deadlocks against that transaction when two things happen in order:
 *   1. the transaction first rewrites the table's catalog row WITHOUT a conflicting table lock (a GRANT or REVOKE on it);
 *   2. it later asks for an exclusive lock on the table (an ALTER TABLE).
 * ANALYZE holds its own lock while it waits for the transaction; the transaction then waits for ANALYZE. Reproduced deterministically with a GRANT, an ANALYZE and an
 * ALTER TABLE ... ENABLE ROW LEVEL SECURITY. In the suite, autovacuum aborted an upgrade from 0057 to the head at 0087's ALTER TABLE on audit_events.
 *
 * PostgreSQL aborts one side (SQLSTATE 40P01). When that side is the migration, its WHOLE transaction rolls back, so no migration is half-applied and running it again is safe.
 * That is PostgreSQL's documented remedy for a deadlock victim. Only a deadlock is retried, at most `attempts` times in all; every retry is reported through `onRetry`.
 * Any other error, and a deadlock on the last attempt, is thrown unchanged.
 */
export const MIGRATION_RETRY_CODES: ReadonlySet<string> = new Set(["40P01"]);
type MigrateConfig = Parameters<typeof migrate>[1];
const codeOf = (e: unknown): string | null => {
  const o = e as { code?: unknown; cause?: { code?: unknown } } | null;
  const c = o?.code ?? o?.cause?.code;
  return typeof c === "string" ? c : null;
};

export async function migrateWithRetry(db: Db, config: MigrateConfig, o: { attempts?: number; delayMs?: (attempt: number) => number; onRetry?: (attempt: number, code: string) => void; migrateFn?: (db: Db, config: MigrateConfig) => Promise<void> } = {}): Promise<{ attempts: number }> {
  const max = Math.min(Math.max(o.attempts ?? 3, 1), 5), run = o.migrateFn ?? ((d: Db, c: MigrateConfig) => migrate(d, c)), wait = o.delayMs ?? ((n: number) => 500 * n);
  for (let attempt = 1; ; attempt++) {
    try { await run(db, config); return { attempts: attempt }; } catch (e) {
      const code = codeOf(e);
      if (code === null || !MIGRATION_RETRY_CODES.has(code) || attempt >= max) throw e;
      o.onRetry?.(attempt, code);
      await new Promise((r) => setTimeout(r, wait(attempt)));
    }
  }
}
