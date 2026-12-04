"use client";
/**
 * ADMIN · Command Centre (terminal). Replaces five classic screens that each showed part of platform health (Platform overview, Operations Centre, Workers & Queues,
 * Alerts & Notifications, Data Sources health). One question per tab; every figure comes from ONE operations relay (src/api/opsHooks.ts → /admin/operations/*),
 * read-only, with its own freshness. No figure is computed here beyond formatting.
 */
import { useMemo, useState } from "react";
import { useOpsAlerts, useOpsAudit, useOpsBackups, useOpsOverview, useOpsWorkers } from "@/api/opsHooks";
import { Async, Badge, DataTable, Dot, Drawer, Freshness, KeyValue, PageHeader, Panel, Tabs, TabPanel, Grid, Callout, type Tone } from "@/ds/components";

type OpsState = "HEALTHY" | "DEGRADED" | "FAILED" | "STALE" | "UNKNOWN" | "UNAVAILABLE";
const TONE: Record<OpsState, Tone> = { HEALTHY: "ok", DEGRADED: "warn", FAILED: "bad", STALE: "warn", UNKNOWN: "off", UNAVAILABLE: "off" };
const LABEL: Record<OpsState, string> = { HEALTHY: "Healthy", DEGRADED: "Degraded", FAILED: "Failed", STALE: "Stale", UNKNOWN: "No evidence yet", UNAVAILABLE: "Unavailable" };
export const stateBadge = (s: OpsState) => <Badge tone={TONE[s]}>{LABEL[s]}</Badge>;
const TAB_FOR: Record<string, Tab> = { "/admin/alerts": "alerts", "/alerts": "alerts", "/admin/observability": "workers", "/admin/system": "overview" };
type Tab = "overview" | "alerts" | "workers" | "backups" | "audit";

export function CommandCentre({ path }: { path: string }) {
  const [tab, setTab] = useState<Tab>(TAB_FOR[path] ?? "overview");
  const overview = useOpsOverview();
  return (
    <>
      <PageHeader title="Command Centre" subtitle="Platform health, alerts, background work, backups and operational audit, from recorded evidence. UNKNOWN means no evidence yet, never that it is fine."
        meta={overview.data ? <span className="ds-status">{stateBadge(overview.data.overall as OpsState)}<Freshness at={overview.data.asOf} staleAfterSec={120} badAfterSec={900} /></span> : null} />
      <Tabs label="Command Centre sections" value={tab} onChange={setTab} tabs={[
        { id: "overview", label: "Overview" }, { id: "alerts", label: "Alerts", count: overview.data?.tiles.alerts.open ?? null }, { id: "workers", label: "Workers & queues" },
        { id: "backups", label: "Backups & recovery" }, { id: "audit", label: "Operational audit" },
      ]} />
      <TabPanel id={tab}>
        {tab === "overview" && <OverviewTab />}
        {tab === "alerts" && <AlertsTab />}
        {tab === "workers" && <WorkersTab />}
        {tab === "backups" && <BackupsTab />}
        {tab === "audit" && <AuditTab />}
      </TabPanel>
    </>
  );
}

