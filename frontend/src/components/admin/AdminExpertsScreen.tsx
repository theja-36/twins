"use client";
import { KeyFigures, Split } from "@/ui/workstation";
import { useState } from "react";
import Link from "next/link";
import { expertError, useAdminExperts, useExpertSetting } from "@/api/expertHooks";
import { deriveState } from "@/state/dataState";
import { Banner, Button, Field, PageHead, Stat } from "@/ui/primitives";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";
import { LoadedAt, Section, label } from "@/components/desk/parts";

/** Administrators switch specialists on/off, review their capabilities and read-only tool allow-lists, see aggregate usage, and route the diagnosis task's model in AI governance. */
export function AdminExpertsScreen() {
  const q = useAdminExperts(), set = useExpertSetting(), [note, setNote] = useState(""), [msg, setMsg] = useState<string | null>(null), d = q.data;
  return (
    <>
      <PageHead eyebrow="Admin" title="Integration experts" subtitle="Advisory integration specialists, their read-only tool allow-lists and usage." status={<span className="badge b-neutral" title="Administration console: no private trader data">Admin console</span>}><p>Specialists are advisory: they read a user&rsquo;s own integration records through read-only tools and reason through the approved AI router. They cannot change anything.</p></PageHead>
      <div className="grid">
        {msg && <p role="status" className="small" data-testid="admin-experts-done"><b>{msg}</b></p>}
        {set.isError && (() => { const x = expertError(set.error); return <Banner label={x.title.toUpperCase()}>{x.detail}</Banner>; })()}
        <KeyFigures label="Specialists at a glance">
          <Stat icon="chip" tone="blue" label="Specialists" value={d ? <span className="num">{d.agents.length}</span> : <span className="muted">—</span>} />
          <Stat icon="chip" tone="blue" label="Switched on" value={d ? <span className="num">{d.agents.filter((a) => a.enabled).length}</span> : <span className="muted">—</span>} />
          <Stat icon="chip" tone="blue" label="Read-only tools allowed" value={d ? <span className="num">{d.toolAllowList.length}</span> : <span className="muted">—</span>} />
        </KeyFigures>
<Split wideSide sideLabel="Tool allow-list" side={<>
        <Section id="ae-t" title="Tool allow-list (read-only)">
          {d && <DataTable wide caption="Expert tool allow-list" rows={d.toolAllowList} rowKey={(t) => t.tool} columns={[{ key: "t", header: "Tool", render: (t) => <code>{t.tool}</code> }, { key: "d", header: "What it reads", wrap: true, render: (t) => <span className="xs">{t.description}</span> }]} />}
        </Section>
</>}>
        <Section id="ae-a" title="Specialists" aside={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
          <div className="grid">
            <p className="small" data-testid="admin-experts-route">Diagnosis model: {d?.route?.enabled && d.route.primary ? `${d.route.primary.provider} · ${d.route.primary.model}` : "not routed"} — configure it as the INTEGRATION_DIAGNOSIS task in <Link href="/admin/ai">AI governance</Link>. Tool calls and decisions are in the <Link href="/admin/audit">audit trail</Link>.</p>
            <Field id="ae-note" label="Note for the change (optional)" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
            <DataRegion state={deriveState({ loading: q.isLoading, error: q.error, hasData: !!d, empty: false, privateRoute: false })} what="specialists" onRetry={() => void q.refetch()}>
              {d && <DataTable wide caption="Admin expert agents" rows={d.agents} rowKey={(a) => a.id} columns={[
                { key: "n", header: "Specialist", wrap: true, render: (a) => <><b>{a.name}</b><span className="xs muted"> · {label(a.category)}</span></> },
                { key: "t", header: "Read-only tools", wrap: true, hideOnMobile: true, render: (a) => <span className="xs">{a.tools.map((t) => t.tool).join(", ") || "none"}</span> },
                { key: "s", header: "State", render: (a) => (a.availability === "NOT_IMPLEMENTED" ? "Not implemented" : a.enabled ? "Enabled" : "Disabled") },
                { key: "x", header: "", render: (a) => (a.availability === "AVAILABLE" ? <Button disabled={set.isPending} onClick={() => { setMsg(null); set.mutate({ agentId: a.id, enabled: !a.enabled, ...(note ? { note } : {}) }, { onSuccess: () => setMsg(`${a.name} ${a.enabled ? "disabled" : "enabled"}.`) }); }} aria-label={`${a.enabled ? "Disable" : "Enable"} ${a.name}`}>{a.enabled ? "Disable" : "Enable"}</Button> : null) },
              ]} />}
            </DataRegion>
          </div>
        </Section>
        <Section id="ae-u" title="Diagnostic usage (this month, aggregate)">
          {d && <DataTable wide caption="Expert usage" rows={d.usage} rowKey={(u) => `${u.agentId}${u.status}`} columns={[{ key: "a", header: "Specialist", render: (u) => u.agentId }, { key: "s", header: "Status", render: (u) => label(u.status) }, { key: "n", header: "Diagnoses", render: (u) => u.diagnoses }, { key: "t", header: "Tool calls", render: (u) => u.toolCalls }]} />}
        </Section>
</Split>
      </div>
    </>
  );
}
