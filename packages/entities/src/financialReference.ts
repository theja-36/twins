import type { Db } from "./db";
import { addAlias, createEntityWithCanonicalAlias } from "./entities";
import { linkEntities } from "./relationships";

/**
 * Phase 3 (Part D): the reference the existing mention resolver (`resolveNewsEntityMentions`, exact alias match, ambiguous = not linked) needs to recognise Indian financial news.
 *
 * BUILT-IN entries are FACTS that do not go stale: the two exchanges, the country, the main macro institutions and indicators, and the NSE sector groups. Aliases are chosen so that a plain
 * English word cannot match by accident (no "it", "auto" or "budget" on their own). COMPANIES are never built in (index membership changes): they come only from a constituents file the owner
 * supplies (`symbol,name,sector,market`), and each becomes a company with its name, a variant without "Limited"/"Ltd", and its symbol as aliases, TRADED_ON its exchange and BELONGS_TO its
 * sector. Everything is idempotent (the registry's unique keys).
 */
export interface ReferenceEntry { type: "market" | "country" | "macro" | "sector"; name: string; aliases: string[]; description: string }
export const BUILT_IN_REFERENCE: readonly ReferenceEntry[] = [
  { type: "market", name: "National Stock Exchange of India", aliases: ["NSE", "National Stock Exchange"], description: "Exchange (NSE)" },
  { type: "market", name: "BSE Limited", aliases: ["BSE", "Bombay Stock Exchange"], description: "Exchange (BSE)" },
  { type: "country", name: "India", aliases: ["Indian economy"], description: "Country" },
  { type: "macro", name: "Reserve Bank of India", aliases: ["RBI", "Reserve Bank"], description: "Central bank" },
  { type: "macro", name: "RBI monetary policy", aliases: ["repo rate", "reverse repo rate", "policy repo rate", "Monetary Policy Committee", "monetary policy statement"], description: "Policy rate decisions" },
  { type: "macro", name: "Securities and Exchange Board of India", aliases: ["SEBI"], description: "Securities regulator" },
  { type: "macro", name: "Ministry of Finance", aliases: ["Finance Ministry", "Union Finance Minister", "Department of Economic Affairs"], description: "Government ministry" },
  { type: "macro", name: "India consumer price inflation", aliases: ["CPI inflation", "consumer price index", "retail inflation"], description: "Macro indicator (CPI)" },
  { type: "macro", name: "India wholesale price inflation", aliases: ["WPI inflation", "wholesale price index", "wholesale inflation"], description: "Macro indicator (WPI)" },
  { type: "macro", name: "India GDP", aliases: ["GDP growth", "gross domestic product"], description: "Macro indicator (GDP)" },
  { type: "macro", name: "India index of industrial production", aliases: ["index of industrial production", "IIP data", "industrial output"], description: "Macro indicator (IIP)" },
  { type: "macro", name: "Goods and Services Tax", aliases: ["GST collections", "GST council", "goods and services tax"], description: "Indirect tax" },
  { type: "macro", name: "Union Budget", aliases: ["Union Budget", "interim budget"], description: "Annual central budget" },
  { type: "macro", name: "Indian rupee", aliases: ["rupee", "INR"], description: "Currency" },
  { type: "sector", name: "Banking", aliases: ["banking sector", "public sector banks", "private sector banks"], description: "NSE sector group" },
  { type: "sector", name: "Financial Services", aliases: ["financial services", "NBFC", "NBFCs"], description: "NSE sector group" },
  { type: "sector", name: "Information Technology", aliases: ["information technology", "IT sector", "IT services"], description: "NSE sector group" },
  { type: "sector", name: "Automobile", aliases: ["automobile sector", "auto sector", "automobile industry"], description: "NSE sector group" },
  { type: "sector", name: "Pharmaceuticals", aliases: ["pharmaceuticals", "pharma sector", "pharmaceutical industry"], description: "NSE sector group" },
  { type: "sector", name: "FMCG", aliases: ["FMCG", "fast moving consumer goods"], description: "NSE sector group" },
  { type: "sector", name: "Metals", aliases: ["metal sector", "steel sector", "metals and mining"], description: "NSE sector group" },
  { type: "sector", name: "Oil and Gas", aliases: ["oil and gas", "petroleum sector"], description: "NSE sector group" },
  { type: "sector", name: "Power sector", aliases: ["electricity sector", "power utilities"], description: "NSE sector group (the canonical name is also an alias, so not the bare word)" },
  { type: "sector", name: "Realty", aliases: ["real estate sector", "realty sector"], description: "NSE sector group" },
  { type: "sector", name: "Telecom", aliases: ["telecom sector", "telecommunications"], description: "NSE sector group" },
  { type: "sector", name: "Infrastructure", aliases: ["infrastructure sector"], description: "NSE sector group" },
];

