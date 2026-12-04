import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { serverSession } from "@/bff/handlers";
import { AccountPanel } from "@/components/AccountPanel";
import { DecisionsScreen } from "@/components/decisions/DecisionsScreen";
import { ApprovalCenterScreen } from "@/components/decisions/ApprovalCenterScreen";
import { PaperTradingScreen } from "@/components/control/PaperTradingScreen";
import { PortfolioScreen } from "@/components/control/PortfolioScreen";
import { CapitalRiskScreen } from "@/components/control/CapitalRiskScreen";
import { AdminSystemScreen } from "@/components/admin/AdminSystemScreen";
import { AdminUsersScreen } from "@/components/admin/AdminUsersScreen";
import { AdminAlertsScreen } from "@/components/admin/AdminAlertsScreen";
import { AdminAuditScreen } from "@/components/admin/AdminAuditScreen";
import { AdminDataSourcesScreen } from "@/components/admin/AdminDataSourcesScreen";
import { AdminObservabilityScreen } from "@/components/admin/AdminObservabilityScreen";
import { OperationsCentreScreen } from "@/components/ops/OperationsCentreScreen";
import { MessageLabelsScreen } from "@/components/admin/MessageLabelsScreen";
import { EmergencyPolicyScreen } from "@/components/admin/EmergencyPolicyScreen";
import { ManagementPolicyScreen } from "@/components/admin/ManagementPolicyScreen";
import { AlertsScreen } from "@/components/alerts/AlertsScreen";
import { DataProvidersScreen } from "@/components/providers/DataProvidersScreen";
import { AdminExpertsScreen } from "@/components/admin/AdminExpertsScreen";
import { AdminMarketplaceScreen } from "@/components/admin/AdminMarketplaceScreen";
import { AdminAiScreen } from "@/components/admin/AdminAiScreen";
import { AdminNewsApprovalsScreen } from "@/components/admin/AdminNewsApprovalsScreen";
import { IntegrationHubScreen } from "@/components/integrations/IntegrationHubScreen";
import { QuantLabScreen } from "@/components/quant/QuantLabScreen";
import { TelegramIntelligenceScreen } from "@/components/quant/TelegramIntelligenceScreen";
import { KnowledgeScreen } from "@/components/quant/KnowledgeScreen";
import { TelegramChannelsScreen } from "@/components/desk/TelegramChannelsScreen";
import { DataCentreScreen } from "@/components/quant/DataCentreScreen";
import { OpportunityValidationScreen, StrategyValidationScreen } from "@/components/quant/ValidationScreens";
import { DegradationAlertsScreen, LearningScreen } from "@/components/quant/LearningScreens";
import { OptionsCoverageScreen } from "@/components/quant/OptionsCoverageScreen";
import { AdminPlatformDataScreen } from "@/components/admin/AdminPlatformDataScreen";
import { SettingsScreen } from "@/components/settings/SettingsScreen";
import { PerformanceScreen } from "@/components/performance/PerformanceScreen";
import { WhatIfScreen } from "@/components/performance/WhatIfScreen";
import { PlaybooksScreen } from "@/components/strategies/PlaybooksScreen";
import { InsightsScreen } from "@/components/insights/InsightsScreen";
import { MarketScreen } from "@/components/desk/MarketScreen";
import { ResearchExplorer } from "@/components/research/ResearchExplorer";
import { OpportunitiesScreen } from "@/components/desk/OpportunitiesScreen";
import { OverviewScreen } from "@/components/desk/OverviewScreen";
import { BlockedPanel } from "@/components/ScreenFoundation";
import { TraderManagementScreen } from "@/components/admin/TraderManagementScreen";
import { DistributionScreen } from "@/components/admin/DistributionScreen";
import { SignalsScreen } from "@/components/signals/SignalsScreen";
import { LearnScreen } from "@/components/learn/LearnScreen";
import { canView, findScreen, landingFor } from "@/nav/registry";
import { UI_COOKIE, parseUiMode } from "@/lib/uiMode";
import { terminalScreen } from "@/terminal/screens";

