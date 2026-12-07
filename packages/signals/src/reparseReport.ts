/**
 * TG-20 shadow re-parse report (Phase C, 2 Dec 2026). READ-ONLY: runs the CURRENT parser (telegram-regex-v4) over stored Telegram message text in memory and
 * compares what it WOULD extract with what was stored (options_claims / signals rows, under whatever parser version wrote them). It never writes a claim, a
 * signal or anything else; the caller supplies the rows and receives counts. No message text is copied into the report (counts and codes only).
 *
 * Outcome vocabulary (one per message and parser view):
 *   claim_complete    an options claim with action, strike, option type, a stated expiry, an entry level and a stop loss
 *   claim_incomplete  an options claim missing at least one of those fields (the claim is kept; the gap is explicit)
 *   signal            an equity BUY/SELL signal
 *   ambiguous         several distinct directives (never merged)
 *   unsupported       options structure on an unsupported underlying
 *   refused_<reason>  no signal by rule (result_report, no_instrument)
 *   none              no directive at all
 *   not_recorded      (stored side only) no claim or signal row exists for the message
 */
import { analyzeTelegramText, TELEGRAM_PARSER_VERSION, type TelegramTextAnalysis } from "./extract";
import type { OptionsClaim } from "./options/types";

export const REPARSE_REPORT_VERSION = "tg20-reparse-report-v1";

export type ParseOutcome =
  | "claim_complete" | "claim_incomplete" | "signal" | "ambiguous" | "unsupported" | "refused_result_report" | "refused_no_instrument" | "none" | "not_recorded";

export interface StoredParse {
  /** options_claims: parser version + result_kind ('claim' | 'ambiguous' | 'unsupported') + claim json; signals: parser version only. */
  source: "options_claims" | "signals";
  parserVersion: string;
  resultKind?: string;
  claim?: unknown;
}

export interface ReparseInputMessage {
  channel: string;
  rawText: string;
  stored: StoredParse[];
}

export interface ChannelReparseCounts {
  messages: number;
  /** Count of each outcome under the current parser. */
  v4: Record<string, number>;
  /** Count of each stored outcome, keyed `<parser version>:<outcome>` (or `not_recorded`). */
  stored: Record<string, number>;
  /** Messages whose stored outcome came from an older parser version than the current one. */
  storedByOlderParser: number;
  /** Messages already stored under the current parser version. */
  storedByCurrentParser: number;
  /** Transitions `<stored outcome> -> <v4 outcome>` for messages whose stored outcome differs from the v4 outcome (older-parser rows only). */
  changes: Record<string, number>;
  /** Older-parser rows where v4 gives the same outcome. */
  unchanged: number;
  /** For options claims stored by an older parser and still a claim under v4: claims whose extracted fields differ. */
  claimFieldDifferences: number;
}

