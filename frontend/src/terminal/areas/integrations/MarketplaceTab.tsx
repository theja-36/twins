"use client";
/**
 * Integrations · Marketplace (terminal, administrators). Same hooks and body as the classic Marketplace Review (src/components/admin/AdminMarketplaceScreen.tsx): `useAdminMarketplace` to read,
 * `useDecideModule` to approve, reject or revoke ONE exact artifact ({ moduleId, version, decision, note? }). Administrators never install anything here. Each decision is confirmed first.
 */
import { useState } from "react";
import { marketError, useAdminMarketplace, useDecideModule } from "@/api/marketplaceHooks";
import type { AdminMarketplaceT } from "@/api/marketplaceTypes";
import { formatIst } from "@/lib/format";
import { Async, Badge, Button, Callout, ConfirmDialog, DataTable, EmptyState, Grid, KeyValue, Metric, Metrics, Panel, SearchInput, Tabs, TextField } from "@/ds/components";

type Row = { moduleId: string; name: string; installability: string; reasons: string[]; licence: string; version: string; sha256: string | null; approved: boolean; perms: string; violations: string[] };
const rowsOf = (d: AdminMarketplaceT): Row[] => d.modules.flatMap((m) => (m.versions.length ? m.versions : [null]).map((v) => ({ moduleId: m.id, name: m.name, installability: m.installability, reasons: m.reasons, licence: `${m.licence.spdx ?? "n/a"}${m.licence.osiApproved === false ? " (not OSI)" : ""}`, version: v?.version ?? "–", sha256: v?.sha256 ?? null, approved: !!v?.approval, perms: m.permissions.map((p) => p.id).join(", ") || "none", violations: m.policyViolations })));
type View = "all" | "wait" | "ok" | "no";
type Decision = "APPROVED" | "REJECTED" | "REVOKED";
const VERB: Record<Decision, string> = { APPROVED: "Approve", REJECTED: "Reject", REVOKED: "Revoke" };
const BODY: Record<Decision, string> = {
  APPROVED: "An approval covers exactly this artifact digest and permission set. Approve only after reviewing its licence, source, permissions and evidence; a new version needs a new approval.",
  REJECTED: "The rejection of this exact artifact is recorded, with your note if you wrote one.",
  REVOKED: "The approval of this exact artifact is withdrawn; the revocation is recorded, with your note if you wrote one.",
};