function OverviewTab() {
  const q = useOpsOverview(), alerts = useOpsAlerts(), backups = useOpsBackups();
  return (
    <Async q={q}>{(d) => {
      const t = d.tiles;
      const rows: Array<{ id: string; name: string; state: OpsState; detail: string }> = [
        { id: "api", name: "API", state: t.api.state as OpsState, detail: `${t.api.requests} requests · ${(t.api.errorRate * 100).toFixed(2)}% server errors${t.api.p95Ms !== null ? ` · p95 ${Math.round(t.api.p95Ms)} ms` : ""}` },
        { id: "database", name: "Database", state: t.database.state as OpsState, detail: "Pools, latency, failures" },
        { id: "redis", name: "Redis", state: t.redis.state as OpsState, detail: "Connectivity, memory, limiter" },
        { id: "workers", name: "Workers", state: t.workers.state as OpsState, detail: "Heartbeats and job progress" },
        { id: "queues", name: "Queues", state: t.queues.state as OpsState, detail: "Waiting work is moving" },
        { id: "scheduler", name: "Scheduler", state: t.scheduler.state as OpsState, detail: "Durable runs, missed slots" },
        { id: "budgets", name: "AI spend", state: t.budgets.state as OpsState, detail: `${t.budgets.uncertain} uncertain reservation(s)` },
        { id: "alerts", name: "Alerts", state: t.alerts.state as OpsState, detail: `${t.alerts.open} open · ${t.alerts.critical} critical` },
        { id: "backups", name: "Backups", state: t.backups.state as OpsState, detail: "Local, off-host and restore proof" },
        { id: "canary", name: "End-to-end canary", state: t.canary.state as OpsState, detail: "Synthetic run, scanner to outcome" },
        ...(t.host ? [{ id: "host", name: "Disk", state: t.host.state as OpsState, detail: t.host.freePercent !== null ? `${t.host.freePercent.toFixed(1)}% free` : "Probe unreadable" }] : []),
      ];
      const failing = rows.filter((r) => r.state === "FAILED" || r.state === "DEGRADED" || r.state === "STALE");
      return (
        <Grid main>
          <Panel title="Platform status" meta={`${failing.length} need attention`} flush>
            <DataTable caption="Platform status by component" rows={rows} rowKey={(r) => r.id} columns={[
              { key: "name", header: "Component", render: (r) => <span className="ds-status"><Dot tone={TONE[r.state]} />{r.name}</span>, sort: (r) => r.name },
              { key: "state", header: "State", render: (r) => stateBadge(r.state), sort: (r) => r.state },
              { key: "detail", header: "Evidence", render: (r) => <span className="ds-muted">{r.detail}</span> },
            ]} />
          </Panel>
          <div className="ds-grid">
            <Panel title="Open alerts" meta={alerts.data ? <Freshness at={alerts.data.asOf} staleAfterSec={300} /> : null} flush>
              <Async q={alerts} isEmpty={(a) => a.alerts.filter((x) => x.state === "OPEN").length === 0} empty={<div className="ds-state"><span className="ds-state-title">No open alerts</span></div>}>{(a) => (
                <ul className="ds-list">{a.alerts.filter((x) => x.state === "OPEN").slice(0, 6).map((x) => (
                  <li key={x.id}><Dot tone={x.severity === "CRITICAL" ? "bad" : x.severity === "WARNING" ? "warn" : "info"} /><div className="ds-list-main"><div className="ds-list-title">{x.subject}</div><div className="ds-list-sub">{x.summary}</div></div><span className="ds-list-aside"><Freshness at={x.lastSeenAt} staleAfterSec={1e9} /></span></li>
                ))}</ul>)}</Async>
            </Panel>
            <Panel title="Backups and restore proof" meta={backups.data ? <Freshness at={backups.data.asOf} staleAfterSec={900} /> : null}>
              <Async q={backups}>{(b) => <BackupFacts b={b} compact />}</Async>
            </Panel>
          </div>
        </Grid>
      );
    }}</Async>
  );
}

