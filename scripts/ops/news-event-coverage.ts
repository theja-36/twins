/**
 * NW-11 coverage report. Runs the CURRENT event keyword classifier (event-keywords-v2-india) and the v1 classifier over stored news evidence (headline + excerpt)
 * in memory and prints how many items each would type, plus the India vocabulary tags, next to how many stored news_events are typed today. READ-ONLY: the
 * read runs in a `READ ONLY` transaction; no event is re-typed (re-typing stored events is a separate, owner-approved step). Prints COUNTS only, never text.
 *
 *   news-event-coverage [--limit <n>] [--json]      (DATABASE_URL must be set; default limit 5000, max 50000; newest first)
 *
 * Exit codes: 0 ok, 1 failure, 2 usage.
 */
import { pathToFileURL } from "node:url";
import { sql } from "drizzle-orm";
import { eventKeywordCoverage, type EventKeywordCoverage } from "../../packages/entities/src/eventClassification";
import { createBoundedDb, type Db } from "../../packages/database/src/index";
import { enforceLiveTradingGuard } from "../../packages/config/src/liveGuard";

export interface CliDeps { env: Record<string, string | undefined>; out: (l: string) => void; err: (l: string) => void; openDb?: (url: string) => { db: Db; close: () => Promise<void> } }
const USAGE = "usage: news-event-coverage [--limit <n>] [--json]";

export interface StoredCoverage { coverage: EventKeywordCoverage; storedEvents: number; storedEventsTyped: number }

export async function loadCoverage(db: Db, limit: number): Promise<StoredCoverage> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SET TRANSACTION READ ONLY`);
    const ev = await tx.execute(sql`SELECT headline, body_excerpt FROM news_evidence ORDER BY received_at DESC, id LIMIT ${limit}`);
    const texts = (ev.rows as Array<{ headline: string; body_excerpt: string | null }>).map((r) => `${r.headline} ${r.body_excerpt ?? ""}`);
    const st = await tx.execute(sql`SELECT count(*)::int AS n, count(event_type)::int AS typed FROM news_events`);
    const s = (st.rows[0] ?? { n: 0, typed: 0 }) as { n: number; typed: number };
    return { coverage: eventKeywordCoverage(texts), storedEvents: Number(s.n), storedEventsTyped: Number(s.typed) };
  });
}

export async function runCli(args: string[], deps: CliDeps): Promise<number> {
  let limit = 5000, json = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--limit" && args[i + 1] !== undefined) limit = Number(args[++i]);
    else if (args[i] === "--json") json = true;
    else { deps.err(USAGE); return 2; }
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 50000) { deps.err(USAGE); return 2; }
  const url = deps.env["DATABASE_URL"];
  if (!url) { deps.err("DATABASE_URL is not set"); return 1; }
  let handle: { db: Db; close: () => Promise<void> };
  try { handle = deps.openDb ? deps.openDb(url) : createBoundedDb(url, { max: 1, idleTimeoutMillis: 5000 }); } catch (e) { deps.err(`failed: ${e instanceof Error ? e.message.slice(0, 120) : "database configuration"}`); return 1; }
  try {
    const r = await loadCoverage(handle.db, limit), c = r.coverage;
    if (json) deps.out(JSON.stringify(r));
    else {
      deps.out(`${c.version} (read-only; nothing was re-typed)`);
      deps.out(`evidence items ${c.total}: typed by v1 ${c.typedV1} (${c.typedShareV1 ?? "-"}), by the current rules ${c.typed} (${c.typedShare ?? "-"}), typed or tagged ${c.typedOrTagged} (${c.typedOrTaggedShare ?? "-"})`);
      deps.out(`by type: ${JSON.stringify(c.byType)}`);
      deps.out(`by India tag: ${JSON.stringify(c.byTag)}`);
      deps.out(`stored news_events: ${r.storedEvents}, typed ${r.storedEventsTyped} (typed when created, under the rules then deployed)`);
    }
    return 0;
  } catch (e) { deps.err(`failed: ${e instanceof Error ? e.name : "Error"}`); return 1; }
  finally { await handle.close().catch(() => undefined); }
}

const invokedDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  enforceLiveTradingGuard("news-event-coverage");
  runCli(process.argv.slice(2), { env: process.env, out: (l) => console.log(l), err: (l) => console.error(l) }).then((c) => process.exit(c), () => process.exit(1));
}
