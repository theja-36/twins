"use client";
/**
 * Users & access (administrators only, read-only): every account with its role and active state, from the same `/admin/users` read as the classic Users & Access screen. No password hash,
 * session or private trader data is in it. Creating, suspending and role changes are not browser operations here, and the tab says so instead of offering a button that cannot work.
 */
import { useState } from "react";
import { ADMIN_PERMISSIONS, PRIVATE_PERMISSIONS, SHARED_PERMISSIONS, roleHasPermission } from "@twins/api-contracts";
import { useAdminUsers } from "@/api/adminHooks";
import type { AdminUserT } from "@/api/adminTypes";
import { formatIst } from "@/lib/format";
import { Async, Badge, Button, Callout, DataTable, EmptyState, Freshness, Grid, Metric, Metrics, Panel, SearchInput, Tabs, Toolbar } from "@/ds/components";

type Who = "all" | "ADMIN" | "TRADER" | "off";
const NOT_IN_BROWSER: Array<[string, string]> = [
  ["Create, suspend or reactivate a trader", "On the Traders tab, audited by the database; a suspended trader is signed out at once."],
  ["Create, promote or suspend an administrator", "The platform owner (super-admin) only, as an audited backend operation; not offered in the browser."],
  ["Access and audit history", "There is no read route for who changed what; the audit trail is verified with the operator's audit tool."],
  ["Per-user permissions", "Permissions follow the role (ADMIN or TRADER); there is no per-user permission editor."],
];

export function UsersTab() {
  const q = useAdminUsers(), users = q.data?.users ?? [];
  const [who, setWho] = useState<Who>("all"), [text, setText] = useState(""), needle = text.trim().toLowerCase();
  const shown = users.filter((u) => (who === "all" || (who === "off" ? !u.isActive : u.role === who)) && (!needle || `${u.email} ${u.displayName ?? ""}`.toLowerCase().includes(needle)));
  const n = (v: number) => (q.data ? String(v) : null);
  return (
    <div className="tr-stack">
      <Callout><div><strong>Administration console.</strong> Each trader&apos;s data is private to that trader. An administrator manages access, not trading: no decision, capital or position of any user appears here.</div></Callout>
      <Metrics label="Accounts at a glance">
        <Metric label="Accounts" source="Platform users (server)" value={n(users.length)} missingReason={q.isLoading ? "Loading" : "Not loaded"} />
        <Metric label="Administrators" source="Platform users (server)" value={n(users.filter((u) => u.role === "ADMIN").length)} missingReason={q.isLoading ? "Loading" : "Not loaded"} />
        <Metric label="Traders" source="Platform users (server)" value={n(users.filter((u) => u.role === "TRADER").length)} missingReason={q.isLoading ? "Loading" : "Not loaded"} />
        <Metric label="Deactivated" source="Platform users (server)" value={n(users.filter((u) => !u.isActive).length)} missingReason={q.isLoading ? "Loading" : "Not loaded"} />
      </Metrics>
      <Grid main>
        <Panel title="Accounts" meta={<Freshness at={q.dataUpdatedAt ? new Date(q.dataUpdatedAt).toISOString() : null} staleAfterSec={300} />} actions={<Button size="sm" onClick={() => void q.refetch()}>Refresh</Button>} flush>
          <div className="ds-panel-body">
            <Toolbar>
              <Tabs label="Show accounts" value={who} onChange={setWho} tabs={[
                { id: "all", label: "All accounts", count: q.data ? users.length : null }, { id: "ADMIN", label: "Administrators", count: q.data ? users.filter((u) => u.role === "ADMIN").length : null },
                { id: "TRADER", label: "Traders", count: q.data ? users.filter((u) => u.role === "TRADER").length : null }, { id: "off", label: "Inactive", count: q.data ? users.filter((u) => !u.isActive).length : null },
              ]} />
              <SearchInput label="Search accounts" value={text} onChange={(e) => setText(e.target.value)} />
            </Toolbar>
          </div>
          <Async q={q} isEmpty={(d) => d.users.length === 0} empty={<EmptyState title="No user exists." />}>{(d) => (
            <>
              <DataTable<AdminUserT> caption="Platform users" rows={shown} rowKey={(u) => u.id} empty={<EmptyState title="No account matches." />} columns={[
                { key: "e", header: "Email", sort: (u) => u.email, render: (u) => <span className="ds-strong">{u.email}</span> },
                { key: "n", header: "Name", sort: (u) => u.displayName, render: (u) => u.displayName ?? <span className="ds-muted">not set</span> },
                { key: "r", header: "Role", sort: (u) => u.role, render: (u) => <Badge tone={u.role === "ADMIN" ? "info" : "off"}>{u.role}</Badge> },
                { key: "a", header: "Status", sort: (u) => (u.isActive ? "Active" : "Deactivated"), render: (u) => <Badge tone={u.isActive ? "ok" : "off"}>{u.isActive ? "Active" : "Deactivated"}</Badge> },
                { key: "c", header: "Created", sort: (u) => u.createdAt, render: (u) => <span className="ds-small ds-muted">{formatIst(u.createdAt)}</span> },
              ]} />
              <p className="ds-panel-body ds-small ds-muted">{d.users.length} account{d.users.length === 1 ? "" : "s"}{d.truncated ? ` — showing the oldest ${d.users.length} of ${d.total}; the list is capped` : ""}.</p>
            </>
          )}</Async>
        </Panel>
        <div className="ds-grid">
          <Panel title="What each role can open">
            <table className="tr-roles"><caption className="ds-sr">Role permissions</caption><thead><tr><th scope="col">Permissions</th><th scope="col">Trader</th><th scope="col">Admin</th></tr></thead>
              <tbody>{([["Shared", SHARED_PERMISSIONS], ["Private", PRIVATE_PERMISSIONS], ["Administration", ADMIN_PERMISSIONS]] as const).map(([t, ps]) => (
                <tr key={t}><th scope="row"><details><summary>{t} <span className="ds-muted">({ps.length})</span></summary><span className="tr-perm-list ds-xsmall ds-mono">{ps.join(", ")}</span></details></th>{(["TRADER", "ADMIN"] as const).map((r) => <td key={r}>{roleHasPermission(r, ps[0]) ? "Yes" : <span className="ds-muted">No</span>}</td>)}</tr>
              ))}</tbody></table>
            <p className="ds-small ds-muted ds-mt-2">From the shared role table, for display only: the server checks every request. An administrator holds no private trading permission; the intelligence tools are the administrator&apos;s own.</p>
          </Panel>
          <Panel title="Not available in the browser" flush>
            <ul className="ds-list">{NOT_IN_BROWSER.map(([t, x]) => <li key={t}><Badge tone="off">Unavailable</Badge><div className="ds-list-main"><div className="ds-list-title">{t}</div><div className="ds-list-sub">{x}</div></div></li>)}</ul>
          </Panel>
        </div>
      </Grid>
    </div>
  );
}
