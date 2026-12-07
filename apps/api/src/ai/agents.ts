import { sql } from "drizzle-orm";
import { PlatformError } from "@twins/types";
import { analyzeTelegramText } from "@twins/signals";
import { withUser, type AiRunRow, type Db } from "@twins/database";
import type { AiService } from "./aiService.js";
import type { AiTask } from "./tasks.js";

/**
 * D49 (directive section 6): the TWINS agents that use the central AI router. AI is used only where it adds something the deterministic agents cannot: reading an ambiguous Telegram message,
 * classifying a message, summarising news and naming its entities, explaining a research package, its independent challenge, its option risks and a closed trade's lessons, and assisting the
 * administrator. Every AI answer is a PROPOSAL or an EXPLANATION labelled AI_DERIVED and ADVISORY:
 *  - a Telegram extraction never becomes a signal; the deterministic parser runs on the same text and both readings are shown side by side (agreement is reported, nothing is merged);
 *  - research explanations are built ONLY from the stored research package (the deterministic agents' reports), numbered E1..En; an answer citing anything else is refused;
 *  - nothing here can reach instrument or contract validation, technical calculations, risk, sizing, capital limits, the decision lifecycle, approvals or orders.
 * Evidence is read server-side (never taken from the browser) except the text the administrator asks about (a message or a question), which is redacted and fenced like everything else.
 */
export const AGENTS = {
  "telegram-extraction": { task: "TELEGRAM_EXTRACTION", label: "Telegram extraction", source: "text" },
  "signal-classification": { task: "SIGNAL_CLASSIFICATION", label: "Signal classification", source: "text" },
  "news-classification": { task: "NEWS_CLASSIFICATION", label: "News classification", source: "news" },
  "news-summary": { task: "NEWS_SUMMARY", label: "News summary and entities", source: "news" },
  "sentiment": { task: "SENTIMENT", label: "Sentiment analysis", source: "news" },
  "research-synthesis": { task: "RESEARCH_SUMMARY", label: "Research synthesis", source: "research" },
  "challenger": { task: "CHALLENGER_EXPLANATION", label: "Independent challenger", source: "research" },
  "options-explanation": { task: "OPTIONS_EXPLANATION", label: "Options research explanation", source: "research" },
  "learning-explanation": { task: "LEARNING_EXPLANATION", label: "Learning explanation", source: "outcome" },
  "admin-assistant": { task: "GENERAL_ASSISTANT", label: "Admin assistant", source: "text" },
} as const satisfies Record<string, { task: AiTask; label: string; source: "text" | "news" | "research" | "outcome" }>;
export type AgentId = keyof typeof AGENTS;
export const isAgent = (s: unknown): s is AgentId => typeof s === "string" && Object.prototype.hasOwnProperty.call(AGENTS, s);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, KEY = /^[A-Za-z0-9_.:-]{8,128}$/;
const bad = (m: string): PlatformError => new PlatformError("VALIDATION", m);
const rowsOf = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Array<Record<string, unknown>>;
const clip = (v: unknown, n: number): string => String(v ?? "").replace(/\s+/g, " ").slice(0, n);
const INSTRUCTION: Record<AgentId, string> = {
  "telegram-extraction": "Read this Telegram message and extract the trade idea it states, exactly as written. Do not invent any number that is not in the message.",
  "signal-classification": "Classify this Telegram message: a new trade SIGNAL, an UPDATE to an earlier one, NEWS, NOISE, or AMBIGUOUS.",
  "news-classification": "Classify the news evidence.", "news-summary": "Summarise the news evidence in plain words and list the entities it names.", "sentiment": "Give the market sentiment of the news evidence.",
  "research-synthesis": "Explain in plain words what the deterministic research agents found for this candidate and why the package has its assessment. Do not add a recommendation.",
  "challenger": "Act as an independent challenger: explain the strongest reasons this research could be wrong or incomplete, using only the agents' reports.",
  "options-explanation": "Explain the option-specific risks the research found (contract, liquidity, expiry, premium) in plain words, using only the evidence.",
  "learning-explanation": "Explain what this closed paper trade teaches, using only its recorded facts. Do not suggest a size or a new trade.",
  "admin-assistant": "Answer the administrator's question about operating TWINS.",
};

export interface AgentDeps { ai: AiService; db: Pick<Db, "transaction"> & { execute: (q: unknown) => Promise<unknown> }; /** The research package as the research route would serve it to this user (applies the market-data licence gate); null = not found or not theirs. */ researchPackage: (userId: string, id: string) => Promise<unknown | null> }
export interface AgentRunResult { agent: AgentId; task: string; run: AiRunRow; escalation: AiRunRow | null; created: boolean; deterministic?: Record<string, unknown> | null; agreement?: Record<string, boolean | null> | null }

