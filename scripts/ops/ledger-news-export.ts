/**
 * Ledger news writer (Phase 3, Part E). READ-ONLY toward the database (one SELECT); writes ONE file, `news.json` (`twins-news-v1`, the News / Sentiment agent's existing input), atomically into the
 * providers folder, validated by the agents' own strict parser before it replaces the previous file. It contacts no website, provider or broker and prints COUNTS only (never a headline).
 * Verification, reliability and the never-inferred sentiment are decided in `packages/agents/src/ledgerNews.ts`.
 *
 *   ledger-news-export [--dir <providers folder>] [--window-hours N] [--max-silence-hours N] [--every-minutes N]
 *     --window-hours       evidence published in the last N hours (default 24, 1..168)
 *     --max-silence-hours  refuse to publish when no evidence was RECEIVED in the last N hours (default 24): a stopped collection must not look like a quiet news day
 *     --every-minutes      Phase 3.1: keep running and export every N minutes (5..1440); a refused or failed export leaves the previous file and the next one tries again. Stops on a usage
 *                          error or a failed role check. This is how the local launcher schedules it (`twins-local.sh ledger-export on`, off by default).
 *
 * The News agent reads it only when the owner points it there (`twins-local.sh ledger-export agent`, i.e. TWINS_AGENT_NEWS_PROVIDER=reload:<dir>/news.json). Exit codes: 0 published, 1 failure or
 * refused (previous file untouched), 2 usage, 82 role check.
 */
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { sql } from "drizzle-orm";
import { buildLedgerNews, hostOf, parseNewsFile, type LedgerRow } from "../../packages/agents/src/index";
import { publishJson } from "../../packages/providers/src/publish";
import { createBoundedDb, type Db } from "../../packages/database/src/index";
import { checkIdentityBinding, checkRuntimeRolePrivileges, type Queryable } from "../../packages/audit-chain/src/index";
import { enforceLiveTradingGuard } from "../../packages/config/src/liveGuard";

/** `openDb` (tests) may hand over the pool too: the role check then runs against it exactly as against a real connection. Without a pool the check cannot run, so the export is refused. */
export interface CliDeps {
  env: Record<string, string | undefined>; out: (line: string) => void; err: (line: string) => void; now?: () => Date; openDb?: (url: string) => { db: Db; close: () => Promise<void>; pool?: Queryable };
  /** loop mode only (tests): the wait between exports, and how many exports to run before returning */
  sleep?: (ms: number) => Promise<void>; maxRuns?: number;
}
const USAGE = "usage: ledger-news-export [--dir <providers folder>] [--window-hours N] [--max-silence-hours N] [--every-minutes N]";
/** the launcher's process marker (`--twins-instance=<name>`), which lets it find and stop this process; ignored */
const MARKER = /^--twins-instance=[A-Za-z0-9_-]{1,40}$/;
const rowsOf = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? r : ((r as { rows?: unknown[] })?.rows ?? [])) as Array<Record<string, unknown>>;

export async function runCli(argv: string[], deps: CliDeps): Promise<number> {
  let dir = deps.env["TWINS_PROVIDERS_DIR"], windowH = 24, silenceH = 24, every: number | null = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], v = argv[i + 1];
    if (a === "--dir" && v) { dir = v; i++; }
    else if (a === "--window-hours" && v && /^\d{1,3}$/.test(v) && Number(v) >= 1 && Number(v) <= 168) { windowH = Number(v); i++; }
    else if (a === "--max-silence-hours" && v && /^\d{1,3}$/.test(v) && Number(v) >= 1 && Number(v) <= 720) { silenceH = Number(v); i++; }
    else if (a === "--every-minutes" && v && /^\d{1,4}$/.test(v) && Number(v) >= 5 && Number(v) <= 1440) { every = Number(v); i++; }
    else if (a !== undefined && MARKER.test(a)) continue;
    else { deps.err(USAGE); return 2; }
  }
  if (!dir) { deps.err(USAGE); return 2; }
  if (every === null) return exportOnce(dir, windowH, silenceH, deps);
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let n = 1; ; n++) {
    const stamp = (l: string): string => `${(deps.now ?? (() => new Date()))().toISOString()} ${l}`;
    const code = await exportOnce(dir, windowH, silenceH, { ...deps, out: (l) => deps.out(stamp(l)), err: (l) => deps.err(stamp(l)) });
    if (code === 2 || code === 82) return code; // a usage error or a failed role check is never retried
    if (deps.maxRuns !== undefined && n >= deps.maxRuns) return code;
    await sleep(every * 60_000);
  }
}

