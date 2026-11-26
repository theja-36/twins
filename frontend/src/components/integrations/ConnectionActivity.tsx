"use client";
/**
 * Connection activity: what happened to YOUR connections, newest first, in plain words. It reads each connection's existing history route (owner-only, read-only) and changes nothing.
 * The full record of each event (the state it changed, who did it, credential versions) is kept behind "Technical record".
 */
import { useQueries } from "@tanstack/react-query";
import { useState } from "react";
import { getSessionRoute } from "@/api/client";
import type { IntegrationHistoryT, IntegrationInstanceT, IntegrationManifestT } from "@/api/integrationTypes";
import { formatIst } from "@/lib/format";
import { Button } from "@/ui/primitives";
import { DataTable } from "@/ui/table";
import { label } from "@/components/desk/parts";
import { ProviderMark } from "./IntegrationCards";
import { activityText, activityTone } from "./hubModel";

type Item = IntegrationHistoryT["events"][number] & { inst: IntegrationInstanceT };
const PAGE = 20;

export function ConnectionActivity({ instances, manifests, onConnect }: { instances: readonly IntegrationInstanceT[]; manifests: readonly IntegrationManifestT[]; onConnect: () => void }) {
  const [only, setOnly] = useState(""), [more, setMore] = useState(false);
  const qs = useQueries({ queries: instances.map((i) => ({ queryKey: ["integration-history", i.id], queryFn: () => getSessionRoute<IntegrationHistoryT>(`/integrations/instances/${i.id}/history`), staleTime: 10_000, retry: false, refetchOnWindowFocus: false })) });
  if (instances.length === 0) return <div className="state" data-testid="activity-none"><div><h3>No activity yet</h3><p>Connect a service and what happens to it will be listed here.</p><Button variant="primary" onClick={onConnect}>Connect a service</Button></div></div>;
  const loading = qs.some((x) => x.isLoading), failed = qs.filter((x) => x.isError).length;
  const items: Item[] = instances.flatMap((inst, k) => (only === "" || only === inst.id ? (qs[k]?.data?.events ?? []).map((e) => ({ ...e, inst })) : [])).sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  const shown = more ? items : items.slice(0, PAGE), creds = instances.map((inst, k) => ({ inst, h: qs[k]?.data })).filter((x) => only === "" || only === x.inst.id);
  return (
    <div className="grid" data-testid="connection-activity">
      {instances.length > 1 && <div className="field hub-pick"><label htmlFor="act-conn">Show</label><select id="act-conn" className="input" value={only} onChange={(e) => setOnly(e.target.value)}><option value="">All connections</option>{instances.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select></div>}
      {failed > 0 && <p className="small" role="alert">The activity of {failed} connection(s) could not be loaded. Nothing was changed.</p>}
      {loading && items.length === 0 ? <p className="small muted" role="status">Loading…</p> : items.length === 0 ? <p className="small muted" data-testid="activity-empty">Nothing has happened yet.</p> : (
        <ul className="activity" aria-label="Connection activity">
          {shown.map((e) => { const m = manifests.find((x) => x.id === e.inst.providerId); return (
            <li key={`${e.inst.id}${e.at}${e.kind}${e.to}`} data-kind={e.kind} data-tone={activityTone(e.kind)}>
              {m ? <ProviderMark m={m} /> : <span className="pmark" aria-hidden="true">?</span>}
              <span className="what"><b>{activityText(e.kind)}</b><span className="xs muted">{e.inst.name}</span></span>
              <time className="xs muted" dateTime={e.at}>{formatIst(e.at)}</time>
            </li>
          ); })}
        </ul>
      )}
      {items.length > PAGE && !more && <div><Button onClick={() => setMore(true)}>Show all {items.length}</Button></div>}
      {items.length > 0 && (
        <details className="more" data-testid="activity-record">
          <summary>Technical record</summary>
          <DataTable wide caption="Integration events" rows={items} rowKey={(e) => `${e.inst.id}${e.at}${e.kind}${e.to}`} columns={[{ key: "t", header: "When", render: (e) => <span className="xs">{formatIst(e.at)}</span> }, { key: "n", header: "Connection", render: (e) => e.inst.name }, { key: "k", header: "Event", render: (e) => label(e.kind) }, { key: "c", header: "Change", hideOnMobile: true, render: (e) => (e.from || e.to ? `${e.from ?? "none"} → ${e.to ?? "none"}` : <span className="muted">none</span>) }, { key: "a", header: "By", hideOnMobile: true, render: (e) => <span className="xs">{e.actor}</span> }]} />
          {creds.map(({ inst, h }) => h && <p key={inst.id} className="xs muted">{inst.name}: credential versions {h.credentials.map((c) => `v${c.version} ${c.status.toLowerCase()}`).join(" · ") || "none"}. Tests recorded: {h.tests.length}.</p>)}
        </details>
      )}
    </div>
  );
}