function AlertsTab() {
  const q = useOpsAlerts(), [open, setOpen] = useState<string | null>(null), [filter, setFilter] = useState<"OPEN" | "ALL">("OPEN");
  return (
    <Async q={q}>{(d) => {
      const rows = d.alerts.filter((a) => filter === "ALL" || a.state === "OPEN"), sel = d.alerts.find((a) => a.id === open) ?? null;
      return (
        <>
          <Panel title="Alerts" meta={<Freshness at={d.asOf} staleAfterSec={300} />} actions={<Tabs label="Alert filter" value={filter} onChange={setFilter} tabs={[{ id: "OPEN", label: "Open", count: d.alerts.filter((a) => a.state === "OPEN").length }, { id: "ALL", label: "All", count: d.alerts.length }]} />} flush>
            <DataTable caption="Operational alerts" rows={rows} rowKey={(a) => a.id} onOpen={(a) => setOpen(a.id)} selected={open} empty={<div className="ds-state"><span className="ds-state-title">{filter === "OPEN" ? "No open alerts" : "No alerts recorded"}</span></div>} columns={[
              { key: "sev", header: "Severity", render: (a) => <Badge tone={a.severity === "CRITICAL" ? "bad" : a.severity === "WARNING" ? "warn" : "info"}>{a.severity}</Badge>, sort: (a) => a.severity },
              { key: "subject", header: "Alert", render: (a) => <><div className="ds-strong">{a.subject}</div><div className="ds-muted ds-small">{a.summary}</div></>, sort: (a) => a.subject },
              { key: "state", header: "State", render: (a) => <Badge tone={a.state === "OPEN" ? "warn" : "off"}>{a.state === "OPEN" ? "Open" : "Resolved"}</Badge> },
              { key: "delivery", header: "Delivery", render: (a) => <Badge tone={a.deliveryState === "DELIVERED" ? "ok" : a.deliveryState === "FAILED" ? "bad" : "off"}>{a.deliveryState.replace(/_/g, " ").toLowerCase()}</Badge> },
              { key: "occ", header: "Seen", num: true, render: (a) => a.occurrences, sort: (a) => a.occurrences },
              { key: "last", header: "Last seen", render: (a) => <Freshness at={a.lastSeenAt} staleAfterSec={1e9} />, sort: (a) => a.lastSeenAt },
            ]} />
          </Panel>
          <Drawer open={!!sel} title={sel?.subject ?? ""} onClose={() => setOpen(null)}>
            {sel && <>
              <KeyValue rows={[["Severity", sel.severity], ["State", sel.state], ["Rule", <span className="ds-mono" key="r">{sel.ruleId}</span>], ["First seen", new Date(sel.firstSeenAt).toLocaleString()], ["Last seen", new Date(sel.lastSeenAt).toLocaleString()], ["Resolved", sel.resolvedAt ? new Date(sel.resolvedAt).toLocaleString() : null], ["Occurrences", sel.occurrences], ["Delivery", `${sel.deliveryState} (${sel.deliveryAttempts} attempt(s))`]]} />
              <Callout>{sel.summary}</Callout>
              {(() => { const rule = d.rules.find((r) => r.id === sel.ruleId); return rule ? <Panel title="Rule"><KeyValue rows={[["Trigger", rule.trigger], ["Threshold", rule.threshold], ["Resolution", rule.resolution], ["External delivery", rule.external ? "Yes" : "No"]]} /></Panel> : null; })()}
            </>}
          </Drawer>
        </>
      );
    }}</Async>
  );
}

function WorkersTab() {
  const q = useOpsWorkers();
  return <Async q={q}>{(d) => (
    <>
      <Panel title="Background processes" meta={<span className="ds-status">{stateBadge(d.workerState as OpsState)}<Freshness at={d.asOf} staleAfterSec={120} /></span>} flush>
        <DataTable caption="Running processes and their heartbeats" rows={d.processes} rowKey={(p) => p.instanceId} empty={<div className="ds-state"><span className="ds-state-title">No process has reported a heartbeat</span></div>} columns={[
          { key: "c", header: "Process", render: (p) => <><div className="ds-strong">{p.component}</div><div className="ds-muted ds-mono ds-xsmall">{p.version ?? "version not reported"}</div></>, sort: (p) => p.component },
          { key: "v", header: "Health", render: (p) => stateBadge(p.verdict.state as OpsState), sort: (p) => p.verdict.state },
          { key: "s", header: "Run state", render: (p) => <span className="ds-muted">{p.state.toLowerCase()}</span> },
          { key: "b", header: "Last heartbeat", render: (p) => <Freshness at={p.lastBeatAt} staleAfterSec={120} badAfterSec={600} />, sort: (p) => p.lastBeatAt },
          { key: "w", header: "Why", render: (p) => <span className="ds-muted ds-small">{p.verdict.reasons.slice(0, 2).join(" · ") || "—"}</span> },
        ]} />
      </Panel>
      <Panel title="Queues" flush>
        <DataTable caption="Queues and waiting work" rows={d.queues} rowKey={(x) => x.name} empty={<div className="ds-state"><span className="ds-state-title">No queues reported</span></div>} columns={[
          { key: "n", header: "Queue", render: (x) => <span className="ds-mono">{x.name}</span>, sort: (x) => x.name },
          { key: "v", header: "Health", render: (x) => x.available ? stateBadge(x.verdict.state as OpsState) : <Badge tone="off">Unreadable</Badge> },
          { key: "wa", header: "Waiting", num: true, render: (x) => x.waiting ?? "—", sort: (x) => x.waiting ?? -1 },
          { key: "ac", header: "Active", num: true, render: (x) => x.active ?? "—" },
          { key: "fa", header: "Failed", num: true, render: (x) => x.failed ?? "—", sort: (x) => x.failed ?? -1 },
          { key: "ol", header: "Oldest waiting", render: (x) => x.oldestWaitingAt ? <Freshness at={x.oldestWaitingAt} staleAfterSec={300} badAfterSec={1800} /> : <span className="ds-muted">—</span> },
        ]} />
      </Panel>
      <p className="ds-muted ds-small">{d.note}</p>
    </>
  )}</Async>;
}

