import pg from "pg";
import { enforceLiveTradingGuard, loadConfig } from "@twins/config";
import { createDb } from "./client";
import { migrateWithRetry } from "./migrateRetry";
import { checkMigrationPlan, checkMigrationResult, readApplied, readMigrationsFolder } from "./migrateGuard";

/** Phase C (BE finding 5): a refusal of the plan or of the result. Exit 1 like any failed migration, with a clear message and nothing applied (plan) or nothing hidden (result). */
class MigrationGuardError extends Error { readonly code = "migration_guard_refused"; }

async function main(): Promise<void> {
  enforceLiveTradingGuard("migrate");
  const config = loadConfig();
  const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 2 });
  pool.on("error", () => undefined);
  const db = createDb(pool);
  const migrationsFolder = new URL("../drizzle", import.meta.url).pathname;
  const folder = readMigrationsFolder(migrationsFolder);
  // BEFORE: refuse a journal that drizzle would apply out of order or SKIP silently (see migrateGuard.ts). Nothing is applied when this refuses.
  const plan = checkMigrationPlan({ ...folder, applied: await readApplied(pool) });
  for (const w of plan.warnings) console.warn(`[database] WARNING: ${w}`);
  if (!plan.ok) {
    for (const p of plan.problems) console.error(`[database] REFUSED: ${p}`);
    throw new MigrationGuardError(`the migration plan is unsafe (${plan.problems.length} problem(s)); nothing was applied`);
  }
  console.log(`[database] ${plan.pending.length} pending migration(s)${plan.pending.length ? `: ${plan.pending.join(", ")}` : ""}`);
  // one transaction for every pending migration; a deadlock with a concurrent session (autovacuum's ANALYZE) rolls it ALL back and is retried (see migrateRetry.ts)
  await migrateWithRetry(db, { migrationsFolder }, {
    onRetry: (attempt, code) => console.warn(`[database] migration rolled back by a deadlock with a concurrent session (${code}); nothing was applied; retrying (attempt ${attempt + 1} of 3)`),
  });
  // AFTER: exactly one recorded row per journal entry, the newest being the last journal file (AR-12; the same check CI's verify-migrations.mjs makes).
  const result = checkMigrationResult(folder.journal, await readApplied(pool), folder.hashOf);
  if (!result.ok) {
    for (const p of result.problems) console.error(`[database] REFUSED: ${p}`);
    throw new MigrationGuardError("the migrations recorded after the run do not match the journal");
  }
  await pool.end().catch(() => undefined);
  console.log(`[database] migrations applied (${folder.journal.length} of ${folder.journal.length} recorded)`);
  process.exit(0);
}

main().catch(async (err) => {
  if (err instanceof MigrationGuardError) console.error(`[database] migration refused: ${err.message}`);
  else console.error("[database] migration failed", err);
  // CRITICAL alert (best effort, never blocks the exit): only a fixed event and an error CODE leave the process.
  try {
    const { alerterFromEnv } = await import("@twins/alerting");
    const alerter = alerterFromEnv(process.env, "migrate");
    const code = typeof (err as { code?: unknown } | null)?.code === "string" ? String((err as { code: string }).code) : "migration_failed";
    alerter.alert({ event: "migration.failed", severity: "CRITICAL", code, summary: "A database migration failed.", dedupeKey: "migration" });
    await alerter.flush();
  } catch { /* alerting must never mask the migration failure */ }
  process.exit(1);
});
