import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { PlatformError, authorize, ownerScope, toErrorBody, type Permission } from "@twins/types";
import type { AuthService } from "@twins/auth";
import { SNAPSHOT_SPECS } from "@twins/agents";
import { NO_FEED_REASON, mayUseMarketData, type MarketFeedScope } from "@twins/shared";
import { allowedOptionType, checkContractChoice, contractChoices, parentProblem, type ChoiceParent, type QuotedOption } from "@twins/opportunity";
import { bearerSessionToken } from "./authApi.js";
import { body, query } from "./userApi.js";

/**
 * CONTRACT CHOICE (owner decision D22, "You pick it"). Two routes for the FEED OWNER only, on a scanner candidate that names an index:
 *   GET  /opportunities/candidates/:id/contracts   the option contracts the person may choose from: those the latest option-data press QUOTED, of the type the setup allows
 *   POST /opportunities/candidates/:id/contract    the person's choice and their own premium levels: a NEW candidate is created and the index candidate is superseded by it
 * Nothing here prices, sizes, approves or orders anything: the new candidate is researched, evaluated and decided like every other, and still needs the person's approval.
 * Kept in its own module so the opportunity API stays read-only.
 */
export interface ContractChoiceStore {
  getCandidate(id: string): Promise<ChoiceParent | null>;
  choose(o: { parentId: string; chooserId: string; contract: { expiry: string; strike: number; optionType: "CE" | "PE" }; levels: { entry: number; stopLoss: number; targets: number[] }; quote: { premium: number | null; bid: number | null; ask: number | null; asOf: string }; now: Date }): Promise<{ status: "CREATED"; candidateId: string } | { status: "PARENT_NOT_AVAILABLE" }>;
}
const OPTION_FILE = "owner-feed.option-quotes.json", KEY = /^([A-Z]{2,10}):([A-Z0-9&._-]{1,30}):(\d{4}-\d{2}-\d{2}):(\d+(?:\.\d+)?):(CE|PE)$/;
/** The owner feed's option quotes, read with the engines' own strict parser (a file they would refuse is not offered). null: no file, or one that does not parse. */
export function readQuotedOptions(dir: string | null): { rows: QuotedOption[]; asOf: string } | null {
  if (!dir) return null;
  let doc: Record<string, unknown>;
  try { doc = JSON.parse(readFileSync(join(dir, OPTION_FILE), "utf8")) as Record<string, unknown>; SNAPSHOT_SPECS.find((s) => s.kind === "option-quotes")?.parse(doc); } catch { return null; }
  const rows: QuotedOption[] = [], num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
  for (const [k, v] of Object.entries((doc["quotes"] ?? {}) as Record<string, Record<string, unknown>>)) {
    const m = KEY.exec(k); if (!m) continue;
    rows.push({ exchange: m[1] as string, underlying: m[2] as string, expiry: m[3] as string, strike: Number(m[4]), optionType: m[5] as "CE" | "PE", premium: num(v["premium"]), bid: num(v["bid"]), ask: num(v["ask"]), asOf: String(v["as_of"] ?? doc["as_of"]) });
  }
  return { rows, asOf: String(doc["as_of"]) };
}