function BackupFacts({ b, compact }: { b: NonNullable<ReturnType<typeof useOpsBackups>["data"]>; compact?: boolean }) {
  const s = (st: string) => <Badge tone={/OK|VERIFIED/.test(st) ? "ok" : /FAILED/.test(st) ? "bad" : "off"}>{st.replace(/_/g, " ").toLowerCase()}</Badge>;
  const rows: Array<[string, React.ReactNode]> = [
    ["Local encrypted copy", <span key="l" className="ds-status">{s(b.local.status)}{b.local.at && <Freshness at={b.local.at} staleAfterSec={86_400 + 3600} badAfterSec={2 * 86_400} />}</span>],
    ["Off-host copy (R2)", <span key="o" className="ds-status">{s(b.offhost.state)}{b.offhost.at && <Freshness at={b.offhost.at} staleAfterSec={86_400 + 3600} badAfterSec={2 * 86_400} />}</span>],
    ["Restore drill", <span key="r" className="ds-status">{s(b.restoreDrill.state)}{b.restoreDrill.at && <Freshness at={b.restoreDrill.at} staleAfterSec={8 * 86_400} badAfterSec={15 * 86_400} />}</span>],
    ["Encryption", s(b.encryption)],
    ...(compact ? [] : [["Audit verification", <span key="a" className="ds-status">{s(b.auditVerification.status)}{b.auditVerification.at && <Freshness at={b.auditVerification.at} staleAfterSec={86_400 + 3600} />}</span>] as [string, React.ReactNode]]),
  ];
  return <KeyValue rows={rows} />;
}
function BackupsTab() {
  const q = useOpsBackups();
  return <Async q={q}>{(b) => (
    <Grid cols={2}>
      <Panel title="Backups and recovery" meta={<Freshness at={b.asOf} staleAfterSec={900} />}><BackupFacts b={b} /></Panel>
      <Panel title="How to read this"><p className="ds-muted">{b.note}</p>{!b.statusDirConfigured && <Callout tone="warn">The backup status directory is not configured on this server, so backup evidence cannot be shown.</Callout>}</Panel>
    </Grid>
  )}</Async>;
}

function AuditTab() {
  const q = useOpsAudit(), [type, setType] = useState("ALL");
  const types = useMemo(() => ["ALL", ...Array.from(new Set((q.data?.events ?? []).map((e) => e.eventType))).sort()], [q.data]);
  return <Async q={q} isEmpty={(d) => d.events.length === 0}>{(d) => {
    const rows = d.events.filter((e) => type === "ALL" || e.eventType === type);
    return (
      <Panel title="Operational audit" meta={<Freshness at={d.asOf} staleAfterSec={300} />} actions={<select className="ds-select" aria-label="Event type" value={type} onChange={(e) => setType(e.target.value)}>{types.map((t) => <option key={t} value={t}>{t === "ALL" ? "All event types" : t}</option>)}</select>} flush>
        <DataTable caption="Operational audit events" rows={rows} rowKey={(e) => e.id} columns={[
          { key: "at", header: "When", render: (e) => new Date(e.at).toLocaleString(), sort: (e) => e.at, width: "190px" },
          { key: "type", header: "Event", render: (e) => <span className="ds-mono">{e.eventType}</span>, sort: (e) => e.eventType },
          { key: "entity", header: "Entity", render: (e) => <span className="ds-muted">{e.entityType}</span> },
          { key: "actor", header: "Actor", render: (e) => <span className="ds-muted">{e.actorType}</span> },
        ]} />
      </Panel>
    );
  }}</Async>;
}
