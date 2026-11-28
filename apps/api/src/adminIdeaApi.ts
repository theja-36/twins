import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { PlatformError, toErrorBody } from "@twins/types";
import type { AuthService } from "@twins/auth";
import type { OhlcProvider, OhlcSeries } from "@twins/agents";
import { ohlcProblem } from "@twins/agents";
import { evaluateAdminIdea, parseAdminIdea, type ActivePeer, type OpportunityConfig } from "@twins/opportunity";
import type { AdminIdeaInsert } from "@twins/database";
import { NO_FEED_REASON, mayUseMarketData, type MarketFeedScope } from "@twins/shared";
import { requireAdmin, requireSession } from "./authApi.js";
import { body } from "./userApi.js";

/**
 * Phase 7 step 9, GR-04: an ADMINISTRATOR'S IDEA, the third candidate origin (ADMIN_IDEA), kept apart from Telegram claims and the scanner's own discovery.
 *   POST /admin/opportunities/ideas   an ADMIN session only (a TRADER gets 403), and only the feed owner when a feed owner is configured (D3), because candidates are market-derived data.
 * The idea passes the same level rules and, when the feed's bars are fresh, the same structure screen as a scanner candidate (evaluateAdminIdea); the runtime safety state (kill switch, intake controls)
 * is checked first, as for a scan. It then exists as a NEW candidate and goes through the same revalidation, research and risk preflight. Every attempt is audited: a created idea with its candidate,
 * a refused one with the rule codes it broke. Nothing here sizes, approves, distributes or orders anything, and the idea is not ranked.
 */
export interface AdminIdeaStore {
  activePeers(): Promise<ActivePeer[]>;
  insert(d: AdminIdeaInsert): Promise<{ status: "CREATED" | "DUPLICATE"; candidateId: string }>;
  refused(o: { authorUserId: string; underlying: string | null; side: string | null; problems: readonly string[] }): Promise<void>;
}
export interface AdminIdeaDeps {
  auth: AuthService; store: AdminIdeaStore; config: OpportunityConfig; ohlc: OhlcProvider | null; marketFeed?: MarketFeedScope;
  /** The runtime safety state; refuses with code `safety_refused`. */
  refuse: (operation: string) => Promise<void>;
  now?: () => Date;
}
const FIELDS = ["underlying", "exchange", "side", "entryKind", "entryLow", "entryHigh", "stopLoss", "targets", "invalidationPrice", "invalidationCondition", "thesis", "timeframe", "ttlMinutes", "family"];
const REQUIRED = ["underlying", "side", "entryKind", "entryLow", "entryHigh", "stopLoss", "targets", "invalidationPrice", "invalidationCondition", "thesis", "timeframe", "ttlMinutes"];

/** The feed's series for one instrument when it is usable now: valid, the right symbol and fresh by the scanner's own bar-age limit. Otherwise null with the reason. Reads the local feed file only. */
async function freshSeries(ohlc: OhlcProvider | null, exchange: string, symbol: string, now: Date, maxBarAgeMinutes: number): Promise<{ series: OhlcSeries | null; problem: string | null }> {
  if (!ohlc) return { series: null, problem: "no market feed is configured" };
  let s: OhlcSeries | null;
  try { s = await ohlc.candles({ market: exchange, symbol, limit: 250, to: new Date(now.getTime() + 5 * 60_000).toISOString() }); } catch { return { series: null, problem: "the market feed could not be read" }; }
  if (!s || s.bars.length === 0) return { series: null, problem: "the feed has no bars for this instrument" };
  if (ohlcProblem(s) !== null || String(s.symbol).toUpperCase() !== symbol) return { series: null, problem: "the feed's bars for this instrument are malformed" };
  const ageMin = (now.getTime() - Date.parse(s.bars.at(-1)?.t ?? "")) / 60_000 - s.intervalSeconds / 60;
  if (ageMin > maxBarAgeMinutes) return { series: null, problem: `the feed's bars are stale (${Math.round(ageMin)} minutes after the last bar closed)` };
  return { series: s, problem: null };
}

export function registerAdminIdeaRoutes(app: FastifyInstance, deps: AdminIdeaDeps): void {
  const now = deps.now ?? (() => new Date());
  app.post("/admin/opportunities/ideas", async (req: FastifyRequest, reply: FastifyReply) => {
    try {
      const p = requireAdmin(await requireSession(deps.auth, req));
      if (p.kind !== "user") throw new PlatformError("FORBIDDEN", "not permitted");
      const author: string = p.userId;
      if (deps.marketFeed && !mayUseMarketData(deps.marketFeed, author)) throw new PlatformError("FORBIDDEN", "market-derived data is licensed to another account", [NO_FEED_REASON]);
      const b = body(req as never, FIELDS, REQUIRED);
      const parsed = parseAdminIdea(b);
      if (!parsed.ok) throw new PlatformError("VALIDATION", "the idea is incomplete or malformed", parsed.problems);
      try { await deps.refuse("opportunity.admin_idea"); } catch (e) {
        if ((e as { code?: unknown }).code === "safety_refused") throw new PlatformError("CONFLICT", "the runtime safety state refuses new candidates now", ["safety_refused"]);
        throw e;
      }
      const t = now(), i = parsed.idea, own = await freshSeries(deps.ohlc, i.exchange, i.underlying, t, deps.config.maxBarAgeMinutes);
      const active = (await deps.store.activePeers()).filter((x) => x.underlying !== i.underlying);
      const peers = new Map<string, OhlcSeries>();
      if (own.series) for (const x of active.slice(0, 50)) { if (peers.has(x.underlying)) continue; const s = await freshSeries(deps.ohlc, i.exchange, x.underlying, t, deps.config.maxBarAgeMinutes); if (s.series) peers.set(x.underlying, s.series); }
      const r = evaluateAdminIdea(i, { authorUserId: author, now: t, config: deps.config, market: { series: own.series, seriesProblem: own.problem, peers, active } });
      if (!r.ok) {
        await deps.store.refused({ authorUserId: author, underlying: i.underlying, side: i.side, problems: r.problems });
        throw new PlatformError("VALIDATION", "the idea was refused by the same rules as any candidate", r.problems);
      }
      const d = r.draft;
      const out = await deps.store.insert({ ...d, dataSource: deps.config.dataSource, correlationId: randomUUID() });
      return reply.code(200).send({
        state: out.status, candidateId: out.candidateId, origin: "ADMIN_IDEA", validationStatus: d.validationStatus, missingInformation: d.missingInformation,
        structureChecked: own.series !== null, structureReason: own.problem,
        note: out.status === "DUPLICATE" ? "You submitted the same idea today: nothing new was created." : "A NEW candidate of origin Admin idea. It is revalidated, researched and risk-checked like any other, and nothing is approved or ordered.",
      });
    } catch (e) { const { status, body: x } = toErrorBody(e); return reply.code(status).send(x); }
  });
}
