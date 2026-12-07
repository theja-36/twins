/**
 * Financial reference and annotation CLI (Phase 3, Part D). Uses the existing entity layer (packages/entities); contacts nothing outside the database; prints counts only.
 *
 *   entities-reference seed [--constituents <file.csv>]   built-in reference (exchanges, India macro, NSE sector groups) + companies from the owner's CSV (symbol,name,sector,market); idempotent
 *   entities-reference annotate [--limit N] [--include-ambiguous]
 *                                                          annotate evidence rows never annotated (no event, no mention: never run, or failed and left nothing, since
 *                                                          annotation is atomic); with --include-ambiguous also the rows whose clustering was ambiguous; idempotent
 *
 * DATABASE_URL must be set (a runtime role is enough: the entity tables are platform reference data). Exit codes: 0 ok, 1 failure, 2 usage.
 */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { annotatePending, parseConstituentsCsv, seedFinancialReference } from "../../packages/entities/src/index";
import { createBoundedDb, type Db } from "../../packages/database/src/index";
import { enforceLiveTradingGuard } from "../../packages/config/src/liveGuard";

export interface CliDeps { env: Record<string, string | undefined>; out: (line: string) => void; err: (line: string) => void; openDb?: (url: string) => { db: Db; close: () => Promise<void> } }
const USAGE = "usage: entities-reference seed [--constituents <file.csv>] | annotate [--limit N] [--include-ambiguous]";

export async function runCli(argv: string[], deps: CliDeps): Promise<number> {
  const [cmd, ...rest] = argv; let csv: string | null = null, limit = 500, includeAmbiguous = false;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i], v = rest[i + 1];
    if (cmd === "seed" && a === "--constituents" && v) { csv = v; i++; } else if (cmd === "annotate" && a === "--limit" && v && /^\d{1,4}$/.test(v)) { limit = Number(v); i++; } else if (cmd === "annotate" && a === "--include-ambiguous") includeAmbiguous = true; else { deps.err(USAGE); return 2; }
  }
  if (cmd !== "seed" && cmd !== "annotate") { deps.err(USAGE); return 2; }
  const url = deps.env["DATABASE_URL"]; if (!url) { deps.err("DATABASE_URL is not set"); return 1; }
  let constituents: ReturnType<typeof parseConstituentsCsv> = [];
  if (csv) { try { constituents = parseConstituentsCsv(readFileSync(csv, "utf8")); } catch (e) { deps.err(`the constituents file was refused: ${e instanceof Error ? e.message : "unreadable"}`); return 1; } }
  const handle = deps.openDb ? deps.openDb(url) : createBoundedDb(url, { max: 2, idleTimeoutMillis: 5000 });
  try {
    if (cmd === "seed") { const r = await seedFinancialReference(handle.db as never, constituents); deps.out(`reference: ${r.builtIn} built-in entries, ${r.companies} companies, ${r.sectorsAdded} new sectors, ${r.aliases} aliases (idempotent)`); return 0; }
    const r = await annotatePending(handle.db as never, { limit, includeAmbiguous }); deps.out(`annotated ${r.annotated} evidence rows (${r.mentions} entity mentions, ${r.ambiguous} left unclustered as ambiguous), ${r.failed} failed`); return r.failed > 0 ? 1 : 0;
  } catch (error) { deps.err(`failed: ${error instanceof Error ? error.name : "Error"}`); return 1; }
  finally { await handle.close().catch(() => undefined); }
}

const invokedDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  enforceLiveTradingGuard("entities-reference");
  runCli(process.argv.slice(2), { env: process.env, out: (l) => console.log(l), err: (l) => console.error(l) }).then((c) => process.exit(c), () => process.exit(1));
}