export function MarketplaceTab() {
  const q = useAdminMarketplace(), decide = useDecideModule(), [note, setNote] = useState(""), [view, setView] = useState<View>("all"), [text, setText] = useState(""), needle = text.trim().toLowerCase();
  const [pending, setPending] = useState<{ x: Row; decision: Decision } | null>(null);
  const confirm = () => { if (!pending) return; const { x, decision } = pending; decide.mutate({ moduleId: x.moduleId, version: x.version, decision, ...(note ? { note } : {}) }, { onSettled: () => setPending(null) }); };
  return (
    <div className="int-stack">
      {decide.isError && (() => { const x = marketError(decide.error); return <Callout tone="bad"><span role="alert"><strong>{x.title}.</strong> {x.detail}</span></Callout>; })()}
      {decide.isSuccess && <Callout><span role="status" data-testid="admin-market-done"><strong>Decision recorded.</strong></span></Callout>}
      <Async q={q}>{(d) => {
        const r = rowsOf(d), shown = r.filter((x) => (view === "all" || (view === "wait" ? x.installability === "INSTALLABLE" && !x.approved : view === "ok" ? x.approved : x.installability !== "INSTALLABLE")) && (!needle || `${x.name} ${x.moduleId}`.toLowerCase().includes(needle)));
        const ready = d.runtime.status === "READY";
        return (
          <>
            <Callout tone={ready ? "info" : "warn"}><strong>Runtime {d.runtime.status.replace("_", " ").toLowerCase()}.</strong> {ready ? `Isolation preflight passed${d.runtime.reportedAt ? ` at ${formatIst(d.runtime.reportedAt)}` : ""}.` : d.runtime.detail ?? `Failed checks: ${d.runtime.checks.filter((c) => !c.ok).map((c) => c.id).join(", ")}`}</Callout>
            <Metrics label="Marketplace at a glance">
              <Metric label="Modules" value={String(d.modules.length)} source="Admin marketplace (server)" />
              <Metric label="Versions listed" value={String(r.length)} source="Admin marketplace (server)" />
              <Metric label="Versions approved" value={String(r.filter((x) => x.approved).length)} source="Admin marketplace (server)" />
              <Metric label="Runtime" value={d.runtime.status.replace("_", " ")} source="Marketplace runtime report" />
            </Metrics>
            <Panel title="Catalogue versions" flush>
              <div className="int-pad int-stack">
                <Tabs label="Catalogue versions" value={view} onChange={setView} tabs={[
                  { id: "all", label: "All versions", count: r.length }, { id: "wait", label: "Waiting for a decision", count: r.filter((x) => x.installability === "INSTALLABLE" && !x.approved).length },
                  { id: "ok", label: "Approved", count: r.filter((x) => x.approved).length }, { id: "no", label: "Not installable", count: r.filter((x) => x.installability !== "INSTALLABLE").length },
                ]} />
                <div className="int-two">
                  <SearchInput label="Search modules" value={text} onChange={(e) => setText(e.target.value)} />
                  <TextField id="am-note" label="Note (optional, recorded with the decision)" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
                </div>
              </div>
              <DataTable caption="Catalogue versions" rows={shown} rowKey={(x) => `${x.moduleId}@${x.version}`} empty={<EmptyState title={r.length === 0 ? "The catalogue is empty" : "No module matches"} />} columns={[
                { key: "m", header: "Module", render: (x) => <><span className="ds-strong">{x.name}</span> <span className="ds-xsmall">{x.version}</span></>, sort: (x) => x.name },
                { key: "l", header: "Licence", render: (x) => <span className="ds-xsmall">{x.licence}</span> },
                { key: "p", header: "Permissions", render: (x) => <span className="ds-xsmall">{x.perms}</span> },
                { key: "d", header: "Digest", render: (x) => <span className="ds-xsmall ds-mono">{x.sha256 ? `${x.sha256.slice(0, 12)}…` : "none"}</span> },
                { key: "s", header: "Status", render: (x) => (x.installability !== "INSTALLABLE" ? <span className="ds-xsmall">{x.installability}: {x.reasons[0]}</span> : x.approved ? <Badge tone="ok">Approved</Badge> : <Badge>Not approved</Badge>) },
                { key: "a", header: "Decision", render: (x) => (
                  <span className="ds-toolbar">
                    {x.installability === "INSTALLABLE" && !x.approved && <Button size="sm" variant="primary" disabled={decide.isPending || x.violations.length > 0} onClick={() => setPending({ x, decision: "APPROVED" })} aria-label={`Approve ${x.name} ${x.version}`}>Approve</Button>}
                    {x.approved && <Button size="sm" disabled={decide.isPending} onClick={() => setPending({ x, decision: "REVOKED" })} aria-label={`Revoke ${x.name} ${x.version}`}>Revoke</Button>}
                    {!x.approved && x.sha256 && <Button size="sm" disabled={decide.isPending} onClick={() => setPending({ x, decision: "REJECTED" })} aria-label={`Reject ${x.name} ${x.version}`}>Reject</Button>}
                  </span>
                ) },
              ]} />
            </Panel>
            <Grid cols={2}>
              <Panel title="Decisions" flush>
                <DataTable caption="Marketplace decisions" rows={d.approvals} rowKey={(a) => a.id} empty={<EmptyState title="No decision yet" />} columns={[
                  { key: "w", header: "When", render: (a) => <span className="ds-xsmall">{formatIst(a.decidedAt)}</span>, sort: (a) => a.decidedAt },
                  { key: "m", header: "Artifact", render: (a) => `${a.moduleId} ${a.version}` }, { key: "s", header: "Decision", render: (a) => a.status }, { key: "n", header: "Note", render: (a) => <span className="ds-xsmall">{a.note ?? ""}</span> },
                ]} />
              </Panel>
              <Panel title="Usage (last 30 days, no user data)" flush>
                <DataTable caption="Marketplace usage" rows={d.usage} rowKey={(u) => `${u.moduleId}-${u.kind}-${u.status}`} empty={<EmptyState title="No usage recorded" />} columns={[
                  { key: "m", header: "Module", render: (u) => u.moduleId }, { key: "k", header: "Kind", render: (u) => u.kind }, { key: "s", header: "Status", render: (u) => u.status }, { key: "c", header: "Count", num: true, render: (u) => u.count },
                ]} />
              </Panel>
            </Grid>
            <Panel title="Runner and job queue">
              <div className="int-stack" data-testid="admin-market-ops">
                <KeyValue rows={[
                  ["Runtime", `${d.runtime.status.replace("_", " ")}${d.runtime.reportedAt ? ` · last report ${formatIst(d.runtime.reportedAt)}` : " · no report"}${d.runtime.rootless === false ? " · engine not rootless" : d.runtime.rootless === true ? " · rootless engine" : ""}`],
                  ["Last job heartbeat", d.queue.lastHeartbeatAt ? formatIst(d.queue.lastHeartbeatAt) : "UNKNOWN (no job has run)"],
                  ["Container reconciliation", d.runtime.reconcile ? `${formatIst(d.runtime.reconcile.at)} · ${d.runtime.reconcile.removed} orphan(s) removed of ${d.runtime.reconcile.checked} checked` : "UNKNOWN (not reported)"],
                  ["Queued", `${d.queue.queued}${d.queue.oldestQueuedAt ? ` since ${formatIst(d.queue.oldestQueuedAt)}` : ""}`], ["Running", d.queue.running],
                  ["Lease expired", d.queue.expiredLeases > 0 ? <Badge key="e" tone="warn">{d.queue.expiredLeases}</Badge> : 0], ["Held for review", d.queue.recoveryRequired > 0 ? <Badge key="h" tone="warn">{d.queue.recoveryRequired}</Badge> : 0],
                  ["Failed/blocked (24h)", d.queue.failed24h], ["Succeeded (24h)", d.queue.succeeded24h],
                ]} />
                {d.queue.recoveryRequired > 0 && <Callout tone="warn">Jobs held for review were not repeated because the runtime state was ambiguous or runners kept stopping. The owner sees the reason on the job; an uninstall cleans up safely.</Callout>}
                {d.queue.expiredLeases > 0 && <Callout tone="warn">A runner stopped while holding a job. The next runner reconciles it before acting; if no runner is running, start one.</Callout>}
              </div>
            </Panel>
          </>
        );
      }}</Async>
      <ConfirmDialog open={!!pending} title={pending ? `${VERB[pending.decision]} ${pending.x.name} ${pending.x.version}?` : ""} body={pending ? <>{BODY[pending.decision]}{note ? <> Note: “{note}”.</> : null}</> : null}
        confirmLabel={pending ? VERB[pending.decision] : ""} tone={pending?.decision === "APPROVED" ? "primary" : "danger"} busy={decide.isPending} onConfirm={confirm} onClose={() => setPending(null)} />
    </div>
  );
}
