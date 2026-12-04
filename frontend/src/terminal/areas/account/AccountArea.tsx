"use client";
/**
 * TRADER · Account & Risk (terminal). Tabs: Capital & risk (/capital-risk), Settings (/settings), Account (/account), Alerts (/alerts), and Integrations, which is a LINK beside the
 * tabs to the Integrations area (/integrations, built elsewhere), never a copy and never a tab (arrow keys over a tab list must not navigate away). Tab from `path`; a change replaces
 * the URL (keeping `?account=`). Every tab is filtered with
 * `canView` from the registry. The integrator routes an ADMIN's /settings and /account elsewhere. PAPER only, always labelled; live trading stays locked.
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { PublicUser } from "@twins/api-contracts";
import { canView, findScreen } from "@/nav/registry";
import { Badge, PageHeader, PermissionState, TabPanel, Tabs } from "@/ds/components";
import { CapitalRiskTab } from "./CapitalRiskTab";
import { SettingsTab } from "./SettingsTab";
import { AccountTab } from "./AccountTab";
import { AlertsTab } from "./AlertsTab";

const TABS = [
  { id: "capital", label: "Capital & risk", path: "/capital-risk", sub: "Your paper capital, risk policy and the controls in force. You can set your own capital, and set or tighten your risk limits; halts and controls are not changed here." },
  { id: "settings", label: "Settings", path: "/settings", sub: "Your account, paper capital, risk limits and connections: what is in force now and its one next step." },
  { id: "account", label: "Account", path: "/account", sub: "Your sign-in and sessions." },
  { id: "alerts", label: "Alerts", path: "/alerts", sub: "What needs your attention across your decisions, controls, orders and positions. Read-only." },
  { id: "integrations", label: "Integrations", path: "/integrations", sub: "" },
] as const;
type TabId = (typeof TABS)[number]["id"];
export const PATHS: string[] = ["/capital-risk", "/settings", "/account", "/alerts"];

export function AccountArea({ user, path }: { user: PublicUser; path: string }) {
  const router = useRouter(), params = useSearchParams();
  const allowed = TABS.filter((t) => { const s = findScreen(t.path); return !!s && canView(user.role, s); });
  const pages = allowed.filter((t) => t.id !== "integrations"), hub = allowed.some((t) => t.id === "integrations");
  const fromPath = (pages.find((t) => t.path === path) ?? pages[0])?.id;
  const [tab, setTab] = useState<TabId | undefined>(fromPath);
  useEffect(() => { setTab(fromPath); }, [fromPath]);
  if (!tab || pages.length === 0) return <PermissionState what="Account & Risk" />;
  const cur = pages.find((t) => t.id === tab) ?? pages[0];
  if (!cur) return <PermissionState what="Account & Risk" />;
  const change = (id: TabId) => {
    const t = pages.find((x) => x.id === id); if (!t) return;
    setTab(id); const acct = params?.get("account"); router.replace(acct ? `${t.path}?account=${encodeURIComponent(acct)}` : t.path);
  };
  return (
    <>
      <PageHeader title="Account & Risk" subtitle={cur.sub} meta={<span className="ds-status"><Badge tone="info">Paper trading only</Badge><Badge>Live trading locked</Badge></span>} />
      <Tabs label="Account and risk sections" value={cur.id} onChange={change} tabs={pages.map((t) => ({ id: t.id, label: t.label }))} />
      {hub && <p className="ds-small"><Link href="/integrations" data-testid="integrations-link">Integrations</Link> <span className="ds-muted">· your broker and data connections (read-only brokers) are managed in the Integrations area.</span></p>}
      <TabPanel id={cur.id}>
        {cur.id === "capital" && <CapitalRiskTab />}
        {cur.id === "settings" && <SettingsTab user={user} />}
        {cur.id === "account" && <AccountTab user={user} />}
        {cur.id === "alerts" && <AlertsTab userId={user.id} user={user} />}
      </TabPanel>
    </>
  );
}
