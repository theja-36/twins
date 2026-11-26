"use client";
import { useState } from "react";
import { FilterTabs, RSection, RefSplit, RefToolbar, SearchBox } from "@/ui/reference";
import { ADMIN_PERMISSIONS, PRIVATE_PERMISSIONS, SHARED_PERMISSIONS, roleHasPermission } from "@twins/api-contracts";
import { useAdminUsers } from "@/api/adminHooks";
import type { AdminUserT } from "@/api/adminTypes";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { AvailabilityBadge } from "@/ui/badges";
import { Banner, Button, PageHead, Stat } from "@/ui/primitives";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";
import { KeyFigures } from "@/ui/workstation";
import { LoadedAt } from "@/components/desk/parts";

/**
 * Users & Access (administrators only, read-only): the accounts of the platform with role and active state. Served by `/admin/users` for an administrator session. It carries no password hash, session or private trader
 * data. Creating a user, changing a role and deactivating are backend operations that this browser does not perform (browser writes are not enabled), and the screen says so instead of offering a button that cannot work.
 */
export function AdminUsersScreen() {
  const q = useAdminUsers(), users = q.data?.users ?? [];
  const state = deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: q.data !== undefined && users.length === 0, privateRoute: false });
  const [who, setWho] = useState<"all" | "ADMIN" | "TRADER" | "off">("all"), [text, setText] = useState(""), needle = text.trim().toLowerCase();
  const shown = users.filter((u) => (who === "all" || (who === "off" ? !u.isActive : u.role === who)) && (!needle || `${u.email} ${u.displayName ?? ""}`.toLowerCase().includes(needle)));
  const cols = [
    { key: "e", header: "Email", sortValue: (u: AdminUserT) => u.email, render: (u: AdminUserT) => <b>{u.email}</b> },
    { key: "n", header: "Name", hideOnMobile: true, sortValue: (u: AdminUserT) => u.displayName, render: (u: AdminUserT) => u.displayName ?? <span className="muted">not set</span> },
    { key: "r", header: "Role", render: (u: AdminUserT) => <span className={`badge ${u.role === "ADMIN" ? "b-dec" : "b-neutral"}`}>{u.role}</span> },
    { key: "a", header: "Status", sortValue: (u: AdminUserT) => (u.isActive ? "Active" : "Deactivated"), render: (u: AdminUserT) => <span className={`badge ${u.isActive ? "b-ok" : "b-na"}`}>{u.isActive ? "Active" : "Deactivated"}</span> },
    { key: "c", header: "Created", hideOnMobile: true, render: (u: AdminUserT) => formatIst(u.createdAt) },
  ];
  return (
    <>
      <PageHead eyebrow="Admin" title="Users & Access" subtitle="Every account on the platform with its role and state." status={<span className="badge b-neutral" title="Administration console: no private trader data">Admin console</span>}><p>The people who use the platform, their role and whether their account is active. Read-only.</p></PageHead>
      <RefToolbar label="Account filters" tabs={<FilterTabs label="Show accounts" value={who} onChange={setWho} items={[
        { id: "all", label: "All accounts", count: q.data ? users.length : null }, { id: "ADMIN", label: "Administrators", count: q.data ? users.filter((u) => u.role === "ADMIN").length : null, tone: "info", icon: "shield" },
        { id: "TRADER", label: "Traders", count: q.data ? users.filter((u) => u.role === "TRADER").length : null, tone: "ok", icon: "candles" }, { id: "off", label: "Inactive", count: q.data ? users.filter((u) => !u.isActive).length : null, tone: "bad", icon: "xcircle" },
      ]} />}><SearchBox id="usr-q" label="Search accounts" placeholder="Search accounts…" value={text} onChange={setText} /></RefToolbar>
      <div className="grid">
        <Banner tone="info" label="ADMIN">Each trader's data is private to that trader. An administrator manages access, not trading: no decision, capital or position of any user appears here.</Banner>
        <KeyFigures label="Accounts at a glance">
          <Stat icon="users" tone="blue" label="Accounts" value={q.data ? <span className="num">{users.length}</span> : <span className="muted">—</span>} />
          <Stat icon="users" tone="blue" label="Administrators" value={q.data ? <span className="num">{users.filter((u) => u.role === "ADMIN").length}</span> : <span className="muted">—</span>} />
          <Stat icon="candles" tone="blue" label="Traders" value={q.data ? <span className="num">{users.filter((u) => u.role === "TRADER").length}</span> : <span className="muted">—</span>} />
          <Stat icon="users" tone="grey" label="Deactivated" value={q.data ? <span className="num">{users.filter((u) => !u.isActive).length}</span> : <span className="muted">—</span>} />
        </KeyFigures>
        <RefSplit sideKind="Roles and limits" sideLabel="Role access" side={<>
          <RSection n={2} icon="shield" className="page-block" id="usr-r" title="What each role can open">
            <table className="small rolematrix"><caption className="sr">Role permissions</caption><thead><tr><th scope="col">Permissions</th><th scope="col">Trader</th><th scope="col">Admin</th></tr></thead>
              <tbody>{([["Shared", SHARED_PERMISSIONS], ["Private", PRIVATE_PERMISSIONS], ["Administration", ADMIN_PERMISSIONS]] as const).map(([t, ps]) => (
                <tr key={t}><th scope="row"><details><summary>{t} <span className="muted">({ps.length})</span></summary><span className="xs mono">{ps.join(", ")}</span></details></th>{(["TRADER", "ADMIN"] as const).map((r) => <td key={r}>{roleHasPermission(r, ps[0]) ? "Yes" : <span className="muted">No</span>}</td>)}</tr>
              ))}</tbody></table>
            <p className="xs muted m-0 mt-2">From the shared role table, for display only: the server checks every request. An administrator holds no private trading permission; the intelligence tools are the administrator's own.</p>
          </RSection>
          <RSection n={3} icon="lock" className="page-block" folded id="usr-n" title="Not available in the browser">
          <ul className="plain rows-gap">
            {[["Create, suspend or reactivate a trader", "On Trader Management (Traders), audited by the database; a suspended trader is signed out at once."], ["Create, promote or suspend an administrator", "The platform owner (super-admin) only, as an audited backend operation; not offered in the browser."], ["Access and audit history", "There is no read route for who changed what; the audit trail is verified with the operator's audit tool."], ["Per-user permissions", "Permissions follow the role (ADMIN or TRADER); there is no per-user permission editor."]].map(([t, x]) => (
              <li key={t} className="cluster base"><AvailabilityBadge kind="UNAVAILABLE" /> <b>{t}</b> <span className="small muted">{x}</span></li>
            ))}
          </ul>
        </RSection>
        </>}>
        <RSection n={1} icon="users" className="page-block" id="usr-l" title="Accounts" aside={<span className="inline-row"><LoadedAt updatedAt={q.dataUpdatedAt} /><Button onClick={() => void q.refetch()}>Refresh</Button></span>}>
          <DataRegion state={state} what="the user list" deniedNote="Only an administrator may view users." emptyHint="No user exists." onRetry={() => void q.refetch()}>
            {shown.length === 0 ? <p className="small muted m-0" role="status">No account matches.</p> : <DataTable caption="Platform users" columns={cols} rows={shown} rowKey={(u) => u.id} />}
            <p className="small muted">{users.length} account{users.length === 1 ? "" : "s"}{q.data?.truncated ? ` — showing the oldest ${users.length} of ${q.data.total}; the list is capped` : ""}.</p>
          </DataRegion>
        </RSection>
        </RefSplit>
      </div>
    </>
  );
}