export interface Constituent { symbol: string; name: string; sector: string | null; market: "NSE" | "BSE" }
const MARKET_ENTITY: Record<Constituent["market"], string> = { NSE: "National Stock Exchange of India", BSE: "BSE Limited" };
const SYMBOL = /^[A-Z0-9][A-Z0-9&._-]{0,19}$/, NAME = /^[A-Za-z0-9 &.,'()/-]{2,120}$/;

/** Parses `symbol,name,sector,market` (header required; quotes allowed; market defaults to NSE). Throws on a malformed row: nothing is repaired or guessed. */
export function parseConstituentsCsv(text: string): Constituent[] {
  const rows = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const cells = (l: string): string[] => { const out: string[] = []; let cur = "", q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === "," && !q) { out.push(cur.trim()); cur = ""; } else cur += ch; } out.push(cur.trim()); return out; };
  const head = cells(rows[0] ?? "").map((h) => h.toLowerCase());
  const at = (k: string) => head.indexOf(k);
  if (at("symbol") < 0 || at("name") < 0) throw new Error("the constituents file needs a header with symbol and name (sector and market optional)");
  const seen = new Set<string>(), out: Constituent[] = [];
  rows.slice(1).forEach((l, i) => {
    const c = cells(l), symbol = (c[at("symbol")] ?? "").toUpperCase(), name = c[at("name")] ?? "", sector = at("sector") >= 0 ? (c[at("sector")] || null) : null, market = (at("market") >= 0 ? (c[at("market")] || "NSE") : "NSE").toUpperCase();
    if (!SYMBOL.test(symbol) || !NAME.test(name) || (sector !== null && !NAME.test(sector)) || (market !== "NSE" && market !== "BSE")) throw new Error(`constituents row ${i + 2} is malformed`);
    if (seen.has(`${market}:${symbol}`)) throw new Error(`constituents row ${i + 2} repeats ${market}:${symbol}`);
    seen.add(`${market}:${symbol}`); out.push({ symbol, name, sector, market: market as Constituent["market"] });
  });
  return out;
}

export interface SeedReport { builtIn: number; companies: number; sectorsAdded: number; aliases: number }
export async function seedFinancialReference(db: Db, constituents: readonly Constituent[] = []): Promise<SeedReport> {
  const id = new Map<string, string>(); let aliases = 0, sectorsAdded = 0;
  for (const e of BUILT_IN_REFERENCE) {
    const eid = await createEntityWithCanonicalAlias(db, { entityType: e.type, canonicalName: e.name, description: e.description }); id.set(`${e.type}:${e.name}`, eid);
    for (const a of e.aliases) { await addAlias(db, { entityId: eid, alias: a, aliasType: a === a.toUpperCase() && a.length <= 6 ? "abbreviation" : "variant" }); aliases++; }
  }
  for (const c of constituents) {
    const cid = await createEntityWithCanonicalAlias(db, { entityType: "company", canonicalName: c.name, description: `${c.market}:${c.symbol}` });
    await addAlias(db, { entityId: cid, alias: c.symbol, aliasType: "ticker" }); aliases++;
    const short = c.name.replace(/\s+(limited|ltd\.?)$/i, "").trim(); if (short !== c.name && short.length >= 3) { await addAlias(db, { entityId: cid, alias: short, aliasType: "variant" }); aliases++; }
    await linkEntities(db, { subjectType: "entity", subjectId: cid, relationshipType: "TRADED_ON", objectId: id.get(`market:${MARKET_ENTITY[c.market]}`) as string, strength: "structural", matchMethod: "structured_provider_id", matchedText: `${c.market}:${c.symbol}` });
    if (c.sector) {
      let sid = id.get(`sector:${c.sector}`);
      if (!sid) { sid = await createEntityWithCanonicalAlias(db, { entityType: "sector", canonicalName: c.sector, description: "sector from the owner's constituents file" }); id.set(`sector:${c.sector}`, sid); sectorsAdded++; }
      await linkEntities(db, { subjectType: "entity", subjectId: cid, relationshipType: "BELONGS_TO", objectId: sid, strength: "structural", matchMethod: "structured_provider_id", matchedText: c.sector });
    }
  }
  return { builtIn: BUILT_IN_REFERENCE.length, companies: constituents.length, sectorsAdded, aliases };
}
