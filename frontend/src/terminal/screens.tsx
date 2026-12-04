/**
 * Terminal screens by registered path (final rebuild). Each area maps its own path and the paths it absorbs (src/terminal/nav.ts) to one component, which opens on the
 * matching tab. Shared paths resolve by role (an ADMIN's /settings is System & Audit, a TRADER's is Account & Risk). Permissions are still decided by the page's
 * `canView` check BEFORE this map is consulted, and every area filters its own tabs with `canView`. A path not mapped here renders its classic screen in the terminal frame.
 */
import type { ComponentType } from "react";
import type { PublicUser, Role } from "@twins/api-contracts";
import { CommandCentre } from "./areas/admin/CommandCentre";
import { TraderOverview } from "./areas/trader/TraderOverview";
import { IntelligenceArea } from "./areas/intelligence/Intelligence";
import { OpportunitiesArea } from "./areas/opportunities/OpportunitiesArea";
import { ResearchArea } from "./areas/research/ResearchArea";
import { DecisionsArea } from "./areas/decisions/DecisionsArea";
import { TradersArea } from "./areas/traders/TradersArea";
import { SystemArea } from "./areas/system/SystemArea";
import { IntegrationsArea } from "./areas/integrations/Integrations";
import { AgentsArea } from "./areas/agents/AgentsArea";
import { SignalsArea } from "./areas/signals/SignalsArea";
import { ApprovalsArea } from "./areas/approvals/ApprovalsArea";
import { TradingArea } from "./areas/trading/TradingArea";
import { PerformanceArea } from "./areas/performance/PerformanceArea";
import { AccountArea } from "./areas/account/AccountArea";

/**
 * Paths per area. Kept HERE as literals because this module runs on the server: a server component that imports a plain value from a "use client" module receives
 * a client reference, not the array. `screens.test.ts` asserts each list equals the area's own exported `PATHS`, so they cannot drift.
 */
export const AREA_PATHS = {
  INTELLIGENCE: ["/market", "/channels", "/quant/signals", "/quant/knowledge", "/admin/message-labels"],
  OPPORTUNITIES: ["/opportunities"],
  RESEARCH: ["/research", "/quant", "/quant/validation", "/quant/opportunities", "/quant/learning", "/quant/alerts", "/insights"],
  DECISIONS: ["/strategies", "/admin/distribution", "/admin/emergency-policy", "/admin/management-policy"],
  TRADERS: ["/admin/traders", "/admin/users"],
  SYSTEM: ["/admin/audit", "/settings", "/account"],
  INTEGRATIONS: ["/integrations", "/providers", "/admin/data-sources", "/admin/news-approvals", "/admin/experts", "/admin/marketplace", "/admin/datasets", "/quant/options", "/quant/data"],
  AGENTS: ["/admin/ai"],
  SIGNALS: ["/signals"],
  APPROVALS: ["/approvals", "/decisions"],
  TRADING: ["/paper", "/portfolio"],
  PERFORMANCE: ["/performance", "/what-if", "/learn"],
  ACCOUNT: ["/capital-risk", "/settings", "/account", "/alerts"],
} as const;
const { INTELLIGENCE, OPPORTUNITIES, RESEARCH, DECISIONS, TRADERS, SYSTEM, INTEGRATIONS, AGENTS, SIGNALS, APPROVALS, TRADING, PERFORMANCE, ACCOUNT } = AREA_PATHS;

export type TerminalScreen = ComponentType<{ user: PublicUser; path: string }>;
const COMMAND = ["/admin/operations", "/admin/system", "/admin/observability", "/admin/alerts"];

function map(entries: Array<[readonly string[], TerminalScreen]>): Record<string, TerminalScreen> {
  const m: Record<string, TerminalScreen> = {};
  for (const [paths, C] of entries) for (const p of paths) m[p] = C;
  return m;
}
/** Shared by both roles (later entries win). */
const COMMON = map([[RESEARCH, ResearchArea], [INTEGRATIONS, IntegrationsArea], [SIGNALS, SignalsArea], [APPROVALS, ApprovalsArea], [TRADING, TradingArea], [PERFORMANCE, PerformanceArea]]);
const BY_ROLE: Record<Role, Record<string, TerminalScreen>> = {
  ADMIN: { ...COMMON, ...map([[COMMAND, CommandCentre], [["/alerts"], CommandCentre], [INTELLIGENCE, IntelligenceArea], [OPPORTUNITIES, OpportunitiesArea], [DECISIONS, DecisionsArea], [TRADERS, TradersArea], [AGENTS, AgentsArea], [SYSTEM, SystemArea]]) },
  TRADER: { ...COMMON, ...map([[["/"], TraderOverview], [["/insights"], PerformanceArea], [ACCOUNT, AccountArea]]) },
} as Record<Role, Record<string, TerminalScreen>>;

export function terminalScreen(path: string, role: Role): TerminalScreen | null { return BY_ROLE[role]?.[path] ?? null; }
/** Every path that has a terminal screen for this role (used by the route-coverage test). */
export function terminalPaths(role: Role): string[] { return Object.keys(BY_ROLE[role] ?? {}); }