export function registerContractChoiceRoutes(app: FastifyInstance, deps: { auth: AuthService; marketFeed?: MarketFeedScope; store: ContractChoiceStore; quoted: () => { rows: QuotedOption[]; asOf: string } | null; now?: () => Date }): void {
  const now = (): Date => (deps.now ?? (() => new Date()))();
  type Handler = (u: string, req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => Promise<unknown>;
  const route = (method: "GET" | "POST", path: string, perm: Permission, h: Handler): void => {
    app.route<{ Params: { id: string } }>({ method, url: path, handler: async (req, reply) => {
      try { const a = await deps.auth.authenticate(bearerSessionToken(req.headers.authorization)), u = ownerScope(a.principal); authorize(a.principal, perm, u); return await h(u, req, reply); }
      catch (e) { const { status, body: b } = toErrorBody(e); return reply.code(status).send(b); }
    } });
  };
  const get = (path: string, perm: Permission, h: Handler): void => route("GET", path, perm, h), post = (path: string, perm: Permission, h: Handler): void => route("POST", path, perm, h);
  const gate = (u: string): void => {
    const scope = deps.marketFeed;
    if (!scope || scope.mode !== "OWNER_ONLY") throw new PlatformError("CONFLICT", "no market feed owner is configured on this server", ["no_feed_owner"]);
    if (!mayUseMarketData(scope, u)) throw new PlatformError("FORBIDDEN", "market-derived data is licensed to another account", [NO_FEED_REASON]);
  };
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const parentOf = async (id: string): Promise<ChoiceParent> => { if (!UUID.test(id)) throw new PlatformError("VALIDATION", "invalid id", ["id:INVALID"]); const p = await deps.store.getCandidate(id); if (!p) throw new PlatformError("NOT_FOUND", "not found"); return p; };

  get("/opportunities/candidates/:id/contracts", "quant:read", async (u, req) => {
    query(req as never, []); gate(u); const p = await parentOf(req.params.id), t = now(), why = parentProblem(p, t), q = deps.quoted();
    return { candidateId: p.id, underlying: p.underlying, setupSide: p.side, optionType: allowedOptionType(p.side), available: why === null && !!q, reason: why ?? (q ? null : "no_option_data"), quotesAsOf: q?.asOf ?? null,
      contracts: why || !q ? [] : contractChoices(p, q.rows, t).slice(0, 200), note: "Only contracts the latest option-data press quoted, bought in the setup's direction. The levels you enter are premiums. The new candidate is researched, sized and decided like any other and still needs your approval." };
  });
  post("/opportunities/candidates/:id/contract", "quant:write", async (u, req, reply) => {
    const b = body(req as never, ["expiry", "strike", "optionType", "entry", "stopLoss", "targets"], ["expiry", "strike", "optionType", "entry", "stopLoss", "targets"]);
    // every field is type-checked before it is used: nothing here calls a method on a value the client sent
    const n = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
    if (typeof b["expiry"] !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(b["expiry"]) || !n(b["strike"]) || (b["optionType"] !== "CE" && b["optionType"] !== "PE")) throw new PlatformError("VALIDATION", "invalid contract", ["contract:INVALID"]);
    if (!n(b["entry"]) || !n(b["stopLoss"]) || !Array.isArray(b["targets"]) || b["targets"].length > 3 || !b["targets"].every(n)) throw new PlatformError("VALIDATION", "invalid levels", ["levels:INVALID"]);
    gate(u);
    const pick = { expiry: b["expiry"], strike: b["strike"], optionType: b["optionType"] as "CE" | "PE" }, levels = { entry: b["entry"], stopLoss: b["stopLoss"], targets: [...(b["targets"] as number[])] };
    const p = await parentOf(req.params.id), t = now(), q = deps.quoted();
    if (!q) throw new PlatformError("CONFLICT", "no option data has been read: press Refresh option data first", ["no_option_data"]);
    const problems = checkContractChoice(p, pick, levels, q.rows, t);
    if (problems.length) throw new PlatformError("VALIDATION", "the choice was refused", problems);
    const quote = q.rows.find((r) => r.underlying === p.underlying && r.expiry === pick.expiry && r.strike === pick.strike && r.optionType === pick.optionType) as QuotedOption;
    const r = await deps.store.choose({ parentId: p.id, chooserId: u, contract: pick, levels, quote: { premium: quote.premium, bid: quote.bid, ask: quote.ask, asOf: quote.asOf }, now: t });
    if (r.status !== "CREATED") throw new PlatformError("CONFLICT", "the candidate changed (expired, superseded or already given a contract); reload it", ["candidate_not_active"]);
    return reply.code(200).send({ candidateId: r.candidateId, parentCandidateId: p.id, contract: pick, levels: { ...levels, basis: "premium" }, note: "A new candidate: it is researched, evaluated and decided like any other, and needs your approval before any paper order." });
  });
}
