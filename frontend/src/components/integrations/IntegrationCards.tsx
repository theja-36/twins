"use client";
/**
 * The default view of the Integration Hub: a search box, simple category filters and one card per provider a trader can connect. A card shows five things only: the provider's mark and
 * name, one sentence about what it is for, the status of YOUR connection (from server facts, see `hubStatus` and `simpleStatus`) and one action. Everything else is behind that action.
 */
import { useState } from "react";
import type { IntegrationInstanceT, IntegrationManifestT } from "@/api/integrationTypes";
import { Button } from "@/ui/primitives";
import { SimpleStatusBadge } from "./badges";
import { HUB_CATEGORIES, cardAction, guideFor, hubStatus, leadConnection, simpleStatus, type HubCategoryId, type HubEvidence, type HubStatus } from "./hubModel";

export interface CardRow { m: IntegrationManifestT; category: HubCategoryId; status: HubStatus; lead: IntegrationInstanceT | null; all: IntegrationInstanceT[] }
/** One row per provider: its category, your connections to it, and the status of the connection that is furthest along. */
export function cardRows(manifests: readonly IntegrationManifestT[], instances: readonly IntegrationInstanceT[], evidenceFor: (i: IntegrationInstanceT | null, providerId: string) => HubEvidence): CardRow[] {
  return manifests.map((m) => {
    const all = instances.filter((i) => i.providerId === m.id), lead = leadConnection(all.map((inst) => ({ inst, status: hubStatus(inst, m, evidenceFor(inst, m.id)) })));
    return { m, category: guideFor(m).category, status: lead ? lead.status : hubStatus(null, m), lead: lead ? lead.inst : null, all };
  });
}

export function ProviderMark({ m }: { m: IntegrationManifestT }) { return <span className="pmark" data-brand={m.id} aria-hidden="true">{guideFor(m).mark}</span>; }

function Card({ r, onOpen }: { r: CardRow; onOpen: (m: IntegrationManifestT, inst: IntegrationInstanceT | null) => void }) {
  const g = guideFor(r.m), action = cardAction(r.status);
  return (
    <li className="pcard" data-testid={`provider-card-${r.m.id}`} data-status={r.status} data-simple={simpleStatus(r.status)}>
      <div className="pcard-head"><ProviderMark m={r.m} /><h3>{r.m.name}</h3></div>
      <p className="pcard-text">{g.purpose}</p>
      <div className="pcard-foot">
        <span className="pcard-status"><SimpleStatusBadge status={r.status} />{r.m.testOnly && <span className="badge b-fix">SIMULATED</span>}{r.all.length > 1 && <span className="xs muted">{r.all.length} connections</span>}</span>
        <Button variant={action === "Manage" ? "default" : "primary"} onClick={() => onOpen(r.m, r.lead)} aria-label={`${action} ${r.m.name}`}>{action}</Button>
      </div>
    </li>
  );
}

export function IntegrationCards({ rows, onOpen }: { rows: readonly CardRow[]; onOpen: (m: IntegrationManifestT, inst: IntegrationInstanceT | null) => void }) {
  const [q, setQ] = useState(""), [cat, setCat] = useState<HubCategoryId | "ALL">("ALL");
  const mine = rows.filter((r) => r.m.hubSupport === "FULL"), text = q.trim().toLowerCase();
  const cats = HUB_CATEGORIES.filter((c) => mine.some((r) => r.category === c.id));
  const yours = mine.filter((r) => r.lead !== null), rest = mine.filter((r) => r.lead === null); // your own connections come first
  const shown = [...yours, ...rest].filter((r) => (cat === "ALL" || r.category === cat) && (text === "" || `${r.m.name} ${guideFor(r.m).purpose} ${HUB_CATEGORIES.find((c) => c.id === r.category)?.title ?? ""}`.toLowerCase().includes(text)));
  return (
    <div className="hub" data-testid="integration-marketplace">
      <div className="hub-bar">
        <input id="hub-search" type="search" className="input" aria-label="Search integrations" placeholder="Search services" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="chips" role="group" aria-label="Filter by category">
          <button type="button" className="chip" aria-pressed={cat === "ALL"} onClick={() => setCat("ALL")}>All</button>
          {cats.map((c) => <button key={c.id} type="button" className="chip" aria-pressed={cat === c.id} onClick={() => setCat(c.id)}>{c.short}</button>)}
        </div>
      </div>
      <p className="sr" role="status" data-testid="hub-count">{shown.length} of {mine.length} services shown.</p>
      {shown.length === 0 ? <div className="state" data-testid="hub-none"><p className="m-0">No service matches. <button type="button" className="chip" onClick={() => { setQ(""); setCat("ALL"); }}>Clear the filters</button></p></div>
        : <ul className="hub-grid">{shown.map((r) => <Card key={r.m.id} r={r} onOpen={onOpen} />)}</ul>}
    </div>
  );
}
