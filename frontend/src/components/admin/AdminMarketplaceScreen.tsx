"use client";
import { Figures, FilterTabs, RSection, RefSplit, RefToolbar, SearchBox } from "@/ui/reference";

import { useState } from "react";
import { marketError, useAdminMarketplace, useDecideModule } from "@/api/marketplaceHooks";
import type { AdminMarketplaceT } from "@/api/marketplaceTypes";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Banner, Button, Field, PageHead } from "@/ui/primitives";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";
import { LoadedAt } from "@/components/desk/parts";

type Row = { moduleId: string; name: string; installability: string; reasons: string[]; licence: string; version: string; sha256: string | null; approved: boolean; ops: string; perms: string; violations: string[] };
const rows = (d: AdminMarketplaceT | undefined): Row[] => (d?.modules ?? []).flatMap((m) => (m.versions.length ? m.versions : [null]).map((v) => ({ moduleId: m.id, name: m.name, installability: m.installability, reasons: m.reasons, licence: `${m.licence.spdx ?? "n/a"}${m.licence.osiApproved === false ? " (not OSI)" : ""}`, version: v?.version ?? "–", sha256: v?.sha256 ?? null, approved: !!v?.approval, ops: v?.operations.map((o) => o.id).join(", ") ?? "", perms: m.permissions.map((p) => p.id).join(", ") || "none", violations: m.policyViolations })));

