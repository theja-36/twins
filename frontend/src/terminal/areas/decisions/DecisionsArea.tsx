"use client";
/**
 * ADMIN · Decisions (terminal). One area for the administrator's decision rules and their record: strategy playbooks (read-only), the distribution record with reassignment,
 * the owner's emergency-position policy and the owner's management policy. Each tab replaces one classic screen and uses exactly its hooks and request bodies
 * (see NOTES.md). Nothing here sizes, limits, executes or changes a risk rule beyond what the classic screens already sent under the same permission.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import type { PublicUser } from "@twins/api-contracts";
import { canView, findScreen } from "@/nav/registry";
import { Badge, PageHeader, PermissionState, TabPanel, Tabs } from "@/ds/components";
import { PlaybooksTab } from "./PlaybooksTab";
import { DistributionTab } from "./DistributionTab";
import { EmergencyPolicyTab } from "./EmergencyPolicyTab";
import { ManagementPolicyTab } from "./ManagementPolicyTab";
import "./decisions.css";

type Tab = "playbooks" | "distribution" | "emergency" | "management";
const TABS: ReadonlyArray<{ id: Tab; label: string; path: string }> = [
  { id: "playbooks", label: "Playbooks", path: "/strategies" },
  { id: "distribution", label: "Distribution", path: "/admin/distribution" },
  { id: "emergency", label: "Emergency policy", path: "/admin/emergency-policy" },
  { id: "management", label: "Management policy", path: "/admin/management-policy" },
];
export const PATHS = TABS.map((t) => t.path);

const SUBTITLE: Record<Tab, string> = {
  playbooks: "Versioned strategy playbooks, their lifecycle state and drift. Read-only: activation is never done here.",
  distribution: "Which opportunity reached which trader, and why another was withheld.",
  emergency: "What happens to open paper positions when the kill switch is on or a trader's loss halt is in force.",
  management: "What TWINS may do to an open paper position when a target is reached and its thesis is re-checked.",
};

export function DecisionsArea({ user, path }: { user: PublicUser; path: string }) {
  const router = useRouter();
  const visible = TABS.filter((t) => { const s = findScreen(t.path); return !!s && canView(user.role, s); });
  const fromPath = (visible.find((t) => t.path === path) ?? visible[0])?.id ?? null;
  const [tab, setTab] = useState<Tab | null>(fromPath), [seenPath, setSeenPath] = useState(path);
  if (seenPath !== path) { setSeenPath(path); setTab(fromPath); } // a navigation to another absorbed path opens its tab
  const current = visible.find((t) => t.id === tab) ?? visible[0] ?? null;
  if (!current) return (<><PageHeader title="Playbooks & policy" /><PermissionState what="Playbooks & policy" /></>);
  const change = (t: Tab) => { setTab(t); const to = TABS.find((x) => x.id === t); if (to) router.replace(to.path); };
  return (
    <>
      <PageHeader title="Playbooks & policy" subtitle={SUBTITLE[current.id]} meta={<Badge tone="info">Paper positions only</Badge>} />
      <Tabs label="Decisions sections" value={current.id} onChange={change} tabs={visible.map((t) => ({ id: t.id, label: t.label }))} />
      <TabPanel id={current.id}>
        <div className="dc-stack">
          {current.id === "playbooks" && <PlaybooksTab role={user.role} />}
          {current.id === "distribution" && <DistributionTab />}
          {current.id === "emergency" && <EmergencyPolicyTab />}
          {current.id === "management" && <ManagementPolicyTab />}
        </div>
      </TabPanel>
    </>
  );
}
