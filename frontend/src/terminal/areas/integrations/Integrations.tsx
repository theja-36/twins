"use client";
/**
 * Integrations (terminal), ROLE-AWARE. One area for every external connection and every shared data feed: the Integration Hub (your own connections), Data providers, Data sources,
 * News approvals, Integration experts, Marketplace review, Platform datasets, Options coverage and the Historical data centre. Each tab is shown only when `canView` allows its former
 * route for this role (src/nav/registry.ts), so a TRADER sees their own hub (their own Zerodha account, read-only) and nothing administrative. The backend still authorises every request.
 *
 * Same hooks, same request bodies as the classic screens. Where a classic editor is too involved to rebuild exactly (the connection wizard, the news-approval terms form, file imports),
 * the classic component is embedded inside this area and recorded as PARTIAL in NOTES.md.
 */
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { PublicUser } from "@twins/api-contracts";
import { canView, findScreen } from "@/nav/registry";
import { PageHeader, PermissionState, Tabs, TabPanel } from "@/ds/components";
import { AdminNewsApprovalsScreen } from "@/components/admin/AdminNewsApprovalsScreen";
import { AdminPlatformDataScreen } from "@/components/admin/AdminPlatformDataScreen";
import { OptionsCoverageScreen } from "@/components/quant/OptionsCoverageScreen";
import { DataCentreScreen } from "@/components/quant/DataCentreScreen";
import { HubTab } from "./HubTab";
import { ProvidersTab } from "./ProvidersTab";
import { DataSourcesTab } from "./DataSourcesTab";
import { ExpertsTab } from "./ExpertsTab";
import { MarketplaceTab } from "./MarketplaceTab";
import { Classic } from "./parts";
import "./integrations.css";

export type IntegrationsTab = "hub" | "providers" | "sources" | "news" | "experts" | "marketplace" | "datasets" | "options" | "history";
/** FE-19: the four data tabs are named by what each one does, so none reads as another's synonym: provider connection state (/providers), freshness of what the platform ingests
 * (/admin/data-sources), licensed reference data shared with every trader (/admin/datasets), and file/provider imports of history for research (/quant/data). */
export const TABS: ReadonlyArray<{ id: IntegrationsTab; label: string; path: string }> = [
  { id: "hub", label: "Hub", path: "/integrations" },
  { id: "providers", label: "Provider status", path: "/providers" },
  { id: "sources", label: "Ingest freshness", path: "/admin/data-sources" },
  { id: "news", label: "News approvals", path: "/admin/news-approvals" },
  { id: "experts", label: "Experts", path: "/admin/experts" },
  { id: "marketplace", label: "Marketplace", path: "/admin/marketplace" },
  { id: "datasets", label: "Shared datasets", path: "/admin/datasets" },
  { id: "options", label: "Options coverage", path: "/quant/options" },
  { id: "history", label: "Historical imports", path: "/quant/data" },
];
export const PATHS: string[] = TABS.map((t) => t.path);

/** The tabs this role may open: each former route's own display gate. */
export function visibleTabs(role: PublicUser["role"]): typeof TABS {
  return TABS.filter((t) => { const s = findScreen(t.path); return !!s && canView(role, s); });
}
const tabFor = (path: string, tabs: typeof TABS): IntegrationsTab | null => (tabs.find((t) => t.path === path) ?? tabs[0])?.id ?? null;

export function IntegrationsArea({ user, path }: { user: PublicUser; path: string }) {
  const router = useRouter(), tabs = useMemo(() => visibleTabs(user.role), [user.role]);
  const [tab, setTab] = useState<IntegrationsTab | null>(() => tabFor(path, tabs));
  useEffect(() => { setTab(tabFor(path, tabs)); }, [path, tabs]);
  const admin = user.role === "ADMIN";
  if (!tab) return <><PageHeader title="Integrations" /><PermissionState what="Integrations" /></>;
  const change = (t: IntegrationsTab) => { setTab(t); const p = TABS.find((x) => x.id === t)?.path; if (p && p !== path) router.replace(p); };
  return (
    <>
      <PageHeader title="Integrations" subtitle={admin
        ? "Connections, platform data sources and their approvals. Brokers are read-only: TWINS never places an order through a broker."
        : "Your own connections, such as your Zerodha account (read-only). TWINS never places an order through a broker."} />
      <Tabs label="Integrations sections" value={tab} onChange={change} tabs={tabs.map((t) => ({ id: t.id, label: t.label }))} />
      <TabPanel id={tab}>
        {tab === "hub" && <HubTab role={admin ? "ADMIN" : "TRADER"} />}
        {tab === "providers" && <ProvidersTab />}
        {tab === "sources" && <DataSourcesTab />}
        {tab === "news" && <Classic title="News source approvals" note="Licence, paid-actor and website-terms decisions, with their terms evidence and governance settings."><AdminNewsApprovalsScreen /></Classic>}
        {tab === "experts" && <ExpertsTab />}
        {tab === "marketplace" && <MarketplaceTab />}
        {tab === "datasets" && <Classic title="Platform datasets" note="Shared, licensed reference data: sizing terms, catalogue, file imports and the contract master."><AdminPlatformDataScreen /></Classic>}
        {tab === "options" && <Classic title="Options data coverage" note="What historical options data is held and its import."><OptionsCoverageScreen /></Classic>}
        {tab === "history" && <Classic title="Historical data centre" note="Dataset imports, provider downloads, instrument terms and fee schedules."><DataCentreScreen /></Classic>}
      </TabPanel>
    </>
  );
}
