"use client";
/**
 * Command Centre · Alerts. Two sources, never merged: operational alerts from recorded progress (classic Operations Centre "Alerts", with the rules and external delivery state) and
 * platform events from the audited tables (classic Alerts & Notifications, `/admin/notifications`). The only "write" is "Mark all as read" for platform events: the backend keeps no
 * acknowledgement for an administrator, so, exactly as the classic screen did, the marker is kept in this browser (`twins-alerts-seen:admin:<user id>`, shared with the classic screen).
 */
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useAdminNotifications } from "@/api/adminHooks";
import { useOpsAlerts } from "@/api/opsHooks";
import { readSeen, writeSeen } from "@/lib/seenMarker";
import { Async, Badge, Button, Callout, DataTable, Drawer, KeyValue, Panel, SearchInput, Tabs, Toolbar, type Tone } from "@/ds/components";
import { Empty, Note, OpsPanel, when, words } from "./parts";

export type AlertView = "ops" | "events";
const SEV_TONE: Record<string, Tone> = { CRITICAL: "bad", WARNING: "warn", critical: "bad", warning: "warn", info: "info" };

export function AlertsTab({ userId, initial }: { userId: string; initial: AlertView }) {
  const [view, setView] = useState<AlertView>(initial);
  useEffect(() => setView(initial), [initial]);
  return (
    <div className="ds-grid">
      <Tabs label="Alert sources" value={view} onChange={setView} tabs={[{ id: "ops", label: "Operational alerts" }, { id: "events", label: "Platform events" }]} />
      {view === "ops" ? <OpsAlerts /> : <PlatformEvents userId={userId} />}
    </div>
  );
}

function OpsAlerts() {
  const q = useOpsAlerts(), [open, setOpen] = useState<string | null>(null), [filter, setFilter] = useState<"OPEN" | "ALL">("OPEN");
  const openN = q.data?.alerts.filter((a) => a.state === "OPEN") ?? [];
  const health = q.data ? (openN.some((a) => a.severity === "CRITICAL") ? "FAILED" : openN.length ? "DEGRADED" : "HEALTHY") : undefined;
  return (
    <OpsPanel title="Operational alerts" testId="cc-alerts" health={health} asOf={q.data?.asOf} onRefresh={() => void q.refetch()}>
      <Async q={q}>{(d) => {
        const rows = d.alerts.filter((a) => filter === "ALL" || a.state === "OPEN"), sel = d.alerts.find((a) => a.id === open) ?? null;
        return (<>
          <Tabs label="Alert filter" value={filter} onChange={setFilter} tabs={[{ id: "OPEN", label: "Open", count: openN.length }, { id: "ALL", label: "All", count: d.alerts.length }]} />
          <DataTable caption="Operational alerts (in-app; external delivery shown separately)" rows={rows} rowKey={(a) => a.id} onOpen={(a) => setOpen(a.id)} selected={open}
            empty={<Empty title={filter === "OPEN" ? "No open alerts" : "No operational alert has been raised"} />} columns={[
            { key: "sev", header: "Severity", render: (a) => <Badge tone={SEV_TONE[a.severity] ?? "info"}>{a.severity}</Badge>, sort: (a) => a.severity },
            { key: "subject", header: "Alert", render: (a) => <><div className="ds-strong">{a.summary}</div><div className="ds-muted ds-xsmall">{a.ruleId} · {a.subject}</div></>, sort: (a) => a.summary },
            { key: "state", header: "State", render: (a) => <Badge tone={a.state === "OPEN" ? "warn" : "ok"}>{a.state === "OPEN" ? "Open" : "Resolved"}</Badge> },
            { key: "occ", header: "Seen", num: true, render: (a) => `${a.occurrences}×`, sort: (a) => a.occurrences },
            { key: "last", header: "Last seen", render: (a) => when(a.lastSeenAt), sort: (a) => a.lastSeenAt },
            { key: "delivery", header: "External delivery", render: (a) => <Badge tone={a.deliveryState === "DELIVERED" ? "ok" : a.deliveryState === "FAILED" ? "bad" : "off"}>{words(a.deliveryState).toLowerCase()}{a.deliveryAttempts ? ` · ${a.deliveryAttempts} attempt(s)` : ""}</Badge> },
          ]} />
          <details className="cc-details"><summary className="ds-small">Alert rules ({d.rules.length})</summary>
            <DataTable caption="Alert rules" rows={d.rules} rowKey={(r) => r.id} columns={[
              { key: "i", header: "Rule", render: (r) => <><span className="ds-mono ds-xsmall">{r.id}</span> <Badge tone={SEV_TONE[r.severity] ?? "warn"}>{r.severity}</Badge></> },
              { key: "t", header: "Trigger", render: (r) => <span className="ds-xsmall">{r.trigger}</span> }, { key: "h", header: "Threshold", render: (r) => <span className="ds-xsmall">{r.threshold}</span> },
              { key: "c", header: "Cooldown", render: (r) => <span className="ds-xsmall">{(r.cooldownMs / 60000).toFixed(0)} min</span> }, { key: "r", header: "Resolves when", render: (r) => <span className="ds-xsmall">{r.resolution}</span> },
            ]} />
          </details>
          <Note>DELIVERED is shown only when the destination confirmed receipt. NOT CONFIGURED means no external destination exists; the alert is still recorded here.</Note>
          <Drawer open={!!sel} title={sel?.summary ?? ""} onClose={() => setOpen(null)}>
            {sel && <div className="ds-grid">
              <KeyValue rows={[["Severity", sel.severity], ["State", sel.state], ["Subject", sel.subject], ["Rule", <span className="ds-mono" key="r">{sel.ruleId}</span>], ["First seen", when(sel.firstSeenAt)], ["Last seen", when(sel.lastSeenAt)], ["Resolved", sel.resolvedAt ? when(sel.resolvedAt) : null], ["Occurrences", sel.occurrences], ["Delivery", `${words(sel.deliveryState)} (${sel.deliveryAttempts} attempt(s))`]]} />
              {(() => { const rule = d.rules.find((r) => r.id === sel.ruleId); return rule ? <Panel title="Rule"><KeyValue rows={[["Trigger", rule.trigger], ["Threshold", rule.threshold], ["Resolution", rule.resolution], ["External delivery", rule.external ? "Yes" : "No"]]} /></Panel> : null; })()}
            </div>}
          </Drawer>
        </>);
      }}</Async>
    </OpsPanel>
  );
}

