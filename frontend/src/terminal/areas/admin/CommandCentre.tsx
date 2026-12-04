"use client";
/**
 * ADMIN · Command Centre (terminal). Replaces the classic Platform overview (`/admin/system`), Operations Centre (`/admin/operations`), Workers & Queues (`/admin/observability`) and
 * Alerts & Notifications (`/admin/alerts`); an ADMIN's `/alerts` opens the Alerts tab. Overview first ("what needs me?", then platform status), details in tabs and drawers. Every figure
 * comes from an existing hook (`src/api/opsHooks.ts`, `adminHooks.ts`, `hooks.ts`, `newsHooks.ts`), read-only, each with its own freshness; nothing is computed beyond formatting.
 * The one operations write (reconciling uncertain spend) lives in AI Agents → Spend & monitoring and is linked, never duplicated. Financial risk policy impact: NO CHANGE.
 */
import { useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import type { PublicUser } from "@twins/api-contracts";
import { useOpsOverview } from "@/api/opsHooks";
import { Button, Freshness, PageHeader, TabPanel, Tabs } from "@/ds/components";
import { AlertsTab, type AlertView } from "./AlertsTab";
import { AuditTab } from "./AuditTab";
import { CaptureTab, IntegrationsTab } from "./IntegrationsTab";
import { OverviewTab, type CcTab } from "./OverviewTab";
import { RecoveryTab } from "./RecoveryTab";
import { SchedulerTab } from "./SchedulerTab";
import { ServicesTab } from "./ServicesTab";
import { SpendTab } from "./SpendTab";
import { WorkersTab } from "./WorkersTab";
import { stateBadge } from "./parts";
import "./commandcentre.css";

export { stateBadge };
export const PATHS: string[] = ["/admin/operations", "/admin/system", "/admin/observability", "/admin/alerts", "/alerts"];
const TAB_FOR: Record<string, CcTab> = { "/admin/operations": "overview", "/admin/system": "overview", "/admin/observability": "workers", "/admin/alerts": "alerts", "/alerts": "alerts" };
/** `/admin/alerts` was the classic platform-events screen; the operations alerts were in the Operations Centre. */
const ALERT_VIEW: Record<string, AlertView> = { "/admin/alerts": "events" };
const REFRESH_KEYS = [["ops"], ["admin-system"], ["admin-observability"], ["admin-notifications"], ["admin-account-requests"], ["admin-news-approvals"]];

export function CommandCentre({ user, path }: { user: PublicUser; path: string }) {
  const qc = useQueryClient(), [tab, setTab] = useState<CcTab>(TAB_FOR[path] ?? "overview");
  useEffect(() => setTab(TAB_FOR[path] ?? "overview"), [path]);
  const overview = useOpsOverview(), t = overview.data?.tiles;
  const refresh = () => { for (const k of REFRESH_KEYS) void qc.invalidateQueries({ queryKey: k }); };
  return (
    <>
      <PageHeader title="Command Centre" subtitle="Platform health from recorded progress: what needs you, services, background work, spend, alerts, recovery and operational audit. &quot;No evidence yet&quot; means nothing was recorded, never that it is fine. Read-only."
        meta={overview.data ? <span className="ds-status">{stateBadge(overview.data.overall)}<Freshness at={overview.data.asOf} staleAfterSec={120} badAfterSec={900} /></span> : null}
        actions={<Button onClick={refresh}><RefreshCw size={14} aria-hidden />Refresh all</Button>} />
      <Tabs label="Command Centre sections" value={tab} onChange={setTab} tabs={[
        { id: "overview", label: "Overview" }, { id: "alerts", label: "Alerts", count: t?.alerts.open ?? null }, { id: "services", label: "Services" }, { id: "workers", label: "Workers & queues" },
        { id: "scheduler", label: "Scheduler" }, { id: "integrations", label: "Integrations" }, { id: "capture", label: "Telegram capture" }, { id: "spend", label: "AI & Apify spend", count: t?.budgets.uncertain ?? null },
        { id: "recovery", label: "Canary & backups" }, { id: "audit", label: "Operational audit" },
      ]} />
      <TabPanel id={tab}>
        {tab === "overview" && <OverviewTab go={setTab} />}
        {tab === "alerts" && <AlertsTab userId={user.id} initial={ALERT_VIEW[path] ?? "ops"} />}
        {tab === "services" && <ServicesTab />}
        {tab === "workers" && <WorkersTab />}
        {tab === "scheduler" && <SchedulerTab />}
        {tab === "integrations" && <IntegrationsTab />}
        {tab === "capture" && <CaptureTab />}
        {tab === "spend" && <SpendTab />}
        {tab === "recovery" && <RecoveryTab />}
        {tab === "audit" && <AuditTab />}
      </TabPanel>
    </>
  );
}
