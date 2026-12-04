"use client";
/**
 * Research (terminal), SHARED by ADMIN and TRADER. Replaces seven classic screens: Research packages (/research), Quant lab (/quant), Strategy validation (/quant/validation), Opportunity
 * validation (/quant/opportunities), Learning (/quant/learning), Degradation alerts (/quant/alerts) and Learning & Insights (/insights). Every tab is filtered with `canView` from
 * src/nav/registry.ts, so a role never sees (or links to) a tab it may not open; the backend decides every request regardless. Same hooks, mutations and bodies as the classic screens.
 * Research only: nothing here can place, size or approve a trade, and nothing changes risk, execution, paper or live behaviour.
 */
import "./research.css";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { PublicUser } from "@twins/api-contracts";
import { canView, findScreen } from "@/nav/registry";
import { Badge, EmptyState, PageHeader, TabPanel, Tabs } from "@/ds/components";
import { PackagesTab } from "./PackagesTab";
import { QuantLabTab } from "./QuantLabTab";
import { OpportunityValidationTab, StrategyValidationTab } from "./ValidationTabs";
import { DegradationAlertsTab, LearningTab } from "./LearningTabs";
import { InsightsTab } from "./InsightsTab";

export const PATHS = ["/research", "/quant", "/quant/validation", "/quant/opportunities", "/quant/learning", "/quant/alerts", "/insights"];
type Tab = "packages" | "lab" | "validation" | "opportunities" | "learning" | "alerts" | "insights";
/** FE-16: the former quant PAIRS are merged into one tab each (Validation: strategies and opportunities; Learning: paper results and degradation alerts). Each former path still opens
 * its own view inside the merged tab, so links and the URL keep working; a merged tab whose role may open only one view shows no inner switch. */
type Group = "g-packages" | "g-lab" | "g-validation" | "g-learning" | "g-insights";
const GROUP_LABEL: Record<Group, string> = { "g-packages": "Research packages", "g-lab": "Quant lab", "g-validation": "Validation", "g-learning": "Learning", "g-insights": "Insights" };
const TABS: ReadonlyArray<{ id: Tab; label: string; path: string; group: Group; subtitle: string }> = [
  { id: "packages", label: "Research packages", path: "/research", group: "g-packages", subtitle: "Research packages behind each candidate: agent verdicts, contradictions and evidence. Evidence only; research never approves." },
  { id: "lab", label: "Quant lab", path: "/quant", group: "g-lab", subtitle: "Study history, record hypotheses, backtest with realistic costs and read the validation. Nothing here trades." },
  { id: "validation", label: "Strategy validation", path: "/quant/validation", group: "g-validation", subtitle: "Whether each research strategy cleared the published gates, criterion by criterion. Only you can approve a validated strategy for paper." },
  { id: "opportunities", label: "Opportunity validation", path: "/quant/opportunities", group: "g-validation", subtitle: "Why each independently found opportunity is eligible for paper, or stays research-only." },
  { id: "learning", label: "Paper results against validation", path: "/quant/learning", group: "g-learning", subtitle: "Closed paper trades judged against what each strategy version's validation showed." },
  { id: "alerts", label: "Degradation alerts", path: "/quant/alerts", group: "g-learning", subtitle: "When a strategy's paper results fall measurably short of its validation. A proposal changes nothing until you decide." },
  { id: "insights", label: "Insights", path: "/insights", group: "g-insights", subtitle: "What your recorded evidence teaches: performance, data quality, drift and calibration. Advisory only." },
];

/** The tabs this role may open, in order (exactly the registry's `canView`). */
export function tabsFor(role: PublicUser["role"]): typeof TABS[number][] { return TABS.filter((t) => { const s = findScreen(t.path); return !!s && canView(role, s); }); }
/** The tab a path opens; an unknown or forbidden path falls back to the role's landing tab (TRADER: Quant lab, ADMIN: Research packages), then to the first visible tab. */
export function tabFor(role: PublicUser["role"], path: string): Tab | null {
  const visible = tabsFor(role), hit = visible.find((t) => t.path === path);
  if (hit) return hit.id;
  const landing: Tab = role === "TRADER" ? "lab" : "packages";
  return visible.find((t) => t.id === landing)?.id ?? visible[0]?.id ?? null;
}

export function ResearchArea({ user, path }: { user: PublicUser; path: string }) {
  const router = useRouter(), visible = tabsFor(user.role), [tab, setTab] = useState<Tab | null>(() => tabFor(user.role, path));
  useEffect(() => { setTab(tabFor(user.role, path)); }, [user.role, path]);
  const cur = visible.find((t) => t.id === tab) ?? null;
  const go = (t: Tab) => { const x = visible.find((y) => y.id === t); if (!x) return; setTab(t); router.replace(x.path); };
  const canAlerts = visible.some((t) => t.id === "alerts");
  const groups = [...new Set(visible.map((t) => t.group))], members = cur ? visible.filter((t) => t.group === cur.group) : [];
  const goGroup = (g: Group) => { const first = visible.find((t) => t.group === g); if (first) go(first.id); };
  return (
    <>
      <PageHeader title="Research" subtitle={cur?.subtitle ?? "Research, quant and learning tools."} meta={<span className="ds-status"><Badge tone="info">Research only</Badge>{user.role === "TRADER" && <Badge tone="info">Paper trading only</Badge>}</span>} />
      {!cur ? <EmptyState title="No research tool is available to your role">Your role holds none of the permissions these tools need. Nothing was loaded.</EmptyState> : <>
        <Tabs<Group> label="Research sections" value={cur.group} onChange={goGroup} tabs={groups.map((g) => ({ id: g, label: GROUP_LABEL[g] }))} />
        <TabPanel id={cur.group}>
          {members.length > 1 ? <div className="ds-grid">
            <Tabs<Tab> label={`${GROUP_LABEL[cur.group]} views`} value={cur.id} onChange={go} tabs={members.map((t) => ({ id: t.id, label: t.label }))} />
            <TabPanel id={cur.id}><Section id={cur.id} user={user} onAlerts={canAlerts ? () => go("alerts") : null} /></TabPanel>
          </div> : <Section id={cur.id} user={user} onAlerts={canAlerts ? () => go("alerts") : null} />}
        </TabPanel>
      </>}
    </>
  );
}

function Section({ id, user, onAlerts }: { id: Tab; user: PublicUser; onAlerts: (() => void) | null }) {
  switch (id) {
    case "packages": return <PackagesTab />;
    case "lab": return <QuantLabTab user={user} />;
    case "validation": return <StrategyValidationTab />;
    case "opportunities": return <OpportunityValidationTab />;
    case "learning": return <LearningTab onAlerts={onAlerts} />;
    case "alerts": return <DegradationAlertsTab />;
    case "insights": return <InsightsTab />;
  }
}