async function exportOnce(dir: string, windowH: number, silenceH: number, deps: CliDeps): Promise<number> {
  const url = deps.env["DATABASE_URL"]; if (!url) { deps.err("DATABASE_URL is not set"); return 1; }
  const now = (deps.now ?? (() => new Date()))();
  const handle = deps.openDb ? deps.openDb(url) : createBoundedDb(url, { max: 2, idleTimeoutMillis: 5000 });
  try {
    // runs as the API's runtime role (twins_app), never a privileged one and never the worker's system role. Phase 3.1: the check also runs for an injected connection; only a local
    // development machine (APP_ENV=development, as every other ops script) skips it
    if (deps.env["APP_ENV"] !== "development") {
      const pool = (handle as { pool?: Queryable }).pool;
      if (!pool) { deps.err("refused: the runtime role cannot be checked without its connection pool"); return 82; }
      const problems = [...(await checkRuntimeRolePrivileges(pool)), ...(await checkIdentityBinding(pool, "other"))];
      if (problems.length > 0) { deps.err(`refused: runtime role separation violated (${problems.slice(0, 3).join(", ")})`); return 82; }
    }
    const last = rowsOf(await handle.db.execute(sql`select max(received_at) as at from news_evidence`))[0]?.["at"];
    if (!last || now.getTime() - new Date(last as string).getTime() > silenceH * 3_600_000) {
      deps.err(`refused: no evidence received in the last ${silenceH} h (collection is not running), so the file would claim there is no news; the previous file is unchanged`); return 1;
    }
    const raw = rowsOf(await handle.db.execute(sql`
      select e.id::text as id, s.name as source, e.source_url as url, e.headline, e.source_timestamp as at, ev.event_type::text as event_type,
        coalesce((select array_agg(distinct x.source_url) from news_evidence x where e.news_event_id is not null and x.news_event_id = e.news_event_id), array[e.source_url]) as cluster_urls,
        coalesce((select array_agg(distinct ent.description) from entity_relationships r join entities ent on ent.id = r.object_id
          where r.subject_type = 'news_evidence' and r.subject_id = e.id and r.relationship_type = 'MENTIONS' and ent.entity_type = 'company' and ent.description ~ '^(NSE|BSE):[A-Z0-9&._-]{1,30}$'), array[]::text[]) as companies
      from news_evidence e join news_sources s on s.id = e.news_source_id left join news_events ev on ev.id = e.news_event_id
      where e.source_timestamp >= ${new Date(now.getTime() - windowH * 3_600_000).toISOString()}::timestamptz and e.source_timestamp <= ${now.toISOString()}::timestamptz
      order by e.source_timestamp desc limit 5000`));
    const rows: LedgerRow[] = raw.map((r) => ({ evidenceId: String(r["id"]), sourceName: String(r["source"]), url: String(r["url"]), headline: String(r["headline"] ?? ""), publishedAt: new Date(r["at"] as string).toISOString(), eventType: (r["event_type"] as string | null) ?? null,
      clusterHosts: [...new Set(((r["cluster_urls"] as string[] | null) ?? []).map(hostOf).filter((h): h is string => !!h))], companies: (r["companies"] as string[] | null) ?? [] }));
    const build = buildLedgerNews(rows, { asOf: now, windowHours: windowH });
    const { bytes } = publishJson(resolve(dir), "news.json", build.document, parseNewsFile);
    const c = build.counts;
    deps.out(`twins-news-v1 (ledger): ${rows.length} evidence rows in ${windowH} h -> ${c.items} items (official ${c.OFFICIAL}, corroborated ${c.CORROBORATED}, unverified ${c.UNVERIFIED}; market-wide ${c.marketWide}; skipped ${c.skipped}); ${bytes} bytes`);
    return 0;
  } catch (error) { deps.err(`failed: ${error instanceof Error ? error.name : "Error"}`); return 1; }
  finally { await handle.close().catch(() => undefined); }
}

const invokedDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  enforceLiveTradingGuard("ledger-news-export");
  runCli(process.argv.slice(2), { env: process.env, out: (l) => console.log(l), err: (l) => console.error(l) }).then((c) => process.exit(c), () => process.exit(1));
}