/** The deterministic parser's reading of a Telegram message, reduced to the fields an extraction can be compared with. */
export function deterministicReading(text: string): Record<string, unknown> {
  const a = analyzeTelegramText(text);
  if (a.kind === "signal") return { kind: "SIGNAL", instrument: a.signal.symbol, direction: a.signal.direction.toUpperCase(), entry: a.signal.entryPrice ?? null, stopLoss: a.signal.stopLoss ?? null, targets: a.signal.targets.slice(0, 5) };
  if (a.kind === "options_claim") { const c = a.claim as unknown as Record<string, unknown>; return { kind: "OPTIONS_CLAIM", instrument: typeof c["underlying"] === "string" ? c["underlying"] : null, direction: typeof c["action"] === "string" ? String(c["action"]).toUpperCase() : null }; }
  if (a.kind === "options_unsupported") return { kind: "OPTIONS_UNSUPPORTED", instrument: a.symbol, direction: null };
  if (a.kind === "ambiguous") return { kind: "AMBIGUOUS", directives: a.directives.slice(0, 5).map((d) => `${d.direction.toUpperCase()} ${d.symbol}`) };
  return { kind: a.reason === "result_report" ? "RESULT_REPORT" : "NONE" };
}
/** Field-by-field agreement between the AI proposal and the deterministic reading (null = one side has no value). Reported, never merged. */
export function agreementOf(ai: Record<string, unknown> | null, det: Record<string, unknown>): Record<string, boolean | null> | null {
  if (!ai) return null;
  const eq = (a: unknown, b: unknown, f: (x: unknown) => string = (x) => String(x).toUpperCase()): boolean | null => (a === null || a === undefined || b === null || b === undefined ? null : f(a) === f(b));
  return { isSignal: (det["kind"] === "SIGNAL" || det["kind"] === "OPTIONS_CLAIM") === (ai["isSignal"] === true), instrument: eq(ai["instrument"], det["instrument"], (x) => String(x).toUpperCase().replace(/[^A-Z0-9]/g, "")), direction: eq(ai["direction"], det["direction"]), stopLoss: eq(ai["stopLoss"], det["stopLoss"], (x) => Number(x).toFixed(2)) };
}

export class AgentService {
  constructor(private readonly d: AgentDeps) {}
  list() { return Object.entries(AGENTS).map(([id, a]) => ({ id, task: a.task, label: a.label, source: a.source })); }
  async run(userId: string, agentId: unknown, b: Record<string, unknown>): Promise<AgentRunResult> {
    if (!isAgent(agentId)) throw new PlatformError("NOT_FOUND", "unknown agent");
    const a = AGENTS[agentId];
    if (typeof b["idempotencyKey"] !== "string" || !KEY.test(b["idempotencyKey"])) throw bad("idempotencyKey must be 8-128 characters (letters, digits, _ . : -)");
    const key = `agent:${agentId}:${b["idempotencyKey"]}`.slice(0, 128);
    let input: string = INSTRUCTION[agentId], evidence = "", refs: Array<{ kind: string; id: string }> = [], items = 0, det: Record<string, unknown> | null = null;
    if (a.source === "text") {
      const t = b["text"]; if (typeof t !== "string" || t.trim().length < 3 || t.length > 1600 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(t)) throw bad("text: 3-1600 characters of plain text");
      if (agentId === "admin-assistant") input = t; else { evidence = `E1 [telegram message]\n${t}`; items = 1; det = deterministicReading(t); }
    } else if (a.source === "news") {
      const ids = b["newsIds"]; if (!Array.isArray(ids) || ids.length < 1 || ids.length > 5 || !ids.every((x) => typeof x === "string" && UUID.test(x))) throw bad("newsIds: 1-5 news evidence ids");
      const lines: string[] = [];
      for (const [i, id] of (ids as string[]).entries()) {
        const row = rowsOf(await this.d.db.execute(sql`select e.headline, e.source_timestamp, s.name from news_evidence e join news_sources s on s.id = e.news_source_id where e.id = ${id}::uuid`))[0];
        if (!row) throw new PlatformError("NOT_FOUND", "news evidence not found");
        lines.push(`E${i + 1} [news ${clip(row["name"], 60)} | ${new Date(row["source_timestamp"] as string).toISOString()}] ${clip(row["headline"], 400)}`);
      }
      evidence = lines.join("\n"); items = lines.length; refs = (ids as string[]).map((id) => ({ kind: "news_evidence", id }));
    } else if (a.source === "research") {
      const id = b["packageId"]; if (typeof id !== "string" || !UUID.test(id)) throw bad("packageId: a research package id");
      const p = await this.d.researchPackage(userId, id); if (!p) throw new PlatformError("NOT_FOUND", "not found");
      const built = researchEvidence(p, agentId); if (!built.items) throw new PlatformError("CONFLICT", "this research package has no agent reports to explain", ["no_reports"]);
      evidence = built.text; items = built.items; refs = [{ kind: "research_package", id }];
    } else {
      const id = b["outcomeId"]; if (typeof id !== "string" || !UUID.test(id)) throw bad("outcomeId: one of your closed paper trades");
      const row = await withUser(this.d.db, userId, async (tx) => rowsOf(await tx.execute(sql`select instrument, side, mode, quantity::text as quantity, entry_price::text as entry_price, exit_price::text as exit_price, pnl::text as pnl, r_multiple::text as r_multiple, exit_reason, opened_at, closed_at from trade_outcomes where id = ${id}::uuid and user_id = ${userId}::uuid`))[0]);
      if (!row) throw new PlatformError("NOT_FOUND", "not found");
      if (row["mode"] !== "PAPER") throw new PlatformError("CONFLICT", "only paper trades are explained", ["not_paper"]);
      evidence = `E1 [paper trade outcome] ${clip(row["side"], 8)} ${clip(row["instrument"], 60)} qty ${clip(row["quantity"], 20)} | entry ${clip(row["entry_price"], 20)} exit ${clip(row["exit_price"], 20)} | net P&L ${clip(row["pnl"], 24)} | R ${clip(row["r_multiple"] ?? "unknown", 12)} | exit reason ${clip(row["exit_reason"], 60)} | ${new Date(row["opened_at"] as string).toISOString()} -> ${new Date(row["closed_at"] as string).toISOString()}`;
      items = 1; refs = [{ kind: "trade_outcome", id }];
    }
    const r = await this.d.ai.runInternal(userId, a.task, { idempotencyKey: key, input, evidenceText: evidence, evidenceRefs: refs, evidenceItems: items, agent: agentId });
    const accepted = r.run.quality?.["accepted"] === "ESCALATION" && r.escalation?.status === "SUCCEEDED" ? r.escalation : r.run.status === "SUCCEEDED" ? r.run : null;
    return { agent: agentId, task: a.task, run: r.run, escalation: r.escalation ?? null, created: r.created, ...(det ? { deterministic: det, agreement: agentId === "telegram-extraction" ? agreementOf(accepted?.output ?? null, det) : null } : {}) };
  }
}