export default async function ScreenPage({ params }: { params: Promise<{ slug?: string[] }> }) {
  const path = `/${((await params).slug ?? []).join("/")}`, screen = findScreen(path);
  if (!screen) notFound();
  const s = await serverSession((await headers()).get("cookie"));
  if (!("user" in s)) redirect("/login?expired=1");
  const role = s.user.role;
  // An ADMIN has no private permission, so the Overview is not theirs: send them to their own landing page. Any other mismatch shows an explicit panel.
  if (screen.path === "/" && role === "ADMIN") redirect(landingFor(role));
  if (!canView(role, screen)) return <BlockedPanel role={role} screen={screen} />;
  // Final rebuild (Dec 2026): a rebuilt terminal screen when this browser uses the terminal interface; screens not rebuilt yet fall through to their classic version.
  if (parseUiMode((await cookies()).get(UI_COOKIE)?.value) === "terminal") { const T = terminalScreen(screen.path, role); if (T) return <T user={s.user} path={screen.path} />; }
  if (screen.path === "/account") return <AccountPanel user={s.user} />;
  if (screen.path === "/settings") return <SettingsScreen user={s.user} />;
  if (screen.path === "/") return <OverviewScreen user={s.user} />;
  if (screen.path === "/market") return <MarketScreen />;
  if (screen.path === "/insights") return <InsightsScreen />;
  if (screen.path === "/research") return <ResearchExplorer />;
  if (screen.path === "/portfolio") return <PortfolioScreen />;
  if (screen.path === "/capital-risk") return <CapitalRiskScreen />;
  if (screen.path === "/admin/system") return <AdminSystemScreen />;
  if (screen.path === "/admin/users") return <AdminUsersScreen />;
  if (screen.path === "/admin/traders") return <TraderManagementScreen />;
  if (screen.path === "/admin/distribution") return <DistributionScreen />;
  if (screen.path === "/signals") return <SignalsScreen />;
  if (screen.path === "/learn") return <LearnScreen />;
  if (screen.path === "/admin/alerts") return <AdminAlertsScreen userId={s.user.id} />;
  if (screen.path === "/admin/observability") return <AdminObservabilityScreen />;
  if (screen.path === "/admin/operations") return <OperationsCentreScreen />;
  if (screen.path === "/admin/message-labels") return <MessageLabelsScreen />; // Phase 9 step 32 (TG-10)
  if (screen.path === "/admin/emergency-policy") return <EmergencyPolicyScreen />; // Phase 9 step 37 (EX-12)
  if (screen.path === "/admin/management-policy") return <ManagementPolicyScreen />; // Phase 9 step 38 (EX-06, RE-06)
  if (screen.path === "/admin/audit") return <AdminAuditScreen />;
  if (screen.path === "/admin/data-sources") return <AdminDataSourcesScreen />;
  if (screen.path === "/admin/experts") return <AdminExpertsScreen />;
  if (screen.path === "/admin/marketplace") return <AdminMarketplaceScreen />;
  if (screen.path === "/admin/ai") return <AdminAiScreen />;
  if (screen.path === "/admin/news-approvals") return <AdminNewsApprovalsScreen />;
  if (screen.path === "/integrations") return <IntegrationHubScreen role={role} />;
  if (screen.path === "/quant") return <QuantLabScreen />;
  if (screen.path === "/quant/signals") return <TelegramIntelligenceScreen />;
  if (screen.path === "/quant/knowledge") return <KnowledgeScreen />;
  if (screen.path === "/channels") return <TelegramChannelsScreen />;
  if (screen.path === "/quant/data") return <DataCentreScreen />;
  if (screen.path === "/quant/validation") return <StrategyValidationScreen />;
  if (screen.path === "/quant/opportunities") return <OpportunityValidationScreen />;
  if (screen.path === "/quant/learning") return <LearningScreen />;
  if (screen.path === "/quant/alerts") return <DegradationAlertsScreen />;
  if (screen.path === "/quant/options") return <OptionsCoverageScreen />;
  if (screen.path === "/admin/datasets") return <AdminPlatformDataScreen />;
  if (screen.path === "/providers") return <DataProvidersScreen />;
  if (screen.path === "/alerts") return <AlertsScreen userId={s.user.id} />;
  if (screen.path === "/paper") return <PaperTradingScreen />;
  if (screen.path === "/performance") return <PerformanceScreen />;
  if (screen.path === "/what-if") return <WhatIfScreen />; // Phase 9 step 30: hypothetical results, a screen of their own
  if (screen.path === "/decisions") return <DecisionsScreen />;
  if (screen.path === "/approvals") return <ApprovalCenterScreen />;
  if (screen.path === "/strategies") return <PlaybooksScreen role={role} />;
  if (screen.path === "/opportunities") return <OpportunitiesScreen />;
  notFound(); // Phase C (FE-16): every registry screen is mapped above (src/nav/registry.test.ts checks it); an unmapped one is a 404, never a placeholder
}
