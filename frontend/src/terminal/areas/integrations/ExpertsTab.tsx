"use client";
/**
 * Integrations · Experts (terminal, administrators). Same hooks and body as the classic Integration Experts screen (src/components/admin/AdminExpertsScreen.tsx): `useAdminExperts` to read,
 * `useExpertSetting` to switch a specialist on or off ({ agentId, enabled, note? }). Specialists are advisory and read-only: they never change a connection, a setting or a trade.
 */
import { useState } from "react";
import { expertError, useAdminExperts, useExpertSetting } from "@/api/expertHooks";
import { label } from "@/components/desk/parts";
import { Async, Badge, Button, Callout, DataTable, Drawer, EmptyState, KeyValue, Metric, Metrics, Panel, SearchInput, Tabs, TextField } from "@/ds/components";

type View = "all" | "on" | "off" | "na";

export function ExpertsTab() {
  const q = useAdminExperts(), set = useExpertSetting(), [note, setNote] = useState(""), [msg, setMsg] = useState<string | null>(null);
  const [view, setView] = useState<View>("all"), [text, setText] = useState(""), [pick, setPick] = useState<string | null>(null), needle = text.trim().toLowerCase();
  return (
    <div className="int-stack">
      {msg && <Callout><span role="status" data-testid="admin-experts-done"><strong>{msg}</strong></span></Callout>}
      {set.isError && (() => { const x = expertError(set.error); return <Callout tone="bad"><span role="alert"><strong>{x.title}.</strong> {x.detail}</span></Callout>; })()}
      <Async q={q}>{(d) => {
        const avail = d.agents.filter((a) => a.availability === "AVAILABLE");
        const shown = d.agents.filter((a) => (view === "all" || (view === "na" ? a.availability === "NOT_IMPLEMENTED" : a.availability === "AVAILABLE" && a.enabled === (view === "on"))) && (!needle || `${a.name} ${a.category}`.toLowerCase().includes(needle)));
        const cur = d.agents.find((a) => a.id === pick) ?? null, state = (a: (typeof d.agents)[number]) => (a.availability === "NOT_IMPLEMENTED" ? "Not implemented" : a.enabled ? "Enabled" : "Disabled");
        return (
          <>
            <Metrics label="Specialists at a glance">
              <Metric label="Specialists" value={String(d.agents.length)} source="Admin experts (server)" />
              <Metric label="Switched on" value={String(d.agents.filter((a) => a.enabled).length)} source="Admin experts (server)" />
              <Metric label="Read-only tools allowed" value={String(d.toolAllowList.length)} source="Expert tool allow-list (server)" />
              <Metric label="Diagnosis model" value={d.route?.enabled && d.route.primary ? `${d.route.primary.provider} · ${d.route.primary.model}` : null} source="AI routing: INTEGRATION_EXPERT" missingReason="Not routed: configure the INTEGRATION_EXPERT route in AI Agents" />
            </Metrics>
            <Panel title="Specialists" meta={<span data-testid="admin-experts-route">Diagnosis model: {d.route?.enabled && d.route.primary ? `${d.route.primary.provider} · ${d.route.primary.model}` : "not routed"}</span>} flush>
              <div className="int-pad int-stack">
                <Tabs label="Specialists" value={view} onChange={(v) => { setView(v); setPick(null); }} tabs={[
                  { id: "all", label: "All specialists", count: d.agents.length }, { id: "on", label: "Enabled", count: avail.filter((a) => a.enabled).length },
                  { id: "off", label: "Disabled", count: avail.filter((a) => !a.enabled).length }, { id: "na", label: "Not implemented", count: d.agents.filter((a) => a.availability === "NOT_IMPLEMENTED").length },
                ]} />
                <div className="int-two">
                  <SearchInput label="Search specialists" value={text} onChange={(e) => setText(e.target.value)} />
                  <TextField id="ae-note" label="Note for the change (optional)" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
                </div>
              </div>
              <DataTable caption="Admin expert agents" rows={shown} rowKey={(a) => a.id} onOpen={(a) => setPick(a.id)} selected={pick} empty={<EmptyState title="No specialist matches" />} columns={[
                { key: "n", header: "Specialist", render: (a) => <><div className="ds-strong">{a.name}</div><div className="ds-muted ds-xsmall">{label(a.category)}</div></>, sort: (a) => a.name },
                { key: "t", header: "Read-only tools", render: (a) => <span className="ds-xsmall">{a.tools.map((t) => t.tool).join(", ") || "none"}</span> },
                { key: "s", header: "State", render: (a) => <Badge tone={a.availability === "NOT_IMPLEMENTED" ? "off" : a.enabled ? "ok" : "warn"}>{state(a)}</Badge>, sort: (a) => state(a) },
                { key: "x", header: "Action", render: (a) => (a.availability === "AVAILABLE" ? <Button size="sm" disabled={set.isPending} aria-label={`${a.enabled ? "Disable" : "Enable"} ${a.name}`}
                  onClick={(e) => { e.stopPropagation(); setMsg(null); set.mutate({ agentId: a.id, enabled: !a.enabled, ...(note ? { note } : {}) }, { onSuccess: () => setMsg(`${a.name} ${a.enabled ? "disabled" : "enabled"}.`) }); }}>{a.enabled ? "Disable" : "Enable"}</Button> : null) },
              ]} />
            </Panel>
            <Panel title="Diagnostic usage (this month, aggregate)" flush>
              <DataTable caption="Expert usage" rows={d.usage} rowKey={(u) => `${u.agentId}${u.status}`} empty={<EmptyState title="No diagnosis this month" />} columns={[
                { key: "a", header: "Specialist", render: (u) => u.agentId }, { key: "s", header: "Status", render: (u) => label(u.status) }, { key: "n", header: "Diagnoses", num: true, render: (u) => u.diagnoses }, { key: "t", header: "Tool calls", num: true, render: (u) => u.toolCalls },
              ]} />
            </Panel>
            <Panel title="Tool allow-list (read-only)" flush>
              <DataTable caption="Expert tool allow-list" rows={d.toolAllowList} rowKey={(t) => t.tool} empty={<EmptyState title="No tool is allowed" />} columns={[
                { key: "t", header: "Tool", render: (t) => <span className="ds-mono">{t.tool}</span> }, { key: "d", header: "What it reads", render: (t) => <span className="ds-xsmall">{t.description}</span> },
              ]} />
            </Panel>
            <Drawer open={!!cur} title={cur ? cur.name : ""} onClose={() => setPick(null)}>
              {cur && <>
                <KeyValue rows={[["Category", label(cur.category)], ["Availability", cur.availability === "NOT_IMPLEMENTED" ? "not implemented" : "available"], ["State", cur.enabled ? "enabled" : "disabled"]]} />
                <Panel title="What it may read">{cur.tools.length === 0 ? <p className="ds-muted">No tool: this specialist reads nothing.</p> : <ul className="int-steps">{cur.tools.map((t) => <li key={t.tool}><span className="ds-mono">{t.tool}</span><div className="ds-muted ds-xsmall">{d.toolAllowList.find((x) => x.tool === t.tool)?.description ?? "read-only"}</div></li>)}</ul>}</Panel>
                <Panel title="Usage this month">{d.usage.filter((u) => u.agentId === cur.id).length === 0 ? <p className="ds-muted">Not used this month.</p> : <KeyValue rows={d.usage.filter((u) => u.agentId === cur.id).map((u) => [label(u.status), `${u.diagnoses} diagnoses · ${u.toolCalls} tool calls`] as [string, string])} />}</Panel>
                <Callout>Specialists explain and diagnose; they never change a connection, a setting or a trade.</Callout>
              </>}
            </Drawer>
          </>
        );
      }}</Async>
    </div>
  );
}
