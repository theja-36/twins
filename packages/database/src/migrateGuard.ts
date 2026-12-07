import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Phase C (BE finding 5 / AR-12): make a SILENT migration skip impossible.
 *
 * drizzle's migrator applies a journal entry only when its `when` (folderMillis) is GREATER than the `created_at` of the newest applied row in drizzle.__drizzle_migrations.
 * A new entry whose `when` is not greater (a hand-edited journal, a clock skew, a branch merged out of order) is skipped WITHOUT an error, and `migrate` reports success.
 * Before migrating, `checkMigrationPlan` refuses (the caller exits non-zero) when:
 *   - the journal's `when` values are not strictly increasing, or its `idx` values are not 0..n-1;
 *   - a journal entry has no .sql file, or a .sql file in the folder has no journal entry (journal and files disagree);
 *   - more migrations are recorded as applied than the journal holds (the database is AHEAD of this code);
 *   - a pending entry's `when` is not greater than the newest applied `created_at` (drizzle would skip it).
 * A recorded hash that differs from the file's SHA-256 (an applied migration edited afterwards) is reported as a WARNING only: the deployed history has to be read by a person, and
 * refusing would block every later deploy (the launcher's `pending-migrations` shows the same comparison).
 * After migrating, `checkMigrationResult` refuses unless exactly `journal.length` rows are recorded and the newest recorded hash is the last journal file's.
 */
export interface JournalEntry { idx: number; when: number; tag: string }
export interface AppliedRow { hash: string; createdAt: number }
export interface MigrationPlan { journal: JournalEntry[]; files: string[]; applied: AppliedRow[]; hashOf: (tag: string) => string }
export interface PlanVerdict { ok: boolean; problems: string[]; warnings: string[]; pending: string[] }

export function checkMigrationPlan(p: MigrationPlan): PlanVerdict {
  const problems: string[] = [], warnings: string[] = [];
  p.journal.forEach((e, i) => {
    if (e.idx !== i) problems.push(`journal entry ${e.tag}: idx ${e.idx}, expected ${i}`);
    if (!Number.isSafeInteger(e.when) || e.when <= 0) problems.push(`journal entry ${e.tag}: 'when' is not a positive integer`);
    const prev = p.journal[i - 1];
    if (prev && !(e.when > prev.when)) problems.push(`journal entry ${e.tag}: 'when' ${e.when} is not greater than the previous entry's (${prev.tag}, ${prev.when}); drizzle would apply the journal out of order or skip it`);
  });
  const fileSet = new Set(p.files), tagSet = new Set(p.journal.map((e) => e.tag));
  for (const e of p.journal) if (!fileSet.has(`${e.tag}.sql`)) problems.push(`journal entry ${e.tag} has no file ${e.tag}.sql`);
  for (const f of p.files) if (!tagSet.has(f.replace(/\.sql$/, ""))) problems.push(`file ${f} has no journal entry (journal and files disagree)`);
  if (p.applied.length > p.journal.length) problems.push(`the database records ${p.applied.length} applied migrations but this code's journal holds ${p.journal.length}: the database is ahead of the code`);
  const newest = p.applied.reduce<number | null>((m, r) => (m === null || r.createdAt > m ? r.createdAt : m), null);
  const pending = p.journal.slice(Math.min(p.applied.length, p.journal.length));
  if (newest !== null) for (const e of pending) if (!(e.when > newest)) problems.push(`pending journal entry ${e.tag}: 'when' ${e.when} is not greater than the newest applied migration's created_at (${newest}); drizzle would SKIP it silently`);
  if (problems.length === 0) p.applied.forEach((r, i) => {
    const e = p.journal[i];
    if (e && fileSet.has(`${e.tag}.sql`) && r.hash !== p.hashOf(e.tag)) warnings.push(`applied migration ${e.tag}: the recorded hash differs from the file (the file was edited after it was applied)`);
  });
  return { ok: problems.length === 0, problems, warnings, pending: pending.map((e) => e.tag) };
}

export function checkMigrationResult(journal: JournalEntry[], applied: AppliedRow[], hashOf: (tag: string) => string): { ok: boolean; problems: string[] } {
  const problems: string[] = [];
  if (applied.length !== journal.length) problems.push(`after migrating, ${applied.length} migrations are recorded but the journal holds ${journal.length}: a migration was skipped`);
  const last = journal[journal.length - 1], newestRow = [...applied].sort((a, b) => a.createdAt - b.createdAt).pop();
  if (last && newestRow && newestRow.hash !== hashOf(last.tag)) problems.push(`after migrating, the newest recorded migration is not ${last.tag}`);
  return { ok: problems.length === 0, problems };
}

/** Reads the journal and the .sql file names of a drizzle migrations folder. */
export function readMigrationsFolder(folder: string): { journal: JournalEntry[]; files: string[]; hashOf: (tag: string) => string } {
  const raw = JSON.parse(readFileSync(join(folder, "meta", "_journal.json"), "utf8")) as { entries?: Array<{ idx?: unknown; when?: unknown; tag?: unknown }> };
  const journal = (raw.entries ?? []).map((e) => ({ idx: Number(e.idx), when: Number(e.when), tag: String(e.tag) }));
  const files = existsSync(folder) ? readdirSync(folder).filter((f) => f.endsWith(".sql")).sort() : [];
  return { journal, files, hashOf: (tag) => createHash("sha256").update(readFileSync(join(folder, `${tag}.sql`))).digest("hex") };
}

interface Q { query: (text: string) => Promise<{ rows: Array<Record<string, unknown>> }> }
/** The applied rows, oldest first; an empty list when drizzle's table does not exist yet (a fresh database). */
export async function readApplied(db: Q): Promise<AppliedRow[]> {
  const exists = await db.query("select to_regclass('drizzle.__drizzle_migrations') is not null as x");
  if (exists.rows[0]?.["x"] !== true) return [];
  const r = await db.query("select hash, created_at from drizzle.__drizzle_migrations order by id");
  return r.rows.map((x) => ({ hash: String(x["hash"]), createdAt: Number(x["created_at"]) }));
}

/** The migration head of THIS code (count and last file hash), read once from the package's own drizzle folder; used by the API's readiness check. */
export function migrationHead(folder: string = new URL("../drizzle", import.meta.url).pathname): { count: number; lastHash: string | null } {
  const f = readMigrationsFolder(folder), last = f.journal[f.journal.length - 1];
  return { count: f.journal.length, lastHash: last ? f.hashOf(last.tag) : null };
}
