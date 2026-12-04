"use client";
/** Command Centre · Operational audit: alerts and reconciliations as codes only (classic Operations Centre "Audit"). The full audit trail is in System & Audit (`/admin/audit`). */
import Link from "next/link";
import { useMemo, useState } from "react";
import { useOpsAudit } from "@/api/opsHooks";
import { Async, DataTable, SelectField } from "@/ds/components";
import { Empty, Note, OpsPanel, when } from "./parts";

export function AuditTab() {
  const q = useOpsAudit(), [type, setType] = useState("ALL");
  const types = useMemo(() => ["ALL", ...Array.from(new Set((q.data?.events ?? []).map((e) => e.eventType))).sort()], [q.data]);
  return (
    <OpsPanel title="Operational audit" testId="cc-audit" asOf={q.data?.asOf} onRefresh={() => void q.refetch()}>
      <Async q={q} isEmpty={(d) => d.events.length === 0} empty={<Empty title="No operations audit event yet" />}>{(d) => {
        const rows = d.events.filter((e) => type === "ALL" || e.eventType === type);
        return (<>
          <SelectField id="cc-audit-type" label="Event type" value={type} onChange={(e) => setType(e.target.value)} options={types.map((t) => ({ value: t, label: t === "ALL" ? "All event types" : t }))} />
          <DataTable caption="Operations audit events (alerts and reconciliations; codes only)" rows={rows} rowKey={(e) => e.id} columns={[
            { key: "at", header: "When", render: (e) => when(e.at), sort: (e) => e.at },
            { key: "type", header: "Event", render: (e) => <span className="ds-mono ds-xsmall">{e.eventType}</span>, sort: (e) => e.eventType },
            { key: "entity", header: "Entity", render: (e) => <span className="ds-muted">{e.entityType}</span> },
            { key: "actor", header: "Actor", render: (e) => <span className="ds-xsmall">{e.actorType}{e.actorId ? `:${e.actorId.slice(0, 12)}` : ""}</span> },
            { key: "m", header: "Detail", render: (e) => <span className="ds-xsmall">{e.metadata ? Object.entries(e.metadata).map(([k, v]) => `${k}=${String(v)}`).join(" · ") : ""}</span> },
          ]} />
          <Note>The complete, hash-chained audit trail is in <Link href="/admin/audit">System &amp; Audit</Link>.</Note>
        </>);
      }}</Async>
    </OpsPanel>
  );
}