/** Administrators review catalogue evidence and approve, reject or revoke EXACT artifacts (module + version + pinned digest + permissions). They never install anything themselves. */
export function AdminMarketplaceScreen() {
  const q = useAdminMarketplace(), decide = useDecideModule(), [note, setNote] = useState(""), d = q.data, r = rows(d);
  const [view, setView] = useState<"all" | "wait" | "ok" | "no">("all"), [text, setText] = useState(""), needle = text.trim().toLowerCase();
  const shownR = r.filter((x) => (view === "all" || (view === "wait" ? x.installability === "INSTALLABLE" && !x.approved : view === "ok" ? x.approved : x.installability !== "INSTALLABLE")) && (!needle || `${x.name} ${x.moduleId}`.toLowerCase().includes(needle)));
  const act = (x: Row, decision: "APPROVED" | "REJECTED" | "REVOKED") => decide.mutate({ moduleId: x.moduleId, version: x.version, decision, ...(note ? { note } : {}) });
  return (
    <>
      <PageHead eyebrow="Admin" title="Marketplace review" subtitle="Review open-source module evidence and decide exact artifact versions." status={<span className="badge b-neutral" title="Administration console: no private trader data">Admin console</span>}><p>Approve a module version only after reviewing its licence, source, permissions and evidence. An approval covers exactly one artifact digest and permission set; a new version needs a new approval.</p></PageHead>
      <div className="grid">
        {d && <Banner tone={d.runtime.status === "READY" ? "info" : "warn"} label={`RUNTIME ${d.runtime.status.replace("_", " ")}`}>{d.runtime.status === "READY" ? `Isolation preflight passed${d.runtime.reportedAt ? ` at ${formatIst(d.runtime.reportedAt)}` : ""}.` : d.runtime.detail ?? `Failed checks: ${d.runtime.checks.filter((c) => !c.ok).map((c) => c.id).join(", ")}`}</Banner>}
        {decide.isError && (() => { const x = marketError(decide.error); return <Banner label={x.title.toUpperCase()}>{x.detail}</Banner>; })()}
        {decide.isSuccess && <p role="status" className="small" data-testid="admin-market-done"><b>Decision recorded.</b></p>}
        <RefToolbar label="Catalogue filters" tabs={<FilterTabs label="Catalogue versions" value={view} onChange={setView} items={[
          { id: "all", label: "All versions", count: d ? r.length : null }, { id: "wait", label: "Waiting for a decision", count: d ? r.filter((x) => x.installability === "INSTALLABLE" && !x.approved).length : null, tone: "pending", icon: "clock" },
          { id: "ok", label: "Approved", count: d ? r.filter((x) => x.approved).length : null, tone: "ok", icon: "okcircle" }, { id: "no", label: "Not installable", count: d ? r.filter((x) => x.installability !== "INSTALLABLE").length : null, tone: "bad", icon: "xcircle" },
        ]} />}><SearchBox id="am-q" label="Search modules" placeholder="Search modules…" value={text} onChange={setText} /></RefToolbar>
        <Figures label="Marketplace at a glance" items={[{ label: "Modules", value: d ? <span className="num">{d.modules.length}</span> : "—" }, { label: "Versions listed", value: d ? <span className="num">{r.filter((x) => x.version !== null).length}</span> : "—" }, { label: "Versions approved", value: d ? <span className="num">{r.filter((x) => x.approved).length}</span> : "—", tone: "pos" }, { label: "Runtime", value: d ? <span className="small">{d.runtime.status.replace("_", " ")}</span> : "—", tone: "muted" }]} />
<RefSplit sideKind="Runner and job queue" wide sideLabel="Runner and job queue" side={<>
        {d && <RSection n={4} icon="server" className="page-block" id="am-ops" title="Runner and job queue">
          <div className="grid" data-testid="admin-market-ops">
            <dl className="small">
              <dt>Runtime</dt><dd>{d.runtime.status.replace("_", " ")}{d.runtime.reportedAt ? ` · last report ${formatIst(d.runtime.reportedAt)}` : " · no report"}{d.runtime.rootless === false ? " · engine not rootless" : d.runtime.rootless === true ? " · rootless engine" : ""}</dd>
              <dt>Last job heartbeat</dt><dd>{d.queue.lastHeartbeatAt ? formatIst(d.queue.lastHeartbeatAt) : "UNKNOWN (no job has run)"}</dd>
              <dt>Container reconciliation</dt><dd>{d.runtime.reconcile ? `${formatIst(d.runtime.reconcile.at)} · ${d.runtime.reconcile.removed} orphan(s) removed of ${d.runtime.reconcile.checked} checked` : "UNKNOWN (not reported)"}</dd>
            </dl>
            <DataTable caption="Marketplace job queue" rows={[d.queue]} rowKey={() => "q"} columns={[
              { key: "q", header: "Queued", render: (x) => <>{x.queued}{x.oldestQueuedAt && <span className="xs muted"> since {formatIst(x.oldestQueuedAt)}</span>}</> },
              { key: "r", header: "Running", render: (x) => x.running },
              { key: "e", header: "Lease expired", render: (x) => (x.expiredLeases > 0 ? <span className="badge b-warn">{x.expiredLeases}</span> : 0) },
              { key: "h", header: "Held for review", render: (x) => (x.recoveryRequired > 0 ? <span className="badge b-warn">{x.recoveryRequired}</span> : 0) },
              { key: "f", header: "Failed/blocked (24h)", render: (x) => x.failed24h },
              { key: "s", header: "Succeeded (24h)", render: (x) => x.succeeded24h },
            ]} />
            {d.queue.recoveryRequired > 0 && <Banner label="REVIEW">Jobs held for review were not repeated because the runtime state was ambiguous or runners kept stopping. The owner sees the reason on the job; an uninstall cleans up safely.</Banner>}
            {d.queue.expiredLeases > 0 && <Banner label="RUNNER">A runner stopped while holding a job. The next runner reconciles it before acting; if no runner is running, start one.</Banner>}
          </div>
        </RSection>}
</>}>
        <RSection n={1} icon="bag" className="page-block" id="am-c" title="Catalogue versions" aside={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
          <DataRegion state={deriveState({ loading: q.isLoading, error: q.error, hasData: !!d, empty: r.length === 0, privateRoute: false })} what="the catalogue" emptyHint="The catalogue is empty." onRetry={() => void q.refetch()}>
            <DataTable wide caption="Catalogue versions" rows={shownR} rowKey={(x) => `${x.moduleId}@${x.version}`} columns={[
              { key: "m", header: "Module", wrap: true, render: (x) => <><b>{x.name}</b> <span className="xs">{x.version}</span></> },
              { key: "l", header: "Licence", hideOnMobile: true, render: (x) => <span className="xs">{x.licence}</span> },
              { key: "p", header: "Permissions", hideOnMobile: true, wrap: true, render: (x) => <span className="xs">{x.perms}</span> },
              { key: "d", header: "Digest", hideOnMobile: true, render: (x) => <span className="xs mono">{x.sha256 ? `${x.sha256.slice(0, 12)}…` : "none"}</span> },
              { key: "s", header: "Status", wrap: true, render: (x) => (x.installability !== "INSTALLABLE" ? <span className="xs">{x.installability}: {x.reasons[0]}</span> : x.approved ? <span className="badge b-ok">Approved</span> : <span className="badge b-na">Not approved</span>) },
              { key: "a", header: "Decision", render: (x) => (
                <span className="row nowrap">
                  {x.installability === "INSTALLABLE" && !x.approved && <Button variant="primary" disabled={decide.isPending || x.violations.length > 0} onClick={() => act(x, "APPROVED")} aria-label={`Approve ${x.name} ${x.version}`}>Approve</Button>}
                  {x.approved && <Button disabled={decide.isPending} onClick={() => act(x, "REVOKED")} aria-label={`Revoke ${x.name} ${x.version}`}>Revoke</Button>}
                  {!x.approved && x.sha256 && <Button disabled={decide.isPending} onClick={() => act(x, "REJECTED")} aria-label={`Reject ${x.name} ${x.version}`}>Reject</Button>}
                </span>
              ) },
            ]} />
          </DataRegion>
        </RSection>
        <RSection n={2} icon="gavel" className="page-block" id="am-h" title="Decisions">
          <DataTable caption="Marketplace decisions" rows={d?.approvals ?? []} rowKey={(a) => a.id} columns={[
            { key: "w", header: "When", render: (a) => <span className="xs">{formatIst(a.decidedAt)}</span> },
            { key: "m", header: "Artifact", render: (a) => `${a.moduleId} ${a.version}` },
            { key: "s", header: "Decision", render: (a) => a.status },
            { key: "n", header: "Note", hideOnMobile: true, wrap: true, render: (a) => <span className="xs">{a.note ?? ""}</span> },
          ]} />
        </RSection>
        <RSection n={3} icon="bars" className="page-block" id="am-u" title="Usage (last 30 days, no user data)">
          <DataTable caption="Marketplace usage" rows={d?.usage ?? []} rowKey={(u) => `${u.moduleId}-${u.kind}-${u.status}`} columns={[{ key: "m", header: "Module", render: (u) => u.moduleId }, { key: "k", header: "Kind", render: (u) => u.kind }, { key: "s", header: "Status", render: (u) => u.status }, { key: "c", header: "Count", render: (u) => u.count }]} />
        </RSection>
</RefSplit>
        <Field id="am-note" label="Note (optional, recorded with the decision)" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
      </div>
    </>
  );
}
