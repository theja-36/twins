"use client";
/**
 * Playbooks (classic src/components/strategies/PlaybooksScreen.tsx). Read-only: versioned strategy playbooks as the backend holds them. Same hook and the same paging
 * (the API's own limit and offset, the page number in `?page=`); nothing is created, sample-filled or activated here, and an empty list is shown as empty.
 * One playbook's full record stays on its classic detail page (/strategies/{id}).
 */
import Link from "next/link";
import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { Role } from "@twins/api-contracts";
import { PLAYBOOK_PAGE_SIZE, usePlaybooks } from "@/api/strategyHooks";
import type { PlaybookSummaryT } from "@/api/strategyTypes";
import { formatIst } from "@/lib/format";
import { label } from "@/components/desk/parts";
import { Async, Badge, Button, Callout, DataTable, Drawer, EmptyState, Freshness, KeyValue, Panel, SearchInput, SelectField } from "@/ds/components";
import { at } from "./parts";

const PATH = "/strategies";
const pageOf = (v: string | null): number => { const n = /^\d{1,4}$/.test(v ?? "") ? Number(v) : 1; return n >= 1 ? n : 1; };
const ver = (v: number | null): string => (v === null ? "none" : `v${v}`);
const kindLabel = (k: string): string => label(k).toLowerCase().replace(/^./, (c) => c.toUpperCase());

export function PlaybooksTab({ role }: { role: Role }) {
  const router = useRouter(), params = useSearchParams(), page = pageOf(params?.get("page") ?? null);
  const q = usePlaybooks({ limit: PLAYBOOK_PAGE_SIZE, offset: (page - 1) * PLAYBOOK_PAGE_SIZE }), rows = q.data?.playbooks ?? [];
  const go = (p: number): void => router.replace(p <= 1 ? PATH : `${PATH}?page=${p}`);
  const [kind, setKind] = useState("all"), [text, setText] = useState(""), [pick, setPick] = useState<string | null>(null), needle = text.trim().toLowerCase();
  const kinds = [...new Set(rows.map((p) => p.sourceKind))];
  const shown = rows.filter((p) => (kind === "all" || p.sourceKind === kind) && (!needle || p.name.toLowerCase().includes(needle)));
  const cur = rows.find((p) => p.id === pick) ?? null;
  return (
    <>
      <Callout tone="info"><span>Read-only. A playbook state describes a record. It does not enable, disable or size anything, and live trading is disabled. Nothing is generated or filled in when no playbook exists.</span></Callout>
      <Async q={q} isEmpty={(d) => d.playbooks.length === 0} empty={
        <Panel title="Playbooks"><EmptyState title={page > 1 ? "No playbooks on this page" : "No playbooks yet"} action={page > 1 ? <Button size="sm" onClick={() => go(1)}>First page</Button> : undefined}>
          {page > 1 ? "Go back to the first page." : "No playbook has been recorded. Playbooks are created by an owner-run process outside this application; none is created or sample-filled here."}
        </EmptyState></Panel>}>{() => (
        <Panel title="Playbooks" meta={<Freshness at={at(q.dataUpdatedAt)} staleAfterSec={900} />} flush actions={
          <div className="dc-filters">
            <SelectField id="pb-kind" label="Kind" value={kind} onChange={(e) => setKind(e.target.value)} options={[{ value: "all", label: `All playbooks (${rows.length})` }, ...kinds.map((k) => ({ value: k, label: `${kindLabel(k)} (${rows.filter((p) => p.sourceKind === k).length})` }))]} />
            <SearchInput label="Search playbooks" value={text} onChange={(e) => setText(e.target.value)} />
          </div>}>
          <DataTable<PlaybookSummaryT> caption="Playbooks" rows={shown} rowKey={(p) => p.id} selected={cur?.id ?? null}
            empty={<EmptyState title="No playbook on this page matches." />} columns={[
              { key: "n", header: "Playbook", sort: (p) => p.name, render: (p) => <span className="dc-cell"><Link href={`/strategies/${p.id}`} className="ds-strong">{p.name}</Link><Button size="sm" aria-pressed={cur?.id === p.id} aria-label={`Preview ${p.name}`} onClick={() => setPick(p.id)}>Preview</Button></span> },
              { key: "k", header: "Kind", render: (p) => <Badge>{label(p.sourceKind)}</Badge>, sort: (p) => p.sourceKind },
              { key: "v", header: "Versions", num: true, render: (p) => p.versions, sort: (p) => p.versions },
              { key: "a", header: "Active version", render: (p) => ver(p.activeVersion) },
              { key: "l", header: "Latest version", render: (p) => ver(p.latestVersion) },
              { key: "c", header: "Created", render: (p) => <span className="ds-small">{formatIst(p.createdAt)}</span>, sort: (p) => p.createdAt },
            ]} />
          <nav aria-label="Playbook pages" className="dc-pager">
            <Button disabled={page <= 1} onClick={() => go(page - 1)}>Previous</Button>
            <span aria-live="polite">Page {page}</span>
            <Button disabled={rows.length < PLAYBOOK_PAGE_SIZE} onClick={() => go(page + 1)}>Next</Button>
          </nav>
        </Panel>
      )}</Async>
      <Drawer open={!!cur} title={cur ? `Playbook review: ${cur.name}` : ""} onClose={() => setPick(null)} footer={cur ? <Link className="ds-btn ds-btn-primary" href={`/strategies/${cur.id}`}>Open playbook</Link> : undefined}>
        {cur && <>
          <div className="dc-cell"><Badge tone={cur.activeVersion !== null ? "ok" : "off"}>{cur.activeVersion !== null ? `Active v${cur.activeVersion}` : "No active version"}</Badge><span className="ds-muted ds-small">created {formatIst(cur.createdAt)}</span></div>
          <Panel title="Playbook overview"><KeyValue rows={[["Kind", label(cur.sourceKind)], ["Versions", String(cur.versions)], ["Active version", ver(cur.activeVersion)], ["Latest version", ver(cur.latestVersion)]]} /></Panel>
          <Panel title="Version lifecycle">
            <ol className="dc-list">
              <li>Draft: recorded</li><li>Evaluating: out-of-sample</li><li>Active: set by the owner</li><li>Retired or rolled back: kept, never edited</li>
            </ol>
            <p className="dc-note">States are moved by the owner outside this application. A version never changes once recorded.</p>
          </Panel>
          <Panel title="Performance"><p className="dc-p ds-muted">{role === "TRADER" ? <>Strategy performance (fixture-backed, with sample sizes) is in <Link href="/insights">Learning Insights</Link>.</> : "Strategy performance is private to a trading account and is not shown here."}</p></Panel>
        </>}
      </Drawer>
    </>
  );
}