export interface ReparseReport {
  reportVersion: string;
  currentParser: string;
  totals: ChannelReparseCounts;
  byChannel: Record<string, ChannelReparseCounts>;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

export function claimIsComplete(c: OptionsClaim): boolean {
  return c.action !== null && c.strike !== null && c.optionType !== null && c.expiry.status !== "missing" && c.expiry.status !== "invalid" && c.entry.type !== "unspecified" && c.stopLoss !== null;
}

export function outcomeOfAnalysis(a: TelegramTextAnalysis): ParseOutcome {
  switch (a.kind) {
    case "options_claim": return claimIsComplete(a.claim) ? "claim_complete" : "claim_incomplete";
    case "signal": return "signal";
    case "ambiguous": return "ambiguous";
    case "options_unsupported": return "unsupported";
    case "none": return a.reason === "result_report" ? "refused_result_report" : a.reason === "no_instrument" ? "refused_no_instrument" : "none";
  }
}

function storedClaimComplete(claim: unknown): boolean {
  if (!isObj(claim)) return false;
  const expiry = isObj(claim["expiry"]) ? claim["expiry"]["status"] : undefined;
  const entry = isObj(claim["entry"]) ? claim["entry"]["type"] : undefined;
  return claim["action"] != null && claim["strike"] != null && claim["optionType"] != null && expiry !== undefined && expiry !== "missing" && expiry !== "invalid" && entry !== undefined && entry !== "unspecified" && claim["stopLoss"] != null;
}

export function outcomeOfStored(s: StoredParse): ParseOutcome {
  if (s.source === "signals") return "signal";
  if (s.resultKind === "claim") return storedClaimComplete(s.claim) ? "claim_complete" : "claim_incomplete";
  if (s.resultKind === "ambiguous") return "ambiguous";
  if (s.resultKind === "unsupported") return "unsupported";
  return "none";
}

/** The fields the claim comparison looks at (no free text). */
const CLAIM_FIELDS = ["action", "underlying", "strike", "optionType", "expiry", "entry", "stopLoss", "targets", "levelBasis"] as const;
function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(",")}]`;
  if (isObj(v)) return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stableJson(v[k])}`).join(",")}}`;
  return JSON.stringify(v ?? null);
}
export function claimFieldsDiffer(stored: unknown, current: OptionsClaim): boolean {
  if (!isObj(stored)) return true;
  const cur = current as unknown as Record<string, unknown>;
  return CLAIM_FIELDS.some((f) => stableJson(stored[f]) !== stableJson(cur[f]));
}

/** Version order for the shipped parsers ("telegram-regex-vN"); anything else (legacy-unversioned) sorts first. */
function versionRank(v: string): number {
  const m = /^telegram-regex-v(\d+)$/.exec(v);
  return m ? Number(m[1]) : -1;
}

function emptyCounts(): ChannelReparseCounts {
  return { messages: 0, v4: {}, stored: {}, storedByOlderParser: 0, storedByCurrentParser: 0, changes: {}, unchanged: 0, claimFieldDifferences: 0 };
}
const bump = (r: Record<string, number>, k: string): void => { r[k] = (r[k] ?? 0) + 1; };

/**
 * Builds the report. `parse` defaults to the current parser; it is injectable only for tests. The newest stored row per message is the stored view
 * (an options claim row and a signal row for the same message are both possible under different versions; the newest version wins, options rows first on a tie).
 */
export function buildReparseReport(messages: Iterable<ReparseInputMessage>, parse: (raw: string) => TelegramTextAnalysis = analyzeTelegramText, currentParser = TELEGRAM_PARSER_VERSION): ReparseReport {
  const totals = emptyCounts();
  const byChannel: Record<string, ChannelReparseCounts> = {};
  for (const m of messages) {
    const ch = (byChannel[m.channel] ??= emptyCounts());
    const a = parse(m.rawText);
    const v4 = outcomeOfAnalysis(a);
    const newest = [...m.stored].sort((x, y) => versionRank(y.parserVersion) - versionRank(x.parserVersion) || (x.source === "options_claims" ? -1 : 1))[0];
    for (const c of [ch, totals]) {
      c.messages++;
      bump(c.v4, v4);
      if (!newest) { bump(c.stored, "not_recorded"); continue; }
      const so = outcomeOfStored(newest);
      bump(c.stored, `${newest.parserVersion}:${so}`);
      if (newest.parserVersion === currentParser) { c.storedByCurrentParser++; continue; }
      c.storedByOlderParser++;
      if (so === v4) c.unchanged++; else bump(c.changes, `${so} -> ${v4}`);
      if (newest.source === "options_claims" && newest.resultKind === "claim" && a.kind === "options_claim" && claimFieldsDiffer(newest.claim, a.claim)) c.claimFieldDifferences++;
    }
  }
  return { reportVersion: REPARSE_REPORT_VERSION, currentParser, totals, byChannel };
}

export function renderReparseReport(r: ReparseReport): string[] {
  const line = (label: string, c: ChannelReparseCounts): string[] => [
    `${label}: ${c.messages} message(s); stored by current parser ${c.storedByCurrentParser}, by an older parser ${c.storedByOlderParser} (unchanged ${c.unchanged}, changed ${Object.values(c.changes).reduce((s, n) => s + n, 0)}, claim field differences ${c.claimFieldDifferences})`,
    `  ${r.currentParser} would give: ${JSON.stringify(c.v4)}`,
    `  stored: ${JSON.stringify(c.stored)}`,
    `  changes: ${JSON.stringify(c.changes)}`,
  ];
  const out = [`${r.reportVersion} (read-only; nothing was written)`];
  for (const ch of Object.keys(r.byChannel).sort()) out.push(...line(`channel ${ch}`, r.byChannel[ch]!));
  out.push(...line("TOTAL", r.totals));
  return out;
}
