/**
 * TG-20 shadow re-parse report. Runs the CURRENT Telegram parser (telegram-regex-v4) over stored `telegram_messages.raw_text` in memory and prints, per
 * channel, what v4 would extract against what is stored (options_claims / signals, under the parser version that wrote them). READ-ONLY: the whole read
 * runs in a `READ ONLY` transaction, so the database itself refuses any write; nothing is inserted into options_claims or signals. Prints COUNTS and codes
 * only, never message text. Contacts no Telegram, provider, broker or model.
 *
 *   parser-reparse-report [--limit <n>] [--json]      (DATABASE_URL must be set; default limit 5000, max 50000; newest messages first)
 *
 * Exit codes: 0 ok, 1 failure, 2 usage.
 */
import { pathToFileURL } from "node:url";
import { sql } from "drizzle-orm";
import { buildReparseReport, renderReparseReport, type ReparseInputMessage, type StoredParse } from "../../packages/signals/src/reparseReport";
import { createBoundedDb, type Db } from "../../packages/database/src/index";
import { enforceLiveTradingGuard } from "../../packages/config/src/liveGuard";

export interface CliDeps { env: Record<string, string | undefined>; out: (l: string) => void; err: (l: string) => void; openDb?: (url: string) => { db: Db; close: () => Promise<void> } }
const USAGE = "usage: parser-reparse-report [--limit <n>] [--json]";

interface Row { channel: string; raw_text: string; stored: StoredParse[] | null }

/** The single read. Exported for the integration test. Runs inside a READ ONLY transaction. */
export async function loadReparseInput(db: Db, limit: number): Promise<ReparseInputMessage[]> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SET TRANSACTION READ ONLY`);
    const res = await tx.execute(sql`
      SELECT s.channel_identifier AS channel, m.raw_text,
        (SELECT coalesce(json_agg(x), '[]'::json) FROM (
           SELECT 'options_claims' AS source, oc.parser_version AS "parserVersion", oc.result_kind AS "resultKind", oc.claim AS claim FROM options_claims oc WHERE oc.telegram_message_id = m.id
           UNION ALL
           SELECT 'signals', sg.parser_version, NULL, NULL FROM signals sg WHERE sg.telegram_message_id = m.id) x) AS stored
      FROM telegram_messages m JOIN telegram_sources s ON s.id = m.telegram_source_id
      ORDER BY m.message_timestamp DESC, m.id
      LIMIT ${limit}`);
    return (res.rows as unknown as Row[]).map((r) => ({ channel: r.channel, rawText: r.raw_text ?? "", stored: r.stored ?? [] }));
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
    const report = buildReparseReport(await loadReparseInput(handle.db, limit));
    if (json) deps.out(JSON.stringify(report));
    else for (const l of renderReparseReport(report)) deps.out(l);
    return 0;
  } catch (e) { deps.err(`failed: ${e instanceof Error ? e.name : "Error"}`); return 1; }
  finally { await handle.close().catch(() => undefined); }
}

const invokedDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  enforceLiveTradingGuard("parser-reparse-report");
  runCli(process.argv.slice(2), { env: process.env, out: (l) => console.log(l), err: (l) => console.error(l) }).then((c) => process.exit(c), () => process.exit(1));
}
