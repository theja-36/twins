"use client";
/**
 * TRADER · Performance (terminal). Tabs: Results (/performance, classic PerformanceScreen), What if (/what-if, classic WhatIfScreen: HYPOTHETICAL, never mixed with results) and Learn
 * (/learn, classic LearnScreen). The integrator may also route a trader's /insights here: the Insights tab (classic InsightsScreen) then appears, either because the path is /insights or
 * because `includeInsights` is set. Tab from `path`; a change replaces the URL (keeping `?account=`). Every tab is filtered with `canView` from the registry.
 */
import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { PublicUser } from "@twins/api-contracts";
import { canView, findScreen } from "@/nav/registry";
import { Badge, PageHeader, PermissionState, TabPanel, Tabs } from "@/ds/components";
import { ResultsTab, InsightsTab } from "./ResultsTab";
import { WhatIfTab } from "./WhatIfTab";
import { LearnTab } from "./LearnTab";

export { InsightsTab };
const TABS = [
  { id: "results", label: "Results", path: "/performance", sub: "What your paper trades achieved: outcomes, strategies and decisions. Read-only." },
  { id: "what-if", label: "What if", path: "/what-if", sub: "What the plans you did not take would have done on the bars that followed. Hypothetical: this is not your performance." },
  { id: "insights", label: "Insights", path: "/insights", sub: "What your recorded evidence teaches: performance, data quality, drift and calibration. Advisory only." },
  { id: "learn", label: "Learn", path: "/learn", sub: "The ideas behind every TWINS screen, and how TWINS applies each one to your own recommendations." },
] as const;
type TabId = (typeof TABS)[number]["id"];
export const PATHS: string[] = ["/performance", "/what-if", "/learn"];

export function PerformanceArea({ user, path, includeInsights = false }: { user: PublicUser; path: string; includeInsights?: boolean }) {
  const router = useRouter(), params = useSearchParams();
  const allowed = TABS.filter((t) => (t.id !== "insights" || includeInsights || path === "/insights") && (() => { const s = findScreen(t.path); return !!s && canView(user.role, s); })());
  const fromPath = (allowed.find((t) => t.path === path) ?? allowed[0])?.id;
  const [tab, setTab] = useState<TabId | undefined>(fromPath);
  useEffect(() => { setTab(fromPath); }, [fromPath]);
  if (!tab || allowed.length === 0) return <PermissionState what="Performance" />;
  const cur = allowed.find((t) => t.id === tab) ?? allowed[0];
  if (!cur) return <PermissionState what="Performance" />;
  const change = (id: TabId) => { const t = allowed.find((x) => x.id === id); if (!t) return; setTab(id); const acct = params?.get("account"); router.replace(acct ? `${t.path}?account=${encodeURIComponent(acct)}` : t.path); };
  return (
    <>
      <PageHeader title={cur.id === "what-if" ? "What if: decisions not taken" : "Performance"} subtitle={cur.sub}
        meta={<span className="ds-status">{cur.id === "what-if" ? <Badge tone="warn">Hypothetical</Badge> : cur.id === "learn" ? <Badge>Teaching content · not advice</Badge> : <Badge tone="info">Paper trading only</Badge>}</span>} />
      <Tabs label="Performance" value={cur.id} onChange={change} tabs={allowed.map((t) => ({ id: t.id, label: t.label }))} />
      <TabPanel id={cur.id}>
        {cur.id === "results" && <ResultsTab />}
        {cur.id === "what-if" && <WhatIfTab />}
        {cur.id === "insights" && <InsightsTab />}
        {cur.id === "learn" && <LearnTab user={user} />}
      </TabPanel>
    </>
  );
}
