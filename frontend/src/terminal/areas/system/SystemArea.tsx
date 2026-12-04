"use client";
/**
 * ADMIN · System & Audit (terminal). Replaces the classic Audit Trail (/admin/audit), Settings (/settings) and Account (/account) screens as three tabs, each filtered by the registry's
 * `canView`. Audit trail and Account are rebuilt on the ds components with the same hooks; Settings has no administrator content (its permission, capital:read, is private to a trader),
 * so for an ADMIN the tab is not offered. Where a role that may open it reaches this area, the classic Settings screen is embedded as a documented interim (NOTES.md).
 */
import "./system.css";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { PublicUser } from "@twins/api-contracts";
import { canView, findScreen } from "@/nav/registry";
import { SettingsScreen } from "@/components/settings/SettingsScreen";
import { Badge, PageHeader, Panel, PermissionState, TabPanel, Tabs } from "@/ds/components";
import { AuditTab } from "./AuditTab";
import { AccountTab } from "./AccountTab";

export const PATHS: string[] = ["/admin/audit", "/settings", "/account"];
type Tab = "audit" | "settings" | "account";
const TAB_PATH: Record<Tab, string> = { audit: "/admin/audit", settings: "/settings", account: "/account" };
const LABEL: Record<Tab, string> = { audit: "Audit trail", settings: "Settings", account: "Account" };
const tabOf = (path: string): Tab => (path === "/settings" ? "settings" : path === "/account" ? "account" : "audit");

export function SystemArea({ user, path }: { user: PublicUser; path: string }) {
  const router = useRouter();
  const tabs = useMemo(() => (["audit", "settings", "account"] as Tab[]).filter((t) => { const s = findScreen(TAB_PATH[t]); return !!s && canView(user.role, s); }).map((id) => ({ id, label: LABEL[id] })), [user.role]);
  const [tab, setTab] = useState<Tab>(tabOf(path));
  useEffect(() => { setTab(tabOf(path)); }, [path]);
  const change = (t: Tab) => { setTab(t); router.replace(TAB_PATH[t]); };
  const allowed = tabs.some((t) => t.id === tab);
  return (
    <>
      <PageHeader title="System & Audit" subtitle="The append-only audit log with its last integrity check, and your own account: sign-in and sessions."
        meta={user.role === "ADMIN" ? <Badge>Admin console</Badge> : null} />
      {tabs.length > 0 && <Tabs label="System and audit sections" value={tab} onChange={change} tabs={tabs} />}
      <TabPanel id={tab}>
        {!allowed ? <PermissionState what={LABEL[tab]} />
          : tab === "audit" ? <AuditTab />
          : tab === "account" ? <AccountTab user={user} />
          : <Panel title="Settings" meta="classic view (interim)"><SettingsScreen user={user} /></Panel>}
      </TabPanel>
    </>
  );
}
