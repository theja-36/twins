"use client";
/**
 * TRADER · Trading (terminal). One area, two tabs: Orders & fills (/paper, classic PaperTradingScreen) and Portfolio (/portfolio, classic PortfolioScreen). The tab follows the path; changing it
 * replaces the URL (keeping the selected `?account=`). Every tab is filtered with `canView` from the registry, exactly as the navigation is. PAPER only, always labelled.
 */
import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { PublicUser } from "@twins/api-contracts";
import { canView, findScreen } from "@/nav/registry";
import { Badge, PageHeader, PermissionState, TabPanel, Tabs } from "@/ds/components";
import { OrdersTab } from "./OrdersTab";
import { PortfolioTab } from "./PortfolioTab";

const TABS = [
  { id: "orders", label: "Orders & fills", path: "/paper", sub: "Your simulated positions and orders: manage a position, cancel an open entry order, read every fill." },
  { id: "portfolio", label: "Portfolio", path: "/portfolio", sub: "Holdings, allocation and results of your paper account. Read-only." },
] as const;
type TabId = (typeof TABS)[number]["id"];
export const PATHS: string[] = TABS.map((t) => t.path);

export function TradingArea({ user, path }: { user: PublicUser; path: string }) {
  const router = useRouter(), params = useSearchParams();
  const allowed = TABS.filter((t) => { const s = findScreen(t.path); return !!s && canView(user.role, s); });
  const fromPath = (allowed.find((t) => t.path === path) ?? allowed[0])?.id;
  const [tab, setTab] = useState<TabId | undefined>(fromPath);
  useEffect(() => { setTab(fromPath); }, [fromPath]);
  if (!tab || allowed.length === 0) return <PermissionState what="Trading" />;
  const cur = allowed.find((t) => t.id === tab) ?? allowed[0];
  if (!cur) return <PermissionState what="Trading" />;
  const change = (id: TabId) => { const t = allowed.find((x) => x.id === id); if (!t) return; setTab(id); const acct = params?.get("account"); router.replace(acct ? `${t.path}?account=${encodeURIComponent(acct)}` : t.path); };
  return (
    <>
      <PageHeader title="Trading" subtitle={cur.sub} meta={<span className="ds-status"><Badge tone="info">Paper trading only</Badge><Badge>No broker connected</Badge></span>} />
      <Tabs label="Trading sections" value={cur.id} onChange={change} tabs={allowed.map((t) => ({ id: t.id, label: t.label }))} />
      <TabPanel id={cur.id}>
        {cur.id === "orders" && <OrdersTab />}
        {cur.id === "portfolio" && <PortfolioTab />}
      </TabPanel>
    </>
  );
}
