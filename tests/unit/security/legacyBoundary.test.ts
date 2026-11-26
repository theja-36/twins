/**
 * R2-B legacy pipeline boundary (static). The single-operator "book" of the legacy pipeline (classification B in docs/twins/R2_LEGACY_PIPELINE_REMEDIATION.md: risk decisions sized against the one platform
 * capital, the operator's approvals and approval cards, the legacy paper trades / events / outcomes, the approval bot's claim reviews) is reachable ONLY through platform modules registered with the shared
 * service key, never through a session (trader / admin) route and never through a database store. This test fails when a new reference appears outside that boundary.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { BROWSER_ROUTES } from "../../../packages/api-contracts/src/index";

const ROOT = process.cwd();
const OPERATOR_BOOK = ["risk_decisions", "risk_approvals", "risk_approval_cards", "paper_trades", "paper_trade_events", "paper_outcomes", "claim_reviews", "claim_review_cards", "approval_bot_events", "approval_bot_state",
  // the legacy engine around that book: agent runs on legacy risk decisions, their shadow observations, and the breaker / loss ledger sized against the one platform capital
  "agent_orchestrator_runs", "agent_orchestrator_syntheses", "agent_runs", "agent_findings", "agent_evidence_references", "shadow_observations", "loss_events", "circuit_breaker_events"];
const IDENTS = ["riskDecisions", "riskApprovals", "riskApprovalCards", "paperTrades", "paperTradeEvents", "paperOutcomes", "claimReviews", "claimReviewCards", "agentOrchestratorRuns", "agentOrchestratorSyntheses", "agentRuns", "agentFindings", "agentEvidenceReferences", "shadowObservations", "lossEvents", "circuitBreakerEvents"];
const REF = new RegExp(`\\b(${OPERATOR_BOOK.join("|")})\\b|schema\\.(${IDENTS.join("|")})\\b`);
/** The platform (service-key) modules that may read the operator book, with the register function that index.ts must wire to the bearer check. */
const PLATFORM: Record<string, string> = { "apps/api/src/agentsApi.ts": "registerAgentsRoutes", "apps/api/src/liveApi.ts": "registerLiveRoutes", "apps/api/src/notificationsApi.ts": "registerNotificationsRoutes" };
const files = (dir: string): string[] => readdirSync(join(ROOT, dir)).flatMap((n) => { const p = join(dir, n); return statSync(join(ROOT, p)).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) && !/\.test\./.test(n) ? [p] : []; });
const read = (p: string): string => readFileSync(join(ROOT, p), "utf8");
const index = read("apps/api/src/index.ts");

describe("operator-book tables stay behind the service-key boundary", () => {
  it("in the API, only the reviewed platform modules reference them", () => {
    const hits = files("apps/api/src").filter((f) => REF.test(read(f))).map((f) => relative(ROOT, join(ROOT, f))).sort();
    expect(hits).toEqual(Object.keys(PLATFORM).sort());
  });
  it("each of those modules is registered with the shared service-key check, never with a session", () => {
    for (const [file, fn] of Object.entries(PLATFORM)) {
      expect(index, file).toMatch(new RegExp(`${fn}\\(app, \\{ db: platformDb,[^}]*authorized: checkBearerToken`)); // R2 closure D-R2-1: and on the platform role's pool
      expect(read(file), file).not.toMatch(/AuthService|bearerSessionToken|registerUserRoutes/);
    }
  });
  it("no database store (the layer every session route reads through) references them", () => {
    expect(files("packages/database/src/stores").filter((f) => REF.test(read(f)))).toEqual([]);
  });
  it("the legacy risk / paper packages are used by the API only in platform modules, the admin paper switch, and the bearer half of intelligenceApi", () => {
    const users = files("apps/api/src").filter((f) => /from "@twins\/(paper|risk)"/.test(read(f))).sort();
    expect(users).toEqual(["apps/api/src/adminApi.ts", "apps/api/src/index.ts", "apps/api/src/intelligenceApi.ts", "apps/api/src/liveApi.ts", "apps/api/src/paperApi.ts", "apps/api/src/riskApi.ts", "apps/api/src/systemApi.ts"]);
    expect(read("apps/api/src/adminApi.ts").match(/import \{([^}]*)\} from "@twins\/paper"/)?.[1]?.split(",").map((s) => s.trim()).sort()).toEqual(["getPaperSwitch", "loadPaperConfig", "setPaperSwitch"]); // the platform paper switch only
    const intel = read("apps/api/src/intelligenceApi.ts"), split = intel.indexOf("export function registerHistoryIntelRoutes");
    expect(split).toBeGreaterThan(0); expect(intel.slice(split)).not.toMatch(/getRiskDecision|intelligenceOf|isIntelligenceValid/); // the session half never reads a legacy risk decision
    for (const fn of ["registerPaperRoutes", "registerRiskRoutes", "registerSystemRoutes", "registerIntelligenceRoutes"]) expect(index, fn).toMatch(new RegExp(`${fn}\\(app, \\{ db: platformDb,[^}]*authorized: checkBearerToken`));
    expect(index).toMatch(/registerAdminRoutes\(app, \{ db: platformDb, adminAuthorized/);
    expect(index).toMatch(/notifications: async \(limit\) => \(\{ \.\.\.\(await collectNotifications\(platformDb, limit\)\)/); // the admin SESSION's legacy feed reads through the platform role too
    expect(index).not.toMatch(/collectNotifications\(db[,)]/);
  });
  it("the browser catalogue exposes no legacy platform path", () => {
    for (const r of BROWSER_ROUTES) expect(r.path, r.id).not.toMatch(/^\/(paper\/|notifications|signals\/|options-claims|agents\/status|risk\/decisions|telegram\/|market\/)/);
  });
});
