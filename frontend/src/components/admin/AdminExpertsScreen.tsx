"use client";
import { Figures, FilterTabs, KV2, MasterDetail, Note, RefToolbar, ReviewPanel, RSection, SearchBox, StatusPill, revealDetail } from "@/ui/reference";

import { useState } from "react";
import { expertError, useAdminExperts, useExpertSetting } from "@/api/expertHooks";
import { deriveState } from "@/state/dataState";
import { Banner, Button, Field, PageHead } from "@/ui/primitives";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";
import { LoadedAt, label } from "@/components/desk/parts";

/** Administrators switch specialists on/off, review their capabilities and read-only tool allow-lists, see aggregate usage, and route the diagnosis task's model in AI governance. */
export function AdminExpertsScreen() {
  const q = useAdminExperts(), set = useExpertSetting(), [note, setNote] = useState(""), [msg, setMsg] = useState<string | null>(null), d = q.data;
  const [view, setView] = useState<"all" | "on" | "off" | "na">("all"), [text, setText] = useState(""), [pick, setPick] = useState<string | null>(null), needle = text.trim().toLowerCase();
  const shownA = (d?.agents ?? []).filter((a) => (view === "all" || (view === "na" ? a.availability === "NOT_IMPLEMENTED" : a.availability === "AVAILABLE" && a.enabled === (view === "on"))) && (!needle || `${a.name} ${a.category}`.toLowerCase().includes(needle))), curA = shownA.find((a) => a.id === pick) ?? shownA[0] ?? null;
  return (
    <>
      <PageHead eyebrow="Admin" title="Integration experts" subtitle="Advisory integration specialists, their read-only tool allow-lists and usage." status={<span className="badge b-neutral" title="Administration console: no private trader data">Admin console</span>}><p>Specialists are advisory: they read a user&rsquo;s own integration records through read-only tools and reason through the approved AI router. They cannot change anything.</p></PageHead>
      <div className="grid">
        {msg && <p role="status" className="small" data-testid="admin-experts-done"><b>{msg}</b></p>}
        {set.isError && (() => { const x = expertError(set.error); return <Banner label={x.title.toUpperCase()}>{x.detail}</Banner>; })()}
        <RefToolbar label="Specialist filters" tabs={<FilterTabs label="Specialists" value={view} onChange={(v) => { setView(v); setPick(null); }} items={[
          { id: "all", label: "All specialists", count: d ? d.agents.length : null }, { id: "on", label: "Enabled", count: d ? d.agents.filter((a) => a.availability === "AVAILABLE" && a.enabled).length : null, tone: "ok", icon: "okcircle" },
          { id: "off", label: "Disabled", count: d ? d.agents.filter((a) => a.availability === "AVAILABLE" && !a.enabled).length : null, tone: "pending", icon: "clock" }, { id: "na", label: "Not implemented", count: d ? d.agents.filter((a) => a.availability === "NOT_IMPLEMENTED").length : null },
        ]} />}><SearchBox id="ae-q" label="Search specialists" placeholder="Search specialists…" value={text} onChange={setText} /></RefToolbar>
        <Figures label="Specialists at a glance" items={[{ label: "Specialists", value: d ? <span className="num">{d.agents.length}</span> : "—" }, { label: "Switched on", value: d ? <span className="num">{d.agents.filter((a) => a.enabled).length}</span> : "—", tone: "pos" }, { label: "Read-only tools allowed", value: d ? <span className="num">{d.toolAllowList.length}</span> : "—" }]} />
        <MasterDetail listLabel="Specialists" detailId="ae-review" list={<>
          <RSection n={1} icon="users" className="page-block" id="ae-a" title="Specialists" aside={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
            <div className="grid">
              <p className="small m-0" data-testid="admin-experts-route">Diagnosis model: {d?.route?.enabled && d.route.primary ? `${d.route.primary.provider} · ${d.route.primary.model}` : "not routed"} — configure it as the INTEGRATION_EXPERT route in the AI control centre.</p>
              <Field id="ae-note" label="Note for the change (optional)" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
              <DataRegion state={deriveState({ loading: q.isLoading, error: q.error, hasData: !!d, empty: false, privateRoute: false })} what="specialists" onRetry={() => void q.refetch()}>
              {d && <DataTable wide caption="Admin expert agents" rows={shownA} selectedKey={curA?.id} rowKey={(a) => a.id} columns={[
                { key: "n", header: "Specialist", wrap: true, render: (a) => <span className="cluster g6"><b>{a.name}</b><span className="xs muted">{label(a.category)}</span><button type="button" className="btn sm" aria-pressed={curA?.id === a.id} aria-label={`Details of ${a.name}`} onClick={() => { setPick(a.id); revealDetail("ae-review"); }}>Details</button></span> },
                { key: "t", header: "Read-only tools", wrap: true, hideOnMobile: true, render: (a) => <span className="xs">{a.tools.map((t) => t.tool).join(", ") || "none"}</span> },
                { key: "s", header: "State", render: (a) => (a.availability === "NOT_IMPLEMENTED" ? "Not implemented" : a.enabled ? "Enabled" : "Disabled") },
                { key: "x", header: "", render: (a) => (a.availability === "AVAILABLE" ? <Button disabled={set.isPending} onClick={() => { setMsg(null); set.mutate({ agentId: a.id, enabled: !a.enabled, ...(note ? { note } : {}) }, { onSuccess: () => setMsg(`${a.name} ${a.enabled ? "disabled" : "enabled"}.`) }); }} aria-label={`${a.enabled ? "Disable" : "Enable"} ${a.name}`}>{a.enabled ? "Disable" : "Enable"}</Button> : null) },
              ]} />}
              </DataRegion>
            </div>
          </RSection>
          <RSection n={2} icon="bars" className="page-block" id="ae-u" title="Diagnostic usage (this month, aggregate)">
            {d && <DataTable wide caption="Expert usage" rows={d.usage} rowKey={(u) => `${u.agentId}${u.status}`} columns={[{ key: "a", header: "Specialist", render: (u) => u.agentId }, { key: "s", header: "Status", render: (u) => label(u.status) }, { key: "n", header: "Diagnoses", render: (u) => u.diagnoses }, { key: "t", header: "Tool calls", render: (u) => u.toolCalls }]} />}
          </RSection>
          <RSection n={3} icon="shield" className="page-block" id="ae-t" title="Tool allow-list (read-only)">
            {d && <DataTable wide caption="Expert tool allow-list" rows={d.toolAllowList} rowKey={(t) => t.tool} columns={[{ key: "t", header: "Tool", render: (t) => <code>{t.tool}</code> }, { key: "d", header: "What it reads", wrap: true, render: (t) => <span className="xs">{t.description}</span> }]} />}
          </RSection>
        </>} detail={curA && d ? (
          <ReviewPanel kind="Specialist Review" label={`Specialist review: ${curA.name}`} status={<StatusPill tone={curA.availability === "NOT_IMPLEMENTED" ? "neutral" : curA.enabled ? "ok" : "pending"}>{curA.availability === "NOT_IMPLEMENTED" ? "Not implemented" : curA.enabled ? "Enabled" : "Disabled"}</StatusPill>} title={curA.name} meta={<span>{label(curA.category)}</span>}>
            <RSection n={1} icon="users" title="Specialist" as="h3"><KV2 label="Specialist" cols={1} items={[["Category", label(curA.category)], ["Availability", curA.availability === "NOT_IMPLEMENTED" ? "not implemented" : "available"], ["State", curA.enabled ? "enabled" : "disabled"]]} /></RSection>
            <RSection n={2} icon="shield" title="What it may read" as="h3">{curA.tools.length === 0 ? <Note tone="neutral">No tool: this specialist reads nothing.</Note> : <ul className="plain rows-gap small m-0">{curA.tools.map((t) => <li key={t.tool}><code>{t.tool}</code><div className="xs muted">{d.toolAllowList.find((x) => x.tool === t.tool)?.description ?? "read-only"}</div></li>)}</ul>}</RSection>
            <RSection n={3} icon="bars" title="Usage this month" as="h3">{d.usage.filter((u) => u.agentId === curA.id).length === 0 ? <Note tone="neutral">Not used this month.</Note> : <KV2 label="Usage" cols={1} items={d.usage.filter((u) => u.agentId === curA.id).map((u) => [label(u.status), `${u.diagnoses} diagnoses · ${u.toolCalls} tool calls`] as const)} />}</RSection>
            <RSection n={4} icon="info" title="Advisory only" as="h3"><Note tone="info">Specialists explain and diagnose; they never change a connection, a setting or a trade.</Note></RSection>
          </ReviewPanel>
        ) : <p className="rempty">No specialist to show.</p>} />
      </div>
    </>
  );
}