/** Where a platform event is about, when an administrator has a screen for it (an administrator holds no private trader screen). */
const HREF: Record<string, [string, string]> = { safety_control: ["/admin/system", "Safety posture"], intake: ["/admin/observability", "Workers & queues"] };
type Sev = "all" | "critical" | "warning" | "info";

function PlatformEvents({ userId }: { userId: string }) {
  const q = useAdminNotifications(100), scope = `admin:${userId}`;
  const [seen, setSeen] = useState<number | null>(null), [ready, setReady] = useState(false), [sev, setSev] = useState<Sev>("all"), [text, setText] = useState(""), [open, setOpen] = useState<string | null>(null);
  useEffect(() => { setSeen(readSeen(scope)); setReady(true); }, [scope]);
  const items = useMemo(() => [...(q.data?.notifications ?? [])].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)), [q.data]);
  const unread = (at: string) => ready && (seen === null || Date.parse(at) > seen), unreadCount = items.filter((n) => unread(n.at)).length;
  const needle = text.trim().toLowerCase(), shown = items.filter((n) => (sev === "all" || n.severity === sev) && (!needle || `${n.title} ${n.detail ?? ""} ${n.kind}`.toLowerCase().includes(needle)));
  const count = (s: Sev) => (s === "all" ? items.length : items.filter((n) => n.severity === s).length), sel = items.find((n) => n.id === open) ?? null, dest = sel ? HREF[sel.kind] : undefined;
  const markAll = () => { const top = items[0]; if (!top) return; const newest = Date.parse(top.at); writeSeen(scope, newest); setSeen(newest); };
  return (
    <Panel title="Platform events" meta={<span className="ds-small ds-muted" role="status">{unreadCount === 0 ? "All read" : `${unreadCount} unread`}</span>}>
      <Async q={q}>{(d) => (<>
        <p className="ds-muted ds-small">{d.note} Read state is kept in this browser only: the backend keeps no acknowledgement for an administrator.</p>
        {d.unavailableSources.length > 0 ? <Callout tone="warn">These sources could not be read: {d.unavailableSources.join(", ")}. Events from the others are shown.</Callout> : <p className="ds-small" data-testid="events-sources">Every audited source was read.</p>}
        <Toolbar>
          <Tabs label="Filter by severity" value={sev} onChange={setSev} tabs={[{ id: "all", label: "All", count: count("all") }, { id: "critical", label: "Critical", count: count("critical") }, { id: "warning", label: "Warning", count: count("warning") }, { id: "info", label: "Info", count: count("info") }]} />
          <SearchInput label="Search events" value={text} onChange={(e) => setText(e.target.value)} />
          <Button disabled={unreadCount === 0} onClick={markAll}>Mark all as read</Button>
        </Toolbar>
        <DataTable caption="Platform events (newest first)" rows={shown} rowKey={(n) => n.id} onOpen={(n) => setOpen(n.id)} selected={open}
          empty={<Empty title={items.length === 0 ? "The platform has recorded no notable event yet" : `No ${sev === "all" ? "" : `${sev} `}events${needle ? " match the search" : ""}`} />} columns={[
          { key: "s", header: "Severity", render: (n) => <Badge tone={SEV_TONE[n.severity] ?? "info"}>{n.severity}</Badge>, sort: (n) => n.severity },
          { key: "t", header: "Event", render: (n) => <><div className="ds-strong">{n.title}{unread(n.at) && <> <Badge tone="info">Unread</Badge></>}</div><div className="ds-muted ds-xsmall">{words(n.kind)}</div></> },
          { key: "a", header: "When", render: (n) => when(n.at), sort: (n) => n.at },
        ]} />
        <Drawer open={!!sel} title={sel?.title ?? ""} onClose={() => setOpen(null)} footer={dest ? <Link className="ds-btn" href={dest[0]}>{dest[1]}</Link> : undefined}>
          {sel && <div className="ds-grid">
            <KeyValue rows={[["Severity", sel.severity], ["Kind", words(sel.kind)], ["Time", when(sel.at)], ["Read", unread(sel.at) ? "not yet" : "yes"]]} />
            <p className="ds-small">{sel.detail ?? "No further detail was recorded with this event."}</p>
            <Note>{dest ? "Open the section this event is about to read it in full; the event itself changes nothing." : "Nothing to act on here: this event is for information."}</Note>
          </div>}
        </Drawer>
      </>)}</Async>
    </Panel>
  );
}
