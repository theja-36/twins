/**
 * Path → screen for the rebuilt interface (docs/final-audit/REBUILD_PLAN.md route map). The role gate has already passed when this is consulted (app/(app)/[[...slug]]/page.tsx).
 * Shared paths resolve by role (an ADMIN's /settings is System, a TRADER's is Account). Each destination opens on the section its path names.
 */
import type { ComponentType } from "react";
import type { PublicUser, Role } from "@twins/api-contracts";
import { TraderToday } from "./trader/Today";
import { SignalsScreen } from "./trader/Signals";
import { TradesScreen } from "./trader/Trades";
import { ResultsScreen } from "./trader/Results";
import { AccountScreen } from "./trader/Account";
import { DashboardScreen } from "./admin/Dashboard";
import { ReviewScreen } from "./admin/Review";
import { TradersScreen } from "./admin/Traders";
import { RulesScreen } from "./admin/Rules";
import { ConnectionsScreen } from "./admin/Connections";
import { MarketScreen } from "./admin/Market";
import { ResearchScreen } from "./admin/Research";
import { AiScreen } from "./admin/Ai";
import { SystemScreen } from "./admin/System";
import { KiteSignInScreen } from "./admin/KiteSignIn";
import { SignalHistoryScreen } from "./admin/SignalHistory";

export type Screen = ComponentType<{ user: PublicUser; path: string }>;
const TRADER: Array<[string[], Screen]> = [
  // 6 Dec 2026: five places. "/live" (live at the trader's own broker) is a section of Positions and "/brokers" (broker and live trading) a section of Account; both addresses stay.
  [["/"], TraderToday], [["/signals", "/approvals", "/decisions"], SignalsScreen], [["/paper", "/portfolio", "/live"], TradesScreen],
  [["/performance", "/what-if", "/insights", "/learn"], ResultsScreen], [["/capital-risk", "/brokers", "/settings", "/account", "/alerts", "/integrations"], AccountScreen],
];
const ADMIN: Array<[string[], Screen]> = [
  [["/admin/operations", "/admin/system", "/admin/observability", "/admin/alerts", "/alerts"], DashboardScreen], [["/opportunities", "/admin/distribution"], ReviewScreen], [["/admin/traders", "/admin/users"], TradersScreen],
  [["/strategies", "/admin/emergency-policy", "/admin/management-policy"], RulesScreen],
  [["/integrations", "/providers", "/admin/data-sources", "/admin/news-approvals", "/quant/data"], ConnectionsScreen],
  [["/market", "/channels", "/quant/signals", "/quant/knowledge", "/admin/message-labels"], MarketScreen],
  [["/research", "/quant", "/quant/validation", "/quant/opportunities", "/quant/learning", "/quant/alerts", "/insights"], ResearchScreen],
  [["/admin/ai"], AiScreen], [["/admin/signal-history"], SignalHistoryScreen], [["/integrations/kite/sign-in"], KiteSignInScreen], [["/admin/audit", "/settings", "/account"], SystemScreen],
];
const build = (rows: Array<[string[], Screen]>): Map<string, Screen> => new Map(rows.flatMap(([ps, s]) => ps.map((p) => [p, s] as const)));
const BY_ROLE: Record<Role, Map<string, Screen>> = { TRADER: build(TRADER), ADMIN: build(ADMIN) } as Record<Role, Map<string, Screen>>;
export const screenFor = (path: string, role: Role): Screen | null => BY_ROLE[role]?.get(path) ?? null;