/** The deterministic research package as numbered evidence: one line per agent report (verdict, status, confidence, risk flags, its own summary), then the synthesis, then option risk when asked. */
export function researchEvidence(pkg: unknown, agent: AgentId): { text: string; items: number } {
  const p = (pkg && typeof pkg === "object" ? pkg : {}) as Record<string, unknown>, reports = Array.isArray(p["reports"]) ? (p["reports"] as Array<Record<string, unknown>>) : [];
  const lines: string[] = [];
  for (const r of reports.slice(0, 30)) lines.push(`E${lines.length + 1} [agent ${clip(r["agentId"], 40)} ${clip(r["agentVersion"], 12)} role ${clip(r["role"], 30)}] verdict ${clip(r["verdict"], 20)}, status ${clip(r["executionStatus"], 20)}, confidence ${r["confidence"] === null || r["confidence"] === undefined ? "none" : clip(r["confidence"], 8)}${Array.isArray(r["riskFlags"]) && r["riskFlags"].length ? `, risk flags ${(r["riskFlags"] as unknown[]).slice(0, 6).map((f) => clip(typeof f === "object" && f !== null ? (f as Record<string, unknown>)["code"] ?? JSON.stringify(f) : f, 40)).join("; ")}` : ""}: ${clip(r["reasoningSummary"], 280)}`);
  const contradictions = Array.isArray(p["contradictions"]) ? (p["contradictions"] as unknown[]).length : 0;
  lines.push(`E${lines.length + 1} [synthesis ${clip(p["synthesisAlgorithmVersion"], 30)}] assessment ${clip(p["assessment"], 30)}, score ${clip(p["score"] ?? "none", 8)}, halted ${p["halt"] === true ? `yes (${clip(p["haltReason"], 60)})` : "no"}, contradictions ${contradictions}, missing required agents ${Array.isArray(p["missingRequired"]) ? (p["missingRequired"] as unknown[]).slice(0, 8).map((m) => clip(m, 40)).join(", ") || "none" : "unknown"}`);
  if (agent === "options-explanation") { const o = p["optionsRisk"] as Record<string, unknown> | undefined; lines.push(`E${lines.length + 1} [options risk] ${o ? clip(JSON.stringify(o), 1200) : "this package has no option mapping (not an option candidate)"}`); }
  return { text: lines.join("\n").slice(0, 7800), items: reports.length ? lines.length : 0 };
}
